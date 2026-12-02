// O fluxo da Ciranda consultora no servidor (spec, seção 6), com o modelo FALSO do
// AI SDK (MockLanguageModelV4) e o banco falso: a reserva antes do provedor, o registro do custo no
// finally, as recusas sem provedor, a conferência das referências, o modelo barato com a volta ao do
// cérebro, o último passo sem ferramentas e o orçamento. Nada vai a provedor nem a banco.
// @vitest-environment node
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { comContextoDeExecucao } from "@/lib/segundo-plano";

import { criarClienteFalso } from "../dados/testes/clienteFalso";
import { clienteDoUsuario } from "./__testes__/banco";
import { estadoConsultoraLogica, MAX_PASSOS, perguntarConsultoraLogica } from "./consultora.server";
import { FRASE_SEGURA } from "./referencias";

const estado = vi.hoisted(() => ({
  chave: null as unknown,
  modelo: null as unknown,
  modelosCriados: [] as string[],
  admin: null as unknown,
  /** A ferramenta que nunca responde e não larga com o prazo (a pior ferramenta possível). */
  surda: null as string | null,
}));

vi.mock("./ferramentas.server", async (original) => {
  const real = await original<typeof import("./ferramentas.server")>();
  return {
    ...real,
    criarFerramentas: (...args: Parameters<typeof real.criarFerramentas>) => {
      const fs = real.criarFerramentas(...args) as Record<string, { execute?: unknown }>;
      const nome = estado.surda;
      if (!nome || !fs[nome]) return fs;
      return { ...fs, [nome]: { ...fs[nome], execute: () => new Promise(() => {}) } };
    },
  };
});

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return estado.admin;
  },
}));
vi.mock("@/features/mensageria/ia/chaves.server", () => ({
  lerChaveUtilizavel: async () => estado.chave,
}));
vi.mock("@/features/mensageria/ia/modelo.server", () => ({
  criarModelo: (chave: { modelo: string }) => {
    estado.modelosCriados.push(chave.modelo);
    return estado.modelo;
  },
  opcoesDoProvedor: (provedor: string) =>
    provedor === "openai" ? { openai: { store: false } } : {},
}));

const CHAVE = {
  id: "k1",
  provedor: "anthropic",
  modelo: "claude-opus-5-5",
  workspace_id: null,
  chave: "sk-segredo",
};

function uso(entrada = 1000, saida = 50) {
  return {
    inputTokens: { total: entrada, noCache: entrada, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: saida, text: saida, reasoning: undefined },
  };
}
let seq = 0;
function passoFerramentas(...chamadas: [string, Record<string, unknown>][]) {
  return {
    content: chamadas.map(([nome, entrada]) => ({
      type: "tool-call" as const,
      toolCallId: `chamada_${++seq}`,
      toolName: nome,
      input: JSON.stringify(entrada),
    })),
    finishReason: { unified: "tool-calls" as const, raw: undefined },
    usage: uso(),
    warnings: [],
    response: { id: `resp_${seq}`, headers: { "request-id": `req_${seq}` } },
  };
}
function passoTexto(texto: string) {
  return {
    content: [{ type: "text" as const, text: texto }],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage: uso(1500, 80),
    warnings: [],
  };
}

/** O modelo falso: devolve os passos em ordem e guarda o que recebeu (o prompt e as ferramentas). */
function modelo(
  passos: (ReturnType<typeof passoTexto> | ReturnType<typeof passoFerramentas> | (() => never))[],
) {
  const pedidos: {
    prompt: unknown;
    tools: { name: string }[] | undefined;
    maxOutputTokens: number | undefined;
    providerOptions: unknown;
  }[] = [];
  let i = 0;
  estado.modelo = new MockLanguageModelV4({
    doGenerate: async (opcoes) => {
      pedidos.push({
        prompt: opcoes.prompt,
        tools: opcoes.tools as { name: string }[] | undefined,
        maxOutputTokens: opcoes.maxOutputTokens,
        providerOptions: opcoes.providerOptions,
      });
      const p = passos[Math.min(i++, passos.length - 1)]!;
      if (typeof p === "function") return p();
      return p as never;
    },
  });
  return pedidos;
}

interface Rpc {
  nome: string;
  args: Record<string, unknown>;
}

function admin(
  reserva: unknown = { ok: true, pergunta: "p1", prazo: "x", teto: 50, usadas: 3, restantes: 47 },
  opcoes: { registroTrava?: boolean } = {},
) {
  const rpcs: Rpc[] = [];
  const falso = criarClienteFalso({
    rpc: (nome, args) => {
      rpcs.push({ nome, args });
      if (nome === "consultora_reservar") return { data: reserva, error: null };
      if (nome === "consultora_registrar")
        return opcoes.registroTrava
          ? new Promise<never>(() => {})
          : { data: { ok: true, repetida: false }, error: null };
      if (nome === "consultora_uso")
        return { data: { teto: 50, usadas: 42, restantes: 8 }, error: null };
      return undefined;
    },
    consulta: (c) => (c.tabela === "ia_precos" ? { data: [], error: null } : undefined),
  });
  estado.admin = falso.cliente;
  return rpcs;
}

function ctx(
  papel: "admin" | "atendente" = "admin",
  membro?: null,
  extra: { travar?: string[]; falhar?: Record<string, string> } = {},
) {
  const falso = clienteDoUsuario({ papel, ...(membro === null ? { membro: null } : {}), ...extra });
  return { ctx: { supabase: falso.cliente as never, userId: "u1" }, ...falso };
}

const registro = (rpcs: Rpc[]) => rpcs.find((r) => r.nome === "consultora_registrar");

beforeEach(() => {
  estado.chave = { ok: true, chave: CHAVE, status: "ativa" };
  estado.modelosCriados = [];
  estado.modelo = null;
  estado.surda = null;
});

describe("consultora: o fluxo no servidor", () => {
  it("reserva antes do provedor, chama a ferramenta, escreve o número da referência e registra o custo", async () => {
    const rpcs = admin();
    const pedidos = modelo([
      passoFerramentas(["resumo_periodo", { periodo: "hoje" }]),
      passoTexto(
        "Hoje chegaram {{m:c1.leads_novos}}, {{m:c1.leads_novos_variacao}}. [[tela:dashboard]]",
      ),
    ]);
    const r = await perguntarConsultoraLogica(ctx().ctx, {
      pergunta: "Como foi hoje?",
      historico: [],
      geracao: 3,
    });
    expect(r).toEqual({
      ok: true,
      // o valor com a unidade, a variação em texto corrido, e o período escrito pelo modelo
      texto: "Hoje chegaram 12 leads novos, 100% a mais que ontem até esta hora.",
      telas: [{ area: "dashboard", botao: "Abrir o Dashboard" }],
      conferida: true,
      restantes: 47,
      geracao: 3,
    });
    // a ordem: a reserva antes; o registro depois, com as 2 chamadas ao modelo
    expect(rpcs.map((x) => x.nome)).toEqual(["consultora_reservar", "consultora_registrar"]);
    expect(rpcs[0]!.args).toEqual({ p_membro: "m1" });
    const reg = registro(rpcs)!;
    expect(reg.args["p_pergunta"]).toBe("p1");
    expect(reg.args["p_resultado"]).toBe("respondida");
    const linhas = reg.args["p_chamadas"] as Record<string, unknown>[];
    expect(
      linhas.map((l) => [l["passo"], l["modelo"], l["provedor"], l["tokens_entrada"]]),
    ).toEqual([
      [1, "claude-haiku-5-5", "anthropic", 1000],
      [2, "claude-haiku-5-5", "anthropic", 1500],
    ]);
    // o modelo mais barato do provedor, com a chave do cérebro; a pergunta e a hora na última mensagem
    expect(estado.modelosCriados).toEqual(["claude-haiku-5-5"]);
    expect(JSON.stringify(pedidos[0]!.prompt)).toContain("Pergunta: Como foi hoje?");
    // o resultado da ferramenta leva o período sem algarismo, para o modelo escrever na frase
    expect(JSON.stringify(pedidos[1]!.prompt)).toContain('\\"periodo\\":\\"hoje\\"');
  });

  it("o prazo acaba numa ferramenta: a chamada ao modelo que já terminou fica no registro (S1)", async () => {
    const rpcs = admin();
    modelo([passoFerramentas(["resumo_periodo", { periodo: "hoje" }]), passoTexto("Pronto.")]);
    const r = await perguntarConsultoraLogica(
      ctx("admin", undefined, { travar: ["dashboard_periodo"] }).ctx,
      { pergunta: "Como foi hoje?", historico: [], geracao: 4 },
      { prazoMs: 80 },
    );
    expect(r).toEqual({ ok: false, erro: "demorou", geracao: 4, restantes: 47 });
    const reg = registro(rpcs)!;
    expect(reg.args["p_resultado"]).toBe("falhou");
    // a 1ª chamada (a que pediu a ferramenta) o provedor já cobrou: vai para o custo
    const linhas = reg.args["p_chamadas"] as Record<string, unknown>[];
    expect(
      linhas.map((l) => [l["passo"], l["modelo"], l["tokens_entrada"], l["tokens_saida"]]),
    ).toEqual([[1, "claude-haiku-5-5", 1000, 50]]);
  });

  it("nem uma ferramenta que não larga segura a pergunta: no prazo, demorou, com o custo da chamada já feita (S1)", async () => {
    const rpcs = admin();
    estado.surda = "resumo_periodo";
    modelo([passoFerramentas(["resumo_periodo", { periodo: "hoje" }]), passoTexto("Pronto.")]);
    const inicio = Date.now();
    const r = await perguntarConsultoraLogica(
      ctx().ctx,
      { pergunta: "Como foi hoje?", historico: [], geracao: 5 },
      { prazoMs: 80 },
    );
    expect(Date.now() - inicio).toBeLessThan(2000);
    expect(r).toEqual({ ok: false, erro: "demorou", geracao: 5, restantes: 47 });
    const linhas = registro(rpcs)!.args["p_chamadas"] as Record<string, unknown>[];
    // o passo não terminou (a ferramenta ainda está no ar), mas a chamada ao modelo terminou
    expect(linhas.map((l) => [l["passo"], l["tokens_entrada"]])).toEqual([[1, 1000]]);
  });

  it("o provedor responde depois do prazo: o custo dessa chamada entra no registro, uma vez (S1, rodada 2)", async () => {
    const rpcs = admin();
    const pedidos: unknown[] = [];
    estado.modelo = new MockLanguageModelV4({
      // o provedor que não larga com o aborto: responde 150 ms depois, com o prazo em 60 ms
      doGenerate: async () => {
        pedidos.push(1);
        await new Promise((ok) => setTimeout(ok, 150));
        return passoFerramentas(["resumo_periodo", { periodo: "hoje" }]) as never;
      },
    });
    const r = await perguntarConsultoraLogica(
      ctx().ctx,
      { pergunta: "Como foi hoje?", historico: [], geracao: 6 },
      { prazoMs: 60 },
    );
    expect(r).toEqual({ ok: false, erro: "demorou", geracao: 6, restantes: 47 });
    // o que vier depois não muda nada: nem outra chamada ao modelo, nem outro registro
    await new Promise((ok) => setTimeout(ok, 300));
    const registros = rpcs.filter((x) => x.nome === "consultora_registrar");
    expect(registros).toHaveLength(1);
    const linhas = registros[0]!.args["p_chamadas"] as Record<string, unknown>[];
    // o id do pedido vem do cabeçalho da resposta do provedor (o request-id)
    expect(linhas.map((l) => [l["passo"], l["tokens_entrada"], l["request_id"]])).toEqual([
      [1, 1000, expect.stringMatching(/^req_/)],
    ]);
    expect(pedidos).toHaveLength(1);
  });

  it("a resposta tardia do provedor pede uma ferramenta: a leitura nem começa, e nenhuma rejeição fica solta (S12)", async () => {
    const soltas: unknown[] = [];
    const ouvir = (e: unknown) => soltas.push(e);
    process.on("unhandledRejection", ouvir);
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      admin();
      estado.modelo = new MockLanguageModelV4({
        // o provedor que ignora o aborto e, depois do prazo, pede uma ferramenta
        doGenerate: async () => {
          await new Promise((ok) => setTimeout(ok, 120));
          return passoFerramentas(["resumo_periodo", { periodo: "hoje" }]) as never;
        },
      });
      // a leitura daquela ferramenta falharia no banco (a rejeição que ficaria solta)
      const usuario = ctx("admin", undefined, { falhar: { dashboard_periodo: "boom" } });
      const r = await perguntarConsultoraLogica(
        usuario.ctx,
        { pergunta: "Como foi hoje?", historico: [], geracao: 10 },
        { prazoMs: 50 },
      );
      expect(r).toMatchObject({ ok: false, erro: "demorou" });
      await new Promise((ok) => setTimeout(ok, 300));
      expect(soltas).toEqual([]);
      expect(usuario.rpcs.filter((x) => x.nome === "dashboard_periodo")).toEqual([]);
    } finally {
      process.off("unhandledRejection", ouvir);
      avisos.mockRestore();
    }
  });

  it("nenhuma chamada ao modelo começa depois do prazo (S1, rodada 2)", async () => {
    const rpcs = admin();
    const pedidos = modelo([
      passoFerramentas(["resumo_periodo", { periodo: "hoje" }]),
      passoTexto("Pronto."),
    ]);
    const r = await perguntarConsultoraLogica(
      ctx("admin", undefined, { travar: ["dashboard_periodo"] }).ctx,
      { pergunta: "Como foi hoje?", historico: [], geracao: 7 },
      { prazoMs: 60 },
    );
    expect(r).toMatchObject({ ok: false, erro: "demorou" });
    await new Promise((ok) => setTimeout(ok, 200));
    // a ferramenta largou no prazo; o passo seguinte não chama o provedor
    expect(pedidos).toHaveLength(1);
    const registros = rpcs.filter((x) => x.nome === "consultora_registrar");
    expect(registros).toHaveLength(1);
    expect((registros[0]!.args["p_chamadas"] as unknown[]).length).toBe(1);
  });

  it("o registro no banco tem prazo próprio: a resposta não espera o banco para sempre (S1, rodada 2)", async () => {
    const rpcs = admin(undefined, { registroTrava: true });
    modelo([passoTexto("Posso ajudar com o atendimento.")]);
    const inicio = Date.now();
    const r = await perguntarConsultoraLogica(
      ctx().ctx,
      { pergunta: "Oi", historico: [], geracao: 8 },
      { prazoBancoMs: 50 },
    );
    expect(Date.now() - inicio).toBeLessThan(1000);
    expect(r).toMatchObject({
      ok: true,
      texto: "Posso ajudar com o atendimento.",
      conferida: true,
    });
    expect(rpcs.filter((x) => x.nome === "consultora_registrar")).toHaveLength(1);
  }, 3000);

  it("a chamada que não termina nem com o aborto: o registro fecha na graça, e o que chegar depois não duplica (S1, rodada 2)", async () => {
    const rpcs = admin();
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => {});
    estado.modelo = new MockLanguageModelV4({
      doGenerate: async () => {
        await new Promise((ok) => setTimeout(ok, 400));
        return passoTexto("Tarde demais.") as never;
      },
    });
    const inicio = Date.now();
    const r = await perguntarConsultoraLogica(
      ctx().ctx,
      { pergunta: "Oi", historico: [], geracao: 9 },
      { prazoMs: 50, gracaMs: 100 },
    );
    expect(Date.now() - inicio).toBeLessThan(350);
    expect(r).toMatchObject({ ok: false, erro: "demorou" });
    await new Promise((ok) => setTimeout(ok, 500));
    const registros = rpcs.filter((x) => x.nome === "consultora_registrar");
    expect(registros).toHaveLength(1);
    expect(registros[0]!.args["p_chamadas"]).toEqual([]);
    const codigos = avisos.mock.calls.map((c) => String(c[0]));
    expect(codigos).toContain("[consultora] registro_sem_esperar_o_modelo");
    expect(codigos).toContain("[consultora] custo_depois_do_registro");
    avisos.mockRestore();
  });

  it("o atendente não recebe o motivo da chave: sem chave, chave recusada e sem crédito viram ia_indisponivel (S2)", async () => {
    let rpcs = admin();
    let pedidos = modelo([passoTexto("x")]);
    for (const motivo of ["sem_chave", "chave_fora_de_uso"]) {
      estado.chave = { ok: false, motivo };
      expect(
        await perguntarConsultoraLogica(ctx("atendente").ctx, {
          pergunta: "Oi",
          historico: [],
          geracao: 1,
        }),
      ).toEqual({ ok: false, erro: "ia_indisponivel", geracao: 1 });
    }
    expect(rpcs).toEqual([]);
    expect(pedidos).toEqual([]);
    // a chave recusada e a falta de crédito no provedor, depois da reserva
    estado.chave = { ok: true, chave: CHAVE, status: "ativa" };
    for (const [statusCode, message] of [
      [401, "invalid x-api-key"],
      [402, "payment required"],
    ] as const) {
      rpcs = admin();
      pedidos = modelo([
        () => {
          throw new APICallError({ message, url: "u", requestBodyValues: {}, statusCode });
        },
      ]);
      const atendente = await perguntarConsultoraLogica(ctx("atendente").ctx, {
        pergunta: "Oi",
        historico: [],
        geracao: 2,
      });
      expect(atendente).toEqual({ ok: false, erro: "ia_indisponivel", geracao: 2, restantes: 47 });
      expect(registro(rpcs)!.args["p_resultado"]).toBe("falhou");
    }
    // o admin continua lendo o motivo
    rpcs = admin();
    modelo([
      () => {
        throw new APICallError({
          message: "payment required",
          url: "u",
          requestBodyValues: {},
          statusCode: 402,
        });
      },
    ]);
    expect(
      await perguntarConsultoraLogica(ctx("admin").ctx, {
        pergunta: "Oi",
        historico: [],
        geracao: 3,
      }),
    ).toEqual({ ok: false, erro: "sem_credito", geracao: 3, restantes: 47 });
  });

  it("sem chave: sem_ia, sem reservar e sem provedor; a chave fora de uso também", async () => {
    const rpcs = admin();
    const pedidos = modelo([passoTexto("x")]);
    estado.chave = { ok: false, motivo: "sem_chave" };
    expect(
      await perguntarConsultoraLogica(ctx().ctx, { pergunta: "Oi", historico: [], geracao: 1 }),
    ).toEqual({ ok: false, erro: "sem_ia", geracao: 1 });
    estado.chave = { ok: false, motivo: "chave_fora_de_uso" };
    expect(
      (await perguntarConsultoraLogica(ctx().ctx, { pergunta: "Oi", historico: [], geracao: 1 }))
        .ok,
    ).toBe(false);
    expect(rpcs).toEqual([]);
    expect(pedidos).toEqual([]);
  });

  it("o teto e a pergunta no ar: recusa sem chamar o provedor nem registrar", async () => {
    let rpcs = admin({
      ok: false,
      motivo: "teto",
      teto: 50,
      usadas: 50,
      voltaEm: "2026-11-28T03:00:00+00:00",
    });
    let pedidos = modelo([passoTexto("x")]);
    expect(
      await perguntarConsultoraLogica(ctx().ctx, { pergunta: "Oi", historico: [], geracao: 2 }),
    ).toEqual({
      ok: false,
      erro: "teto",
      geracao: 2,
      voltaEm: "2026-11-28T03:00:00+00:00",
      restantes: 0,
    });
    expect(pedidos).toEqual([]);
    expect(registro(rpcs)).toBeUndefined();
    rpcs = admin({ ok: false, motivo: "ocupada", prazo: "x" });
    pedidos = modelo([passoTexto("x")]);
    expect(
      await perguntarConsultoraLogica(ctx().ctx, { pergunta: "Oi", historico: [], geracao: 2 }),
    ).toEqual({ ok: false, erro: "ocupada", geracao: 2 });
    expect(pedidos).toEqual([]);
  });

  it("sem membro ativo: sem_acesso, antes da chave; pergunta vazia ou longa: pergunta_invalida", async () => {
    const rpcs = admin();
    expect(
      await perguntarConsultoraLogica(ctx("admin", null).ctx, {
        pergunta: "Oi",
        historico: [],
        geracao: 0,
      }),
    ).toEqual({ ok: false, erro: "sem_acesso", geracao: 0 });
    expect(
      await perguntarConsultoraLogica(ctx().ctx, { pergunta: "  ", historico: [], geracao: 0 }),
    ).toEqual({ ok: false, erro: "pergunta_invalida", geracao: 0 });
    expect(
      (
        await perguntarConsultoraLogica(ctx().ctx, {
          pergunta: "x".repeat(501),
          historico: [],
          geracao: 0,
        })
      ).ok,
    ).toBe(false);
    expect(rpcs).toEqual([]);
  });

  it("com a OpenAI, a folga do raciocínio no limite de saída e o raciocínio no low; com a Anthropic, 500 (30/11/2026)", async () => {
    admin();
    estado.chave = {
      ok: true,
      chave: { ...CHAVE, provedor: "openai", modelo: "gpt-6-luna" },
      status: "ativa",
    };
    let pedidos = modelo([passoTexto("Posso ajudar com o atendimento.")]);
    await perguntarConsultoraLogica(ctx().ctx, { pergunta: "Oi", historico: [], geracao: 1 });
    expect(pedidos[0]!.maxOutputTokens).toBe(2000);
    expect(pedidos[0]!.providerOptions).toEqual({
      openai: { store: false, reasoningEffort: "low", reasoningSummary: null },
    });
    estado.chave = { ok: true, chave: CHAVE, status: "ativa" };
    pedidos = modelo([passoTexto("Posso ajudar com o atendimento.")]);
    await perguntarConsultoraLogica(ctx().ctx, { pergunta: "Oi", historico: [], geracao: 2 });
    expect(pedidos[0]!.maxOutputTokens).toBe(500);
    expect(pedidos[0]!.providerOptions).toEqual({});
  });

  it("o limite de saída acaba sem texto: a frase segura, com saida_cortada e o custo no registro (30/11/2026)", async () => {
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const rpcs = admin();
      modelo([
        passoFerramentas(["resumo_periodo", { periodo: "hoje" }], ["agora", {}]),
        {
          // o raciocínio gastou o limite: status incomplete, nenhum texto
          content: [],
          finishReason: { unified: "length" as const, raw: "max_output_tokens" },
          usage: uso(1500, 500),
          warnings: [],
        } as unknown as ReturnType<typeof passoTexto>,
      ]);
      const r = await perguntarConsultoraLogica(ctx().ctx, {
        pergunta: "Como foi o atendimento hoje? Algum lead precisa de mim?",
        historico: [],
        geracao: 1,
      });
      expect(r).toMatchObject({ ok: true, texto: FRASE_SEGURA, conferida: false });
      const codigos = avisos.mock.calls.map((c) => c[0]);
      expect(codigos).toContain("[consultora] saida_cortada");
      expect(codigos).toContain("[consultora] resposta_reprovada_vazia");
      const reg = registro(rpcs)!;
      expect(reg.args["p_resultado"]).toBe("respondida");
      const linhas = reg.args["p_chamadas"] as Record<string, unknown>[];
      expect(linhas.map((l) => [l["passo"], l["tokens_saida"]])).toEqual([
        [1, 50],
        [2, 500],
      ]);
    } finally {
      avisos.mockRestore();
    }
  });

  it("a pergunta fica no waitUntil da requisição: fechar a aba não corta o registro (30/11/2026)", async () => {
    const rpcs = admin();
    modelo([passoFerramentas(["resumo_periodo", { periodo: "hoje" }]), passoTexto("Pronto.")]);
    const segurar = vi.fn();
    const resposta = comContextoDeExecucao({ waitUntil: segurar }, () =>
      perguntarConsultoraLogica(ctx().ctx, {
        pergunta: "Como foi hoje?",
        historico: [],
        geracao: 1,
      }),
    );
    try {
      // protegida logo ao começar, antes da reserva: a desconexão do navegador não corta nada
      expect(segurar).toHaveBeenCalledTimes(1);
      expect(rpcs).toEqual([]);
      // a promessa protegida só termina depois do registro, que fecha a reserva com o custo
      await segurar.mock.calls[0]![0];
      expect(rpcs.map((x) => x.nome)).toEqual(["consultora_reservar", "consultora_registrar"]);
      expect(registro(rpcs)!.args["p_resultado"]).toBe("respondida");
    } finally {
      // a pergunta termina aqui, mesmo se a conferência acima falhar: nada fica no ar para o teste seguinte
      await expect(resposta).resolves.toMatchObject({ ok: true, texto: "Pronto." });
    }
  });

  it("a resposta com número solto vira a frase segura, com os botões das ferramentas usadas", async () => {
    admin();
    modelo([
      passoFerramentas(["agora", {}]),
      passoTexto("Tem 2 conversas esperando. Nenhum lead novo."),
    ]);
    const r = await perguntarConsultoraLogica(ctx().ctx, {
      pergunta: "Quem espera?",
      historico: [],
      geracao: 1,
    });
    expect(r).toMatchObject({
      ok: true,
      texto: FRASE_SEGURA,
      conferida: false,
      telas: [{ area: "chat", botao: "Abrir o Chat" }],
    });
  });

  it("as respostas reais do ensaio de 30/11/2026 (banco recém-criado, tudo zero): o marcador no meio da frase vira o nome da tela; o rótulo em dobro, quem evita são as instruções (o servidor não reescreve)", async () => {
    const zero = {
      conversas: 0,
      leadsNovos: 0,
      recebidas: 0,
      enviadas: 0,
      passados: { ninaPassou: 0, falha: 0, porMotivo: {} },
    };
    const agoraZero = {
      aguardando: { total: 0, maisAntigaDesde: null, itens: [] },
      naoLidas: { conversas: 0, mensagens: 0 },
      comQuem: { nina: 0, membros: [], celular: 0 },
      ninaAtiva: { conversas: 0, digitando: null },
      kanban: [],
      esfriando: 0,
      porEtapa: [],
    };
    const usuario = () =>
      clienteDoUsuario({
        periodo: { atual: zero, anterior: zero },
        rpc: { dashboard_agora: agoraZero },
      }).cliente as never;
    // 1. "Como foi o atendimento hoje? Algum lead precisa de mim?" (o texto do modelo, como na bancada)
    admin();
    modelo([
      passoFerramentas(["resumo_periodo", { periodo: "hoje" }], ["agora", {}]),
      passoTexto(
        "Hoje, conversas: {{m:c1.conversas}}; leads novos: {{m:c1.leads_novos}}; mensagens recebidas: {{m:c1.recebidas}} e enviadas: {{m:c1.enviadas}}. Agora há {{m:c2.aguardando}} conversas esperando a equipe. Veja o atendimento no [[tela:dashboard]] e as conversas no [[tela:chat]].",
      ),
    ]);
    const r1 = await perguntarConsultoraLogica(
      { supabase: usuario(), userId: "u1" },
      {
        pergunta: "Como foi o atendimento hoje? Algum lead precisa de mim?",
        historico: [],
        geracao: 1,
      },
    );
    expect(r1).toMatchObject({
      ok: true,
      conferida: true,
      // o texto que o modelo escrevia antes das instruções novas: o servidor não mexe no rótulo (só
      // expande), e o marcador no meio da frase vira o nome da tela. Com as instruções novas, o modelo
      // deixou de escrever assim (bancada real com o GPT-6 Luna, 30/11/2026)
      texto:
        "Hoje, conversas: 0 conversas; leads novos: 0 leads novos; mensagens recebidas: 0 mensagens recebidas e enviadas: 0 mensagens enviadas. Agora há 0 conversas esperando alguém da equipe conversas esperando a equipe. Veja o atendimento no Dashboard e as conversas no Chat.",
      telas: [
        { area: "dashboard", botao: "Abrir o Dashboard" },
        { area: "chat", botao: "Abrir o Chat" },
      ],
    });
    // 2. "Quantos leads chegaram hoje?"
    admin();
    modelo([
      passoFerramentas(["resumo_periodo", { periodo: "hoje" }]),
      passoTexto("Hoje chegaram {{m:c1.leads_novos}} leads."),
    ]);
    const r2 = await perguntarConsultoraLogica(
      { supabase: usuario(), userId: "u1" },
      { pergunta: "Quantos leads chegaram hoje?", historico: [], geracao: 2 },
    );
    expect(r2).toMatchObject({ ok: true, conferida: true, texto: "Hoje chegaram 0 leads novos leads." });
  });

  it("o provedor recusa o modelo barato: a mesma pergunta repete uma vez com o do cérebro", async () => {
    const rpcs = admin();
    let n = 0;
    estado.modelo = new MockLanguageModelV4({
      doGenerate: async () => {
        n += 1;
        if (n === 1)
          throw new APICallError({
            message: "model not found",
            url: "u",
            requestBodyValues: {},
            statusCode: 404,
          });
        return passoTexto("Posso ajudar com o atendimento.") as never;
      },
    });
    const r = await perguntarConsultoraLogica(ctx().ctx, {
      pergunta: "Oi",
      historico: [],
      geracao: 1,
    });
    expect(r).toMatchObject({
      ok: true,
      texto: "Posso ajudar com o atendimento.",
      conferida: true,
    });
    expect(estado.modelosCriados).toEqual(["claude-haiku-5-5", "claude-opus-5-5"]);
    const linhas = registro(rpcs)!.args["p_chamadas"] as Record<string, unknown>[];
    expect(linhas.map((l) => l["modelo"])).toEqual(["claude-opus-5-5"]);
  });

  it("a chave recusada no meio: chave_fora_de_uso, e o registro fecha a reserva como falhou", async () => {
    const rpcs = admin();
    modelo([
      () => {
        throw new APICallError({
          message: "invalid x-api-key",
          url: "u",
          requestBodyValues: {},
          statusCode: 401,
        });
      },
    ]);
    const r = await perguntarConsultoraLogica(ctx().ctx, {
      pergunta: "Oi",
      historico: [],
      geracao: 1,
    });
    expect(r).toEqual({ ok: false, erro: "chave_fora_de_uso", geracao: 1, restantes: 47 });
    expect(estado.modelosCriados).toEqual(["claude-haiku-5-5"]);
    expect(registro(rpcs)!.args).toEqual({
      p_pergunta: "p1",
      p_resultado: "falhou",
      p_chamadas: [],
    });
  });

  it("o último passo é sempre sem ferramentas, e o laço para nele", async () => {
    admin();
    const pedidos = modelo([
      passoFerramentas(["situacao", {}]),
      passoFerramentas(["agora", {}]),
      passoFerramentas(["contexto", {}]),
      passoTexto("Está tudo certo. [[tela:dashboard]]"),
    ]);
    const r = await perguntarConsultoraLogica(ctx().ctx, {
      pergunta: "Tudo bem?",
      historico: [],
      geracao: 1,
    });
    expect(pedidos).toHaveLength(MAX_PASSOS);
    expect(pedidos.slice(0, 3).every((p) => (p.tools?.length ?? 0) > 0)).toBe(true);
    expect(pedidos[3]!.tools ?? []).toEqual([]);
    expect(r).toMatchObject({ ok: true, texto: "Está tudo certo." });
  });

  it("o orçamento acabou num passo: o seguinte já é a resposta, sem ferramentas", async () => {
    admin();
    const muitas = Array.from(
      { length: 7 },
      () => ["situacao", {}] as [string, Record<string, unknown>],
    );
    const pedidos = modelo([passoFerramentas(...muitas), passoTexto("Pronto.")]);
    await perguntarConsultoraLogica(ctx().ctx, {
      pergunta: "Tudo bem?",
      historico: [],
      geracao: 1,
    });
    expect(pedidos).toHaveLength(2);
    expect(pedidos[1]!.tools ?? []).toEqual([]);
  });

  it("o atendente não tem a ferramenta de custo; o histórico vai com os números mascarados e sem o nome", async () => {
    admin();
    const pedidos = modelo([passoTexto("Olá.")]);
    await perguntarConsultoraLogica(ctx("atendente").ctx, {
      pergunta: "E ontem?",
      historico: [{ pergunta: "Como foi hoje?", resposta: "Chegaram 12 leads novos (hoje)." }],
      geracao: 1,
    });
    const nomes = (pedidos[0]!.tools ?? []).map((t) => t.name);
    expect(nomes).not.toContain("custo");
    expect(nomes).toContain("resumo_periodo");
    const prompt = JSON.stringify(pedidos[0]!.prompt);
    expect(prompt).toContain("Chegaram # leads novos (hoje).");
    expect(prompt).not.toContain("12 leads");
    expect(prompt).toContain("(atendente)");
    expect(prompt).not.toContain("Ana Teste");
  });
});

describe("consultora: o estado do painel", () => {
  it("com chave: disponível e quantas restam; sem chave: sem_ia (o atendente: indisponivel); no teto: indisponível", async () => {
    admin();
    expect(await estadoConsultoraLogica(ctx().ctx)).toEqual({
      ok: true,
      disponivel: true,
      motivo: null,
      restantes: 8,
    });
    estado.chave = { ok: false, motivo: "sem_chave" };
    expect(await estadoConsultoraLogica(ctx("admin").ctx)).toEqual({
      ok: true,
      disponivel: false,
      motivo: "sem_ia",
      restantes: null,
    });
    // o atendente não distingue a falta de chave da chave recusada (S2)
    for (const motivo of ["sem_chave", "chave_fora_de_uso"]) {
      estado.chave = { ok: false, motivo };
      expect(await estadoConsultoraLogica(ctx("atendente").ctx)).toEqual({
        ok: true,
        disponivel: false,
        motivo: "indisponivel",
        restantes: null,
      });
    }
    estado.chave = { ok: false, motivo: "chave_fora_de_uso" };
    expect(await estadoConsultoraLogica(ctx("admin").ctx)).toMatchObject({
      motivo: "chave_fora_de_uso",
    });
    estado.chave = { ok: true, chave: CHAVE, status: "ativa" };
    const falso = criarClienteFalso({
      rpc: (nome) =>
        nome === "consultora_uso" ? { data: { restantes: 0 }, error: null } : undefined,
    });
    estado.admin = falso.cliente;
    expect(await estadoConsultoraLogica(ctx().ctx)).toEqual({
      ok: true,
      disponivel: false,
      motivo: "teto",
      restantes: 0,
    });
    expect(await estadoConsultoraLogica(ctx("admin", null).ctx)).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
  });
});
