// O pedido de permissão para ligar (spec, seção 3; decisão de 24/11/2026): o
// texto padrão, que o admin edita em Ligações → Ajustes, e o modelo (template) da Meta que leva o
// pedido fora das 24 h. Puro: nada aqui toca no banco nem na rede, e a tela também importa.
//
// - Dentro das 24 h da última mensagem do lead, o pedido sai como a mensagem interativa
//   call_permission_request, com o texto padrão (ou o que a equipe escreveu para aquele lead).
// - Fora delas, sai pelo modelo aprovado pela Meta (categoria UTILITY, idioma pt_BR, o corpo e o
//   componente call_permission_request), com o texto do modelo, sem edição.
// - O estado fica em conexoes.parametros.ligacoesPermissao (o texto e o modelo da conta da Meta
//   desta conexão). O estado do modelo (em análise, aprovado, recusado) não é guardado: a tela
//   consulta a Meta a cada vez.

/** Chave de conexoes.parametros onde ficam o texto padrão e o modelo do pedido. */
export const CHAVE_PERMISSAO = "ligacoesPermissao";

/**
 * O texto padrão do pedido (white label: sem nome de empresa nem de produto, neutro, para a Meta não
 * o tomar por promoção).
 */
export const TEXTO_PEDIDO_PADRAO =
  "Podemos te ligar por aqui, pelo WhatsApp? Se puder, toque em permitir.";

/**
 * O tamanho máximo do texto do pedido: 1.024 caracteres, o limite da Meta para o corpo do modelo
 * (BODY) e para o corpo da mensagem interativa.
 */
export const MAX_TEXTO_PEDIDO = 1024;

/** O nome do modelo na conta da Meta; com o nome ocupado, a criação tenta _2, _3... */
export const NOME_MODELO_PEDIDO = "pedido_permissao_ligacao";
/**
 * Quantos nomes a criação tenta, a partir do seguinte ao do modelo que está sendo trocado (o
 * NOME_MODELO_PEDIDO, numa conta sem modelo). Até a reconferência do Sol no PR #40, eram 5, sempre
 * desde o nome base.
 */
export const NOMES_MODELO_TENTADOS = 20;
export const IDIOMA_MODELO_PEDIDO = "pt_BR";
/**
 * A categoria pedida na criação. A Meta aceita MARKETING ou UTILITY para o pedido de permissão; desde
 * 9/4/2025, o UTILITY que ela julga marketing é aprovado como MARKETING (não recusado).
 */
export const CATEGORIA_MODELO_PEDIDO = "UTILITY";

export function nomeDoModelo(n: number): string {
  return n <= 1 ? NOME_MODELO_PEDIDO : `${NOME_MODELO_PEDIDO}_${n}`;
}

/** O número do nome (pedido_permissao_ligacao = 1, _2 = 2...); null = não é um nome da Ciranda. */
export function numeroDoNome(nome: string): number | null {
  if (nome === NOME_MODELO_PEDIDO) return 1;
  const m = new RegExp(`^${NOME_MODELO_PEDIDO}_(\\d{1,4})$`).exec(nome);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n >= 2 ? n : null;
}

/**
 * O estado do modelo como a Ciranda conta:
 * - sem_waba: a conexão não tem o ID da conta do WhatsApp Business (o modelo mora nela);
 * - sem_modelo: ainda não foi criado (ou foi apagado na Meta);
 * - em_analise: PENDING ou IN_APPEAL (a análise leva até 24 h);
 * - aprovado: APPROVED, o único que sai;
 * - recusado: REJECTED (o motivo vem no rejected_reason);
 * - pausado: PAUSED (as respostas ruins dos clientes);
 * - desativado: DISABLED, LIMIT_EXCEEDED ou ARCHIVED (a Meta não deixa editar: só criar outro);
 * - incompativel: o modelo foi mudado fora da Ciranda e não é mais só o corpo fixo e o pedido de
 *   permissão (tem variável, cabeçalho, rodapé ou botão): ele não sai como a Ciranda o manda, sem
 *   variáveis, e o texto não seria o que a tela e o chat mostram (revisão do Sol, PR #40, achado 4);
 * - nao_conferido: não deu para ler o modelo na Meta agora.
 */
export const ESTADOS_MODELO = [
  "sem_waba",
  "sem_modelo",
  "em_analise",
  "aprovado",
  "recusado",
  "pausado",
  "desativado",
  "incompativel",
  "nao_conferido",
] as const;
export type EstadoModeloPedido = (typeof ESTADOS_MODELO)[number];

/** O status da Meta (WhatsAppBusinessHSMStatus) como a Ciranda conta. */
export function estadoDoModeloMeta(status: string | null | undefined): EstadoModeloPedido {
  switch ((status ?? "").trim().toUpperCase()) {
    case "APPROVED":
      return "aprovado";
    case "PENDING":
    case "IN_APPEAL":
      return "em_analise";
    case "REJECTED":
      return "recusado";
    case "PAUSED":
      return "pausado";
    case "DISABLED":
    case "LIMIT_EXCEEDED":
    case "ARCHIVED":
      return "desativado";
    case "DELETED":
    case "PENDING_DELETION":
      return "sem_modelo";
    default:
      return "nao_conferido";
  }
}

/** O rejected_reason da Meta (WhatsAppBusinessHSMRejectionReason), em português. */
const MOTIVOS_RECUSA: Record<string, string> = {
  ABUSIVE_CONTENT: "a Meta achou o texto abusivo ou ameaçador",
  CATEGORY_NOT_AVAILABLE: "a categoria do modelo não está disponível nesta conta",
  INCORRECT_CATEGORY: "a Meta achou que a categoria não combina com o texto",
  INVALID_FORMAT: "a Meta não aceitou o formato do texto",
  PROMOTIONAL: "a Meta achou o texto promocional",
  SCAM: "a Meta achou o texto parecido com golpe",
  TAG_CONTENT_MISMATCH: "o texto não combina com o tipo de modelo",
};

/** O motivo da recusa em português; null sem motivo (NONE) ou com um que a Ciranda não conhece. */
export function motivoDaRecusa(v: unknown): string | null {
  return typeof v === "string" ? (MOTIVOS_RECUSA[v.trim().toUpperCase()] ?? null) : null;
}

/** A categoria que a Meta deu ao modelo, como a tela mostra. */
export type CategoriaModelo = "utilidade" | "marketing";

export function categoriaDoModelo(v: unknown): CategoriaModelo | null {
  const c = typeof v === "string" ? v.trim().toUpperCase() : "";
  return c === "UTILITY" ? "utilidade" : c === "MARKETING" ? "marketing" : null;
}

// ---------- o que fica gravado ----------

/** O modelo gravado em conexoes.parametros.ligacoesPermissao.modelo. */
export type ModeloGravado = {
  /** A conta (WABA) onde ele foi criado: com outra conta na conexão, ele não vale. */
  wabaId: string;
  /** O id do modelo na Meta. */
  id: string;
  nome: string;
  idioma: string;
  /** O texto mandado à Meta na criação ou na última edição. */
  texto: string;
  /** ISO 8601: quando o texto foi mandado. */
  enviadoEm: string;
  /**
   * As edições do modelo já aprovado nos últimos 30 dias (ISO 8601): a Meta deixa 1 a cada 24 h e
   * 10 a cada 30 dias. O recusado e o pausado se editam sem limite e não entram aqui.
   */
  edicoes: string[];
  /**
   * A revisão do texto que a Ciranda mandou: sobe a cada criação ou edição feita pela Ciranda. O envio
   * pelo modelo confere que ela não mudou entre a leitura e o envio (revisão do Sol, PR #40).
   */
  revisao: number;
};

/** Uma trava das idas à Meta com o modelo: quem a pegou e até quando vale (ISO 8601). */
export type TravaPedido = { dono: string; ate: string };

/**
 * As travas do modelo nesta conexão (revisão do Sol, PR #40, achados 2 e 3): a sincronia (criar ou
 * editar) é uma de cada vez e não começa com um envio pelo modelo em andamento; os envios são vários
 * ao mesmo tempo e não começam com uma sincronia em andamento. A trava vence sozinha (o Worker que
 * parou no meio não a segura para sempre).
 */
export type TravasPedido = { edicao: TravaPedido | null; envios: TravaPedido[] };

/** O que fica em conexoes.parametros.ligacoesPermissao. */
export type PermissaoGravada = {
  versao: 1;
  /** O texto padrão do pedido; null = o do produto (TEXTO_PEDIDO_PADRAO). */
  texto: string | null;
  /** null = o modelo ainda não foi criado (ou sumiu da Meta). */
  modelo: ModeloGravado | null;
  /**
   * O nome do último modelo da Ciranda em cada conta (WABA → nome), mesmo quando ele some da Meta: a
   * recriação começa no nome seguinte (3ª conferência do Sol, PR #40, item 2; recomeçar no nome base
   * podia religar um modelo antigo). Um nome por conta (4ª conferência, item 2): criar na conta B não
   * apaga o último nome da A.
   */
  ultimosNomes: Record<string, string>;
  travas: TravasPedido;
  /** ISO 8601, a cada gravação; "" = nunca gravado. */
  atualizadoEm: string;
};

export const PERMISSAO_VAZIA: PermissaoGravada = {
  versao: 1,
  texto: null,
  modelo: null,
  ultimosNomes: {},
  travas: { edicao: null, envios: [] },
  atualizadoEm: "",
};

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function textoOuNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

const SO_DIGITOS = /^\d{5,30}$/;

function lerModeloGravado(v: unknown): ModeloGravado | null {
  if (!ehObjeto(v)) return null;
  const wabaId = textoOuNull(v["wabaId"]);
  const id = textoOuNull(v["id"]);
  const nome = textoOuNull(v["nome"]);
  const texto = textoOuNull(v["texto"]);
  if (!wabaId || !SO_DIGITOS.test(wabaId) || !id || !SO_DIGITOS.test(id) || !nome || !texto) {
    return null;
  }
  const edicoes = Array.isArray(v["edicoes"])
    ? v["edicoes"].filter(
        (x): x is string => typeof x === "string" && Number.isFinite(Date.parse(x)),
      )
    : [];
  return {
    wabaId,
    id,
    nome,
    idioma: textoOuNull(v["idioma"]) ?? IDIOMA_MODELO_PEDIDO,
    texto,
    enviadoEm: textoOuNull(v["enviadoEm"]) ?? "",
    edicoes,
    revisao:
      typeof v["revisao"] === "number" && Number.isInteger(v["revisao"]) && v["revisao"] >= 0
        ? v["revisao"]
        : 0,
  };
}

function lerUltimosNomes(v: unknown): Record<string, string> {
  if (!ehObjeto(v)) return {};
  const nomes: Record<string, string> = {};
  for (const [wabaId, nome] of Object.entries(v)) {
    if (SO_DIGITOS.test(wabaId) && typeof nome === "string" && numeroDoNome(nome) !== null) {
      nomes[wabaId] = nome;
    }
  }
  return nomes;
}

/** O nome de número mais alto entre os dois (null = nenhum dos dois é um nome do modelo). */
export function nomeMaisAlto(
  a: string | null | undefined,
  b: string | null | undefined,
): string | null {
  const na = a ? numeroDoNome(a) : null;
  const nb = b ? numeroDoNome(b) : null;
  if (na === null) return nb === null ? null : b!;
  return nb !== null && nb > na ? b! : a!;
}

/** O mapa dos últimos nomes com o do modelo (o mais alto da conta dele fica). */
export function comUltimoNome(
  nomes: Record<string, string>,
  modelo: Pick<ModeloGravado, "wabaId" | "nome"> | null,
): Record<string, string> {
  if (!modelo) return nomes;
  const nome = nomeMaisAlto(nomes[modelo.wabaId], modelo.nome);
  return nome ? { ...nomes, [modelo.wabaId]: nome } : nomes;
}

function lerTrava(v: unknown): TravaPedido | null {
  if (!ehObjeto(v)) return null;
  const dono = textoOuNull(v["dono"]);
  const ate = textoOuNull(v["ate"]);
  return dono && ate && Number.isFinite(Date.parse(ate)) ? { dono, ate } : null;
}

function lerTravas(v: unknown): TravasPedido {
  if (!ehObjeto(v)) return { edicao: null, envios: [] };
  return {
    edicao: lerTrava(v["edicao"]),
    envios: Array.isArray(v["envios"])
      ? v["envios"].map(lerTrava).filter((t): t is TravaPedido => t !== null)
      : [],
  };
}

/** O que está em parametros.ligacoesPermissao; fora do formato, o vazio (ou só o que se lê). */
export function lerPermissaoGravada(parametros: unknown): PermissaoGravada {
  const p = ehObjeto(parametros) ? parametros[CHAVE_PERMISSAO] : undefined;
  if (!ehObjeto(p)) return PERMISSAO_VAZIA;
  const texto = textoOuNull(p["texto"]);
  return {
    versao: 1,
    texto: texto && lerTextoDoPedido(texto, true).ok ? texto.trim() : null,
    modelo: lerModeloGravado(p["modelo"]),
    ultimosNomes: lerUltimosNomes(p["ultimosNomes"]),
    travas: lerTravas(p["travas"]),
    atualizadoEm: textoOuNull(p["atualizadoEm"]) ?? "",
  };
}

// ---------- as travas ----------

/** Quanto vale a trava de um envio pelo modelo: a leitura do modelo e o envio, com folga. */
export const TRAVA_ENVIO_MS = 60_000;
/** Quanto vale a trava de uma sincronia: a criação pode tentar até 5 nomes, com folga. */
export const TRAVA_EDICAO_MS = 150_000;

const viva = (t: TravaPedido | null, agoraMs: number): t is TravaPedido =>
  !!t && Date.parse(t.ate) > agoraMs;

/**
 * Pega a trava `tipo` para `dono` (pura): o gravado novo, ou "ocupada" (a edição com uma edição ou um
 * envio vivos; o envio com uma edição viva). As vencidas saem.
 */
export function pegarTravaPura(
  atual: PermissaoGravada,
  tipo: "edicao" | "envio",
  dono: string,
  agoraMs: number,
): PermissaoGravada | "ocupada" {
  const edicao = viva(atual.travas.edicao, agoraMs) ? atual.travas.edicao : null;
  const envios = atual.travas.envios.filter((t) => viva(t, agoraMs));
  if (edicao && edicao.dono !== dono) return "ocupada";
  const iso = new Date(agoraMs).toISOString();
  if (tipo === "edicao") {
    if (envios.some((t) => t.dono !== dono)) return "ocupada";
    return {
      ...atual,
      travas: { edicao: { dono, ate: new Date(agoraMs + TRAVA_EDICAO_MS).toISOString() }, envios },
      atualizadoEm: iso,
    };
  }
  return {
    ...atual,
    travas: {
      edicao,
      envios: [
        ...envios.filter((t) => t.dono !== dono),
        { dono, ate: new Date(agoraMs + TRAVA_ENVIO_MS).toISOString() },
      ],
    },
    atualizadoEm: iso,
  };
}

/**
 * O prazo total da busca de um nome livre para o modelo (as criações e as buscas pelo nome): no pior
 * caso, 20 de cada, cada uma com o prazo dela (3ª conferência do Sol, PR #40, item 2).
 */
export const PRAZO_CRIACAO_MS = 60_000;

/** A folga além do prazo da chamada à Meta que a trava tem de cobrir antes de cada escrita lá. */
export const FOLGA_TRAVA_MS = 5_000;

/**
 * Antes de cada escrita na Meta (o envio pelo modelo, a criação e a edição; reconferência do Sol, PR
 * #40, item 1): a trava ainda é de `dono` e não venceu, nenhuma outra a passa por cima, e a revisão do
 * modelo é a esperada. Então ela é renovada (vale de novo o tempo inteiro, que cobre o prazo da chamada
 * com folga). null = alguma não confere: nada vai à Meta.
 */
export function renovarTravaPura(
  atual: PermissaoGravada,
  tipo: "edicao" | "envio",
  dono: string,
  revisaoEsperada: number | null,
  agoraMs: number,
): PermissaoGravada | null {
  if ((atual.modelo?.revisao ?? null) !== revisaoEsperada) return null;
  const iso = new Date(agoraMs).toISOString();
  if (tipo === "envio") {
    const minha = atual.travas.envios.find((t) => t.dono === dono);
    if (!minha || !viva(minha, agoraMs)) return null;
    if (viva(atual.travas.edicao, agoraMs)) return null;
    const ate = new Date(agoraMs + TRAVA_ENVIO_MS).toISOString();
    return {
      ...atual,
      travas: {
        ...atual.travas,
        envios: atual.travas.envios.map((t) => (t.dono === dono ? { dono, ate } : t)),
      },
      atualizadoEm: iso,
    };
  }
  const minha = atual.travas.edicao;
  if (!minha || minha.dono !== dono || !viva(minha, agoraMs)) return null;
  return {
    ...atual,
    travas: {
      ...atual.travas,
      edicao: { dono, ate: new Date(agoraMs + TRAVA_EDICAO_MS).toISOString() },
    },
    atualizadoEm: iso,
  };
}

/** Solta a trava de `dono` (pura); null = ela já não está lá. */
export function soltarTravaPura(
  atual: PermissaoGravada,
  dono: string,
  agoraMs: number,
): PermissaoGravada | null {
  const temEdicao = atual.travas.edicao?.dono === dono;
  const temEnvio = atual.travas.envios.some((t) => t.dono === dono);
  if (!temEdicao && !temEnvio) return null;
  return {
    ...atual,
    travas: {
      edicao: temEdicao ? null : atual.travas.edicao,
      envios: atual.travas.envios.filter((t) => t.dono !== dono && viva(t, agoraMs)),
    },
    atualizadoEm: new Date(agoraMs).toISOString(),
  };
}

/** O texto padrão de agora: o que o admin salvou, ou o do produto. */
export function textoPadraoDoPedido(g: Pick<PermissaoGravada, "texto">): string {
  return g.texto ?? TEXTO_PEDIDO_PADRAO;
}

/** O modelo gravado, se ele é da conta (WABA) de agora; null = criar de novo nesta conta. */
export function modeloDaConta(
  g: Pick<PermissaoGravada, "modelo">,
  wabaId: string | null,
): ModeloGravado | null {
  return wabaId && g.modelo && g.modelo.wabaId === wabaId ? g.modelo : null;
}

/** O ID da conta do WhatsApp Business guardado na conexão (só dígitos); null = falta. */
export function wabaDosParametros(parametros: unknown): string | null {
  const w = ehObjeto(parametros) ? parametros["wabaId"] : undefined;
  const t = typeof w === "string" ? w.trim() : "";
  return SO_DIGITOS.test(t) ? t : null;
}

// ---------- a conexão que a requisição usa (5ª conferência do Sol, PR #40) ----------

/** O número (phoneId) da conexão: o de parametros, ou o id externo. */
export function numeroDaConexao(parametros: unknown, idExterno: string): string {
  const v = ehObjeto(parametros) ? parametros["phoneId"] : undefined;
  return typeof v === "string" && v.trim() ? v.trim() : idExterno;
}

/**
 * A conexão como a requisição a leu: o WABA e o número (phoneId) que ela usa na Meta, com o token
 * da mesma leitura.
 */
export type ConexaoUsada = { wabaId: string | null; phoneId: string };

export function conexaoUsada(c: { parametros: unknown; id_externo: string }): ConexaoUsada {
  return {
    wabaId: wabaDosParametros(c.parametros),
    phoneId: numeroDaConexao(c.parametros, c.id_externo),
  };
}

/** A linha da conexão, como a gravação do pedido a lê. */
export type LinhaDaConexao = {
  status: string;
  ativa: boolean;
  parametros: unknown;
  id_externo: string;
};

/**
 * A conexão continua a da leitura: ativa (a troca de número desativa a antiga e apaga os segredos
 * dela, mas deixa o status "conectada"), com o mesmo número e, com `comWaba`, o mesmo WABA. Não olha
 * o status: a conferência logo antes do POST não recusa a conexão com um `erro` gravado por um
 * diagnóstico antigo, que manda e confirma normalmente (6ª conferência do Sol, PR #40, item 2).
 */
export function mesmaConexao(
  linha: Pick<LinhaDaConexao, "ativa" | "parametros" | "id_externo">,
  usada: ConexaoUsada,
  comWaba: boolean,
): boolean {
  if (linha.ativa !== true) return false;
  const agora = conexaoUsada(linha);
  return agora.phoneId === usada.phoneId && (!comWaba || agora.wabaId === usada.wabaId);
}

/**
 * Por que a linha não aceita uma gravação do pedido (null = aceita):
 * - conexao_com_problema: a conexão não está conectada;
 * - conexao_mudou: ela foi desativada ou, com `usada`, o WABA ou o número não são mais os da leitura.
 */
export function linhaNaoAceita(
  linha: LinhaDaConexao,
  usada: ConexaoUsada | null,
): "conexao_com_problema" | "conexao_mudou" | null {
  if (linha.status !== "conectada") return "conexao_com_problema";
  if (linha.ativa !== true) return "conexao_mudou";
  return !usada || mesmaConexao(linha, usada, true) ? null : "conexao_mudou";
}

// ---------- o texto ----------

export type TextoLido = { ok: true; texto: string } | { ok: false; mensagem: string };

/**
 * O texto do pedido, aparado: de 1 a MAX_TEXTO_PEDIDO caracteres. Para o modelo, sem "{{" nem "}}":
 * a Meta trata como variável, e o pedido sai sem variáveis (o mesmo texto para todo lead).
 */
export function lerTextoDoPedido(bruto: unknown, paraModelo: boolean): TextoLido {
  if (typeof bruto !== "string") return { ok: false, mensagem: "Escreva o texto do pedido." };
  const texto = bruto.trim();
  if (!texto) return { ok: false, mensagem: "Escreva o texto do pedido." };
  if (texto.length > MAX_TEXTO_PEDIDO) {
    return {
      ok: false,
      mensagem: `O texto do pedido pode ter até ${MAX_TEXTO_PEDIDO.toLocaleString("pt-BR")} caracteres (a Meta não aceita mais).`,
    };
  }
  if (paraModelo && (texto.includes("{{") || texto.includes("}}"))) {
    return {
      ok: false,
      mensagem: "Tire as chaves duplas ({{ }}): no modelo da Meta, elas viram variáveis.",
    };
  }
  return { ok: true, texto };
}

// ---------- as edições do modelo aprovado ----------

const DIA_MS = 24 * 60 * 60 * 1000;
const MES_MS = 30 * DIA_MS;
/** A Meta deixa editar o modelo aprovado 1 vez a cada 24 h e 10 vezes a cada 30 dias. */
export const EDICOES_POR_MES = 10;

/** As edições dos últimos 30 dias, da mais velha para a mais nova (para gravar de volta). */
export function edicoesRecentes(edicoes: readonly string[], agoraMs: number): string[] {
  return edicoes
    .filter((e) => {
      const t = Date.parse(e);
      return Number.isFinite(t) && agoraMs - t < MES_MS;
    })
    .sort((a, b) => Date.parse(a) - Date.parse(b));
}

/**
 * Quando a Meta volta a deixar editar o modelo aprovado (ISO 8601), pelas edições que a Ciranda fez;
 * null = já dá. A edição feita fora da Ciranda (no Gerenciador do WhatsApp) não conta aqui: a recusa da
 * Meta, se vier, diz o mesmo.
 */
export function edicaoLiberadaEm(edicoes: readonly string[], agoraMs: number): string | null {
  const recentes = edicoesRecentes(edicoes, agoraMs);
  let libera = 0;
  const ultima = recentes[recentes.length - 1];
  if (ultima && agoraMs - Date.parse(ultima) < DIA_MS) libera = Date.parse(ultima) + DIA_MS;
  if (recentes.length >= EDICOES_POR_MES) {
    const vira = Date.parse(recentes[recentes.length - EDICOES_POR_MES]!) + MES_MS;
    libera = Math.max(libera, vira);
  }
  return libera > agoraMs ? new Date(libera).toISOString() : null;
}

// ---------- o que a tela recebe ----------

/** O modelo como a tela mostra. */
export type ModeloPedidoTela = {
  estado: EstadoModeloPedido;
  /** O motivo da recusa, em português (null sem motivo conhecido). */
  motivo: string | null;
  /** O texto que está no modelo (o aprovado, ou o que está em análise); null sem modelo. */
  texto: string | null;
  /** A categoria que a Meta deu (ela pode passar de utilidade para marketing); null sem modelo. */
  categoria: CategoriaModelo | null;
  /**
   * ISO 8601: quando a Meta volta a deixar editar o modelo aprovado (1 vez por dia e 10 por mês);
   * null = já dá, ou não se aplica.
   */
  editarDeNovoEm: string | null;
};

/** O cartão do pedido em Ligações → Ajustes (só o admin). */
export type PedidoDeLigacaoTela = {
  /** O texto padrão de agora. */
  texto: string;
  /** O texto é o do produto (ninguém editou). */
  doProduto: boolean;
  modelo: ModeloPedidoTela;
  /** O texto padrão é diferente do que está no modelo: falta mandar para a análise da Meta. */
  modeloDesatualizado: boolean;
};

export type ErroPedidoDeLigacao =
  | "sem_acesso"
  | "sem_conexao_meta"
  /** a conexão da Meta está com problema (o cartão WhatsApp): o texto não se grava agora */
  | "conexao_com_problema"
  | "sem_waba"
  | "texto_invalido"
  | "meta_token_invalido"
  /** o token não tem whatsapp_business_management (a permissão de gerenciar os modelos) */
  | "sem_permissao_modelos"
  /** a Meta não achou a conta (WABA) do ID guardado */
  | "waba_invalido"
  /** todos os nomes tentados já são de outros modelos da conta */
  | "nome_ocupado"
  /** o modelo está em análise: a Meta não deixa editar */
  | "em_analise"
  /** a Meta deixa editar o modelo aprovado 1 vez por dia e 10 por mês */
  | "limite_de_edicoes"
  /** a Meta recusou o texto ou o formato do modelo */
  | "texto_recusado"
  /** outra criação ou edição, ou um envio pelo modelo, está em andamento (a trava da conexão) */
  | "modelo_ocupado"
  /** a conexão foi desativada (a troca de número) ou mudou de WABA ou de número no meio */
  | "conexao_mudou"
  | "meta_recusou"
  | "provedor_fora"
  | "tempo_esgotado"
  | "erro_ao_ler"
  | "erro_ao_gravar";

export type FalhaPedidoDeLigacao = { ok: false; erro: ErroPedidoDeLigacao; mensagem: string };
/**
 * O cartão do pedido. `aviso`: o texto foi salvo, mas o modelo da Meta não foi atualizado (por quê e
 * o que fazer).
 */
export type ResultadoPedidoDeLigacao =
  { ok: true; pedido: PedidoDeLigacaoTela; aviso?: string } | FalhaPedidoDeLigacao;

// ---------- os textos ----------

const DIA_E_HORA = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "em 24/11, às 14:00" (horário de Brasília). */
export function quandoEmBrasilia(iso: string): string {
  const p = Object.fromEntries(
    DIA_E_HORA.formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
  );
  return `em ${p["day"]}/${p["month"]}, às ${p["hour"]}:${p["minute"]}`;
}

/**
 * Por que o pedido fora das 24 h não sai pelo modelo agora (a frase depois de "Fora das 24 h, o
 * pedido só sai pelo modelo aprovado pela Meta, e"). O estado "aprovado" não chega aqui.
 */
export function porQueOModeloNaoSai(estado: EstadoModeloPedido, motivo: string | null): string {
  switch (estado) {
    case "sem_waba":
      return "falta o ID da conta do WhatsApp Business. Um admin preenche no cartão WhatsApp, na Configuração.";
    case "sem_modelo":
      return "o modelo ainda não foi criado. Um admin cria em Ligações → Ajustes.";
    case "em_analise":
      return "o modelo ainda está em análise na Meta (leva até 24 h).";
    case "recusado":
      return `a Meta recusou o modelo${motivo ? ` (${motivo})` : ""}. Um admin ajusta o texto em Ligações → Ajustes.`;
    case "pausado":
      return "a Meta pausou o modelo por causa das respostas dos clientes. Um admin revê o texto em Ligações → Ajustes.";
    case "desativado":
      return "a Meta desativou o modelo, e ele não sai mais. Um admin cria outro em Ligações → Ajustes.";
    case "incompativel":
      return "o modelo foi mudado fora da Ciranda (com variável, cabeçalho, rodapé ou botão) e não serve mais. Um admin cria outro em Ligações → Ajustes.";
    default:
      return "não deu para conferir o modelo na Meta agora. Tente de novo em alguns minutos.";
  }
}

/** A frase inteira do pedido fora das 24 h que não sai. */
export function textoForaDaJanela(estado: EstadoModeloPedido, motivo: string | null): string {
  return `O lead não escreve há mais de 24 h. Fora desse prazo, o pedido só sai pelo modelo aprovado pela Meta, e ${porQueOModeloNaoSai(estado, motivo)}`;
}

export const msgPedido = {
  semAcesso: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "sem_acesso",
    mensagem: "Só um admin muda o pedido de permissão.",
  }),
  semConexaoMeta: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "sem_conexao_meta",
    mensagem: "O pedido de permissão só existe com o WhatsApp oficial da Meta conectado.",
  }),
  conexaoComProblema: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "conexao_com_problema",
    mensagem:
      "A conexão do WhatsApp está com problema. Resolva no cartão WhatsApp, na Configuração, e tente de novo.",
  }),
  semWaba: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "sem_waba",
    mensagem:
      "Falta o ID da conta do WhatsApp Business: o modelo do pedido mora nela. Preencha no cartão WhatsApp, na Configuração (Consertar), e tente de novo.",
  }),
  textoInvalido: (mensagem: string): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "texto_invalido",
    mensagem,
  }),
  tokenInvalido: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "meta_token_invalido",
    mensagem:
      "A Meta não aceitou o token da conexão. Conserte o token no cartão WhatsApp, na Configuração, e tente de novo.",
  }),
  semPermissaoModelos: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "sem_permissao_modelos",
    mensagem:
      "O token da conexão não pode gerenciar os modelos de mensagem da conta (a permissão whatsapp_business_management). Gere um token com essa permissão no painel da Meta e troque no cartão WhatsApp, na Configuração.",
  }),
  wabaInvalido: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "waba_invalido",
    mensagem:
      "A Meta não achou a conta do WhatsApp Business deste ID. Confira o ID no cartão WhatsApp, na Configuração (Consertar).",
  }),
  /** Outra criação ou edição do modelo, ou um envio por ele, está em andamento nesta conexão. */
  conexaoMudou: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "conexao_mudou",
    mensagem:
      "A conexão do WhatsApp mudou no meio (outro número, outra conta ou desligada), e nada foi feito nela. Confira o cartão WhatsApp e tente de novo.",
  }),
  modeloOcupado: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "modelo_ocupado",
    mensagem:
      "O modelo está sendo mexido agora (outra mudança, ou um pedido saindo por ele). Tente de novo em alguns segundos.",
  }),
  /** O modelo desativado: a Meta recusa um modelo novo com o mesmo texto (duplicado). */
  desativadoMesmoTexto: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "texto_recusado",
    mensagem:
      "A Meta desativou o modelo de vez. Para criar outro, mude o texto padrão: ela recusa um modelo novo com o mesmo texto.",
  }),
  /** A busca de um nome livre passou do prazo total (a Meta lenta). */
  criacaoDemorou: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "tempo_esgotado",
    mensagem:
      "A Meta demorou para responder à criação do modelo, e a Ciranda parou de tentar nomes. Tente de novo em alguns minutos: o que já foi criado é achado pelo nome.",
  }),
  /** O ID da conta guardado não é a conta (WABA) do número da conexão. */
  wabaDeOutroNumero: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "waba_invalido",
    mensagem:
      "O ID da conta do WhatsApp Business guardado não é a conta deste número. Confira o ID no cartão WhatsApp, na Configuração (Consertar): o modelo só é criado na conta do número.",
  }),
  nomeOcupado: (de = 1, ate = NOMES_MODELO_TENTADOS): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "nome_ocupado",
    mensagem: `A conta da Meta já tem outros modelos com todos os nomes que a Ciranda tentou (de ${nomeDoModelo(de)} a ${nomeDoModelo(ate)}). Apague os que não usa no Gerenciador do WhatsApp e tente de novo.`,
  }),
  /**
   * O modelo novo teria o mesmo corpo e o mesmo rodapé do que está sendo trocado: a Meta recusa o
   * duplicado (Template review, "Duplication"; reconferência do Sol, PR #40, item 4).
   */
  duplicado: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "texto_recusado",
    mensagem:
      "O modelo novo teria o mesmo texto do que ele substitui, e a Meta recusa o duplicado. Mude o texto padrão e salve.",
  }),
  emAnalise: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "em_analise",
    mensagem:
      "O modelo ainda está em análise na Meta, e ela não deixa editar até a análise terminar (leva até 24 h). Tente de novo depois.",
  }),
  limiteDeEdicoes: (quando: string | null): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "limite_de_edicoes",
    mensagem: `A Meta deixa editar o modelo aprovado 1 vez por dia e 10 vezes por mês. ${
      quando ? `Dá para mandar o texto novo ${quandoEmBrasilia(quando)}.` : "Tente de novo amanhã."
    }`,
  }),
  textoRecusado: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "texto_recusado",
    mensagem:
      "A Meta não aceitou o texto do modelo. Reescreva o texto (mais curto, sem links nem chaves) e tente de novo.",
  }),
  metaRecusou: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "meta_recusou",
    mensagem:
      "A Meta recusou o modelo do pedido. Confira o ID da conta do WhatsApp Business e o texto, e tente de novo.",
  }),
  metaMuitas: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "provedor_fora",
    mensagem: "A Meta recebeu tentativas demais. Espere um minuto e tente de novo.",
  }),
  metaFora: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "provedor_fora",
    mensagem:
      "A Meta não respondeu como esperado. Pode ser uma instabilidade passageira: tente de novo em alguns minutos.",
  }),
  metaSemRede: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "provedor_fora",
    mensagem: "Não conseguimos falar com a Meta agora. Tente de novo em alguns minutos.",
  }),
  metaTempo: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "tempo_esgotado",
    mensagem:
      "A Meta demorou para responder, e o modelo pode ter sido criado ou editado mesmo assim. Confira de novo em alguns minutos.",
  }),
  erroAoLer: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "erro_ao_ler",
    mensagem: "Não conseguimos ler o pedido agora. Tente de novo em instantes.",
  }),
  erroAoGravar: (): FalhaPedidoDeLigacao => ({
    ok: false,
    erro: "erro_ao_gravar",
    mensagem: "Não conseguimos salvar o texto agora. Tente de novo em instantes.",
  }),
};
