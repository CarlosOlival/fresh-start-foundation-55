// Funções de servidor da área Ligações (spec, 2.2), só admin. As leituras
// (histórico, agentes e limites) são da tela, pela RLS; ativar e desativar continuam em
// configuracao.functions.ts. Uso no navegador:
//   await criarAgenteLigacao({ data: { campos } })               → { ok: true, id }
//   await salvarAgenteLigacao({ data: { agenteId, campos } })    → { ok: true, id }
//   await apagarAgenteLigacao({ data: { agenteId } })            → { ok: true, id }
//   await atenderAgenteLigacao({ data: { agenteId } })           → { ok: true, id }
//   await atualizarAgentesLigacao({ data: {} })                  → { ok: true }
//   await sincronizarContextoLigacao({ data: {} })               → { ok: true } (depois de salvar o Contexto)
//   await sincronizarVozLigacao({ data: {} })                    → { ok: true } (depois de escolher a voz)
//   await salvarLimitesLigacoes({ data: { limites } })           → { ok: true }
//   await adotarAgenteDoTronco({ data: {} })                     → { ok: true, id? } (ao abrir a área, L43)
// O pedido de permissão para ligar (spec, seção 3; o cartão em Ajustes):
//   await pedidoDeLigacao({ data: {} })                          → { ok: true, pedido }
//   await salvarTextoPedidoLigacao({ data: { texto } })          → { ok: true, pedido, aviso? }
//   await enviarModeloPedidoLigacao({ data: {} })                → { ok: true, pedido }
//   (pedido: { texto, doProduto, modelo: { estado, motivo, texto, categoria, editarDeNovoEm },
//   modeloDesatualizado }; a lógica fica em configuracao/permissao-modelo.server.ts)
// Falha: { ok: false, erro, mensagem }; sem admin, { ok: false, erro: "sem_acesso", mensagem }.
// campos: { nome, objetivo, instrucoes, regrasEquipe, vozId, vozNome, perfil, saudacao,
// duracaoMaxS, silencioS }; limites: { simultaneas, porDia, porContato }. A lógica fica em
// configuracao/agentes-ligacao.server.ts, que entra por import() dentro do handler. Desde as
// ligações na edge (spec, §5), a prévia mexe nos agentes como o endereço
// publicado: nada aqui depende de onde veio o pedido.
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { lerEntradaVazia } from "./configuracao.functions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function objeto(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Pedido inválido.");
  return v as Record<string, unknown>;
}

export function lerEntradaAgente(entrada: unknown): { agenteId: string } {
  const id = objeto(entrada)["agenteId"];
  if (typeof id !== "string" || !UUID.test(id)) throw new Error("Pedido inválido.");
  return { agenteId: id };
}

/** Os campos seguem como vieram: a lógica confere cada um e devolve o texto do problema. */
export function lerEntradaCampos(entrada: unknown): { campos: Record<string, unknown> } {
  return { campos: objeto(objeto(entrada)["campos"]) };
}

export function lerEntradaSalvarAgente(entrada: unknown): {
  agenteId: string;
  campos: Record<string, unknown>;
} {
  return { ...lerEntradaAgente(entrada), ...lerEntradaCampos(entrada) };
}

export function lerEntradaLimites(entrada: unknown): { limites: Record<string, unknown> } {
  return { limites: objeto(objeto(entrada)["limites"]) };
}

export const criarAgenteLigacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: { campos: Record<string, unknown> }) => lerEntradaCampos(entrada))
  .handler(async ({ data, context }) => {
    const { criarAgenteLigacaoLogica } = await import("./configuracao/agentes-ligacao.server");
    return criarAgenteLigacaoLogica(
      { supabase: context.supabase, userId: context.userId },
      data.campos,
    );
  });

export const salvarAgenteLigacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: { agenteId: string; campos: Record<string, unknown> }) =>
    lerEntradaSalvarAgente(entrada),
  )
  .handler(async ({ data, context }) => {
    const { salvarAgenteLigacaoLogica } = await import("./configuracao/agentes-ligacao.server");
    return salvarAgenteLigacaoLogica(
      { supabase: context.supabase, userId: context.userId },
      data.agenteId,
      data.campos,
    );
  });

export const apagarAgenteLigacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: { agenteId: string }) => lerEntradaAgente(entrada))
  .handler(async ({ data, context }) => {
    const { apagarAgenteLigacaoLogica } = await import("./configuracao/agentes-ligacao.server");
    return apagarAgenteLigacaoLogica(
      { supabase: context.supabase, userId: context.userId },
      data.agenteId,
    );
  });

export const atenderAgenteLigacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: { agenteId: string }) => lerEntradaAgente(entrada))
  .handler(async ({ data, context }) => {
    const { atenderAgenteLigacaoLogica } = await import("./configuracao/agentes-ligacao.server");
    return atenderAgenteLigacaoLogica(
      { supabase: context.supabase, userId: context.userId },
      data.agenteId,
    );
  });

export const atualizarAgentesLigacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { atualizarAgentesLigacaoLogica } = await import("./configuracao/agentes-ligacao.server");
    return atualizarAgentesLigacaoLogica({ supabase: context.supabase, userId: context.userId });
  });

export const sincronizarContextoLigacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { sincronizarContextoLigacaoLogica } =
      await import("./configuracao/agentes-ligacao.server");
    return sincronizarContextoLigacaoLogica({ supabase: context.supabase, userId: context.userId });
  });

export const sincronizarVozLigacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { sincronizarVozLigacaoLogica } = await import("./configuracao/agentes-ligacao.server");
    return sincronizarVozLigacaoLogica({ supabase: context.supabase, userId: context.userId });
  });

export const salvarLimitesLigacoes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: { limites: Record<string, unknown> }) => lerEntradaLimites(entrada))
  .handler(async ({ data, context }) => {
    const { salvarLimitesLigacoesLogica } = await import("./configuracao/agentes-ligacao.server");
    return salvarLimitesLigacoesLogica(
      { supabase: context.supabase, userId: context.userId },
      data.limites,
    );
  });

export const adotarAgenteDoTronco = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { adotarAgenteDoTroncoLogica } = await import("./configuracao/agentes-ligacao.server");
    return adotarAgenteDoTroncoLogica({ supabase: context.supabase, userId: context.userId });
  });

/** O texto do pedido de permissão: só a forma (o tamanho e o conteúdo são conferidos na lógica). */
export function lerEntradaTextoPedido(entrada: unknown): { texto: string } {
  const texto = objeto(entrada)["texto"];
  if (typeof texto !== "string" || texto.length > 8_000) throw new Error("Pedido inválido.");
  return { texto };
}

/** O cartão do pedido de permissão (Ajustes): o texto padrão e o modelo, lido na Meta agora. */
export const pedidoDeLigacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { pedidoDeLigacaoLogica } = await import("./configuracao/permissao-modelo.server");
    return pedidoDeLigacaoLogica({ supabase: context.supabase, userId: context.userId });
  });

/** Salva o texto padrão do pedido (vale na hora dentro das 24 h) e o leva ao modelo da Meta. */
export const salvarTextoPedidoLigacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: { texto: string }) => lerEntradaTextoPedido(entrada))
  .handler(async ({ data, context }) => {
    const { salvarTextoDoPedidoLogica } = await import("./configuracao/permissao-modelo.server");
    return salvarTextoDoPedidoLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

/** Cria o modelo do pedido na Meta, ou manda o texto padrão de novo para a análise. */
export const enviarModeloPedidoLigacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { enviarModeloDoPedidoLogica } = await import("./configuracao/permissao-modelo.server");
    return enviarModeloDoPedidoLogica({ supabase: context.supabase, userId: context.userId });
  });
