// O texto padrão e o modelo da Meta do pedido de permissão para ligar (spec,
// seção 3.1, decisão de 24/11/2026; revisão do Sol no PR #40).
//
// - lerModeloDoPedido: o modelo gravado desta conta (WABA) e o que a Meta diz dele agora (status,
//   motivo da recusa, categoria e texto). Sem o ID da conta na conexão, "sem_waba"; sem modelo
//   gravado nesta conta, "sem_modelo"; mudado fora da Ciranda (variável, cabeçalho, rodapé ou botão),
//   "incompativel". Só lê.
// - modeloParaPedir: o que a janela do Ligar precisa fora das 24 h (o nome, o idioma e o texto do
//   modelo aprovado, ou por que ele não serve).
// - As travas da conexão (pegarTrava e soltarTrava, em parametros.ligacoesPermissao.travas): a
//   sincronia ("edicao") é uma de cada vez e não começa com um envio pelo modelo em andamento; os
//   envios ("envio") são vários ao mesmo tempo e não começam com uma sincronia em andamento. Elas
//   vencem sozinhas.
// - sincronizarModelo: com a trava "edicao", leva o texto padrão ao modelo. Sem modelo (ou com o
//   desativado ou o incompatível, que a Meta não edita), cria outro na conta do número (confere antes
//   que o número está no WABA); com o nome ocupado, adota o modelo compatível em pt_BR que já está lá,
//   ou tenta o nome seguinte. Com o texto diferente, edita (a Meta manda de novo para a análise): o
//   aprovado, 1 edição por dia e 10 por mês, que a Ciranda confere antes pelas edições que ela fez; o em
//   análise, nunca. Cada criação ou edição sobe a revisão do modelo.
// - As funções do cartão (só admin): ler, salvar o texto (vale na hora dentro das 24 h e vai ao
//   modelo) e criar ou mandar de novo o modelo.
// - prepararModeloNaAtivacao: o "Ativar ligações" cria o modelo em segundo plano, sem esperar a
//   aprovação e sem nunca travar a ativação (a falha só vai ao log).
//
// O token da Meta nunca volta no resultado nem vai ao log: o log só leva códigos.
import { PRAZO_MS, type OpcoesValidacao } from "@/features/servidor/http";
import {
  buscarModeloPedidoMeta,
  criarModeloPedidoMeta,
  editarModeloPedidoMeta,
  lerModeloPedidoMeta,
  numeroNaContaMeta,
  type FalhaModeloMeta,
  type ModeloMeta,
} from "@/features/servidor/ligacoes-meta";

import { membroAdmin, type ContextoUsuario } from "../configuracao.server";
import {
  categoriaDoModelo,
  comUltimoNome,
  conexaoUsada,
  edicaoLiberadaEm,
  edicoesRecentes,
  estadoDoModeloMeta,
  IDIOMA_MODELO_PEDIDO,
  lerPermissaoGravada,
  lerTextoDoPedido,
  modeloDaConta,
  motivoDaRecusa,
  msgPedido,
  nomeDoModelo,
  nomeMaisAlto,
  NOMES_MODELO_TENTADOS,
  numeroDoNome,
  FOLGA_TRAVA_MS,
  PRAZO_CRIACAO_MS,
  pegarTravaPura,
  renovarTravaPura,
  soltarTravaPura,
  textoPadraoDoPedido,
  TEXTO_PEDIDO_PADRAO,
  CHAVE_PERMISSAO,
  numeroDaConexao,
  wabaDosParametros,
  type ConexaoUsada,
  type EstadoModeloPedido,
  type FalhaPedidoDeLigacao,
  type ModeloGravado,
  type PedidoDeLigacaoTela,
  type PermissaoGravada,
  type ResultadoPedidoDeLigacao,
} from "../ligacoes/pedido-permissao";
import { conexaoAtiva } from "../nucleo/conexoes.server";
import type { ConexaoServidor } from "../nucleo/tipos";
import { gravarPermissaoPedido } from "./permissao-banco.server";

export type OpcoesPedido = OpcoesValidacao & {
  agoraMs?: number;
  /** A espera entre as tentativas de pegar a trava (os testes trocam por uma que não espera). */
  esperar?: (ms: number) => Promise<void>;
  /** O dono da trava (os testes trocam por um fixo). */
  novoId?: () => string;
  /**
   * A hora de agora, lida de novo antes de cada escrita na Meta (a trava pode vencer no meio). Sem
   * ele, o agoraMs (testes) ou o relógio.
   */
  relogio?: () => number;
};

/** A hora de agora, de novo (a trava confere com ela). */
export function agoraDoPedido(o: OpcoesPedido | undefined): number {
  return o?.relogio ? o.relogio() : (o?.agoraMs ?? Date.now());
}

function http(o: OpcoesPedido | undefined): OpcoesValidacao {
  return { ...(o?.fetch ? { fetch: o.fetch } : {}), prazoMs: o?.prazoMs ?? PRAZO_MS };
}

function tokenDa(c: ConexaoServidor): string {
  return c.segredos["token"] ?? "";
}

// ---------- a leitura ----------

/** O modelo lido agora: o gravado desta conta e o que a Meta diz dele. */
export type ModeloLido =
  | { estado: "sem_waba" | "sem_modelo"; gravado: null; meta: null; falha: null }
  | {
      estado: EstadoModeloPedido;
      gravado: ModeloGravado;
      /** null quando não deu para ler (nao_conferido) ou quando ele sumiu da Meta. */
      meta: ModeloMeta | null;
      falha: FalhaModeloMeta | null;
      /** a Meta não acha mais o modelo gravado (apagado, ou não é mais um pedido de permissão) */
      sumiu?: true;
    };

const SEM_WABA: ModeloLido = { estado: "sem_waba", gravado: null, meta: null, falha: null };
const SEM_MODELO: ModeloLido = { estado: "sem_modelo", gravado: null, meta: null, falha: null };

/** O modelo do pedido nesta conexão e o que a Meta diz dele agora. Nunca lança. */
export async function lerModeloDoPedido(
  conexao: ConexaoServidor,
  g: PermissaoGravada,
  opcoes?: OpcoesPedido,
): Promise<ModeloLido> {
  const waba = wabaDosParametros(conexao.parametros);
  if (!waba) return SEM_WABA;
  const gravado = modeloDaConta(g, waba);
  if (!gravado) return SEM_MODELO;
  const r = await lerModeloPedidoMeta(tokenDa(conexao), gravado.id, http(opcoes));
  if (!r.ok) {
    if (r.naoExiste) return { estado: "sem_modelo", gravado, meta: null, falha: null, sumiu: true };
    return { estado: "nao_conferido", gravado, meta: null, falha: r };
  }
  const { ok: _ok, ...meta } = r;
  // o modelo que existe mas perdeu o call_permission_request (trocaram os componentes no Gerenciador
  // do WhatsApp) é incompatível, e não sumido: o nome dele segue ocupado, e o corpo dele conta para a
  // recusa do duplicado (3ª conferência do Sol, PR #40, item 2)
  const estado = estadoDoModeloMeta(meta.status);
  if (estado === "sem_modelo") return { estado, gravado, meta: null, falha: null, sumiu: true };
  // mudado fora da Ciranda (variável, cabeçalho, rodapé, botão): não sai como a Ciranda o manda (achado 4)
  if (!meta.compativel) return { estado: "incompativel", gravado, meta, falha: null };
  return { estado, gravado, meta, falha: null };
}

/** O que a janela do Ligar usa fora das 24 h: o modelo aprovado, ou por que ele não serve. */
export type ModeloParaPedir =
  | { usavel: true; nome: string; idioma: string; texto: string }
  | { usavel: false; estado: EstadoModeloPedido; motivo: string | null };

export function paraPedir(lido: ModeloLido): ModeloParaPedir {
  const texto = lido.meta?.texto?.trim();
  if (lido.estado === "aprovado" && lido.gravado && texto) {
    return {
      usavel: true,
      nome: lido.meta?.nome || lido.gravado.nome,
      idioma: lido.meta?.idioma || lido.gravado.idioma,
      texto,
    };
  }
  return {
    usavel: false,
    // aprovado sem o texto (a Meta não o devolveu): não dá para registrar no chat o que saiu
    estado: lido.estado === "aprovado" ? "nao_conferido" : lido.estado,
    motivo: lido.estado === "recusado" ? motivoDaRecusa(lido.meta?.rejeicao) : null,
  };
}

/** O modelo para o pedido fora das 24 h (a janela do Ligar). Nunca lança. */
export async function modeloParaPedir(
  conexao: ConexaoServidor,
  g: PermissaoGravada,
  opcoes?: OpcoesPedido,
): Promise<ModeloParaPedir> {
  return paraPedir(await lerModeloDoPedido(conexao, g, opcoes));
}

/** O cartão do pedido a partir do gravado e do modelo lido. Pura. */
export function telaDoPedido(
  g: PermissaoGravada,
  lido: ModeloLido,
  agoraMs: number,
): PedidoDeLigacaoTela {
  const texto = textoPadraoDoPedido(g);
  const temModelo = lido.estado !== "sem_waba" && lido.estado !== "sem_modelo";
  const textoModelo = temModelo ? (lido.meta?.texto?.trim() ?? lido.gravado?.texto ?? null) : null;
  return {
    texto,
    doProduto: g.texto === null,
    modelo: {
      estado: lido.estado,
      motivo: lido.estado === "recusado" ? motivoDaRecusa(lido.meta?.rejeicao) : null,
      texto: textoModelo,
      categoria: temModelo ? categoriaDoModelo(lido.meta?.categoria) : null,
      editarDeNovoEm:
        lido.estado === "aprovado" && lido.gravado
          ? edicaoLiberadaEm(lido.gravado.edicoes, agoraMs)
          : null,
    },
    modeloDesatualizado: textoModelo !== null && textoModelo !== texto,
  };
}

// ---------- as travas (revisão do Sol, PR #40, achados 2 e 3) ----------

const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** A trava pega, com o gravado de agora; ou a falha (ocupada: outra está viva). */
export type TravaPega =
  { ok: true; g: PermissaoGravada } | { ok: false; falha: FalhaPedidoDeLigacao; ocupada?: true };

/**
 * A conexão da trava: o id e o WABA e o número que a requisição leu e usa na Meta. A trava só é pega
 * e renovada com a conexão ainda ativa e com os mesmos dois (5ª conferência do Sol, PR #40: a troca
 * de número ou a remoção do WABA no meio do envio).
 */
export type AlvoTrava = { id: string; usada: ConexaoUsada };

export function alvoDa(c: ConexaoServidor): AlvoTrava {
  return { id: c.id, usada: conexaoUsada(c) };
}

/** O porquê de uma gravação que não valeu, para o cartão. */
function falhaDaGravacao(
  motivo: "perdeu" | "conexao_com_problema" | "conexao_mudou" | "sem_conexao",
) {
  return motivo === "conexao_com_problema"
    ? msgPedido.conexaoComProblema()
    : motivo === "conexao_mudou"
      ? msgPedido.conexaoMudou()
      : motivo === "sem_conexao"
        ? msgPedido.semConexaoMeta()
        : msgPedido.erroAoGravar();
}

/**
 * Pega a trava `tipo` desta conexão em parametros.ligacoesPermissao (a gravação com a versão da
 * linha). Ocupada, espera `esperaMs` e tenta de novo, até `tentativas` vezes. Nunca lança.
 */
export async function pegarTrava(
  alvo: AlvoTrava,
  tipo: "edicao" | "envio",
  dono: string,
  agoraMs: number,
  esperar: (ms: number) => Promise<void> = dormir,
  tentativas = tipo === "edicao" ? 3 : 2,
): Promise<TravaPega> {
  for (let i = 0; i < tentativas; i++) {
    if (i > 0) await esperar(tipo === "edicao" ? 1000 : 750);
    let ocupada = false;
    let r: Awaited<ReturnType<typeof gravarPermissaoPedido>>;
    try {
      r = await gravarPermissaoPedido(
        alvo.id,
        (atual) => {
          const novo = pegarTravaPura(atual, tipo, dono, agoraMs + i);
          if (novo === "ocupada") {
            ocupada = true;
            return null;
          }
          return novo;
        },
        { usada: alvo.usada },
      );
    } catch {
      return { ok: false, falha: msgPedido.erroAoGravar() };
    }
    if (!r.ok) return { ok: false, falha: falhaDaGravacao(r.motivo) };
    if (!ocupada) return { ok: true, g: r.gravada };
  }
  return { ok: false, falha: msgPedido.modeloOcupado(), ocupada: true };
}

/**
 * Confere e renova a trava de `dono` antes de uma escrita na Meta (renovarTravaPura: ainda dela, viva,
 * sem outra por cima e com a revisão do modelo esperada). Devolve até quando ela vale agora (o `ate`
 * gravado, em ms); null = não vale mais, e nada vai à Meta. Nunca lança.
 *
 * A gravação confere a versão da linha: se outro Worker tomou a trava (o que é sempre uma escrita na
 * mesma linha) entre a leitura e a escrita, ela não vale. Mas a hora usada para decidir é a de antes
 * de esperar o banco: quem chama confere, com a hora de depois da resposta, se o que sobra da trava
 * cobre a chamada à Meta inteira (margemCobre; 3ª conferência do Sol, PR #40, item 1).
 *
 * Na mesma gravação condicional, a conexão tem de continuar ativa e com o WABA e o número de
 * `alvo.usada` (5ª conferência do Sol, PR #40): senão, `conexaoMudou`, e nada vai à Meta.
 */
export type TravaRenovada = { ok: true; ate: number } | { ok: false; conexaoMudou: boolean };

export async function renovarTrava(
  alvo: AlvoTrava,
  tipo: "edicao" | "envio",
  dono: string,
  revisaoEsperada: number | null,
  agoraMs: number,
): Promise<TravaRenovada> {
  let ate: number | null = null;
  try {
    const r = await gravarPermissaoPedido(
      alvo.id,
      (atual) => {
        const novo = renovarTravaPura(atual, tipo, dono, revisaoEsperada, agoraMs);
        const minha =
          novo &&
          (tipo === "edicao"
            ? novo.travas.edicao
            : novo.travas.envios.find((t) => t.dono === dono));
        ate = minha ? Date.parse(minha.ate) : null;
        return novo;
      },
      { usada: alvo.usada },
    );
    if (!r.ok) return { ok: false, conexaoMudou: r.motivo === "conexao_mudou" };
    return r.mudou && ate !== null ? { ok: true, ate } : { ok: false, conexaoMudou: false };
  } catch {
    return { ok: false, conexaoMudou: false };
  }
}

/**
 * O que sobra da trava (até `ateMs`), medido com a hora de depois da resposta do banco, cobre a
 * chamada à Meta inteira (o prazo dela) com a folga? A folga cobre o desvio de relógio entre os
 * Workers e o pedido que ainda está a caminho quando o prazo corta a chamada.
 */
export function margemCobre(ateMs: number | null, agoraDepoisMs: number, prazoMs: number): boolean {
  return ateMs !== null && ateMs - agoraDepoisMs >= prazoMs + FOLGA_TRAVA_MS;
}

/**
 * Solta a trava de `dono`. `conferir` vê o gravado de agora antes (o envio confere a revisão do
 * modelo). Nunca lança: a trava que não sai vence sozinha.
 */
export async function soltarTrava(
  conexaoId: string,
  dono: string,
  agoraMs: number,
  conferir?: (atual: PermissaoGravada) => void,
): Promise<void> {
  try {
    const r = await gravarPermissaoPedido(conexaoId, (atual) => {
      conferir?.(atual);
      return soltarTravaPura(atual, dono, agoraMs);
    });
    if (!r.ok) console.error("ligacoes_pedido_trava_nao_saiu", r.motivo);
  } catch {
    console.error("ligacoes_pedido_trava_nao_saiu", "excecao");
  }
}

// ---------- criar e editar ----------

type Criado = {
  ok: true;
  id: string;
  nome: string;
  idioma: string;
  texto: string;
  status: string;
  categoria: string | null;
};

/** O phoneId da conexão (o número que o modelo tem de ter na conta). */
function phoneDa(c: ConexaoServidor): string {
  return numeroDaConexao(c.parametros, c.id_externo);
}

/**
 * Cria o modelo com o primeiro nome livre, na conta do número (achado 7: confere antes que o número
 * está no WABA). Começa no nome seguinte ao do modelo que está sendo trocado (o desativado, o
 * incompatível, o apagado), ou no nome base numa conta sem modelo, e tenta até NOMES_MODELO_TENTADOS
 * nomes (reconferência do Sol, PR #40, item 4: recomeçar no nome base religava um modelo antigo, com o
 * texto antigo). O nome ocupado só é adotado se o modelo de lá é compatível (só o corpo fixo e o pedido
 * de permissão, em pt_BR), não é o trocado, não está desativado nem apagado, e tem o texto pretendido
 * (de uma criação anterior que não ficou gravada, ou que estourou o prazo); senão, a Ciranda tenta o
 * seguinte. `antesDeCriar` confere e renova a trava antes de cada criação (item 1). O prazo total
 * (PRAZO_CRIACAO_MS) é medido depois de cada renovação e antes de cada chamada à Meta, e cada chamada
 * só ganha o que sobra dele (4ª conferência do Sol, PR #40, item 2).
 */
async function criarOuAdotar(
  token: string,
  waba: string,
  phoneId: string,
  texto: string,
  opcoes: OpcoesValidacao,
  trocado: { id: string | null; nome: string } | null,
  antesDeCriar: () => Promise<FalhaPedidoDeLigacao | null>,
  agora: () => number,
): Promise<Criado | FalhaModeloMeta> {
  const comeco = agora();
  // o prazo total da busca (3ª conferência do Sol, item 2): a Meta lenta (ou o banco lento, na
  // renovação) não segura a sincronia. null = acabou; senão, as opções da próxima chamada à Meta, com
  // o limite dela cortado no que sobra
  const restante = (): OpcoesValidacao | null => {
    const sobra = PRAZO_CRIACAO_MS - (agora() - comeco);
    return sobra > 0 ? { ...opcoes, prazoMs: Math.min(opcoes.prazoMs ?? PRAZO_MS, sobra) } : null;
  };
  const conta = await numeroNaContaMeta(token, waba, phoneId, restante() ?? opcoes);
  if (!conta.ok) return conta;
  if (!conta.esta) return msgPedido.wabaDeOutroNumero();
  const inicio = trocado ? (numeroDoNome(trocado.nome) ?? 0) + 1 : 1;
  const fim = inicio + NOMES_MODELO_TENTADOS - 1;
  for (let n = inicio; n <= fim; n++) {
    const nome = nomeDoModelo(n);
    if (!restante()) return msgPedido.criacaoDemorou();
    const travada = await antesDeCriar();
    if (travada) return travada;
    // depois da renovação, que pode ter demorado
    const paraCriar = restante();
    if (!paraCriar) return msgPedido.criacaoDemorou();
    const c = await criarModeloPedidoMeta(token, waba, { nome, texto }, paraCriar);
    if (c.ok) {
      return {
        ok: true,
        id: c.id,
        nome,
        idioma: IDIOMA_MODELO_PEDIDO,
        texto,
        status: c.status || "PENDING",
        categoria: c.categoria,
      };
    }
    if (c.erro !== "nome_ocupado") return c;
    const paraBuscar = restante();
    if (!paraBuscar) return msgPedido.criacaoDemorou();
    const b = await buscarModeloPedidoMeta(token, waba, nome, paraBuscar);
    if (!b.ok) return b;
    const m = b.modelo;
    const estado = m ? estadoDoModeloMeta(m.status) : "sem_modelo";
    if (
      m &&
      m.compativel &&
      m.id !== (trocado?.id ?? null) &&
      estado !== "sem_modelo" &&
      estado !== "desativado" &&
      m.texto?.trim() === texto
    ) {
      return {
        ok: true,
        id: m.id,
        nome,
        idioma: m.idioma,
        texto: m.texto.trim(),
        status: m.status,
        categoria: m.categoria,
      };
    }
  }
  return msgPedido.nomeOcupado(inicio, fim);
}

/**
 * O modelo que está sendo trocado na conta: o gravado (com o id, que não se adota de novo) e, para
 * começar a busca, o nome mais alto entre o dele e o último da conta (4ª conferência do Sol, PR #40,
 * item 2). null = a conta nunca teve modelo da Ciranda: começa no nome base.
 */
function trocadoNaConta(
  gravado: ModeloGravado | null,
  g: PermissaoGravada,
  waba: string,
): { id: string | null; nome: string } | null {
  const nome = nomeMaisAlto(gravado?.nome, g.ultimosNomes[waba]);
  return nome ? { id: gravado?.id ?? null, nome } : null;
}

/** O resultado da sincronia: o modelo como ficou, o gravado como ficou e a falha, se houve. */
export type Sincronia = {
  lido: ModeloLido;
  g: PermissaoGravada;
  falha: FalhaPedidoDeLigacao | null;
};

function semIncerto(f: FalhaModeloMeta): FalhaPedidoDeLigacao {
  return { ok: false, erro: f.erro, mensagem: f.mensagem };
}

/**
 * Grava o modelo novo (ou null, para esquecer o que sumiu), sem mexer no texto nem nas travas, só
 * por cima do modelo `seEra` (o id lido antes) com a revisão esperada. Com `dono`, só com a trava
 * "edicao" dele ainda vigente (item 1 da reconferência do Sol, PR #40: a edição que terminou com a
 * trava vencida não grava); sem `dono`, só sem uma sincronia viva. Só com a conexão ainda ativa e com
 * o WABA e o número de `alvo.usada` (5ª conferência do Sol, PR #40: a criação feita numa conexão
 * que foi desativada no meio não grava nada nela). ok false = não gravou (`conexaoMudou`: por isso).
 */
async function gravarModelo(
  alvo: AlvoTrava,
  modelo: ModeloGravado | null,
  agoraMs: number,
  seEra: { id: string | null; revisao: number | null },
  dono: string | null,
): Promise<{ ok: true; g: PermissaoGravada } | { ok: false; conexaoMudou: boolean }> {
  try {
    const r = await gravarPermissaoPedido(
      alvo.id,
      (atual) => {
        if ((atual.modelo?.id ?? null) !== seEra.id) return null;
        if ((atual.modelo?.revisao ?? null) !== seEra.revisao) return null;
        const edicao = atual.travas.edicao;
        const vigente = !!edicao && Date.parse(edicao.ate) > agoraMs;
        if (dono ? !vigente || edicao!.dono !== dono : vigente) return null;
        // o último nome de cada conta fica, mesmo quando o modelo some (o esquecido) ou quando a
        // conexão passa para outra conta (4ª conferência do Sol, PR #40, item 2)
        return {
          ...atual,
          modelo,
          ultimosNomes: comUltimoNome(comUltimoNome(atual.ultimosNomes, atual.modelo), modelo),
          atualizadoEm: new Date(agoraMs).toISOString(),
        };
      },
      { usada: alvo.usada },
    );
    if (!r.ok) return { ok: false, conexaoMudou: r.motivo === "conexao_mudou" };
    return r.mudou ? { ok: true, g: r.gravada } : { ok: false, conexaoMudou: false };
  } catch {
    return { ok: false, conexaoMudou: false };
  }
}

/** O texto de quando o modelo foi criado ou adotado na Meta e não ficou gravado aqui. */
const msgModeloSemRegistro = (): FalhaPedidoDeLigacao => ({
  ok: false,
  erro: "erro_ao_gravar",
  mensagem:
    "O modelo foi criado na Meta, mas não conseguimos guardá-lo aqui. Tente de novo: a Ciranda acha o modelo que já está lá.",
});

/**
 * Leva o texto padrão ao modelo da conta: cria, se não há (ou se o que há foi desativado ou mudado
 * fora da Ciranda); edita, se o texto é outro. Uma de cada vez por conexão, e nunca com um envio pelo
 * modelo em andamento (a trava "edicao", achado 3 da revisão do Sol, PR #40): com a trava ocupada,
 * nada vai à Meta. O texto e o modelo são os do gravado de quando a trava foi pega. Antes de cada
 * escrita na Meta, a trava é conferida e renovada (item 1 da reconferência). Nunca lança. A falha diz
 * por que o modelo não mudou (o texto padrão, já gravado, vale de todo jeito).
 */
export async function sincronizarModelo(
  conexao: ConexaoServidor,
  opcoes: OpcoesPedido | undefined,
  agoraMs: number,
): Promise<Sincronia> {
  const waba = wabaDosParametros(conexao.parametros);
  const g0 = lerPermissaoGravada(conexao.parametros);
  if (!waba) return { lido: SEM_WABA, g: g0, falha: msgPedido.semWaba() };
  const dono = (opcoes?.novoId ?? (() => crypto.randomUUID()))();
  const trava = await pegarTrava(alvoDa(conexao), "edicao", dono, agoraMs, opcoes?.esperar);
  if (!trava.ok) {
    // o cartão mostra o modelo como está, com o porquê
    const lido = await lerModeloDoPedido(conexao, g0, opcoes);
    return { lido, g: g0, falha: trava.falha };
  }
  try {
    return await sincronizarComTrava(conexao, waba, trava.g, dono, opcoes, agoraMs);
  } finally {
    await soltarTrava(conexao.id, dono, agoraDoPedido(opcoes));
  }
}

async function sincronizarComTrava(
  conexao: ConexaoServidor,
  waba: string,
  g: PermissaoGravada,
  dono: string,
  opcoes: OpcoesPedido | undefined,
  agoraMs: number,
): Promise<Sincronia> {
  const token = tokenDa(conexao);
  const texto = textoPadraoDoPedido(g);
  const lido = await lerModeloDoPedido(conexao, g, opcoes);
  const agoraIso = new Date(agoraMs).toISOString();
  // a revisão de quando a trava foi pega: a escrita na Meta e a gravação só valem com ela
  const revisaoLida = g.modelo?.revisao ?? null;
  const revisao = (revisaoLida ?? 0) + 1;
  const seEra = { id: g.modelo?.id ?? null, revisao: revisaoLida };
  // antes de cada escrita na Meta: a trava ainda é desta sincronia, viva, a revisão é a lida, a
  // conexão continua ativa, com o WABA e o número desta leitura (5ª conferência do Sol, PR #40), e o
  // que sobra da trava, medido depois da resposta do banco, cobre a chamada à Meta (3ª conferência,
  // item 1). null = vale; senão, o porquê, e nada vai à Meta
  const alvo = alvoDa(conexao);
  const travaVale = async (): Promise<FalhaPedidoDeLigacao | null> => {
    const r = await renovarTrava(alvo, "edicao", dono, revisaoLida, agoraDoPedido(opcoes));
    if (!r.ok) return r.conexaoMudou ? msgPedido.conexaoMudou() : msgPedido.modeloOcupado();
    return margemCobre(r.ate, agoraDoPedido(opcoes), http(opcoes).prazoMs ?? PRAZO_MS)
      ? null
      : msgPedido.modeloOcupado();
  };

  if (lido.estado === "sem_waba") return { lido, g, falha: msgPedido.semWaba() };
  if (lido.estado === "nao_conferido") {
    return { lido, g, falha: lido.falha ? semIncerto(lido.falha) : msgPedido.metaFora() };
  }
  if (
    lido.estado === "sem_modelo" ||
    lido.estado === "incompativel" ||
    lido.estado === "desativado"
  ) {
    // o desativado e o incompatível não se editam (a Meta só edita o aprovado, o recusado e o
    // pausado): só outro modelo. A Meta recusa o modelo novo com o mesmo corpo e o mesmo rodapé de um
    // que existe (achado 5 e item 4 da reconferência): o mesmo texto, sem rodapé lá, pede outro texto
    if (lido.estado !== "sem_modelo") {
      const doAntigo = (lido.meta?.texto ?? lido.gravado?.texto ?? "").trim();
      if (doAntigo === texto && !lido.meta?.rodape) {
        return {
          lido,
          g,
          falha:
            lido.estado === "desativado" ? msgPedido.desativadoMesmoTexto() : msgPedido.duplicado(),
        };
      }
    }
    const criado = await criarOuAdotar(
      token,
      waba,
      phoneDa(conexao),
      texto,
      http(opcoes),
      trocadoNaConta(lido.gravado, g, waba),
      travaVale,
      () => agoraDoPedido(opcoes),
    );
    if (!criado.ok) return { lido, g, falha: semIncerto(criado) };
    const gravado: ModeloGravado = {
      wabaId: waba,
      id: criado.id,
      nome: criado.nome,
      idioma: criado.idioma,
      texto: criado.texto,
      enviadoEm: agoraIso,
      edicoes: [],
      revisao,
    };
    const meta: ModeloMeta = {
      id: criado.id,
      nome: criado.nome,
      idioma: criado.idioma,
      status: criado.status,
      rejeicao: null,
      categoria: criado.categoria,
      texto: criado.texto,
      rodape: null,
      pedeLigacao: true,
      compativel: true,
    };
    const novoLido: ModeloLido = {
      estado: estadoDoModeloMeta(criado.status),
      gravado,
      meta,
      falha: null,
    };
    const g2 = await gravarModelo(alvo, gravado, agoraDoPedido(opcoes), seEra, dono);
    if (!g2.ok) {
      // criado na Meta e não gravado aqui; com a conexão trocada no meio, nada é gravado nela
      const falha = g2.conexaoMudou ? msgPedido.conexaoMudou() : msgModeloSemRegistro();
      return { lido: novoLido, g, falha };
    }
    return { lido: novoLido, g: g2.g, falha: null };
  }
  if (!lido.meta || !lido.gravado) return { lido, g, falha: msgPedido.metaFora() };
  const gravado = lido.gravado;
  if ((lido.meta.texto ?? "").trim() === texto) return { lido, g, falha: null };

  // o texto padrão mudou: a edição manda o modelo de novo para a análise
  if (lido.estado === "em_analise") return { lido, g, falha: msgPedido.emAnalise() };
  if (lido.estado === "aprovado") {
    const libera = edicaoLiberadaEm(gravado.edicoes, agoraMs);
    if (libera) return { lido, g, falha: msgPedido.limiteDeEdicoes(libera) };
  }
  const travada = await travaVale();
  if (travada) return { lido, g, falha: travada };
  const editado = await editarModeloPedidoMeta(token, gravado.id, texto, http(opcoes));
  if (!editado.ok) return { lido, g, falha: semIncerto(editado) };
  const novo: ModeloGravado = {
    ...gravado,
    texto,
    enviadoEm: agoraIso,
    // só a edição do aprovado conta no limite da Meta
    edicoes: [
      ...edicoesRecentes(gravado.edicoes, agoraMs),
      ...(lido.estado === "aprovado" ? [agoraIso] : []),
    ],
    revisao,
  };
  const novoLido: ModeloLido = {
    estado: "em_analise",
    gravado: novo,
    meta: { ...lido.meta, status: "PENDING", rejeicao: null, texto },
    falha: null,
  };
  const g2 = await gravarModelo(alvo, novo, agoraDoPedido(opcoes), seEra, dono);
  if (g2.ok) return { lido: novoLido, g: g2.g, falha: null };
  console.error("ligacoes_pedido_modelo_gravar_falhou");
  // a conexão trocada no meio da edição: nada é gravado nela, e o cartão diz por quê
  if (g2.conexaoMudou) return { lido: novoLido, g, falha: msgPedido.conexaoMudou() };
  // a edição valeu na Meta, mas a trava venceu ou a revisão mudou no meio: o banco não a grava (o
  // estado do cartão sai da Meta, e a conta das edições fica para trás)
  return { lido: novoLido, g, falha: null };
}

// ---------- o cartão (só admin) ----------

async function conexaoMeta(): Promise<ConexaoServidor | FalhaPedidoDeLigacao> {
  let c: ConexaoServidor | null;
  try {
    c = await conexaoAtiva();
  } catch {
    return msgPedido.erroAoLer();
  }
  return c && c.gateway === "meta" ? c : msgPedido.semConexaoMeta();
}

function ehFalha<T extends object>(v: T | FalhaPedidoDeLigacao): v is FalhaPedidoDeLigacao {
  return "ok" in v && (v as { ok: unknown }).ok === false;
}

/** Esquece o modelo que sumiu da Meta (o "Criar o modelo" volta). Melhor esforço. */
async function esquecerSeSumiu(c: ConexaoServidor, lido: ModeloLido, agoraMs: number) {
  if (!("sumiu" in lido) || !lido.sumiu || !lido.gravado) return;
  await gravarModelo(
    alvoDa(c),
    null,
    agoraMs,
    { id: lido.gravado.id, revisao: lido.gravado.revisao },
    null,
  );
}

/** O cartão do pedido: o texto padrão e o modelo, com o estado lido na Meta agora. */
export async function pedidoDeLigacaoLogica(
  ctx: ContextoUsuario,
  opcoes?: OpcoesPedido,
): Promise<ResultadoPedidoDeLigacao> {
  const agoraMs = opcoes?.agoraMs ?? Date.now();
  if (!(await membroAdmin(ctx))) return msgPedido.semAcesso();
  const c = await conexaoMeta();
  if (ehFalha(c)) return c;
  const g = lerPermissaoGravada(c.parametros);
  const lido = await lerModeloDoPedido(c, g, opcoes);
  await esquecerSeSumiu(c, lido, agoraMs);
  return { ok: true, pedido: telaDoPedido(g, lido, agoraMs) };
}

/**
 * Salva o texto padrão (vale na hora para o pedido dentro das 24 h) e o leva ao modelo da Meta. O
 * modelo que não muda (em análise, no limite de edições, sem o ID da conta, a Meta fora) volta como
 * `aviso`, com o texto salvo.
 */
export async function salvarTextoDoPedidoLogica(
  ctx: ContextoUsuario,
  entrada: unknown,
  opcoes?: OpcoesPedido,
): Promise<ResultadoPedidoDeLigacao> {
  const agoraMs = opcoes?.agoraMs ?? Date.now();
  if (!(await membroAdmin(ctx))) return msgPedido.semAcesso();
  const bruto =
    entrada && typeof entrada === "object" ? (entrada as Record<string, unknown>)["texto"] : null;
  const lido = lerTextoDoPedido(bruto, true);
  if (!lido.ok) return msgPedido.textoInvalido(lido.mensagem);
  const c = await conexaoMeta();
  if (ehFalha(c)) return c;
  // o texto do produto fica como null: o padrão continua sendo o do produto
  const novo = lido.texto === TEXTO_PEDIDO_PADRAO ? null : lido.texto;
  let g: PermissaoGravada;
  try {
    const r = await gravarPermissaoPedido(c.id, (atual) =>
      atual.texto === novo
        ? null
        : { ...atual, texto: novo, atualizadoEm: new Date(agoraMs).toISOString() },
    );
    if (!r.ok) return falhaDaGravacao(r.motivo);
    g = r.gravada;
  } catch {
    return msgPedido.erroAoGravar();
  }
  const s = await sincronizarModelo(
    { ...c, parametros: { ...c.parametros, [CHAVE_PERMISSAO]: g } },
    opcoes,
    agoraMs,
  );
  const pedido = telaDoPedido(s.g, s.lido, agoraMs);
  if (!s.falha) return { ok: true, pedido };
  console.error("ligacoes_pedido_modelo_nao_mudou", s.falha.erro);
  return {
    ok: true,
    pedido,
    aviso: `O texto novo já vale para os pedidos dentro das 24 h, mas o modelo da Meta (o pedido fora das 24 h) não mudou. ${s.falha.mensagem}`,
  };
}

/** Cria o modelo, ou manda o texto padrão de novo para a análise (o botão do cartão). */
export async function enviarModeloDoPedidoLogica(
  ctx: ContextoUsuario,
  opcoes?: OpcoesPedido,
): Promise<ResultadoPedidoDeLigacao> {
  const agoraMs = opcoes?.agoraMs ?? Date.now();
  if (!(await membroAdmin(ctx))) return msgPedido.semAcesso();
  const c = await conexaoMeta();
  if (ehFalha(c)) return c;
  const s = await sincronizarModelo(c, opcoes, agoraMs);
  if (s.falha) return s.falha;
  return { ok: true, pedido: telaDoPedido(s.g, s.lido, agoraMs) };
}

/**
 * O "Ativar ligações" cria o modelo do pedido (spec, seção 1): sem esperar a
 * aprovação, e só se ainda não há um nesta conta. Nunca lança nem trava a ativação: sem o ID da
 * conta, ou com a Meta recusando, o cartão do pedido mostra o que falta e cria depois.
 */
export async function prepararModeloNaAtivacao(
  conexao: ConexaoServidor,
  opcoes?: OpcoesPedido,
): Promise<void> {
  try {
    const waba = wabaDosParametros(conexao.parametros);
    if (!waba) {
      console.error("ligacoes_ativar_modelo_sem_waba");
      return;
    }
    const g = lerPermissaoGravada(conexao.parametros);
    if (modeloDaConta(g, waba)) return;
    const s = await sincronizarModelo(conexao, opcoes, opcoes?.agoraMs ?? Date.now());
    if (s.falha) console.error("ligacoes_ativar_modelo_falhou", s.falha.erro);
  } catch {
    console.error("ligacoes_ativar_modelo_falhou", "excecao");
  }
}
