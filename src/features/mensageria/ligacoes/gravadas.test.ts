import { describe, expect, it } from "vitest";

import {
  ativacaoAbandonada,
  callbacksGravados,
  criadosNaAtivacao,
  lerLigacoesGravadas,
  manterLigacoes,
  origemLegadaValida,
  urlDoCallbackGravado,
} from "./gravadas";
import type { LigacoesGravadas } from "./tipos";

describe("lerLigacoesGravadas", () => {
  it("sem a chave, ou fora do formato de objeto: null", () => {
    expect(lerLigacoesGravadas({})).toBeNull();
    expect(lerLigacoesGravadas(null)).toBeNull();
    expect(lerLigacoesGravadas({ ligacoes: "x" })).toBeNull();
    expect(lerLigacoesGravadas({ ligacoes: [] })).toBeNull();
  });

  it("lê o estado e neutraliza o que vier fora do formato", () => {
    expect(
      lerLigacoesGravadas({
        wabaId: "1",
        ligacoes: {
          versao: 1,
          situacao: "inventada",
          origem: "https://nina.exemplo.com",
          numero: "+55 (11) 99999-0000",
          limiteMeta: "",
          eleven: { agenteId: "agent_1", troncoId: 7 },
          metaSip: "sim",
          pendencias: ["agente", 3],
        },
      }),
    ).toEqual({
      versao: 1,
      situacao: "com_pendencias",
      origem: "https://nina.exemplo.com",
      numero: "5511999990000",
      limiteMeta: null,
      ativadaEm: null,
      eleven: {
        segredoId: null,
        webhookId: null,
        ferramentaId: null,
        agenteId: "agent_1",
        troncoId: null,
      },
      metaSip: false,
      pendencias: ["agente"],
      atualizadaEm: "",
    });
  });

  it("guarda o atualizadaEm (D20)", () => {
    const l = lerLigacoesGravadas({
      ligacoes: { situacao: "ativando", atualizadaEm: "2026-11-12T10:00:00.000Z" },
    });
    expect(l?.atualizadaEm).toBe("2026-11-12T10:00:00.000Z");
  });

  it("guarda o reenvio que a ativação deixou (seção 23); outro valor fica de fora", () => {
    const com = (reenvio: unknown) =>
      lerLigacoesGravadas({ ligacoes: { situacao: "ativa", reenvio } });
    expect(com("ligado")?.reenvio).toBe("ligado");
    expect(com("pendente")?.reenvio).toBe("pendente");
    expect(com("sim")).not.toHaveProperty("reenvio");
    expect(com(true)).not.toHaveProperty("reenvio");
  });
});

describe("ativação abandonada (D20)", () => {
  const AGORA = Date.parse("2026-11-12T10:00:00.000Z");
  const ativando = (atualizadaEm: unknown, extra: Record<string, unknown> = {}) =>
    lerLigacoesGravadas({ ligacoes: { situacao: "ativando", atualizadaEm, ...extra } })!;

  it("ativando parado há mais de 2 minutos, ou sem o campo (estado antigo), é abandonado", () => {
    const limite = 2 * 60 * 1000;
    expect(ativacaoAbandonada(ativando("2026-11-12T09:59:00.000Z"), AGORA, limite)).toBe(false);
    expect(ativacaoAbandonada(ativando("2026-11-12T09:58:00.000Z"), AGORA, limite)).toBe(false);
    expect(ativacaoAbandonada(ativando("2026-11-12T09:57:59.000Z"), AGORA, limite)).toBe(true);
    expect(ativacaoAbandonada(ativando(undefined), AGORA, limite)).toBe(true);
    expect(ativacaoAbandonada(ativando("ontem"), AGORA, limite)).toBe(true);
    // só a ativação para no meio
    const ativa = lerLigacoesGravadas({ ligacoes: { situacao: "ativa" } })!;
    expect(ativacaoAbandonada(ativa, AGORA, limite)).toBe(false);
  });

  it("o que foi criado: a Meta (metaSip) e os ids não nulos, na ordem da desmontagem", () => {
    expect(
      criadosNaAtivacao(ativando("", { metaSip: true, eleven: { segredoId: "s", agenteId: "a" } })),
    ).toEqual(["meta", "agente", "segredo"]);
    expect(criadosNaAtivacao(ativando(""))).toEqual([]);
  });
});

describe("manterLigacoes", () => {
  it("o texto e o modelo do pedido de permissão (ligacoesPermissao) ficam, mesmo com o token novo (spec, seção 3)", () => {
    const pedido = { versao: 1, texto: "Posso te ligar?", modelo: null, atualizadoEm: "x" };
    const r = manterLigacoes(
      {
        parametros: { phoneId: "1", wabaId: "9", ligacoesPermissao: pedido },
        segredos: { token: "a" },
      },
      { parametros: { phoneId: "1", wabaId: "9" }, segredos: { token: "b" } },
    );
    expect(r.parametros["ligacoesPermissao"]).toEqual(pedido);
  });

  it("copia o estado e os dois segredos das ligações para a conexão regravada", () => {
    const r = manterLigacoes(
      {
        parametros: { phoneId: "1", wabaId: "velho", ligacoes: { versao: 1 } },
        segredos: { token: "velho", ligacaoToken: "t", ligacaoHmac: "h" },
      },
      { parametros: { phoneId: "1" }, segredos: { token: "novo", appSecret: "a" } },
    );
    expect(r).toEqual({
      parametros: { phoneId: "1", ligacoes: { versao: 1 } },
      segredos: { token: "novo", appSecret: "a", ligacaoToken: "t", ligacaoHmac: "h" },
    });
  });

  it("a verificação (seção 21) fica com o mesmo phoneId e o mesmo token", () => {
    const el = { versao: 1, elegivel: false };
    const r = manterLigacoes(
      {
        parametros: { phoneId: "1", wabaId: "velho", ligacoesElegibilidade: el },
        segredos: { token: "t" },
      },
      { parametros: { phoneId: "1", wabaId: "consertado" }, segredos: { token: "t" } },
    );
    expect(r.parametros).toEqual({ phoneId: "1", wabaId: "consertado", ligacoesElegibilidade: el });
  });

  it.each([
    ["outro token", { phoneId: "1" }, { token: "novo" }],
    ["outro phoneId", { phoneId: "2" }, { token: "t" }],
    ["sem phoneId", {}, { token: "t" }],
    ["sem token", { phoneId: "1" }, {}],
  ])("a verificação cai com %s: o que ela conferiu mudou", (_n, parametros, segredos) => {
    const r = manterLigacoes(
      {
        parametros: { phoneId: "1", ligacoesElegibilidade: { versao: 1 } },
        segredos: { token: "t" } as Record<string, string>,
      },
      { parametros, segredos: segredos as Record<string, string> },
    );
    expect(r.parametros).not.toHaveProperty("ligacoesElegibilidade");
  });

  it("sem ligações antes, nada muda", () => {
    const novos = { parametros: { phoneId: "1" }, segredos: { token: "novo" } };
    expect(manterLigacoes({ parametros: {}, segredos: {} }, novos)).toEqual(novos);
  });
});

describe("o estado das ligações pela edge (spec, §5)", () => {
  const REF = "abcdefghij0123456789";
  const ID = "c0ffee00-abcd-4ef0-8123-0000000000aa";
  const base = {
    versao: 1,
    situacao: "ativa",
    numero: "5511900000000",
    limiteMeta: "TIER_2K",
    ativadaEm: "2026-11-27T12:00:00.000Z",
    eleven: { agenteId: "agent_1" },
    metaSip: true,
    pendencias: [],
    atualizadaEm: "2026-11-27T12:00:00.000Z",
  };
  /** O estado novo: a origem vazia e o marcador viaEdge. */
  const novo = { ...base, origem: "", viaEdge: true };
  /** O legado: a origem publicada, sem o marcador. */
  const legado = { ...base, origem: "https://nina.exemplo.com" };

  it("o leitor preserva o viaEdge e a origem vazia; o legado continua sem o marcador", () => {
    const n = lerLigacoesGravadas({ ligacoes: novo })!;
    expect(n.viaEdge).toBe(true);
    expect(n.origem).toBe("");
    const l = lerLigacoesGravadas({ ligacoes: legado })!;
    expect(l).not.toHaveProperty("viaEdge");
    expect(l.origem).toBe("https://nina.exemplo.com");
    // só o true conta como marcador
    for (const v of ["true", 1, false, null, {}]) {
      expect(
        lerLigacoesGravadas({ ligacoes: { ...base, origem: "", viaEdge: v } }),
      ).not.toHaveProperty("viaEdge");
    }
  });

  it("as gravações preservam o marcador: a cópia {...estado} e o manterLigacoes", () => {
    const n = lerLigacoesGravadas({ ligacoes: novo })!;
    // o padrão das gravações (agentes-ligacao, saida, desmontagem): espalhar o estado lido
    const regravado: LigacoesGravadas = { ...n, saida: true, atualizadaEm: "2026-11-27T13:00:00Z" };
    expect(lerLigacoesGravadas({ ligacoes: JSON.parse(JSON.stringify(regravado)) })).toMatchObject({
      viaEdge: true,
      origem: "",
      saida: true,
    });
    const mantido = manterLigacoes(
      { parametros: { phoneId: "1", ligacoes: novo }, segredos: {} },
      { parametros: { phoneId: "1" }, segredos: {} },
    );
    expect(lerLigacoesGravadas(mantido.parametros)).toMatchObject({ viaEdge: true, origem: "" });
  });

  it("os montadores: com viaEdge, as URLs da edge pelo ref; no legado, pela origem", () => {
    const n = lerLigacoesGravadas({ ligacoes: novo })!;
    const l = lerLigacoesGravadas({ ligacoes: legado })!;
    expect(callbacksGravados(n, REF, ID)).toEqual({
      inicio: `https://${REF}.supabase.co/functions/v1/nina-ligacoes/${ID}/inicio`,
      equipe: `https://${REF}.supabase.co/functions/v1/nina-ligacoes/${ID}/equipe`,
      "pos-chamada": `https://${REF}.supabase.co/functions/v1/nina-ligacoes/${ID}/pos-chamada`,
    });
    // o legado não depende do ref (nem com ele, nem sem ele)
    for (const ref of [REF, null]) {
      expect(callbacksGravados(l, ref, ID)).toEqual({
        inicio: `https://nina.exemplo.com/api/public/ligacoes/${ID}/inicio`,
        equipe: `https://nina.exemplo.com/api/public/ligacoes/${ID}/equipe`,
        "pos-chamada": `https://nina.exemplo.com/api/public/ligacoes/${ID}/pos-chamada`,
      });
    }
    expect(urlDoCallbackGravado({ origem: "https://nina.exemplo.com/" }, null, ID, "inicio")).toBe(
      `https://nina.exemplo.com/api/public/ligacoes/${ID}/inicio`,
    );
  });

  it("estado inconsistente não monta nada (quem monta não sincroniza)", () => {
    const casos: [Pick<LigacoesGravadas, "origem" | "viaEdge">, string | null][] = [
      // viaEdge sem ref válido, ou com a origem preenchida
      [{ origem: "", viaEdge: true }, null],
      [{ origem: "", viaEdge: true }, "ABCDEFGHIJ0123456789"],
      [{ origem: "https://nina.exemplo.com", viaEdge: true }, REF],
      // o legado sem origem válida
      [{ origem: "" }, REF],
      [{ origem: "http://nina.exemplo.com" }, REF],
      [{ origem: "https://nina.exemplo.com/caminho" }, REF],
      [{ origem: "https://nina.exemplo.com?x=1" }, REF],
      [{ origem: "https://id-preview--abc.lovable.app" }, REF],
      [{ origem: `https://${REF}.supabase.co` }, REF],
      [{ origem: `https://${REF}.supabase.co/functions/v1` }, REF],
      [{ origem: "nina.exemplo.com" }, REF],
    ];
    for (const [estado, ref] of casos) {
      expect(callbacksGravados(estado, ref, ID), JSON.stringify([estado, ref])).toBeNull();
    }
    // a conexão fora do formato
    expect(urlDoCallbackGravado({ origem: "", viaEdge: true }, REF, "x", "inicio")).toBeNull();
  });

  it("origemLegadaValida: só https://<host> exato, fora da prévia e do Supabase", () => {
    expect(origemLegadaValida("https://nina.exemplo.com")).toBe("https://nina.exemplo.com");
    expect(origemLegadaValida("https://nina.exemplo.com/")).toBe("https://nina.exemplo.com");
    expect(origemLegadaValida("https://Ciranda.exemplo.com")).toBeNull();
    expect(origemLegadaValida("https://u:s@nina.exemplo.com")).toBeNull();
    expect(origemLegadaValida("")).toBeNull();
  });
});
