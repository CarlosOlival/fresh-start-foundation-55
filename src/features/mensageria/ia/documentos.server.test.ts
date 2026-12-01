// @vitest-environment node
// A consulta a documentos do Contexto, versão 2 (spec): o pedido ao
// modelo (o documento primeiro, com o ponto de cache explícito de cada provedor; a pergunta por
// último; o OpenRouter só com a leitura nativa de PDF), o catálogo da versão e as travas da
// ferramenta consultar_documento (limite, repetição e a promessa da ligação).
import { describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({
  documentos: [] as Record<string, unknown>[],
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        in: async (_coluna: string, ids: string[]) => ({
          data: banco.documentos.filter((d) => ids.includes(String(d["id"]))),
          error: null,
        }),
      }),
    }),
  },
}));

const { ateOPrazo, catalogoDaVersao, pedidoAoDocumento, SISTEMA_CONSULTA } =
  await import("./documentos.server");
const { criarFerramentas, MAX_CONSULTAS_RODADA } = await import("./ferramentas.server");

const DOC = { id: "11111111-1111-4111-8111-111111111111" };
const PDF = { tipo: "url" as const, url: "https://banco.exemplo/assinado/doc?token=abc" };

describe("pedidoAoDocumento", () => {
  it("Anthropic: o PDF por link com o ponto de cache na parte do documento, e a pergunta por último", () => {
    const p = pedidoAoDocumento(
      { provedor: "anthropic" },
      DOC,
      PDF,
      "Quanto custa?",
      SISTEMA_CONSULTA,
    );
    expect(p.system).toBe(SISTEMA_CONSULTA);
    const [doc, pergunta] = (p.messages[0] as { content: Record<string, unknown>[] }).content;
    expect(doc).toMatchObject({
      type: "file",
      mediaType: "application/pdf",
      providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
    });
    expect(String(doc!["data"])).toBe(PDF.url);
    expect(pergunta).toEqual({ type: "text", text: "Quanto custa?" });
    // o ponto do topo (o da rodada) não vai: ele ficaria na pergunta, que muda a cada consulta
    expect(p.providerOptions["anthropic"]).toBeUndefined();
  });

  it("OpenAI: o ponto explícito no documento e a chave de cache do documento (medição de 26/11/2026)", () => {
    const p = pedidoAoDocumento(
      { provedor: "openai" },
      DOC,
      PDF,
      "Quanto custa?",
      SISTEMA_CONSULTA,
    );
    const [doc] = (p.messages[0] as { content: Record<string, unknown>[] }).content;
    expect(doc!["providerOptions"]).toEqual({
      openai: { promptCacheBreakpoint: { mode: "explicit" } },
    });
    expect(p.providerOptions["openai"]).toMatchObject({
      store: false,
      promptCacheKey: `nina-doc-${DOC.id}`,
    });
  });

  it("OpenRouter: o PDF só pela leitura nativa (sem OCR); o texto vai como texto", () => {
    const p = pedidoAoDocumento({ provedor: "openrouter" }, DOC, PDF, "x", SISTEMA_CONSULTA);
    expect(p.providerOptions["openrouter"]).toEqual({
      plugins: [{ id: "file-parser", pdf: { engine: "native" } }],
    });
    // o SDK descarta o ponto de cache da parte do PDF por link: ele vai na parte logo depois
    const partes = (p.messages[0] as { content: Record<string, unknown>[] }).content;
    expect(partes.map((c) => c["type"])).toEqual(["file", "text", "text"]);
    expect(partes[0]!["providerOptions"]).toBeUndefined();
    expect(partes[1]).toEqual({
      type: "text",
      text: "(fim do documento)",
      providerOptions: { openrouter: { cacheControl: { type: "ephemeral" } } },
    });
    const t = pedidoAoDocumento(
      { provedor: "openrouter" },
      DOC,
      { tipo: "texto", texto: "# Horário\n8h às 18h" },
      "Que horas abre?",
      SISTEMA_CONSULTA,
    );
    expect(t.providerOptions["openrouter"]).toBeUndefined();
    const [doc] = (t.messages[0] as { content: Record<string, unknown>[] }).content;
    expect(doc).toMatchObject({
      type: "text",
      text: "<documento>\n# Horário\n8h às 18h\n</documento>",
    });
  });
});

describe("ateOPrazo", () => {
  it("o Storage lento não passa do prazo: lança o motivo do sinal", async () => {
    const c = new AbortController();
    const espera = ateOPrazo(() => new Promise<string>(() => {}), c.signal);
    c.abort(new Error("prazo"));
    await expect(espera).rejects.toThrow("prazo");
    await expect(ateOPrazo(async () => 1, new AbortController().signal)).resolves.toBe(1);
  });

  it("com o sinal já abortado, a operação nem começa (nenhuma promessa fica sem quem a espere)", async () => {
    const c = new AbortController();
    c.abort(new Error("prazo"));
    const operacao = vi.fn(async () => 1);
    await expect(ateOPrazo(operacao, c.signal)).rejects.toThrow("prazo");
    expect(operacao).not.toHaveBeenCalled();
  });
});

describe("catalogoDaVersao", () => {
  it("na ordem da versão, numerado de 1 em diante; o que sumiu fica de fora", async () => {
    banco.documentos = [
      { id: "d1", nome: "a.pdf", mime: "application/pdf", descricao: "A", tokens: 10 },
      { id: "d2", nome: "b.md", mime: "text/markdown", descricao: "B", tokens: 20 },
    ];
    expect(await catalogoDaVersao(["d2", "sumiu", "d1"])).toEqual([
      { id: "d2", nome: "b.md", mime: "text/markdown", descricao: "B", tokens: 20, numero: 1 },
      { id: "d1", nome: "a.pdf", mime: "application/pdf", descricao: "A", tokens: 10, numero: 2 },
    ]);
    expect(await catalogoDaVersao(null)).toEqual([]);
  });
});

describe("consultar_documento: as travas", () => {
  const documentos = [
    { id: "d1", numero: 1, nome: "a.pdf", mime: "application/pdf", descricao: "A", tokens: 10 },
  ];
  type Executavel = { execute: (entrada: unknown, opcoes: unknown) => Promise<unknown> };
  const rodar = (f: Record<string, unknown>, nome: string, entrada: unknown) =>
    (f[nome] as Executavel).execute(entrada, { toolCallId: "t", messages: [] });

  it("só existe na rodada de conversa com documento e com quem consulte", () => {
    const consultar = vi.fn();
    expect(
      "consultar_documento" in
        criarFerramentas({ rodadaId: "r", etapas: [], documentos, consultar }),
    ).toBe(true);
    expect(
      "consultar_documento" in
        criarFerramentas({ rodadaId: "r", etapas: [], documentos: [], consultar }),
    ).toBe(false);
    expect(
      "consultar_documento" in
        criarFerramentas({ rodadaId: "r", etapas: [], documentos, consultar, tipo: "retorno" }),
    ).toBe(false);
  });

  it("número que não existe volta com os permitidos; a mesma pergunta não consulta de novo; no máximo 2", async () => {
    const consultar = vi.fn(async () => ({ ok: true as const, resposta: "R$ 200" }));
    const f = criarFerramentas({ rodadaId: "r", etapas: [], documentos, consultar });
    expect(await rodar(f, "consultar_documento", { documento: 9, pergunta: "x" })).toEqual({
      erro: "documento_nao_existe",
      permitidas: ["1"],
    });
    expect(await rodar(f, "consultar_documento", { documento: 1, pergunta: "Preço?" })).toEqual({
      ok: true,
      resposta: "R$ 200",
    });
    // a mesma pergunta (sem diferença de caixa e de espaço nas pontas): a resposta já obtida
    expect(await rodar(f, "consultar_documento", { documento: 1, pergunta: " preço? " })).toEqual({
      ok: true,
      resposta: "R$ 200",
    });
    expect(consultar).toHaveBeenCalledTimes(1);
    await rodar(f, "consultar_documento", { documento: 1, pergunta: "Prazo?" });
    expect(MAX_CONSULTAS_RODADA).toBe(2);
    expect(
      await rodar(f, "consultar_documento", { documento: 1, pergunta: "Garantia?" }),
    ).toMatchObject({
      erro: "limite_consultas",
    });
    expect(consultar).toHaveBeenCalledTimes(2);
  });

  it("o responder no mesmo passo da consulta é recusado", async () => {
    const passo = { marcarRecusado: false, consultou: false };
    const f = criarFerramentas({
      rodadaId: "r",
      etapas: [],
      documentos,
      passo,
      consultar: async () => ({ ok: true, resposta: "x" }),
    });
    await rodar(f, "consultar_documento", { documento: 1, pergunta: "Preço?" });
    expect(
      await rodar(f, "responder", { bolhas: ["Custa R$ 1."], espera_resposta: "nao" }),
    ).toMatchObject({
      erro: "consulta_no_passo",
    });
  });

  it("depois da ligação, a consulta que falhou não deixa terminar com sem_resposta", async () => {
    const f = criarFerramentas({
      rodadaId: "r",
      etapas: [],
      documentos,
      depoisDaLigacao: true,
      consultar: async () => ({ erro: "falhou" as const }),
    });
    expect(
      await rodar(f, "consultar_documento", { documento: 1, pergunta: "Preço?" }),
    ).toMatchObject({
      erro: "consulta_falhou",
      orientacao: expect.stringContaining("passar_para_humano"),
    });
    expect(await rodar(f, "sem_resposta", { motivo: "nada a mandar" })).toMatchObject({
      erro: "consulta_falhou",
    });
  });

  it("depois da ligação, o limite de consultas também não deixa terminar com sem_resposta", async () => {
    const f = criarFerramentas({
      rodadaId: "r",
      etapas: [],
      documentos,
      depoisDaLigacao: true,
      consultar: async () => ({ ok: true as const, resposta: "x" }),
    });
    await rodar(f, "consultar_documento", { documento: 1, pergunta: "Preço?" });
    await rodar(f, "consultar_documento", { documento: 1, pergunta: "Prazo?" });
    expect(
      await rodar(f, "consultar_documento", { documento: 1, pergunta: "Garantia?" }),
    ).toMatchObject({
      erro: "limite_consultas",
    });
    expect(await rodar(f, "sem_resposta", { motivo: "nada" })).toMatchObject({
      erro: "consulta_falhou",
    });
  });

  it("depois da ligação, um número que não existe também não deixa terminar com sem_resposta", async () => {
    const f = criarFerramentas({
      rodadaId: "r",
      etapas: [],
      documentos,
      depoisDaLigacao: true,
      consultar: async () => ({ ok: true as const, resposta: "x" }),
    });
    await rodar(f, "consultar_documento", { documento: 7, pergunta: "Preço?" });
    expect(await rodar(f, "sem_resposta", { motivo: "nada" })).toMatchObject({
      erro: "consulta_falhou",
    });
  });

  it("depois da ligação, a consulta de entrada inválida (marcada no fim do passo) também recusa sem_resposta", async () => {
    const rodada = { semTempoConsulta: false, consultaFalhou: true };
    const f = criarFerramentas({
      rodadaId: "r",
      etapas: [],
      documentos,
      depoisDaLigacao: true,
      rodada,
      consultar: async () => ({ ok: true as const, resposta: "x" }),
    });
    expect(await rodar(f, "sem_resposta", { motivo: "nada" })).toMatchObject({
      erro: "consulta_falhou",
    });
  });

  it("sem tempo: a ferramenta marca a rodada para falhar como passageira", async () => {
    const rodada = { semTempoConsulta: false };
    const f = criarFerramentas({
      rodadaId: "r",
      etapas: [],
      documentos,
      rodada,
      consultar: async () => ({ erro: "sem_tempo" as const }),
    });
    expect(await rodar(f, "consultar_documento", { documento: 1, pergunta: "Preço?" })).toEqual({
      erro: "sem_tempo",
    });
    expect(rodada.semTempoConsulta).toBe(true);
  });
});
