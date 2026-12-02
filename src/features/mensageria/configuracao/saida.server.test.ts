import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Fetch } from "@/features/servidor/http";
import type { PermissaoMeta } from "@/features/servidor/ligacoes-meta";

import type { ClienteUsuario, ContextoUsuario } from "../configuracao.server";
import type { LigacoesGravadas } from "../ligacoes/tipos";

// Banco e rede falsos (spec, seções 3 e 4).
const falso = vi.hoisted(() => ({
  /** O erro que o rpc falso devolve (null = devolve o falso.iniciar). */
  rpcErro: null as null | { code: string; message: string },
  /** O erro de uma função só (vale antes do rpcErro; null ou ausente = o rpcErro). */
  rpcErroDe: {} as Record<string, null | { code: string; message: string }>,
  /**
   * O que a ligacao_permissao_confirmar devolve, a partir do id da reserva (o uuid do
   * "reserva:<uuid>"). null = o banco certo: o id da própria reserva (v9).
   */
  confirmacao: null as null | ((idDaReserva: string) => unknown),
  membro: "m-1" as string | null,
  conversa: null as null | { id: string; contato_id: string; ultima_do_lead_em: string | null },
  telefone: "5511988887777" as string | null,
  /** O status da mensagem do último pedido (a tabela mensagens, lida pelo mensagem_id). */
  statusPedido: "enviada" as string,
  emAndamento: [] as { status: string; iniciada_em: string; agente_id: string | null }[],
  /**
   * Os pedidos de ligacao_permissoes da conversa. A leitura filtra pela conexão e pelo telefone
   * (eq e filter), como o banco, e devolve do mais novo para o mais velho.
   */
  pedidos: [] as Record<string, unknown>[],
  inseridos: [] as Record<string, unknown>[],
  rpcs: [] as { nome: string; args: unknown }[],
  iniciar: {
    ligacao_id: "lig-1",
    id_externo: "saida-lig-1",
    permitida: true,
    motivo: null,
  } as Record<string, unknown>,
  ligacoes: null as LigacoesGravadas | null,
  segredos: {} as Record<string, string>,
  encerradas: [] as { id: string; status: string }[],
  confirmadas: [] as [string, string][],
  gravadas: [] as LigacoesGravadas[],
  gravarVale: true,
  depoisDeGravar: null as null | (() => void),
  semAgente: false,
  agentes: [] as { id: string; duracao_max_s: number }[],
  modo: "nina" as string,
  /** As linhas de ligacao_agentes do agentes-banco falso (spec). */
  linhasAgente: [] as Record<string, unknown>[],
  /** As leituras seguintes do agente escolhido (vazia = a lista linhasAgente). */
  filaAgente: [] as (Record<string, unknown> | null)[],
  /** Os updates no supabaseAdmin: [tabela, campos]. */
  updates: [] as [string, Record<string, unknown>][],
  /**
   * O que mais vai em conexoes.parametros (o wabaId e o ligacoesPermissao do pedido por modelo:
   * spec, seção 3, decisão de 24/11/2026).
   */
  parametrosExtra: {} as Record<string, unknown>,
  /** Roda quando a reserva do pedido é gravada (o que outra instância faz no meio). */
  aoReservar: null as null | (() => void),
  /** Roda depois de cada gravação em parametros.ligacoesPermissao (a resposta que demora). */
  depoisDeGravarPedido: null as null | (() => void),
  /** Roda a cada leitura da conversa pela RLS (o número da leitura: 1 é a do lerBase). */
  aoLerConversa: null as null | ((n: number) => void),
  leiturasDaConversa: 0,
  /**
   * A linha de conexoes que a gravação real do pedido (permissao-banco.server) lê e grava: o ativa e
   * a versão (o atualizado_em). Os parametros são os do conexaoAtiva (o phoneId, as ligações e o
   * parametrosExtra).
   */
  conexaoAtivaNoBanco: true,
  versaoConexao: 0,
  /** O status gravado na linha (um diagnóstico antigo pode deixar "erro" com a Meta funcionando). */
  statusNoBanco: "conectada",
  /**
   * O que acontece enquanto a leitura final (a conversa e a conexão, logo antes do POST) está a
   * caminho, antes do retrato do banco: `conversa` e `conexao`, nessa ordem.
   */
  leituraFinal: {} as {
    conversa?: () => Promise<void> | void;
    conexao?: () => Promise<void> | void;
  },
  /** A leitura final falha: o erro do banco, o dado ausente ou a exceção (a rede). */
  leituraFinalFalha: false as false | "erro" | "vazia" | "excecao",
  /** O número da leitura da conversa (1 é a do lerBase) que volta com erro do banco. */
  falhaNaLeituraDaConversa: null as null | number,
  /**
   * O número da leitura da conversa (1 é a do lerBase; a final, pela reserva, também conta) que não
   * responde: o Supabase que espera (um 503 com Retry-After). Ela só volta quando é abortada, com o
   * erro que o supabase-js devolve.
   */
  leituraSemResposta: null as null | number,
  /** As leituras abortadas (o abortSignal disparado). */
  abortadas: 0,
  /**
   * O que a nina_atende devolve (o modo teste, spec, seção 6): true, false ou
   * "erro" (a leitura falha). Fica fora do `rpcs`, que guarda a ordem das gravações.
   */
  atende: true as boolean | "erro",
  /** Quantas vezes a nina_atende foi lida, e o que havia sido chamado antes de cada leitura. */
  atendeLidas: [] as string[][],
}));

/** A linha de conexoes como o banco a devolve (a mesma conexão do conexaoAtiva). */
function linhaConexao() {
  return structuredClone({
    parametros: {
      phoneId: "106540352242922",
      ...(falso.ligacoes ? { ligacoes: falso.ligacoes } : {}),
      ...falso.parametrosExtra,
    },
    atualizado_em: `v${falso.versaoConexao}`,
    status: falso.statusNoBanco,
    ativa: falso.conexaoAtivaNoBanco,
    id_externo: "106540352242922",
  });
}

vi.mock("@/integrations/supabase/client.server", () => {
  const cadeia = (tabela: string) => {
    const c: Record<string, unknown> = {};
    /** Os filtros de igualdade (eq e filter com "eq"), só para a leitura dos pedidos. */
    const iguais: [string, unknown][] = [];
    for (const n of ["select", "order", "limit", "in"]) c[n] = () => c;
    c["eq"] = (col: string, v: unknown) => (iguais.push([col, v]), c);
    c["filter"] = (col: string, op: string, v: unknown) => {
      if (op !== "eq") throw new Error(`filter não suportado: ${op}`);
      iguais.push([col, v]);
      return c;
    };
    // a leitura da linha de conexoes (a gravação real do pedido e a conferência antes do POST)
    c["maybeSingle"] = async () =>
      tabela === "conexoes"
        ? { data: linhaConexao(), error: null }
        : { data: null, error: { message: `maybeSingle não suportado: ${tabela}` } };
    /** O update em conexoes (a gravação real do pedido), aplicado no then. */
    let naConexao: Record<string, unknown> | null = null;
    c["update"] = (campos: Record<string, unknown>) => {
      if (tabela === "conexoes") naConexao = campos;
      else falso.updates.push([tabela, campos]);
      return c;
    };
    c["insert"] = async (linha: Record<string, unknown>) => {
      falso.inseridos.push({ tabela, ...linha });
      return { error: null };
    };
    c["then"] = (ok: (v: unknown) => unknown) => {
      if (tabela === "conexoes" && naConexao) {
        // como o banco: só vale com os filtros batendo com a linha (status, ativa e a versão)
        const linha = linhaConexao() as unknown as Record<string, unknown>;
        const vale = iguais.every(([col, v]) => col === "id" || linha[col] === v);
        if (vale) {
          const {
            phoneId: _p,
            ligacoes: _l,
            ...resto
          } = naConexao["parametros"] as Record<string, unknown>;
          falso.parametrosExtra = structuredClone(resto);
          falso.versaoConexao += 1;
          // a resposta do banco que chega depois (o relógio do teste anda aqui)
          falso.depoisDeGravarPedido?.();
        }
        return Promise.resolve({ data: vale ? [{ id: "cx-1" }] : [], error: null }).then(ok);
      }
      const data =
        tabela === "contato_identificadores"
          ? falso.telefone
            ? [{ valor: falso.telefone, criado_em: "2026-11-01T00:00:00.000Z" }]
            : []
          : tabela === "mensagens"
            ? [{ status: falso.statusPedido }]
            : tabela === "ligacoes"
              ? falso.emAndamento
              : tabela === "ligacao_permissoes"
                ? falso.pedidos
                    .filter((p) =>
                      iguais.every(
                        ([col, v]) =>
                          !["conexao_id", "telefone"].includes(col) || (p[col] ?? null) === v,
                      ),
                    )
                    .sort((a, b) => String(b["pedido_em"]).localeCompare(String(a["pedido_em"])))
                : tabela === "ligacao_agentes"
                  ? falso.agentes
                  : [];
      return Promise.resolve({ data, error: null }).then(ok);
    };
    return c;
  };
  return {
    supabaseAdmin: {
      from: cadeia,
      rpc: async (nome: string, args: unknown) => {
        if (nome === "nina_atende") {
          falso.atendeLidas.push(falso.rpcs.map((x) => x.nome));
          return falso.atende === "erro"
            ? { data: null, error: { code: "57014", message: "canceling statement" } }
            : { data: falso.atende, error: null };
        }
        falso.rpcs.push({ nome, args });
        if (nome === "ligacao_permissao_registrar_destino") falso.aoReservar?.();
        const erro = falso.rpcErroDe[nome] ?? falso.rpcErro;
        if (erro) return { data: null, error: erro };
        if (nome === "ligacao_permissao_confirmar") {
          const id = String((args as { p_reserva: string }).p_reserva).slice("reserva:".length);
          return { data: falso.confirmacao ? falso.confirmacao(id) : id, error: null };
        }
        return { data: [falso.iniciar], error: null };
      },
    },
  };
});
vi.mock("../nucleo/conexoes.server", () => ({
  conexaoAtiva: async () =>
    falso.ligacoes === undefined
      ? null
      : {
          id: "cx-1",
          gateway: "meta",
          id_externo: "106540352242922",
          parametros: {
            phoneId: "106540352242922",
            ...(falso.ligacoes ? { ligacoes: falso.ligacoes } : {}),
            ...falso.parametrosExtra,
          },
          segredos: {
            token: TOKEN_META,
            ligacaoToken: "token-da-ligacao-LIGTOKEN",
            ...falso.segredos,
          },
          oficial: true,
        },
  lerChaveIA: async () => ({ provedor: "elevenlabs", chave: CHAVE }),
}));
vi.mock("../ligacoes/banco.server", () => ({
  LEAD_COM_EQUIPE: "COM A EQUIPE",
  confirmarLigacaoDeSaida: async (id: string, conv: string) => {
    falso.confirmadas.push([id, conv]);
    return true;
  },
  encerrarLigacao: async (id: string, fim: { status: string }) => {
    falso.encerradas.push({ id, status: fim.status });
    return { ligacaoId: "lig-1", conversaId: "conv-1" };
  },
  lerAgenteDaLigacao: async () =>
    falso.semAgente
      ? null
      : {
          id: "ag-1",
          saudacao: "Oi, {nome}!",
          sincronizadoEm: "2026-11-17T00:00:00.000Z",
          duracaoMaxS: 600,
          uso: "receber",
        },
  lerContextoAtual: async () => ({ texto: "Contexto", criadoEm: "2026-11-16T00:00:00.000Z" }),
  lerLeadDaLigacao: async () => ({ nome: "Ana Lima", texto: "Nome: Ana Lima" }),
  modoDaConversa: async () => falso.modo,
}));
vi.mock("./ligacoes-banco.server", () => ({
  gravarLigacoes: async (_id: string, e: LigacoesGravadas) => {
    if (!falso.gravarVale) {
      falso.depoisDeGravar?.();
      return false;
    }
    falso.gravadas.push(e);
    return true;
  },
}));
vi.mock("../ligacoes/agentes-banco.server", () => ({
  lerAgente: async (id: string) =>
    falso.filaAgente.length > 0
      ? falso.filaAgente.shift()!
      : (falso.linhasAgente.find((a) => a["id"] === id) ?? null),
  listarAgentes: async () => falso.linhasAgente,
}));
vi.mock("@/lib/segundo-plano", () => ({ emSegundoPlano: () => undefined }));
// o texto padrão, o modelo e as travas em parametros.ligacoesPermissao: a gravação real
// (permissao-banco.server), sobre a linha de conexoes em memória (linhaConexao)
// o toque do site: pela edge desta cópia, sem a origem do pedido (spec, §3)
const toque = vi.hoisted(() => ({ tocarMotorDoSite: vi.fn(async () => "tocado") }));
vi.mock("../motor-site.server", () => toque);

import {
  agentesParaLigarLogica,
  estadoDaPermissao,
  LEAD_SAIDA,
  linhaDoObjetivo,
  ligarParaLeadLogica,
  ESPERAS_GRAVAR_PEDIDO_FUNDO_MS,
  ESPERAS_GRAVAR_PEDIDO_MS,
  PRAZO_RELEITURA_MS,
  pedirPermissaoDeLigarLogica,
  permissaoDeLigarLogica,
  TEXTO_PEDIDO_PERMISSAO,
} from "./saida.server";
import { pegarTrava } from "./permissao-modelo.server";

const CHAVE = "sk_eleven_CHAVE_SAIDA_123456";
const TOKEN_META = "EAAG-token-TOKEN_META_SAIDA_998";
const SENHA = "senha-sip-SENHA_SAIDA_777";
const CONVERSA = "c0ffee00-0000-4000-8000-0000000000c1";
const AGORA = Date.parse("2026-11-17T15:00:00.000Z");
const META = "https://graph.facebook.com/v26.0/106540352242922";
const EL = "https://api.elevenlabs.io";

function ligacoesAtivas(o: Partial<LigacoesGravadas> = {}): LigacoesGravadas {
  return {
    versao: 1,
    situacao: "ativa",
    origem: "https://nina.exemplo.com",
    numero: "5511999990000",
    limiteMeta: "TIER_2K",
    ativadaEm: "2026-11-17T10:00:00.000Z",
    eleven: {
      segredoId: "s",
      webhookId: "w",
      ferramentaId: "f",
      agenteId: "agent_1",
      troncoId: "phnum_1",
    },
    metaSip: true,
    saida: true,
    pendencias: [],
    atualizadaEm: "2026-11-17T10:00:00.000Z",
    ...o,
  };
}

function contexto(): ContextoUsuario {
  const consulta = (tabela: string) => {
    const c: Record<string, unknown> = {};
    for (const n of ["select", "eq"]) c[n] = () => c;
    let sinal: AbortSignal | null = null;
    c["abortSignal"] = (s: AbortSignal) => ((sinal = s), c);
    c["maybeSingle"] = async () => {
      if (tabela === "membros")
        return { data: falso.membro ? { id: falso.membro } : null, error: null };
      falso.leiturasDaConversa += 1;
      falso.aoLerConversa?.(falso.leiturasDaConversa);
      if (falso.leiturasDaConversa === falso.leituraSemResposta) {
        // sem o abortSignal, nunca volta
        return new Promise((ok) => {
          sinal?.addEventListener("abort", () => {
            falso.abortadas += 1;
            ok({
              data: null,
              error: { message: "AbortError: This operation was aborted", code: "" },
            });
          });
        });
      }
      if (tabela === "ligacao_permissoes") {
        // a leitura final: a conversa e a conexão do pedido (pela reserva), num retrato só, tirado
        // depois do que acontece enquanto ela está a caminho
        await falso.leituraFinal.conversa?.();
        await falso.leituraFinal.conexao?.();
        if (falso.leituraFinalFalha === "excecao") throw new Error("rede");
        if (falso.leituraFinalFalha === "erro") return { data: null, error: { message: "fora" } };
        if (falso.leituraFinalFalha === "vazia") return { data: null, error: null };
        const l = linhaConexao();
        return {
          data: falso.conversa
            ? {
                conversa: { ultima_do_lead_em: falso.conversa.ultima_do_lead_em },
                conexao: { ativa: l.ativa, parametros: l.parametros, id_externo: l.id_externo },
              }
            : null,
          error: null,
        };
      }
      if (falso.leiturasDaConversa === falso.falhaNaLeituraDaConversa) {
        return { data: null, error: { message: "fora" } };
      }
      return { data: falso.conversa ? { ...falso.conversa } : null, error: null };
    };
    return c;
  };
  return { supabase: { from: consulta } as unknown as ClienteUsuario, userId: "u-1" };
}

type Resposta = { status: number; corpo?: unknown };
function rede(respostas: Record<string, Resposta | Resposta[]>) {
  const chamadas: { chave: string; corpo: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    const chave = `${init?.method ?? "GET"} ${url}`;
    chamadas.push({ chave, corpo: init?.body ? JSON.parse(String(init.body)) : undefined });
    const r0 = respostas[chave];
    const r = Array.isArray(r0) ? r0.shift() : r0;
    if (!r) throw new Error(`pedido não esperado: ${chave}`);
    const texto = r.corpo === undefined ? "" : JSON.stringify(r.corpo);
    return { status: r.status, text: async () => texto } as unknown as Response;
  };
  return { fetch, chamadas };
}

const PERMISSAO = `GET ${META}/call_permissions?user_wa_id=5511988887777`;
function permissao(status: string, ligar: boolean, pedir: boolean): Resposta {
  return {
    status: 200,
    corpo: {
      permission: { status },
      actions: [
        { action_name: "start_call", can_perform_action: ligar },
        { action_name: "send_call_permission_request", can_perform_action: pedir },
      ],
    },
  };
}

beforeEach(() => {
  toque.tocarMotorDoSite.mockClear();
  falso.membro = "m-1";
  falso.conversa = {
    id: CONVERSA,
    contato_id: "k-1",
    ultima_do_lead_em: new Date(AGORA - 3_600_000).toISOString(),
  };
  falso.telefone = "5511988887777";
  falso.statusPedido = "enviada";
  falso.emAndamento = [];
  falso.pedidos = [];
  falso.inseridos = [];
  falso.rpcs = [];
  falso.iniciar = { ligacao_id: "lig-1", id_externo: "saida-lig-1", permitida: true, motivo: null };
  falso.ligacoes = ligacoesAtivas();
  falso.segredos = {};
  falso.encerradas = [];
  falso.confirmadas = [];
  falso.gravadas = [];
  falso.gravarVale = true;
  falso.depoisDeGravar = null;
  falso.semAgente = false;
  falso.agentes = [];
  falso.modo = "nina";
  falso.linhasAgente = [];
  falso.filaAgente = [];
  falso.rpcErro = null;
  falso.rpcErroDe = {};
  falso.confirmacao = null;
  falso.updates = [];
  falso.parametrosExtra = {};
  falso.aoReservar = null;
  falso.depoisDeGravarPedido = null;
  falso.aoLerConversa = null;
  falso.leiturasDaConversa = 0;
  falso.conexaoAtivaNoBanco = true;
  falso.versaoConexao = 0;
  falso.statusNoBanco = "conectada";
  falso.leituraFinal = {};
  falso.leituraFinalFalha = false;
  falso.falhaNaLeituraDaConversa = null;
  falso.leituraSemResposta = null;
  falso.abortadas = 0;
  falso.atende = true;
  falso.atendeLidas = [];
});

/** Uma linha de ligacao_agentes pronta (com o agente na ElevenLabs e sem erro). */
function linhaAgente(o: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "ag-vendas",
    nome: "Vendas – retorno",
    uso: "ligar",
    objetivo: "vendas",
    atende: false,
    saudacao: "Oi, {nome}! Aqui é a Ciranda, da Ótica Sol, sobre o seu orçamento.",
    idExterno: "agent_vendas",
    erroSincronia: null,
    sincronizadoEm: "2026-11-17T00:00:00.000Z",
    duracaoMaxS: 300,
    ...o,
  };
}

const pedido = { conversaId: CONVERSA };

/**
 * Um pedido de permissão gravado em ligacao_permissoes: por padrão, sem resposta, há 1 min, para o
 * número atual do contato e pela conexão ativa (o vínculo da v4 do 3º envio).
 */
function pedidoGravado(o: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "p-1",
    pedido_em: new Date(AGORA - 60_000).toISOString(),
    resposta: null,
    permanente: null,
    respondido_em: null,
    conexao_id: "cx-1",
    telefone: "5511988887777",
    ...o,
  };
}

// ---------- o estado do botão (pura) ----------

describe("estadoDaPermissao", () => {
  const base = (horas = 1, resposta: string | null = null) => ({
    conversa: {
      id: CONVERSA,
      contatoId: "k",
      ultimaDoLeadEm: new Date(AGORA - horas * 3_600_000).toISOString(),
    },
    pedido:
      resposta === undefined
        ? null
        : resposta === null
          ? null
          : {
              id: "p",
              pedidoEm: new Date(AGORA - 2 * 3_600_000).toISOString(),
              resposta: resposta as "aceitou" | "recusou",
              permanente: null,
              respondidoEm: new Date(AGORA - 3_600_000).toISOString(),
            },
  });
  const m = (o: Partial<PermissaoMeta>): PermissaoMeta => ({
    status: "no_permission",
    expiraEm: null,
    ligar: { pode: false, liberaEm: null },
    pedir: { pode: true, liberaEm: null },
    ...o,
  });

  it("permanente e a Meta deixa ligar: liga", () => {
    const e = estadoDaPermissao(
      base(),
      m({ status: "permanent", ligar: { pode: true, liberaEm: null } }),
      AGORA,
    );
    expect(e).toMatchObject({
      permissao: "permanente",
      podeLigar: true,
      motivo: null,
      expiraEm: null,
    });
  });

  it("temporária: liga, com a validade", () => {
    const e = estadoDaPermissao(
      base(),
      m({
        status: "temporary",
        expiraEm: "2026-11-20T00:00:00.000Z",
        ligar: { pode: true, liberaEm: null },
      }),
      AGORA,
    );
    expect(e).toMatchObject({
      permissao: "temporaria",
      podeLigar: true,
      expiraEm: "2026-11-20T00:00:00.000Z",
    });
  });

  it("sem permissão, na janela e com o pedido liberado: pedir", () => {
    expect(estadoDaPermissao(base(), m({}), AGORA)).toMatchObject({
      podeLigar: false,
      podePedir: true,
      motivo: "pedir",
      dentroDaJanela: true,
    });
  });

  it("sem permissão e fora da janela: fora_da_janela, sem pedir", () => {
    expect(estadoDaPermissao(base(30), m({}), AGORA)).toMatchObject({
      podePedir: false,
      motivo: "fora_da_janela",
      dentroDaJanela: false,
    });
  });

  it("o pedido travado pela Meta: limite_de_pedidos, com quando dá de novo (da Meta)", () => {
    const e = estadoDaPermissao(
      base(),
      m({ pedir: { pode: false, liberaEm: "2026-11-18T14:00:00.000Z" } }),
      AGORA,
    );
    expect(e).toMatchObject({
      motivo: "limite_de_pedidos",
      pedirDeNovoEm: "2026-11-18T14:00:00.000Z",
    });
  });

  it("o lead recusou e a Meta ainda não deixa pedir: recusou, com quando dá pela regra se a Meta não disser", () => {
    const e = estadoDaPermissao(
      base(1, "recusou"),
      m({ pedir: { pode: false, liberaEm: null } }),
      AGORA,
    );
    expect(e.motivo).toBe("recusou");
    expect(e.pedirDeNovoEm).toBe(new Date(AGORA - 2 * 3_600_000 + 24 * 3_600_000).toISOString());
  });

  it("com permissão, mas a Meta não deixa ligar agora: meta_nao_deixa", () => {
    expect(estadoDaPermissao(base(), m({ status: "temporary" }), AGORA)).toMatchObject({
      podeLigar: false,
      podePedir: false,
      motivo: "meta_nao_deixa",
      ligarDeNovoEm: null,
    });
  });

  it("meta_nao_deixa com o limite da Meta: ligarDeNovoEm é quando o start_call libera (Sol, PR #30)", () => {
    const e = estadoDaPermissao(
      base(),
      m({ status: "permanent", ligar: { pode: false, liberaEm: "2026-11-18T17:00:00.000Z" } }),
      AGORA,
    );
    expect(e).toMatchObject({
      motivo: "meta_nao_deixa",
      ligarDeNovoEm: "2026-11-18T17:00:00.000Z",
    });
    // nos outros motivos, nada (o liberaEm do start_call só vale com a permissão)
    expect(
      estadoDaPermissao(
        base(),
        m({ ligar: { pode: false, liberaEm: "2026-11-18T17:00:00.000Z" } }),
        AGORA,
      ),
    ).toMatchObject({ motivo: "pedir", ligarDeNovoEm: null });
  });
});

// ---------- permissaoDeLigar ----------

describe("permissaoDeLigar", () => {
  it("consulta a Meta e devolve o estado", async () => {
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("permanent", true, false) });
    const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, estado: { podeLigar: true, permissao: "permanente" } });
    expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
  });

  it("com um pedido de menos de 24 h sem resposta: aguardando_lead pelo banco, sem ir à Meta", async () => {
    falso.pedidos = [pedidoGravado()];
    const { fetch, chamadas } = rede({});
    const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({
      ok: true,
      estado: { motivo: "aguardando_lead", pedido: { resposta: null } },
    });
    expect(chamadas).toHaveLength(0);
  });

  it("o pedido cuja mensagem falhou no envio (o 'falhou' da Meta): não espera o lead; consulta a Meta, que diz se dá para pedir de novo (achado 5, PR #28)", async () => {
    falso.pedidos = [pedidoGravado({ mensagem_id: "msg-pedido-1" })];
    falso.statusPedido = "falhou";
    // a Meta deixa pedir de novo: o botão volta para "Pedir para ligar"
    let { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
    let r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, estado: { motivo: "pedir", podePedir: true } });
    expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
    // a Meta conta o pedido que falhou no limite dela: limite_de_pedidos, com quando dá de novo
    ({ fetch, chamadas } = rede({
      [PERMISSAO]: {
        status: 200,
        corpo: {
          permission: { status: "no_permission" },
          actions: [
            { action_name: "start_call", can_perform_action: false },
            {
              action_name: "send_call_permission_request",
              can_perform_action: false,
              limits: [{ time_period: "PT24H", limit_expiration_time: 1_763_478_000 }],
            },
          ],
        },
      },
    }));
    r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({
      ok: true,
      estado: {
        motivo: "limite_de_pedidos",
        podePedir: false,
        pedirDeNovoEm: new Date(1_763_478_000 * 1000).toISOString(),
      },
    });
    // e pedir de novo, com a Meta deixando, manda outro pedido
    ({ fetch, chamadas } = rede({
      [PERMISSAO]: permissao("no_permission", false, true),
      [`POST ${META}/messages`]: { status: 200, corpo: { messages: [{ id: "wamid.PEDIDO2" }] } },
    }));
    const p2 = await pedirPermissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(p2).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
    expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO, `POST ${META}/messages`]);
  });

  it("o pedido enviado (ou entregue) sem resposta continua esperando o lead pelo banco", async () => {
    falso.pedidos = [pedidoGravado({ mensagem_id: "msg-pedido-1" })];
    for (const status of ["enviada", "entregue", "lida"]) {
      falso.statusPedido = status;
      const { fetch, chamadas } = rede({});
      const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r, status).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
      expect(chamadas).toHaveLength(0);
    }
  });

  it("o pedido de antes do número atual do contato: a permissão é do número, então consulta a Meta pelo número novo (Sol, PR #30)", async () => {
    // o pedido foi para o número de antes (o telefone gravado nele, desde a v4 do 3º envio)
    falso.pedidos = [
      pedidoGravado({
        pedido_em: new Date(AGORA - 60 * 60_000).toISOString(),
        mensagem_id: "msg-pedido-1",
        telefone: "5511977776666",
      }),
    ];
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("permanent", true, false) });
    const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, estado: { podeLigar: true, permissao: "permanente" } });
    expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
    // e o "Ligar" também não fica preso no pedido do número de antes
    const lig = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_num" } },
    });
    expect(
      await ligarParaLeadLogica(contexto(), pedido, { fetch: lig.fetch, agoraMs: AGORA }),
    ).toMatchObject({ ok: true });
  });

  it("o lead ligou depois do pedido (em vez de tocar no aceite): consulta a Meta de novo (Sol, PR #24)", async () => {
    falso.pedidos = [pedidoGravado({ pedido_em: new Date(AGORA - 10 * 60_000).toISOString() })];
    falso.emAndamento = [
      {
        status: "concluida",
        iniciada_em: new Date(AGORA - 5 * 60_000).toISOString(),
        agente_id: null,
      },
    ];
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("temporary", true, false) });
    const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, estado: { podeLigar: true, permissao: "temporaria" } });
    expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
  });

  // 3ª revisão do Sol 6.2, achado 7: o pedido guarda o telefone e a conexão, e só o pedido do número
  // e da conexão de agora espera o lead e entra no estado (antes, a data do número decidia)
  describe("o pedido de outro número ou de outra conexão (o vínculo do pedido)", () => {
    it("a troca de número no mesmo milissegundo do pedido: consulta a Meta pelo número novo, sem 'aguardando o lead'", async () => {
      falso.pedidos = [pedidoGravado({ telefone: "5511977776666" })];
      const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
      const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({ ok: true, estado: { motivo: "pedir", pedido: null } });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
    });

    it("o número de antes recusou: o número novo não herda o 'recusou' nem a data de pedir de novo tirada do pedido antigo", async () => {
      falso.pedidos = [
        pedidoGravado({
          pedido_em: new Date(AGORA - 2 * 3_600_000).toISOString(),
          resposta: "recusou",
          respondido_em: new Date(AGORA - 3_600_000).toISOString(),
          telefone: "5511977776666",
        }),
      ];
      // a Meta não deixa pedir agora para o número novo, sem dizer até quando
      const { fetch } = rede({ [PERMISSAO]: permissao("no_permission", false, false) });
      const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({
        ok: true,
        estado: { motivo: "limite_de_pedidos", pedido: null, pedirDeNovoEm: null },
      });
    });

    it("o pedido sem telefone (gravado antes da v4) ou por outra conexão: consulta a Meta", async () => {
      for (const outro of [{ telefone: null }, { conexao_id: "cx-velha" }]) {
        falso.pedidos = [pedidoGravado(outro)];
        const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("permanent", true, false) });
        const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
        expect(r, JSON.stringify(outro)).toMatchObject({
          ok: true,
          estado: { podeLigar: true, pedido: null },
        });
        expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
      }
    });

    it("o número voltou (A, B, A): vale o último pedido para o número de agora, mesmo com um mais novo para o outro", async () => {
      falso.pedidos = [
        pedidoGravado({ id: "p-a", pedido_em: new Date(AGORA - 30 * 60_000).toISOString() }),
        pedidoGravado({
          id: "p-b",
          pedido_em: new Date(AGORA - 5 * 60_000).toISOString(),
          resposta: "recusou",
          respondido_em: new Date(AGORA - 4 * 60_000).toISOString(),
          telefone: "5511977776666",
        }),
      ];
      const { fetch, chamadas } = rede({});
      const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({
        ok: true,
        estado: {
          motivo: "aguardando_lead",
          pedido: { pedidoEm: new Date(AGORA - 30 * 60_000).toISOString(), resposta: null },
        },
      });
      expect(chamadas).toHaveLength(0);
    });
  });

  it("sem ligações ativas, sem telefone ou com ligação em andamento: o motivo, sem ir à Meta", async () => {
    const { fetch, chamadas } = rede({});
    falso.ligacoes = ligacoesAtivas({ situacao: "com_pendencias" });
    expect(
      await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA }),
    ).toMatchObject({
      estado: { motivo: "sem_ligacoes" },
    });
    falso.ligacoes = ligacoesAtivas();
    falso.telefone = null;
    expect(
      await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA }),
    ).toMatchObject({
      estado: { motivo: "sem_telefone" },
    });
    falso.telefone = "5511988887777";
    falso.emAndamento = [
      {
        status: "em_andamento",
        iniciada_em: new Date(AGORA - 60_000).toISOString(),
        agente_id: null,
      },
    ];
    expect(
      await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA }),
    ).toMatchObject({
      estado: { motivo: "ligacao_em_andamento" },
    });
    expect(chamadas).toHaveLength(0);
  });

  it("a ligação em andamento passada do teto do agente não bloqueia mais, mesmo sem as presas a fecharem (Sol, PR #24)", async () => {
    falso.agentes = [{ id: "ag-curto", duracao_max_s: 600 }];
    falso.emAndamento = [
      {
        status: "em_andamento",
        iniciada_em: new Date(AGORA - 15 * 60_000).toISOString(),
        agente_id: "ag-curto",
      },
    ];
    const { fetch, chamadas } = rede({ [PERMISSAO]: [permissao("permanent", true, false)] });
    const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, estado: { podeLigar: true } });
    expect(chamadas).toHaveLength(1);
    // antes do teto (10 min de 12), ainda em andamento, sem ir à Meta
    falso.emAndamento[0]!.iniciada_em = new Date(AGORA - 10 * 60_000).toISOString();
    expect(
      await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA }),
    ).toMatchObject({
      estado: { motivo: "ligacao_em_andamento" },
    });
  });

  it("sem membro ativo, ou conversa que o usuário não vê: sem_acesso / conversa_nao_encontrada", async () => {
    const { fetch } = rede({});
    falso.membro = null;
    expect(
      await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA }),
    ).toMatchObject({
      ok: false,
      erro: "sem_acesso",
    });
    falso.membro = "m-1";
    falso.conversa = null;
    expect(
      await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA }),
    ).toMatchObject({
      ok: false,
      erro: "conversa_nao_encontrada",
    });
  });
});

// ---------- pedirPermissaoDeLigar ----------

describe("pedirPermissaoDeLigar", () => {
  it("reserva o pedido antes da Meta, manda o interativo ao telefone do lead e confirma a reserva com o wamid", async () => {
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("no_permission", false, true),
      [`POST ${META}/messages`]: { status: 200, corpo: { messages: [{ id: "wamid.P1" }] } },
    });
    // cada ida à Meta com as chamadas ao banco feitas até ali
    const ordem: string[][] = [];
    const fetchComOrdem: typeof fetch = async (url, init) => {
      ordem.push(falso.rpcs.map((x) => x.nome));
      return fetch(url, init);
    };
    const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
      fetch: fetchComOrdem,
      agoraMs: AGORA,
      novoId: () => "u-1",
    });
    expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead", podePedir: false } });
    expect(chamadas[1]?.corpo).toMatchObject({
      to: "5511988887777",
      interactive: { type: "call_permission_request", body: { text: TEXTO_PEDIDO_PERMISSAO } },
    });
    // registrar antes de enviar (6ª reconferência do Sol 6.2): a consulta, a reserva, o envio à
    // Meta e só depois a confirmação
    expect(ordem).toEqual([[], ["ligacao_permissao_registrar_destino"]]);
    // o pedido e a mensagem dele no chat, numa chamada só (base 0041), com o id provisório no
    // lugar do wamid e o telefone para onde o pedido foi (o vínculo com o número: v4, achado 7)
    expect(falso.rpcs).toEqual([
      {
        nome: "ligacao_permissao_registrar_destino",
        args: {
          p_conversa: CONVERSA,
          p_conexao: "cx-1",
          p_wamid: "reserva:u-1",
          p_membro: "m-1",
          p_texto: TEXTO_PEDIDO_PERMISSAO,
          p_momento: new Date(AGORA).toISOString(),
          p_telefone: "5511988887777",
        },
      },
      {
        nome: "ligacao_permissao_confirmar",
        args: { p_conexao: "cx-1", p_reserva: "reserva:u-1", p_wamid: "wamid.P1" },
      },
    ]);
  });

  // 6ª reconferência do Sol 6.2: o pedido era gravado só depois do envio à Meta. Com o banco fora o
  // tempo todo, ou o Worker parado depois da Meta, o WAMID ficava sem registro, e a resposta do lead
  // se perdia (o webhook acha o pedido pelo WAMID)
  describe("registrar antes de enviar", () => {
    const ERRO_BANCO = { code: "57014", message: "canceling statement due to statement timeout" };
    const META_MENSAGENS = `POST ${META}/messages`;

    it("o banco fora antes da reserva: nada vai à Meta, e o erro diz que nada foi enviado", async () => {
      falso.rpcErro = ERRO_BANCO;
      const erros = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
        const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
          fetch,
          agoraMs: AGORA,
          novoId: () => "u-2",
        });
        expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
        expect(r.ok === false && r.mensagem).toMatch(/nada foi enviado ao lead/);
        expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
        expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_reservar_falhou", "57014");
        // a reserva que tenha ficado gravada apesar do erro vira falha (nada saiu)
        expect(falso.rpcs.map((x) => [x.nome, x.args])).toEqual([
          [
            "ligacao_permissao_registrar_destino",
            expect.objectContaining({ p_wamid: "reserva:u-2" }),
          ],
          [
            "ligacao_permissao_confirmar",
            { p_conexao: "cx-1", p_reserva: "reserva:u-2", p_wamid: null },
          ],
        ]);
      } finally {
        erros.mockRestore();
      }
    });

    it("a Meta recusou o pedido (4xx): a reserva vira falha (a mensagem 'falhou') e o erro da Meta volta", async () => {
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [META_MENSAGENS]: { status: 400, corpo: { error: { code: 100, message: "x" } } },
      });
      const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
        fetch,
        agoraMs: AGORA,
        novoId: () => "u-3",
      });
      expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
      expect(chamadas.filter((c) => c.chave === META_MENSAGENS)).toHaveLength(1);
      expect(falso.rpcs.map((x) => [x.nome, x.args])).toEqual([
        [
          "ligacao_permissao_registrar_destino",
          expect.objectContaining({ p_wamid: "reserva:u-3" }),
        ],
        [
          "ligacao_permissao_confirmar",
          { p_conexao: "cx-1", p_reserva: "reserva:u-3", p_wamid: null },
        ],
      ]);
    });

    it.each([
      ["o 5xx", { status: 500, corpo: { error: { code: 2, message: "x" } } }],
      ["a resposta sem o wamid", { status: 200, corpo: { messages: [] } }],
    ])(
      "a Meta sem confirmar (%s): a reserva fica sem confirmar (o pedido pode ter saído), e o erro diz para esperar",
      async (_caso, resposta) => {
        const erros = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
          const { fetch } = rede({
            [PERMISSAO]: permissao("no_permission", false, true),
            [META_MENSAGENS]: resposta,
          });
          const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
            fetch,
            agoraMs: AGORA,
            novoId: () => "u-4",
          });
          expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
          expect(r.ok === false && r.mensagem).toMatch(/pode ter chegado ao lead/);
          // 8ª reconferência do Sol 6.2, achado 4: o aviso não promete que a resposta aparece
          expect(r.ok === false && r.mensagem).toMatch(/A resposta dele pode não aparecer no chat/);
          expect(r.ok === false && r.mensagem).not.toMatch(/a resposta aparece/);
          expect(falso.rpcs.map((x) => x.nome)).toEqual(["ligacao_permissao_registrar_destino"]);
          expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_incerto", "provedor_fora");
        } finally {
          erros.mockRestore();
        }
      },
    );

    it("a reserva sem o wamid segura um novo pedido por 5 min; depois (esquecida), consulta a Meta, que decide", async () => {
      const reserva = (minutos: number) =>
        pedidoGravado({
          id_gateway: "reserva:u-5",
          mensagem_id: "msg-reserva",
          pedido_em: new Date(AGORA - minutos * 60_000).toISOString(),
        });
      falso.pedidos = [reserva(4)];
      let { fetch, chamadas } = rede({});
      let r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
      expect(chamadas).toHaveLength(0);
      // esquecida: a Meta diz se dá para pedir de novo (aqui, deixa)
      falso.pedidos = [reserva(5)];
      ({ fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) }));
      r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({ ok: true, estado: { motivo: "pedir", podePedir: true } });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
      // o pedido confirmado (com o wamid) continua esperando o lead pelo banco, como antes
      falso.pedidos = [
        pedidoGravado({ id_gateway: "wamid.P9", pedido_em: reserva(5)["pedido_em"] }),
      ];
      ({ fetch, chamadas } = rede({}));
      r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
      expect(chamadas).toHaveLength(0);
    });
  });

  // 7ª reconferência do Sol 6.2, achado 4: o painel dizia "O pedido foi enviado" com a reserva ainda
  // sem a confirmação da Meta. O estado leva o semConfirmar, e o painel diz a verdade (ligar.ts)
  it("a reserva sem o wamid vai ao painel com semConfirmar; o pedido confirmado, sem ele", async () => {
    falso.pedidos = [pedidoGravado({ id_gateway: "reserva:u-6", mensagem_id: "msg-reserva" })];
    let r = await permissaoDeLigarLogica(contexto(), pedido, {
      fetch: rede({}).fetch,
      agoraMs: AGORA,
    });
    expect(r).toMatchObject({
      ok: true,
      estado: { motivo: "aguardando_lead", pedido: { semConfirmar: true } },
    });
    falso.pedidos = [pedidoGravado({ id_gateway: "wamid.P6", mensagem_id: "msg-pedido" })];
    r = await permissaoDeLigarLogica(contexto(), pedido, { fetch: rede({}).fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
    expect(r.ok && r.estado.pedido).not.toHaveProperty("semConfirmar");
  });

  // 6ª revisão do Sol 6.2, achado 2: a Meta devolveu o WAMID e a única gravação falhou; o servidor
  // dizia "aguardando_lead", e o pedido e a resposta do lead sumiam do chat. Desde a v8, a reserva
  // já está gravada: o que falha é a confirmação com o WAMID
  describe("a confirmação do pedido que falha depois do envio à Meta", () => {
    const ERRO_BANCO = { code: "57014", message: "canceling statement due to statement timeout" };
    const META_MENSAGENS = `POST ${META}/messages`;
    const enviado = () =>
      rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [META_MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.P1" }] } },
      });
    const gravacoes = () => falso.rpcs.filter((r) => r.nome === "ligacao_permissao_confirmar");

    it("repete a confirmação (idempotente) e, se ela passa, segue aguardando o lead", async () => {
      falso.rpcErroDe["ligacao_permissao_confirmar"] = ERRO_BANCO;
      const esperas: number[] = [];
      const esperar = async (ms: number) => {
        esperas.push(ms);
        // a 3ª tentativa passa
        if (esperas.length === 2) falso.rpcErroDe["ligacao_permissao_confirmar"] = null;
      };
      const { fetch, chamadas } = enviado();
      const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
        fetch,
        agoraMs: AGORA,
        esperar,
      });
      expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
      expect(esperas).toEqual(ESPERAS_GRAVAR_PEDIDO_MS.filter((ms) => ms > 0));
      expect(gravacoes()).toHaveLength(3);
      // a mesma confirmação nas três (a reserva e o WAMID)
      expect(new Set(gravacoes().map((g) => JSON.stringify(g.args))).size).toBe(1);
      expect(gravacoes()[0]?.args).toMatchObject({ p_wamid: "wamid.P1" });
      expect(chamadas.filter((c) => c.chave === META_MENSAGENS)).toHaveLength(1);
    });

    it("sem confirmar: erro honesto, nunca reenvia à Meta, o código no log e a confirmação em segundo plano", async () => {
      falso.rpcErroDe["ligacao_permissao_confirmar"] = ERRO_BANCO;
      const erros = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const esperas: number[] = [];
        const { fetch, chamadas } = enviado();
        const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
          fetch,
          agoraMs: AGORA,
          esperar: async (ms) => void esperas.push(ms),
        });
        expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
        expect(r.ok === false && r.mensagem).toMatch(/foi enviado ao WhatsApp do lead/);
        // 8ª reconferência do Sol 6.2, achado 4: a resposta só casa pelo wamid do pedido (v11), e a
        // confirmação que falhou pode nunca gravá-lo: o aviso não promete que ela aparece
        expect(r.ok === false && r.mensagem).toMatch(/A resposta do lead pode não aparecer aqui/);
        expect(r.ok === false && r.mensagem).not.toMatch(/a resposta aparece/);
        expect(r.ok === false && r.mensagem).toMatch(/Não peça de novo/);
        expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_confirmar_falhou", "57014");
        // as tentativas em segundo plano, e nenhum envio a mais à Meta
        const total = ESPERAS_GRAVAR_PEDIDO_MS.length + ESPERAS_GRAVAR_PEDIDO_FUNDO_MS.length;
        await vi.waitFor(() => expect(gravacoes()).toHaveLength(total));
        await vi.waitFor(() =>
          expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_sem_confirmar", "57014"),
        );
        expect(esperas).toEqual([
          ...ESPERAS_GRAVAR_PEDIDO_MS.filter((ms) => ms > 0),
          ...ESPERAS_GRAVAR_PEDIDO_FUNDO_MS,
        ]);
        expect(chamadas.filter((c) => c.chave === META_MENSAGENS)).toHaveLength(1);
      } finally {
        erros.mockRestore();
      }
    });

    // 7ª reconferência do Sol 6.2, achado 2: a RPC que volta sem erro e sem o id da reserva (data:
    // null, error: null), ou com o id de outra reserva (a v8 devolvia o pedido que tinha o wamid),
    // passava por confirmada: ok: true, "aguardando_lead" e uma tentativa só
    it.each([
      ["nula (data: null, error: null)", () => null, "confirmacao_nula"],
      [
        "com o id de outra reserva",
        () => "9b2f1c3e-0000-4000-8000-00000000beef",
        "confirmou_outro_pedido",
      ],
    ])(
      "a confirmação que volta %s não é confirmação: as mesmas tentativas, o erro honesto e o código no log",
      async (_caso, devolve, codigo) => {
        falso.confirmacao = devolve;
        const erros = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
          const { fetch, chamadas } = enviado();
          const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
            fetch,
            agoraMs: AGORA,
            esperar: async () => {},
            novoId: () => "0d6c2b7a-1111-4000-8000-0000000000a1",
          });
          expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
          expect(r.ok === false && r.mensagem).toMatch(/não conseguimos confirmar o envio no chat/);
          expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_confirmar_falhou", codigo);
          const total = ESPERAS_GRAVAR_PEDIDO_MS.length + ESPERAS_GRAVAR_PEDIDO_FUNDO_MS.length;
          await vi.waitFor(() => expect(gravacoes()).toHaveLength(total));
          await vi.waitFor(() =>
            expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_sem_confirmar", codigo),
          );
          expect(chamadas.filter((c) => c.chave === META_MENSAGENS)).toHaveLength(1);
        } finally {
          erros.mockRestore();
        }
      },
    );

    it("a confirmação nula que devolve o id da reserva na 3ª tentativa: segue aguardando o lead", async () => {
      let tentativas = 0;
      falso.confirmacao = (id) => (++tentativas < 3 ? null : id);
      const { fetch } = enviado();
      const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
        fetch,
        agoraMs: AGORA,
        esperar: async () => {},
      });
      expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
      expect(gravacoes()).toHaveLength(3);
    });

    it("a Meta recusou e a marca de falha volta nula: as mesmas tentativas, e o código no log", async () => {
      falso.confirmacao = () => null;
      const erros = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { fetch } = rede({
          [PERMISSAO]: permissao("no_permission", false, true),
          [META_MENSAGENS]: { status: 400, corpo: { error: { code: 100, message: "x" } } },
        });
        const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
          fetch,
          agoraMs: AGORA,
          esperar: async () => {},
        });
        expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
        expect(gravacoes()).toHaveLength(ESPERAS_GRAVAR_PEDIDO_MS.length);
        expect(gravacoes().every((g) => (g.args as { p_wamid: unknown }).p_wamid === null)).toBe(
          true,
        );
        expect(erros).toHaveBeenCalledWith(
          "ligacao_saida_pedido_falha_sem_registro",
          "confirmacao_nula",
        );
      } finally {
        erros.mockRestore();
      }
    });

    it("a confirmação em segundo plano que passa confirma o pedido uma vez e para de tentar", async () => {
      falso.rpcErroDe["ligacao_permissao_confirmar"] = ERRO_BANCO;
      const erros = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        let esperas = 0;
        const { fetch } = enviado();
        const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
          fetch,
          agoraMs: AGORA,
          // a 1ª tentativa em segundo plano passa
          esperar: async () => {
            esperas += 1;
            if (esperas === ESPERAS_GRAVAR_PEDIDO_MS.length) {
              falso.rpcErroDe["ligacao_permissao_confirmar"] = null;
            }
          },
        });
        expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
        await vi.waitFor(() =>
          expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_confirmado_depois"),
        );
        expect(gravacoes()).toHaveLength(ESPERAS_GRAVAR_PEDIDO_MS.length + 1);
        expect(erros).not.toHaveBeenCalledWith(
          "ligacao_saida_pedido_sem_confirmar",
          expect.anything(),
        );
      } finally {
        erros.mockRestore();
      }
    });
  });

  it("fora da janela: fora_da_janela, sem mandar nada", async () => {
    falso.conversa!.ultima_do_lead_em = new Date(AGORA - 30 * 3_600_000).toISOString();
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
    const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "fora_da_janela" });
    expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
    expect(falso.inseridos).toEqual([]);
  });

  it("já com permissão: não pede (sem_permissao não; a Meta já deixa ligar)", async () => {
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("permanent", true, true) });
    const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r.ok).toBe(false);
    expect(chamadas).toHaveLength(1);
  });
});

// ---------- ligarParaLead ----------

const LIGAR = `POST ${EL}/v1/convai/sip-trunk/outbound-call`;

describe("ligarParaLead", () => {
  it("com permissão: registra, liga pelo tronco com as variáveis da saída e confirma o id da conversa", async () => {
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_1" } },
    });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toEqual({ ok: true, ligacaoId: "lig-1" });
    expect(falso.rpcs).toEqual([
      {
        nome: "ligacao_iniciar_saida",
        args: {
          p_conversa: CONVERSA,
          p_agente: "ag-1",
          p_momento: new Date(AGORA).toISOString(),
          p_objetivo: null,
        },
      },
    ]);
    const corpo = chamadas.find((c) => c.chave === LIGAR)?.corpo as Record<string, unknown>;
    expect(corpo).toMatchObject({
      agent_id: "agent_1",
      agent_phone_number_id: "phnum_1",
      to_number: "+5511988887777",
    });
    const vars = (
      corpo["conversation_initiation_client_data"] as { dynamic_variables: Record<string, string> }
    ).dynamic_variables;
    expect(vars["nina_saudacao"]).toBe(
      "Oi, Ana! Aqui é a Ciranda, te ligando pelo WhatsApp. Tudo bem?",
    );
    expect(vars["nina_lead"]).toBe(`Nome: Ana Lima\n\n${LEAD_SAIDA}`);
    expect(vars["nina_ligacao"]).toBe("lig-1");
    expect(vars["nina_contexto"]).toBe("");
    expect(vars["secret__nina_sessao"]).toMatch(/^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/);
    expect(falso.confirmadas).toEqual([["lig-1", "conv_saida_1"]]);
    // nada de segredo no resultado
    expect(JSON.stringify(r)).not.toContain(CHAVE);
    // o worker acordado pela edge, com renovar e sem origem nenhuma
    await vi.waitFor(() => expect(toque.tocarMotorDoSite).toHaveBeenCalledWith({ renovar: true }));
  });

  it("sem a linha do agente (a primeira versão): p_agente nulo, e o Contexto vai na variável (Opus, PR #24)", async () => {
    falso.semAgente = true;
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_5" } },
    });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r.ok).toBe(true);
    expect(falso.rpcs[0]?.args).toMatchObject({ p_agente: null });
    const corpo = chamadas.find((c) => c.chave === LIGAR)?.corpo as {
      conversation_initiation_client_data: { dynamic_variables: Record<string, string> };
    };
    expect(corpo.conversation_initiation_client_data.dynamic_variables["nina_contexto"]).toBe(
      "Contexto",
    );
  });

  it("com a conversa com a equipe: a voz sabe que a equipe manda o combinado", async () => {
    falso.modo = "humano";
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_2" } },
    });
    await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    const corpo = chamadas.find((c) => c.chave === LIGAR)?.corpo as {
      conversation_initiation_client_data: { dynamic_variables: Record<string, string> };
    };
    expect(corpo.conversation_initiation_client_data.dynamic_variables["nina_lead"]).toContain(
      "COM A EQUIPE",
    );
  });

  it("quem ativou antes da saída: completa o tronco (senha, PATCH, callback) e marca, antes de ligar", async () => {
    const { saida: _saida, ...semSaida } = ligacoesAtivas();
    falso.ligacoes = semSaida;
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [`GET ${META}/settings?include_sip_credentials=true`]: {
        status: 200,
        corpo: {
          calling: {
            sip: { servers: [{ hostname: "sip.rtc.elevenlabs.io", sip_user_password: SENHA }] },
          },
        },
      },
      [`PATCH ${EL}/v1/convai/phone-numbers/phnum_1`]: { status: 200, corpo: {} },
      [`POST ${META}/settings`]: { status: 200, corpo: { success: true } },
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_3" } },
    });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r.ok).toBe(true);
    expect(chamadas.map((c) => c.chave)).toEqual([
      PERMISSAO,
      `GET ${META}/settings?include_sip_credentials=true`,
      `PATCH ${EL}/v1/convai/phone-numbers/phnum_1`,
      `POST ${META}/settings`,
      LIGAR,
    ]);
    expect(falso.gravadas).toEqual([expect.objectContaining({ saida: true })]);
    expect(JSON.stringify(r)).not.toContain(SENHA);
  });

  it("a ElevenLabs não ligou: a ligação fecha como não completada, e o erro volta", async () => {
    const { fetch } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: false, message: "busy" } },
    });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
    expect(falso.encerradas).toEqual([{ id: "saida-lig-1", status: "nao_completada" }]);
    expect(falso.confirmadas).toEqual([]);
  });

  it("a ElevenLabs não respondeu a tempo (pode ter saído): a reserva fica, sem fechar a ligação (Sol, PR #24)", async () => {
    const { fetch } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 502 },
    });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(falso.encerradas).toEqual([]);
    expect(falso.confirmadas).toEqual([]);
  });

  it("quem ativou antes: o callback recusado não grava a marca, mas a ligação segue (Sol, PR #24)", async () => {
    const { saida: _s, ...semSaida } = ligacoesAtivas();
    falso.ligacoes = semSaida;
    const { fetch } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [`GET ${META}/settings?include_sip_credentials=true`]: {
        status: 200,
        corpo: {
          calling: {
            sip: { servers: [{ hostname: "sip.rtc.elevenlabs.io", sip_user_password: SENHA }] },
          },
        },
      },
      [`PATCH ${EL}/v1/convai/phone-numbers/phnum_1`]: { status: 200, corpo: {} },
      [`POST ${META}/settings`]: { status: 400, corpo: { error: { code: 100 } } },
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_4" } },
    });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r.ok).toBe(true);
    expect(falso.gravadas).toEqual([]);
  });

  it("quem ativou antes: as ligações foram desativadas no meio do upgrade (a trava perdeu): não liga (Sol, PR #24)", async () => {
    const { saida: _s, ...semSaida } = ligacoesAtivas();
    falso.ligacoes = semSaida;
    falso.gravarVale = false;
    falso.depoisDeGravar = () => {
      falso.ligacoes = ligacoesAtivas({
        situacao: "com_pendencias",
        atualizadaEm: "2026-11-17T16:00:00.000Z",
      });
    };
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [`GET ${META}/settings?include_sip_credentials=true`]: {
        status: 200,
        corpo: {
          calling: {
            sip: { servers: [{ hostname: "sip.rtc.elevenlabs.io", sip_user_password: SENHA }] },
          },
        },
      },
      [`PATCH ${EL}/v1/convai/phone-numbers/phnum_1`]: { status: 200, corpo: {} },
      [`POST ${META}/settings`]: { status: 200, corpo: { success: true } },
    });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "sem_ligacoes" });
    expect(falso.rpcs).toEqual([]);
    expect(chamadas.some((c) => c.chave === LIGAR)).toBe(false);
  });

  it("com permissão e o start_call travado pela Meta entre a leitura e o clique: meta_nao_deixa (não sem_permissao), com a hora em que libera (Sol, PR #30)", async () => {
    const travado = (liberaEm: number | null): Resposta => ({
      status: 200,
      corpo: {
        permission: { status: "permanent" },
        actions: [
          {
            action_name: "start_call",
            can_perform_action: false,
            ...(liberaEm
              ? { limits: [{ time_period: "PT24H", limit_expiration_time: liberaEm }] }
              : {}),
          },
          { action_name: "send_call_permission_request", can_perform_action: false },
        ],
      },
    });
    // 18/11/2026, 17:00 UTC = 14:00 em Brasília
    const libera = Date.parse("2026-11-18T17:00:00.000Z") / 1000;
    let { fetch, chamadas } = rede({ [PERMISSAO]: travado(libera) });
    let r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    // a hora também vem estruturada, no ligarDeNovoEm (3ª revisão do Sol 6.2, achado 9)
    expect(r).toMatchObject({
      ok: false,
      erro: "meta_nao_deixa",
      ligarDeNovoEm: "2026-11-18T17:00:00.000Z",
    });
    expect((r as { mensagem: string }).mensagem).toContain(
      "Dá para ligar de novo em 18/11, às 14:00.",
    );
    expect((r as { mensagem: string }).mensagem).not.toContain("Peça a permissão");
    expect(falso.rpcs).toEqual([]);
    expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
    // sem a hora da Meta: a mesma recusa, sem hora
    ({ fetch, chamadas } = rede({ [PERMISSAO]: travado(null) }));
    r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "meta_nao_deixa", ligarDeNovoEm: null });
    expect((r as { mensagem: string }).mensagem).toContain("Tente de novo mais tarde.");
    // e a leitura do botão diz o mesmo, com o ligarDeNovoEm (o campo do PR #30)
    ({ fetch } = rede({ [PERMISSAO]: travado(libera) }));
    expect(
      await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA }),
    ).toMatchObject({
      ok: true,
      estado: {
        motivo: "meta_nao_deixa",
        ligarDeNovoEm: "2026-11-18T17:00:00.000Z",
      },
    });
  });

  it("sem permissão: sem_permissao, sem registrar nem ligar", async () => {
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false });
    expect(falso.rpcs).toEqual([]);
    expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
  });

  it("o banco recusa pelo limite por contato: a mensagem do limite, sem ligar", async () => {
    falso.iniciar = {
      ligacao_id: null,
      id_externo: null,
      permitida: false,
      motivo: "limite_por_contato",
    };
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("temporary", true, false) });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "limite_por_contato" });
    expect(chamadas.some((c) => c.chave === LIGAR)).toBe(false);
  });
});

// ---------- ligar com um agente (spec) ----------

describe("ligar com um agente escolhido", () => {
  function varsDe(chamadas: { chave: string; corpo: unknown }[]) {
    const corpo = chamadas.find((c) => c.chave === LIGAR)?.corpo as Record<string, unknown>;
    const vars = (
      corpo["conversation_initiation_client_data"] as { dynamic_variables: Record<string, string> }
    ).dynamic_variables;
    return { corpo, vars };
  }

  it("o agente Ativo: liga com o agente dele, se apresenta com a saudação dele e leva o objetivo", async () => {
    falso.linhasAgente = [linhaAgente()];
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_7" } },
    });
    const r = await ligarParaLeadLogica(
      contexto(),
      { ...pedido, agenteId: "ag-vendas", objetivo: "  Retomar o orçamento de ontem  " },
      { fetch, agoraMs: AGORA },
    );
    expect(r).toEqual({ ok: true, ligacaoId: "lig-1" });
    // o objetivo vai aparado, junto com a reserva (Sol, PR #26)
    expect(falso.rpcs[0]?.args).toMatchObject({
      p_agente: "ag-vendas",
      p_objetivo: "Retomar o orçamento de ontem",
    });
    const { corpo, vars } = varsDe(chamadas);
    expect(corpo).toMatchObject({ agent_id: "agent_vendas", agent_phone_number_id: "phnum_1" });
    expect(vars["nina_saudacao"]).toBe(
      "Oi, Ana! Aqui é a Ciranda, da Ótica Sol, sobre o seu orçamento.",
    );
    expect(vars["nina_lead"]).toBe(
      `Nome: Ana Lima\n\n${LEAD_SAIDA}\n\n${linhaDoObjetivo("Retomar o orçamento de ontem")}`,
    );
    expect(falso.updates).toEqual([]);
  });

  it("o agente Receptivo escolhido: liga com ele, mas com a saudação de quem liga", async () => {
    falso.linhasAgente = [
      linhaAgente({
        id: "ag-nina",
        uso: "receber",
        atende: true,
        idExterno: "agent_1",
        saudacao: "Oi, {nome}! Aqui é a Ciranda. Como posso te ajudar?",
      }),
    ];
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_8" } },
    });
    await ligarParaLeadLogica(
      contexto(),
      { ...pedido, agenteId: "ag-nina" },
      { fetch, agoraMs: AGORA },
    );
    const { vars } = varsDe(chamadas);
    expect(vars["nina_saudacao"]).toBe(
      "Oi, Ana! Aqui é a Ciranda, te ligando pelo WhatsApp. Tudo bem?",
    );
    // sem objetivo: nulo na reserva, e o bloco do lead é o de sempre
    expect(vars["nina_lead"]).toBe(`Nome: Ana Lima\n\n${LEAD_SAIDA}`);
    expect(falso.rpcs[0]?.args).toMatchObject({ p_objetivo: null });
  });

  it("o objetivo só de espaços conta como sem objetivo; o de mais de 500 é recusado antes de tudo", async () => {
    const { fetch, chamadas } = rede({});
    const r = await ligarParaLeadLogica(
      contexto(),
      { ...pedido, objetivo: "x".repeat(501) },
      { fetch, agoraMs: AGORA },
    );
    expect(r).toMatchObject({ ok: false, erro: "objetivo_invalido" });
    expect(chamadas).toEqual([]);
    expect(falso.rpcs).toEqual([]);
  });

  it("o agente que não existe, ou que não está na ElevenLabs: agente_indisponivel, sem ir à Meta", async () => {
    const { fetch, chamadas } = rede({});
    const sumiu = await ligarParaLeadLogica(
      contexto(),
      { ...pedido, agenteId: "ag-sumiu" },
      { fetch, agoraMs: AGORA },
    );
    expect(sumiu).toMatchObject({ ok: false, erro: "agente_indisponivel" });
    falso.linhasAgente = [linhaAgente({ id: "ag-novo", idExterno: null })];
    const r = await ligarParaLeadLogica(
      contexto(),
      { ...pedido, agenteId: "ag-novo" },
      { fetch, agoraMs: AGORA },
    );
    expect(r).toMatchObject({ ok: false, erro: "agente_indisponivel" });
    expect(chamadas).toEqual([]);
    expect(falso.rpcs).toEqual([]);
  });
});

describe("agentesParaLigar", () => {
  it("os Ativos primeiro, depois por nome; o que não está pronto vem com o motivo", async () => {
    falso.linhasAgente = [
      linhaAgente({ id: "a1", nome: "Ciranda", uso: "receber", atende: true }),
      linhaAgente({ id: "a2", nome: "Vendas", idExterno: null }),
      linhaAgente({ id: "a3", nome: "Cobrança", erroSincronia: "falhou" }),
      linhaAgente({ id: "a4", nome: "Agenda" }),
    ];
    const r = await agentesParaLigarLogica(contexto());
    expect(r).toEqual({
      ok: true,
      agentes: [
        {
          id: "a4",
          nome: "Agenda",
          uso: "ligar",
          objetivo: "vendas",
          atende: false,
          indisponivel: null,
          desatualizado: false,
        },
        {
          id: "a3",
          nome: "Cobrança",
          uso: "ligar",
          objetivo: "vendas",
          atende: false,
          indisponivel: null,
          desatualizado: true,
        },
        {
          id: "a2",
          nome: "Vendas",
          uso: "ligar",
          objetivo: "vendas",
          atende: false,
          indisponivel: "nao_sincronizado",
          desatualizado: false,
        },
        {
          id: "a1",
          nome: "Ciranda",
          uso: "receber",
          objetivo: "vendas",
          atende: true,
          indisponivel: null,
          desatualizado: false,
        },
      ],
    });
    // nada da sincronia além do motivo (nem o id da ElevenLabs nem o texto do erro)
    expect(JSON.stringify(r)).not.toContain("agent_vendas");
    expect(JSON.stringify(r)).not.toContain("falhou");
  });

  it("sem membro ativo: sem_acesso", async () => {
    falso.membro = null;
    expect(await agentesParaLigarLogica(contexto())).toMatchObject({
      ok: false,
      erro: "sem_acesso",
    });
  });
});

describe("ligar com um agente: a revisão do Sol no PR #26", () => {
  it("o agente apagado entre a leitura e o registro: agente_indisponivel, sem registrar nem ligar", async () => {
    falso.linhasAgente = [linhaAgente()];
    falso.filaAgente = [linhaAgente(), null];
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("permanent", true, false) });
    const r = await ligarParaLeadLogica(
      contexto(),
      { ...pedido, agenteId: "ag-vendas" },
      { fetch, agoraMs: AGORA },
    );
    expect(r).toMatchObject({ ok: false, erro: "agente_indisponivel" });
    expect(falso.rpcs).toEqual([]);
    expect(chamadas.some((c) => c.chave === LIGAR)).toBe(false);
  });

  it("a ligação sai com a linha relida: a saudação e o agente da última versão", async () => {
    falso.filaAgente = [
      linhaAgente(),
      linhaAgente({ saudacao: "Oi, {nome}! Saudação nova.", idExterno: "agent_vendas_2" }),
    ];
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_9" } },
    });
    await ligarParaLeadLogica(
      contexto(),
      { ...pedido, agenteId: "ag-vendas" },
      { fetch, agoraMs: AGORA },
    );
    const corpo = chamadas.find((c) => c.chave === LIGAR)?.corpo as Record<string, unknown>;
    expect(corpo).toMatchObject({ agent_id: "agent_vendas_2" });
    const vars = (
      corpo["conversation_initiation_client_data"] as { dynamic_variables: Record<string, string> }
    ).dynamic_variables;
    expect(vars["nina_saudacao"]).toBe("Oi, Ana! Saudação nova.");
  });

  it("a última sincronia em erro não impede: o agente lá liga com a configuração anterior (Opus, PR #26)", async () => {
    falso.linhasAgente = [linhaAgente({ erroSincronia: "A ElevenLabs recusou." })];
    for (const p of [{ ...pedido, agenteId: "ag-vendas" }, pedido]) {
      const { fetch } = rede({
        [PERMISSAO]: permissao("permanent", true, false),
        [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_e" } },
      });
      expect(await ligarParaLeadLogica(contexto(), p, { fetch, agoraMs: AGORA })).toMatchObject({
        ok: true,
      });
    }
  });

  it("o agente apagado entre a releitura e o registro (a chave estrangeira): agente_indisponivel", async () => {
    falso.linhasAgente = [linhaAgente()];
    falso.rpcErro = { code: "23503", message: "fk" };
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("permanent", true, false) });
    const r = await ligarParaLeadLogica(
      contexto(),
      { ...pedido, agenteId: "ag-vendas" },
      { fetch, agoraMs: AGORA },
    );
    expect(r).toMatchObject({ ok: false, erro: "agente_indisponivel" });
    expect(chamadas.some((c) => c.chave === LIGAR)).toBe(false);
  });

  it("os limites da conta (todos os agentes): limite_da_conta, sem ligar", async () => {
    for (const motivo of ["limite_simultaneas", "limite_por_dia"]) {
      falso.iniciar = { ligacao_id: null, id_externo: null, permitida: false, motivo };
      const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("permanent", true, false) });
      const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({ ok: false, erro: "limite_da_conta" });
      expect(chamadas.some((c) => c.chave === LIGAR)).toBe(false);
    }
  });
});

describe("ligar com um agente: a rodada 2 do Sol no PR #26", () => {
  it("sem agente escolhido: o que atende agora (relido), não o que o tronco tinha", async () => {
    falso.linhasAgente = [
      linhaAgente({ id: "ag-atual", uso: "receber", atende: true, idExterno: "agent_atual" }),
    ];
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_saida_r" } },
    });
    expect(await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA })).toMatchObject({
      ok: true,
    });
    expect(falso.rpcs[0]?.args).toMatchObject({ p_agente: "ag-atual" });
    const corpo = chamadas.find((c) => c.chave === LIGAR)?.corpo as Record<string, unknown>;
    expect(corpo).toMatchObject({ agent_id: "agent_atual" });
  });

  it("sem agente escolhido e o que atende fora da ElevenLabs: agente_indisponivel", async () => {
    falso.linhasAgente = [
      linhaAgente({ id: "ag-atual", uso: "receber", atende: true, idExterno: null }),
    ];
    const { fetch } = rede({ [PERMISSAO]: permissao("permanent", true, false) });
    expect(await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA })).toMatchObject({
      ok: false,
      erro: "agente_indisponivel",
    });
    expect(falso.rpcs).toEqual([]);
  });

  it("o banco recusa o agente (solto pelo apagar no meio): agente_indisponivel, sem ligar", async () => {
    falso.linhasAgente = [linhaAgente()];
    falso.iniciar = {
      ligacao_id: null,
      id_externo: null,
      permitida: false,
      motivo: "agente_indisponivel",
    };
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("permanent", true, false) });
    expect(
      await ligarParaLeadLogica(
        contexto(),
        { ...pedido, agenteId: "ag-vendas" },
        { fetch, agoraMs: AGORA },
      ),
    ).toMatchObject({ ok: false, erro: "agente_indisponivel" });
    expect(chamadas.some((c) => c.chave === LIGAR)).toBe(false);
  });
});

// ---------- o pedido fora das 24 h, pelo modelo (spec, seção 3, 24/11/2026) ----------

describe("o pedido de permissão: o texto do lead e o modelo fora das 24 h", () => {
  const WABA = "998877665544";
  const MODELO_ID = "546151681022936";
  const LER_MODELO = `GET https://graph.facebook.com/v26.0/${MODELO_ID}?fields=id%2Cname%2Clanguage%2Cstatus%2Ccategory%2Crejected_reason%2Ccomponents`;
  const MENSAGENS = `POST ${META}/messages`;
  const TEXTO_MODELO = "Podemos te ligar pelo WhatsApp para falar do seu pedido?";

  function comModelo(texto: string | null = null) {
    falso.parametrosExtra = {
      wabaId: WABA,
      ligacoesPermissao: {
        versao: 1,
        texto,
        modelo: {
          wabaId: WABA,
          id: MODELO_ID,
          nome: "pedido_permissao_ligacao",
          idioma: "pt_BR",
          texto: TEXTO_MODELO,
          enviadoEm: "2026-11-16T10:00:00.000Z",
          edicoes: [],
          revisao: 3,
        },
        atualizadoEm: "2026-11-16T10:00:00.000Z",
      },
    };
  }
  const permissaoGravada = () =>
    falso.parametrosExtra["ligacoesPermissao"] as {
      travas: { edicao: unknown; envios: unknown[] };
      modelo: { revisao: number };
    };
  function modeloNaMeta(o: Record<string, unknown> = {}): Resposta {
    return {
      status: 200,
      corpo: {
        id: MODELO_ID,
        name: "pedido_permissao_ligacao",
        language: "pt_BR",
        status: "APPROVED",
        category: "UTILITY",
        components: [{ type: "BODY", text: TEXTO_MODELO }, { type: "CALL_PERMISSION_REQUEST" }],
        ...o,
      },
    };
  }
  const foraDaJanela = () => {
    falso.conversa!.ultima_do_lead_em = new Date(AGORA - 30 * 3_600_000).toISOString();
  };

  describe("permissaoDeLigar", () => {
    it("dentro das 24 h: pede por mensagem, com o texto padrão do admin (sem ir ao modelo)", async () => {
      comModelo("Texto padrão do admin");
      const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
      const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({
        ok: true,
        estado: {
          motivo: "pedir",
          podePedir: true,
          pedidoPor: "mensagem",
          textoPedido: "Texto padrão do admin",
          modeloPedido: null,
        },
      });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
    });

    it("fora das 24 h com o modelo aprovado: pede pelo modelo, com o texto aprovado lido na Meta", async () => {
      comModelo("Texto padrão do admin (ainda em outro texto no modelo)");
      foraDaJanela();
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
      });
      const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({
        ok: true,
        estado: {
          motivo: "pedir",
          podePedir: true,
          dentroDaJanela: false,
          pedidoPor: "modelo",
          textoPedido: TEXTO_MODELO,
        },
      });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO, LER_MODELO]);
    });

    it("fora das 24 h com o modelo em análise, recusado ou sem modelo: fora_da_janela, com o porquê", async () => {
      foraDaJanela();
      comModelo();
      let { fetch } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta({ status: "PENDING" }),
      });
      let r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({
        ok: true,
        estado: {
          motivo: "fora_da_janela",
          podePedir: false,
          pedidoPor: null,
          modeloPedido: { estado: "em_analise", motivo: null },
        },
      });
      ({ fetch } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta({ status: "REJECTED", rejected_reason: "PROMOTIONAL" }),
      }));
      r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({
        estado: {
          modeloPedido: { estado: "recusado", motivo: "a Meta achou o texto promocional" },
        },
      });
      // sem modelo gravado (quem ativou antes): sem ir à Meta pelo modelo
      falso.parametrosExtra = { wabaId: WABA };
      const sem = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
      r = await permissaoDeLigarLogica(contexto(), pedido, { fetch: sem.fetch, agoraMs: AGORA });
      expect(r).toMatchObject({ estado: { modeloPedido: { estado: "sem_modelo" } } });
      expect(sem.chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
      // sem o ID da conta
      falso.parametrosExtra = {};
      ({ fetch } = rede({ [PERMISSAO]: permissao("no_permission", false, true) }));
      r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({ estado: { modeloPedido: { estado: "sem_waba" } } });
    });

    it("fora das 24 h com o modelo aprovado e o limite de pedidos da Meta: limite_de_pedidos", async () => {
      comModelo();
      foraDaJanela();
      const { fetch } = rede({
        [PERMISSAO]: permissao("no_permission", false, false),
        [LER_MODELO]: modeloNaMeta(),
      });
      const r = await permissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({
        ok: true,
        estado: { motivo: "limite_de_pedidos", podePedir: false, pedidoPor: null },
      });
    });
  });

  describe("pedirPermissaoDeLigar", () => {
    it("o modo teste liga durante a renovação da trava (a última gravação): a conferência vem depois, e nada sai", async () => {
      // spec, seção 6: a leitura do modo sai junto com a leitura final
      comModelo();
      foraDaJanela();
      // a 1ª gravação da conexão depois da reserva é a renovação da trava
      falso.aoReservar = () => {
        falso.depoisDeGravarPedido = () => {
          falso.atende = false;
        };
      };
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.MT" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-mt4" },
      );
      expect(r).toMatchObject({ ok: false, erro: "fora_do_teste" });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO, LER_MODELO]);
      // a reserva desfeita pelo caminho de sempre
      expect(falso.rpcs.map((x) => x.nome)).toEqual([
        "ligacao_permissao_registrar_destino",
        "ligacao_permissao_confirmar",
      ]);
    });

    it("fora das 24 h: manda o modelo aprovado e registra no chat o texto aprovado (o mesmo fluxo da reserva)", async () => {
      comModelo("Outro texto padrão");
      foraDaJanela();
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.MODELO1" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-2" },
      );
      expect(r).toMatchObject({
        ok: true,
        estado: { motivo: "aguardando_lead", podePedir: false, pedidoPor: null },
      });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO, LER_MODELO, MENSAGENS]);
      expect(chamadas[2]!.corpo).toEqual({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: "5511988887777",
        type: "template",
        template: {
          name: "pedido_permissao_ligacao",
          language: { policy: "deterministic", code: "pt_BR" },
        },
      });
      expect(falso.rpcs).toEqual([
        {
          nome: "ligacao_permissao_registrar_destino",
          args: expect.objectContaining({ p_wamid: "reserva:u-2", p_texto: TEXTO_MODELO }),
        },
        {
          nome: "ligacao_permissao_confirmar",
          args: { p_conexao: "cx-1", p_reserva: "reserva:u-2", p_wamid: "wamid.MODELO1" },
        },
      ]);
    });

    it("fora das 24 h, com o texto que a tela mostrou (o do modelo aprovado), sai e o chat registra o aprovado", async () => {
      comModelo();
      foraDaJanela();
      const { fetch } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.MODELO2" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: `  ${TEXTO_MODELO}  ` },
        { fetch, agoraMs: AGORA, novoId: () => "u-3" },
      );
      expect(r.ok).toBe(true);
      expect(falso.rpcs[0]!.args).toMatchObject({ p_texto: TEXTO_MODELO });
    });

    it("fora das 24 h com o modelo em análise: fora_da_janela, com o porquê, sem reservar nem mandar", async () => {
      comModelo();
      foraDaJanela();
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta({ status: "PENDING" }),
      });
      const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({ ok: false, erro: "fora_da_janela" });
      if (!r.ok) expect(r.mensagem).toContain("em análise");
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO, LER_MODELO]);
      expect(falso.rpcs).toEqual([]);
    });

    it("a janela fechou entre a leitura e o clique (via mensagem, agora modelo): pedido_mudou, nada sai", async () => {
      comModelo();
      foraDaJanela();
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "mensagem", texto: "Oi, Ana! Posso te ligar?" },
        { fetch, agoraMs: AGORA },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO, LER_MODELO]);
      expect(falso.rpcs).toEqual([]);
    });

    it("o lead escreveu entre a leitura e o clique (via modelo, agora mensagem): pedido_mudou", async () => {
      comModelo();
      const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo" },
        { fetch, agoraMs: AGORA },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas).toHaveLength(1);
      expect(falso.rpcs).toEqual([]);
    });

    it("fora das 24 h, a Meta recusa o modelo no envio (132001): nada saiu, a reserva vira falha", async () => {
      comModelo();
      foraDaJanela();
      const { fetch } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 400, corpo: { error: { code: 132001 } } },
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-4" },
      );
      expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
      if (!r.ok) expect(r.mensagem).toContain("modelo do pedido");
      expect(falso.rpcs.map((x) => [x.nome, (x.args as { p_wamid?: unknown }).p_wamid])).toEqual([
        ["ligacao_permissao_registrar_destino", "reserva:u-4"],
        ["ligacao_permissao_confirmar", null],
      ]);
    });

    it("fora das 24 h, a Meta não confirma o envio do modelo: o incerto de sempre (a reserva fica)", async () => {
      comModelo();
      foraDaJanela();
      const erros = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { fetch } = rede({
          [PERMISSAO]: permissao("no_permission", false, true),
          [LER_MODELO]: modeloNaMeta(),
          [MENSAGENS]: { status: 503, corpo: { error: { code: 2 } } },
        });
        const r = await pedirPermissaoDeLigarLogica(
          contexto(),
          { ...pedido, via: "modelo", texto: TEXTO_MODELO },
          { fetch, agoraMs: AGORA, novoId: () => "u-5" },
        );
        expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
        expect(falso.rpcs.map((x) => x.nome)).toEqual(["ligacao_permissao_registrar_destino"]);
      } finally {
        erros.mockRestore();
      }
    });

    it("dentro das 24 h, com o texto deste lead: a interativa e o chat levam esse texto (aparado)", async () => {
      comModelo("Texto padrão do admin");
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.LEAD1" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        {
          ...pedido,
          via: "mensagem",
          texto: "  Oi, Ana! Posso te ligar agora sobre o orçamento?  ",
        },
        { fetch, agoraMs: AGORA, novoId: () => "u-6" },
      );
      expect(r.ok).toBe(true);
      expect(chamadas[1]!.corpo).toMatchObject({
        type: "interactive",
        interactive: {
          type: "call_permission_request",
          body: { text: "Oi, Ana! Posso te ligar agora sobre o orçamento?" },
        },
      });
      expect(falso.rpcs[0]!.args).toMatchObject({
        p_texto: "Oi, Ana! Posso te ligar agora sobre o orçamento?",
      });
    });

    it("dentro das 24 h, sem o texto do lead: o texto padrão do admin", async () => {
      comModelo("Texto padrão do admin");
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.PADRAO" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
        fetch,
        agoraMs: AGORA,
        novoId: () => "u-7",
      });
      expect(r.ok).toBe(true);
      expect(chamadas[1]!.corpo).toMatchObject({
        interactive: { body: { text: "Texto padrão do admin" } },
      });
    });

    it("o texto do lead vazio ou com mais de 1.024 caracteres: texto_invalido, sem ir à Meta", async () => {
      for (const texto of ["   ", "x".repeat(1025)]) {
        const { fetch, chamadas } = rede({});
        const r = await pedirPermissaoDeLigarLogica(
          contexto(),
          { ...pedido, texto },
          { fetch, agoraMs: AGORA },
        );
        expect(r).toMatchObject({ ok: false, erro: "texto_invalido" });
        expect(chamadas).toHaveLength(0);
      }
      expect(falso.rpcs).toEqual([]);
    });
  });

  describe("revisão do Sol, PR #40", () => {
    it("achado 2: fora das 24 h, a tela mostrou outro texto do modelo: pedido_mudou, nada reservado nem enviado", async () => {
      comModelo();
      foraDaJanela();
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: "O texto aprovado de antes, que a janela mostrou" },
        { fetch, agoraMs: AGORA },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      if (!r.ok) expect(r.mensagem).toContain("O texto do modelo aprovado mudou");
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO, LER_MODELO]);
      expect(falso.rpcs).toEqual([]);
    });

    it("achado 2: com uma criação ou edição do modelo em andamento, o pedido pelo modelo não sai", async () => {
      comModelo();
      foraDaJanela();
      (falso.parametrosExtra["ligacoesPermissao"] as Record<string, unknown>)["travas"] = {
        edicao: { dono: "sincronia-1", ate: new Date(AGORA + 60_000).toISOString() },
        envios: [],
      };
      const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, esperar: async () => {} },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      if (!r.ok) expect(r.mensagem).toContain("sendo mexido agora");
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
      expect(falso.rpcs).toEqual([]);
    });

    it("achado 2: o envio pelo modelo segura a trava da leitura até depois do POST, e a solta no fim", async () => {
      comModelo();
      foraDaJanela();
      const travasNoEnvio: number[] = [];
      const base = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.T1" }] } },
      });
      const fetch: typeof base.fetch = async (url, init) => {
        if (String(url).endsWith("/messages")) {
          travasNoEnvio.push(permissaoGravada().travas.envios.length);
        }
        return base.fetch(url, init);
      };
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-8" },
      );
      expect(r.ok).toBe(true);
      expect(travasNoEnvio).toEqual([1]);
      expect(permissaoGravada().travas).toEqual({ edicao: null, envios: [] });
    });

    it("achado 2: a revisão do modelo mudou durante o envio (a trava venceu): o log avisa", async () => {
      comModelo();
      foraDaJanela();
      const base = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.T2" }] } },
      });
      const fetch: typeof base.fetch = async (url, init) => {
        // uma edição que entrou depois da trava vencida
        if (String(url).endsWith("/messages")) permissaoGravada().modelo.revisao = 4;
        return base.fetch(url, init);
      };
      const erros = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const r = await pedirPermissaoDeLigarLogica(
          contexto(),
          { ...pedido, via: "modelo", texto: TEXTO_MODELO },
          { fetch, agoraMs: AGORA, novoId: () => "u-9" },
        );
        expect(r.ok).toBe(true);
        expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_modelo_mudou_no_envio");
      } finally {
        erros.mockRestore();
      }
    });

    it("achado 8: a janela de 24 h fecha durante a requisição, antes da reserva: pedido_mudou, nada reservado", async () => {
      comModelo();
      // dentro da janela na leitura (por 1 s)
      falso.conversa!.ultima_do_lead_em = new Date(AGORA - 24 * 3_600_000 + 1000).toISOString();
      const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "mensagem", texto: "Posso te ligar?" },
        { fetch, agoraMs: AGORA, relogio: () => AGORA + 5_000 },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      if (!r.ok) expect(r.mensagem).toContain("fechou");
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
      expect(falso.rpcs).toEqual([]);
    });

    it("achado 8: a janela fecha entre a reserva e o envio: a reserva vira falha e nada vai à Meta", async () => {
      comModelo();
      falso.conversa!.ultima_do_lead_em = new Date(AGORA - 24 * 3_600_000 + 1000).toISOString();
      const horas = [AGORA, AGORA + 5_000];
      const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "mensagem", texto: "Posso te ligar?" },
        {
          fetch,
          agoraMs: AGORA,
          relogio: () => horas.shift() ?? AGORA + 5_000,
          novoId: () => "u-10",
        },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
      expect(falso.rpcs.map((x) => [x.nome, (x.args as { p_wamid?: unknown }).p_wamid])).toEqual([
        ["ligacao_permissao_registrar_destino", "reserva:u-10"],
        ["ligacao_permissao_confirmar", null],
      ]);
    });
  });

  describe("reconferência do Sol, PR #40", () => {
    it("item 1: a trava do envio venceu antes do POST (a reserva demorou): a reserva vira falha, nada sai, pedido_mudou", async () => {
      comModelo();
      foraDaJanela();
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
      });
      // a trava vale 60 s desde a leitura; perto do envio, já se passaram 61 s
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, relogio: () => AGORA + 61_000, novoId: () => "u-20" },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO, LER_MODELO]);
      expect(falso.rpcs.map((x) => [x.nome, (x.args as { p_wamid?: unknown }).p_wamid])).toEqual([
        ["ligacao_permissao_registrar_destino", "reserva:u-20"],
        ["ligacao_permissao_confirmar", null],
      ]);
    });

    it("item 1: a revisão do modelo mudou entre a leitura e o POST (outra instância editou): nada sai", async () => {
      comModelo();
      foraDaJanela();
      falso.aoReservar = () => {
        permissaoGravada().modelo.revisao = 4;
      };
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-21" },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO, LER_MODELO]);
      expect(falso.rpcs.map((x) => x.nome)).toEqual([
        "ligacao_permissao_registrar_destino",
        "ligacao_permissao_confirmar",
      ]);
    });

    it("item 1: a trava não é mais desta requisição (outra a tomou depois de vencer): nada sai", async () => {
      comModelo();
      foraDaJanela();
      falso.aoReservar = () => {
        permissaoGravada().travas = {
          edicao: { dono: "outra-instancia", ate: new Date(AGORA + 150_000).toISOString() },
          envios: [],
        };
      };
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-22" },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
    });

    it("item 1: com a trava em dia, ela é renovada antes do POST (sobra o prazo da chamada inteira)", async () => {
      comModelo();
      foraDaJanela();
      let ateNoEnvio = 0;
      const base = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.R1" }] } },
      });
      const fetch: typeof base.fetch = async (url, init) => {
        if (String(url).endsWith("/messages")) {
          const t = permissaoGravada().travas.envios[0] as { ate: string };
          ateNoEnvio = Date.parse(t.ate);
        }
        return base.fetch(url, init);
      };
      // 50 s depois da leitura: a trava (60 s) teria só 10 s, menos que o prazo da Meta com folga
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, relogio: () => AGORA + 50_000, novoId: () => "u-23" },
      );
      expect(r.ok).toBe(true);
      // a trava renovada cobre o prazo da chamada à Meta (10 s) com a folga (5 s)
      expect(ateNoEnvio).toBeGreaterThanOrEqual(AGORA + 50_000 + 15_000);
    });

    it("item 2: fora das 24 h, o contrato antigo (só a conversa) não manda o modelo: pede para confirmar", async () => {
      comModelo();
      foraDaJanela();
      for (const corpo of [pedido, { ...pedido, via: "modelo" as const }]) {
        falso.rpcs = [];
        const { fetch, chamadas } = rede({
          [PERMISSAO]: permissao("no_permission", false, true),
          [LER_MODELO]: modeloNaMeta(),
        });
        const r = await pedirPermissaoDeLigarLogica(contexto(), corpo, { fetch, agoraMs: AGORA });
        expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
        if (!r.ok) expect(r.mensagem).toContain("Confira o texto");
        expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO, LER_MODELO]);
        expect(falso.rpcs).toEqual([]);
      }
    });

    it("item 2: dentro das 24 h, o contrato antigo da interativa continua (só a conversa)", async () => {
      comModelo("Texto padrão do admin");
      const { fetch } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.ANTIGO" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
        fetch,
        agoraMs: AGORA,
        novoId: () => "u-24",
      });
      expect(r.ok).toBe(true);
    });
  });

  describe("3ª conferência do Sol, PR #40", () => {
    /** O relógio do teste e a gravação de número `n` que demora `ms` para responder. */
    function relogioCom(n: number, ms: number) {
      let agora = AGORA;
      let gravacoes = 0;
      falso.depoisDeGravarPedido = () => {
        gravacoes += 1;
        if (gravacoes === n) agora += ms;
      };
      return () => agora;
    }

    it.each([
      ["61 s: a trava já venceu quando a resposta chega", 61_000],
      ["55 s: sobram 5 s de trava, menos que o prazo da Meta com folga", 55_000],
    ])(
      "item 1: a renovação da trava demora %s; nada sai e a reserva vira falha",
      async (_n, atraso) => {
        comModelo();
        foraDaJanela();
        // as gravações: 1, pegar a trava; 2, renová-la antes do POST
        const relogio = relogioCom(2, atraso);
        const { fetch, chamadas } = rede({
          [PERMISSAO]: permissao("no_permission", false, true),
          [LER_MODELO]: modeloNaMeta(),
        });
        const r = await pedirPermissaoDeLigarLogica(
          contexto(),
          { ...pedido, via: "modelo", texto: TEXTO_MODELO },
          { fetch, agoraMs: AGORA, relogio, novoId: () => "u-30" },
        );
        expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
        expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
        expect(falso.rpcs.map((x) => [x.nome, (x.args as { p_wamid?: unknown }).p_wamid])).toEqual([
          ["ligacao_permissao_registrar_destino", "reserva:u-30"],
          ["ligacao_permissao_confirmar", null],
        ]);
      },
    );

    it("item 1: a renovação demora 30 s, e sobram 30 s (mais que o prazo da Meta com folga): sai", async () => {
      comModelo();
      foraDaJanela();
      const relogio = relogioCom(2, 30_000);
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.M30" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, relogio, novoId: () => "u-31" },
      );
      expect(r.ok).toBe(true);
      expect(chamadas.map((c) => c.chave)).toContain(MENSAGENS);
    });

    it("item 3: o lead escreve durante a reserva (a janela reabre): a via mudou, a reserva vira falha e o modelo não sai", async () => {
      comModelo();
      foraDaJanela();
      falso.aoReservar = () => {
        falso.conversa!.ultima_do_lead_em = new Date(AGORA - 60_000).toISOString();
      };
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-32" },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
      expect(falso.rpcs.map((x) => [x.nome, (x.args as { p_wamid?: unknown }).p_wamid])).toEqual([
        ["ligacao_permissao_registrar_destino", "reserva:u-32"],
        ["ligacao_permissao_confirmar", null],
      ]);
    });

    it("item 3: o lead escreve antes da reserva (durante a leitura do modelo): pedido_mudou, nada reservado", async () => {
      comModelo();
      foraDaJanela();
      const base = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
      });
      const fetch: typeof base.fetch = async (url, init) => {
        if (String(url).includes("fields=")) {
          falso.conversa!.ultima_do_lead_em = new Date(AGORA - 60_000).toISOString();
        }
        return base.fetch(url, init);
      };
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-33" },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(falso.rpcs).toEqual([]);
    });
  });

  describe("6ª conferência do Sol, PR #40: a leitura final, o status e a falha de leitura", () => {
    const ERRO_BANCO = { code: "57014", message: "canceling statement due to statement timeout" };
    /** Uma volta no laço de eventos: a outra leitura, se houver, responde antes. */
    const umaVolta = () => new Promise<void>((ok) => setTimeout(ok, 0));
    const trocarONumero = () => {
      falso.conexaoAtivaNoBanco = false;
      falso.versaoConexao += 1;
    };
    const rpcs = () => falso.rpcs.map((x) => [x.nome, (x.args as { p_wamid?: unknown }).p_wamid]);
    const reservaQueVirouFalha = (id: string) => [
      ["ligacao_permissao_registrar_destino", `reserva:${id}`],
      ["ligacao_permissao_confirmar", null],
    ];
    const respostas = () => ({
      [PERMISSAO]: permissao("no_permission", false, true),
      [LER_MODELO]: modeloNaMeta(),
      [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.ANTIGA" }] } },
    });

    for (const via of ["mensagem", "modelo"] as const) {
      it(`item 1 (${via}): a leitura da conversa atrasa e o número é trocado depois que a da conexão voltou: nada sai`, async () => {
        if (via === "modelo") {
          comModelo();
          foraDaJanela();
        }
        falso.leituraFinal.conversa = async () => {
          await umaVolta();
          trocarONumero();
        };
        const { fetch, chamadas } = rede(respostas());
        const r = await pedirPermissaoDeLigarLogica(
          contexto(),
          via === "modelo" ? { ...pedido, via, texto: TEXTO_MODELO } : pedido,
          { fetch, agoraMs: AGORA, novoId: () => "u-60" },
        );
        expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
        expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
        expect(rpcs()).toEqual(reservaQueVirouFalha("u-60"));
      });
    }

    it("item 1: a leitura da conexão atrasa e o lead escreve no meio: o modelo, que pode ser cobrado, não sai", async () => {
      comModelo();
      foraDaJanela();
      falso.leituraFinal.conexao = async () => {
        await umaVolta();
        falso.conversa!.ultima_do_lead_em = new Date(AGORA - 60_000).toISOString();
      };
      const { fetch, chamadas } = rede(respostas());
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-61" },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
      expect(rpcs()).toEqual(reservaQueVirouFalha("u-61"));
    });

    it("item 1: a janela fecha enquanto a leitura final espera: a interativa não é tentada", async () => {
      let agora = AGORA;
      // a janela fecha 30 s depois de AGORA
      falso.conversa!.ultima_do_lead_em = new Date(AGORA - 24 * 3_600_000 + 30_000).toISOString();
      falso.leituraFinal.conexao = async () => {
        await umaVolta();
        agora += 60_000;
      };
      const { fetch, chamadas } = rede(respostas());
      const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
        fetch,
        agoraMs: AGORA,
        relogio: () => agora,
        novoId: () => "u-62",
      });
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
      expect(rpcs()).toEqual(reservaQueVirouFalha("u-62"));
    });

    it("item 2: dentro das 24 h, com o status erro gravado e a Meta respondendo, a interativa sai e confirma, como na main", async () => {
      falso.statusNoBanco = "erro";
      const { fetch, chamadas } = rede(respostas());
      const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
        fetch,
        agoraMs: AGORA,
        novoId: () => "u-63",
      });
      expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
      expect(chamadas.map((c) => c.chave)).toContain(MENSAGENS);
      expect(rpcs()).toEqual([
        ["ligacao_permissao_registrar_destino", "reserva:u-63"],
        ["ligacao_permissao_confirmar", "wamid.ANTIGA"],
      ]);
    });

    it("item 2: dentro das 24 h, o WABA removido durante a reserva não segura a interativa (ele só conta no modelo)", async () => {
      falso.parametrosExtra = { wabaId: WABA };
      falso.aoReservar = () => {
        falso.parametrosExtra = {};
        falso.versaoConexao += 1;
      };
      const { fetch, chamadas } = rede(respostas());
      const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
        fetch,
        agoraMs: AGORA,
        novoId: () => "u-64",
      });
      expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
      expect(chamadas.map((c) => c.chave)).toContain(MENSAGENS);
    });

    it("item 3 (modelo): a leitura final falha: erro_ao_ler (não pedido_mudou), nada sai, e a reserva vira falha", async () => {
      comModelo();
      foraDaJanela();
      falso.leituraFinalFalha = "erro";
      const { fetch, chamadas } = rede(respostas());
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-65" },
      );
      expect(r).toMatchObject({ ok: false, erro: "erro_ao_ler" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
      expect(rpcs()).toEqual(reservaQueVirouFalha("u-65"));
    });

    it("item 3 (modelo): a marca de falha que não grava na hora é tentada de novo em segundo plano", async () => {
      comModelo();
      foraDaJanela();
      falso.leituraFinalFalha = "erro";
      falso.rpcErroDe["ligacao_permissao_confirmar"] = ERRO_BANCO;
      const erros = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        let esperas = 0;
        const { fetch, chamadas } = rede(respostas());
        const r = await pedirPermissaoDeLigarLogica(
          contexto(),
          { ...pedido, via: "modelo", texto: TEXTO_MODELO },
          {
            fetch,
            agoraMs: AGORA,
            novoId: () => "u-66",
            // a 1ª tentativa em segundo plano passa
            esperar: async () => {
              esperas += 1;
              if (esperas === ESPERAS_GRAVAR_PEDIDO_MS.length) {
                falso.rpcErroDe["ligacao_permissao_confirmar"] = null;
              }
            },
          },
        );
        expect(r).toMatchObject({ ok: false, erro: "erro_ao_ler" });
        expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
        await vi.waitFor(() =>
          expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_falha_marcada_depois"),
        );
        const marcas = falso.rpcs.filter((x) => x.nome === "ligacao_permissao_confirmar");
        // as da hora (uma por item de ESPERAS_GRAVAR_PEDIDO_MS) e a 1ª em segundo plano, que passa
        expect(marcas).toHaveLength(ESPERAS_GRAVAR_PEDIDO_MS.length + 1);
        expect(marcas.every((x) => (x.args as { p_wamid: unknown }).p_wamid === null)).toBe(true);
      } finally {
        erros.mockRestore();
      }
    });
  });

  describe("8ª conferência do Sol, PR #40: as releituras com prazo", () => {
    const rpcs = () => falso.rpcs.map((x) => [x.nome, (x.args as { p_wamid?: unknown }).p_wamid]);
    const respostas = () => ({
      [PERMISSAO]: permissao("no_permission", false, true),
      [LER_MODELO]: modeloNaMeta(),
      [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.P8" }] } },
    });
    // as leituras da conversa: 1, a do lerBase; 2, a de antes da reserva; 3, a final (pela reserva)
    for (const [qual, n, log] of [
      ["de antes da reserva", 2, "antes_da_reserva"],
      ["final", 3, "final"],
    ] as const) {
      it(`dentro das 24 h, a releitura ${qual} sem resposta é abortada no prazo, e a interativa sai e confirma`, async () => {
        falso.leituraSemResposta = n;
        const erros = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
          const { fetch, chamadas } = rede(respostas());
          const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
            fetch,
            agoraMs: AGORA,
            novoId: () => "u-80",
            prazoReleituraMs: 30,
          });
          expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
          expect(chamadas.map((c) => c.chave)).toContain(MENSAGENS);
          expect(rpcs()).toEqual([
            ["ligacao_permissao_registrar_destino", "reserva:u-80"],
            ["ligacao_permissao_confirmar", "wamid.P8"],
          ]);
          expect(falso.abortadas).toBe(1);
          expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_sem_releitura", log);
        } finally {
          erros.mockRestore();
        }
      });
    }

    it("o prazo padrão das releituras (PRAZO_RELEITURA_MS, 2 s) vale sem a opção", async () => {
      expect(PRAZO_RELEITURA_MS).toBe(2_000);
      falso.leituraSemResposta = 3;
      const erros = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { fetch, chamadas } = rede(respostas());
        const inicio = Date.now();
        const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
          fetch,
          agoraMs: AGORA,
          novoId: () => "u-81",
        });
        const levou = Date.now() - inicio;
        expect(r).toMatchObject({ ok: true });
        expect(chamadas.map((c) => c.chave)).toContain(MENSAGENS);
        expect(levou).toBeGreaterThanOrEqual(PRAZO_RELEITURA_MS - 50);
        expect(levou).toBeLessThan(PRAZO_RELEITURA_MS + 1_500);
      } finally {
        erros.mockRestore();
      }
    }, 10_000);

    it("fora das 24 h, a releitura final sem resposta: abortada no prazo, erro_ao_ler, nada sai, e a reserva vira falha", async () => {
      comModelo();
      foraDaJanela();
      falso.leituraSemResposta = 3;
      const { fetch, chamadas } = rede(respostas());
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-82", prazoReleituraMs: 30 },
      );
      expect(r).toMatchObject({ ok: false, erro: "erro_ao_ler" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
      expect(rpcs()).toEqual([
        ["ligacao_permissao_registrar_destino", "reserva:u-82"],
        ["ligacao_permissao_confirmar", null],
      ]);
      expect(falso.abortadas).toBe(1);
    });

    it("fora das 24 h, a releitura de antes da reserva sem resposta: abortada no prazo, erro_ao_ler, sem reservar", async () => {
      comModelo();
      foraDaJanela();
      falso.leituraSemResposta = 2;
      const { fetch, chamadas } = rede(respostas());
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-83", prazoReleituraMs: 30 },
      );
      expect(r).toMatchObject({ ok: false, erro: "erro_ao_ler" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
      expect(falso.rpcs).toEqual([]);
      expect(falso.abortadas).toBe(1);
    });
  });

  describe("7ª conferência do Sol, PR #40: a falha de leitura dentro das 24 h segue como a main", () => {
    const rpcs = () => falso.rpcs.map((x) => [x.nome, (x.args as { p_wamid?: unknown }).p_wamid]);
    const respostas = () => ({
      [PERMISSAO]: permissao("no_permission", false, true),
      [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.P7" }] } },
    });
    const confirmado = (id: string) => [
      ["ligacao_permissao_registrar_destino", `reserva:${id}`],
      ["ligacao_permissao_confirmar", "wamid.P7"],
    ];

    for (const forma of ["erro", "vazia", "excecao"] as const) {
      it(`a leitura final falha (${forma}): a interativa sai com o que foi lido antes e confirma o WAMID`, async () => {
        falso.leituraFinalFalha = forma;
        const erros = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
          const { fetch, chamadas } = rede(respostas());
          const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
            fetch,
            agoraMs: AGORA,
            novoId: () => "u-70",
          });
          expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
          expect(chamadas.map((c) => c.chave)).toContain(MENSAGENS);
          expect(rpcs()).toEqual(confirmado("u-70"));
          expect(erros).toHaveBeenCalledWith("ligacao_saida_pedido_sem_releitura", "final");
        } finally {
          erros.mockRestore();
        }
      });
    }

    it("a releitura da conversa antes da reserva falha: a interativa sai, como na main", async () => {
      // as leituras da conversa: 1, a do lerBase; 2, a de antes da reserva
      falso.falhaNaLeituraDaConversa = 2;
      const erros = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { fetch, chamadas } = rede(respostas());
        const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
          fetch,
          agoraMs: AGORA,
          novoId: () => "u-71",
        });
        expect(r).toMatchObject({ ok: true, estado: { motivo: "aguardando_lead" } });
        expect(chamadas.map((c) => c.chave)).toContain(MENSAGENS);
        expect(rpcs()).toEqual(confirmado("u-71"));
        expect(erros).toHaveBeenCalledWith(
          "ligacao_saida_pedido_sem_releitura",
          "antes_da_reserva",
        );
      } finally {
        erros.mockRestore();
      }
    });

    it("fora das 24 h, a releitura da conversa antes da reserva falha: erro_ao_ler, sem reservar nem mandar", async () => {
      comModelo();
      foraDaJanela();
      falso.falhaNaLeituraDaConversa = 2;
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-72" },
      );
      expect(r).toMatchObject({ ok: false, erro: "erro_ao_ler" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
      expect(falso.rpcs).toEqual([]);
    });
  });

  describe("5ª conferência do Sol, PR #40: a conexão trocada no meio do pedido", () => {
    /** A troca de número: a conexão antiga fica desativada e sem os segredos, ainda "conectada". */
    const trocarONumero = () => {
      falso.conexaoAtivaNoBanco = false;
      falso.versaoConexao += 1;
    };
    /** O conserto que apaga o ID da conta (WABA) da conexão. */
    const tirarOWaba = () => {
      const { wabaId: _w, ...resto } = falso.parametrosExtra;
      falso.parametrosExtra = resto;
      falso.versaoConexao += 1;
    };
    const reservaQueVirouFalha = (id: string) => [
      ["ligacao_permissao_registrar_destino", `reserva:${id}`],
      ["ligacao_permissao_confirmar", null],
    ];
    const rpcs = () => falso.rpcs.map((x) => [x.nome, (x.args as { p_wamid?: unknown }).p_wamid]);

    for (const [caso, mudar] of [
      ["a troca de número", trocarONumero],
      ["a remoção do WABA", tirarOWaba],
    ] as const) {
      it(`${caso} durante a reserva: a renovação da trava recusa, nada vai à Meta, e a reserva vira falha`, async () => {
        comModelo();
        foraDaJanela();
        falso.aoReservar = mudar;
        const { fetch, chamadas } = rede({
          [PERMISSAO]: permissao("no_permission", false, true),
          [LER_MODELO]: modeloNaMeta(),
          [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.ANTIGA" }] } },
        });
        const r = await pedirPermissaoDeLigarLogica(
          contexto(),
          { ...pedido, via: "modelo", texto: TEXTO_MODELO },
          { fetch, agoraMs: AGORA, novoId: () => "u-50" },
        );
        expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
        expect((r as { mensagem: string }).mensagem).toContain("A conexão do WhatsApp mudou");
        expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
        expect(rpcs()).toEqual(reservaQueVirouFalha("u-50"));
      });
    }

    it("a troca de número logo depois da renovação: a leitura final (a conversa e a conexão juntas) pega, e nada sai", async () => {
      comModelo();
      foraDaJanela();
      let gravacoes = 0;
      // as gravações: 1, pegar a trava; 2, renová-la antes do POST
      falso.depoisDeGravarPedido = () => {
        gravacoes += 1;
        if (gravacoes === 2) trocarONumero();
      };
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.ANTIGA" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-51" },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
      expect(rpcs()).toEqual(reservaQueVirouFalha("u-51"));
    });

    it("a conexão já desativada antes da trava: nada é reservado nem enviado", async () => {
      comModelo();
      foraDaJanela();
      trocarONumero();
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-52" },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
      expect(falso.rpcs).toEqual([]);
    });

    it("dentro das 24 h, a troca de número durante a reserva: a interativa não sai pelo número antigo", async () => {
      falso.aoReservar = trocarONumero;
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.ANTIGA" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
        fetch,
        agoraMs: AGORA,
        novoId: () => "u-53",
      });
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
      expect(rpcs()).toEqual(reservaQueVirouFalha("u-53"));
    });
  });

  describe("4ª conferência do Sol, PR #40", () => {
    it("item 1: o lead escreve durante a renovação da trava: a conversa é relida depois dela, e o modelo não sai", async () => {
      comModelo();
      foraDaJanela();
      let gravacoes = 0;
      // as gravações: 1, pegar a trava; 2, renová-la antes do POST
      falso.depoisDeGravarPedido = () => {
        gravacoes += 1;
        if (gravacoes === 2) {
          falso.conversa!.ultima_do_lead_em = new Date(AGORA - 60_000).toISOString();
        }
      };
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.NAO" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-40" },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
      expect(falso.rpcs.map((x) => [x.nome, (x.args as { p_wamid?: unknown }).p_wamid])).toEqual([
        ["ligacao_permissao_registrar_destino", "reserva:u-40"],
        ["ligacao_permissao_confirmar", null],
      ]);
    });

    it("item 1: a folga da trava é medida de novo logo antes do POST, depois da última releitura da conversa", async () => {
      comModelo();
      foraDaJanela();
      let agora = AGORA;
      // as leituras da conversa: 1, a do lerBase; 2, antes da reserva; 3, antes do POST (que demora 50 s)
      falso.aoLerConversa = (n) => {
        if (n === 3) agora += 50_000;
      };
      const { fetch, chamadas } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.NAO" }] } },
      });
      const r = await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, relogio: () => agora, novoId: () => "u-41" },
      );
      expect(r).toMatchObject({ ok: false, erro: "pedido_mudou" });
      expect(chamadas.map((c) => c.chave)).not.toContain(MENSAGENS);
    });

    it("item 3: o envio pelo modelo fica incerto (503): a trava fica até vencer, e uma edição não começa no meio", async () => {
      comModelo();
      foraDaJanela();
      const erros = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { fetch } = rede({
          [PERMISSAO]: permissao("no_permission", false, true),
          [LER_MODELO]: modeloNaMeta(),
          [MENSAGENS]: { status: 503, corpo: { error: { code: 2 } } },
        });
        const r = await pedirPermissaoDeLigarLogica(
          contexto(),
          { ...pedido, via: "modelo", texto: TEXTO_MODELO },
          { fetch, agoraMs: AGORA, novoId: () => "u-42" },
        );
        expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
        expect(permissaoGravada().travas.envios).toHaveLength(1);
        // a edição do modelo espera a trava vencer: antes, ela não começa; depois, começa
        const semEsperar = async () => undefined;
        const alvo = { id: "cx-1", usada: { wabaId: WABA, phoneId: "106540352242922" } };
        const antes = await pegarTrava(alvo, "edicao", "edicao-1", AGORA + 30_000, semEsperar, 1);
        expect(antes).toMatchObject({ ok: false, ocupada: true });
        const depois = await pegarTrava(alvo, "edicao", "edicao-1", AGORA + 61_000, semEsperar, 1);
        expect(depois.ok).toBe(true);
      } finally {
        erros.mockRestore();
      }
    });

    it("item 3: o envio que a Meta recusou (nada saiu) solta a trava na hora", async () => {
      comModelo();
      foraDaJanela();
      const { fetch } = rede({
        [PERMISSAO]: permissao("no_permission", false, true),
        [LER_MODELO]: modeloNaMeta(),
        [MENSAGENS]: { status: 400, corpo: { error: { code: 132001 } } },
      });
      await pedirPermissaoDeLigarLogica(
        contexto(),
        { ...pedido, via: "modelo", texto: TEXTO_MODELO },
        { fetch, agoraMs: AGORA, novoId: () => "u-43" },
      );
      expect(permissaoGravada().travas.envios).toHaveLength(0);
    });
  });
});

// ---------- o modo teste (spec, seção 6) ----------

describe("o modo teste: quem está fora não recebe ligação nem pedido de permissão", () => {
  const META_MENSAGENS = `POST ${META}/messages`;

  it("o pedido: a reserva recusada no banco (fora_do_teste) não vai à Meta nem marca nada", async () => {
    falso.rpcErroDe = {
      ligacao_permissao_registrar_destino: { code: "P0001", message: "fora_do_teste" },
    };
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("no_permission", false, true) });
    const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
      fetch,
      agoraMs: AGORA,
      novoId: () => "u-mt1",
    });
    expect(r).toMatchObject({ ok: false, erro: "fora_do_teste" });
    expect(r.ok === false && r.mensagem).toMatch(/^Modo teste: este contato não está na lista/);
    expect(chamadas.map((c) => c.chave)).toEqual([PERMISSAO]);
    expect(falso.rpcs.map((x) => x.nome)).toEqual(["ligacao_permissao_registrar_destino"]);
  });

  it("o pedido: o contato saiu da lista depois da reserva (a conferência antes da Meta): a reserva vira falha e nada sai", async () => {
    falso.atende = false;
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("no_permission", false, true),
      [META_MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.MT" }] } },
    });
    const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
      fetch,
      agoraMs: AGORA,
      novoId: () => "u-mt2",
    });
    expect(r).toMatchObject({ ok: false, erro: "fora_do_teste" });
    expect(chamadas.some((c) => c.chave === META_MENSAGENS)).toBe(false);
    // a conferência depois da reserva, e a reserva desfeita pelo caminho de sempre
    expect(falso.atendeLidas).toEqual([["ligacao_permissao_registrar_destino"]]);
    expect(falso.rpcs.map((x) => [x.nome, x.args])).toEqual([
      [
        "ligacao_permissao_registrar_destino",
        expect.objectContaining({ p_wamid: "reserva:u-mt2" }),
      ],
      [
        "ligacao_permissao_confirmar",
        { p_conexao: "cx-1", p_reserva: "reserva:u-mt2", p_wamid: null },
      ],
    ]);
  });

  it("o pedido: sem conseguir ler o modo antes da Meta, a reserva vira falha e nada sai (erro_ao_ler)", async () => {
    falso.atende = "erro";
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("no_permission", false, true),
      [META_MENSAGENS]: { status: 200, corpo: { messages: [{ id: "wamid.MT" }] } },
    });
    const r = await pedirPermissaoDeLigarLogica(contexto(), pedido, {
      fetch,
      agoraMs: AGORA,
      novoId: () => "u-mt3",
    });
    expect(r).toMatchObject({ ok: false, erro: "erro_ao_ler" });
    expect(chamadas.some((c) => c.chave === META_MENSAGENS)).toBe(false);
    expect(falso.rpcs.map((x) => x.nome)).toEqual([
      "ligacao_permissao_registrar_destino",
      "ligacao_permissao_confirmar",
    ]);
  });

  it("a ligação: o banco recusa (fora_do_teste), sem ligar", async () => {
    falso.iniciar = {
      ligacao_id: null,
      id_externo: null,
      permitida: false,
      motivo: "fora_do_teste",
    };
    const { fetch, chamadas } = rede({ [PERMISSAO]: permissao("permanent", true, false) });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "fora_do_teste" });
    expect(chamadas.some((c) => c.chave === LIGAR)).toBe(false);
  });

  it("a ligação: o contato saiu da lista depois do registro (a conferência antes da ElevenLabs): a linha fecha como não completada e nada sai", async () => {
    falso.atende = false;
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_mt" } },
    });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "fora_do_teste" });
    expect(chamadas.some((c) => c.chave === LIGAR)).toBe(false);
    expect(falso.atendeLidas).toEqual([["ligacao_iniciar_saida"]]);
    expect(falso.encerradas).toEqual([{ id: "saida-lig-1", status: "nao_completada" }]);
  });

  it("a ligação: sem conseguir ler o modo antes da ElevenLabs, a linha fecha e nada sai (erro_ao_ler)", async () => {
    falso.atende = "erro";
    const { fetch, chamadas } = rede({
      [PERMISSAO]: permissao("permanent", true, false),
      [LIGAR]: { status: 200, corpo: { success: true, conversation_id: "conv_mt" } },
    });
    const r = await ligarParaLeadLogica(contexto(), pedido, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "erro_ao_ler" });
    expect(chamadas.some((c) => c.chave === LIGAR)).toBe(false);
    expect(falso.encerradas).toEqual([{ id: "saida-lig-1", status: "nao_completada" }]);
  });
});
