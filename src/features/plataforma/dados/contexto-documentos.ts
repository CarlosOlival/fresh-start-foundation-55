import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import type { Tables } from "@/integrations/supabase/types";

import { CHAVES } from "./chaves";
import type { ClienteSupabase } from "./colunas";
import { recusado } from "./erros";
import { paraLeitura } from "./leitura";
import { repetirSoFalha } from "./leituras";
import { useClienteDados } from "./ProvedorDados";
import {
  descreverDocumentoContexto,
  garantirBucketContexto,
  type EntradaDescreverDocumento,
} from "./servidor.functions";
import type { Leitura, Resultado } from "./tipos";

// Os documentos do Contexto no banco (spec, versão 2): a lista de uma
// versão, subir um arquivo (o bucket, o arquivo e o registro com a descrição) e o link para baixar.
// A lista, o arquivo e o link vão pelo cliente do navegador, sob RLS: todo membro lê e baixa; só o
// admin guarda o arquivo (as regras do bucket 'contexto'). O registro é do servidor
// (descreverDocumentoContexto), que chama o modelo da Ciranda para descrever o documento. Pôr ou tirar
// o documento da versão é do contexto_salvar, pela loja do Contexto (acoes.trocarDocumentos).

/** O bucket privado dos documentos (o mesmo nome de servidor.server.ts). */
export const BUCKET_CONTEXTO = "contexto";

/** As colunas que a gaveta lê. */
export const COLUNAS_DOCUMENTO =
  "id, nome, mime, tamanho, descricao, tokens, miniatura, criado_por, criado_em" as const;

export type DocumentoContexto = Pick<
  Tables<"contexto_documentos">,
  | "id"
  | "nome"
  | "mime"
  | "tamanho"
  | "descricao"
  | "tokens"
  | "miniatura"
  | "criado_por"
  | "criado_em"
>;

/** O que sobe: o arquivo, já conferido no navegador (documentos/ler.ts), e a miniatura do PDF. */
export interface NovoDocumento {
  arquivo: Blob;
  nome: string;
  mime: string;
  /** A 1ª página do PDF em data URL (documentos/miniatura.ts); sem ela, a lista mostra o ícone. */
  miniatura?: string | null | undefined;
}

/** A etapa do upload, para a gaveta dizer o que está fazendo. */
export type EtapaDoUpload = "guardando" | "descrevendo";

/** Quanto tempo vale o link de baixar. */
const LINK_S = 60;
const VALE_MS = 60_000;

export function opcoesDocumentosContexto(cliente: ClienteSupabase, ids: readonly string[]) {
  return queryOptions({
    queryKey: [...CHAVES.contexto, "documentos", ...ids] as const,
    queryFn: async (): Promise<DocumentoContexto[]> => {
      if (!ids.length) return [];
      const { data, error } = await cliente
        .from("contexto_documentos")
        .select(COLUNAS_DOCUMENTO)
        .in("id", [...ids]);
      if (error) throw error;
      // na ordem da versão (a ordem em que entram no prompt)
      const porId = new Map((data ?? []).map((d) => [d.id, d]));
      return ids.map((id) => porId.get(id)).filter((d): d is DocumentoContexto => d !== undefined);
    },
    staleTime: VALE_MS,
    retry: repetirSoFalha,
  });
}

/** Os documentos de uma versão, na ordem dela. Sem banco (modo exemplo), a lista vazia. */
export function useDocumentosContexto(ids: readonly string[]): Leitura<DocumentoContexto[]> {
  const cliente = useClienteDados();
  const q = useQuery({
    ...opcoesDocumentosContexto(cliente as ClienteSupabase, ids),
    enabled: cliente !== null,
  });
  const leitura = paraLeitura(q);
  if (!cliente) return { dados: [], carregando: false, erro: null, tentarDeNovo: () => {} };
  return leitura;
}

/**
 * Sobe o arquivo ao bucket (com o nome = o id novo) e pede ao servidor o registro, com a descrição
 * que o modelo da Ciranda escreve. Devolve o id, que a tela põe na versão pelo contexto_salvar. O
 * registro recusado deixa o arquivo no bucket (não há regra de apagar), como no envio de mídia
 * (envio.ts). A recusa do servidor volta como { erro: "falha", detalhe: <código> } (grande,
 * modelo_recusou, sem_ia, demorou...).
 */
export async function subirDocumentoContexto(
  cliente: ClienteSupabase,
  novo: NovoDocumento,
  etapa: (e: EtapaDoUpload) => void = () => {},
  garantirBucket: () => Promise<unknown> = () => garantirBucketContexto({ data: {} }),
  descrever: (e: EntradaDescreverDocumento) => Promise<unknown> = (data) =>
    descreverDocumentoContexto({ data }),
): Promise<Resultado<string>> {
  try {
    etapa("guardando");
    const b = (await garantirBucket()) as { ok?: boolean; erro?: unknown } | undefined;
    if (b && b.ok === false) return recusado(b);
    const id = crypto.randomUUID();
    // com um Blob, o storage-js manda o tipo do próprio arquivo e ignora o contentType; o navegador
    // costuma mandar o .md sem tipo, e o bucket (allowedMimeTypes) recusaria: o tipo vai no Blob
    const corpo = new Blob([novo.arquivo], { type: novo.mime });
    const up = await cliente.storage
      .from(BUCKET_CONTEXTO)
      .upload(id, corpo, { upsert: false, contentType: novo.mime });
    if (up.error) return recusado(up.error);
    etapa("descrevendo");
    // a rede caiu no meio: mais uma vez, com o mesmo id. Se o servidor já tinha descrito, ele
    // devolve o registro sem chamar a IA de novo (não paga duas vezes)
    const pedir = () =>
      descrever({
        documentoId: id,
        nome: novo.nome,
        ...(novo.miniatura ? { miniatura: novo.miniatura } : {}),
      });
    const d = (await pedir().catch(() => pedir())) as { ok?: boolean; erro?: unknown } | undefined;
    if (!d || d.ok !== true) return recusado(d ?? new Error("sem_resposta"));
    return { ok: true, id, valor: id };
  } catch (e) {
    return recusado(e);
  }
}

/**
 * O arquivo do documento, para o visor (Ver o documento): pelo download do Storage, sob RLS (todo
 * membro lê), sem link assinado. O arquivo de um id nunca muda: nada o relê enquanto ele está guardado.
 */
export function useArquivoDocumento(id: string | null): Leitura<Blob> {
  const cliente = useClienteDados();
  const q = useQuery({
    queryKey: [...CHAVES.contexto, "arquivo", id] as const,
    queryFn: async (): Promise<Blob> => {
      const { data, error } = await (cliente as ClienteSupabase).storage
        .from(BUCKET_CONTEXTO)
        .download(id as string);
      if (error || !data) throw error ?? new Error("sem_arquivo");
      return data;
    },
    enabled: cliente !== null && id !== null,
    // "static", não Infinity: as releituras do tempo real e da volta à aba (invalidateQueries em
    // CHAVES.contexto e em tudo o que está aberto) refazem até a consulta com staleTime Infinity, e
    // o visor baixava o arquivo de novo e recomeçava do zero. A consulta "static" o React Query não
    // refaz nunca (2ª revisão do Sol, 26/11/2026)
    staleTime: "static",
    // o arquivo (até 10 MB) não fica guardado depois de fechar o visor: reabrir logo reaproveita
    gcTime: 30_000,
    retry: repetirSoFalha,
  });
  return paraLeitura(q);
}

/** O link assinado (60 s) que baixa o arquivo com o nome original. */
export async function linkDoDocumento(
  cliente: ClienteSupabase,
  doc: Pick<DocumentoContexto, "id" | "nome">,
): Promise<Resultado<string>> {
  try {
    const { data, error } = await cliente.storage
      .from(BUCKET_CONTEXTO)
      .createSignedUrl(doc.id, LINK_S, { download: doc.nome });
    if (error || !data?.signedUrl) return recusado(error ?? new Error("sem_link"));
    return { ok: true, valor: data.signedUrl };
  } catch (e) {
    return recusado(e);
  }
}

export interface AcoesDocumentosContexto {
  subir(novo: NovoDocumento, etapa?: (e: EtapaDoUpload) => void): Promise<Resultado<string>>;
  link(doc: Pick<DocumentoContexto, "id" | "nome">): Promise<Resultado<string>>;
}

/** As ações dos documentos (só no modo banco; no exemplo, recusam com "falha"). */
export function useAcoesDocumentosContexto(): AcoesDocumentosContexto {
  const cliente = useClienteDados();
  const qc = useQueryClient();
  return useMemo<AcoesDocumentosContexto>(() => {
    const semBanco: Resultado<string> = {
      ok: false,
      erro: "falha",
      detalhe: "sem banco (modo exemplo)",
    };
    return {
      subir: async (novo, etapa) => {
        if (!cliente) return semBanco;
        const r = await subirDocumentoContexto(cliente, novo, etapa);
        if (r.ok) await qc.invalidateQueries({ queryKey: [...CHAVES.contexto, "documentos"] });
        return r;
      },
      link: (doc) => (cliente ? linkDoDocumento(cliente, doc) : Promise.resolve(semBanco)),
    };
  }, [cliente, qc]);
}
