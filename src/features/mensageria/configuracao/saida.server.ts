// A Ciranda liga para o lead pelo WhatsApp (spec, seções 3 e 4): o estado da
// permissão, o pedido de permissão e a ligação. Para qualquer membro ativo que vê a conversa (a
// leitura dela passa pela RLS do usuário). Ligar e pedir não tiram a conversa de ninguém.
//
// - permissaoDeLigar: só lê. Com um pedido de menos de 24 h sem resposta, responde pelo banco (a
//   tela consulta de 10 em 10 s enquanto espera o lead); senão, consulta a Meta.
// - pedirPermissaoDeLigar: com o pedido liberado pela Meta. Dentro da janela de 24 h, a mensagem
//   interativa, com o texto padrão ou o que a equipe escreveu para o lead; fora dela, o modelo
//   aprovado pela Meta, com o texto dele (decisão de 24/11/2026). Registra antes de enviar: reserva o
//   pedido em ligacao_permissoes (e a mensagem dele no chat, com o texto que vai), manda e confirma a
//   reserva com o wamid.
// - ligarParaLead: com a permissão da Meta, completa a saída do tronco se faltar (quem ativou antes
//   dela), registra a ligação (ligacao_iniciar_saida), manda a ElevenLabs ligar com todas as
//   variáveis (ela não chama o webhook de início na saída) e confirma o id da conversa dela.
//
// A chave da ElevenLabs, o token da Meta, o ligacaoToken e a senha SIP nunca voltam no resultado
// nem vão ao log: o log só leva códigos.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { PRAZO_MS, type Fetch } from "@/features/servidor/http";
import { ligarPeloTronco, ligarSaidaDoTronco } from "@/features/servidor/ligacoes-elevenlabs";
import {
  consultarPermissaoMeta,
  lerSenhaSipMeta,
  ligarCallbackMeta,
  pedirPermissaoMeta,
  pedirPermissaoPorModeloMeta,
  type PermissaoMeta,
} from "@/features/servidor/ligacoes-meta";
import { emSegundoPlano } from "@/lib/segundo-plano";

import type { ContextoUsuario } from "../configuracao.server";
import {
  lerAgente as lerAgenteLinha,
  listarAgentes,
  type LinhaAgente,
} from "../ligacoes/agentes-banco.server";
import {
  confirmarLigacaoDeSaida,
  encerrarLigacao,
  LEAD_COM_EQUIPE,
  lerAgenteDaLigacao,
  lerContextoAtual,
  type AgenteDaLigacao,
  lerLeadDaLigacao,
  modoDaConversa,
} from "../ligacoes/banco.server";
import { agenteAtrasDoContexto, saudacaoDoAgente } from "../ligacoes/contexto";
import { lerLigacoesGravadas } from "../ligacoes/gravadas";
import {
  conexaoUsada,
  lerPermissaoGravada,
  lerTextoDoPedido,
  mesmaConexao,
  numeroDaConexao,
  textoForaDaJanela,
  textoPadraoDoPedido,
  TEXTO_PEDIDO_PADRAO,
  type PermissaoGravada,
} from "../ligacoes/pedido-permissao";
import {
  ehReservaDePermissao,
  idExternoDaLigacao,
  PREFIXO_RESERVA_PERMISSAO,
  RESERVA_ESQUECIDA_MS,
} from "../ligacoes/registro";
import { assinarSessao } from "../ligacoes/sessao";
import {
  DURACAO_MAX_AGENTE_S,
  MAX_OBJETIVO_LIGACAO,
  SEGREDO_TOKEN,
  VARIAVEL_LIGACAO,
  VARIAVEL_SESSAO,
  validadeDaSessao,
  type AgenteIndisponivel,
  type AgenteParaLigar,
  type EstadoPermissaoDeLigar,
  type FalhaLigarSaida,
  type ErroLigarSaida,
  type LigacoesGravadas,
  type MotivoNaoLiga,
  type PedidoDePermissao,
  type PedidoPor,
  type ResultadoAgentesParaLigar,
  type ResultadoLigarParaLead,
  type ResultadoPedirPermissao,
  type ResultadoPermissaoDeLigar,
} from "../ligacoes/tipos";
import { conexaoAtiva, lerChaveIA } from "../nucleo/conexoes.server";
import type { ConexaoServidor } from "../nucleo/tipos";
import { gravarLigacoes } from "./ligacoes-banco.server";
import {
  margemCobre,
  modeloParaPedir,
  pegarTrava,
  renovarTrava,
  soltarTrava,
  type AlvoTrava,
  type ModeloParaPedir,
} from "./permissao-modelo.server";

export type PedidoSaida = { conversaId: string };
/**
 * O pedido de permissão (spec, seção 3): o texto para este lead (só dentro das
 * 24 h; ausente = o padrão) e como a janela mostrou o pedido (`via`; ausente = o servidor decide).
 */
export type PedidoPermissaoSaida = PedidoSaida & { texto?: string; via?: PedidoPor };
/** O pedido de ligar: o agente escolhido e o objetivo (spec). */
export type PedidoLigarSaida = PedidoSaida & { agenteId?: string; objetivo?: string };
export type OpcoesSaida = {
  fetch?: Fetch;
  prazoMs?: number;
  agoraMs?: number;
  /** A espera entre as tentativas de gravar o pedido (os testes trocam por uma que não espera). */
  esperar?: (ms: number) => Promise<void>;
  /** O uuid do id provisório da reserva do pedido (os testes trocam por um fixo). */
  novoId?: () => string;
  /**
   * A hora de agora, lida de novo perto do envio (a janela de 24 h pode fechar durante a requisição:
   * achado 8 da revisão do Sol, PR #40). Sem ele, o agoraMs (testes) ou o relógio.
   */
  relogio?: () => number;
  /** O prazo de cada releitura antes do envio (sem ele, PRAZO_RELEITURA_MS; os testes encurtam). */
  prazoReleituraMs?: number;
};

/**
 * O prazo de cada releitura do pedido de permissão (a da conversa, antes da reserva, e a final, pela
 * reserva; 8ª conferência do Sol, PR #40, item 1). Cada uma é uma consulta pela chave primária, que
 * responde em dezenas de milissegundos; 2 s é uma folga larga para o banco lento, e as duas juntas
 * (4 s no pior caso) ficam abaixo do prazo da chamada à Meta (10 s). Sem o prazo, um Supabase que
 * espera (o 503 com Retry-After: 30) segurava o pedido sem resposta e sem envio, com a reserva
 * "Enviando" no chat, e fechar a aba podia cancelar o Worker antes do envio. Vencido, o GET é
 * abortado e vale como a falha de leitura: a interativa sai com o que foi lido antes (como na main),
 * e o modelo não sai (erro_ao_ler).
 */
export const PRAZO_RELEITURA_MS = 2_000;

/**
 * Faz a leitura com o prazo: vencido, aborta o GET (o abortSignal do supabase-js) e devolve "prazo",
 * mesmo que a leitura não volte depois de abortada.
 */
async function comPrazo<T>(
  ler: (sinal: AbortSignal) => PromiseLike<T>,
  prazoMs: number,
): Promise<T | "prazo"> {
  const controle = new AbortController();
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const venceu = new Promise<"prazo">((ok) => {
    relogio = setTimeout(() => {
      controle.abort();
      ok("prazo");
    }, prazoMs);
  });
  try {
    return await Promise.race([Promise.resolve(ler(controle.signal)), venceu]);
  } finally {
    clearTimeout(relogio);
  }
}

/**
 * As esperas antes de cada tentativa de confirmar o pedido de permissão com o WAMID, depois do
 * envio à Meta (e de marcar como falha a reserva que não saiu): na requisição (a 1ª sem espera) e,
 * se as três falharem, em segundo plano (o waitUntil segura até 30 s depois da resposta). A
 * confirmação é idempotente: repetir não duplica nada.
 */
export const ESPERAS_GRAVAR_PEDIDO_MS = [0, 250, 750] as const;
export const ESPERAS_GRAVAR_PEDIDO_FUNDO_MS = [2_000, 5_000, 10_000] as const;

const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** A folga depois da duração máxima do agente (a mesma do ligacao_teto, base 0031). */
const FOLGA_TETO_MS = 2 * 60 * 1000;

/** A duração máxima (s) dos agentes destas ligações. Lança se o banco falhar. */
async function tetosDosAgentes(ligs: { agente_id: string | null }[]): Promise<Map<string, number>> {
  const ids = [...new Set(ligs.map((l) => l.agente_id).filter((x): x is string => !!x))];
  if (ids.length === 0) return new Map();
  const { data, error } = await supabaseAdmin
    .from("ligacao_agentes")
    .select("id, duracao_max_s")
    .in("id", ids);
  if (error) throw new Error("banco_ler_agentes");
  return new Map(
    ((data ?? []) as { id: string; duracao_max_s: number | null }[])
      .filter((a) => typeof a.duracao_max_s === "number" && a.duracao_max_s > 0)
      .map((a) => [a.id, a.duracao_max_s as number]),
  );
}

/** A janela de 24 h da Meta para mensagens livres (e para o pedido de permissão interativo). */
const JANELA_MS = 24 * 60 * 60 * 1000;
/** Um pedido sem resposta conta como pendente por 24 h (depois, a Meta é consultada de novo). */
const PEDIDO_PENDENTE_MS = 24 * 60 * 60 * 1000;

/**
 * O texto do pedido de permissão do produto (white label: sem nome de empresa nem de produto). O admin
 * troca o padrão em Ligações → Ajustes (pedido-permissao.ts).
 */
export const TEXTO_PEDIDO_PERMISSAO = TEXTO_PEDIDO_PADRAO;
/** A saudação da ligação feita pela empresa ({nome} vira o primeiro nome do lead). */
export const SAUDACAO_SAIDA = "Oi, {nome}! Aqui é a Ciranda, te ligando pelo WhatsApp. Tudo bem?";
/** A linha que o bloco do lead ganha na ligação de saída. */
export const LEAD_SAIDA =
  "Esta ligação foi feita pela empresa: a equipe pediu para a Ciranda ligar para o lead. Comece dizendo por que está ligando, com base na conversa, e confira se é uma boa hora.";

function falha(erro: ErroLigarSaida, mensagem: string): FalhaLigarSaida {
  return { ok: false, erro, mensagem };
}

const DIA_E_HORA = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "em 24/11, às 14:00" (horário de Brasília). */
function quandoEmBrasilia(iso: string): string {
  const p = Object.fromEntries(
    DIA_E_HORA.formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
  );
  return `em ${p["day"]}/${p["month"]}, às ${p["hour"]}:${p["minute"]}`;
}

export const msgSaida = {
  semAcesso: () => falha("sem_acesso", "Você não tem acesso a esta conversa."),
  conversaNaoEncontrada: () => falha("conversa_nao_encontrada", "Não achamos esta conversa."),
  semLigacoes: () =>
    falha(
      "sem_ligacoes",
      "As ligações pelo WhatsApp não estão ativas. Um admin ativa no cartão Ligações, na Configuração.",
    ),
  semTelefone: () =>
    falha("sem_telefone", "Este contato não tem um número de telefone para a Ciranda ligar."),
  semPermissao: () =>
    falha(
      "sem_permissao",
      "O lead ainda não deu permissão para a empresa ligar. Peça a permissão primeiro.",
    ),
  /** Fora das 24 h, sem o modelo aprovado: o texto diz por quê (o estado do modelo). */
  foraDaJanela: (
    modelo?: { estado: ModeloParaPedirFalha["estado"]; motivo: string | null } | null,
  ) =>
    falha(
      "fora_da_janela",
      modelo
        ? textoForaDaJanela(modelo.estado, modelo.motivo)
        : "O lead não mandou mensagem nas últimas 24 horas, e fora desse prazo o pedido só sai pelo modelo aprovado pela Meta.",
    ),
  textoInvalido: (mensagem: string) => falha("texto_invalido", mensagem),
  /**
   * O texto do modelo aprovado não é o que a janela mostrou (a Meta aprovou outra edição entre a
   * leitura e o clique): nada sai, e a janela relê (achado 2 da revisão do Sol, PR #40).
   */
  pedidoMudouTexto: () =>
    falha(
      "pedido_mudou",
      "O texto do modelo aprovado mudou desde que a janela abriu, e nada foi enviado. Confira o texto novo e peça de novo.",
    ),
  /**
   * Fora das 24 h, o pedido sai pelo modelo aprovado, que pode ser cobrado: o pedido sem a via e o
   * texto confirmados (o contrato antigo, só a conversa) não o manda (item 2 da reconferência do Sol).
   */
  confirmarModelo: () =>
    falha(
      "pedido_mudou",
      "Fora das 24 h, o pedido sai pelo modelo aprovado pela Meta, e nada foi enviado. Confira o texto dele na janela e peça de novo.",
    ),
  /**
   * A trava do envio venceu, outra instância a tomou, ou a revisão do modelo mudou antes do envio
   * (item 1 da reconferência do Sol, PR #40): nada saiu.
   */
  modeloMudouNoEnvio: () =>
    falha(
      "pedido_mudou",
      "O modelo do pedido mudou (ou começou a ser mexido) enquanto o pedido saía, e nada foi enviado. Confira o texto e peça de novo.",
    ),
  /**
   * A conexão foi desativada (a troca de número) ou mudou de WABA ou de número durante o pedido (5ª
   * conferência do Sol, PR #40): nada saiu.
   */
  conexaoMudou: () =>
    falha(
      "pedido_mudou",
      "A conexão do WhatsApp mudou durante o pedido (outro número, outra conta ou desligada), e nada foi enviado. Abra a conversa de novo e confira.",
    ),
  /**
   * A janela de 24 h mudou durante a requisição: fechou (achado 8) ou reabriu, com o lead escrevendo
   * no meio (item 3 da 3ª conferência do Sol, PR #40). Nada saiu.
   */
  janelaMudou: (antes: PedidoPor) =>
    falha(
      "pedido_mudou",
      antes === "mensagem"
        ? "A janela de 24 h do lead fechou durante o pedido, e nada foi enviado. Confira de novo: fora desse prazo, o pedido só sai pelo modelo aprovado pela Meta."
        : "O lead escreveu durante o pedido, e nada foi enviado: agora o pedido sai como mensagem, com o texto que dá para ajustar. Confira e peça de novo.",
    ),
  /**
   * A janela de 24 h abriu ou fechou entre a leitura da janela do Ligar e o clique: o pedido sairia de
   * outro jeito (com outro texto). Nada sai; a janela relê.
   */
  pedidoMudou: (agora: PedidoPor) =>
    falha(
      "pedido_mudou",
      agora === "modelo"
        ? "A janela de 24 h do lead fechou enquanto você decidia. Agora o pedido sai pelo modelo aprovado pela Meta: confira o texto e peça de novo."
        : "O lead escreveu enquanto você decidia, e agora o pedido sai como mensagem, com o texto que dá para ajustar. Confira e peça de novo.",
    ),
  limiteDePedidos: () =>
    falha(
      "limite_de_pedidos",
      "A Meta só deixa pedir a permissão 1 vez por dia e 2 vezes por semana para cada lead. Tente de novo mais tarde.",
    ),
  emAndamento: () =>
    falha("ligacao_em_andamento", "Já há uma ligação em andamento nesta conversa."),
  /**
   * O lead tem a permissão, mas a Meta travou o start_call (um limite dela). A hora em que ela libera
   * vai no texto e no ligarDeNovoEm (3ª revisão do Sol 6.2, achado 9).
   */
  metaNaoDeixa: (liberaEm: string | null): FalhaLigarSaida => {
    const quando = liberaEm && Number.isFinite(Date.parse(liberaEm)) ? liberaEm : null;
    return {
      ...falha(
        "meta_nao_deixa",
        `A Meta não deixa ligar para este lead agora, mesmo com a permissão dele (um limite da Meta). ${
          quando
            ? `Dá para ligar de novo ${quandoEmBrasilia(quando)}.`
            : "Tente de novo mais tarde."
        }`,
      ),
      ligarDeNovoEm: quando,
    };
  },
  limitePorContato: () =>
    falha(
      "limite_por_contato",
      "Este contato já chegou ao limite de ligações das últimas 24 horas (Ajustes das ligações).",
    ),
  erroAoLer: () =>
    falha("erro_ao_ler", "Não conseguimos ler as ligações agora. Tente de novo em instantes."),
  talvezTenhaSaido: () =>
    falha(
      "tempo_esgotado",
      "A ElevenLabs não confirmou a ligação a tempo, e ela pode ter saído. Espere o fim dela (ou alguns minutos) antes de tentar de novo.",
    ),
  erroAoGravar: () =>
    falha("erro_ao_gravar", "Não conseguimos gravar a ligação agora. Tente de novo em instantes."),
  /**
   * A reserva do pedido não ficou gravada (o banco fora): nada foi à Meta (registrar antes de
   * enviar, 6ª reconferência do Sol 6.2).
   */
  pedidoNaoReservado: () =>
    falha(
      "erro_ao_gravar",
      "Não conseguimos registrar o pedido de permissão, e nada foi enviado ao lead. Tente de novo em instantes.",
    ),
  /**
   * O pedido saiu para o lead, mas a confirmação com o WAMID falhou (6ª revisão do Sol 6.2, achado 2):
   * a reserva continua no chat, sem o WAMID. A resposta do lead casa só pelo WAMID do pedido (v11 do
   * 3º envio): ela fica pendente até a confirmação em segundo plano gravá-lo e, se ela nunca chegar,
   * não aparece no chat (8ª reconferência do Sol 6.2, achado 4). Pedir de novo não adianta (a Meta
   * deixa 1 pedido por dia); o estado do botão vem da consulta à Meta.
   */
  pedidoSemRegistro: () =>
    falha(
      "erro_ao_gravar",
      "O pedido de permissão foi enviado ao WhatsApp do lead, mas não conseguimos confirmar o envio no chat. A resposta do lead pode não aparecer aqui. Não peça de novo: o botão Ligar confere a permissão direto na Meta.",
    ),
  /**
   * A Meta não respondeu a tempo (ou respondeu sem o WAMID): o pedido pode ter chegado ao lead. A
   * reserva fica sem confirmar (sem o WAMID, que a Meta não devolveu) e segura um novo pedido por
   * RESERVA_ESQUECIDA_MS. A resposta, se vier, não aparece no chat: ela casa só pelo WAMID (v11 do 3º
   * envio; o texto diz "pode não aparecer", como o do pedidoSemRegistro; 8ª reconferência, achado 4).
   */
  pedidoIncerto: () =>
    falha(
      "tempo_esgotado",
      "A Meta não confirmou o envio do pedido de permissão, e ele pode ter chegado ao lead. A resposta dele pode não aparecer no chat: o botão Ligar confere a permissão direto na Meta. Espere alguns minutos antes de pedir de novo.",
    ),
  agenteNaoExiste: () =>
    falha("agente_indisponivel", "Este agente não existe mais. Escolha outro agente para ligar."),
  agenteNaoPronto: () =>
    falha(
      "agente_indisponivel",
      "Este agente ainda não está pronto na ElevenLabs. Um admin atualiza em Ligações → Agentes; enquanto isso, escolha outro.",
    ),
  limiteSimultaneas: () =>
    falha(
      "limite_da_conta",
      "A conta já está no limite de ligações ao mesmo tempo (Ajustes das ligações). Tente quando uma terminar.",
    ),
  limitePorDia: () =>
    falha(
      "limite_da_conta",
      "A conta já chegou ao limite de ligações de hoje (Ajustes das ligações).",
    ),
  objetivoGrande: () =>
    falha(
      "objetivo_invalido",
      `O objetivo da ligação pode ter até ${MAX_OBJETIVO_LIGACAO} caracteres.`,
    ),
  /**
   * O modo teste está ligado e o contato não está na lista (spec, seção 6): nem a
   * ligação nem o pedido de permissão saem. Também quando a conferência logo antes do pedido externo
   * acha o contato fora.
   */
  foraDoTeste: () =>
    falha(
      "fora_do_teste",
      "Modo teste: este contato não está na lista. Inclua o número dele no teste para a Ciranda ligar ou pedir permissão.",
    ),
};

/**
 * A Ciranda pode atender esta conversa agora (a nina_atende do modo teste: o modo desligado, ou o
 * contato na lista). null = a leitura falhou. Nunca lança.
 */
async function ninaAtende(conversaId: string): Promise<boolean | null> {
  try {
    const { data, error } = await supabaseAdmin.rpc("nina_atende", { p_conversa: conversaId });
    if (error || typeof data !== "boolean") return null;
    return data;
  } catch {
    return null;
  }
}

/** A linha que o bloco do lead ganha com o objetivo da ligação (A3 de spec-ligar-com-agente). */
export function linhaDoObjetivo(objetivo: string): string {
  return `Objetivo desta ligação, definido pela equipe: ${objetivo}`;
}

/** O objetivo do pedido: sem espaços nas pontas; vazio = sem objetivo; grande demais = falha. */
export function lerObjetivo(
  bruto: string | undefined,
): { ok: true; objetivo: string | null } | FalhaLigarSaida {
  const t = (bruto ?? "").trim();
  if (t === "") return { ok: true, objetivo: null };
  if (t.length > MAX_OBJETIVO_LIGACAO) return msgSaida.objetivoGrande();
  return { ok: true, objetivo: t };
}

/**
 * Pronto para ligar: com o agente na ElevenLabs (A2). A última sincronia em erro não impede: o
 * agente lá liga com a configuração anterior (revisão do Opus no PR #26).
 */
function indisponivelDe(a: Pick<LinhaAgente, "idExterno">): AgenteIndisponivel | null {
  return a.idExterno ? null : "nao_sincronizado";
}

/**
 * Os agentes da janela do "Ligar" (A2): os Ativos primeiro, depois por nome. Para qualquer membro
 * ativo; só os campos que a janela mostra.
 */
export async function agentesParaLigarLogica(
  ctx: ContextoUsuario,
): Promise<ResultadoAgentesParaLigar> {
  try {
    if (!(await membroAtivo(ctx))) return msgSaida.semAcesso();
    const linhas = await listarAgentes();
    const agentes: AgenteParaLigar[] = linhas.map((a) => ({
      id: a.id,
      nome: a.nome,
      uso: a.uso,
      objetivo: a.objetivo,
      atende: a.atende,
      indisponivel: indisponivelDe(a),
      desatualizado: a.idExterno !== null && a.erroSincronia !== null,
    }));
    agentes.sort(
      (x, y) =>
        Number(x.uso !== "ligar") - Number(y.uso !== "ligar") ||
        x.nome.localeCompare(y.nome, "pt-BR"),
    );
    return { ok: true, agentes };
  } catch {
    return msgSaida.erroAoLer();
  }
}

// ---------- leitura ----------

/** id do membro ativo do usuário; null = sem acesso. */
async function membroAtivo(ctx: ContextoUsuario): Promise<string | null> {
  const membro = await ctx.supabase
    .from("membros")
    .select("id")
    .eq("user_id", ctx.userId)
    .eq("ativo", true)
    .maybeSingle();
  if (membro.error || !membro.data) return null;
  return membro.data.id;
}

/** O modelo que não serve para pedir fora das 24 h: o estado e o motivo. */
type ModeloParaPedirFalha = Extract<ModeloParaPedir, { usavel: false }>;

type Base = {
  membroId: string;
  /** O texto padrão e o modelo do pedido (conexoes.parametros.ligacoesPermissao). */
  permissao: PermissaoGravada;
  /** O texto padrão do pedido de agora (o do admin, ou o do produto). */
  textoPadrao: string;
  conversa: { id: string; contatoId: string; ultimaDoLeadEm: string | null };
  conexao: ConexaoServidor | null;
  ligacoes: LigacoesGravadas | null;
  telefone: string | null;
  /** A mensagem do último pedido falhou no envio (o "falhou" da Meta no cartão do chat). */
  pedidoFalhou: boolean;
  /**
   * O último pedido é uma reserva sem o wamid (o id provisório "reserva:<uuid>", v8 do 3º envio):
   * reservado antes do envio à Meta e ainda sem a confirmação.
   */
  pedidoReservado: boolean;
  emAndamento: boolean;
  /** O início da ligação mais recente da conversa (qualquer direção e status). */
  ultimaLigacaoEm: string | null;
  /**
   * O último pedido de permissão para o número atual do contato, pela conexão atual (null = nenhum).
   * A permissão da Meta é do número: o pedido feito para outro número, por outra conexão ou sem o
   * telefone gravado (de antes da v4 do 3º envio) não espera o lead nem entra no estado.
   */
  pedido: (PedidoDePermissao & { id: string }) | null;
};

/** O que as três funções leem. Uma falha, ou lança se o banco falhar. */
async function lerBase(
  ctx: ContextoUsuario,
  conversaId: string,
  agoraMs: number,
): Promise<Base | FalhaLigarSaida> {
  const membroId = await membroAtivo(ctx);
  if (!membroId) return msgSaida.semAcesso();
  // a conversa pela RLS do usuário: quem não a vê não liga para ela
  const visivel = await ctx.supabase
    .from("conversas")
    .select("id, contato_id, ultima_do_lead_em")
    .eq("id", conversaId)
    .maybeSingle();
  if (visivel.error) throw new Error("banco_ler_conversa");
  if (!visivel.data) return msgSaida.conversaNaoEncontrada();
  const conversa = {
    id: visivel.data.id,
    contatoId: visivel.data.contato_id,
    ultimaDoLeadEm: visivel.data.ultima_do_lead_em,
  };

  const [conexao, tel, lig] = await Promise.all([
    conexaoAtiva(),
    // o número atual do contato: o telefone mais novo (o lead que troca de número no WhatsApp
    // ganha um identificador novo, no mesmo contato: contato_por_ids)
    supabaseAdmin
      .from("contato_identificadores")
      .select("valor, criado_em")
      .eq("contato_id", conversa.contatoId)
      .eq("tipo", "telefone")
      .order("criado_em", { ascending: false })
      .limit(1),
    supabaseAdmin
      .from("ligacoes")
      .select("status, iniciada_em, agente_id")
      .eq("conversa_id", conversa.id)
      .order("iniciada_em", { ascending: false })
      .limit(20),
  ]);
  if (tel.error || lig.error) throw new Error("banco_ler_saida");
  const meta = conexao && conexao.gateway === "meta" ? conexao : null;
  const ligacoes = meta ? lerLigacoesGravadas(meta.parametros) : null;
  const telefone = (tel.data?.[0]?.valor ?? "").replace(/\D/g, "") || null;
  // o último pedido para este número, por esta conexão: o vínculo gravado no pedido (o telefone,
  // desde a v4 do 3º envio, e a conexão), comparado com o número de agora, e não pela data do
  // número (a troca de número no mesmo milissegundo do pedido deixava "aguardando o lead" sem
  // consultar a Meta, e o "recusou" do número de antes valia para o novo: 3ª revisão do Sol 6.2,
  // achado 7). O telefone vai pelo filter: a coluna entra no types.ts quando o agente do Lovable
  // aplicar o envio
  const ped =
    meta && telefone
      ? await supabaseAdmin
          .from("ligacao_permissoes")
          .select("id, id_gateway, pedido_em, resposta, permanente, respondido_em, mensagem_id")
          .eq("conversa_id", conversa.id)
          .eq("conexao_id", meta.id)
          .filter("telefone", "eq", telefone)
          .order("pedido_em", { ascending: false })
          .limit(1)
      : null;
  if (ped?.error) throw new Error("banco_ler_saida");
  const ligs = lig.data ?? [];
  // em andamento até o teto do agente (a duração máxima dele mais 2 min), o mesmo do banco
  // (ligacao_teto, que o ligacao_iniciar_saida usa): passado o teto, a chamada já acabou, mesmo
  // que as presas ainda não a tenham fechado (numa conversa com a equipe, o worker pode só passar
  // no relógio de hora em hora; Sol, PR #24)
  const abertas = ligs.filter((l) => l.status === "em_andamento");
  const tetos = abertas.length > 0 ? await tetosDosAgentes(abertas) : new Map<string, number>();
  const emAndamento = abertas.some((l) => {
    const teto = (tetos.get(l.agente_id ?? "") ?? DURACAO_MAX_AGENTE_S) * 1000 + FOLGA_TETO_MS;
    return agoraMs - Date.parse(l.iniciada_em) <= teto;
  });
  const ultimaLigacaoEm = ligs[0]?.iniciada_em ?? null;
  const p = ped?.data?.[0];
  // o pedido sem resposta cuja mensagem falhou no envio (a Meta o recusou: o cartão do chat mostra
  // o "falhou") não espera o lead
  let pedidoFalhou = false;
  if (p && p.resposta === null && p.mensagem_id) {
    const msg = await supabaseAdmin
      .from("mensagens")
      .select("status")
      .eq("id", p.mensagem_id)
      .limit(1);
    if (msg.error) throw new Error("banco_ler_saida");
    pedidoFalhou = msg.data?.[0]?.status === "falhou";
  }
  const permissao = lerPermissaoGravada(meta?.parametros);
  const pedido: Base["pedido"] = p
    ? {
        id: p.id,
        pedidoEm: p.pedido_em,
        resposta:
          p.resposta === "aceitou" || p.resposta === "recusou"
            ? (p.resposta as "aceitou" | "recusou")
            : null,
        permanente: p.permanente,
        respondidoEm: p.respondido_em,
        // a reserva ainda sem o wamid: o painel não diz "enviado" (7ª reconferência do Sol 6.2,
        // achado 4)
        ...(ehReservaDePermissao(p.id_gateway) ? { semConfirmar: true } : {}),
      }
    : null;
  return {
    membroId,
    permissao,
    textoPadrao: textoPadraoDoPedido(permissao),
    conversa,
    conexao: meta,
    ligacoes,
    telefone,
    pedidoFalhou,
    pedidoReservado: ehReservaDePermissao(p?.id_gateway),
    emAndamento,
    ultimaLigacaoEm,
    pedido,
  };
}

function dentroDaJanela(ultimaDoLeadEm: string | null, agoraMs: number): boolean {
  const t = ultimaDoLeadEm ? Date.parse(ultimaDoLeadEm) : NaN;
  return Number.isFinite(t) && agoraMs - t < JANELA_MS;
}

/**
 * O pedido sem resposta de menos de 24 h, que responde pelo banco. Uma ligação depois do pedido
 * (o lead ligou em vez de tocar no aceite: a Meta dá a permissão automática, que não cita o
 * pedido) faz consultar a Meta de novo (Sol, PR #24). Também consulta a Meta (que diz se dá para
 * pedir de novo, com os limites dela) o pedido cuja mensagem falhou no envio. O pedido para outro
 * número (a permissão é do número: Sol, PR #30) ou por outra conexão nem chega aqui: o lerBase só
 * lê o pedido do número e da conexão de agora (3ª revisão do Sol 6.2, achado 7). A reserva sem o
 * wamid (registrar antes de enviar) espera o lead só por RESERVA_ESQUECIDA_MS: depois, ela foi
 * esquecida (o Worker parou depois da Meta, ou a confirmação não passou) e não segura um novo
 * pedido para sempre; a Meta diz se dá para pedir de novo (6ª reconferência do Sol 6.2).
 */
function pedidoPendente(
  b: Pick<Base, "pedido" | "ultimaLigacaoEm" | "pedidoFalhou" | "pedidoReservado">,
  agoraMs: number,
): boolean {
  const p = b.pedido;
  if (!p || p.resposta !== null || agoraMs - Date.parse(p.pedidoEm) >= PEDIDO_PENDENTE_MS) {
    return false;
  }
  if (b.pedidoFalhou) return false;
  if (b.pedidoReservado && agoraMs - Date.parse(p.pedidoEm) >= RESERVA_ESQUECIDA_MS) return false;
  return !(b.ultimaLigacaoEm && Date.parse(b.ultimaLigacaoEm) > Date.parse(p.pedidoEm));
}

function semPedido(b: Base, motivo: MotivoNaoLiga, agoraMs: number): EstadoPermissaoDeLigar {
  return {
    permissao: "nenhuma",
    expiraEm: null,
    podeLigar: false,
    podePedir: false,
    dentroDaJanela: dentroDaJanela(b.conversa.ultimaDoLeadEm, agoraMs),
    motivo,
    pedido: b.pedido ? semId(b.pedido) : null,
    pedirDeNovoEm: null,
  };
}

function semId(p: PedidoDePermissao & { id: string }): PedidoDePermissao {
  const { id: _id, ...resto } = p;
  return resto;
}

/** Quando dá para pedir de novo, pela regra da Meta (1 a cada 24 h), se ela não disse. */
function pedirDeNovoPelaRegra(p: Base["pedido"]): string | null {
  if (!p) return null;
  const t = Date.parse(p.pedidoEm);
  return Number.isFinite(t) ? new Date(t + JANELA_MS).toISOString() : null;
}

/**
 * O estado com o ligarDeNovoEm: quando a Meta volta a deixar ligar, no motivo "meta_nao_deixa" (o
 * limit_expiration_time do start_call). O campo opcional é do PR #30 (ligacoes/tipos.ts); até ele
 * entrar, o tipo fica aqui, e a janela de hoje o ignora.
 */
export type EstadoComLigarDeNovo = EstadoPermissaoDeLigar & { ligarDeNovoEm?: string | null };

/**
 * Precisa do modelo para decidir: sem permissão, fora da janela de 24 h e sem a recusa que trava. Só
 * aí a janela do Ligar consulta o modelo na Meta (dentro das 24 h, o pedido é a mensagem).
 */
function precisaDoModelo(b: Pick<Base, "conversa" | "pedido">, m: PermissaoMeta, agoraMs: number) {
  const nenhuma = m.status !== "permanent" && m.status !== "temporary";
  const recusouTravado = b.pedido?.resposta === "recusou" && !m.pedir.pode;
  return nenhuma && !recusouTravado && !dentroDaJanela(b.conversa.ultimaDoLeadEm, agoraMs);
}

/**
 * O estado do botão a partir da consulta à Meta. Pura. Fora da janela de 24 h, o pedido sai pelo
 * `modelo` aprovado (decisão de 24/11/2026); sem ele (ou sem saber dele), "fora_da_janela", com o
 * estado do modelo em `modeloPedido`.
 */
export function estadoDaPermissao(
  b: Pick<Base, "conversa" | "pedido"> & { textoPadrao?: string },
  m: PermissaoMeta,
  agoraMs: number,
  modelo?: ModeloParaPedir | null,
): EstadoComLigarDeNovo {
  const janela = dentroDaJanela(b.conversa.ultimaDoLeadEm, agoraMs);
  const viaModelo = !janela && !!modelo?.usavel;
  const permissao =
    m.status === "permanent" ? "permanente" : m.status === "temporary" ? "temporaria" : "nenhuma";
  const podeLigar = permissao !== "nenhuma" && m.ligar.pode;
  const podePedir = permissao === "nenhuma" && (janela || viaModelo) && m.pedir.pode;
  let motivo: MotivoNaoLiga | null = null;
  if (!podeLigar) {
    if (permissao !== "nenhuma") motivo = "meta_nao_deixa";
    else if (b.pedido?.resposta === "recusou" && !m.pedir.pode) motivo = "recusou";
    else if (!janela && !viaModelo) motivo = "fora_da_janela";
    else if (!m.pedir.pode) motivo = "limite_de_pedidos";
    else motivo = "pedir";
  }
  const pedidoPor: PedidoPor | null = podePedir ? (janela ? "mensagem" : "modelo") : null;
  const textoPedido = !podePedir
    ? null
    : janela
      ? (b.textoPadrao ?? TEXTO_PEDIDO_PADRAO)
      : modelo?.usavel
        ? modelo.texto
        : null;
  const pedirDeNovoEm =
    motivo === "recusou" || motivo === "limite_de_pedidos"
      ? (m.pedir.liberaEm ?? pedirDeNovoPelaRegra(b.pedido ?? null))
      : null;
  return {
    permissao,
    expiraEm: permissao === "temporaria" ? m.expiraEm : null,
    podeLigar,
    podePedir,
    dentroDaJanela: janela,
    motivo,
    pedido: b.pedido ? semId(b.pedido as PedidoDePermissao & { id: string }) : null,
    pedirDeNovoEm,
    ligarDeNovoEm: motivo === "meta_nao_deixa" ? m.ligar.liberaEm : null,
    pedidoPor,
    textoPedido,
    modeloPedido:
      motivo === "fora_da_janela" && modelo && !modelo.usavel
        ? { estado: modelo.estado, motivo: modelo.motivo }
        : null,
  };
}

/** O modelo para o pedido fora das 24 h, só quando o estado precisa dele. Nunca lança. */
async function modeloSePreciso(
  b: Base,
  m: PermissaoMeta,
  agoraMs: number,
  opcoes: OpcoesSaida | undefined,
): Promise<ModeloParaPedir | null> {
  if (!b.conexao || !precisaDoModelo(b, m, agoraMs)) return null;
  try {
    return await modeloParaPedir(b.conexao, b.permissao, opcoesHttp(opcoes));
  } catch {
    return { usavel: false, estado: "nao_conferido", motivo: null };
  }
}

function tokenEPhone(c: ConexaoServidor): { token: string; phoneId: string } {
  return { token: c.segredos["token"] ?? "", phoneId: numeroDaConexao(c.parametros, c.id_externo) };
}

function opcoesHttp(o: OpcoesSaida | undefined) {
  return { ...(o?.fetch ? { fetch: o.fetch } : {}), prazoMs: o?.prazoMs ?? PRAZO_MS };
}

/** O que impede antes de ir à Meta (null = nada). */
function travaLocal(b: Base, agoraMs: number): EstadoPermissaoDeLigar | null {
  if (!b.conexao || b.ligacoes?.situacao !== "ativa") return semPedido(b, "sem_ligacoes", agoraMs);
  if (!b.telefone) return semPedido(b, "sem_telefone", agoraMs);
  if (b.emAndamento) return semPedido(b, "ligacao_em_andamento", agoraMs);
  if (pedidoPendente(b, agoraMs)) return semPedido(b, "aguardando_lead", agoraMs);
  return null;
}

async function consultar(
  b: Base,
  opcoes: OpcoesSaida | undefined,
): Promise<({ ok: true } & PermissaoMeta) | FalhaLigarSaida> {
  const { token, phoneId } = tokenEPhone(b.conexao!);
  const r = await consultarPermissaoMeta(token, phoneId, b.telefone!, opcoesHttp(opcoes));
  if (r.ok) return r;
  return falha(
    r.erro === "meta_token_invalido"
      ? "meta_token_invalido"
      : r.erro === "tempo_esgotado"
        ? "tempo_esgotado"
        : "provedor_fora",
    r.mensagem,
  );
}

// ---------- as três funções ----------

export async function permissaoDeLigarLogica(
  ctx: ContextoUsuario,
  pedido: PedidoSaida,
  opcoes?: OpcoesSaida,
): Promise<ResultadoPermissaoDeLigar> {
  const agoraMs = opcoes?.agoraMs ?? Date.now();
  let b: Base | FalhaLigarSaida;
  try {
    b = await lerBase(ctx, pedido.conversaId, agoraMs);
  } catch {
    return msgSaida.erroAoLer();
  }
  if ("ok" in b) return b;
  const local = travaLocal(b, agoraMs);
  if (local) return { ok: true, estado: local };
  const m = await consultar(b, opcoes);
  if (!m.ok) return m;
  const modelo = await modeloSePreciso(b, m, agoraMs, opcoes);
  return { ok: true, estado: estadoDaPermissao(b, m, agoraMs, modelo) };
}

export async function pedirPermissaoDeLigarLogica(
  ctx: ContextoUsuario,
  pedido: PedidoPermissaoSaida,
  opcoes?: OpcoesSaida,
): Promise<ResultadoPedirPermissao> {
  const agoraMs = opcoes?.agoraMs ?? Date.now();
  // o texto que a tela mostrou (na mensagem, o que vai ao lead), conferido antes de qualquer ida à
  // Meta; no modelo, ele só é comparado com o texto aprovado
  let textoDoLead: string | null = null;
  if (pedido.texto !== undefined && pedido.via !== "modelo") {
    const lido = lerTextoDoPedido(pedido.texto, false);
    if (!lido.ok) return msgSaida.textoInvalido(lido.mensagem);
    textoDoLead = lido.texto;
  }
  let b: Base | FalhaLigarSaida;
  try {
    b = await lerBase(ctx, pedido.conversaId, agoraMs);
  } catch {
    return msgSaida.erroAoLer();
  }
  if ("ok" in b) return b;
  const local = travaLocal(b, agoraMs);
  if (local) return falhaDoMotivo(local.motivo);
  const m = await consultar(b, opcoes);
  if (!m.ok) return m;
  // as releituras têm prazo (8ª conferência do Sol, PR #40, item 1): vencido, o GET é abortado, e
  // vale como a falha de leitura
  const prazoReleitura = opcoes?.prazoReleituraMs ?? PRAZO_RELEITURA_MS;
  // a última mensagem do lead, relida perto da reserva e do envio: ela pode chegar durante a
  // requisição e reabrir a janela de 24 h (3ª conferência do Sol, PR #40, item 3)
  const lerUltimaDoLead = async (): Promise<string | null | undefined> => {
    try {
      const r = await comPrazo(
        (sinal) =>
          ctx.supabase
            .from("conversas")
            .select("ultima_do_lead_em")
            .eq("id", b.conversa.id)
            .abortSignal(sinal)
            .maybeSingle(),
        prazoReleitura,
      );
      if (r === "prazo") {
        console.error("ligacao_saida_releitura_no_prazo", "conversa");
        return undefined;
      }
      return r.error || !r.data ? undefined : r.data.ultima_do_lead_em;
    } catch {
      return undefined;
    }
  };
  // a última leitura antes do POST (6ª conferência do Sol, PR #40, item 1): a conversa e a conexão
  // numa consulta só, pela reserva recém-gravada (a linha de ligacao_permissoes leva a conversa e a
  // conexão do pedido). Uma consulta é um retrato só do banco: a mensagem do lead e a troca de número
  // entram as duas ou nenhuma, e nenhuma das duas leituras envelhece esperando a outra. Pelo cliente
  // do usuário, como a releitura da conversa: as três tabelas já são de leitura de todo membro, e da
  // conexão só vêm colunas abertas a ele (os segredos não). undefined = não deu para ler
  const relerPelaReserva = async (reservaId: string): Promise<LeituraFinal | undefined> => {
    try {
      const r = await comPrazo(
        (sinal) =>
          ctx.supabase
            .from("ligacao_permissoes")
            .select(
              "conversa:conversas!ligacao_permissoes_conversa_id_fkey(ultima_do_lead_em), conexao:conexoes!ligacao_permissoes_conexao_id_fkey(ativa, parametros, id_externo)",
            )
            .eq("id", reservaId)
            .abortSignal(sinal)
            .maybeSingle(),
        prazoReleitura,
      );
      if (r === "prazo") {
        console.error("ligacao_saida_releitura_no_prazo", "reserva");
        return undefined;
      }
      if (r.error || !r.data?.conversa || !r.data.conexao) return undefined;
      return { ultimaDoLeadEm: r.data.conversa.ultima_do_lead_em, conexao: r.data.conexao };
    } catch {
      return undefined;
    }
  };
  const leitura = { ultimaDoLead: lerUltimaDoLead, final: relerPelaReserva };
  if (!b.conexao || !precisaDoModelo(b, m, agoraMs)) {
    return continuarPedido(b, m, null, null, pedido, textoDoLead, opcoes, agoraMs, leitura);
  }
  // fora das 24 h: o envio pelo modelo segura a trava "envio" da conexão da leitura do modelo até
  // depois do POST, e nenhuma criação ou edição do modelo pela Ciranda começa no meio (revisão do Sol, PR
  // #40, achado 2). Com uma em andamento, nada sai
  const conexaoId = b.conexao.id;
  const dono = crypto.randomUUID();
  // o WABA e o número desta leitura (os do GET do modelo e do POST): a trava só é pega e renovada
  // com eles, e com a conexão ativa (5ª conferência do Sol, PR #40)
  const alvo: AlvoTrava = { id: conexaoId, usada: conexaoUsada(b.conexao) };
  const trava = await pegarTrava(alvo, "envio", dono, agoraMs, opcoes?.esperar);
  if (!trava.ok) {
    if (trava.falha.erro === "conexao_mudou") return msgSaida.conexaoMudou();
    return falha(
      trava.ocupada
        ? "pedido_mudou"
        : trava.falha.erro === "erro_ao_gravar"
          ? "erro_ao_gravar"
          : "provedor_fora",
      trava.falha.mensagem,
    );
  }
  const revisao = trava.g.modelo?.revisao ?? null;
  const minha = { alvo, dono, revisao, manter: false };
  try {
    let modelo: ModeloParaPedir;
    try {
      modelo = await modeloParaPedir(b.conexao, trava.g, opcoesHttp(opcoes));
    } catch {
      modelo = { usavel: false, estado: "nao_conferido", motivo: null };
    }
    return await continuarPedido(
      b,
      m,
      modelo,
      minha,
      pedido,
      textoDoLead,
      opcoes,
      agoraMs,
      leitura,
    );
  } finally {
    // o envio incerto (a Meta pode ter entregado o modelo) mantém a trava até ela vencer: nenhuma
    // edição começa enquanto não se sabe o que saiu (4ª conferência do Sol, PR #40, item 3)
    if (minha.manter) {
      console.error("ligacao_saida_pedido_trava_mantida");
    } else {
      // a revisão de antes e de depois do POST: com a trava, nenhuma edição da Ciranda entra no meio; se
      // entrou (a trava venceu), o log avisa
      await soltarTrava(conexaoId, dono, agoraDe(opcoes), (atual) => {
        if ((atual.modelo?.revisao ?? null) !== revisao) {
          console.error("ligacao_saida_pedido_modelo_mudou_no_envio");
        }
      });
    }
  }
}

/** A conversa e a conexão do pedido, lidas juntas pela reserva logo antes do POST. */
type LeituraFinal = {
  ultimaDoLeadEm: string | null;
  conexao: { ativa: boolean; parametros: unknown; id_externo: string };
};

/** As releituras do pedido: a da conversa (antes da reserva) e a final, pela reserva. */
type LeiturasDoPedido = {
  ultimaDoLead: () => Promise<string | null | undefined>;
  final: (reservaId: string) => Promise<LeituraFinal | undefined>;
};

/** A hora de agora, de novo (a janela de 24 h perto do envio: achado 8 da revisão do Sol, PR #40). */
function agoraDe(opcoes: OpcoesSaida | undefined): number {
  return opcoes?.relogio ? opcoes.relogio() : (opcoes?.agoraMs ?? Date.now());
}

/**
 * O pedido, com o modelo já lido (fora das 24 h, com a trava "envio" pega e a revisão do modelo de
 * quando ela foi pega) ou sem ele (dentro). `trava.manter` = true pede para a trava não ser solta (o
 * envio ficou incerto).
 */
async function continuarPedido(
  b: Base,
  m: PermissaoMeta,
  modelo: ModeloParaPedir | null,
  trava: { alvo: AlvoTrava; dono: string; revisao: number | null; manter: boolean } | null,
  pedido: PedidoPermissaoSaida,
  textoDoLead: string | null,
  opcoes: OpcoesSaida | undefined,
  agoraMs: number,
  leitura: LeiturasDoPedido,
): Promise<ResultadoPedirPermissao> {
  const estado = estadoDaPermissao(b, m, agoraMs, modelo);
  if (!estado.podePedir) {
    return falhaDoMotivo(estado.motivo, estado.ligarDeNovoEm ?? null, estado.modeloPedido ?? null);
  }
  const via: PedidoPor = estado.pedidoPor ?? "mensagem";
  // a janela de 24 h abriu ou fechou desde a leitura: o pedido sairia de outro jeito
  if (pedido.via && pedido.via !== via) return msgSaida.pedidoMudou(via);
  // o que o lead recebe: dentro das 24 h, o texto que a tela mostrou (o deste lead) ou o padrão (o
  // contrato antigo, só a conversa, continua); fora, o do modelo aprovado, que pode ser cobrado: o
  // pedido tem de confirmar a via e o texto, e o texto tem de ser o aprovado (achado 2 da revisão e
  // item 2 da reconferência do Sol, PR #40)
  const usado = via === "modelo" && modelo?.usavel ? modelo : null;
  if (usado && (pedido.via !== "modelo" || pedido.texto === undefined)) {
    return msgSaida.confirmarModelo();
  }
  if (usado && pedido.texto !== undefined && pedido.texto.trim() !== usado.texto.trim()) {
    return msgSaida.pedidoMudouTexto();
  }
  const texto = usado ? usado.texto : (textoDoLead ?? b.textoPadrao);
  // a janela de 24 h perto do envio, com a última mensagem do lead relida e a hora de depois da
  // resposta: ela pode ter fechado (achado 8) ou reaberto (o lead escreveu durante a requisição: item 3
  // da 3ª conferência do Sol) no meio
  const mesmaVia = (ultima: string | null, agora: number): boolean => {
    const relida = { ...b, conversa: { ...b.conversa, ultimaDoLeadEm: ultima } };
    const e = estadoDaPermissao(relida, m, agora, modelo);
    return e.podePedir && e.pedidoPor === via;
  };
  // as releituras só recusam o que elas confirmam. Sem conseguir ler: fora das 24 h (o modelo, que pode
  // ser cobrado), nada sai; dentro, elas são só uma proteção a mais, e a interativa segue como na main,
  // com o que o lerBase leu (7ª conferência do Sol, PR #40)
  const semReleitura = (onde: "antes_da_reserva" | "final"): boolean => {
    if (via === "modelo") return false;
    console.error("ligacao_saida_pedido_sem_releitura", onde);
    return true;
  };
  // antes da reserva
  const ultimaAntes = await leitura.ultimaDoLead();
  if (ultimaAntes === undefined) {
    if (!semReleitura("antes_da_reserva")) return msgSaida.erroAoLer();
  } else if (!mesmaVia(ultimaAntes, agoraDe(opcoes))) {
    return msgSaida.janelaMudou(via);
  }

  // registrar antes de enviar (6ª reconferência do Sol 6.2): a reserva do pedido (a linha de
  // ligacao_permissoes e a mensagem do chat, com o id provisório no lugar do WAMID) vai antes da Meta.
  // Com o banco fora, nada sai; com o Worker parado depois da Meta, a reserva fica sem o WAMID, e a
  // resposta do lead fica pendente: ela casa só pelo WAMID (spec, seção 3)
  const reserva = `${PREFIXO_RESERVA_PERMISSAO}${(opcoes?.novoId ?? (() => crypto.randomUUID()))()}`;
  const pedidoEm = new Date(agoraMs).toISOString();
  const conexaoId = b.conexao!.id;
  const esperar = opcoes?.esperar ?? dormir;
  // o pedido e a mensagem dele no chat, juntos: o que vai ao WhatsApp do lead aparece no chat
  // (Alexandre, 18/11/2026), sem tirar a conversa da Ciranda. Com o telefone para onde ele foi (o
  // vínculo com o número para o painel: 3ª revisão do Sol 6.2, achado 7; a resposta não o usa)
  const reservado = await tentarNoBanco(() =>
    registrarPedido({
      p_conversa: b.conversa.id,
      p_conexao: conexaoId,
      p_wamid: reserva,
      p_membro: b.membroId,
      p_texto: texto,
      p_momento: pedidoEm,
      p_telefone: b.telefone!,
    }),
  );
  // o modo teste: a reserva para quem está fora é recusada no banco, sem gravar nada (o 4º envio do
  // modo teste, parte 3), e nada vai à Meta
  if (reservado !== null && reservado.split(":").includes("fora_do_teste")) {
    return msgSaida.foraDoTeste();
  }
  if (reservado !== null) {
    console.error("ligacao_saida_pedido_reservar_falhou", reservado);
    // o erro pode ter vindo depois de a reserva ficar gravada: ela vira falha (nada saiu)
    await tentarNoBanco(() => confirmarPedido(conexaoId, reserva, null));
    return msgSaida.pedidoNaoReservado();
  }
  // logo antes da Meta: a reserva que não vai sair vira falha, e nada sai. Sem conseguir marcar,
  // mais tentativas em segundo plano: a reserva sem a falha seguraria um novo pedido por até
  // RESERVA_ESQUECIDA_MS (6ª conferência do Sol, PR #40, item 3)
  const desistir = async (falhaDoPedido: FalhaLigarSaida) => {
    const marcar = () => confirmarPedido(conexaoId, reserva, null);
    const codigo = await gravarComTentativas(marcar, ESPERAS_GRAVAR_PEDIDO_MS, esperar);
    if (codigo !== null) {
      console.error("ligacao_saida_pedido_falha_sem_registro", codigo);
      emSegundoPlano(
        gravarComTentativas(marcar, ESPERAS_GRAVAR_PEDIDO_FUNDO_MS, esperar).then((c) => {
          if (c === null) console.error("ligacao_saida_pedido_falha_marcada_depois");
          else console.error("ligacao_saida_pedido_falha_nunca_marcada", c);
        }),
      );
    }
    return falhaDoPedido;
  };
  // logo antes do POST, nesta ordem (4ª conferência do Sol, PR #40, item 1):
  // 1. pelo modelo, a trava é renovada: ela ainda é desta requisição e não venceu (a reserva pode ter
  //    demorado), a revisão do modelo é a de quando ele foi lido (item 1 da reconferência), e a
  //    conexão continua ativa, com o WABA e o número desta leitura (5ª conferência). Senão, o modelo
  //    pode ter mudado no meio (o chat registraria um texto e a Meta entregaria outro), ou o pedido
  //    sairia pelo número antigo, com o token lido antes da troca;
  // 2. a conversa e a conexão são relidas numa consulta só, pela reserva (6ª conferência, item 1), a
  //    última ida ao banco antes da Meta: a janela de 24 h pode ter fechado ou reaberto, e a conexão
  //    pode ter sido trocada, depois da reserva (e durante a renovação). A conexão tem de continuar
  //    ativa e com o mesmo número; o WABA só conta no modelo, e o status não conta (item 2). Dentro
  //    das 24 h, sem trava, é a única conferência da conexão. Sem conseguir ler: no modelo, erro_ao_ler
  //    (item 3); na interativa, ela sai com o que foi lido antes, como na main (7ª conferência);
  // 3. a hora é lida depois da resposta: a janela de 24 h é medida com ela, e a folga da trava também
  //    (a chamada à Meta inteira tem de caber no que sobra: 3ª conferência do Sol, item 1).
  // Entre a resposta da leitura e o POST sobra só código local (milissegundos): uma mensagem do lead ou
  // uma troca de conexão nesse intervalo não é vista (spec, seção 3.1)
  let ate: number | null = null;
  if (usado && trava) {
    const r = await renovarTrava(trava.alvo, "envio", trava.dono, trava.revisao, agoraDe(opcoes));
    if (!r.ok) {
      return desistir(r.conexaoMudou ? msgSaida.conexaoMudou() : msgSaida.modeloMudouNoEnvio());
    }
    ate = r.ate;
  }
  // o modo teste, de novo (spec, seção 6), junto com a leitura final: o contato
  // pode ter saído da lista (ou o modo ligado) depois da reserva e durante a renovação. As duas
  // leituras saem juntas, depois da última gravação: entre elas e o POST fica só código local. Fora,
  // ou sem conseguir ler o modo, a reserva vira falha e nada sai, nas duas vias
  const [final, atende] = await Promise.all([
    leitura.final(reserva.slice(PREFIXO_RESERVA_PERMISSAO.length)),
    ninaAtende(b.conversa.id),
  ]);
  const agoraDepois = agoraDe(opcoes);
  if (atende !== true) {
    return desistir(atende === false ? msgSaida.foraDoTeste() : msgSaida.erroAoLer());
  }
  if (!final) {
    if (!semReleitura("final")) return desistir(msgSaida.erroAoLer());
  } else {
    // o que a leitura confirma: a conexão desativada, outro número (ou, no modelo, outro WABA), a
    // janela fechada (ou reaberta) pela hora de depois da resposta
    const usada = trava?.alvo.usada ?? conexaoUsada(b.conexao!);
    if (!mesmaConexao(final.conexao, usada, !!usado)) return desistir(msgSaida.conexaoMudou());
    if (!mesmaVia(final.ultimaDoLeadEm, agoraDepois)) return desistir(msgSaida.janelaMudou(via));
  }
  if (usado && trava && !margemCobre(ate, agoraDepois, opcoesHttp(opcoes).prazoMs)) {
    return desistir(msgSaida.modeloMudouNoEnvio());
  }

  const { token, phoneId } = tokenEPhone(b.conexao!);
  const enviado = usado
    ? await pedirPermissaoPorModeloMeta(
        token,
        phoneId,
        b.telefone!,
        { nome: usado.nome, idioma: usado.idioma },
        opcoesHttp(opcoes),
      )
    : await pedirPermissaoMeta(token, phoneId, b.telefone!, texto, opcoesHttp(opcoes));
  if (!enviado.ok) {
    if (enviado.incerto) {
      // o pedido pode ter chegado ao lead: a reserva fica sem confirmar (a resposta a ela fica
      // pendente; passado RESERVA_ESQUECIDA_MS, ela não segura um novo pedido), e a trava do envio
      // fica até vencer (4ª conferência do Sol, PR #40, item 3)
      if (trava) trava.manter = true;
      console.error("ligacao_saida_pedido_incerto", enviado.erro);
      return msgSaida.pedidoIncerto();
    }
    // a Meta recusou: nada saiu, e a reserva vira falha (o painel volta a poder pedir, pela Meta)
    const codigo = await gravarComTentativas(
      () => confirmarPedido(conexaoId, reserva, null),
      ESPERAS_GRAVAR_PEDIDO_MS,
      esperar,
    );
    if (codigo !== null) console.error("ligacao_saida_pedido_falha_sem_registro", codigo);
    return falha(
      enviado.erro === "meta_token_invalido" ? "meta_token_invalido" : "provedor_fora",
      enviado.mensagem,
    );
  }
  // a confirmação com o WAMID: a reserva vira o pedido (os status da Meta e a resposta casam por ele)
  const confirmar = () => confirmarPedido(conexaoId, reserva, enviado.wamid);
  const codigo = await gravarComTentativas(confirmar, ESPERAS_GRAVAR_PEDIDO_MS, esperar);
  if (codigo !== null) {
    // o pedido saiu e não ficou confirmado (6ª revisão do Sol 6.2, achado 2): nunca reenvia à Meta
    // (o lead já o recebeu, e ela deixa 1 por dia). A reserva continua no chat, e a confirmação segue
    // em segundo plano: a resposta do lead fica pendente até ela gravar o WAMID (v11 do 3º envio)
    console.error("ligacao_saida_pedido_confirmar_falhou", codigo);
    emSegundoPlano(
      gravarComTentativas(confirmar, ESPERAS_GRAVAR_PEDIDO_FUNDO_MS, esperar).then((c) => {
        if (c === null) console.error("ligacao_saida_pedido_confirmado_depois");
        else console.error("ligacao_saida_pedido_sem_confirmar", c);
      }),
    );
    return msgSaida.pedidoSemRegistro();
  }
  return {
    ok: true,
    estado: {
      ...estado,
      podePedir: false,
      motivo: "aguardando_lead",
      pedido: { pedidoEm, resposta: null, permanente: null, respondidoEm: null },
      pedirDeNovoEm: null,
      pedidoPor: null,
      textoPedido: null,
      modeloPedido: null,
    },
  };
}

/** Uma chamada ao banco: null quando passou, ou o código do erro (só o código, para o log). */
async function tentarNoBanco(chamada: () => Promise<unknown>): Promise<string | null> {
  let erro: unknown;
  try {
    erro = await chamada();
  } catch (e) {
    erro = e ?? "erro";
  }
  return erro ? codigoDoBanco(erro) : null;
}

/**
 * Uma chamada ao banco com uma tentativa depois de cada espera de `esperas` (0 = sem espera).
 * Devolve null quando passou, ou o código do último erro do banco (só o código, para o log).
 */
async function gravarComTentativas(
  chamada: () => Promise<unknown>,
  esperas: readonly number[],
  esperar: (ms: number) => Promise<void>,
): Promise<string | null> {
  let codigo = "sem_tentativa";
  for (const ms of esperas) {
    if (ms > 0) await esperar(ms);
    const c = await tentarNoBanco(chamada);
    if (c === null) return null;
    codigo = c;
  }
  return codigo;
}

/** O código do erro do banco que pode ir ao log: o code do Postgres e a mensagem que é só um código. */
function codigoDoBanco(erro: unknown): string {
  const o = (erro && typeof erro === "object" ? erro : {}) as { code?: unknown; message?: unknown };
  const code = typeof o.code === "string" && /^[A-Za-z0-9_]{1,20}$/.test(o.code) ? o.code : null;
  const msg =
    typeof o.message === "string" && /^[a-z0-9_]{1,60}$/i.test(o.message) ? o.message : null;
  return [code, msg].filter(Boolean).join(":") || "erro_desconhecido";
}

/**
 * As funções da v4 e da v8 do 3º envio da permissão no chat entram no types.ts quando o agente do
 * Lovable aplicar o envio (ele o regenera, e o types.ts não se edita à mão): até lá, a chamada
 * passa pelo rpc sem o tipo gerado, com os argumentos tipados aqui. Devolve o erro do banco (null =
 * passou).
 */
async function rpcSemTipo(fn: string, args: Record<string, unknown>): Promise<unknown> {
  return (await rpcSemTipoComDado(fn, args)).error;
}

/** O rpc sem o tipo gerado (ver rpcSemTipo), com o que a função devolveu. */
async function rpcSemTipoComDado(
  fn: string,
  args: Record<string, unknown>,
): Promise<{ data: unknown; error: unknown }> {
  const rpc = supabaseAdmin.rpc as unknown as (
    this: typeof supabaseAdmin,
    nome: string,
    a: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  const { data, error } = await rpc.call(supabaseAdmin, fn, args);
  return { data: data ?? null, error: error ?? null };
}

/**
 * Reserva o pedido pela ligacao_permissao_registrar_destino (a v4 do 3º envio: a
 * ligacao_permissao_registrar com o telefone), com o id provisório "reserva:<uuid>" no lugar do
 * WAMID (v8). Idempotente pelo id.
 */
async function registrarPedido(args: {
  p_conversa: string;
  p_conexao: string;
  p_wamid: string;
  p_membro: string;
  p_texto: string;
  p_momento: string;
  p_telefone: string;
}): Promise<unknown> {
  return rpcSemTipo("ligacao_permissao_registrar_destino", args);
}

/**
 * Confirma a reserva pela ligacao_permissao_confirmar (v8 do 3º envio): com o WAMID, a reserva vira
 * o pedido; sem ele (null), nada saiu e a mensagem fica "falhou". Idempotente. Devolve o erro (null
 * = confirmada). Só conta como confirmada quando o banco devolve o id da própria reserva, o uuid do
 * "reserva:<uuid>" (v9): a função devolve nulo quando a reserva não existe, já tem outro wamid ou o
 * wamid é de outro pedido, e a v8 devolvia o id de outra reserva. Nulo ou outro id é a confirmação
 * pendente, com as mesmas tentativas e o mesmo erro honesto (7ª reconferência do Sol 6.2, achado 2).
 * Ao gravar o wamid, o banco também devolve à fila do worker a resposta do lead que chegou antes
 * dela (mesmo com as 5 tentativas do evento gastas) e acorda o worker (v12 do 3º envio, 10ª
 * reconferência do Sol 6.2): a confirmação em segundo plano, que chega tarde, não perde a resposta.
 */
async function confirmarPedido(
  conexaoId: string,
  reserva: string,
  wamid: string | null,
): Promise<unknown> {
  const { data, error } = await rpcSemTipoComDado("ligacao_permissao_confirmar", {
    p_conexao: conexaoId,
    p_reserva: reserva,
    p_wamid: wamid,
  });
  if (error) return error;
  if (data === reserva.slice(PREFIXO_RESERVA_PERMISSAO.length)) return null;
  // o código que vai ao log (codigoDoBanco): a confirmação que não ficou na reserva
  return { message: data === null ? "confirmacao_nula" : "confirmou_outro_pedido" };
}

function falhaDoMotivo(
  motivo: MotivoNaoLiga | null,
  ligarDeNovoEm: string | null = null,
  modeloPedido: EstadoPermissaoDeLigar["modeloPedido"] = null,
): FalhaLigarSaida {
  switch (motivo) {
    case "meta_nao_deixa":
      return msgSaida.metaNaoDeixa(ligarDeNovoEm);
    case "sem_ligacoes":
      return msgSaida.semLigacoes();
    case "sem_telefone":
      return msgSaida.semTelefone();
    case "ligacao_em_andamento":
      return msgSaida.emAndamento();
    case "fora_da_janela":
      return msgSaida.foraDaJanela(modeloPedido);
    case "limite_de_pedidos":
    case "recusou":
    case "aguardando_lead":
      return msgSaida.limiteDePedidos();
    default:
      return msgSaida.semPermissao();
  }
}

/**
 * A saída do tronco para quem ativou antes dela (spec seção 1): a senha SIP da Meta, o PATCH no
 * tronco, o callback e a marca em parametros.ligacoes (com a trava do atualizadaEm).
 */
async function completarSaida(
  conexao: ConexaoServidor,
  ligacoes: LigacoesGravadas,
  chave: string,
  opcoes: OpcoesSaida | undefined,
): Promise<FalhaLigarSaida | null> {
  const troncoId = ligacoes.eleven.troncoId;
  if (!troncoId) return msgSaida.semLigacoes();
  const { token, phoneId } = tokenEPhone(conexao);
  const http = opcoesHttp(opcoes);
  const senha = await lerSenhaSipMeta(token, phoneId, http);
  if (!senha.ok) return falha("provedor_fora", senha.mensagem);
  const tronco = await ligarSaidaDoTronco(
    chave,
    troncoId,
    { numero: ligacoes.numero, senha: senha.senha },
    http,
  );
  if (tronco) return falha("provedor_fora", tronco.mensagem);
  // o callback não é preciso para esta ligação: sem ele, a marca não é gravada, e o próximo
  // "Ligar" refaz o upgrade (o PATCH do tronco é idempotente) até o callback ligar (Sol, PR #24)
  const callback = await ligarCallbackMeta(token, phoneId, http);
  if (!callback.ok) {
    console.error("ligacao_saida_callback_falhou", callback.erro);
    return null;
  }
  let gravou: boolean;
  try {
    gravou = await gravarLigacoes(
      conexao.id,
      { ...ligacoes, saida: true, atualizadaEm: new Date().toISOString() },
      ligacoes.atualizadaEm || "",
    );
  } catch {
    console.error("ligacao_saida_marca_falhou");
    return null;
  }
  if (gravou) return null;
  // perdeu a trava: alguém mudou as ligações no meio (Desativar, outra ativação). Só segue se
  // elas continuam ativas com o mesmo tronco (Sol, PR #24)
  try {
    const agora = await conexaoAtiva();
    const l = agora?.id === conexao.id ? lerLigacoesGravadas(agora.parametros) : null;
    if (
      l?.situacao === "ativa" &&
      l.eleven.troncoId === troncoId &&
      l.eleven.agenteId === ligacoes.eleven.agenteId
    ) {
      return null;
    }
  } catch {
    return msgSaida.erroAoLer();
  }
  return msgSaida.semLigacoes();
}

export async function ligarParaLeadLogica(
  ctx: ContextoUsuario,
  pedido: PedidoLigarSaida,
  opcoes?: OpcoesSaida,
): Promise<ResultadoLigarParaLead> {
  const agoraMs = opcoes?.agoraMs ?? Date.now();
  const lidoObjetivo = lerObjetivo(pedido.objetivo);
  if (!lidoObjetivo.ok) return lidoObjetivo;
  const objetivo = lidoObjetivo.objetivo;
  let b: Base | FalhaLigarSaida;
  try {
    b = await lerBase(ctx, pedido.conversaId, agoraMs);
  } catch {
    return msgSaida.erroAoLer();
  }
  if ("ok" in b) return b;
  // o agente escolhido (A2): pronto, ou a falha antes de consultar a Meta
  let escolhido: LinhaAgente | null = null;
  if (pedido.agenteId) {
    try {
      escolhido = await lerAgenteLinha(pedido.agenteId);
    } catch {
      return msgSaida.erroAoLer();
    }
    if (!escolhido) return msgSaida.agenteNaoExiste();
    if (indisponivelDe(escolhido)) return msgSaida.agenteNaoPronto();
  }
  const local = travaLocal(b, agoraMs);
  if (local && local.motivo !== "aguardando_lead") return falhaDoMotivo(local.motivo);
  const m = await consultar(b, opcoes);
  if (!m.ok) return m;
  const estado = estadoDaPermissao(b, m, agoraMs);
  if (!estado.podeLigar) {
    // com a permissão e o start_call travado pela Meta entre a leitura e o clique: o limite dela,
    // e não falta de permissão (pedir de novo não adianta; Sol, PR #30)
    return falhaDoMotivo(estado.motivo, estado.ligarDeNovoEm ?? null);
  }

  const conexao = b.conexao!;
  const ligacoes = b.ligacoes!;
  const troncoId = ligacoes.eleven.troncoId;
  const ligacaoToken = conexao.segredos[SEGREDO_TOKEN];
  if (!ligacoes.eleven.agenteId || !troncoId || !ligacaoToken) return msgSaida.semLigacoes();
  let chave: string | null;
  try {
    const k = await lerChaveIA("voz");
    chave = k && k.provedor === "elevenlabs" && k.chave.trim() ? k.chave : null;
  } catch {
    chave = null;
  }
  if (!chave) return msgSaida.semLigacoes();

  if (!ligacoes.saida) {
    const falhou = await completarSaida(conexao, ligacoes, chave, opcoes);
    if (falhou) return falhou;
  }

  // o agente de novo, depois das idas à Meta e à ElevenLabs (Sol, PR #26): o admin pode ter mudado
  // ou apagado o agente nesse meio; a ligação sai com a linha como ela está agora
  if (pedido.agenteId) {
    try {
      escolhido = await lerAgenteLinha(pedido.agenteId);
    } catch {
      return msgSaida.erroAoLer();
    }
    if (!escolhido) return msgSaida.agenteNaoExiste();
    if (indisponivelDe(escolhido)) return msgSaida.agenteNaoPronto();
  } else {
    // sem agente escolhido, o que atende agora (A6), relido depois das idas à rede (Sol, PR #26);
    // sem nenhuma linha (a primeira versão das ligações), o do tronco
    let quemAtende: LinhaAgente | null;
    try {
      quemAtende = (await listarAgentes()).find((a) => a.atende) ?? null;
    } catch {
      return msgSaida.erroAoLer();
    }
    if (quemAtende) {
      if (indisponivelDe(quemAtende)) return msgSaida.agenteNaoPronto();
      escolhido = quemAtende;
    }
  }
  // sem linha nenhuma, o agente do tronco, como antes (A6)
  const agenteEleven = escolhido?.idExterno ?? ligacoes.eleven.agenteId;

  // o registro, com o objetivo e os limites (do contato e da conta), numa transação
  let agente: AgenteDaLigacao | null;
  let registro:
    | {
        ligacao_id: string | null;
        id_externo: string | null;
        permitida: boolean;
        motivo: string | null;
      }
    | undefined;
  try {
    agente = escolhido
      ? {
          id: escolhido.id,
          saudacao: escolhido.saudacao,
          sincronizadoEm: escolhido.sincronizadoEm,
          duracaoMaxS: escolhido.duracaoMaxS,
          uso: escolhido.uso,
        }
      : await lerAgenteDaLigacao(agenteEleven);
  } catch {
    return msgSaida.erroAoLer();
  }
  try {
    const { data, error } = await supabaseAdmin.rpc("ligacao_iniciar_saida", {
      p_conversa: b.conversa.id,
      // sem a linha do agente (a primeira versão das ligações), nulo, como na entrada (Opus, PR #24)
      p_agente: (agente?.id ?? null) as string,
      p_momento: new Date(agoraMs).toISOString(),
      // gravado junto com a reserva (Sol, PR #26): nunca uma ligação com objetivo que some
      p_objetivo: (objetivo ?? null) as string,
    });
    if (error) {
      if (error.message === "objetivo_invalido") return msgSaida.objetivoGrande();
      // o agente apagado entre a releitura e o registro: a chave estrangeira (Opus, PR #26)
      if (error.code === "23503") return msgSaida.agenteNaoExiste();
      throw new Error("banco_ligacao_iniciar_saida");
    }
    registro = Array.isArray(data) ? data[0] : undefined;
  } catch {
    return msgSaida.erroAoGravar();
  }
  if (!registro?.permitida || !registro.ligacao_id || !registro.id_externo) {
    // o modo teste ligado e o contato fora da lista (o 4º envio do modo teste, parte 3)
    if (registro?.motivo === "fora_do_teste") return msgSaida.foraDoTeste();
    if (registro?.motivo === "limite_por_contato") return msgSaida.limitePorContato();
    if (registro?.motivo === "ligacao_em_andamento") return msgSaida.emAndamento();
    if (registro?.motivo === "limite_simultaneas") return msgSaida.limiteSimultaneas();
    if (registro?.motivo === "limite_por_dia") return msgSaida.limitePorDia();
    // o agente apagado ou solto entre a releitura e o registro (Sol, PR #26)
    if (registro?.motivo === "agente_indisponivel") return msgSaida.agenteNaoPronto();
    if (registro?.motivo === "sem_conexao" || registro?.motivo === "sem_ligacoes") {
      return msgSaida.semLigacoes();
    }
    return msgSaida.erroAoGravar();
  }
  const ligacaoId = registro.ligacao_id;
  const provisorio = registro.id_externo;

  // as variáveis da conversa: a ElevenLabs não chama o webhook de início na saída
  let variaveis: Record<string, string>;
  try {
    const [contexto, leadLido, modo] = await Promise.all([
      lerContextoAtual(),
      lerLeadDaLigacao(b.conversa.id, idExternoDaLigacao(provisorio)),
      modoDaConversa(b.conversa.id),
    ]);
    const extra = [
      LEAD_SAIDA,
      objetivo ? linhaDoObjetivo(objetivo) : "",
      modo && modo !== "nina" ? LEAD_COM_EQUIPE : "",
    ].filter(Boolean);
    const lead = [leadLido.texto, ...extra].filter(Boolean).join("\n\n");
    const sessao = await assinarSessao(
      ligacaoToken,
      b.conversa.id,
      provisorio,
      Math.floor(agoraMs / 1000),
      validadeDaSessao(agente?.duracaoMaxS),
    );
    const mandarContexto =
      !agente || agenteAtrasDoContexto(agente.sincronizadoEm, contexto.criadoEm);
    variaveis = {
      // o agente Ativo se apresenta com a saudação dele; o Receptivo, com a de quem liga (A4)
      nina_saudacao: saudacaoDoAgente(
        agente?.uso === "ligar" ? agente.saudacao : SAUDACAO_SAIDA,
        leadLido.nome,
      ),
      nina_contexto: mandarContexto ? contexto.texto : "",
      nina_lead: lead,
      [VARIAVEL_LIGACAO]: ligacaoId,
      [VARIAVEL_SESSAO]: sessao,
    };
  } catch {
    await fecharSemSair(provisorio, agoraMs);
    return msgSaida.erroAoLer();
  }

  // o modo teste, de novo, logo antes da ElevenLabs (spec, seção 6): o contato
  // pode ter saído da lista (ou o modo ligado) depois do registro. Fora, ou sem conseguir ler, a linha
  // fecha como não completada (nao_saiu) e nada sai
  const atende = await ninaAtende(b.conversa.id);
  if (atende !== true) {
    await fecharSemSair(provisorio, agoraMs);
    return atende === false ? msgSaida.foraDoTeste() : msgSaida.erroAoLer();
  }

  const chamada = await ligarPeloTronco(
    chave,
    { agenteId: agenteEleven, troncoId, para: b.telefone!, variaveis },
    opcoesHttp(opcoes),
  );
  if (!chamada.ok && chamada.incerto) {
    // a ligação pode ter saído (Sol, PR #24): a reserva fica (a conversa segue em andamento, e a
    // ligação conta no limite) até o pós-chamada confirmar pela nina_ligacao, ou as presas a
    // fecharem depois do teto; o worker acordado confere
    emSegundoPlano(acordar());
    return msgSaida.talvezTenhaSaido();
  }
  if (!chamada.ok) {
    await fecharSemSair(provisorio, agoraMs);
    return falha(
      chamada.erro === "tempo_esgotado" ? "tempo_esgotado" : "provedor_fora",
      chamada.mensagem,
    );
  }
  try {
    await confirmarLigacaoDeSaida(ligacaoId, chamada.conversaEleven);
  } catch {
    // o pós-chamada confirma pela variável nina_ligacao; a ferramenta da equipe acha pelo provisório
    console.error("ligacao_saida_confirmar_falhou");
  }
  // o worker acordado desde o começo: ele confere as presas durante a ligação
  emSegundoPlano(acordar());
  return { ok: true, ligacaoId };
}

/** A chamada não saiu: a linha fecha como não completada. Nunca lança. */
async function fecharSemSair(provisorio: string, agoraMs: number): Promise<void> {
  try {
    await encerrarLigacao(provisorio, {
      status: "nao_completada",
      encerradaEm: new Date(agoraMs).toISOString(),
      duracaoS: 0,
      motivoFim: "nao_saiu",
      resumo: null,
      transcricao: [],
      custoCreditos: null,
    });
  } catch {
    console.error("ligacao_saida_fechar_falhou");
  }
}

/**
 * Pede uma passada do worker, com renovar, pela edge desta cópia (motor-site.server.ts: o registro
 * do endereço e o acordar_motor, sem a origem do pedido). Nunca lança.
 */
async function acordar(): Promise<void> {
  const { tocarMotorDoSite } = await import("../motor-site.server");
  await tocarMotorDoSite({ renovar: true }).catch(() => undefined);
}
