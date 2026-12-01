import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import {
  erroDoModoTeste,
  type EstadoModoTeste,
  type LinhaTeste,
  type ModoTesteDaConversa,
  type OperacaoModoTeste,
  type ResultadoModoTeste,
} from "../comum/modoTeste";
import { useExemplo, useExemploOpcional } from "../exemplo/ProvedorExemplo";
import {
  estadoModoTesteNoExemplo,
  foraDoTesteNoExemplo,
  linhaDoContato,
  ninaAtendeNoExemplo,
} from "../exemplo/modoTeste";
import { CHAVES, RAIZ_MODO_TESTE } from "./chaves";
import type { ClienteSupabase } from "./colunas";
import { SemLinhas } from "./erros";
import { paraLeitura, pronta } from "./leitura";
import { RELER_SEM_TEMPO_REAL_MS, repetirSoFalha } from "./leituras";
import { useClienteDados, useModoDados } from "./ProvedorDados";
import type { Leitura } from "./tipos";

// O modo teste na camada de dados (spec, seção 5): o interruptor e a lista
// (configuracao.modo_teste, modo_teste_desde e numeros_teste, que todo membro lê), as conversas de
// quem está fora (modo_teste_fora, numa leitura só, sem refazer a regra no app), o estado de uma
// conversa (modo_teste_da_conversa) e as ações do admin, por RPC (numero_teste_incluir e as outras:
// cada uma faz a troca de estado no banco, na mesma transação). Nenhuma das tabelas está no tempo
// real: a leitura relê a cada 60 s e no foco, e as ações relêem tudo do modo teste. No modo exemplo,
// a mesma regra em memória (exemplo/modoTeste.ts).

const VALE_MS = 15_000;
/** O modo_teste_fora aceita até 500 conversas por leitura. */
const LOTE_FORA = 500;

/** A raiz das leituras do modo teste (o estado, as de fora e a de cada conversa). */
const RAIZ = RAIZ_MODO_TESTE;

type LinhaBanco = {
  id: string;
  numero: string | null;
  nome: string | null;
  contato_id: string | null;
  criado_em: string;
  contatos: { nome: string | null; nome_whatsapp: string | null } | null;
};

export function opcoesModoTeste(cliente: ClienteSupabase) {
  return queryOptions({
    queryKey: [...RAIZ, "estado"] as const,
    queryFn: async (): Promise<EstadoModoTeste> => {
      const [cf, lista] = await Promise.all([
        cliente
          .from("configuracao")
          .select("modo_teste, modo_teste_desde")
          .eq("id", 1)
          .maybeSingle(),
        cliente
          .from("numeros_teste")
          .select("id, numero, nome, contato_id, criado_em, contatos(nome, nome_whatsapp)")
          .order("criado_em", { ascending: true })
          .order("id", { ascending: true }),
      ]);
      if (cf.error) throw cf.error;
      if (!cf.data) throw new SemLinhas("configuracao");
      if (lista.error) throw lista.error;
      const numeros = ((lista.data ?? []) as unknown as LinhaBanco[]).map((l): LinhaTeste => ({
        id: l.id,
        numero: l.numero,
        nome: l.nome,
        contato_id: l.contato_id,
        criado_em: l.criado_em,
        contatoNome: l.contatos
          ? l.contatos.nome?.trim() || l.contatos.nome_whatsapp?.trim() || null
          : null,
      }));
      return {
        ligado: cf.data.modo_teste === true,
        desde: cf.data.modo_teste_desde ?? null,
        numeros,
      };
    },
    staleTime: VALE_MS,
    retry: repetirSoFalha,
    refetchInterval: RELER_SEM_TEMPO_REAL_MS,
  });
}

/** As ações do admin (o resultado já traduzido; nunca lança). */
export interface AcoesModoTeste {
  definir(ligado: boolean): Promise<ResultadoModoTeste>;
  incluir(numero: string, nome: string | null): Promise<ResultadoModoTeste>;
  incluirContato(contatoId: string, nome?: string | null): Promise<ResultadoModoTeste>;
  remover(id: string): Promise<ResultadoModoTeste>;
  removerContato(contatoId: string): Promise<ResultadoModoTeste>;
}

export interface DadosModoTeste {
  leitura: Leitura<EstadoModoTeste>;
  acoes: AcoesModoTeste;
}

function exigirCliente(cliente: ClienteSupabase | null): ClienteSupabase {
  if (!cliente)
    throw new Error("O modo teste no banco precisa do cliente do Supabase (ProvedorDados).");
  return cliente;
}

/** Uma ação no banco, pela RPC da operação. */
async function operarNoBanco(
  cliente: ClienteSupabase,
  op: OperacaoModoTeste,
): Promise<ResultadoModoTeste> {
  try {
    const { error } =
      op.tipo === "definir"
        ? await cliente.rpc("modo_teste_definir", { p_ligado: op.ligado })
        : op.tipo === "incluir"
          ? await cliente.rpc("numero_teste_incluir", {
              p_numero: op.numero,
              p_nome: op.nome as string,
            })
          : op.tipo === "incluirContato"
            ? await cliente.rpc("numero_teste_incluir_contato", {
                p_contato: op.contatoId,
                p_nome: (op.nome ?? null) as string,
              })
            : op.tipo === "remover"
              ? await cliente.rpc("numero_teste_remover", { p_id: op.id })
              : await cliente.rpc("numero_teste_remover_contato", { p_contato: op.contatoId });
    return error ? { ok: false, ...erroDoModoTeste(error) } : { ok: true };
  } catch (e) {
    return { ok: false, ...erroDoModoTeste(e) };
  }
}

function acoesDe(operar: (op: OperacaoModoTeste) => Promise<ResultadoModoTeste>): AcoesModoTeste {
  return {
    definir: (ligado) => operar({ tipo: "definir", ligado }),
    incluir: (numero, nome) => operar({ tipo: "incluir", numero, nome }),
    incluirContato: (contatoId, nome) =>
      operar({ tipo: "incluirContato", contatoId, nome: nome ?? null }),
    remover: (id) => operar({ tipo: "remover", id }),
    removerContato: (contatoId) => operar({ tipo: "removerContato", contatoId }),
  };
}

/* ---------- o modo banco ---------- */

function useModoTesteBanco(): DadosModoTeste {
  const cliente = exigirCliente(useClienteDados());
  const qc = useQueryClient();
  const leitura = paraLeitura(useQuery(opcoesModoTeste(cliente)));
  const operar = useCallback(
    async (op: OperacaoModoTeste) => {
      const r = await operarNoBanco(cliente, op);
      // a troca de estado mexe na fila, nas rodadas e nos retornos de quem está fora: relê tudo o que
      // o modo teste mostra, e a conversa e o Chat (o estado da conversa e o "Fora do teste")
      await Promise.all([
        qc.invalidateQueries({ queryKey: RAIZ }),
        qc.invalidateQueries({ queryKey: CHAVES.conversas }),
        qc.invalidateQueries({ queryKey: CHAVES.mensagens }),
        qc.invalidateQueries({ queryKey: CHAVES.retornos }),
      ]);
      return r;
    },
    [cliente, qc],
  );
  const acoes = useMemo(() => acoesDe(operar), [operar]);
  return { leitura, acoes };
}

/** As conversas de quem está fora (o modo_teste_fora, em lotes de 500). Desligado: nenhuma. */
function useForaDoTesteBanco(conversaIds: readonly string[], ligado: boolean): ReadonlySet<string> {
  const cliente = exigirCliente(useClienteDados());
  const ids = useMemo(() => [...new Set(conversaIds)].sort(), [conversaIds]);
  const q = useQuery({
    queryKey: [...RAIZ, "fora", ids.join(",")] as const,
    queryFn: async (): Promise<string[]> => {
      const fora: string[] = [];
      for (let i = 0; i < ids.length; i += LOTE_FORA) {
        const { data, error } = await cliente.rpc("modo_teste_fora", {
          p_conversas: ids.slice(i, i + LOTE_FORA),
        });
        if (error) throw error;
        for (const l of data ?? []) fora.push(l.conversa_id);
      }
      return fora;
    },
    enabled: ligado && ids.length > 0,
    staleTime: VALE_MS,
    retry: repetirSoFalha,
    refetchInterval: RELER_SEM_TEMPO_REAL_MS,
  });
  const dados = q.data;
  return useMemo(() => new Set(ligado ? (dados ?? []) : []), [dados, ligado]);
}

function lerDaConversa(v: unknown): ModoTesteDaConversa {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const ligado = o["ligado"] === true;
  const incluido = o["incluido"] === true;
  return { ligado, incluido, atende: o["atende"] === false ? false : !ligado || incluido };
}

function useDaConversaBanco(
  conversaId: string | null | undefined,
  ligado: boolean,
): Leitura<ModoTesteDaConversa> {
  const cliente = exigirCliente(useClienteDados());
  const q = useQuery({
    queryKey: [...RAIZ, "conversa", conversaId ?? ""] as const,
    queryFn: async () => {
      const { data, error } = await cliente.rpc("modo_teste_da_conversa", {
        p_conversa: conversaId!,
      });
      if (error) throw error;
      return lerDaConversa(data);
    },
    enabled: ligado && !!conversaId,
    staleTime: VALE_MS,
    retry: repetirSoFalha,
    refetchInterval: RELER_SEM_TEMPO_REAL_MS,
  });
  const leitura = paraLeitura(q);
  const desligado = useMemo(
    () => pronta<ModoTesteDaConversa>({ ligado: false, incluido: false, atende: true }),
    [],
  );
  return ligado && conversaId ? leitura : desligado;
}

/* ---------- o modo exemplo ---------- */

function useModoTesteExemplo(): DadosModoTeste {
  const { estado, acoes: ex } = useExemplo();
  const modoTeste = estado.modoTeste;
  const contatos = estado.contatos;
  const leitura = useMemo(
    () => pronta(estadoModoTesteNoExemplo({ modoTeste, contatos })),
    [modoTeste, contatos],
  );
  const operar = useCallback(
    async (op: OperacaoModoTeste): Promise<ResultadoModoTeste> =>
      ex.modoTeste ? ex.modoTeste(op) : { ok: false, erro: "falha" },
    [ex],
  );
  const acoes = useMemo(() => acoesDe(operar), [operar]);
  return { leitura, acoes };
}

function useForaDoTesteExemplo(
  conversaIds: readonly string[],
  _ligado: boolean,
): ReadonlySet<string> {
  const { estado } = useExemplo();
  const { modoTeste, contatos, conversas } = estado;
  return useMemo(
    () => foraDoTesteNoExemplo({ modoTeste, contatos, conversas }, conversaIds),
    [modoTeste, contatos, conversas, conversaIds],
  );
}

function useDaConversaExemplo(
  conversaId: string | null | undefined,
  _ligado: boolean,
): Leitura<ModoTesteDaConversa> {
  const { estado } = useExemplo();
  const { modoTeste, contatos, conversas } = estado;
  return useMemo(() => {
    const ligado = !!modoTeste?.ligado;
    const cv = conversaId ? conversas.find((c) => c.id === conversaId) : undefined;
    const incluido = !!cv && linhaDoContato({ modoTeste, contatos }, cv.contato_id) !== null;
    const atende =
      !conversaId || ninaAtendeNoExemplo({ modoTeste, contatos, conversas }, conversaId);
    return pronta<ModoTesteDaConversa>({ ligado, incluido, atende });
  }, [modoTeste, contatos, conversas, conversaId]);
}

/* ---------- o que a tela usa ---------- */

const MODO = { banco: useModoTesteBanco, exemplo: useModoTesteExemplo } as const;
const FORA = { banco: useForaDoTesteBanco, exemplo: useForaDoTesteExemplo } as const;
const DA_CONVERSA = { banco: useDaConversaBanco, exemplo: useDaConversaExemplo } as const;

/** O interruptor, a lista e as ações do admin (todo membro lê; só o admin muda). */
export function useModoTeste(): DadosModoTeste {
  return MODO[useModoDados()]();
}

/* ---------- o estado para o indicador das telas cheias ---------- */

function useEstadoOpcionalBanco(): EstadoModoTeste | null {
  const cliente = useClienteDados();
  // sem o cliente, a leitura fica desligada (a função nunca roda)
  const q = useQuery({ ...opcoesModoTeste(cliente as ClienteSupabase), enabled: !!cliente });
  return cliente ? (q.data ?? null) : null;
}

function useEstadoOpcionalExemplo(): EstadoModoTeste | null {
  const ex = useExemploOpcional();
  const modoTeste = ex?.estado.modoTeste;
  const contatos = ex?.estado.contatos;
  return useMemo(
    () => (contatos ? estadoModoTesteNoExemplo({ modoTeste, contatos }) : null),
    [modoTeste, contatos],
  );
}

const OPCIONAL = { banco: useEstadoOpcionalBanco, exemplo: useEstadoOpcionalExemplo } as const;

/**
 * O estado do modo teste para o indicador das telas cheias (spec, seção 5): a
 * mesma leitura do indicador da casca. Sem os provedores (uma tela montada sozinha num teste), null:
 * o indicador não aparece, e a tela não quebra.
 */
export function useEstadoModoTesteOpcional(): EstadoModoTeste | null {
  return OPCIONAL[useModoDados()]();
}

/**
 * Das conversas dadas, as de quem está fora do teste (com o modo ligado). Desligado, carregando ou
 * com a leitura falhando: nenhuma (a tela não afirma "Fora do teste" sem saber).
 */
export function useForaDoTeste(conversaIds: readonly string[]): ReadonlySet<string> {
  const modo = useModoDados();
  const { leitura } = useModoTeste();
  // o mesmo hook por modo durante a vida do componente (o modo não muda)
  return FORA[modo](conversaIds, leitura.dados?.ligado === true);
}

/** O estado da conversa (o "Fora do teste" do bastão e o Incluir/Tirar). Desligado: atende. */
export function useModoTesteDaConversa(
  conversaId: string | null | undefined,
): Leitura<ModoTesteDaConversa> {
  const modo = useModoDados();
  const { leitura } = useModoTeste();
  return DA_CONVERSA[modo](conversaId, leitura.dados?.ligado === true);
}
