// O uso de uma chamada ao modelo no formato do AI SDK (LanguageModelUsage), a partir do que o provedor
// devolve (o `usage` da especificação v4). É a mesma conversão que o generateText faz por dentro
// (asLanguageModelUsage, que o pacote não exporta): a consultora guarda o uso no instante em que o
// provedor responde, antes de o AI SDK seguir (spec, seção 6). Puro.
import type { LanguageModelUsage } from "ai";

/** O `usage` da especificação v4 do provedor (só o que a conversão lê). */
export interface UsoDoProvedor {
  inputTokens: {
    total: number | undefined;
    noCache: number | undefined;
    cacheRead: number | undefined;
    cacheWrite: number | undefined;
  };
  outputTokens: {
    total: number | undefined;
    text: number | undefined;
    reasoning: number | undefined;
  };
  raw?: LanguageModelUsage["raw"];
}

const somar = (a: number | undefined, b: number | undefined) =>
  a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);

export function usoDoModelo(u: UsoDoProvedor): LanguageModelUsage {
  return {
    inputTokens: u.inputTokens.total,
    inputTokenDetails: {
      noCacheTokens: u.inputTokens.noCache,
      cacheReadTokens: u.inputTokens.cacheRead,
      cacheWriteTokens: u.inputTokens.cacheWrite,
    },
    outputTokens: u.outputTokens.total,
    outputTokenDetails: {
      textTokens: u.outputTokens.text,
      reasoningTokens: u.outputTokens.reasoning,
    },
    totalTokens: somar(u.inputTokens.total, u.outputTokens.total),
    ...(u.raw !== undefined ? { raw: u.raw } : {}),
  };
}
