import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  agentesParaLigar,
  ligarParaLead,
  pedirPermissaoDeLigar,
  permissaoDeLigar,
} from "@/features/mensageria/configuracao.functions";
import {
  ESTADOS_MODELO,
  MAX_TEXTO_PEDIDO,
  TEXTO_PEDIDO_PADRAO,
  type EstadoModeloPedido,
} from "@/features/mensageria/ligacoes/pedido-permissao";
import {
  MAX_OBJETIVO_LIGACAO,
  OBJETIVOS_AGENTE,
  USOS_AGENTE,
  VIAS_PEDIDO,
  type AgenteIndisponivel,
  type AgenteParaLigar,
  type EstadoPermissaoDeLigar,
  type MotivoNaoLiga,
  type ObjetivoAgente,
  type PedidoDePermissao,
  type PedidoPor,
  type PermissaoDeLigar,
  type UsoAgente,
} from "@/features/mensageria/ligacoes/tipos";

import { useExemplo } from "../exemplo/ProvedorExemplo";
import { useModoDados } from "./ProvedorDados";

// A Ciranda ligando para o lead (spec, seção 6): o botão "Ligar" da conversa lê
// e age só por aqui.
//
// - banco: as funções de servidor `permissaoDeLigar`, `pedirPermissaoDeLigar` e `ligarParaLead`
//   (todas com { conversaId }). A permissão só é lida quando o painel do botão abre (cada leitura
//   pode ir à Meta) e, com o pedido aguardando o lead, a cada 10 s enquanto o painel está aberto (o
//   servidor responde pelo banco nesse caso);
// - exemplo (a demo e os testes): uma simulação sem rede. A 1ª leitura pede permissão; o pedido
//   espera o lead; a leitura seguinte vem com a permissão de 7 dias; ligar dá certo.
//
// Ligar com um agente (spec): a janela lê `agentesParaLigar` ao abrir (no
// exemplo, os agentes do estado) e o "Ligar agora" leva o agente escolhido e o objetivo.
//
// O pedido de permissão (decisão de 24/11/2026): o estado diz como ele sai (`pedidoPor`: a mensagem
// dentro das 24 h, ou o modelo aprovado pela Meta fora delas) e o texto (`textoPedido`). O "Pedir"
// leva a via que a janela mostrou e, na mensagem, o texto que a equipe ajustou para o lead.

const MOTIVOS: readonly MotivoNaoLiga[] = [
  "sem_ligacoes",
  "sem_telefone",
  "pedir",
  "aguardando_lead",
  "recusou",
  "fora_da_janela",
  "limite_de_pedidos",
  "meta_nao_deixa",
  "ligacao_em_andamento",
];
const PERMISSOES: readonly PermissaoDeLigar[] = ["permanente", "temporaria", "nenhuma"];

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function pedidoDe(v: unknown): PedidoDePermissao | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const pedidoEm = texto(o["pedidoEm"]);
  if (!pedidoEm) return null;
  const resposta =
    o["resposta"] === "aceitou" || o["resposta"] === "recusou" ? o["resposta"] : null;
  return {
    pedidoEm,
    resposta,
    permanente: typeof o["permanente"] === "boolean" ? o["permanente"] : null,
    respondidoEm: texto(o["respondidoEm"]),
    ...(o["semConfirmar"] === true ? { semConfirmar: true } : {}),
  };
}

/** O estado do botão que veio do servidor, conferido campo a campo; null fora do formato. */
export function estadoPermissaoDe(v: unknown): EstadoPermissaoDeLigar | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const permissao = o["permissao"];
  if (typeof permissao !== "string" || !(PERMISSOES as readonly string[]).includes(permissao))
    return null;
  const motivo = o["motivo"];
  return {
    permissao: permissao as PermissaoDeLigar,
    expiraEm: texto(o["expiraEm"]),
    podeLigar: o["podeLigar"] === true,
    podePedir: o["podePedir"] === true,
    dentroDaJanela: o["dentroDaJanela"] === true,
    motivo:
      typeof motivo === "string" && (MOTIVOS as readonly string[]).includes(motivo)
        ? (motivo as MotivoNaoLiga)
        : null,
    pedido: pedidoDe(o["pedido"]),
    pedirDeNovoEm: texto(o["pedirDeNovoEm"]),
    ligarDeNovoEm: texto(o["ligarDeNovoEm"]),
    pedidoPor:
      typeof o["pedidoPor"] === "string" &&
      (VIAS_PEDIDO as readonly string[]).includes(o["pedidoPor"])
        ? (o["pedidoPor"] as PedidoPor)
        : null,
    textoPedido: texto(o["textoPedido"]),
    modeloPedido: modeloPedidoDe(o["modeloPedido"]),
  };
}

/** O estado do modelo no "fora_da_janela", conferido; null fora do formato. */
function modeloPedidoDe(v: unknown): { estado: EstadoModeloPedido; motivo: string | null } | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const estado = o["estado"];
  if (typeof estado !== "string" || !(ESTADOS_MODELO as readonly string[]).includes(estado))
    return null;
  return { estado: estado as EstadoModeloPedido, motivo: texto(o["motivo"]) };
}

/** A recusa das três funções: o código e a frase pronta do servidor (nunca o texto cru de um erro). */
export interface FalhaSaida {
  erro: string;
  mensagem: string | null;
}

function falhaDe(r: unknown): FalhaSaida {
  if (!r || typeof r !== "object") return { erro: "falha", mensagem: null };
  const o = r as Record<string, unknown>;
  return {
    erro: typeof o["erro"] === "string" ? o["erro"] : "falha",
    mensagem: texto(o["mensagem"]),
  };
}

export type ResultadoEstadoSaida =
  { ok: true; estado: EstadoPermissaoDeLigar } | ({ ok: false } & FalhaSaida);
export type ResultadoLigarSaida = { ok: true } | ({ ok: false } & FalhaSaida);
export type ResultadoAgentesSaida =
  { ok: true; agentes: AgenteParaLigar[] } | ({ ok: false } & FalhaSaida);

const INDISPONIVEIS: readonly AgenteIndisponivel[] = ["nao_sincronizado"];

/** Um agente da janela que veio do servidor, conferido campo a campo; null fora do formato. */
export function agenteParaLigarDe(v: unknown): AgenteParaLigar | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = texto(o["id"]);
  const nome = texto(o["nome"]);
  const uso = o["uso"];
  if (!id || !nome || typeof uso !== "string" || !(USOS_AGENTE as readonly string[]).includes(uso))
    return null;
  const objetivo = o["objetivo"];
  const indisponivel = o["indisponivel"];
  return {
    id,
    nome,
    uso: uso as UsoAgente,
    objetivo:
      typeof objetivo === "string" && (OBJETIVOS_AGENTE as readonly string[]).includes(objetivo)
        ? (objetivo as ObjetivoAgente)
        : "outro",
    atende: o["atende"] === true,
    // um motivo desconhecido também deixa o agente de fora: na dúvida, não liga
    indisponivel:
      indisponivel === null || indisponivel === undefined
        ? null
        : (INDISPONIVEIS as readonly unknown[]).includes(indisponivel)
          ? (indisponivel as AgenteIndisponivel)
          : "nao_sincronizado",
    // a última atualização falhou: ele liga com a configuração anterior (só um aviso)
    desatualizado: o["desatualizado"] === true,
  };
}

/** A ordem da janela (A2): os Ativos primeiro, depois por nome. */
export function ordenarAgentesParaLigar(agentes: readonly AgenteParaLigar[]): AgenteParaLigar[] {
  return [...agentes].sort(
    (a, b) =>
      (a.uso === "ligar" ? 0 : 1) - (b.uso === "ligar" ? 0 : 1) ||
      a.nome.localeCompare(b.nome, "pt-BR"),
  );
}

async function comoAgentes(p: Promise<unknown>): Promise<ResultadoAgentesSaida> {
  try {
    const r = await p;
    if (r && typeof r === "object" && (r as Record<string, unknown>)["ok"] === true) {
      const lista = (r as Record<string, unknown>)["agentes"];
      if (!Array.isArray(lista)) return { ok: false, erro: "falha", mensagem: null };
      const agentes = lista.map(agenteParaLigarDe).filter((a): a is AgenteParaLigar => !!a);
      return { ok: true, agentes: ordenarAgentesParaLigar(agentes) };
    }
    return { ok: false, ...falhaDe(r) };
  } catch {
    return { ok: false, erro: "falha", mensagem: null };
  }
}

/** O que o "Ligar agora" leva além da conversa: o agente e o objetivo (sem eles, o servidor usa o que atende). */
export interface PedidoLigarTela {
  agenteId?: string | undefined;
  objetivo?: string | undefined;
}

/**
 * O que o "Pedir" leva além da conversa: a via que a janela mostrou e, na mensagem, o texto ajustado
 * para este lead (sem ele, o servidor usa o padrão).
 */
export interface PedidoPermissaoTela {
  via?: PedidoPor | undefined;
  texto?: string | undefined;
}

/** As funções de servidor (os testes trocam por ServidorSaidaContexto). */
export interface ServidorSaida {
  permissao(conversaId: string): Promise<unknown>;
  pedir(conversaId: string, pedido?: PedidoPermissaoTela): Promise<unknown>;
  ligar(conversaId: string, pedido?: PedidoLigarTela): Promise<unknown>;
  agentes(): Promise<unknown>;
}

export const SERVIDOR_SAIDA: ServidorSaida = {
  permissao: (conversaId) => permissaoDeLigar({ data: { conversaId } }),
  pedir: (conversaId, pedido = {}) =>
    pedirPermissaoDeLigar({
      data: {
        conversaId,
        ...(pedido.via ? { via: pedido.via } : {}),
        ...(pedido.texto !== undefined ? { texto: pedido.texto } : {}),
      },
    }),
  ligar: (conversaId, pedido = {}) =>
    ligarParaLead({
      data: {
        conversaId,
        ...(pedido.agenteId ? { agenteId: pedido.agenteId } : {}),
        ...(pedido.objetivo ? { objetivo: pedido.objetivo } : {}),
      },
    }),
  agentes: () => agentesParaLigar({ data: {} }),
};

export const ServidorSaidaContexto = createContext<ServidorSaida>(SERVIDOR_SAIDA);

async function comoEstado(p: Promise<unknown>): Promise<ResultadoEstadoSaida> {
  try {
    const r = await p;
    if (r && typeof r === "object" && (r as Record<string, unknown>)["ok"] === true) {
      const estado = estadoPermissaoDe((r as Record<string, unknown>)["estado"]);
      return estado ? { ok: true, estado } : { ok: false, erro: "falha", mensagem: null };
    }
    return { ok: false, ...falhaDe(r) };
  } catch {
    return { ok: false, erro: "falha", mensagem: null };
  }
}

async function comoLigar(p: Promise<unknown>): Promise<ResultadoLigarSaida> {
  try {
    const r = await p;
    if (r && typeof r === "object" && (r as Record<string, unknown>)["ok"] === true)
      return { ok: true };
    return { ok: false, ...falhaDe(r) };
  } catch {
    return { ok: false, erro: "falha", mensagem: null };
  }
}

/** As ações do botão "Ligar". Nunca lançam: a recusada devolve o erro. */
export interface AcoesSaida {
  permissao(conversaId: string): Promise<ResultadoEstadoSaida>;
  pedir(conversaId: string, pedido?: PedidoPermissaoTela): Promise<ResultadoEstadoSaida>;
  ligar(conversaId: string, pedido?: PedidoLigarTela): Promise<ResultadoLigarSaida>;
}

function useAcoesBanco(): AcoesSaida {
  const servidor = useContext(ServidorSaidaContexto);
  return useMemo<AcoesSaida>(
    () => ({
      permissao: (id) => comoEstado(servidor.permissao(id)),
      pedir: (id, pedido) => comoEstado(servidor.pedir(id, pedido)),
      ligar: (id, pedido) => comoLigar(servidor.ligar(id, pedido)),
    }),
    [servidor],
  );
}

/** O estado da demo para uma conversa (fora do React: sobrevive a abrir e fechar o painel). */
const demo = new Map<string, EstadoPermissaoDeLigar>();

/**
 * O estado inicial da demo: sem permissão, dentro da janela, com o pedido liberado (a mensagem, com o
 * texto padrão do produto).
 */
export function estadoInicialExemplo(): EstadoPermissaoDeLigar {
  return {
    permissao: "nenhuma",
    expiraEm: null,
    podeLigar: false,
    podePedir: true,
    dentroDaJanela: true,
    motivo: "pedir",
    pedido: null,
    pedirDeNovoEm: null,
    pedidoPor: "mensagem",
    textoPedido: TEXTO_PEDIDO_PADRAO,
    modeloPedido: null,
  };
}

/** Limpa a demo (os testes). */
export function limparDemoSaida(): void {
  demo.clear();
}

const ACOES_EXEMPLO: AcoesSaida = {
  permissao: async (id) => {
    const atual = demo.get(id) ?? estadoInicialExemplo();
    // a demo responde ao pedido na leitura seguinte: o lead permitiu por 7 dias
    if (atual.motivo === "aguardando_lead" && atual.pedido) {
      const agora = new Date();
      const novo: EstadoPermissaoDeLigar = {
        ...atual,
        permissao: "temporaria",
        expiraEm: new Date(agora.getTime() + 7 * 86_400_000).toISOString(),
        podeLigar: true,
        podePedir: false,
        motivo: null,
        pedido: {
          ...atual.pedido,
          resposta: "aceitou",
          permanente: false,
          respondidoEm: agora.toISOString(),
        },
      };
      demo.set(id, novo);
      return { ok: true, estado: novo };
    }
    demo.set(id, atual);
    return { ok: true, estado: atual };
  },
  pedir: async (id, pedido) => {
    const atual = demo.get(id) ?? estadoInicialExemplo();
    // como o servidor: o texto do lead vazio ou grande demais é recusado (a janela não deixa chegar)
    const t = pedido?.texto?.trim();
    if (pedido?.texto !== undefined && (!t || t.length > MAX_TEXTO_PEDIDO)) {
      return {
        ok: false,
        erro: "texto_invalido",
        mensagem: `O texto do pedido pode ter até ${MAX_TEXTO_PEDIDO.toLocaleString("pt-BR")} caracteres.`,
      };
    }
    const novo: EstadoPermissaoDeLigar = {
      ...atual,
      podePedir: false,
      pedidoPor: null,
      textoPedido: null,
      motivo: "aguardando_lead",
      pedido: {
        pedidoEm: new Date().toISOString(),
        resposta: null,
        permanente: null,
        respondidoEm: null,
      },
    };
    demo.set(id, novo);
    return { ok: true, estado: novo };
  },
  // como o servidor: o objetivo acima do limite é recusado (a janela já não deixa chegar aqui)
  ligar: async (_id, pedido) =>
    (pedido?.objetivo?.trim().length ?? 0) > MAX_OBJETIVO_LIGACAO
      ? {
          ok: false,
          erro: "objetivo_invalido",
          mensagem: `O objetivo pode ter até ${MAX_OBJETIVO_LIGACAO} caracteres.`,
        }
      : { ok: true },
};

export function useAcoesSaida(): AcoesSaida {
  const modo = useModoDados();
  const banco = useAcoesBanco();
  return modo === "banco" ? banco : ACOES_EXEMPLO;
}

/** De quanto em quanto tempo o painel relê a permissão enquanto o pedido espera o lead. */
export const RELER_AGUARDANDO_MS = 10_000;

/**
 * O `erro` que o `ligar` devolve quando a resposta era de antes de uma troca de conversa ou de
 * telefone (mesmo que o telefone tenha voltado ao de antes). Não vai para a tela: a janela não fecha,
 * não avisa e não relê os agentes.
 */
export const RESPOSTA_DE_OUTRO_NUMERO = "telefone_mudou";

/**
 * O `erro` que o `ligar` devolve, sem ir ao servidor, enquanto o estado está desatualizado (uma ação
 * falhou e a releitura ainda não voltou certa). Não vai para a tela: a janela nem oferece a ação.
 */
export const ESTADO_DESATUALIZADO = "estado_desatualizado";

export interface ControleSaida {
  /** O último estado lido. Com `desatualizado`, é de antes da ação que falhou. */
  estado: EstadoPermissaoDeLigar | null;
  /** Lendo, pedindo ou ligando. */
  agindo: "lendo" | "pedindo" | "ligando" | null;
  falha: FalhaSaida | null;
  /**
   * O pedido ou a ligação falhou, e o servidor pode ter mudado mesmo assim (a ligação pode ter saído,
   * o pedido pode ter chegado à Meta): o `estado` não vale até uma leitura certa. Enquanto isso, a
   * janela não oferece ação, e `pedir` e `ligar` não saem. Com `agindo` "lendo", a releitura está em
   * voo; sem ela, a releitura falhou, e a janela oferece consultar de novo (`ler`).
   */
  desatualizado: boolean;
  /** Relê a permissão. Com o estado desatualizado, a leitura não apaga nem troca o alerta da ação. */
  ler(): void;
  /** Pede a permissão, com a via que a janela mostrou e o texto ajustado (na mensagem). */
  pedir(pedido?: PedidoPermissaoTela): void;
  /** Liga com o agente e o objetivo; o resultado diz se saiu (a falha também fica em `falha`). */
  ligar(pedido?: PedidoLigarTela): Promise<ResultadoLigarSaida>;
  /** Tira a falha da tela (ex.: outro agente foi escolhido depois de uma recusa). */
  limparFalha(): void;
}

/**
 * O estado do botão "Ligar" de uma conversa. Só lê com `aberto` (o painel aberto): ao abrir, e a
 * cada 10 s enquanto o pedido espera o lead. Trocar de conversa zera tudo. A permissão é do número
 * do lead: trocar o `telefone` (o contato perdeu ou mudou o número) também zera, e o painel aberto
 * relê; até a releitura não há estado, e a janela não oferece ação nenhuma (revisão do Sol, PR #30).
 * Cada resposta (da leitura, do pedido e da ligação) fica presa à geração de quando a ação saiu: a
 * geração sobe a cada troca de conversa ou de telefone, e a resposta de outra geração é descartada e
 * não mexe na tela. Comparar o telefone não bastava: no A → B → A, a resposta que saiu no primeiro A
 * voltava a valer e sobrescrevia a releitura (3ª revisão do Sol, PR #30). A do pedido e a da ligação,
 * descartadas, fazem a janela aberta reler: a ação foi para o número de antes, e a leitura de agora
 * pode ter saído antes de ela mudar o servidor (2ª revisão do Sol).
 * O pedido e a ligação da geração de agora, ao voltar, também invalidam as leituras em voo: uma
 * leitura que saiu antes de a ação mudar o servidor (a releitura de um descarte, por exemplo) traria
 * o estado de antes e reabriria o "Pedir permissão" (4ª revisão do Sol, PR #30). E a resposta que
 * volta depois de o botão sair da tela é descartada como a de outra geração: o componente antigo
 * não avisa "está ligando" em cima de outra conversa.
 * A ação que falha deixa o estado desatualizado (`desatualizado`), e a janela aberta relê na hora,
 * sempre. A releitura certa aplica o estado e mantém o alerta da ação; a que falha também o mantém
 * (não o troca pelo erro da leitura), e o estado segue desatualizado. Enquanto isso, a janela não
 * oferece ação. Antes, a janela só relia se houvesse leitura em voo (um contador que também contava
 * as já invalidadas), e a releitura que falhava apagava o alerta e liberava o "Ligar agora" depois
 * de um `tempo_esgotado` (revisão do Sol no 71244e3, PR #30). Abrir a janela começa do zero: a
 * leitura da abertura, certa, apaga o alerta de antes.
 */
export function useLigarSaida(
  conversaId: string,
  aberto: boolean,
  telefone: string | null = null,
): ControleSaida {
  const acoes = useAcoesSaida();
  const [estado, setEstado] = useState<EstadoPermissaoDeLigar | null>(null);
  const [agindo, setAgindo] = useState<ControleSaida["agindo"]>(null);
  const [falha, setFalha] = useState<FalhaSaida | null>(null);
  const [desatualizado, setDesatualizado] = useState(false);
  // o mesmo valor, para as ações e as leituras lerem na hora (sem esperar o render)
  const desatualizadoAtual = useRef(false);
  const marcarDesatualizado = useCallback((v: boolean) => {
    desatualizadoAtual.current = v;
    setDesatualizado(v);
  }, []);
  const vivo = useRef(true);
  const seq = useRef(0);
  // A geração: sobe a cada troca da conversa ou do telefone, também quando ele volta ao de antes. Sobe
  // no render, antes de qualquer efeito: a resposta que chega entre o render com o telefone novo e o
  // efeito que zera o estado também é descartada.
  const numero = `${conversaId}\n${telefone ?? ""}`;
  const ultimoNumero = useRef(numero);
  const geracao = useRef(0);
  if (ultimoNumero.current !== numero) {
    ultimoNumero.current = numero;
    geracao.current += 1;
  }
  const abertoAtual = useRef(aberto);
  abertoAtual.current = aberto;
  const lerAtual = useRef<() => void>(() => {});

  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  useEffect(() => {
    seq.current += 1;
    setEstado(null);
    setFalha(null);
    setAgindo(null);
    marcarDesatualizado(false);
  }, [conversaId, telefone, marcarDesatualizado]);

  /**
   * Lê a permissão. A leitura certa aplica o estado e tira o `desatualizado`. Os modos:
   * - `normal`: a certa apaga o alerta; a que falha mostra o erro da leitura.
   * - `recuperacao` (o estado estava desatualizado quando ela saiu): a certa não apaga o alerta da
   *   ação, e a que falha não o troca pelo erro da leitura; o estado segue desatualizado.
   * - `abertura` (ao abrir e a cada troca de número): a janela começa do zero, e a certa apaga o
   *   alerta de antes. A que falha não mexe no alerta e deixa o estado desatualizado: o estado e o
   *   alerta de uma abertura anterior (o `tempo_esgotado` de uma ligação que pode ter saído) não
   *   liberam ação nenhuma até uma leitura certa (conferência final do Sol, PR #30).
   */
  const lerCom = useCallback(
    (modo: "normal" | "recuperacao" | "abertura") => {
      seq.current += 1;
      const minha = seq.current;
      const daGeracao = geracao.current;
      setAgindo((a) => a ?? "lendo");
      void acoes.permissao(conversaId).then((r) => {
        if (!vivo.current || minha !== seq.current || daGeracao !== geracao.current) return;
        setAgindo((a) => (a === "lendo" ? null : a));
        if (r.ok) {
          setEstado(r.estado);
          marcarDesatualizado(false);
          if (modo !== "recuperacao") setFalha(null);
        } else if (modo === "normal") setFalha({ erro: r.erro, mensagem: r.mensagem });
      });
    },
    [acoes, conversaId, marcarDesatualizado],
  );
  // a releitura (a de 10 s, a do descarte, a da falha, o "Consultar de novo" e o "Tentar de novo")
  const ler = useCallback(
    () => lerCom(desatualizadoAtual.current ? "recuperacao" : "normal"),
    [lerCom],
  );
  lerAtual.current = ler;
  // ao abrir e a cada troca de número: nada do que estava na tela vale até a leitura certa
  const lerDoZero = useCallback(() => {
    marcarDesatualizado(true);
    lerCom("abertura");
  }, [lerCom, marcarDesatualizado]);

  /**
   * A ação da geração de agora voltou: as leituras em voo saíram antes de ela mudar o servidor e
   * deixam de valer (4ª revisão do Sol, PR #30). Na falha, o estado fica desatualizado, e a janela
   * aberta relê na hora, sem apagar o alerta (revisão do Sol no 71244e3).
   */
  const encerrarAcao = useCallback(
    (falhou: boolean) => {
      seq.current += 1;
      if (!falhou) return;
      marcarDesatualizado(true);
      if (abertoAtual.current) lerAtual.current();
    },
    [marcarDesatualizado],
  );

  /** A resposta do pedido ou da ligação de outra geração: a janela aberta relê a permissão de agora. */
  const descartar = useCallback(() => {
    if (abertoAtual.current) lerAtual.current();
  }, []);

  // o telefone não vai no pedido (o servidor lê o do contato), mas a permissão é dele: trocar relê
  useEffect(() => {
    if (aberto) lerDoZero();
  }, [aberto, lerDoZero, telefone]);

  const aguardando = estado?.motivo === "aguardando_lead";
  useEffect(() => {
    if (!aberto || !aguardando) return;
    const t = setInterval(ler, RELER_AGUARDANDO_MS);
    return () => clearInterval(t);
  }, [aberto, aguardando, ler]);

  const pedir = useCallback(
    (pedido?: PedidoPermissaoTela) => {
      // o estado é de antes de uma ação que falhou: nada sai até a releitura certa
      if (desatualizadoAtual.current) return;
      seq.current += 1;
      const daGeracao = geracao.current;
      setAgindo("pedindo");
      setFalha(null);
      void acoes.pedir(conversaId, pedido).then((r) => {
        if (!vivo.current) return;
        // o pedido saiu antes de uma troca: o estado que ele traz não vale para a janela de agora
        if (daGeracao !== geracao.current) return descartar();
        setAgindo(null);
        if (r.ok) setEstado(r.estado);
        else setFalha({ erro: r.erro, mensagem: r.mensagem });
        // a leitura que saiu antes de o pedido mudar o servidor não sobrescreve o que ele trouxe
        encerrarAcao(!r.ok);
      });
    },
    [acoes, conversaId, descartar, encerrarAcao],
  );

  const ligar = useCallback(
    async (pedido?: PedidoLigarTela): Promise<ResultadoLigarSaida> => {
      // a ligação de antes pode ter saído: nada sai até a releitura certa
      if (desatualizadoAtual.current)
        return { ok: false, erro: ESTADO_DESATUALIZADO, mensagem: null };
      seq.current += 1;
      const daGeracao = geracao.current;
      setAgindo("ligando");
      setFalha(null);
      const r = await acoes.ligar(conversaId, pedido);
      // o botão saiu da tela (outra conversa no celular): o componente antigo não avisa nada
      if (!vivo.current) return { ok: false, erro: RESPOSTA_DE_OUTRO_NUMERO, mensagem: null };
      if (daGeracao !== geracao.current) {
        descartar();
        return { ok: false, erro: RESPOSTA_DE_OUTRO_NUMERO, mensagem: null };
      }
      setAgindo(null);
      if (!r.ok) setFalha({ erro: r.erro, mensagem: r.mensagem });
      // a leitura que saiu antes de a ligação mudar o servidor não sobrescreve o que vem depois dela
      encerrarAcao(!r.ok);
      return r;
    },
    [acoes, conversaId, descartar, encerrarAcao],
  );

  const limparFalha = useCallback(() => setFalha(null), []);

  return { estado, agindo, falha, desatualizado, ler, pedir, ligar, limparFalha };
}

// ---------------------------------------------------------------------------
// Os agentes da janela (spec, A2)
// ---------------------------------------------------------------------------

export interface LeituraAgentesSaida {
  /** Os agentes, os Ativos primeiro; null enquanto lê (ou depois de uma falha). */
  agentes: AgenteParaLigar[] | null;
  lendo: boolean;
  falha: FalhaSaida | null;
  ler(): void;
}

/** No banco: `agentesParaLigar`, a cada vez que a janela abre (a sincronia pode ter mudado). */
function useAgentesBanco(aberto: boolean): LeituraAgentesSaida {
  const servidor = useContext(ServidorSaidaContexto);
  const [agentes, setAgentes] = useState<AgenteParaLigar[] | null>(null);
  const [lendo, setLendo] = useState(false);
  const [falha, setFalha] = useState<FalhaSaida | null>(null);
  const seq = useRef(0);
  const vivo = useRef(true);

  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  const ler = useCallback(() => {
    seq.current += 1;
    const minha = seq.current;
    setLendo(true);
    setFalha(null);
    void comoAgentes(servidor.agentes()).then((r) => {
      if (!vivo.current || minha !== seq.current) return;
      setLendo(false);
      if (r.ok) setAgentes(r.agentes);
      else setFalha({ erro: r.erro, mensagem: r.mensagem });
    });
  }, [servidor]);

  // a cada abertura, a lista começa do zero (a janela só marca o padrão na lista lida agora); o
  // "Tentar de novo" e a releitura depois de uma recusa mantêm a lista na tela enquanto leem
  useEffect(() => {
    if (aberto) ler();
    else {
      seq.current += 1;
      setAgentes(null);
      setFalha(null);
      setLendo(false);
    }
  }, [aberto, ler]);

  return { agentes: falha ? null : agentes, lendo, falha, ler };
}

/**
 * No exemplo: os agentes do estado, sem rede. Sem o agente na ElevenLabs, indisponível; com o erro
 * da última atualização, desatualizado (liga com a configuração anterior).
 */
function useAgentesExemplo(): LeituraAgentesSaida {
  const { estado } = useExemplo();
  const lista = estado.ligacaoAgentes;
  const agentes = useMemo(
    () =>
      ordenarAgentesParaLigar(
        (lista ?? []).map((a) => ({
          id: a.id,
          nome: a.nome,
          uso: a.uso,
          objetivo: a.objetivo,
          atende: a.atende,
          indisponivel: a.semAgenteLa ? ("nao_sincronizado" as const) : null,
          desatualizado: !a.semAgenteLa && !!a.erroSincronia,
        })),
      ),
    [lista],
  );
  return useMemo(() => ({ agentes, lendo: false, falha: null, ler: () => {} }), [agentes]);
}

const AGENTES_SAIDA = { banco: useAgentesBanco, exemplo: useAgentesExemplo } as const;

/** Os agentes que a janela do "Ligar" oferece. Só lê com a janela aberta. */
export function useAgentesParaLigar(aberto: boolean): LeituraAgentesSaida {
  return AGENTES_SAIDA[useModoDados()](aberto);
}
