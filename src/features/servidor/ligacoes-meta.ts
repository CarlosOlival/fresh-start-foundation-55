// As ligações pelo WhatsApp na Meta (spec, 2.6): ler o número e o limite,
// conferir que o número não manda as ligações para outro servidor SIP (D19), ligar o SIP apontando
// para a ElevenLabs com as chamadas ainda desligadas, ler a senha SIP que a Meta gera, ligar as
// chamadas só depois do tronco pronto (D18) e desligar. Lógica pura, com o fetch injetado;
// Authorization: Bearer <token da conexão>, como o resto da conexão da Meta.
//
// - A senha SIP (calling.sip.servers[].sip_user_password, só com include_sip_credentials=true)
//   fica só em memória: vai direto para o tronco da ElevenLabs e nunca para o banco, o log ou o
//   resultado. O pedir apaga o eco do token e da senha antes de ler o corpo.
// - Erros da Graph API ({error: {code}}): 190 (ou 401) é o token; 138015 é o limite de 2.000
//   (meta_limite), 138018 um requisito técnico e 138014 a pausa por qualidade (seção 21); 10, 2xx
//   e 403 são permissão do token sobre o número; 4, 17, 32, 613, 80007 e 429 são tentativas demais.
//   No ligar, o resto de 4xx é a Meta recusando as ligações sem motivo conhecido (meta_recusou).

import { msgLigacoes } from "@/features/mensageria/ligacoes/mensagens";
import {
  CATEGORIA_MODELO_PEDIDO,
  IDIOMA_MODELO_PEDIDO,
  msgPedido,
  type FalhaPedidoDeLigacao,
} from "@/features/mensageria/ligacoes/pedido-permissao";
import { SIP_ELEVENLABS, type FalhaLigacoes } from "@/features/mensageria/ligacoes/tipos";

import { META_GRAPH } from "./conexao";
import {
  abrirPrazo,
  FalhaDeRede,
  ler,
  lerNumero,
  lerTexto,
  pedir,
  TempoEsgotado,
  type OpcoesValidacao,
  type RespostaHttp,
} from "./http";

/**
 * O corpo do POST /<phoneId>/settings que liga o SIP (o formato da Subido), com as chamadas ainda
 * desligadas (D18): o lead só consegue ligar depois do tronco pronto (CORPO_LIGAR_CHAMADAS).
 */
export const CORPO_LIGAR_SIP = {
  calling: {
    status: "DISABLED",
    // o callback de 7 dias vai num pedido à parte, depois das chamadas, sem travar a ativação
    // (ligarCallbackMeta; Opus, PR #24)
    callback_permission_status: "DISABLED",
    srtp_key_exchange_protocol: "SDES",
    audio: { additional_codecs: ["PCMA", "PCMU"] },
    sip: {
      status: "ENABLED",
      servers: [{ hostname: SIP_ELEVENLABS.hostname, port: SIP_ELEVENLABS.port }],
    },
  },
} as const;

/** O corpo que liga as chamadas, o último passo da ativação (D18). */
export const CORPO_LIGAR_CHAMADAS = { calling: { status: "ENABLED" } } as const;

/** O corpo que desliga: as ligações e o SIP (os servidores ficam, a Meta não os apaga). */
export const CORPO_DESLIGAR_SIP = {
  calling: { status: "DISABLED", sip: { status: "DISABLED" } },
} as const;

const PHONE_ID = /^\d{5,30}$/;

function urlDoNumero(phoneId: string): string {
  return `${META_GRAPH}/${encodeURIComponent(phoneId)}`;
}

/** As falhas comuns da Graph API; null = 2xx. `recusa` é o que um 4xx sem código conhecido vira. */
function falhaMeta(r: RespostaHttp, recusa: () => FalhaLigacoes): FalhaLigacoes | null {
  if (r.status >= 200 && r.status < 300) return null;
  const codigo = lerNumero(r.corpo, "error", "code");
  if (codigo === 190 || r.status === 401) return msgLigacoes.metaTokenInvalido();
  // as recusas das ligações com motivo (spec seção 21): o limite de 2.000, um requisito técnico e
  // a pausa por qualidade
  if (codigo === 138015) return msgLigacoes.metaLimite();
  if (codigo === 138018) return msgLigacoes.metaRequisitoTecnico();
  if (codigo === 138014) return msgLigacoes.metaPausada();
  if (codigo === 4 || codigo === 17 || codigo === 32 || codigo === 613 || codigo === 80007) {
    return msgLigacoes.metaMuitas();
  }
  if (r.status === 429) return msgLigacoes.metaMuitas();
  if (codigo === 10 || (codigo !== undefined && codigo >= 200 && codigo < 300)) {
    return msgLigacoes.metaTokenInvalido();
  }
  if (r.status === 403) return msgLigacoes.metaTokenInvalido();
  if (r.status >= 400 && r.status < 500) return recusa();
  return msgLigacoes.metaFora();
}

function falhaDoErroMeta(e: unknown): FalhaLigacoes {
  if (e instanceof TempoEsgotado) return msgLigacoes.metaTempo();
  if (e instanceof FalhaDeRede) return msgLigacoes.metaSemRede();
  return msgLigacoes.metaFora();
}

async function chamar(
  token: string,
  url: string,
  init: { method: "GET" | "POST"; corpo?: unknown },
  opcoes: OpcoesValidacao | undefined,
): Promise<RespostaHttp> {
  const prazo = abrirPrazo(opcoes?.prazoMs);
  try {
    const headers: Record<string, string> = { Authorization: `Bearer ${token.trim()}` };
    if (init.corpo !== undefined) headers["Content-Type"] = "application/json";
    return await pedir(
      opcoes,
      prazo,
      url,
      {
        method: init.method,
        headers,
        ...(init.corpo !== undefined ? { body: JSON.stringify(init.corpo) } : {}),
      },
      [token],
    );
  } finally {
    prazo.encerrar();
  }
}

export type NumeroMeta = {
  numero: string;
  limite: string | null;
  /** health_status.can_send_message do número (ex.: "AVAILABLE", "LIMITED", "BLOCKED"); null = não veio. */
  saude: string | null;
};

/**
 * O número (só dígitos), o limite de mensagens e a saúde do número (spec 2.6, passo 1, e seção
 * 21).
 */
export async function lerNumeroMeta(
  token: string,
  phoneId: string,
  opcoes?: OpcoesValidacao,
): Promise<({ ok: true } & NumeroMeta) | FalhaLigacoes> {
  if (!PHONE_ID.test(phoneId)) return msgLigacoes.metaTokenInvalido();
  const busca = new URLSearchParams({
    fields: "display_phone_number,whatsapp_business_manager_messaging_limit,health_status",
  });
  try {
    const r = await chamar(
      token,
      `${urlDoNumero(phoneId)}?${busca.toString()}`,
      { method: "GET" },
      opcoes,
    );
    const falha = falhaMeta(r, msgLigacoes.metaTokenInvalido);
    if (falha) return falha;
    const numero = (lerTexto(r.corpo, "display_phone_number") ?? "").replace(/\D/g, "");
    if (numero.length < 8 || numero.length > 15) return msgLigacoes.metaSemNumero();
    const limite = lerTexto(r.corpo, "whatsapp_business_manager_messaging_limit")?.trim();
    const saude = lerTexto(r.corpo, "health_status", "can_send_message")?.trim().toUpperCase();
    return {
      ok: true,
      numero,
      limite: limite && /^[A-Z0-9_]{1,40}$/.test(limite) ? limite : null,
      saude: saude && /^[A-Z_]{1,40}$/.test(saude) ? saude : null,
    };
  } catch (e) {
    return falhaDoErroMeta(e);
  }
}

/**
 * D19: o número já tem ligações na Meta? Lê as configurações de chamada (sem as senhas) e recusa
 * (meta_sip_em_uso) se as chamadas ou o SIP estão ligados (calling.status ou sip.status ENABLED,
 * D33), qualquer que seja o servidor, inclusive o da ElevenLabs, que pode ser de outra conta. Com
 * nada ligado, ainda recusa servidor de outro endereço, salvo com o SIP desligado de forma
 * explícita (sip.status DISABLED, D31). null = livre (sem servidor, só o da ElevenLabs desligado,
 * ou o SIP de outro sistema desligado, que o da ElevenLabs substitui).
 */
export async function conferirSipMeta(
  token: string,
  phoneId: string,
  opcoes?: OpcoesValidacao,
): Promise<FalhaLigacoes | null> {
  if (!PHONE_ID.test(phoneId)) return msgLigacoes.metaTokenInvalido();
  try {
    const r = await chamar(token, `${urlDoNumero(phoneId)}/settings`, { method: "GET" }, opcoes);
    const falha = falhaMeta(r, msgLigacoes.metaRecusou);
    if (falha) return falha;
    const chamadas = (lerTexto(r.corpo, "calling", "status") ?? "").trim().toUpperCase();
    const sip = (lerTexto(r.corpo, "calling", "sip", "status") ?? "").trim().toUpperCase();
    // D33: ligações já ligadas, para qualquer servidor, ocupam o número
    if (chamadas === "ENABLED" || sip === "ENABLED") return msgLigacoes.metaSipEmUso();
    const servidores = ler(r.corpo, "calling", "sip", "servers");
    if (!Array.isArray(servidores)) return null;
    const outroServidor = servidores.some((s) => {
      const host = (lerTexto(s, "hostname") ?? "").trim().toLowerCase();
      return host !== "" && host !== SIP_ELEVENLABS.hostname;
    });
    if (!outroServidor) return null;
    // D31: só um SIP desligado de forma explícita libera o servidor de outro sistema; sem o
    // campo, ou com outro valor, o número conta como ocupado
    return sip === "DISABLED" ? null : msgLigacoes.metaSipEmUso();
  } catch (e) {
    return falhaDoErroMeta(e);
  }
}

/**
 * Liga o SIP com as chamadas desligadas (spec 2.6, passo 3; D18). Na falha, `aplicado` diz se a Meta pode ter
 * aplicado mesmo assim: "nao" numa recusa (4xx), "talvez" em tempo esgotado, rede ou 5xx, quando
 * a desmontagem precisa desligar por garantia.
 */
export async function ligarSipMeta(
  token: string,
  phoneId: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true } | (FalhaLigacoes & { aplicado: "nao" | "talvez" })> {
  if (!PHONE_ID.test(phoneId)) return { ...msgLigacoes.metaTokenInvalido(), aplicado: "nao" };
  try {
    const r = await chamar(
      token,
      `${urlDoNumero(phoneId)}/settings`,
      { method: "POST", corpo: CORPO_LIGAR_SIP },
      opcoes,
    );
    const falha = falhaMeta(r, msgLigacoes.metaRecusou);
    if (!falha) return { ok: true };
    return { ...falha, aplicado: r.status >= 500 ? "talvez" : "nao" };
  } catch (e) {
    return { ...falhaDoErroMeta(e), aplicado: "talvez" };
  }
}

/**
 * A senha SIP que a Meta gerou para o servidor da ElevenLabs (GET settings com
 * include_sip_credentials=true). Só em memória.
 */
export async function lerSenhaSipMeta(
  token: string,
  phoneId: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; senha: string } | FalhaLigacoes> {
  if (!PHONE_ID.test(phoneId)) return msgLigacoes.metaTokenInvalido();
  try {
    const r = await chamar(
      token,
      `${urlDoNumero(phoneId)}/settings?include_sip_credentials=true`,
      { method: "GET" },
      opcoes,
    );
    const falha = falhaMeta(r, msgLigacoes.metaFora);
    if (falha) return falha;
    const servidores = ler(r.corpo, "calling", "sip", "servers");
    if (!Array.isArray(servidores)) return msgLigacoes.metaSemSenha();
    for (const s of servidores) {
      if (lerTexto(s, "hostname") !== SIP_ELEVENLABS.hostname) continue;
      const senha = lerTexto(s, "sip_user_password");
      if (senha && senha.trim()) return { ok: true, senha };
    }
    return msgLigacoes.metaSemSenha();
  } catch (e) {
    return falhaDoErroMeta(e);
  }
}

/**
 * Liga as chamadas (spec 2.6, passo 5; D18), com o tronco já pronto. Na falha, a desmontagem
 * desliga as chamadas e o SIP de todo jeito (o app já tinha ligado o SIP).
 */
export async function ligarChamadasMeta(
  token: string,
  phoneId: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true } | FalhaLigacoes> {
  if (!PHONE_ID.test(phoneId)) return msgLigacoes.metaTokenInvalido();
  try {
    const r = await chamar(
      token,
      `${urlDoNumero(phoneId)}/settings`,
      { method: "POST", corpo: CORPO_LIGAR_CHAMADAS },
      opcoes,
    );
    return falhaMeta(r, msgLigacoes.metaRecusou) ?? { ok: true };
  } catch (e) {
    return falhaDoErroMeta(e);
  }
}

/** Desliga as ligações e o SIP. true = a Meta confirmou; false = ficou ligado (pendência). */
export async function desligarSipMeta(
  token: string,
  phoneId: string,
  opcoes?: OpcoesValidacao,
): Promise<boolean> {
  if (!PHONE_ID.test(phoneId) || !token.trim()) return false;
  try {
    const r = await chamar(
      token,
      `${urlDoNumero(phoneId)}/settings`,
      { method: "POST", corpo: CORPO_DESLIGAR_SIP },
      opcoes,
    );
    return r.status >= 200 && r.status < 300;
  } catch {
    return false;
  }
}

// ---------- a ligação de saída (spec, seção 3) ----------

/** A permissão do lead e o que a Meta deixa fazer agora (GET /<phone>/call_permissions). */
export type PermissaoMeta = {
  /** "permanent" também é o padrão dos números com ligação por qualidade (sem pedido gravado). */
  status: "permanent" | "temporary" | "no_permission";
  /** ISO 8601, na temporária. */
  expiraEm: string | null;
  /** start_call: dá para ligar agora; liberaEm = quando o limite acaba, se ele trava. */
  ligar: { pode: boolean; liberaEm: string | null };
  /** send_call_permission_request: dá para pedir agora. */
  pedir: { pode: boolean; liberaEm: string | null };
};

function isoDeUnix(v: unknown): string | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0
    ? new Date(n * 1000).toISOString()
    : null;
}

function lerAcao(corpo: unknown, nome: string): { pode: boolean; liberaEm: string | null } {
  const acoes = ler(corpo, "actions");
  const a = Array.isArray(acoes) ? acoes.find((x) => lerTexto(x, "action_name") === nome) : null;
  if (!a) return { pode: false, liberaEm: null };
  const pode = ler(a, "can_perform_action") === true;
  const limites = ler(a, "limits");
  let liberaEm: string | null = null;
  if (!pode && Array.isArray(limites)) {
    // o limite que trava por mais tempo é o que manda
    for (const l of limites) {
      const iso = isoDeUnix(ler(l, "limit_expiration_time"));
      if (iso && (!liberaEm || iso > liberaEm)) liberaEm = iso;
    }
  }
  return { pode, liberaEm };
}

/** A permissão do lead `waId` (só dígitos) para a empresa ligar. */
export async function consultarPermissaoMeta(
  token: string,
  phoneId: string,
  waId: string,
  opcoes?: OpcoesValidacao,
): Promise<({ ok: true } & PermissaoMeta) | FalhaLigacoes> {
  if (!PHONE_ID.test(phoneId) || !/^\d{8,15}$/.test(waId)) return msgLigacoes.metaTokenInvalido();
  const busca = new URLSearchParams({ user_wa_id: waId });
  try {
    const r = await chamar(
      token,
      `${urlDoNumero(phoneId)}/call_permissions?${busca.toString()}`,
      { method: "GET" },
      opcoes,
    );
    const falha = falhaMeta(r, msgLigacoes.metaRecusou);
    if (falha) return falha;
    const bruto = (lerTexto(r.corpo, "permission", "status") ?? "").trim().toLowerCase();
    const status =
      bruto === "permanent" || bruto === "temporary" ? bruto : ("no_permission" as const);
    const expiraEm =
      status === "temporary"
        ? (isoDeUnix(ler(r.corpo, "permission", "expiration_time")) ??
          isoDeUnix(ler(r.corpo, "permission", "expiration")))
        : null;
    return {
      ok: true,
      status,
      expiraEm,
      ligar: lerAcao(r.corpo, "start_call"),
      pedir: lerAcao(r.corpo, "send_call_permission_request"),
    };
  } catch (e) {
    return falhaDoErroMeta(e);
  }
}

/** O corpo da mensagem interativa que pede a permissão para ligar. */
export function corpoPedidoPermissao(para: string, texto: string) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: para,
    type: "interactive",
    interactive: {
      type: "call_permission_request",
      action: { name: "call_permission_request" },
      body: { text: texto },
    },
  };
}

/**
 * O corpo do pedido de permissão pelo modelo aprovado (fora das 24 h; spec,
 * seção 3, decisão de 24/11/2026). O modelo não tem variáveis: vai sem components. O idioma com a
 * política "deterministic", como nos exemplos da Meta.
 */
export function corpoPedidoPorModelo(para: string, modelo: { nome: string; idioma: string }) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: para,
    type: "template",
    template: {
      name: modelo.nome,
      language: { policy: "deterministic", code: modelo.idioma },
    },
  };
}

/**
 * Os erros de envio de modelo (132001: não existe no idioma ou não está aprovado; 132015: pausado;
 * 132016: desativado de vez): nada saiu, e o texto diz que é o modelo. Só no envio pelo modelo: na
 * interativa, a recusa é a de sempre (8ª conferência do Sol, PR #40, item 2).
 */
const ERROS_MODELO_NO_ENVIO = new Set([132001, 132015, 132016]);
export const MENSAGEM_MODELO_INDISPONIVEL =
  "A Meta não aceitou o modelo do pedido agora: ele não está aprovado (ou foi pausado). Um admin confere em Ligações → Ajustes.";

/**
 * Manda o pedido (a interativa ou o modelo, `porModelo`) e devolve o wamid. A falha com `incerto` (o
 * prazo, a rede, o 5xx ou a resposta sem o wamid) pode ter saído.
 */
async function enviarPedido(
  token: string,
  phoneId: string,
  corpo: unknown,
  porModelo: boolean,
  opcoes: OpcoesValidacao | undefined,
): Promise<{ ok: true; wamid: string } | (FalhaLigacoes & { incerto?: true })> {
  try {
    const r = await chamar(
      token,
      `${urlDoNumero(phoneId)}/messages`,
      { method: "POST", corpo },
      opcoes,
    );
    const codigo = lerNumero(r.corpo, "error", "code");
    if (
      porModelo &&
      r.status >= 400 &&
      r.status < 500 &&
      codigo !== undefined &&
      ERROS_MODELO_NO_ENVIO.has(codigo)
    ) {
      return { ...msgLigacoes.metaRecusou(), mensagem: MENSAGEM_MODELO_INDISPONIVEL };
    }
    const falha = falhaMeta(r, msgLigacoes.metaRecusou);
    // a Meta respondeu com erro: no 4xx (o 429 também), ela recusou e nada saiu; no 5xx, não dá
    // para saber se o pedido chegou ao lead
    if (falha) return r.status >= 500 ? { ...falha, incerto: true } : falha;
    const msgs = ler(r.corpo, "messages");
    const wamid = Array.isArray(msgs) ? lerTexto(msgs[0], "id") : undefined;
    return wamid ? { ok: true, wamid } : { ...msgLigacoes.metaFora(), incerto: true };
  } catch (e) {
    // o prazo ou a rede: o pedido pode ter chegado à Meta (spec, seção 3)
    return { ...falhaDoErroMeta(e), incerto: true };
  }
}

/**
 * Manda o pedido de permissão ao lead `para` (só dígitos), como a mensagem interativa (dentro das
 * 24 h). Devolve o wamid. A falha com `incerto` (o prazo, a rede, o 5xx ou a resposta sem o wamid)
 * pode ter saído: o servidor deixa a reserva do pedido sem confirmar, e não como falha
 * (spec, seção 3).
 */
export async function pedirPermissaoMeta(
  token: string,
  phoneId: string,
  para: string,
  texto: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; wamid: string } | (FalhaLigacoes & { incerto?: true })> {
  if (!PHONE_ID.test(phoneId) || !/^\d{8,15}$/.test(para)) return msgLigacoes.metaTokenInvalido();
  return enviarPedido(token, phoneId, corpoPedidoPermissao(para, texto), false, opcoes);
}

/**
 * Manda o pedido de permissão pelo modelo aprovado (fora das 24 h). O mesmo contrato do
 * pedirPermissaoMeta: o wamid, ou a falha (com `incerto` quando pode ter saído). A resposta do lead
 * chega igual (call_permission_reply, com o context.id = o wamid deste envio).
 */
export async function pedirPermissaoPorModeloMeta(
  token: string,
  phoneId: string,
  para: string,
  modelo: { nome: string; idioma: string },
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; wamid: string } | (FalhaLigacoes & { incerto?: true })> {
  if (!PHONE_ID.test(phoneId) || !/^\d{8,15}$/.test(para) || !NOME_MODELO.test(modelo.nome)) {
    return msgLigacoes.metaTokenInvalido();
  }
  return enviarPedido(token, phoneId, corpoPedidoPorModelo(para, modelo), true, opcoes);
}

// ---------- o modelo do pedido de permissão (spec, seção 3, 24/11/2026) ----------
//
// POST /<WABA>/message_templates cria (categoria UTILITY, pt_BR, o corpo e o componente
// call_permission_request); GET /<id do modelo> lê o status, o motivo da recusa, a categoria e o
// texto; GET /<WABA>/message_templates?name= acha pelo nome (a criação que esbarra num nome ocupado
// adota o modelo, se ele for um pedido de permissão em pt_BR); POST /<id do modelo> edita (a Meta
// deixa editar o aprovado 1 vez por dia e 10 por mês, o recusado e o pausado sem limite, e o em
// análise nunca: 2388039). Precisa da permissão whatsapp_business_management no token.

const NOME_MODELO = /^[a-z0-9_]{1,512}$/;
const SO_DIGITOS = /^\d{5,30}$/;
const CAMPOS_MODELO = "id,name,language,status,category,rejected_reason,components";

/** O modelo como a Meta o descreve. */
export type ModeloMeta = {
  id: string;
  nome: string;
  idioma: string;
  /** O status da Meta (APPROVED, PENDING, REJECTED...), em maiúsculas; "" se não veio. */
  status: string;
  /** O rejected_reason (ABUSIVE_CONTENT, PROMOTIONAL...); null sem motivo. */
  rejeicao: string | null;
  /** A categoria que a Meta deu (UTILITY, MARKETING). */
  categoria: string | null;
  /** O texto do corpo (BODY). */
  texto: string | null;
  /**
   * O texto do rodapé (FOOTER); null sem rodapé. A Meta recusa o modelo novo com o mesmo corpo e o
   * mesmo rodapé de um que já existe (Template review, "Duplication").
   */
  rodape: string | null;
  /** O modelo tem o componente call_permission_request (é um pedido de permissão para ligar). */
  pedeLigacao: boolean;
  /**
   * O modelo é só o corpo fixo (sem variável) e o pedido de permissão, como a Ciranda o cria: é o único
   * que sai sem parâmetros e com o texto que a tela e o chat mostram (revisão do Sol, PR #40, achado
   * 4). Com variável no corpo, cabeçalho, rodapé ou botão, ele não serve.
   */
  compativel: boolean;
};

/** A falha das chamadas do modelo; `incerto` = a criação ou a edição pode ter valido. */
export type FalhaModeloMeta = FalhaPedidoDeLigacao & { incerto?: true };

/**
 * Os subcódigos de recusa do conteúdo na criação e na edição (o limite de caracteres, o formato do
 * corpo e das variáveis).
 */
const RECUSAS_DE_TEXTO = new Set([2388040, 2388047, 2388072, 2388073, 2388293, 2388299]);

/**
 * As falhas da Graph API nas chamadas do modelo; null = 2xx. `naoExiste` = a conta ou o modelo que
 * a Meta não achou (o código 100 com o subcódigo 33, o 803 ou o 404).
 */
function falhaModelo(r: RespostaHttp, naoExiste: () => FalhaModeloMeta): FalhaModeloMeta | null {
  if (r.status >= 200 && r.status < 300) return null;
  const codigo = lerNumero(r.corpo, "error", "code");
  const sub = lerNumero(r.corpo, "error", "error_subcode");
  if (codigo === 190 || r.status === 401) return msgPedido.tokenInvalido();
  // o nome já é de outro modelo no idioma (2388024), ou de um apagado há menos de 30 dias (2388023)
  if (sub === 2388024 || sub === 2388023) return msgPedido.nomeOcupado();
  if (sub === 2388039) return msgPedido.limiteDeEdicoes(null);
  if (sub !== undefined && RECUSAS_DE_TEXTO.has(sub)) return msgPedido.textoRecusado();
  if (codigo === 4 || codigo === 17 || codigo === 32 || codigo === 613 || codigo === 80007) {
    return msgPedido.metaMuitas();
  }
  if (r.status === 429) return msgPedido.metaMuitas();
  if (codigo === 803 || r.status === 404 || (codigo === 100 && sub === 33)) return naoExiste();
  if (codigo === 10 || codigo === 200 || (codigo !== undefined && codigo > 200 && codigo < 300)) {
    return msgPedido.semPermissaoModelos();
  }
  if (r.status === 403) return msgPedido.semPermissaoModelos();
  if (r.status >= 400 && r.status < 500) return msgPedido.metaRecusou();
  return { ...msgPedido.metaFora(), incerto: true };
}

function falhaDoErroModelo(e: unknown): FalhaModeloMeta {
  if (e instanceof TempoEsgotado) return { ...msgPedido.metaTempo(), incerto: true };
  if (e instanceof FalhaDeRede) return { ...msgPedido.metaSemRede(), incerto: true };
  return { ...msgPedido.metaFora(), incerto: true };
}

/** Os componentes do modelo: o corpo (o texto) e o pedido de permissão. */
export function componentesDoModelo(texto: string) {
  return [{ type: "body", text: texto }, { type: "call_permission_request" }];
}

/** O corpo do POST que cria o modelo do pedido. */
export function corpoCriarModelo(nome: string, texto: string) {
  return {
    name: nome,
    language: IDIOMA_MODELO_PEDIDO,
    category: CATEGORIA_MODELO_PEDIDO,
    components: componentesDoModelo(texto),
  };
}

/** Um modelo vindo da Meta (o GET por id ou um item da lista); null fora do formato. */
function lerModeloMeta(v: unknown): ModeloMeta | null {
  const id = lerTexto(v, "id");
  if (!id || !SO_DIGITOS.test(id)) return null;
  const componentes = ler(v, "components");
  let texto: string | null = null;
  let rodape: string | null = null;
  let pedeLigacao = false;
  let corpos = 0;
  let outros = 0;
  if (Array.isArray(componentes)) {
    for (const c of componentes) {
      const tipo = (lerTexto(c, "type") ?? "").trim().toUpperCase();
      if (tipo === "BODY") {
        corpos += 1;
        texto = lerTexto(c, "text") ?? texto;
      } else if (tipo === "CALL_PERMISSION_REQUEST") pedeLigacao = true;
      else {
        if (tipo === "FOOTER") rodape = lerTexto(c, "text") ?? rodape;
        outros += 1;
      }
    }
  }
  const corpoFixo = !!texto?.trim() && !/\{\{|\}\}/.test(texto);
  return {
    id,
    nome: lerTexto(v, "name") ?? "",
    idioma: lerTexto(v, "language") ?? "",
    status: (lerTexto(v, "status") ?? "").trim().toUpperCase(),
    rejeicao: lerTexto(v, "rejected_reason") ?? null,
    categoria: lerTexto(v, "category") ?? null,
    texto,
    rodape,
    pedeLigacao,
    compativel: pedeLigacao && corpos === 1 && outros === 0 && corpoFixo,
  };
}

/**
 * O número `phoneId` está na conta `wabaId`? (GET /<WABA>/phone_numbers, revisão do Sol, PR #40,
 * achado 7: o modelo só é criado na conta do número). Lê até 5 páginas de 100.
 */
export async function numeroNaContaMeta(
  token: string,
  wabaId: string,
  phoneId: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; esta: boolean } | FalhaModeloMeta> {
  if (!SO_DIGITOS.test(wabaId)) return msgPedido.wabaInvalido();
  const busca = new URLSearchParams({ fields: "id", limit: "100" });
  let url: string | null =
    `${META_GRAPH}/${encodeURIComponent(wabaId)}/phone_numbers?${busca.toString()}`;
  try {
    for (let pagina = 0; url && pagina < 5; pagina++) {
      const r = await chamar(token, url, { method: "GET" }, opcoes);
      const falha = falhaModelo(r, msgPedido.wabaInvalido);
      if (falha) return { ok: false, erro: falha.erro, mensagem: falha.mensagem };
      const lista = ler(r.corpo, "data");
      if (!Array.isArray(lista)) return msgPedido.metaFora();
      if (lista.some((n) => lerTexto(n, "id") === phoneId)) return { ok: true, esta: true };
      // a próxima página, só no endereço da Graph API (o token não vai a outro lugar)
      const proxima = lerTexto(r.corpo, "paging", "next");
      url = proxima && proxima.startsWith(`${META_GRAPH}/`) ? proxima : null;
    }
    return { ok: true, esta: false };
  } catch (e) {
    const f = falhaDoErroModelo(e);
    return { ok: false, erro: f.erro, mensagem: f.mensagem };
  }
}

/** Cria o modelo do pedido na conta `wabaId`. Devolve o id, o status e a categoria que a Meta deu. */
export async function criarModeloPedidoMeta(
  token: string,
  wabaId: string,
  modelo: { nome: string; texto: string },
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; id: string; status: string; categoria: string | null } | FalhaModeloMeta> {
  if (!SO_DIGITOS.test(wabaId)) return msgPedido.wabaInvalido();
  if (!NOME_MODELO.test(modelo.nome)) return msgPedido.metaRecusou();
  try {
    const r = await chamar(
      token,
      `${META_GRAPH}/${encodeURIComponent(wabaId)}/message_templates`,
      { method: "POST", corpo: corpoCriarModelo(modelo.nome, modelo.texto) },
      opcoes,
    );
    const falha = falhaModelo(r, msgPedido.wabaInvalido);
    if (falha) return falha;
    const id = lerTexto(r.corpo, "id");
    if (!id || !SO_DIGITOS.test(id)) return { ...msgPedido.metaFora(), incerto: true };
    return {
      ok: true,
      id,
      status: (lerTexto(r.corpo, "status") ?? "").trim().toUpperCase(),
      categoria: lerTexto(r.corpo, "category") ?? null,
    };
  } catch (e) {
    return falhaDoErroModelo(e);
  }
}

/** Lê o modelo pelo id. A falha com `naoExiste` = a Meta não o achou (apagado, ou de outra conta). */
export async function lerModeloPedidoMeta(
  token: string,
  modeloId: string,
  opcoes?: OpcoesValidacao,
): Promise<({ ok: true } & ModeloMeta) | (FalhaModeloMeta & { naoExiste?: true })> {
  if (!SO_DIGITOS.test(modeloId)) return { ...msgPedido.metaFora(), naoExiste: true };
  const busca = new URLSearchParams({ fields: CAMPOS_MODELO });
  try {
    const r = await chamar(
      token,
      `${META_GRAPH}/${encodeURIComponent(modeloId)}?${busca.toString()}`,
      { method: "GET" },
      opcoes,
    );
    let sumiu = false;
    const falha = falhaModelo(r, () => {
      sumiu = true;
      return msgPedido.metaFora();
    });
    if (falha) return sumiu ? { ...falha, naoExiste: true } : falha;
    const m = lerModeloMeta(r.corpo);
    return m ? { ok: true, ...m } : msgPedido.metaFora();
  } catch (e) {
    return falhaDoErroModelo(e);
  }
}

/**
 * Acha o modelo `nome` no idioma do pedido (pt_BR) na conta `wabaId`. null = não há. Pede a lista
 * filtrada pelo nome e confere o nome e o idioma de cada item (o filtro da Meta não é a garantia).
 */
export async function buscarModeloPedidoMeta(
  token: string,
  wabaId: string,
  nome: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; modelo: ModeloMeta | null } | FalhaModeloMeta> {
  if (!SO_DIGITOS.test(wabaId)) return msgPedido.wabaInvalido();
  const busca = new URLSearchParams({ name: nome, fields: CAMPOS_MODELO, limit: "100" });
  try {
    const r = await chamar(
      token,
      `${META_GRAPH}/${encodeURIComponent(wabaId)}/message_templates?${busca.toString()}`,
      { method: "GET" },
      opcoes,
    );
    const falha = falhaModelo(r, msgPedido.wabaInvalido);
    if (falha) return { ok: false, erro: falha.erro, mensagem: falha.mensagem };
    const lista = ler(r.corpo, "data");
    if (!Array.isArray(lista)) return msgPedido.metaFora();
    const modelo =
      lista
        .map(lerModeloMeta)
        .find(
          (m): m is ModeloMeta => !!m && m.nome === nome && m.idioma === IDIOMA_MODELO_PEDIDO,
        ) ?? null;
    return { ok: true, modelo };
  } catch (e) {
    const f = falhaDoErroModelo(e);
    return { ok: false, erro: f.erro, mensagem: f.mensagem };
  }
}

/**
 * Troca o texto do modelo (a Meta troca todos os componentes pelos do pedido e manda para a análise
 * de novo). A falha "limite_de_edicoes" é o 2388039: o modelo em análise, ou o aprovado que já
 * passou de 1 edição por dia (ou 10 por mês).
 */
export async function editarModeloPedidoMeta(
  token: string,
  modeloId: string,
  texto: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true } | FalhaModeloMeta> {
  if (!SO_DIGITOS.test(modeloId)) return msgPedido.metaFora();
  try {
    const r = await chamar(
      token,
      `${META_GRAPH}/${encodeURIComponent(modeloId)}`,
      { method: "POST", corpo: { components: componentesDoModelo(texto) } },
      opcoes,
    );
    const falha = falhaModelo(r, msgPedido.metaFora);
    if (falha) return falha;
    return ler(r.corpo, "success") === false ? msgPedido.metaFora() : { ok: true };
  } catch (e) {
    return falhaDoErroModelo(e);
  }
}

/** O corpo que liga a permissão automática de 7 dias para quem ligou (callback). */
export const CORPO_LIGAR_CALLBACK = { calling: { callback_permission_status: "ENABLED" } } as const;

/** Liga o callback no número (o upgrade de quem ativou antes da ligação de saída). */
export async function ligarCallbackMeta(
  token: string,
  phoneId: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true } | FalhaLigacoes> {
  if (!PHONE_ID.test(phoneId)) return msgLigacoes.metaTokenInvalido();
  try {
    const r = await chamar(
      token,
      `${urlDoNumero(phoneId)}/settings`,
      { method: "POST", corpo: CORPO_LIGAR_CALLBACK },
      opcoes,
    );
    return falhaMeta(r, msgLigacoes.metaRecusou) ?? { ok: true };
  } catch (e) {
    return falhaDoErroMeta(e);
  }
}
