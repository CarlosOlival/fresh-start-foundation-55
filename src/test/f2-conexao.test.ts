import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  baseEvolution,
  lerEntradaConexao,
  META_GRAPH,
  validarConexaoLogica,
  type ErroConexao,
  type Gateway,
} from "@/features/servidor/conexao";
import type { Fetch } from "@/features/servidor/http";

// Credenciais falsas, longas e únicas, para provar que nunca aparecem em nada que sai.
const TOKEN_META = "EAAGTESTEmetaTOKEN1234567890abcdefMETA";
const APP_SECRET = "appsecretTESTE0987654321fedcbaSEGREDO";
const CHAVE_ZERNIO = "sk_TESTEzernio0123456789abcdef0123456789abcdef0123456789abcdefZRN";
const TOKEN_ZAPI = "TOKENinstanciaTESTE0A1B2C3D4E5F6ZAPI";
const CLIENT_TOKEN = "CLIENTtokenTESTEf9e8d7c6b5a4CLNT";
const CHAVE_EVOLUTION = "EVOapikeyTESTE5566778899aabbccEVO";

const SEGREDOS = [TOKEN_META, APP_SECRET, CHAVE_ZERNIO, TOKEN_ZAPI, CLIENT_TOKEN, CHAVE_EVOLUTION];

const CAMPOS: Record<Exclude<Gateway, "lovable">, Record<string, string>> = {
  // o ID da conta (WABA), opcional, tem os casos dele (achado 7 da revisão do Sol, PR #40)
  meta: { phoneId: "106540352242922", token: TOKEN_META, appSecret: APP_SECRET },
  zernio: { apiKey: CHAVE_ZERNIO },
  zapi: { instanceId: "3C2A0B1C2D3E4F", instanceToken: TOKEN_ZAPI, clientToken: CLIENT_TOKEN },
  evolution: { serverUrl: "https://evolution.suaempresa.com.br/", instanceName: "vendas", apiKey: CHAVE_EVOLUTION },
};

type Chamada = { url: string; init: RequestInit };
type Resposta = { status: number; corpo?: unknown };

function resposta(r: Resposta): Response {
  const texto = r.corpo === undefined ? "" : typeof r.corpo === "string" ? r.corpo : JSON.stringify(r.corpo);
  return { status: r.status, text: async () => texto } as unknown as Response;
}

function fetchFalso(...respostas: Resposta[]): { fetch: Fetch; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  let i = 0;
  const fetch: Fetch = async (url, init) => {
    chamadas.push({ url, init: init ?? {} });
    const r = respostas[Math.min(i, respostas.length - 1)];
    i += 1;
    if (!r) throw new Error("sem resposta configurada");
    return resposta(r);
  };
  return { fetch, chamadas };
}

function fetchPendurado(): Fetch {
  return (url, init) =>
    new Promise<Response>((_ok, falhar) => {
      init?.signal?.addEventListener("abort", () => falhar(new Error(`abortado ${url} ${SEGREDOS.join(" ")}`)));
    });
}

function cabecalhos(init: RequestInit): Record<string, string> {
  return init.headers as Record<string, string>;
}

function semSegredo(resultado: unknown) {
  const json = JSON.stringify(resultado);
  for (const s of SEGREDOS) {
    expect(json).not.toContain(s);
    expect(json).not.toContain(s.slice(4, -4));
  }
}

function validar(gateway: Gateway, campos?: Record<string, string>, fetch?: Fetch, prazoMs?: number) {
  const opcoes: { fetch?: Fetch; prazoMs?: number } = {};
  if (fetch) opcoes.fetch = fetch;
  if (prazoMs !== undefined) opcoes.prazoMs = prazoMs;
  const c = campos ?? (gateway === "lovable" ? {} : CAMPOS[gateway]);
  return validarConexaoLogica({ gateway, campos: c }, opcoes);
}

type Caso = [string, Resposta, ErroConexao | "ok", string | undefined];

function rodarCasos(gateway: Exclude<Gateway, "lovable">, casos: Caso[]) {
  for (const [nome, r, esperado, campo] of casos) {
    it(`${nome} vira ${esperado}${campo ? ` (${campo})` : ""}`, async () => {
      const { fetch } = fetchFalso(r);
      const res = await validar(gateway, undefined, fetch);
      if (esperado === "ok") {
        expect(res.ok).toBe(true);
      } else {
        expect(res).toMatchObject({ ok: false, erro: esperado });
        if (!res.ok) {
          expect(res.campo).toBe(campo);
          expect(res.mensagem.length).toBeGreaterThan(20);
        }
      }
      semSegredo(res);
    });
  }
  it("tempo esgotado vira tempo_esgotado", async () => {
    const res = await validar(gateway, undefined, fetchPendurado(), 20);
    expect(res).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    semSegredo(res);
  });
}

let espioes: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
  espioes = [
    vi.spyOn(console, "log").mockImplementation(() => {}),
    vi.spyOn(console, "error").mockImplementation(() => {}),
    vi.spyOn(console, "warn").mockImplementation(() => {}),
    vi.spyOn(console, "info").mockImplementation(() => {}),
    vi.spyOn(console, "debug").mockImplementation(() => {}),
  ];
});
afterEach(() => {
  for (const e of espioes) expect(e).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe("validarConexao: Meta", () => {
  it("chama a Graph API v26.0 no phone_number_id com Bearer", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { display_phone_number: "+55 11 90000-0000", verified_name: "Casa Verde", id: "106540352242922" } });
    const res = await validar("meta", undefined, fetch);
    expect(res).toEqual({ ok: true, rotulo: "+55 11 90000-0000 · Casa Verde" });
    expect(chamadas).toHaveLength(1);
    const url = new URL(chamadas[0]!.url);
    expect(url.origin + url.pathname).toBe("https://graph.facebook.com/v26.0/106540352242922");
    expect(url.searchParams.get("fields")).toBe("display_phone_number,verified_name");
    expect(chamadas[0]!.init.method).toBe("GET");
    expect(cabecalhos(chamadas[0]!.init)["Authorization"]).toBe(`Bearer ${TOKEN_META}`);
    expect(chamadas[0]!.url).not.toContain(TOKEN_META);
    expect(chamadas[0]!.init.redirect).toBe("manual");
    expect(chamadas[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  rodarCasos("meta", [
    ["200", { status: 200, corpo: { display_phone_number: "5511900000000" } }, "ok", undefined],
    ["401", { status: 401, corpo: { error: { message: "Invalid OAuth access token", type: "OAuthException", code: 190 } } }, "credencial_invalida", "token"],
    ["400 com código 190", { status: 400, corpo: { error: { message: "Error validating access token", type: "OAuthException", code: 190 } } }, "credencial_invalida", "token"],
    ["403", { status: 403, corpo: { error: { message: "x", code: 200 } } }, "credencial_invalida", "token"],
    ["404", { status: 404, corpo: { error: { message: "x" } } }, "nao_encontrado", "phoneId"],
    ["400 com código 100", { status: 400, corpo: { error: { message: "Unsupported get request. Object with ID does not exist", type: "GraphMethodException", code: 100, error_subcode: 33 } } }, "nao_encontrado", "phoneId"],
    ["429", { status: 429, corpo: { error: { message: "x", code: 4 } } }, "servidor_inacessivel", undefined],
    ["500", { status: 500, corpo: { error: { message: "x", code: 1 } } }, "servidor_inacessivel", undefined],
    ["503", { status: 503, corpo: "Service Unavailable" }, "servidor_inacessivel", undefined],
  ]);

  it("Phone Number ID que não é número não chama a Meta", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200 });
    const res = await validar("meta", { ...CAMPOS.meta, phoneId: "../me" }, fetch);
    expect(res).toMatchObject({ ok: false, erro: "nao_encontrado", campo: "phoneId" });
    expect(chamadas).toHaveLength(0);
  });

  it("token vazio não chama a Meta", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200 });
    const res = await validar("meta", { ...CAMPOS.meta, token: " " }, fetch);
    expect(res).toMatchObject({ ok: false, erro: "credencial_invalida", campo: "token" });
    expect(chamadas).toHaveLength(0);
  });
});

// O ID da conta do WhatsApp Business (WABA) tem de ser a conta do número: o modelo do pedido de
// permissão é criado nela, e o webhook filtra os eventos por ela (achado 7 da revisão do Sol, PR #40;
// GET /<WABA>/phone_numbers, a referência Phone Number Management API da Meta)
describe("validarConexao: Meta, o ID da conta (WABA)", () => {
  const WABA = "102290129340398";
  const COM_WABA = { ...CAMPOS.meta, wabaId: WABA };
  const NUMERO_OK: Resposta = {
    status: 200,
    corpo: { display_phone_number: "+55 11 90000-0000", verified_name: "Casa Verde", id: "106540352242922" },
  };

  it("confere que o número está na conta, com o mesmo token", async () => {
    const { fetch, chamadas } = fetchFalso(NUMERO_OK, {
      status: 200,
      corpo: { data: [{ id: "999" }, { id: "106540352242922" }] },
    });
    const res = await validar("meta", COM_WABA, fetch);
    expect(res).toMatchObject({ ok: true });
    expect(chamadas).toHaveLength(2);
    const url = new URL(chamadas[1]!.url);
    expect(url.origin + url.pathname).toBe(`https://graph.facebook.com/v26.0/${WABA}/phone_numbers`);
    expect(url.searchParams.get("fields")).toBe("id");
    expect(cabecalhos(chamadas[1]!.init)["Authorization"]).toBe(`Bearer ${TOKEN_META}`);
  });

  it("a conta de outro número: recusa no campo do WABA, e nada é salvo", async () => {
    const { fetch } = fetchFalso(NUMERO_OK, { status: 200, corpo: { data: [{ id: "999" }] } });
    const res = await validar("meta", COM_WABA, fetch);
    expect(res).toMatchObject({ ok: false, erro: "nao_encontrado", campo: "wabaId" });
    if (!res.ok) expect(res.mensagem).toContain("não é a conta deste número");
    semSegredo(res);
  });

  it("o número na 2ª página da lista", async () => {
    const proxima = `https://graph.facebook.com/v26.0/${WABA}/phone_numbers?fields=id&limit=100&after=X`;
    const { fetch, chamadas } = fetchFalso(
      NUMERO_OK,
      { status: 200, corpo: { data: [{ id: "999" }], paging: { next: proxima } } },
      { status: 200, corpo: { data: [{ id: "106540352242922" }] } },
    );
    expect(await validar("meta", COM_WABA, fetch)).toMatchObject({ ok: true });
    expect(chamadas[2]!.url).toBe(proxima);
  });

  it("a Meta não acha a conta: recusa no campo do WABA", async () => {
    const { fetch } = fetchFalso(NUMERO_OK, {
      status: 400,
      corpo: { error: { message: "x", code: 100, error_subcode: 33 } },
    });
    expect(await validar("meta", COM_WABA, fetch)).toMatchObject({
      ok: false,
      erro: "nao_encontrado",
      campo: "wabaId",
    });
  });

  it("o token sem a permissão de ler a conta: não dá para conferir, e o WABA é aceito (risco aceito na spec)", async () => {
    const { fetch } = fetchFalso(NUMERO_OK, { status: 403, corpo: { error: { message: "x", code: 200 } } });
    expect(await validar("meta", COM_WABA, fetch)).toMatchObject({ ok: true });
  });

  it("a Meta fora na conferência da conta, trocando o WABA (rigoroso): servidor_inacessivel (tente de novo)", async () => {
    const { fetch } = fetchFalso(NUMERO_OK, { status: 500, corpo: { error: { message: "x", code: 1 } } });
    expect(await validar("meta", COM_WABA, fetch)).toMatchObject({
      ok: false,
      erro: "servidor_inacessivel",
    });
  });

  // Conectar e Trocar de WhatsApp: o que não deu para conferir agora não barra, porque o número já
  // conferiu (regressão achada em 25/11/2026)
  describe("conectando (waba: conectar)", () => {
    const conectar = (fetch: Fetch) =>
      validarConexaoLogica({ gateway: "meta", campos: COM_WABA }, { fetch, waba: "conectar" });

    it.each([
      ["fora (500)", { status: 500, corpo: { error: { message: "x", code: 1 } } }],
      ["fora (503)", { status: 503, corpo: {} }],
      ["limitando (429)", { status: 429, corpo: { error: { message: "x", code: 4 } } }],
      ["com erro passageiro num 400", { status: 400, corpo: { error: { message: "x", code: 100, is_transient: true } } }],
      ["com o serviço instável num 400 (código 2)", { status: 400, corpo: { error: { message: "x", code: 2 } } }],
      ["com a resposta torta", { status: 200, corpo: { outro: 1 } }],
    ])("a Meta %s na conferência da conta: conecta, com o aviso do WABA", async (_nome, resposta) => {
      const { fetch } = fetchFalso(NUMERO_OK, resposta);
      const r = await conectar(fetch);
      expect(r).toMatchObject({ ok: true });
      expect(r.ok && r.avisoWaba).toMatch(/Não deu para conferir agora/);
      // e o motivo vai junto (10ª conferência do Sol)
      expect(r.ok && r.avisoWaba).toMatch(/A Meta (não respondeu|recebeu tentativas)/);
    });

    it("a rede caindo só na conferência da conta: conecta, com o aviso do WABA", async () => {
      const base = fetchFalso(NUMERO_OK).fetch;
      let n = 0;
      const fetch = (async (...a: Parameters<typeof base>) => {
        if (n++ === 0) return base(...a);
        throw new TypeError("fetch failed");
      }) as typeof base;
      expect(await conectar(fetch)).toMatchObject({ ok: true, avisoWaba: expect.any(String) });
    });

    it.each([
      ["conta de outro número", { status: 200, corpo: { data: [{ id: "999999999999999" }] } }, "nao_encontrado"],
      ["token recusado", { status: 401, corpo: { error: { message: "x", code: 190 } } }, "credencial_invalida"],
    ] as const)("%s continua barrando", async (_nome, resposta, erro) => {
      const { fetch } = fetchFalso(NUMERO_OK, resposta as Resposta);
      expect(await conectar(fetch)).toMatchObject({ ok: false, erro });
    });

    it("a lista lida até o fim sem o número barra; a que não deu para ler inteira, avisa", async () => {
      const pagina = (n: number, proxima: boolean): Resposta => ({
        status: 200,
        corpo: {
          data: [{ id: `99999999999999${n}` }],
          ...(proxima ? { paging: { next: `${META_GRAPH}/${WABA}/phone_numbers?after=${n}` } } : {}),
        },
      });
      // 2 páginas, a última sem próxima: lida inteira, sem o número
      expect(await conectar(fetchFalso(NUMERO_OK, pagina(1, true), pagina(2, false)).fetch)).toMatchObject({
        ok: false,
        erro: "nao_encontrado",
        campo: "wabaId",
      });
      // mais de 5 páginas: o número pode estar na 6ª
      const seis = [1, 2, 3, 4, 5].map((n) => pagina(n, true));
      const r = await conectar(fetchFalso(NUMERO_OK, ...seis).fetch);
      expect(r).toMatchObject({ ok: true });
      expect(r.ok && r.avisoWaba).toMatch(/Não deu para conferir na lista/);
      // a próxima fora da Graph API não é lida
      const fora: Resposta = { status: 200, corpo: { data: [{ id: "111111111111111" }], paging: { next: "https://outro.exemplo/x" } } };
      expect(await conectar(fetchFalso(NUMERO_OK, fora).fetch)).toMatchObject({ ok: true, avisoWaba: expect.any(String) });
      // o ID que não é número: sem prova de outra conta, avisa (8ª conferência)
      const torto = await validarConexaoLogica(
        { gateway: "meta", campos: { ...COM_WABA, wabaId: "conta-abc" } },
        { fetch: fetchFalso(NUMERO_OK).fetch, waba: "conectar" },
      );
      expect(torto).toMatchObject({ ok: true, avisoWaba: expect.stringMatching(/só números/) });
      // o id certo com espaços confere
      const espacos: Resposta = { status: 200, corpo: { data: [{ id: ` ${CAMPOS.meta["phoneId"]} ` }] } };
      const conferido = await conectar(fetchFalso(NUMERO_OK, espacos).fetch);
      expect(conferido).toMatchObject({ ok: true });
      expect(conferido).not.toHaveProperty("avisoWaba");
      // um item sem id, ou com o id vazio, e um "next" que não é endereço (7ª conferência)
      for (const corpo of [
        { data: [{ id: "111111111111111" }, { nome: "sem id" }] },
        { data: [{ id: "111111111111111" }, { id: " " }] },
        { data: [{ id: "não é um id" }] },
        { data: [{ id: "111111111111111" }], paging: { next: 123 } },
        { data: [{ id: "111111111111111" }], paging: { next: "" } },
        { data: [{ id: "111111111111111" }], paging: { next: { url: "x" } } },
        { data: [{ id: "111111111111111" }], paging: "depois" },
        { data: [{ id: "111111111111111" }], paging: ["x"] },
      ]) {
        const r = await conectar(fetchFalso(NUMERO_OK, { status: 200, corpo }).fetch);
        expect(r, JSON.stringify(corpo)).toMatchObject({ ok: true, avisoWaba: expect.any(String) });
      }
    });

    it.each([
      ["400 (100/33: conta inexistente ou sem permissão de ler)", { status: 400, corpo: { error: { message: "x", code: 100, error_subcode: 33 } } }],
      ["404", { status: 404, corpo: { error: { message: "x", code: 803 } } }],
    ])("a dúvida na conferência da conta (%s): conecta, com o aviso do WABA", async (_nome, resposta) => {
      const { fetch } = fetchFalso(NUMERO_OK, resposta);
      const r = await conectar(fetch);
      expect(r).toMatchObject({ ok: true });
      expect(r.ok && r.avisoWaba).toMatch(/token não tem permissão de ler a conta/);
    });

    it("a conta que confere e o token sem permissão de ler a conta: sem aviso", async () => {
      expect(await conectar(fetchFalso(NUMERO_OK, { status: 200, corpo: { data: [{ id: CAMPOS.meta["phoneId"] }] } }).fetch)).not.toHaveProperty("avisoWaba");
      expect(await conectar(fetchFalso(NUMERO_OK, { status: 403, corpo: { error: { message: "x", code: 200 } } }).fetch)).not.toHaveProperty("avisoWaba");
    });
  });
});

describe("validarConexao: Zernio", () => {
  /** Uma conta no formato real de GET /v1/accounts?platform=whatsapp (conferido em 27/11/2026; valores inventados). */
  function contaReal(id: string, telefone: string, nome: string, estado: Record<string, unknown> = {}) {
    return {
      _id: id,
      profileId: { _id: "6a8ca72e48ba2c4cc12291b5", name: "Default", externalId: null },
      platform: "whatsapp",
      platformUserId: "1046433824661021:1284322364774811",
      username: telefone,
      displayName: nome,
      isActive: true,
      enabled: true,
      needsReconnection: false,
      intentionalDisconnectAt: null,
      platformStatus: "active",
      notificationOnly: false,
      metadata: {
        wabaId: "1046433824661021",
        phoneNumberId: "1284322364774811",
        displayPhoneNumber: telefone,
        verifiedName: nome,
        metaStatus: "CONNECTED",
        platformType: "CLOUD_API",
        metaSendBlocked: false,
      },
      ...estado,
    };
  }
  const LOJA = contaReal("6a8cb2ed77555aae011c6521", "+55 47 9999-0000", "Loja Exemplo");
  const FILIAL = contaReal("6a8cb2ed77555aae011c6522", "+55 47 8888-0000", "Filial Exemplo");
  const lista = (...contas: unknown[]) => ({ status: 200, corpo: { accounts: contas, hasAnalyticsAccess: true } });
  /** As quatro marcas de conta desconectada que a lista traz. */
  const DESCONECTADA: Array<[string, Record<string, unknown>]> = [
    ["isActive false", { isActive: false }],
    ["enabled false", { enabled: false }],
    ["needsReconnection", { needsReconnection: true }],
    ["intentionalDisconnectAt", { intentionalDisconnectAt: "2026-11-20T10:00:00.000Z" }],
  ];
  const contas = { accounts: [{ _id: "acc_1", platform: "whatsapp", phoneNumber: "5511900000000", displayName: "Casa Verde" }] };

  it("um GET só, em /api/v1/accounts?platform=whatsapp com Bearer; uma conectada: ok com o id e o telefone", async () => {
    const { fetch, chamadas } = fetchFalso(lista(LOJA));
    const res = await validar("zernio", undefined, fetch);
    expect(res).toEqual({ ok: true, rotulo: "+55 47 9999-0000", idExterno: LOJA._id });
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]!.url).toBe("https://zernio.com/api/v1/accounts?platform=whatsapp");
    expect(chamadas[0]!.init.method).toBe("GET");
    expect(cabecalhos(chamadas[0]!.init)["Authorization"]).toBe(`Bearer ${CHAVE_ZERNIO}`);
  });

  it("o formato antigo (accountId ou id, phoneNumber só com dígitos) ainda é lido", async () => {
    expect(await validar("zernio", undefined, fetchFalso({ status: 200, corpo: contas }).fetch)).toEqual({
      ok: true,
      rotulo: "+5511900000000",
      idExterno: "acc_1",
    });
    const semId = { accounts: [{ accountId: "acc_2", platform: "whatsapp", phoneNumber: "5511911112222" }] };
    expect(await validar("zernio", undefined, fetchFalso({ status: 200, corpo: semId }).fetch)).toMatchObject({
      ok: true,
      idExterno: "acc_2",
    });
  });

  it("duas conectadas: escolher_conta com as duas (id, telefone e nome), sem campo marcado", async () => {
    const res = await validar("zernio", undefined, fetchFalso(lista(LOJA, FILIAL)).fetch);
    expect(res).toEqual({
      ok: false,
      erro: "escolher_conta",
      mensagem: "Essa chave tem 2 números de WhatsApp. Escolha qual a Ciranda vai atender.",
      contas: [
        { id: LOJA._id, rotulo: "+55 47 9999-0000", nome: "Loja Exemplo" },
        { id: FILIAL._id, rotulo: "+55 47 8888-0000", nome: "Filial Exemplo" },
      ],
    });
  });

  it("sem telefone, o rótulo é o nome (sem repetir o nome); sem nada, o id", async () => {
    const soNome = { _id: "acc_nome", platform: "whatsapp", displayName: "Só Nome" };
    const nada = { _id: "acc_nada", platform: "whatsapp" };
    const res = await validar("zernio", undefined, fetchFalso(lista(soNome, nada)).fetch);
    expect(res).toMatchObject({
      erro: "escolher_conta",
      contas: [
        { id: "acc_nome", rotulo: "Só Nome" },
        { id: "acc_nada", rotulo: "Conta acc_nada" },
      ],
    });
    if (!res.ok && res.erro === "escolher_conta") expect(res.contas[0]).not.toHaveProperty("nome");
  });

  it.each(DESCONECTADA)("uma conectada e uma desconectada (%s): ok com a conectada", async (_nome, estado) => {
    const desligada = contaReal("6a8cb2ed77555aae011c6599", "+55 47 7777-0000", "Desligada", estado);
    const res = await validar("zernio", undefined, fetchFalso(lista(desligada, LOJA)).fetch);
    expect(res).toEqual({ ok: true, rotulo: "+55 47 9999-0000", idExterno: LOJA._id });
  });

  it.each(DESCONECTADA)("só a desconectada (%s): diz que o número está desconectado", async (_nome, estado) => {
    const res = await validar("zernio", undefined, fetchFalso(lista(contaReal(LOJA._id, "+55 47 9999-0000", "Loja", estado))).fetch);
    expect(res).toEqual({
      ok: false,
      erro: "instancia_desconectada",
      mensagem: "O número +55 47 9999-0000 está desconectado na Zernio. Reconecte no painel da Zernio e tente de novo.",
    });
  });

  it("duas desconectadas e nenhuma conectada: diz que os números estão desconectados", async () => {
    const res = await validar(
      "zernio",
      undefined,
      fetchFalso(lista({ ...LOJA, isActive: false }, { ...FILIAL, needsReconnection: true })).fetch,
    );
    expect(res).toMatchObject({ ok: false, erro: "instancia_desconectada" });
    if (!res.ok) expect(res.mensagem).toMatch(/^Os números de WhatsApp dessa chave estão desconectados na Zernio\./);
  });

  it("com accountId: achado e conectado é ok com ele, mesmo com outro conectado (sem pergunta)", async () => {
    const { fetch, chamadas } = fetchFalso(lista(LOJA, FILIAL));
    expect(await validar("zernio", { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id }, fetch)).toEqual({
      ok: true,
      rotulo: "+55 47 8888-0000",
      idExterno: FILIAL._id,
    });
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]!.url).toBe("https://zernio.com/api/v1/accounts?platform=whatsapp");
  });

  it("com accountId que a chave não enxerga (o id do perfil, o WABA…): nao_encontrado na chave, com o texto claro", async () => {
    for (const outro of ["6a8ca72e48ba2c4cc12291b5", "1046433824661021", "1284322364774811", "acc_9"]) {
      const res = await validar("zernio", { apiKey: CHAVE_ZERNIO, accountId: outro }, fetchFalso(lista(LOJA, FILIAL)).fetch);
      expect(res).toEqual({
        ok: false,
        erro: "nao_encontrado",
        campo: "apiKey",
        mensagem:
          "Essa chave da Zernio não enxerga o número escolhido. Confira se a chave é da mesma conta da Zernio desse número.",
      });
    }
  });

  it("com accountId de um número desconectado: diz que ele está desconectado, sem trocar por outro", async () => {
    const res = await validar(
      "zernio",
      { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id },
      fetchFalso(lista(LOJA, { ...FILIAL, needsReconnection: true })).fetch,
    );
    expect(res).toEqual({
      ok: false,
      erro: "instancia_desconectada",
      mensagem: "O número +55 47 8888-0000 está desconectado na Zernio. Reconecte no painel da Zernio e tente de novo.",
    });
  });

  it("os rótulos e os nomes da lista passam pela blindagem da chave", async () => {
    const eco = { ...FILIAL, displayName: `eco ${CHAVE_ZERNIO}`, username: CHAVE_ZERNIO, metadata: {} };
    const res = await validar("zernio", undefined, fetchFalso(lista(LOJA, eco)).fetch);
    expect(res).toMatchObject({ ok: false, erro: "escolher_conta" });
    semSegredo(res);
  });

  rodarCasos("zernio", [
    ["200", { status: 200, corpo: contas }, "ok", undefined],
    ["200 sem número de WhatsApp", { status: 200, corpo: { accounts: [{ _id: "acc_2", platform: "instagram", username: "x" }] } }, "nao_encontrado", undefined],
    ["200 com a lista vazia", { status: 200, corpo: { accounts: [], hasAnalyticsAccess: true } }, "nao_encontrado", undefined],
    ["401", { status: 401, corpo: { error: "Unauthorized" } }, "credencial_invalida", "apiKey"],
    ["403", { status: 403, corpo: { error: "Forbidden" } }, "credencial_invalida", "apiKey"],
    ["404", { status: 404, corpo: { error: "Not found" } }, "nao_encontrado", undefined],
    ["429", { status: 429, corpo: { error: "Too many requests", details: { retryAfterSeconds: 30 } } }, "servidor_inacessivel", undefined],
    ["500", { status: 500, corpo: { error: "x" } }, "servidor_inacessivel", undefined],
  ]);
});

describe("validarConexao: Z-API", () => {
  it("chama GET /status da instância com o cabeçalho Client-Token", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { connected: true, error: "You are already connected.", smartphoneConnected: true } });
    const res = await validar("zapi", undefined, fetch);
    expect(res).toEqual({ ok: true, rotulo: "Instância 3C2A0B1C2D3E4F" });
    expect(chamadas[0]!.url).toBe(`https://api.z-api.io/instances/3C2A0B1C2D3E4F/token/${TOKEN_ZAPI}/status`);
    expect(chamadas[0]!.init.method).toBe("GET");
    expect(cabecalhos(chamadas[0]!.init)["Client-Token"]).toBe(CLIENT_TOKEN);
  });

  rodarCasos("zapi", [
    ["200 conectada", { status: 200, corpo: { connected: true, smartphoneConnected: true } }, "ok", undefined],
    ["200 desconectada", { status: 200, corpo: { connected: false, error: "You are not connected.", smartphoneConnected: false } }, "instancia_desconectada", undefined],
    ["200 sem sessão", { status: 200, corpo: { connected: false, error: "You need to restore the session." } }, "instancia_desconectada", undefined],
    ["200 sem Client-Token", { status: 200, corpo: { error: "null not allowed" } }, "credencial_invalida", "clientToken"],
    ["400 sem Client-Token", { status: 400, corpo: { error: "Client-Token null not allowed" } }, "credencial_invalida", "clientToken"],
    ["401", { status: 401, corpo: { error: "Unauthorized" } }, "credencial_invalida", "instanceToken"],
    ["403 do Client-Token", { status: 403, corpo: { error: "Client-Token is not valid" } }, "credencial_invalida", "clientToken"],
    ["404", { status: 404, corpo: { error: "Instance not found" } }, "nao_encontrado", "instanceId"],
    ["429", { status: 429, corpo: {} }, "servidor_inacessivel", undefined],
    ["500", { status: 500, corpo: {} }, "servidor_inacessivel", undefined],
  ]);
});

describe("validarConexao: Evolution", () => {
  it("chama GET /instance/connectionState/{instância} com o cabeçalho apikey", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { instance: { instanceName: "vendas", state: "open" } } });
    const res = await validar("evolution", undefined, fetch);
    expect(res).toEqual({ ok: true, rotulo: "Instância “vendas” em evolution.suaempresa.com.br" });
    expect(chamadas[0]!.url).toBe("https://evolution.suaempresa.com.br/instance/connectionState/vendas");
    expect(chamadas[0]!.init.method).toBe("GET");
    expect(cabecalhos(chamadas[0]!.init)["apikey"]).toBe(CHAVE_EVOLUTION);
  });

  rodarCasos("evolution", [
    ["200 aberta", { status: 200, corpo: { instance: { instanceName: "vendas", state: "open" } } }, "ok", undefined],
    ["200 fechada", { status: 200, corpo: { instance: { instanceName: "vendas", state: "close" } } }, "instancia_desconectada", undefined],
    ["200 conectando", { status: 200, corpo: { instance: { state: "connecting" } } }, "instancia_desconectada", undefined],
    ["200 que não é Evolution", { status: 200, corpo: "<html>ok</html>" }, "servidor_inacessivel", "serverUrl"],
    ["401", { status: 401, corpo: { status: 401, error: "Unauthorized", response: { message: "Unauthorized" } } }, "credencial_invalida", "apiKey"],
    ["403", { status: 403, corpo: { status: 403, error: "Forbidden", response: { message: "Forbidden" } } }, "credencial_invalida", "apiKey"],
    ["404", { status: 404, corpo: { status: 404, error: "Not Found", response: { message: ["The \"vendas\" instance does not exist"] } } }, "nao_encontrado", "instanceName"],
    ["429", { status: 429, corpo: {} }, "servidor_inacessivel", undefined],
    ["500", { status: 500, corpo: { status: 500, error: "Internal Server Error" } }, "servidor_inacessivel", "serverUrl"],
    ["503 de licença", { status: 503, corpo: { success: false, error: { code: "LICENSE_REQUIRED", message: "x" } } }, "servidor_inacessivel", "serverUrl"],
  ]);

  it("servidor fora do ar vira servidor_inacessivel no campo da URL", async () => {
    const fetch: Fetch = async (url) => {
      throw new TypeError(`fetch failed ${url} ${CHAVE_EVOLUTION}`);
    };
    const res = await validar("evolution", undefined, fetch);
    expect(res).toMatchObject({ ok: false, erro: "servidor_inacessivel", campo: "serverUrl" });
    semSegredo(res);
  });

  it("URL sem https, com senha ou de rede interna não é chamada", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200 });
    for (const serverUrl of [
      "http://evolution.suaempresa.com.br",
      "evolution.suaempresa.com.br",
      "https://usuario:senha@evolution.suaempresa.com.br",
      "https://localhost:8080",
      "https://127.0.0.1",
      "https://10.0.0.5",
      "https://192.168.0.10",
      "https://172.20.1.1",
      "https://169.254.169.254",
      "https://[::1]",
    ]) {
      const res = await validar("evolution", { ...CAMPOS.evolution, serverUrl }, fetch);
      expect(res).toMatchObject({ ok: false, erro: "servidor_inacessivel", campo: "serverUrl" });
    }
    expect(chamadas).toHaveLength(0);
  });

  it("aceita servidor com caminho e tira a barra do fim", () => {
    expect(baseEvolution("https://api.empresa.com/evolution/")).toEqual({
      base: "https://api.empresa.com/evolution",
      host: "api.empresa.com",
    });
    expect(baseEvolution("https://evo.empresa.com/")?.base).toBe("https://evo.empresa.com");
  });
});

describe("validarConexao: Lovable", () => {
  it("devolve nao_suportado sem chamar nada", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200 });
    const res = await validar("lovable", {}, fetch);
    expect(res).toMatchObject({ ok: false, erro: "nao_suportado" });
    if (!res.ok) expect(res.mensagem).toMatch(/Lovable/);
    expect(chamadas).toHaveLength(0);
  });
});

describe("validarConexao: a credencial nunca sai", () => {
  const gateways: Array<Exclude<Gateway, "lovable">> = ["meta", "zernio", "zapi", "evolution"];

  // cada gateway só conhece as credenciais dele: é isso que ele poderia ecoar
  const doGateway: Record<Exclude<Gateway, "lovable">, string[]> = {
    meta: [TOKEN_META, APP_SECRET],
    zernio: [CHAVE_ZERNIO],
    zapi: [TOKEN_ZAPI, CLIENT_TOKEN],
    evolution: [CHAVE_EVOLUTION],
  };

  it("nem quando o gateway ecoa a credencial no corpo", async () => {
    for (const g of gateways) {
      const eco = `recebido ${doGateway[g].join(" ")}`;
      for (const status of [200, 400, 401, 403, 404, 429, 500, 503]) {
        const corpo = { error: { message: eco, code: eco }, display_phone_number: eco, accounts: [{ platform: "whatsapp", phoneNumber: eco }], connected: false, instance: { state: eco } };
        const { fetch } = fetchFalso({ status, corpo });
        const res = await validar(g, undefined, fetch);
        semSegredo(res);
      }
    }
  });

  it("nem quando o fetch lança um erro com a URL e a credencial", async () => {
    for (const g of gateways) {
      const fetch: Fetch = async (url, init) => {
        throw new Error(`falhou ${url} ${JSON.stringify(init?.headers)}`);
      };
      const res = await validar(g, undefined, fetch);
      expect(res).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
      semSegredo(res);
    }
  });

  it("a validação da entrada lança erro sem a credencial", () => {
    const ruins: unknown[] = [
      { gateway: "telegram", campos: { token: TOKEN_META } },
      { gateway: "meta", campos: { token: 123 } },
      { gateway: "meta", campos: [TOKEN_META] },
      { gateway: "meta", campos: { token: TOKEN_META + "x".repeat(3000) } },
      TOKEN_META,
      null,
    ];
    for (const r of ruins) {
      let lancado: unknown;
      try {
        lerEntradaConexao(r);
      } catch (e) {
        lancado = e;
      }
      expect(lancado).toBeInstanceOf(Error);
      const e = lancado as Error;
      expect(`${e.message} ${e.stack ?? ""}`).not.toContain(TOKEN_META);
    }
  });

  it("a validação da entrada aceita o contrato", () => {
    expect(lerEntradaConexao({ gateway: "zapi", campos: { instanceId: "a", instanceToken: "b", clientToken: "c" } })).toEqual({
      gateway: "zapi",
      campos: { instanceId: "a", instanceToken: "b", clientToken: "c" },
    });
    expect(lerEntradaConexao({ gateway: "lovable" })).toEqual({ gateway: "lovable", campos: {} });
  });
});
