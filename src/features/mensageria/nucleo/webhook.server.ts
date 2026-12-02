// Webhook dos gateways (spec da mensageria, premissa "Webhook"). Valida, grava o bruto em
// eventos_webhook, traduz e aplica no banco, e responde na hora. Nada de IA aqui.
// Respostas: 404 sem detalhe (gateway ou conexão errados, ou conexão sem os segredos, como a
// desativada), 401 (assinatura), 400 (JSON),
// 200 (gravado; duplicado também) e 500 (erro do banco, para o gateway reenviar).
// Motor acordado (spec): depois de gravar um evento novo, em todo caminho
// (200 processado, 200 pendente, 200 com a tradução que falhou e 500 depois de gravar), pede um
// toque no motor, com teto de 1,5 s e sem mudar a resposta. A reentrega duplicada não toca.
// - O ramo do site (AMBIENTE_SITE: o toque leva a origem do pedido) ficou só para os pacotes da
//   edge não mudarem: desde o PR 4, a rota do site passa o destino da edge (ambienteDoSite, em
//   mensageria/motor-site.server.ts), e o toque é o da edge também lá.
// - Na edge (nina-whatsapp, src/edge/whatsapp.server.ts; spec, §3): o toque
//   garante antes o endereço da edge e a cópia preparada, sem origem; sem o endereço, não toca. O
//   que passa do teto segue depois da resposta (tocarMotor). Pedido recusado (404, 401, 400) não
//   toca nem prepara.
// O mesmo Request chega aqui nos dois: o corpo, a query (?t=, o desafio da Meta) e os cabeçalhos
// (a assinatura) são lidos dele, sem cópia.
import { adaptadorDe } from "../gateways";
import { textoDaRespostaDePermissao } from "../ligacoes/registro";
import {
  atualizarStatus,
  atualizarStatusConexao,
  gravarEvento,
  marcarEventoComErro,
  marcarEventoProcessado,
  registrarEntrada,
  registrarSaidaCelular,
  type MsgBanco,
} from "./banco.server";
import { carregarConexao } from "./conexoes.server";
import { limparPayload } from "./limpeza";
import { AMBIENTE_SITE, type Ambiente } from "./ambiente";
import { acordarMotor, comTeto, tocarMotor, type ResultadoToque } from "./motor.server";
import { segredosCompletos } from "./segredos";
import {
  ErroGateway,
  type AdaptadorGateway,
  type ConexaoServidor,
  type Evento,
  type Identificador,
  type MensagemNormalizada,
} from "./tipos";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function texto(status: number, corpo: string): Response {
  return new Response(corpo, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

const naoEncontrado = () => texto(404, "nao_encontrado");

/** Teto do toque no motor: a Zernio espera a resposta do webhook no máximo 5 s. */
export const TETO_TOQUE_WEBHOOK_MS = 1_500;

/** Código curto e seguro para log e para a coluna erro. */
export function codigoDoErro(erro: unknown): string {
  // ErroGateway: só o código (a mensagem pode trazer o corpo da resposta do gateway).
  const msg = erro instanceof ErroGateway ? erro.codigo : erro instanceof Error ? erro.message : "";
  return /^[a-z0-9_]{1,40}(:[a-z0-9_]{1,60})?$/i.test(msg) ? msg : "erro_interno";
}

/**
 * Formato único do lid no banco: só o valor, sem o sufixo "@lid" (a Z-API manda com ele, a
 * Evolution sem). Assim o mesmo lead é achado pelo lid depois de trocar de gateway. No envio,
 * cada adaptador põe o sufixo de que precisa.
 */
export function idsNormalizados(ids: Identificador[]): Identificador[] {
  return ids.map((i) =>
    i.tipo === "lid" ? { tipo: i.tipo, valor: i.valor.trim().replace(/@lid$/i, "") } : i,
  );
}

/**
 * p_msg de registrar_entrada e registrar_saida_celular. A citação (responde_a_id_externo) vai
 * aparada; vazia ou de outro tipo, sai do p_msg (o banco grava responde_a_id nulo).
 */
export function msgParaBanco(msg: MensagemNormalizada, eventoId: number): MsgBanco {
  const { responde_a_id_externo: citacao, ...resto } = msg;
  const limpa = typeof citacao === "string" ? citacao.trim() : "";
  return {
    ...resto,
    ...(limpa ? { responde_a_id_externo: limpa.slice(0, 300) } : {}),
    evento_id: eventoId,
  };
}

/**
 * Aplica os eventos traduzidos. Todas as funções do banco são idempotentes, então reaplicar o
 * mesmo evento (reentrega ou nova tentativa do ciclo) não duplica nada.
 * pendente = algum status não casou com mensagem nenhuma (o evento fica para nova tentativa).
 * Erro do banco: lança.
 */
export async function aplicarEventos(
  eventos: Evento[],
  conexao: ConexaoServidor,
  eventoId: number,
): Promise<{ pendente: boolean }> {
  let pendente = false;
  for (const ev of eventos) {
    switch (ev.tipo) {
      case "entrada":
        await registrarEntrada(
          conexao.id,
          idsNormalizados(ev.ids),
          ev.nome_whatsapp,
          msgParaBanco(ev.msg, eventoId),
        );
        break;
      case "saida_celular":
        await registrarSaidaCelular(
          conexao.id,
          idsNormalizados(ev.ids),
          msgParaBanco(ev.msg, eventoId),
        );
        break;
      case "status": {
        // o status do pedido de permissão que chega antes da confirmação não acha a mensagem (ainda
        // com o id provisório) e fica pendente; ao gravar o wamid, a ligacao_permissao_confirmar
        // devolve este evento à fila, mesmo esgotado (v13 do 3º envio, 11ª reconferência do Sol 6.2)
        const casaram = await atualizarStatus(conexao.id, ev.id, ev.status, ev.momento);
        if (casaram === 0) pendente = true;
        break;
      }
      case "conexao":
        await atualizarStatusConexao(conexao.id, ev.status, ev.detalhe);
        break;
      case "permissao_ligar":
        // o pedido é reservado antes do envio à Meta e confirmado com o wamid depois. A resposta
        // casa só pelo wamid do pedido (v11 do 3º envio: nunca pelo número). Sem pedido com ele (a
        // confirmação ainda não gravou o wamid, ou o pedido não ficou gravado), ela fica pendente:
        // o webhook responde 200, e a falha aqui já gasta a 1ª das 5 tentativas (falhar_evento).
        // Sobram 4 reaplicações, na 1ª passada das chamadas seguintes do worker, a primeira 30 s
        // depois da chegada. A falha solta a trava (pego_em), e a trava de 2 min não garante
        // intervalo entre elas: duas chamadas seguidas do worker gastam duas (Sol, PR #24; 6ª
        // reconferência do Sol 6.2, achados 2 e 3). A confirmação lenta pode chegar depois das 5:
        // ao gravar o wamid, a ligacao_permissao_confirmar devolve este evento à fila (as tentativas
        // a 0) e acorda o worker, e a reaplicação casa (v12 do 3º envio, 10ª reconferência do Sol
        // 6.2; na v13, o toque é forçado, e o relógio nina-retornos acorda o worker enquanto houver
        // evento pronto). O evento já está gravado aqui, antes da resposta: é ele que a confirmação acha
        if ((await registrarRespostaDePermissao(conexao.id, ev)) === 0) pendente = true;
        break;
      case "ignorar":
        break;
    }
  }
  return { pendente };
}

export const ERRO_TRADUCAO = "traducao_falhou";

// Mantém o import antigo (webhook.test.ts e quem mais usar) funcionando.
export { limparPayload };

/**
 * traduzir nunca deveria lançar. Se lançar (ou não devolver lista), falhou = true: o evento
 * fica pendente com o erro "traducao_falhou", para o ciclo tentar de novo depois que o
 * adaptador for corrigido, e a falha aparece em eventos_webhook.
 */
export function traduzirSeguro(
  adaptador: AdaptadorGateway,
  corpo: unknown,
  conexao: ConexaoServidor,
): { eventos: Evento[]; falhou: boolean } {
  try {
    const eventos = adaptador.traduzir(corpo, conexao);
    return Array.isArray(eventos) ? { eventos, falhou: false } : { eventos: [], falhou: true };
  } catch {
    return { eventos: [], falhou: true };
  }
}

async function sha256Hex(textoCru: string): Promise<string> {
  const dados = new TextEncoder().encode(textoCru);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", dados));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Id do evento: o do adaptador (Zernio); senão, o hash do corpo cru com a conexão, para que a
// reentrega idêntica (Meta, Z-API, Evolution) também caia no índice único.
async function idDoEvento(
  adaptador: AdaptadorGateway,
  req: Request,
  corpo: unknown,
  corpoCru: string,
  conexaoId: string,
): Promise<string> {
  let id: string | null = null;
  try {
    id = adaptador.idEvento?.(req, corpo) ?? null;
  } catch {
    id = null;
  }
  if (id && id.trim() !== "") return id.trim().slice(0, 200);
  return `sha256:${await sha256Hex(`${conexaoId}\n${corpoCru}`)}`;
}

function tipoDoEvento(eventos: Evento[]): string | null {
  const tipos = Array.from(new Set(eventos.map((e) => e.tipo)));
  return tipos.length ? tipos.join(",").slice(0, 100) : null;
}

/**
 * O webhook de um gateway, no site (src/routes/api/public/whatsapp/$gateway/$conexao.ts) ou na edge
 * (src/edge/whatsapp.server.ts). `ambiente` decide só o toque do motor (ambiente.ts); sem ele, o
 * site.
 */
export async function processarWebhook(
  req: Request,
  gateway: string,
  conexaoId: string,
  ambiente: Ambiente = AMBIENTE_SITE,
): Promise<Response> {
  const adaptador = adaptadorDe(gateway);
  if (!adaptador || !UUID.test(conexaoId)) return naoEncontrado();

  let conexao: ConexaoServidor | null;
  try {
    conexao = await carregarConexao(conexaoId);
  } catch (erro) {
    console.error("webhook_conexao", codigoDoErro(erro));
    return texto(500, "erro");
  }
  if (!conexao || conexao.gateway !== adaptador.gateway) return naoEncontrado();
  // Sem todos os segredos (desativada ou gravada incompleta): nem chega ao adaptador, para
  // ninguém validar assinatura com chave vazia.
  if (!segredosCompletos(conexao.gateway, conexao.segredos)) return naoEncontrado();

  if (req.method === "GET") {
    if (!adaptador.responderVerificacao) return naoEncontrado();
    try {
      return adaptador.responderVerificacao(new URL(req.url), conexao) ?? naoEncontrado();
    } catch {
      return naoEncontrado();
    }
  }

  if (req.method !== "POST") return texto(405, "metodo_nao_permitido");

  const corpoCru = await req.text();
  let valido = false;
  try {
    valido = await adaptador.validarWebhook(req, corpoCru, conexao);
  } catch {
    valido = false;
  }
  if (!valido) return texto(401, "nao_autorizado");

  let corpo: unknown;
  try {
    corpo = JSON.parse(corpoCru);
  } catch {
    return texto(400, "json_invalido");
  }

  const { eventos, falhou } = traduzirSeguro(adaptador, corpo, conexao);
  const idEvento = await idDoEvento(adaptador, req, corpo, corpoCru, conexao.id);

  let eventoId: number;
  try {
    const gravado = await gravarEvento(
      adaptador.gateway,
      conexao.id,
      idEvento,
      tipoDoEvento(eventos),
      limparPayload(corpo, Object.values(conexao.segredos)),
    );
    // Reentrega: já gravado. Se ficou pendente, o ciclo do worker termina o serviço.
    if (gravado.duplicado) return texto(200, "ok");
    eventoId = gravado.id;
  } catch (erro) {
    console.error("webhook_gravar", codigoDoErro(erro));
    return texto(500, "erro");
  }

  const resposta = await tratarEventoGravado(eventoId, eventos, falhou, conexao);
  // o evento novo está gravado: o motor acorda (a falha ou o teto não mudam a resposta)
  await comTeto(tocarDoWebhook(req, ambiente), TETO_TOQUE_WEBHOOK_MS, "falhou");
  return resposta;
}

/**
 * O toque do webhook. No site, o de sempre: a origem do pedido. Na edge, o endereço da edge antes
 * (o registro na 1ª vez pode passar do teto de 1,5 s: o tocarMotor protege a operação inteira, que
 * segue depois da resposta).
 */
function tocarDoWebhook(req: Request, ambiente: Ambiente): Promise<ResultadoToque> {
  if (ambiente.via === "site") return acordarMotor(new URL(req.url).origin);
  return tocarMotor({ via: "edge", ref: ambiente.ref });
}

/** O que vem depois de gravar o evento novo: aplicar e marcar. Devolve a resposta ao gateway. */
async function tratarEventoGravado(
  eventoId: number,
  eventos: Evento[],
  falhou: boolean,
  conexao: ConexaoServidor,
): Promise<Response> {
  if (falhou) {
    // gravado: o ciclo tenta de novo; o gateway não precisa reenviar
    console.error("webhook_traduzir", ERRO_TRADUCAO);
    try {
      await marcarEventoComErro(eventoId, ERRO_TRADUCAO);
    } catch {
      // o evento continua pendente de qualquer jeito
    }
    return texto(200, "ok");
  }

  try {
    const { pendente } = await aplicarEventos(eventos, conexao, eventoId);
    if (pendente) await marcarEventoComErro(eventoId, "status_sem_mensagem");
    else await marcarEventoProcessado(eventoId);
  } catch (erro) {
    const codigo = codigoDoErro(erro);
    console.error("webhook_aplicar", codigo);
    try {
      await marcarEventoComErro(eventoId, codigo);
    } catch {
      // o evento continua pendente de qualquer jeito
    }
    return texto(500, "erro");
  }
  return texto(200, "ok");
}

/**
 * A resposta do lead ao pedido de permissão para ligar (spec, seção 3): grava
 * no pedido de ligacao_permissoes que tem o wamid que ela cita (o context.id), e só nele (v11 do 3º
 * envio: da v8 à v10, a resposta sem pedido casava com a reserva pelo número de quem respondeu, um
 * vínculo que não se confere). Cada resposta é uma mensagem do chat, pelo wamid dela, e o pedido
 * fica com a decisão mais recente (v10: o lead pode aceitar o que recusou, e o contrário). Devolve
 * quantos pedidos casaram: 0 = nenhum pedido com o wamid (a confirmação da reserva ainda não o
 * gravou: o evento fica pendente e é reaplicado, e casa quando ela chegar; a confirmação que chega
 * depois das 5 tentativas o devolve à fila, v12 do 3º envio), ou é de outra conexão. Com a
 * confirmação gravando o wamid nesse momento, a função espera o commit dela e casa (v12).
 * Idempotente: a mesma resposta de novo não muda nada. Erro do banco: lança.
 */
async function registrarRespostaDePermissao(
  conexaoId: string,
  ev: Extract<Evento, { tipo: "permissao_ligar" }>,
): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // a resposta no pedido e a mensagem dela no chat (uma por resposta), sem armar a Ciranda. A função
  // entra no types.ts quando o agente do Lovable aplicar o 3º envio (ele o regenera, e o types.ts
  // não se edita à mão): até lá, a chamada passa pelo rpc sem o tipo gerado
  const rpc = supabaseAdmin.rpc as unknown as (
    this: typeof supabaseAdmin,
    nome: string,
    a: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  const { data, error } = await rpc.call(supabaseAdmin, "ligacao_permissao_responder_destino", {
    p_conexao: conexaoId,
    p_pedido_wamid: ev.pedidoId,
    p_resposta: ev.resposta,
    p_permanente: ev.resposta === "aceitou" ? ev.permanente : null,
    p_expira_em: ev.expiraEm,
    p_momento: ev.momento,
    p_texto: textoDaRespostaDePermissao(ev),
    // o wamid da própria resposta (v10 do 3º envio): cada resposta nova é uma mensagem do chat, a
    // repetida não muda nada, e o pedido fica com a decisão mais recente
    p_resposta_wamid: ev.respostaId ?? null,
  });
  if (error) throw new Error("banco_permissao_ligar");
  return typeof data === "number" ? data : Number(data ?? 0);
}
