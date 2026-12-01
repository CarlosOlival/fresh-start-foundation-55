// A função de servidor do cadastro (spec, §3, "Primeira conta"): o
// CriarConta.tsx a chama antes do signUp, e só cria a conta com a cópia preparada.
//   await prepararCadastro({ data: {} }) → { ok: true } | { ok: false, erro: "preparo_falhou" }
// Sem login (ainda não há conta): ela só faz o mesmo preparo que a 1ª página de cada instância já
// pede (src/server.ts), idempotente e lembrado na instância. A lógica fica em preparo.server.ts,
// que entra por import() dentro do handler para não ir ao navegador.
import { createServerFn } from "@tanstack/react-start";

/** Só a entrada vazia (nada ou {}). */
export function lerEntradaPreparo(entrada: unknown): Record<string, never> {
  if (entrada === undefined || entrada === null) return {};
  if (typeof entrada !== "object" || Array.isArray(entrada) || Object.keys(entrada).length > 0) {
    throw new Error("Pedido inválido.");
  }
  return {};
}

export const prepararCadastro = createServerFn({ method: "POST" })
  .validator((entrada?: Record<string, never>) => lerEntradaPreparo(entrada))
  .handler(async () => {
    const { prepararCadastroLogica } = await import("./preparo.server");
    return prepararCadastroLogica();
  });
