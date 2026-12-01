// Chamar uma ferramenta da consultora nos testes, como o AI SDK chama.
import type { ToolSet } from "ai";

export async function executarFerramenta(
  ferramentas: ToolSet,
  nome: string,
  entrada: Record<string, unknown> = {},
  abortSignal?: AbortSignal,
): Promise<string> {
  const f = ferramentas[nome];
  if (!f?.execute) throw new Error(`sem a ferramenta ${nome}`);
  const r = await (f.execute as (e: unknown, o: unknown) => Promise<unknown>)(entrada, {
    toolCallId: `t-${nome}`,
    messages: [],
    ...(abortSignal ? { abortSignal } : {}),
  });
  return String(r);
}

/** O JSON de dentro do <dados>. */
export function dadosDe(resultado: string): Record<string, unknown> {
  const m = /^<dados fonte="[a-z_]+">([\s\S]*)<\/dados>$/.exec(resultado);
  if (!m) throw new Error(`fora do formato: ${resultado.slice(0, 80)}`);
  return JSON.parse(m[1]!) as Record<string, unknown>;
}
