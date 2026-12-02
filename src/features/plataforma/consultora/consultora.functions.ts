// As funções de servidor da Ciranda consultora (spec, seções 6 e 8). Uso no navegador:
//   await perguntarConsultora({ data: { pergunta, historico, geracao } })
//     → { ok: true, texto, telas, conferida, restantes, geracao } | { ok: false, erro, geracao, voltaEm?, restantes? }
//   await estadoConsultora({ data: {} }) → { ok: true, disponivel, motivo, restantes } | { ok: false, erro }
// Admin e atendente (membro ativo). A lógica fica em consultora.server.ts, que entra por import()
// dentro do handler para não ir ao navegador (ela carrega o supabaseAdmin, a chave e o modelo).
// A casca recebe as duas pela prop `consultora` do LayoutBanco (servidorDaConsultora).
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { lerEntradaVazia } from "../dados/servidor.functions";
import {
  MAX_PERGUNTA,
  MAX_RESPOSTA_HISTORICO,
  MAX_TROCAS,
  type TrocaHistorico,
} from "./instrucoes";
import type { EntradaPerguntar, ServidorConsultora } from "./tipos";

function objeto(entrada: unknown): Record<string, unknown> {
  if (entrada === null || typeof entrada !== "object" || Array.isArray(entrada))
    throw new Error("Pedido inválido.");
  return entrada as Record<string, unknown>;
}

/** A pergunta (até 500 letras), o histórico (até 10 trocas, cortadas) e a geração. Erro genérico. */
export function lerEntradaPerguntar(entrada: unknown): EntradaPerguntar {
  const e = objeto(entrada);
  const pergunta = e["pergunta"];
  if (typeof pergunta !== "string" || !pergunta.trim() || pergunta.trim().length > MAX_PERGUNTA) {
    throw new Error("Pedido inválido: pergunta.");
  }
  const geracao = e["geracao"];
  if (typeof geracao !== "number" || !Number.isSafeInteger(geracao) || geracao < 0)
    throw new Error("Pedido inválido: geracao.");
  const bruto = e["historico"] ?? [];
  if (!Array.isArray(bruto) || bruto.length > 50) throw new Error("Pedido inválido: historico.");
  const historico: TrocaHistorico[] = bruto.slice(-MAX_TROCAS).map((x) => {
    const t = objeto(x);
    if (typeof t["pergunta"] !== "string" || typeof t["resposta"] !== "string")
      throw new Error("Pedido inválido: historico.");
    return {
      pergunta: t["pergunta"].slice(0, MAX_PERGUNTA),
      resposta: t["resposta"].slice(0, MAX_RESPOSTA_HISTORICO),
    };
  });
  return { pergunta: pergunta.trim(), historico, geracao };
}

export const perguntarConsultora = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaPerguntar) => lerEntradaPerguntar(entrada))
  .handler(async ({ context, data }) => {
    const { perguntarConsultoraLogica } = await import("./consultora.server");
    return perguntarConsultoraLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const estadoConsultora = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { estadoConsultoraLogica } = await import("./consultora.server");
    return estadoConsultoraLogica({ supabase: context.supabase, userId: context.userId });
  });

/** As duas, no formato que a casca recebe (LayoutBanco, prop `consultora`). */
export const servidorDaConsultora: ServidorConsultora = {
  perguntar: (entrada) => perguntarConsultora({ data: entrada }),
  estado: () => estadoConsultora({ data: {} }),
};
