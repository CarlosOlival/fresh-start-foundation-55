// A escolha do modelo da Ciranda consultora (spec, decisão 14 e seção 6): a chave é
// sempre a do cérebro, e o modelo é o mais barato da lista curada do mesmo provedor. Puro.
import { APICallError, RetryError, type JSONValue } from "ai";

import { modelosDo, type ProvedorIA } from "@/features/ia/modelos";

export interface ModeloEscolhido {
  modelo: string;
  /** O modelo é o do cérebro (sem um mais barato na lista). */
  doCerebro: boolean;
}

const custo = (m: { precoEntrada: number; precoSaida: number }) => m.precoEntrada + m.precoSaida;

/** Os tokens de saída de cada passo para o texto (a resposta tem até oitenta palavras). */
export const MAX_SAIDA = 500;
/**
 * A folga para o raciocínio. Na OpenAI (GPT-5 em diante) e na OpenRouter, o limite de saída inclui o
 * raciocínio: com só os 500, a pergunta aberta gastava tudo raciocinando e voltava sem texto (status
 * incomplete, max_output_tokens), e a resposta vazia virava a frase segura (ensaio de 30/11/2026, com
 * o GPT-6 Luna). A Anthropic só raciocina quando pedido, e a consultora não pede: fica nos 500.
 */
export const FOLGA_RACIOCINIO = 1500;

/** O limite de saída de cada passo (maxOutputTokens): o texto, mais a folga onde o raciocínio conta. */
export function limiteDeSaida(provedor: string): number {
  return provedor === "anthropic" ? MAX_SAIDA : MAX_SAIDA + FOLGA_RACIOCINIO;
}

type OpcoesProvedor = Record<string, Record<string, JSONValue>>;

/**
 * As opções do provedor da consultora: as do cérebro (opcoesDoProvedor) e, na OpenAI, o raciocínio
 * no "low" (o padrão dos GPT-6 é "medium"; "low" vale em todos, e o "none" o GPT-6.1 Sol recusa).
 * A pergunta da consultora só escolhe ferramentas e cita métricas: o raciocínio curto basta.
 */
export function opcoesDaConsultora(provedor: string, doCerebro: OpcoesProvedor): OpcoesProvedor {
  if (provedor !== "openai") return doCerebro;
  return {
    ...doCerebro,
    openai: { ...doCerebro["openai"], reasoningEffort: "low", reasoningSummary: null },
  };
}

/**
 * 1. os candidatos são os da lista curada do provedor do cérebro;
 * 2. fica o de menor preço (entrada + saída, por milhão de tokens); no empate, o recomendado;
 * 3. se o do cérebro está na lista e custa o mesmo ou menos, fica o do cérebro;
 * 4. sem lista para o provedor, fica o do cérebro.
 */
export function escolherModelo(provedor: string, modeloCerebro: string): ModeloEscolhido {
  const lista = modelosDo(provedor as ProvedorIA);
  if (!lista.length) return { modelo: modeloCerebro, doCerebro: true };
  const barato = [...lista].sort(
    (a, b) => custo(a) - custo(b) || Number(b.recomendado) - Number(a.recomendado),
  )[0]!;
  const cerebro = lista.find((m) => m.id === modeloCerebro);
  if (cerebro && custo(cerebro) <= custo(barato)) return { modelo: modeloCerebro, doCerebro: true };
  if (barato.id === modeloCerebro) return { modelo: modeloCerebro, doCerebro: true };
  return { modelo: barato.id, doCerebro: false };
}

function erroDeChamada(erro: unknown): APICallError | null {
  let atual: unknown = erro;
  for (let i = 0; i < 5 && atual; i++) {
    if (APICallError.isInstance(atual)) return atual;
    if (RetryError.isInstance(atual)) {
      atual = atual.lastError;
      continue;
    }
    atual = (atual as { cause?: unknown }).cause;
  }
  return null;
}

/**
 * O provedor recusou o modelo (e não a chave nem o pedido): 404, ou 400 que fala do modelo. A chave
 * restrita a um workspace, ou a conta da OpenRouter sem esse modelo. Aí a pergunta repete uma vez
 * com o modelo do cérebro.
 */
export function ehRecusaDoModelo(erro: unknown): boolean {
  const e = erroDeChamada(erro);
  if (!e) return false;
  if (e.statusCode === 404) return true;
  if (e.statusCode !== 400) return false;
  const corpo = typeof e.responseBody === "string" ? e.responseBody : "";
  return /model/i.test(`${e.message} ${corpo}`);
}
