// O que as três funções da Ciranda na edge têm em comum (nina-whatsapp, nina-worker e nina-ligacoes;
// spec, §2 e §6). Cada uma é um pacote gerado de src/edge/<nome>.server.ts
// por scripts/edge/gerar.mjs, servido por Deno.serve(tratar) no Supabase da própria cópia.
// - O caminho: o runtime entrega /<função>/... (sem /functions/v1, provado em 26/11/2026); o
//   público literal /functions/v1/<função>/... também vale. Nada além: segmento vazio (barra
//   dobrada ou no fim), outro prefixo ou outra função dão 404.
// - O ambiente: o ref sai do SUPABASE_URL da função (refDaUrlDoProjeto), nunca do pedido (Host,
//   Origin, Referer) nem de um ref do modelo. Fora do formato: 500, sem outro endereço.
// - O trabalho depois da resposta: cada pedido roda com o seu { waitUntil } do EdgeRuntime
//   (lib/segundo-plano.ts). Sem EdgeRuntime, ou com o waitUntil que lança, a promessa só corre.
// - GET .../versao: o nome e a versão do pacote (versao.ts), sem banco e sem ambiente.
import type { Ambiente } from "@/features/mensageria/nucleo/ambiente";
import { refDaUrlDoProjeto } from "@/features/mensageria/nucleo/endereco-edge";
import { comContextoDeExecucao } from "@/lib/segundo-plano";

import { VERSAO_DO_PACOTE } from "./versao";

/** O id de uma conexão, como o app gera (crypto.randomUUID, em minúsculas). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** O segmento é o id canônico de uma conexão (minúsculo: a forma maiúscula seria um apelido). */
export function ehIdDeConexao(segmento: string | undefined): segmento is string {
  return typeof segmento === "string" && UUID.test(segmento);
}

/**
 * Os segmentos do caminho depois do nome da função: /<função>/a/b ou /functions/v1/<função>/a/b
 * dão ["a", "b"]; /<função> dá []. null = outro caminho, ou um segmento vazio. Os segmentos vêm
 * como estão na URL, sem decodificar (um %2F nunca vira barra).
 */
export function segmentosDaFuncao(url: string, funcao: string): string[] | null {
  let caminho: string;
  try {
    caminho = new URL(url).pathname;
  } catch {
    return null;
  }
  const partes = caminho.split("/");
  if (partes[0] !== "") return null;
  let resto: string[];
  if (partes[1] === funcao) resto = partes.slice(2);
  else if (partes[1] === "functions" && partes[2] === "v1" && partes[3] === funcao) {
    resto = partes.slice(4);
  } else return null;
  return resto.includes("") ? null : resto;
}

/** O pedido é o GET .../versao da função? */
export function ehVersao(segmentos: readonly string[]): boolean {
  return segmentos.length === 1 && segmentos[0] === "versao";
}

/**
 * O ambiente da edge: o ref do SUPABASE_URL desta função. null = ausente ou fora do formato (vai
 * para o log só um código; quem chama responde 500).
 */
export function ambienteDaEdge(): Ambiente | null {
  const ref = refDaUrlDoProjeto(process.env["SUPABASE_URL"]);
  if (ref === null) {
    console.error("edge_ambiente", "ref_invalido");
    return null;
  }
  return { via: "edge", ref };
}

type EdgeRuntime = { waitUntil?: (p: Promise<unknown>) => void };

/**
 * O contexto de execução deste pedido na edge: { waitUntil } do EdgeRuntime, um objeto novo por
 * pedido. undefined = sem EdgeRuntime (fora do Supabase): a promessa só corre.
 */
export function contextoDaEdge(): { waitUntil: (p: Promise<unknown>) => void } | undefined {
  const runtime = (globalThis as { EdgeRuntime?: EdgeRuntime }).EdgeRuntime;
  if (typeof runtime?.waitUntil !== "function") return undefined;
  return { waitUntil: (p) => runtime.waitUntil!(p) };
}

/** Código curto e seguro para o log: nunca a mensagem inteira, que pode trazer dado. */
function codigo(erro: unknown): string {
  const msg = erro instanceof Error ? erro.message : "";
  return /^[a-z0-9_]{1,40}(:[a-z0-9_]{1,60})?$/i.test(msg) ? msg : "erro_interno";
}

/**
 * Atende um pedido na edge: com o contexto de execução dele (contextoDaEdge) e o que escapar
 * vira 500 com só um código no log.
 */
export function atender(funcao: string, fn: () => Promise<Response>): Promise<Response> {
  return comContextoDeExecucao(contextoDaEdge(), async () => {
    try {
      return await fn();
    } catch (erro) {
      console.error(`${funcao}_erro`, codigo(erro));
      return new Response("erro", {
        status: 500,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
  });
}

/** A resposta do GET .../versao: o nome da função e a versão do pacote. */
export function respostaDaVersao(funcao: string): Response {
  return new Response(JSON.stringify({ funcao, versao: VERSAO_DO_PACOTE }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/** 500 do ambiente fora do formato (ambienteDaEdge = null). */
export function semAmbiente(): Response {
  return new Response("erro", {
    status: 500,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
