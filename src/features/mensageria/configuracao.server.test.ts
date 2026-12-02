import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { validarConexaoLogica } from "@/features/servidor/conexao";
import type { Fetch } from "@/features/servidor/http";

import { ErroGateway, type AdaptadorGateway, type ConexaoServidor } from "./nucleo/tipos";

const dubles = vi.hoisted(() => ({
  gravarConexao: vi.fn(),
  gravarChaveIA: vi.fn(),
  carregarConexao: vi.fn(),
  carregarConexaoPorExterno: vi.fn(),
  /** a antecipação da colisão da Evolution (só os parametros guardados) */
  lerParametrosPorExterno: vi.fn(),
  /** o token pendente que o SET confirmou (spec-nina-na-edge, §4.2) */
  confirmarGerados: vi.fn(),
  adaptadorDe: vi.fn(),
  lerResumoChaveIA: vi.fn(),
  /** a desmontagem das ligações da anterior no Trocar (D15 da spec-ligacoes) */
  desmontarLigacoesDaConexao: vi.fn(),
  /** alguma conexão com ligações: a chave da voz fica presa (D22 da spec-ligacoes) */
  existemLigacoes: vi.fn(),
  /** os agentes das ligações: a chave nova da voz tem de lê-los (D29 da spec-ligacoes) */
  agentesDasLigacoes: vi.fn(),
  /** o registro do endereço do motor na edge (motor_endereco_edge), antes de tudo (§3) */
  garantirEnderecoEdge: vi.fn(),
  /** o registro real, guardado antes de ser trocado pelo dublê */
  real: null as null | ((g: string) => AdaptadorGateway | null),
  /** o pedido que chegou ao servidor (o getRequest do TanStack Start): nada dele vira endereço */
  pedido: null as Request | null,
}));

vi.mock("@tanstack/react-start/server", () => {
  const pedido = () => {
    if (!dubles.pedido) throw new Error("sem pedido");
    return dubles.pedido;
  };
  return {
    getRequest: pedido,
    getRequestHeaders: () => pedido().headers,
    getRequestHeader: (nome: string) => pedido().headers.get(nome) ?? undefined,
    getRequestHost: () => new URL(pedido().url).host,
    getRequestUrl: () => new URL(pedido().url),
    getRequestProtocol: () => new URL(pedido().url).protocol.replace(":", ""),
  };
});

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy(
    {},
    {
      get: () => {
        throw new Error("banco real não pode ser usado");
      },
    },
  ),
}));
vi.mock("./nucleo/conexoes.server", () => ({
  gravarConexao: dubles.gravarConexao,
  gravarChaveIA: dubles.gravarChaveIA,
  carregarConexao: dubles.carregarConexao,
  carregarConexaoPorExterno: dubles.carregarConexaoPorExterno,
  lerParametrosPorExterno: dubles.lerParametrosPorExterno,
  confirmarGerados: dubles.confirmarGerados,
}));
vi.mock("./configuracao/banco.server", () => ({ lerResumoChaveIA: dubles.lerResumoChaveIA }));
// o teto do registro (comTeto) é o de verdade; o registro, o dublê
vi.mock("./nucleo/motor.server", async (original) => ({
  ...(await original<typeof import("./nucleo/motor.server")>()),
  garantirEnderecoEdge: dubles.garantirEnderecoEdge,
}));
vi.mock("./configuracao/ligacoes-banco.server", () => ({
  existemLigacoes: dubles.existemLigacoes,
  agentesDasLigacoes: dubles.agentesDasLigacoes,
}));
vi.mock("./configuracao/ligacoes.server", () => ({
  desmontarLigacoesDaConexao: dubles.desmontarLigacoesDaConexao,
}));
vi.mock("./gateways", async (original) => {
  const real = await original<typeof import("./gateways")>();
  dubles.real = real.adaptadorDe;
  return { ...real, adaptadorDe: dubles.adaptadorDe };
});

import {
  salvarChaveIALogica,
  salvarConexaoLogica,
  TETO_REGISTRO_ENDERECO_MS,
  TEXTO_ENDERECO_NAO_REGISTRADO,
  TEXTOS_TROCA_INCOMPLETA,
  verSegredoGeradoLogica,
  type ClienteUsuario,
  type ContextoUsuario,
} from "./configuracao.server";

function adaptadorReal(gateway: string): AdaptadorGateway | null {
  if (!dubles.real) throw new Error("registro real não carregado");
  return dubles.real(gateway);
}

const MEMBRO = "9d1c7a20-0000-4000-8000-000000000001";
const CONEXAO = "c0ffee00-0000-4000-8000-0000000000aa";
/** O ref desta cópia (o .env): o padrão quando o salvar não recebe outro. */
const REF_SITE = import.meta.env["VITE_SUPABASE_PROJECT_ID"] as string;
/** A função nina-whatsapp na edge de um ref (spec, §4). */
const edge = (ref: string) => `https://${ref}.supabase.co/functions/v1/nina-whatsapp`;

// Credenciais falsas, longas e únicas, para provar que nunca voltam na resposta.
const ZAPI = {
  // o número do WhatsApp, obrigatório na Z-API (spec-qr-whatsapp, seção 8)
  numero: "11 98765-4321",
  instanceId: "3D9A1B2C3D4E5F",
  instanceToken: "token-instancia-zapi-QWERTY123456",
  clientToken: "client-token-zapi-ASDFGH654321",
};
const META = {
  phoneId: "106540352242922",
  token: "EAAG-token-meta-ZXCVBN987654",
  appSecret: "app-secret-meta-POIUYT112233",
};

function contexto(o: { admin?: boolean; membro?: string | null; erroRpc?: boolean } = {}) {
  const { admin = true, membro = MEMBRO, erroRpc = false } = o;
  const rpc = vi.fn(async () =>
    erroRpc ? { data: null, error: { message: "falhou" } } : { data: admin, error: null },
  );
  const consulta = {
    select: () => consulta,
    eq: () => consulta,
    maybeSingle: async () => ({ data: membro ? { id: membro } : null, error: null }),
  };
  const supabase = { rpc, from: vi.fn(() => consulta) } as unknown as ClienteUsuario;
  const ctx: ContextoUsuario = { supabase, userId: "user-1" };
  return { ctx, rpc };
}

type Resposta = { status: number; corpo?: unknown };

function fetchFalso(...respostas: Resposta[]) {
  const chamadas: { url: string; init: RequestInit }[] = [];
  let i = 0;
  const fetch: Fetch = async (url, init) => {
    chamadas.push({ url, init: init ?? {} });
    const r = respostas[Math.min(i, respostas.length - 1)];
    i += 1;
    if (!r) throw new Error("sem resposta configurada");
    const texto = r.corpo === undefined ? "" : JSON.stringify(r.corpo);
    return { status: r.status, text: async () => texto } as unknown as Response;
  };
  return { fetch, chamadas };
}

/** Adaptador falso que monta a conexão com os campos e os gerados, como os reais farão. */
function adaptadorFalso(gateway: "zapi" | "meta", configurar?: () => Promise<void>) {
  const configurarWebhook = vi.fn(configurar ?? (async () => {}));
  const adaptador = {
    ...adaptadorReal(gateway),
    gateway,
    montarConexao: (campos: Record<string, string>, gerados: Record<string, string>) =>
      gateway === "zapi"
        ? {
            id_externo: campos["instanceId"] ?? "",
            parametros: {},
            segredos: {
              instanceToken: campos["instanceToken"] ?? "",
              clientToken: campos["clientToken"] ?? "",
              tokenUrl: gerados["tokenUrl"] ?? "",
            },
          }
        : {
            id_externo: campos["phoneId"] ?? "",
            parametros: {},
            segredos: {
              token: campos["token"] ?? "",
              appSecret: campos["appSecret"] ?? "",
              verifyToken: gerados["verifyToken"] ?? "",
            },
          },
    ...(gateway === "zapi" ? { configurarWebhook } : {}),
  } as unknown as AdaptadorGateway;
  return { adaptador, configurarWebhook };
}

function semCredenciais(resposta: unknown, ...segredos: string[]) {
  const texto = JSON.stringify(resposta);
  for (const s of segredos) expect(texto).not.toContain(s);
}

beforeEach(() => {
  dubles.gravarConexao.mockReset().mockResolvedValue({ id: CONEXAO });
  dubles.gravarChaveIA.mockReset().mockResolvedValue({ ultimos4: "WXYZ" });
  dubles.carregarConexao.mockReset();
  dubles.carregarConexaoPorExterno.mockReset().mockResolvedValue(null);
  dubles.lerParametrosPorExterno.mockReset().mockResolvedValue(null);
  dubles.confirmarGerados.mockReset().mockResolvedValue(undefined);
  dubles.adaptadorDe.mockReset().mockImplementation(adaptadorReal);
  dubles.lerResumoChaveIA.mockReset().mockResolvedValue(null);
  dubles.existemLigacoes.mockReset().mockResolvedValue(false);
  dubles.agentesDasLigacoes.mockReset().mockResolvedValue([]);
  dubles.garantirEnderecoEdge.mockReset().mockResolvedValue(true);
});

describe("salvarConexao: Zernio", () => {
  const CHAVE_ZERNIO = "sk_zernio_teste_LKJHGF0987";
  const contas = {
    accounts: [{ _id: "acc_7", platform: "whatsapp", phoneNumber: "+5511999990000" }],
  };
  function zernioComWebhookFalso() {
    const configurarWebhook = vi.fn(async (_c: ConexaoServidor, _url: string) => {});
    const real = adaptadorReal("zernio");
    if (!real) throw new Error("sem adaptador");
    dubles.adaptadorDe.mockReturnValue({ ...real, configurarWebhook });
    return configurarWebhook;
  }

  /** Uma conta no formato real de GET /v1/accounts?platform=whatsapp (valores inventados). */
  function contaReal(id: string, telefone: string, estado: Record<string, unknown> = {}) {
    return {
      _id: id,
      profileId: { _id: "6a8ca72e48ba2c4cc12291b5", name: "Default", externalId: null },
      platform: "whatsapp",
      platformUserId: "1046433824661021:1284322364774811",
      username: telefone,
      displayName: "Loja Exemplo",
      isActive: true,
      enabled: true,
      needsReconnection: false,
      intentionalDisconnectAt: null,
      metadata: { wabaId: "1046433824661021", displayPhoneNumber: telefone, verifiedName: "Loja Exemplo" },
      ...estado,
    };
  }
  const LOJA = contaReal("6a8cb2ed77555aae011c6521", "+55 47 9999-0000");
  const FILIAL = contaReal("6a8cb2ed77555aae011c6522", "+55 47 8888-0000");
  const lista = (...cs: unknown[]) => ({ status: 200, corpo: { accounts: cs, hasAnalyticsAccess: true } });
  const gravada = () => dubles.gravarConexao.mock.calls[0]?.[0] as { id_externo: string; nome: string };

  it("sem accountId: grava o id da conta que a validação conferiu, com um GET só antes do webhook", async () => {
    const { fetch, chamadas } = fetchFalso(lista({ ...FILIAL, isActive: false }, LOJA));
    let pedidosAntesDoWebhook = -1;
    const configurarWebhook = zernioComWebhookFalso();
    configurarWebhook.mockImplementation(async () => {
      pedidosAntesDoWebhook = chamadas.length;
    });
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(ctx, { gateway: "zernio", campos: { apiKey: CHAVE_ZERNIO } }, { fetch });
    expect(r).toMatchObject({ ok: true, conexao_id: CONEXAO, nome: "+55 47 9999-0000" });
    expect(gravada().id_externo).toBe(LOJA._id);
    expect(gravada().nome).toBe("+55 47 9999-0000");
    expect(chamadas.map((c) => c.url)).toEqual(["https://zernio.com/api/v1/accounts?platform=whatsapp"]);
    expect(pedidosAntesDoWebhook).toBe(1);
    expect(configurarWebhook.mock.calls[0]?.[0].id_externo).toBe(LOJA._id);
    semCredenciais(r, CHAVE_ZERNIO);
  });

  it("duas conectadas: escolher_conta volta para a tela e nada é gravado nem configurado", async () => {
    const configurarWebhook = zernioComWebhookFalso();
    const { ctx } = contexto();
    const { fetch, chamadas } = fetchFalso(lista(LOJA, FILIAL));
    const r = await salvarConexaoLogica(ctx, { gateway: "zernio", campos: { apiKey: CHAVE_ZERNIO } }, { fetch });
    expect(r).toEqual({
      ok: false,
      erro: "escolher_conta",
      mensagem: "Essa chave tem 2 números de WhatsApp. Escolha qual a Ciranda vai atender.",
      contas: [
        { id: LOJA._id, rotulo: "+55 47 9999-0000", nome: "Loja Exemplo" },
        { id: FILIAL._id, rotulo: "+55 47 8888-0000", nome: "Loja Exemplo" },
      ],
    });
    expect(chamadas).toHaveLength(1);
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
    expect(configurarWebhook).not.toHaveBeenCalled();
    semCredenciais(r, CHAVE_ZERNIO);
  });

  it("com o número escolhido na lista: grava esse (não o primeiro)", async () => {
    zernioComWebhookFalso();
    const { ctx } = contexto();
    const { fetch, chamadas } = fetchFalso(lista(LOJA, FILIAL));
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos: { apiKey: CHAVE_ZERNIO, accountId: FILIAL._id } },
      { fetch },
    );
    expect(r).toMatchObject({ ok: true, nome: "+55 47 8888-0000" });
    expect(gravada().id_externo).toBe(FILIAL._id);
    expect(chamadas).toHaveLength(1);
  });

  it("a chave nova com o accountId da conexão: confere e mantém a mesma conta; a que não a enxerga não grava nada", async () => {
    zernioComWebhookFalso();
    const { ctx } = contexto();
    const NOVA = "sk_zernio_chave_NOVA_123456";
    // a conta da conexão é a segunda da lista: com a chave nova, continua ela
    const mesma = await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos: { apiKey: NOVA, accountId: FILIAL._id } },
      { fetch: fetchFalso(lista(LOJA, FILIAL)).fetch },
    );
    expect(mesma).toMatchObject({ ok: true });
    expect(gravada().id_externo).toBe(FILIAL._id);
    // a chave de outra conta da Zernio (a lista não tem o número da conexão): a recusa clara, nada muda
    dubles.gravarConexao.mockClear();
    const outra = await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos: { apiKey: NOVA, accountId: FILIAL._id } },
      { fetch: fetchFalso(lista(LOJA)).fetch },
    );
    expect(outra).toEqual({
      ok: false,
      erro: "nao_encontrado",
      campo: "apiKey",
      mensagem:
        "Essa chave da Zernio não enxerga o número escolhido. Confira se a chave é da mesma conta da Zernio desse número.",
    });
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
    semCredenciais([mesma, outra], NOVA);
  });

  it("o número desconectado na Zernio não é gravado", async () => {
    zernioComWebhookFalso();
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos: { apiKey: CHAVE_ZERNIO } },
      { fetch: fetchFalso(lista({ ...LOJA, intentionalDisconnectAt: "2026-11-20T10:00:00.000Z" })).fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "instancia_desconectada" });
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });

  it("salvar de novo a mesma conta usa o webhookSecret que ficou gravado", async () => {
    const configurarWebhook = zernioComWebhookFalso();
    // a gravação preserva o segredo da linha e devolve o que ficou (gravarConexao, preservar)
    dubles.gravarConexao.mockResolvedValue({
      id: CONEXAO,
      gerados: { webhookSecret: "segredo-atual-da-zernio" },
    });
    const { ctx } = contexto();
    const { fetch } = fetchFalso({ status: 200, corpo: contas });
    await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos: { apiKey: CHAVE_ZERNIO, accountId: "acc_7" } },
      { fetch },
    );
    const [gravada, opcoes] = dubles.gravarConexao.mock.calls[0] as [
      { id_externo: string; segredos: Record<string, string> },
      { preservar?: string[] },
    ];
    expect(gravada.id_externo).toBe("acc_7");
    expect(gravada.segredos["apiKey"]).toBe(CHAVE_ZERNIO);
    expect(opcoes.preservar).toEqual(["webhookSecret"]);
    const conexaoUsada = configurarWebhook.mock.calls[0]?.[0];
    expect(conexaoUsada?.segredos["webhookSecret"]).toBe("segredo-atual-da-zernio");
    expect(conexaoUsada?.segredos["apiKey"]).toBe(CHAVE_ZERNIO);
  });
});

// O webhook que vai para a Zernio é o da edge desta cópia, pelo ref do .env (spec-nina-na-edge, §4):
// nada do pedido (a origem localhost:8080 do app local, ou a prévia do Lovable) vira endereço. Sem
// ref válido, nada é cadastrado na Zernio nem gravado. Só prova o que já existe: não há guarda nova.
describe("salvarConexao: o webhook da Zernio vem do ref, nunca do pedido", () => {
  const ID_CONTA = "6a8cb2ed77555aae011c6521";
  const LISTA = {
    status: 200,
    corpo: {
      accounts: [
        {
          _id: ID_CONTA,
          platform: "whatsapp",
          username: "+55 47 9999-0000",
          isActive: true,
          enabled: true,
          needsReconnection: false,
          intentionalDisconnectAt: null,
          metadata: { displayPhoneNumber: "+55 47 9999-0000" },
        },
      ],
    },
  };

  /** A Zernio de verdade (o adaptador real), com o fetch global falso: a lista de webhooks vazia. */
  function zernioNaRede() {
    const pedidos: { metodo: string; url: string; corpo: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string, init?: RequestInit) => {
        pedidos.push({
          metodo: init?.method ?? "GET",
          url: u,
          corpo: init?.body ? JSON.parse(String(init.body)) : undefined,
        });
        return new Response(JSON.stringify(init?.method === "GET" ? { webhooks: [] } : {}), {
          status: 200,
        });
      }),
    );
    return pedidos;
  }

  afterEach(() => {
    dubles.pedido = null;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    ["o app local", "http://localhost:8080"],
    ["a prévia do Lovable", "https://id-preview--abc.lovable.app"],
  ])("pedido vindo de %s: a Zernio recebe o endereço da edge", async (_nome, origem) => {
    dubles.pedido = new Request(`${origem}/_serverFn/salvarConexao`, {
      method: "POST",
      headers: { origin: origem, referer: `${origem}/onboarding`, "x-forwarded-host": new URL(origem).host },
    });
    const pedidos = zernioNaRede();
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos: { apiKey: "sk_zernio_teste" } },
      { fetch: fetchFalso(LISTA).fetch },
    );
    const esperado = `https://${REF_SITE}.supabase.co/functions/v1/nina-whatsapp/zernio/${CONEXAO}`;
    expect(r).toMatchObject({ ok: true, url_webhook: esperado, avisos: [] });
    expect(pedidos.map((p) => p.metodo)).toEqual(["GET", "POST"]);
    expect(pedidos[1]!.corpo).toMatchObject({ url: esperado, accountIds: [ID_CONTA] });
    const tudo = JSON.stringify([r, pedidos]);
    expect(tudo).not.toContain("localhost");
    expect(tudo).not.toContain("lovable.app");
  });

  it.each([
    ["nulo", null],
    ["vazio", ""],
    ["o host do app local", "localhost:8080"],
    ["o da prévia", "id-preview--abc"],
    ["com maiúscula", "ABCDEFGHIJ0123456789"],
  ])("ref %s: nada é cadastrado na Zernio nem gravado", async (_nome, ref) => {
    dubles.pedido = new Request("http://localhost:8080/_serverFn/salvarConexao", { method: "POST" });
    const pedidos = zernioNaRede();
    const { ctx } = contexto();
    const { fetch, chamadas } = fetchFalso(LISTA);
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos: { apiKey: "sk_zernio_teste" } },
      { ref, fetch },
    );
    expect(r).toEqual({ ok: false, erro: "endereco_nao_registrado", mensagem: TEXTO_ENDERECO_NAO_REGISTRADO });
    expect(chamadas).toHaveLength(0);
    expect(pedidos).toHaveLength(0);
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
    expect(dubles.garantirEnderecoEdge).not.toHaveBeenCalled();
  });

  it("sem ref no .env (e nenhum informado): o mesmo, sem cair no endereço do pedido", async () => {
    vi.stubEnv("VITE_SUPABASE_PROJECT_ID", "");
    const espiao = vi.spyOn(console, "error").mockImplementation(() => {});
    dubles.pedido = new Request("https://id-preview--abc.lovable.app/_serverFn/salvarConexao", {
      method: "POST",
      headers: { origin: "https://id-preview--abc.lovable.app" },
    });
    const pedidos = zernioNaRede();
    const { ctx } = contexto();
    const { fetch, chamadas } = fetchFalso(LISTA);
    const r = await salvarConexaoLogica(ctx, { gateway: "zernio", campos: { apiKey: "sk_zernio_teste" } }, { fetch });
    expect(r).toEqual({ ok: false, erro: "endereco_nao_registrado", mensagem: TEXTO_ENDERECO_NAO_REGISTRADO });
    expect(chamadas).toHaveLength(0);
    expect(pedidos).toHaveLength(0);
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
    expect(espiao).toHaveBeenCalledWith("ref_invalido");
    espiao.mockRestore();
  });
});

describe("salvarConexao", () => {
  it("sem admin dá sem_acesso, sem chamar o gateway nem o banco", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { connected: true } });
    for (const o of [{ admin: false }, { membro: null }, { erroRpc: true }]) {
      const { ctx } = contexto(o);
      const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });
      expect(r).toEqual({ ok: false, erro: "sem_acesso" });
    }
    expect(chamadas).toHaveLength(0);
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });

  it("confere o admin com eh_admin", async () => {
    const { ctx, rpc } = contexto({ admin: false });
    await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI });
    expect(rpc).toHaveBeenCalledWith("eh_admin");
  });

  it("erro da validação passa adiante como veio", async () => {
    const corpo = { error: "your client-token is not configured" };
    const esperado = await validarConexaoLogica(
      { gateway: "zapi", campos: ZAPI },
      { fetch: fetchFalso({ status: 400, corpo }).fetch },
    );
    expect(esperado.ok).toBe(false);

    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "zapi", campos: ZAPI },
      { fetch: fetchFalso({ status: 400, corpo }).fetch },
    );
    expect(r).toEqual(esperado);
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
    semCredenciais(r, ZAPI.instanceToken, ZAPI.clientToken);
  });

  it("adaptador provisório dá gateway_nao_implementado", async () => {
    // os 4 gateways já têm adaptador de verdade: o provisório entra pelo dublê
    const { adaptadorProvisorio } = await import("./gateways/provisorio");
    dubles.adaptadorDe.mockReturnValue(adaptadorProvisorio("meta"));
    const { ctx } = contexto();
    const { fetch } = fetchFalso({
      status: 200,
      corpo: { display_phone_number: "55 11 99999-0000" },
    });
    const r = await salvarConexaoLogica(ctx, { gateway: "meta", campos: META }, { fetch });
    expect(r).toEqual({ ok: false, erro: "gateway_nao_implementado" });
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });

  it("Z-API: grava com o token gerado, monta a URL com ?t= e configura o webhook", async () => {
    const { adaptador, configurarWebhook } = adaptadorFalso("zapi");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    const { ctx } = contexto();
    const { fetch } = fetchFalso({ status: 200, corpo: { connected: true } });

    const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });

    const gravada = dubles.gravarConexao.mock.calls[0]?.[0] as {
      segredos: Record<string, string>;
      membroId: string;
      id_externo: string;
      nome: string;
    };
    const tokenUrl = gravada.segredos["tokenUrl"] ?? "";
    expect(tokenUrl).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(gravada).toMatchObject({
      gateway: "zapi",
      id_externo: ZAPI.instanceId,
      membroId: MEMBRO,
    });
    // o nome é o número informado, formatado (seção 8)
    expect(gravada.nome).toBe("+55 11 98765-4321");

    const url = `${edge(REF_SITE)}/zapi/${CONEXAO}?t=${tokenUrl}`;
    expect(r).toEqual({
      ok: true,
      conexao_id: CONEXAO,
      nome: gravada.nome,
      gateway: "zapi",
      url_webhook: url,
      avisos: [],
    });
    expect(configurarWebhook).toHaveBeenCalledTimes(1);
    const [conexao, urlConfigurada] = configurarWebhook.mock.calls[0] as unknown as [
      ConexaoServidor,
      string,
    ];
    expect(urlConfigurada).toBe(url);
    expect(conexao).toMatchObject({ id: CONEXAO, gateway: "zapi", oficial: false });
    semCredenciais(r, ZAPI.instanceToken, ZAPI.clientToken);
  });

  it("segredo do gateway vazio dá conexao_invalida e nada é gravado", async () => {
    const { adaptador } = adaptadorFalso("zapi");
    const montar = adaptador.montarConexao.bind(adaptador);
    adaptador.montarConexao = (campos, gerados) => {
      const m = montar(campos, gerados);
      return { ...m, segredos: { ...m.segredos, clientToken: "   " } };
    };
    dubles.adaptadorDe.mockReturnValue(adaptador);
    const { ctx } = contexto();
    const { fetch } = fetchFalso({ status: 200, corpo: { connected: true } });
    const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });
    expect(r).toEqual({ ok: false, erro: "conexao_invalida" });
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });

  it("montarConexao sem um dos segredos do gateway dá conexao_invalida", async () => {
    const { adaptador } = adaptadorFalso("meta");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    const { ctx } = contexto();
    const { fetch } = fetchFalso({
      status: 200,
      corpo: { display_phone_number: "55 11 99999-0000", verified_name: "Loja" },
    });
    const campos: Record<string, string> = { phoneId: META.phoneId, token: META.token };
    const r = await salvarConexaoLogica(ctx, { gateway: "meta", campos }, { fetch });
    expect(r).toEqual({ ok: false, erro: "conexao_invalida" });
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });

  it("a URL é a da edge desta cópia, a mesma na prévia e no publicado: sem aviso de prévia", async () => {
    const { adaptador, configurarWebhook } = adaptadorFalso("zapi");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    const { ctx } = contexto();
    const { fetch } = fetchFalso({ status: 200, corpo: { connected: true } });
    const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });
    expect(r).toMatchObject({ ok: true, avisos: [] });
    if (!r.ok) return;
    expect(r.url_webhook.startsWith(`${edge(REF_SITE)}/zapi/${CONEXAO}?t=`)).toBe(true);
    expect((configurarWebhook.mock.calls[0] as unknown[] | undefined)?.[1]).toBe(r.url_webhook);
    expect(r.url_webhook).not.toContain("/api/public/");
  });

  describe("o registro do endereço do motor (spec-nina-na-edge, §3)", () => {
    it("vem antes de tudo, com o ref desta cópia", async () => {
      const { adaptador } = adaptadorFalso("zapi");
      dubles.adaptadorDe.mockReturnValue(adaptador);
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { connected: true } });
      await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });
      expect(dubles.garantirEnderecoEdge).toHaveBeenCalledWith(REF_SITE);
      expect(dubles.garantirEnderecoEdge.mock.invocationCallOrder[0]!).toBeLessThan(
        dubles.gravarConexao.mock.invocationCallOrder[0]!,
      );
      expect(chamadas.length).toBeGreaterThan(0);
    });

    it.each([
      [
        "devolve false (o banco recusou)",
        () => dubles.garantirEnderecoEdge.mockResolvedValue(false),
      ],
      ["lança", () => dubles.garantirEnderecoEdge.mockRejectedValue(new Error("rede"))],
    ])(
      "o registro que %s falha o salvar com o erro claro: nada salvo, nada no gateway",
      async (_caso, falhar) => {
        falhar();
        const { adaptador, configurarWebhook } = adaptadorFalso("zapi");
        dubles.adaptadorDe.mockReturnValue(adaptador);
        const { ctx } = contexto();
        const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { connected: true } });
        const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });
        expect(r).toEqual({
          ok: false,
          erro: "endereco_nao_registrado",
          mensagem: TEXTO_ENDERECO_NAO_REGISTRADO,
        });
        expect(TEXTO_ENDERECO_NAO_REGISTRADO).toMatch(/nada foi salvo/);
        // sem consultar se as funções estão no ar, e sem falar com o gateway
        expect(chamadas).toHaveLength(0);
        expect(dubles.gravarConexao).not.toHaveBeenCalled();
        expect(configurarWebhook).not.toHaveBeenCalled();
      },
    );

    it("o banco que não responde: teto de 5 s, o mesmo erro, sem seguir para o gateway", async () => {
      // o motor carregado antes do relógio falso: o import dentro do salvar volta do cache
      await import("./nucleo/motor.server");
      vi.useFakeTimers();
      try {
        dubles.garantirEnderecoEdge.mockReturnValue(new Promise(() => {}));
        const { adaptador, configurarWebhook } = adaptadorFalso("zapi");
        dubles.adaptadorDe.mockReturnValue(adaptador);
        const { ctx } = contexto();
        const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { connected: true } });
        let r: unknown = null;
        void salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch }).then(
          (v) => (r = v),
        );
        await vi.advanceTimersByTimeAsync(TETO_REGISTRO_ENDERECO_MS - 1);
        expect(r).toBeNull();
        await vi.advanceTimersByTimeAsync(1);
        expect(r).toEqual({
          ok: false,
          erro: "endereco_nao_registrado",
          mensagem: TEXTO_ENDERECO_NAO_REGISTRADO,
        });
        expect(TETO_REGISTRO_ENDERECO_MS).toBe(5_000);
        expect(chamadas).toHaveLength(0);
        expect(dubles.gravarConexao).not.toHaveBeenCalled();
        expect(configurarWebhook).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("o registro que responde dentro do teto segue o salvar normalmente", async () => {
      await import("./nucleo/motor.server");
      vi.useFakeTimers();
      try {
        dubles.garantirEnderecoEdge.mockReturnValue(
          new Promise((ok) => setTimeout(() => ok(true), 4_000)),
        );
        const { adaptador } = adaptadorFalso("zapi");
        dubles.adaptadorDe.mockReturnValue(adaptador);
        const { ctx } = contexto();
        const { fetch } = fetchFalso({ status: 200, corpo: { connected: true } });
        let r: unknown = null;
        void salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch }).then(
          (v) => (r = v),
        );
        await vi.advanceTimersByTimeAsync(4_000);
        await vi.waitFor(() => expect(r).toMatchObject({ ok: true }));
        expect(dubles.gravarConexao).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([null, "", "REF-INVALIDO", "abc"])(
      "ref %j fora do formato: o mesmo erro, sem ir ao banco",
      async (ref) => {
        const { ctx } = contexto();
        const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { connected: true } });
        const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch, ref });
        expect(r).toMatchObject({ ok: false, erro: "endereco_nao_registrado" });
        expect(dubles.garantirEnderecoEdge).not.toHaveBeenCalled();
        expect(chamadas).toHaveLength(0);
        expect(dubles.gravarConexao).not.toHaveBeenCalled();
      },
    );

    it("sem admin, nem registra", async () => {
      const { ctx } = contexto({ admin: false });
      expect(await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI })).toEqual({
        ok: false,
        erro: "sem_acesso",
      });
      expect(dubles.garantirEnderecoEdge).not.toHaveBeenCalled();
    });
  });

  it("falha ao configurar o webhook vira aviso, sem perder a conexão", async () => {
    const { adaptador } = adaptadorFalso("zapi", async () => {
      throw new Error(`falhou ${ZAPI.instanceToken}`);
    });
    dubles.adaptadorDe.mockReturnValue(adaptador);
    const { ctx } = contexto();
    const { fetch } = fetchFalso({ status: 200, corpo: { connected: true } });
    const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });
    expect(r).toMatchObject({ ok: true, conexao_id: CONEXAO, avisos: ["webhook_nao_configurado"] });
    semCredenciais(r, ZAPI.instanceToken, ZAPI.clientToken);
  });

  it("Meta: a conta (WABA) que não deu para conferir agora salva a conexão com o aviso waba_nao_conferido", async () => {
    const { adaptador } = adaptadorFalso("meta");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    const { ctx } = contexto();
    let n = 0;
    const fetch = (async () => {
      n += 1;
      return n === 1
        ? new Response(
            JSON.stringify({ display_phone_number: "55 11 99999-0000", verified_name: "Loja" }),
            { status: 200 },
          )
        : new Response("{}", { status: 503 });
    }) as unknown as NonNullable<Parameters<typeof salvarConexaoLogica>[2]>["fetch"];
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "meta", campos: { ...META, wabaId: "102938475610293" } },
      { ...(fetch ? { fetch } : {}) },
    );
    expect(r).toMatchObject({ ok: true, avisos: ["waba_nao_conferido"] });
    expect(n).toBe(2);
  });

  it("Meta: devolve o verifyToken gerado e a URL sem ?t=", async () => {
    const { adaptador } = adaptadorFalso("meta");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    const { ctx } = contexto();
    const { fetch } = fetchFalso({
      status: 200,
      corpo: { display_phone_number: "55 11 99999-0000", verified_name: "Loja" },
    });
    const r = await salvarConexaoLogica(ctx, { gateway: "meta", campos: META }, { fetch });

    const gravada = dubles.gravarConexao.mock.calls[0]?.[0] as { segredos: Record<string, string> };
    expect(r).toEqual({
      ok: true,
      conexao_id: CONEXAO,
      nome: "+55 11 99999-0000 · Loja",
      gateway: "meta",
      url_webhook: `${edge(REF_SITE)}/meta/${CONEXAO}`,
      verifyToken: gravada.segredos["verifyToken"],
      avisos: [],
    });
    expect(gravada.segredos["tokenUrl"]).toBeUndefined();
    semCredenciais(r, META.token);
  });

  it.each([
    ["meta", "webhook_no_painel"],
    ["zapi", "webhook_no_painel"],
    ["evolution", "webhook_nao_desligado"],
    ["zernio", "webhook_nao_desligado"],
  ] as const)("o Trocar devolve o aviso do webhook da anterior (%s, %s)", async (g, aviso) => {
    const { adaptador } = adaptadorFalso("meta");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    dubles.gravarConexao.mockResolvedValue({ id: CONEXAO, anterior: { gateway: g, aviso } });
    const { ctx } = contexto();
    const { fetch } = fetchFalso({
      status: 200,
      corpo: { display_phone_number: "55 11 99999-0000", verified_name: "Loja" },
    });
    const r = await salvarConexaoLogica(ctx, { gateway: "meta", campos: META }, { fetch });
    expect(r).toMatchObject({
      ok: true,
      conexao_id: CONEXAO,
      conexao_anterior: { gateway: g, aviso },
    });
  });

  it("o Trocar desmonta as ligações da anterior antes de desativá-la (D15)", async () => {
    const { adaptador } = adaptadorFalso("meta");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    dubles.desmontarLigacoesDaConexao.mockReset().mockResolvedValue([]);
    const { ctx } = contexto();
    const { fetch } = fetchFalso({
      status: 200,
      corpo: { display_phone_number: "55 11 99999-0000", verified_name: "Loja" },
    });
    await salvarConexaoLogica(ctx, { gateway: "meta", campos: META }, { fetch });
    const opcoes = dubles.gravarConexao.mock.calls[0]?.[1] as {
      antesDeDesativar?: (id: string) => Promise<unknown>;
    };
    expect(typeof opcoes?.antesDeDesativar).toBe("function");
    expect(dubles.desmontarLigacoesDaConexao).not.toHaveBeenCalled();
    // o gravarConexao chama com o id da anterior, ainda ativa e com os segredos
    await opcoes.antesDeDesativar!("anterior-1");
    expect(dubles.desmontarLigacoesDaConexao).toHaveBeenCalledWith("anterior-1");
  });

  it("sem aviso da anterior, o salvar não leva conexao_anterior", async () => {
    const { adaptador } = adaptadorFalso("zapi");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    const { ctx } = contexto();
    const { fetch } = fetchFalso({ status: 200, corpo: { connected: true } });
    const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });
    expect(r).toMatchObject({ ok: true });
    expect(r).not.toHaveProperty("conexao_anterior");
  });

  it("sem a chave de serviço dá cifra_indisponivel", async () => {
    const { adaptador } = adaptadorFalso("zapi");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    dubles.gravarConexao.mockRejectedValue(new Error("cifra_indisponivel"));
    const { ctx } = contexto();
    const { fetch } = fetchFalso({ status: 200, corpo: { connected: true } });
    const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });
    expect(r).toEqual({ ok: false, erro: "cifra_indisponivel" });
  });

  it.each(["troca_sem_desativar", "troca_sem_ativar", "troca_sem_ativar_no_painel"] as const)(
    "o Trocar que parou no meio (%s) leva o texto próprio, não o genérico",
    async (codigo) => {
      const { adaptador } = adaptadorFalso("zapi");
      dubles.adaptadorDe.mockReturnValue(adaptador);
      dubles.gravarConexao.mockRejectedValue(new Error(codigo));
      const { ctx } = contexto();
      const { fetch } = fetchFalso({ status: 200, corpo: { connected: true } });
      const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });
      expect(r).toEqual({
        ok: false,
        erro: "erro_ao_gravar",
        mensagem: TEXTOS_TROCA_INCOMPLETA[codigo],
      });
      expect(r).toMatchObject({ mensagem: expect.stringContaining("Salve de novo") });
    },
  );

  it("outro erro de banco no salvar continua erro_ao_gravar, sem texto", async () => {
    const { adaptador } = adaptadorFalso("zapi");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    dubles.gravarConexao.mockRejectedValue(new Error("banco_desativar_conexao"));
    const { ctx } = contexto();
    const { fetch } = fetchFalso({ status: 200, corpo: { connected: true } });
    const r = await salvarConexaoLogica(ctx, { gateway: "zapi", campos: ZAPI }, { fetch });
    expect(r).toEqual({ ok: false, erro: "erro_ao_gravar" });
  });
});

// ---------- a posse do webhook e o mesmo salvar (spec, §4, §4.1 e §4.2) ----------

const REF = "abcdefghij0123456789";
const SERVIDOR = "https://evo.exemplo.com.br";
const CHAVE_EVOLUTION = "chave-evolution-colada-POIUY0987";
const EVOLUTION = {
  numero: "11 98765-4321",
  serverUrl: `${SERVIDOR}/`,
  instanceName: "vendas",
  apiKey: CHAVE_EVOLUTION,
};
const TOKEN_ANTIGO = "token-url-de-antes-ABCdef0123456789_-xyz";
/** validação: a instância aberta e o número desconhecido (fetchInstances sem dono) */
const VALIDACAO_EVOLUTION: Resposta[] = [
  { status: 200, corpo: { instance: { instanceName: "vendas", state: "open" } } },
  { status: 200, corpo: [] },
];

/** O Evolution de verdade, com o fetch global falso: o webhook/find devolve `atual`; o set, `statusSet`. */
function evolutionNaRede(atual: unknown, statusSet = 200) {
  const pedidos: { url: string; corpo: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string, init?: RequestInit) => {
      pedidos.push({ url: u, corpo: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (u.includes("/webhook/find/")) return new Response(JSON.stringify(atual), { status: 200 });
      return new Response("{}", { status: statusSet });
    }),
  );
  return pedidos;
}

describe("salvarConexao: a posse do webhook (§4.1 e §4.2)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("Evolution: a instância apontando para outro endereço não é sobrescrita (webhook_em_conflito)", async () => {
    const pedidos = evolutionNaRede({ enabled: true, url: "https://n8n.exemplo.com/webhook/x" });
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: EVOLUTION },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    expect(r).toMatchObject({ ok: true, avisos: ["webhook_em_conflito"] });
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.url).toContain("/webhook/find/");
  });

  it("a posse leva o ref ao configurar e ao gravar (o Trocar); sem ref informado, o do site", async () => {
    const configurarWebhook = vi.fn(
      async (_c: ConexaoServidor, _url: string, _posse: unknown) => {},
    );
    dubles.adaptadorDe.mockImplementation((g: string) => ({
      ...adaptadorReal(g),
      configurarWebhook,
    }));
    const { ctx } = contexto();
    const resposta = { status: 200, corpo: { accounts: [{ _id: "acc_7", platform: "whatsapp" }] } };
    const campos = { apiKey: "sk_zernio_teste", accountId: "acc_7" };
    await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos },
      { ref: REF, fetch: fetchFalso(resposta).fetch },
    );
    // só a Evolution leva os pendentes e a instância conferida
    expect(configurarWebhook.mock.calls[0]?.[2]).toEqual({ ref: REF });
    expect(dubles.gravarConexao.mock.calls[0]?.[1]).toMatchObject({ ref: REF });
    await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos },
      { fetch: fetchFalso(resposta).fetch },
    );
    const doSite = import.meta.env["VITE_SUPABASE_PROJECT_ID"];
    expect(configurarWebhook.mock.calls[1]?.[2]).toMatchObject({ ref: doSite });
    expect(dubles.gravarConexao.mock.calls[1]?.[1]).toMatchObject({ ref: doSite });
  });

  it("Zernio: duas cópias com a mesma chave e a mesma conta; salvar esta não toca a outra", async () => {
    const ID_OUTRA = "c0ffee00-9999-4999-8999-0000000000aa";
    const daOutra = [
      // o nome igual ("Ciranda c0ffee00"), a mesma conta, o caminho e a edge da outra cópia
      {
        _id: "b1",
        name: "Ciranda c0ffee00",
        url: `https://copia-b.lovable.app/api/public/whatsapp/zernio/${ID_OUTRA}`,
        accountIds: ["acc_7"],
        isActive: true,
      },
      {
        _id: "b2",
        name: "Ciranda c0ffee00",
        url: `https://zzzzzzzzzz9876543210.supabase.co/functions/v1/nina-whatsapp/zernio/${CONEXAO}`,
        accountIds: ["acc_7"],
        isActive: true,
      },
      { _id: "b3", name: "Ciranda c0ffee00", accountIds: ["acc_7"], isActive: true },
    ];
    const pedidos: { metodo: string; corpo: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        pedidos.push({
          metodo: init?.method ?? "GET",
          corpo: init?.body ? JSON.parse(String(init.body)) : undefined,
        });
        return new Response(JSON.stringify(init?.method === "GET" ? { webhooks: daOutra } : {}), {
          status: 200,
        });
      }),
    );
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos: { apiKey: "sk_zernio_teste", accountId: "acc_7" } },
      {
        ref: REF,
        fetch: fetchFalso({
          status: 200,
          corpo: { accounts: [{ _id: "acc_7", platform: "whatsapp" }] },
        }).fetch,
      },
    );
    expect(r).toMatchObject({ ok: true, avisos: [] });
    expect(pedidos.map((p) => p.metodo)).toEqual(["GET", "POST"]);
    expect(pedidos[1]!.corpo).toMatchObject({
      url: `${edge(REF)}/zernio/${CONEXAO}`,
      accountIds: ["acc_7"],
    });
  });

  it("Zernio: o webhook alheio ou sem prova vira o aviso webhook_em_conflito", async () => {
    const configurarWebhook = vi.fn(async () => {
      throw new ErroGateway("webhook_em_conflito", true);
    });
    dubles.adaptadorDe.mockImplementation((g: string) => ({
      ...adaptadorReal(g),
      configurarWebhook,
    }));
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "zernio", campos: { apiKey: "sk_zernio_teste", accountId: "acc_7" } },
      {
        ref: REF,
        fetch: fetchFalso({
          status: 200,
          corpo: { accounts: [{ _id: "acc_7", platform: "whatsapp" }] },
        }).fetch,
      },
    );
    expect(r).toMatchObject({ ok: true, avisos: ["webhook_em_conflito"] });
  });
});

describe("salvarConexao: o mesmo salvar (§4)", () => {
  afterEach(() => vi.unstubAllGlobals());

  type OpcoesGravacao = {
    preservar?: string[];
    mesmaInstancia?: (p: Record<string, unknown>) => boolean;
    marcarPendentes?: boolean;
  };
  function opcoesDaGravacao(i = 0): OpcoesGravacao {
    return dubles.gravarConexao.mock.calls[i]?.[1] as OpcoesGravacao;
  }
  /** A gravação devolve, como a de verdade, os gerados que ficaram (os de antes, se havia). */
  /**
   * A gravação devolve, como a de verdade, os gerados que ficaram (os de antes, se havia) e, com
   * marcarPendentes, os pendentes: o gerado escrito agora, ou o que `pendentesAntes` diz.
   */
  function gravacaoQueFica(gerados: Record<string, string>, pendentesAntes: string[] = []) {
    dubles.gravarConexao.mockImplementation(
      async (nova: { segredos: Record<string, string> }, opcoes: OpcoesGravacao) => {
        const nomes = opcoes.preservar ?? [];
        return {
          id: CONEXAO,
          gerados: Object.fromEntries(nomes.map((n) => [n, gerados[n] ?? nova.segredos[n]])),
          ...(opcoes.marcarPendentes
            ? {
                pendentes: nomes.filter(
                  (n) => gerados[n] === undefined || pendentesAntes.includes(n),
                ),
              }
            : {}),
        };
      },
    );
  }

  it.each([
    ["zernio", ["webhookSecret"]],
    ["zapi", ["tokenUrl"]],
    ["meta", ["verifyToken"]],
    ["evolution", ["tokenUrl"]],
  ] as const)(
    "%s: a gravação preserva os segredos gerados (%s); só a Evolution confere a instância",
    async (gateway, nomes) => {
      dubles.adaptadorDe.mockImplementation((g: string) => ({
        ...adaptadorReal(g),
        configurarWebhook: vi.fn(async () => {}),
      }));
      const campos =
        gateway === "zernio"
          ? { apiKey: "sk_zernio_teste", accountId: "acc_7" }
          : gateway === "zapi"
            ? ZAPI
            : gateway === "meta"
              ? META
              : EVOLUTION;
      const respostas: Resposta[] =
        gateway === "meta"
          ? [
              {
                status: 200,
                corpo: { display_phone_number: "55 11 99999-0000", verified_name: "Loja" },
              },
            ]
          : gateway === "zapi"
            ? [{ status: 200, corpo: { connected: true } }]
            : gateway === "evolution"
              ? VALIDACAO_EVOLUTION
              : [{ status: 200, corpo: { accounts: [{ _id: "acc_7", platform: "whatsapp" }] } }];
      const { ctx } = contexto();
      const r = await salvarConexaoLogica(
        ctx,
        { gateway, campos },
        { ref: REF, fetch: fetchFalso(...respostas).fetch },
      );
      expect(r.ok).toBe(true);
      expect(opcoesDaGravacao().preservar).toEqual([...nomes]);
      expect(typeof opcoesDaGravacao().mesmaInstancia).toBe(
        gateway === "evolution" ? "function" : "undefined",
      );
      expect(opcoesDaGravacao().marcarPendentes).toBe(gateway === "evolution" ? true : undefined);
    },
  );

  it("Evolution salva de novo: o tokenUrl que ficou gravado vai na URL e no SET (o bug do token novo)", async () => {
    gravacaoQueFica({ tokenUrl: TOKEN_ANTIGO });
    const anterior = `https://previa.exemplo.com/api/public/whatsapp/evolution/${CONEXAO}?t=${TOKEN_ANTIGO}`;
    const pedidos = evolutionNaRede({ enabled: true, url: anterior });
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: EVOLUTION },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    const url = `${edge(REF)}/evolution/${CONEXAO}?t=${TOKEN_ANTIGO}`;
    expect(r).toMatchObject({ ok: true, url_webhook: url, avisos: [] });
    // o webhook/find reconheceu o anterior (mesmo token) e o set levou a URL com o mesmo token
    expect(pedidos.map((p) => p.url.split("/").slice(-2)[0])).toEqual(["find", "set"]);
    expect(pedidos[1]!.corpo).toMatchObject({ webhook: { enabled: true, url } });
    semCredenciais(r, CHAVE_EVOLUTION);
  });

  it("Evolution: o SET que falha não invalida o callback anterior (o token é o mesmo)", async () => {
    gravacaoQueFica({ tokenUrl: TOKEN_ANTIGO });
    evolutionNaRede(
      {
        enabled: true,
        url: `https://previa.exemplo.com/api/public/whatsapp/evolution/${CONEXAO}?t=${TOKEN_ANTIGO}`,
      },
      500,
    );
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: EVOLUTION },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    expect(r).toMatchObject({
      ok: true,
      url_webhook: `${edge(REF)}/evolution/${CONEXAO}?t=${TOKEN_ANTIGO}`,
      avisos: ["webhook_nao_configurado"],
    });
  });

  it("Evolution: o 404 do webhook/find depois da validação conta como sem webhook (recebe o SET)", async () => {
    gravacaoQueFica({});
    const pedidos: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) => {
        pedidos.push(u.split("/").slice(-2)[0]!);
        return u.includes("/webhook/find/")
          ? new Response('{"status":404,"error":"Not Found"}', { status: 404 })
          : new Response("{}", { status: 200 });
      }),
    );
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: EVOLUTION },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    expect(r).toMatchObject({ ok: true, avisos: [] });
    expect(pedidos).toEqual(["find", "set"]);
  });

  it("Evolution salva de novo com o webhook próprio desligado e outro token: conflito, sem SET", async () => {
    gravacaoQueFica({ tokenUrl: TOKEN_ANTIGO });
    const pedidos = evolutionNaRede({
      enabled: false,
      url: `https://previa.exemplo.com/api/public/whatsapp/evolution/${CONEXAO}?t=outro-token`,
    });
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: EVOLUTION },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    expect(r).toMatchObject({ ok: true, avisos: ["webhook_em_conflito"] });
    expect(pedidos).toHaveLength(1);
  });

  it("Evolution depois do Desconectar (token apagado, o novo nasceu agora): a configuração própria desligada recebe o SET, que confirma o token", async () => {
    gravacaoQueFica({});
    const pedidos = evolutionNaRede({
      enabled: false,
      url: `https://previa.exemplo.com/api/public/whatsapp/evolution/${CONEXAO}?t=token-apagado`,
    });
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: EVOLUTION },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    expect(r).toMatchObject({ ok: true, avisos: [] });
    expect(pedidos.map((p) => p.url.split("/").slice(-2)[0])).toEqual(["find", "set"]);
    // pelo valor que o SET levou (o token gerado neste salvar)
    const gravada = dubles.gravarConexao.mock.calls[0]?.[0] as { segredos: Record<string, string> };
    expect(dubles.confirmarGerados).toHaveBeenCalledWith(CONEXAO, {
      tokenUrl: gravada.segredos["tokenUrl"],
    });
  });

  describe("reconectar a Evolution depois do Desconectar com o SET falhando (pendente)", () => {
    const TOKEN_NOVO = "token-da-reconexao-0123456789abcdefABCDEF";
    /** o webhook da instância: desligado pelo Desconectar, com o token apagado */
    const desligadoDesta = {
      enabled: false,
      url: `https://previa.exemplo.com/api/public/whatsapp/evolution/${CONEXAO}?t=token-apagado`,
    };
    const desligadoDeOutra = {
      enabled: false,
      url: "https://copia.exemplo.com/api/public/whatsapp/evolution/22222222-2222-4222-8222-222222222222?t=x",
    };

    async function salvar() {
      const { ctx } = contexto();
      return salvarConexaoLogica(
        ctx,
        { gateway: "evolution", campos: EVOLUTION },
        { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
      );
    }

    it("reconectar, o SET falha, salvar de novo: o token ainda pendente leva o SET, que o confirma", async () => {
      // 1º salvar: o token nasce agora (pendente); o SET falha por um erro passageiro
      gravacaoQueFica({});
      evolutionNaRede(desligadoDesta, 503);
      expect(await salvar()).toMatchObject({ ok: true, avisos: ["webhook_nao_configurado"] });
      expect(dubles.confirmarGerados).not.toHaveBeenCalled();
      const token = (
        dubles.gravarConexao.mock.calls[0]?.[0] as { segredos: Record<string, string> }
      ).segredos["tokenUrl"]!;
      // 2º salvar: o token já está gravado, mas segue pendente (nenhum SET deu certo com ele)
      gravacaoQueFica({ tokenUrl: token }, ["tokenUrl"]);
      const pedidos = evolutionNaRede(desligadoDesta);
      const r = await salvar();
      expect(r).toMatchObject({
        ok: true,
        avisos: [],
        url_webhook: `${edge(REF)}/evolution/${CONEXAO}?t=${token}`,
      });
      expect(pedidos.map((p) => p.url.split("/").slice(-2)[0])).toEqual(["find", "set"]);
      expect(dubles.confirmarGerados).toHaveBeenCalledWith(CONEXAO, { tokenUrl: token });
    });

    it("o mesmo cenário com o webhook desligado de outra instalação continua conflito, sem SET", async () => {
      gravacaoQueFica({});
      const primeiro = evolutionNaRede(desligadoDeOutra);
      expect(await salvar()).toMatchObject({ ok: true, avisos: ["webhook_em_conflito"] });
      expect(primeiro).toHaveLength(1);
      gravacaoQueFica({ tokenUrl: TOKEN_NOVO }, ["tokenUrl"]);
      const segundo = evolutionNaRede(desligadoDeOutra);
      expect(await salvar()).toMatchObject({ ok: true, avisos: ["webhook_em_conflito"] });
      expect(segundo).toHaveLength(1);
      expect(dubles.confirmarGerados).not.toHaveBeenCalled();
    });

    it("token gravado e já confirmado: a própria desligada com outro token é conflito", async () => {
      gravacaoQueFica({ tokenUrl: TOKEN_NOVO });
      const pedidos = evolutionNaRede(desligadoDesta);
      expect(await salvar()).toMatchObject({ ok: true, avisos: ["webhook_em_conflito"] });
      expect(pedidos).toHaveLength(1);
      expect(dubles.confirmarGerados).not.toHaveBeenCalled();
    });

    it("a confirmação que falha não derruba o salvar (o token fica pendente)", async () => {
      gravacaoQueFica({});
      evolutionNaRede(desligadoDesta);
      dubles.confirmarGerados.mockRejectedValue(new Error("banco_gravar_conexao"));
      const espiao = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(await salvar()).toMatchObject({ ok: true, avisos: [] });
        expect(espiao).toHaveBeenCalledWith("confirmar_gerados_falhou");
      } finally {
        espiao.mockRestore();
      }
    });
  });

  it("Evolution: instância livre recebe o SET com o token gerado agora (conexão nova)", async () => {
    gravacaoQueFica({});
    const pedidos = evolutionNaRede(null);
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: EVOLUTION },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    expect(r).toMatchObject({ ok: true, avisos: [] });
    const gravada = dubles.gravarConexao.mock.calls[0]?.[0] as { segredos: Record<string, string> };
    expect(gravada.segredos["tokenUrl"]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pedidos[1]!.corpo).toMatchObject({
      webhook: {
        url: `${edge(REF)}/evolution/${CONEXAO}?t=${gravada.segredos["tokenUrl"]}`,
      },
    });
  });

  it.each([
    ["outro host", "https://evo.outra-empresa.com.br"],
    ["outro caminho no mesmo host", `${SERVIDOR}/evolution`],
  ])(
    "Evolution: o mesmo nome de instância em outro servidor (%s) é recusado antes de falar com o gateway",
    async (_nome, outro) => {
      // mesmo a conexão desativada segura o nome: o histórico é dela
      dubles.lerParametrosPorExterno.mockResolvedValue({ serverUrl: outro });
      const configurarWebhook = vi.fn();
      dubles.adaptadorDe.mockImplementation((g: string) => ({
        ...adaptadorReal(g),
        configurarWebhook,
      }));
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso(...VALIDACAO_EVOLUTION);
      const r = await salvarConexaoLogica(
        ctx,
        { gateway: "evolution", campos: EVOLUTION },
        { ref: REF, fetch },
      );
      expect(r).toEqual({
        ok: false,
        erro: "instancia_de_outro_servidor",
        campo: "instanceName",
        mensagem:
          'Já existe uma conexão com a instância "vendas" em outro servidor da Evolution. Para usar este servidor, dê outro nome à instância.',
      });
      expect(dubles.lerParametrosPorExterno).toHaveBeenCalledWith("evolution", "vendas");
      expect(chamadas).toHaveLength(0);
      expect(dubles.gravarConexao).not.toHaveBeenCalled();
      expect(configurarWebhook).not.toHaveBeenCalled();
    },
  );

  it("Evolution: a gravação que acha a instância em outro servidor (outro salvar no meio) recusa do mesmo jeito", async () => {
    dubles.gravarConexao.mockRejectedValue(new Error("instancia_de_outro_servidor"));
    const configurarWebhook = vi.fn();
    dubles.adaptadorDe.mockImplementation((g: string) => ({
      ...adaptadorReal(g),
      configurarWebhook,
    }));
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: EVOLUTION },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    expect(r).toMatchObject({
      ok: false,
      erro: "instancia_de_outro_servidor",
      campo: "instanceName",
    });
    expect(configurarWebhook).not.toHaveBeenCalled();
  });

  it("Evolution: a conferência da gravação compara as bases normalizadas do servidor", async () => {
    gravacaoQueFica({});
    evolutionNaRede(null);
    const { ctx } = contexto();
    await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: { ...EVOLUTION, serverUrl: "https://EVO.exemplo.com.br//" } },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    const mesma = opcoesDaGravacao().mesmaInstancia!;
    expect(mesma({ serverUrl: SERVIDOR })).toBe(true);
    expect(mesma({ serverUrl: `${SERVIDOR}/` })).toBe(true);
    expect(mesma({ serverUrl: "https://evo.outra-empresa.com.br" })).toBe(false);
    expect(mesma({ serverUrl: `${SERVIDOR}/evolution` })).toBe(false);
    expect(mesma({})).toBe(false);
    expect(mesma({ serverUrl: 1 })).toBe(false);
  });

  it("Evolution: o nome vazio vira 'nina' também na conferência da colisão", async () => {
    dubles.lerParametrosPorExterno.mockResolvedValue({
      serverUrl: "https://evo.outra-empresa.com.br",
    });
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: { ...EVOLUTION, instanceName: "" } },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "instancia_de_outro_servidor" });
    expect(dubles.lerParametrosPorExterno).toHaveBeenCalledWith("evolution", "nina");
  });

  it("Evolution: o mesmo servidor escrito de outro jeito (barra, maiúscula no host) passa a antecipação", async () => {
    dubles.lerParametrosPorExterno.mockResolvedValue({ serverUrl: SERVIDOR });
    gravacaoQueFica({ tokenUrl: TOKEN_ANTIGO });
    evolutionNaRede(null);
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: { ...EVOLUTION, serverUrl: "https://EVO.exemplo.com.br//" } },
      { ref: REF, fetch: fetchFalso(...VALIDACAO_EVOLUTION).fetch },
    );
    expect(r).toMatchObject({ ok: true });
  });

  it("Evolution: a antecipação que não consegue ler para o salvar antes do gateway", async () => {
    dubles.lerParametrosPorExterno.mockRejectedValue(new Error("banco_ler_conexao"));
    const { ctx } = contexto();
    const { fetch, chamadas } = fetchFalso(...VALIDACAO_EVOLUTION);
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "evolution", campos: EVOLUTION },
      { ref: REF, fetch },
    );
    expect(r).toEqual({
      ok: false,
      erro: "erro_ao_ler",
      mensagem: expect.stringContaining("nada foi salvo"),
    });
    expect(chamadas).toHaveLength(0);
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });

  it("Z-API salva de novo: o tokenUrl que ficou gravado vai na URL e no webhook", async () => {
    const { adaptador, configurarWebhook } = adaptadorFalso("zapi");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    gravacaoQueFica({ tokenUrl: TOKEN_ANTIGO });
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "zapi", campos: ZAPI },
      {
        ref: REF,
        fetch: fetchFalso({ status: 200, corpo: { connected: true } }).fetch,
      },
    );
    const url = `${edge(REF)}/zapi/${CONEXAO}?t=${TOKEN_ANTIGO}`;
    expect(r).toMatchObject({ ok: true, url_webhook: url });
    const [conexao, urlConfigurada] = configurarWebhook.mock.calls[0] as unknown as [
      ConexaoServidor,
      string,
    ];
    expect(urlConfigurada).toBe(url);
    expect(conexao.segredos).toEqual({
      instanceToken: ZAPI.instanceToken,
      clientToken: ZAPI.clientToken,
      tokenUrl: TOKEN_ANTIGO,
    });
  });

  it("Meta salva de novo: o verifyToken que ficou gravado (o painel da Meta não precisa de outro)", async () => {
    const { adaptador } = adaptadorFalso("meta");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    gravacaoQueFica({ verifyToken: "verify-de-antes-123" });
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "meta", campos: META },
      {
        ref: REF,
        fetch: fetchFalso({
          status: 200,
          corpo: { display_phone_number: "55 11 99999-0000", verified_name: "Loja" },
        }).fetch,
      },
    );
    expect(r).toMatchObject({ ok: true, verifyToken: "verify-de-antes-123" });
  });

  it("o segredo guardado que não abre para o salvar com a frase própria (sem trocar calado)", async () => {
    const { adaptador, configurarWebhook } = adaptadorFalso("zapi");
    dubles.adaptadorDe.mockReturnValue(adaptador);
    dubles.gravarConexao.mockRejectedValue(new Error("cifra_invalida"));
    const { ctx } = contexto();
    const r = await salvarConexaoLogica(
      ctx,
      { gateway: "zapi", campos: ZAPI },
      {
        ref: REF,
        fetch: fetchFalso({ status: 200, corpo: { connected: true } }).fetch,
      },
    );
    expect(r).toEqual({
      ok: false,
      erro: "cifra_invalida",
      mensagem: expect.stringContaining("Desconecte este WhatsApp"),
    });
    expect(configurarWebhook).not.toHaveBeenCalled();
  });
});

describe("salvarChaveIA", () => {
  const OPENAI = "sk-proj-chave-openai-falsa-LKJH";
  const GROQ = "gsk_chave-groq-falsa-MNBV";

  describe("D29 da spec-ligacoes: com ligações, a chave da voz só troca pela da mesma conta", () => {
    const NOVA = "sk_eleven_chave_nova_1234";
    const VOZ = { finalidade: "voz", provedor: "elevenlabs", modelo: "", chave: NOVA } as const;
    const COM_CREDITO = { subscription: { character_limit: 10000, character_count: 120 } };
    const MENSAGEM =
      "Com as ligações ativas, a chave nova da ElevenLabs tem de ser da mesma conta da chave atual, onde ficam o agente e o número das ligações. Use uma chave dessa conta, ou desative as ligações antes de trocar de conta.";
    const PRESA =
      "Desative as ligações no cartão Ligações (e resolva as pendências, se houver) antes de trocar ou remover a chave da ElevenLabs: o agente e o número das ligações ficam na conta desta chave.";

    it("chave de outra conta (não lê o agente): valida, confere a conta e recusa sem gravar", async () => {
      dubles.agentesDasLigacoes.mockResolvedValue(["agent_1"]);
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso(
        { status: 200, corpo: COM_CREDITO },
        { status: 404, corpo: {} },
      );
      const r = await salvarChaveIALogica(ctx, VOZ, { fetch });
      expect(r).toEqual({ ok: false, erro: "ligacoes_ativas", mensagem: MENSAGEM });
      expect(chamadas.map((c) => c.url)).toEqual([
        "https://api.elevenlabs.io/v1/user",
        "https://api.elevenlabs.io/v1/convai/agents/agent_1",
      ]);
      expect((chamadas[1]?.init.headers as Record<string, string>)["xi-api-key"]).toBe(NOVA);
      expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
    });

    it("chave errada, sem permissão ou sem rede: a mensagem de sempre, sem conferir a conta", async () => {
      dubles.agentesDasLigacoes.mockResolvedValue(["agent_1"]);
      const { ctx } = contexto();
      for (const resposta of [
        { status: 401, corpo: { detail: { status: "invalid_api_key" } } },
        { status: 401, corpo: { detail: { status: "missing_permissions" } } },
        { status: 503, corpo: {} },
      ]) {
        const { fetch, chamadas } = fetchFalso(resposta);
        const r = await salvarChaveIALogica(ctx, VOZ, { fetch });
        expect(r.ok).toBe(false);
        expect(r).not.toMatchObject({ erro: "ligacoes_ativas" });
        expect(chamadas.map((c) => c.url)).toEqual(["https://api.elevenlabs.io/v1/user"]);
      }
      expect(dubles.agentesDasLigacoes).not.toHaveBeenCalled();
      expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
    });

    it("chave da mesma conta (lê o agente): valida e grava", async () => {
      dubles.agentesDasLigacoes.mockResolvedValue(["agent_1"]);
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso(
        { status: 200, corpo: COM_CREDITO },
        { status: 200, corpo: { agent_id: "agent_1" } },
      );
      const r = await salvarChaveIALogica(ctx, VOZ, { fetch });
      expect(r).toEqual({ ok: true, ultimos4: "WXYZ", status: "ativa" });
      // a conta é conferida uma vez, depois da validação e logo antes de gravar
      expect(chamadas.map((c) => c.url)).toEqual([
        "https://api.elevenlabs.io/v1/user",
        "https://api.elevenlabs.io/v1/convai/agents/agent_1",
      ]);
      expect(dubles.agentesDasLigacoes).toHaveBeenCalledTimes(1);
      expect(dubles.gravarChaveIA).toHaveBeenCalledTimes(1);
    });

    it("conexão com ligações sem agente (ativação no começo ou pendência da desativação): a chave presa, sem ler agente", async () => {
      // uma conexão sem agente (sobrou meta, meta_manual, segredo...) e outra com agente
      dubles.agentesDasLigacoes.mockResolvedValue(["agent_1", null]);
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: COM_CREDITO });
      const r = await salvarChaveIALogica(ctx, VOZ, { fetch });
      expect(r).toEqual({ ok: false, erro: "ligacoes_ativas", mensagem: PRESA });
      expect(chamadas.map((c) => c.url)).toEqual(["https://api.elevenlabs.io/v1/user"]);
      expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
    });

    it("a corrida: uma ativação que começa durante a validação aparece na conferência antes de gravar", async () => {
      // a ativação grava "ativando" enquanto a chave é validada: a leitura, depois da validação, já vê
      dubles.agentesDasLigacoes.mockResolvedValue([null]);
      const { ctx } = contexto();
      const { fetch } = fetchFalso({ status: 200, corpo: COM_CREDITO });
      expect(await salvarChaveIALogica(ctx, VOZ, { fetch })).toEqual({
        ok: false,
        erro: "ligacoes_ativas",
        mensagem: PRESA,
      });
      // ...ou já criou o agente, numa conta que a chave nova não lê
      dubles.agentesDasLigacoes.mockReset().mockResolvedValue(["agent_9"]);
      const segunda = fetchFalso({ status: 200, corpo: COM_CREDITO }, { status: 404, corpo: {} });
      expect(await salvarChaveIALogica(ctx, VOZ, { fetch: segunda.fetch })).toMatchObject({
        ok: false,
        erro: "ligacoes_ativas",
      });
      expect(segunda.chamadas.map((c) => c.url)).toEqual([
        "https://api.elevenlabs.io/v1/user",
        "https://api.elevenlabs.io/v1/convai/agents/agent_9",
      ]);
      expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
    });

    it("a escuta e o cérebro não ficam presos; sem a leitura das ligações, a voz recusa", async () => {
      dubles.agentesDasLigacoes.mockResolvedValue(["agent_1"]);
      const { ctx } = contexto();
      const { fetch: f2 } = fetchFalso({ status: 200, corpo: { id: "gpt-5.5-mini" } });
      const resposta = await salvarChaveIALogica(
        ctx,
        { finalidade: "resposta", provedor: "openai", modelo: "gpt-5.5-mini", chave: OPENAI },
        { fetch: f2 },
      );
      expect(resposta.ok).toBe(true);

      dubles.agentesDasLigacoes.mockRejectedValue(new Error("banco_ler_conexao"));
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: COM_CREDITO });
      const semLeitura = await salvarChaveIALogica(ctx, VOZ, { fetch });
      expect(semLeitura).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
      expect(chamadas.map((c) => c.url)).toEqual(["https://api.elevenlabs.io/v1/user"]);
      expect(dubles.gravarChaveIA).toHaveBeenCalledTimes(1);
    });
  });

  it("sem admin dá sem_acesso", async () => {
    const { ctx } = contexto({ admin: false });
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: {} });
    const r = await salvarChaveIALogica(
      ctx,
      { finalidade: "resposta", provedor: "openai", modelo: "gpt-5.5-mini", chave: OPENAI },
      { fetch },
    );
    expect(r).toEqual({ ok: false, erro: "sem_acesso" });
    expect(chamadas).toHaveLength(0);
  });

  it("chave aceita é gravada e só os 4 últimos voltam", async () => {
    const { ctx } = contexto();
    const { fetch } = fetchFalso({ status: 200, corpo: { id: "gpt-5.5-mini" } });
    const r = await salvarChaveIALogica(
      ctx,
      { finalidade: "resposta", provedor: "openai", modelo: "gpt-5.5-mini", chave: OPENAI },
      { fetch },
    );
    expect(r).toEqual({ ok: true, ultimos4: "WXYZ", status: "ativa" });
    expect(dubles.gravarChaveIA).toHaveBeenCalledWith({
      finalidade: "resposta",
      provedor: "openai",
      modelo: "gpt-5.5-mini",
      workspace_id: null,
      chave: OPENAI,
      membroId: MEMBRO,
    });
    semCredenciais(r, OPENAI);
  });

  it("erro da validação passa adiante e nada é gravado", async () => {
    const { ctx } = contexto();
    const { fetch } = fetchFalso({
      status: 401,
      corpo: { error: { message: `bad key ${OPENAI}` } },
    });
    const r = await salvarChaveIALogica(
      ctx,
      { finalidade: "resposta", provedor: "openai", modelo: "gpt-5.5-mini", chave: OPENAI },
      { fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "chave_invalida" });
    expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
    semCredenciais(r, OPENAI);
  });

  it("Groq na transcrição: GET /models com Bearer e o modelo na lista", async () => {
    const { ctx } = contexto();
    const { fetch, chamadas } = fetchFalso({
      status: 200,
      corpo: { data: [{ id: "whisper-large-v3" }, { id: "whisper-large-v3-turbo" }] },
    });
    const r = await salvarChaveIALogica(
      ctx,
      { finalidade: "transcricao", provedor: "groq", modelo: "whisper-large-v3", chave: GROQ },
      { fetch },
    );
    expect(r).toEqual({ ok: true, ultimos4: "WXYZ", status: "ativa" });
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]?.url).toBe("https://api.groq.com/openai/v1/models");
    expect(chamadas[0]?.init.method).toBe("GET");
    expect((chamadas[0]?.init.headers as Record<string, string>)["Authorization"]).toBe(
      `Bearer ${GROQ}`,
    );
  });

  it("Groq: chave recusada e modelo fora da lista", async () => {
    const { ctx } = contexto();
    const r401 = await salvarChaveIALogica(
      ctx,
      { finalidade: "transcricao", provedor: "groq", modelo: "whisper-large-v3", chave: GROQ },
      {
        fetch: fetchFalso({ status: 401, corpo: { error: { message: `invalid ${GROQ}` } } }).fetch,
      },
    );
    expect(r401).toMatchObject({ ok: false, erro: "chave_invalida" });
    semCredenciais(r401, GROQ);

    const semModelo = await salvarChaveIALogica(
      ctx,
      { finalidade: "transcricao", provedor: "groq", modelo: "nao-existe", chave: GROQ },
      { fetch: fetchFalso({ status: 200, corpo: { data: [{ id: "whisper-large-v3" }] } }).fetch },
    );
    expect(semModelo).toMatchObject({ ok: false, erro: "modelo_indisponivel" });
    expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
  });

  it("Groq na resposta e Anthropic na transcrição são recusados", async () => {
    const { ctx } = contexto();
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: {} });
    const groq = await salvarChaveIALogica(
      ctx,
      { finalidade: "resposta", provedor: "groq", modelo: "llama", chave: GROQ },
      { fetch },
    );
    const anthropic = await salvarChaveIALogica(
      ctx,
      { finalidade: "transcricao", provedor: "anthropic", modelo: "claude", chave: "sk-ant-x" },
      { fetch },
    );
    expect(groq).toMatchObject({ ok: false, erro: "provedor_nao_permitido" });
    expect(anthropic).toMatchObject({ ok: false, erro: "provedor_nao_permitido" });
    expect(chamadas).toHaveLength(0);
  });

  it("OpenRouter na transcrição só confere a chave", async () => {
    const { ctx } = contexto();
    const { fetch, chamadas } = fetchFalso({
      status: 200,
      corpo: { data: { limit_remaining: null } },
    });
    const r = await salvarChaveIALogica(
      ctx,
      {
        finalidade: "transcricao",
        provedor: "openrouter",
        modelo: "openai/whisper-1",
        chave: "sk-or-v1-x-TTTT",
      },
      { fetch },
    );
    expect(r).toEqual({ ok: true, ultimos4: "WXYZ", status: "ativa" });
    expect(chamadas.map((c) => c.url)).toEqual(["https://openrouter.ai/api/v1/key"]);
  });

  it("falha ao gravar vira código genérico", async () => {
    dubles.gravarChaveIA.mockRejectedValue(new Error("banco_gravar_chave"));
    const { ctx } = contexto();
    const { fetch } = fetchFalso({ status: 200, corpo: { id: "gpt-5.5-mini" } });
    const r = await salvarChaveIALogica(
      ctx,
      { finalidade: "resposta", provedor: "openai", modelo: "gpt-5.5-mini", chave: OPENAI },
      { fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
  });

  describe("workspace da Anthropic", () => {
    const ANTHROPIC = "sk-ant-chave-falsa-POIU0987";
    const guardada = (provedor: string, workspace_id: string | null) => ({
      id: "k1",
      provedor,
      modelo: "claude-x",
      workspace_id,
      status: "ativa",
      ultimos4: "0987",
      temChave: true,
    });
    const entrada = {
      finalidade: "resposta" as const,
      provedor: "anthropic" as const,
      modelo: "claude-x",
      chave: ANTHROPIC,
    };
    const gravado = () =>
      (dubles.gravarChaveIA.mock.calls[0]?.[0] as { workspace_id: string | null }).workspace_id;
    const cabecalho = (chamadas: { init: RequestInit }[]) =>
      (chamadas[0]?.init.headers as Record<string, string>)["anthropic-workspace-id"];

    it("campo ausente e mesmo provedor: valida e grava com o workspace guardado", async () => {
      dubles.lerResumoChaveIA.mockResolvedValue(guardada("anthropic", "wrkspc_guardado"));
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { input_tokens: 3 } });
      const r = await salvarChaveIALogica(ctx, entrada, { fetch });
      expect(r).toMatchObject({ ok: true });
      expect(dubles.lerResumoChaveIA).toHaveBeenCalledWith("resposta");
      expect(cabecalho(chamadas)).toBe("wrkspc_guardado");
      expect(gravado()).toBe("wrkspc_guardado");
    });

    it("campo ausente e provedor diferente: sem workspace", async () => {
      dubles.lerResumoChaveIA.mockResolvedValue(guardada("openai", "wrkspc_de_outro"));
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: {} });
      await salvarChaveIALogica(ctx, entrada, { fetch });
      expect(cabecalho(chamadas)).toBeUndefined();
      expect(gravado()).toBeNull();
    });

    it("null apaga o guardado; um valor novo vale sobre o guardado (sem ler o banco)", async () => {
      dubles.lerResumoChaveIA.mockResolvedValue(guardada("anthropic", "wrkspc_guardado"));
      const { ctx } = contexto();
      const { fetch } = fetchFalso({ status: 200, corpo: {} });
      await salvarChaveIALogica(ctx, { ...entrada, workspace_id: null }, { fetch });
      expect(gravado()).toBeNull();
      dubles.gravarChaveIA.mockClear();
      await salvarChaveIALogica(ctx, { ...entrada, workspace_id: "wrkspc_novo" }, { fetch });
      expect(gravado()).toBe("wrkspc_novo");
      expect(dubles.lerResumoChaveIA).not.toHaveBeenCalled();
    });

    it("falha ao ler o guardado: não grava sem workspace por engano", async () => {
      dubles.lerResumoChaveIA.mockRejectedValue(new Error("banco_ler_chave"));
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: {} });
      const r = await salvarChaveIALogica(ctx, entrada, { fetch });
      expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
      expect(chamadas).toHaveLength(0);
      expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
    });
  });

  describe("voz (ElevenLabs)", () => {
    const VOZ = "sk_teste_1234567890abcd";
    const entrada = {
      finalidade: "voz" as const,
      provedor: "elevenlabs" as const,
      modelo: "",
      chave: VOZ,
    };
    const COM_CREDITO = { subscription: { character_limit: 10000, character_count: 120 } };

    it("chave aceita: GET /v1/user com xi-api-key, grava sem modelo e só os 4 últimos voltam", async () => {
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: COM_CREDITO });
      const r = await salvarChaveIALogica(ctx, entrada, { fetch });
      expect(r).toEqual({ ok: true, ultimos4: "WXYZ", status: "ativa" });
      expect(chamadas).toHaveLength(1);
      expect(chamadas[0]?.url).toBe("https://api.elevenlabs.io/v1/user");
      expect(chamadas[0]?.init.method).toBe("GET");
      const cabecalhos = chamadas[0]?.init.headers as Record<string, string>;
      expect(cabecalhos["xi-api-key"]).toBe(VOZ);
      expect(cabecalhos["Authorization"]).toBeUndefined();
      expect(dubles.gravarChaveIA).toHaveBeenCalledTimes(1);
      expect(dubles.gravarChaveIA).toHaveBeenCalledWith({
        finalidade: "voz",
        provedor: "elevenlabs",
        modelo: "",
        workspace_id: null,
        chave: VOZ,
        membroId: MEMBRO,
      });
      // a voz não tem workspace: não lê a chave guardada
      expect(dubles.lerResumoChaveIA).not.toHaveBeenCalled();
      semCredenciais(r, VOZ);
    });

    it("a voz grava sempre sem modelo, mesmo se o pedido trouxer um", async () => {
      const { ctx } = contexto();
      const { fetch } = fetchFalso({ status: 200, corpo: COM_CREDITO });
      const r = await salvarChaveIALogica(ctx, { ...entrada, modelo: "eleven_v3" }, { fetch });
      expect(r).toEqual({ ok: true, ultimos4: "WXYZ", status: "ativa" });
      expect(dubles.gravarChaveIA).toHaveBeenCalledWith(
        expect.objectContaining({ finalidade: "voz", modelo: "" }),
      );
    });

    it("401 dá chave_invalida e nada é gravado", async () => {
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso({
        status: 401,
        corpo: { detail: { status: "invalid_api_key", message: `bad key ${VOZ}` } },
      });
      const r = await salvarChaveIALogica(ctx, entrada, { fetch });
      expect(r).toMatchObject({ ok: false, erro: "chave_invalida" });
      expect(chamadas).toHaveLength(1);
      expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
      semCredenciais(r, VOZ);
    });

    it.each([
      ["resposta", "elevenlabs"],
      ["voz", "openai"],
      ["voz", "groq"],
      ["voz", "anthropic"],
      ["voz", "openrouter"],
    ] as const)(
      "%s com %s dá provedor_nao_permitido, sem chamar o provedor nem gravar",
      async (finalidade, provedor) => {
        const { ctx } = contexto();
        const { fetch, chamadas } = fetchFalso({ status: 200, corpo: COM_CREDITO });
        const r = await salvarChaveIALogica(
          ctx,
          { finalidade, provedor, modelo: "", chave: VOZ },
          { fetch },
        );
        expect(r).toMatchObject({ ok: false, erro: "provedor_nao_permitido" });
        expect(chamadas).toHaveLength(0);
        expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
        expect(dubles.lerResumoChaveIA).not.toHaveBeenCalled();
        semCredenciais(r, VOZ);
      },
    );

    it("sem admin dá sem_acesso, sem chamar a ElevenLabs", async () => {
      const { ctx } = contexto({ admin: false });
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: COM_CREDITO });
      const r = await salvarChaveIALogica(ctx, entrada, { fetch });
      expect(r).toEqual({ ok: false, erro: "sem_acesso" });
      expect(chamadas).toHaveLength(0);
      expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
    });

    // ---------- a ElevenLabs também na escuta (spec, S1) ----------

    it("na escuta: GET /v1/user e grava o scribe_v2, mesmo vindo outro modelo da tela", async () => {
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: COM_CREDITO });
      const r = await salvarChaveIALogica(
        ctx,
        { finalidade: "transcricao", provedor: "elevenlabs", modelo: "whisper-1", chave: VOZ },
        { fetch },
      );
      expect(r).toEqual({ ok: true, ultimos4: "WXYZ", status: "ativa" });
      expect(chamadas).toHaveLength(1);
      expect(chamadas[0]?.url).toBe("https://api.elevenlabs.io/v1/user");
      expect((chamadas[0]?.init.headers as Record<string, string>)["xi-api-key"]).toBe(VOZ);
      expect(dubles.gravarChaveIA).toHaveBeenCalledTimes(1);
      expect(dubles.gravarChaveIA).toHaveBeenCalledWith({
        finalidade: "transcricao",
        provedor: "elevenlabs",
        modelo: "scribe_v2",
        workspace_id: null,
        chave: VOZ,
        membroId: MEMBRO,
      });
      expect(dubles.lerResumoChaveIA).not.toHaveBeenCalled();
      semCredenciais(r, VOZ);
    });

    it("na escuta, sem modelo no pedido, também grava o scribe_v2; 401 não grava", async () => {
      const { ctx } = contexto();
      const ok = await salvarChaveIALogica(
        ctx,
        { finalidade: "transcricao", provedor: "elevenlabs", modelo: "", chave: VOZ },
        { fetch: fetchFalso({ status: 200, corpo: COM_CREDITO }).fetch },
      );
      expect(ok).toMatchObject({ ok: true });
      expect(dubles.gravarChaveIA).toHaveBeenCalledWith(
        expect.objectContaining({ finalidade: "transcricao", modelo: "scribe_v2" }),
      );

      dubles.gravarChaveIA.mockClear();
      const recusada = await salvarChaveIALogica(
        ctx,
        { finalidade: "transcricao", provedor: "elevenlabs", modelo: "", chave: VOZ },
        {
          fetch: fetchFalso({ status: 401, corpo: { detail: { status: "invalid_api_key" } } })
            .fetch,
        },
      );
      expect(recusada).toMatchObject({ ok: false, erro: "chave_invalida" });
      expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
      semCredenciais(recusada, VOZ);
    });

    it("os textos das recusas: a ElevenLabs na resposta e a Anthropic na transcrição", async () => {
      const { ctx } = contexto();
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: COM_CREDITO });
      const elevenlabs = await salvarChaveIALogica(
        ctx,
        { finalidade: "resposta", provedor: "elevenlabs", modelo: "", chave: VOZ },
        { fetch },
      );
      expect(elevenlabs).toEqual({
        ok: false,
        erro: "provedor_nao_permitido",
        mensagem: "A ElevenLabs não responde às mensagens: ela fica na voz e na escuta.",
      });
      const anthropic = await salvarChaveIALogica(
        ctx,
        { finalidade: "transcricao", provedor: "anthropic", modelo: "claude", chave: "sk-ant-x" },
        { fetch },
      );
      expect(anthropic).toEqual({
        ok: false,
        erro: "provedor_nao_permitido",
        mensagem:
          "A Anthropic não transcreve áudio. Para a transcrição, use uma chave da OpenAI, da OpenRouter, da Groq ou da ElevenLabs.",
      });
      // a recusa da voz com outro provedor não muda
      const voz = await salvarChaveIALogica(
        ctx,
        { finalidade: "voz", provedor: "openai", modelo: "", chave: VOZ },
        { fetch },
      );
      expect(voz).toEqual({
        ok: false,
        erro: "provedor_nao_permitido",
        mensagem: "A voz da Ciranda usa uma chave da ElevenLabs.",
      });
      expect(chamadas).toHaveLength(0);
      expect(dubles.gravarChaveIA).not.toHaveBeenCalled();
    });
  });
});

describe("verSegredoGerado", () => {
  const conexao: ConexaoServidor = {
    id: CONEXAO,
    gateway: "zapi",
    id_externo: "X",
    parametros: {},
    segredos: { instanceToken: "tok", clientToken: "cli", tokenUrl: "gerado-123" },
    oficial: false,
  };

  it("sem admin dá sem_acesso", async () => {
    const { ctx } = contexto({ admin: false });
    expect(await verSegredoGeradoLogica(ctx, { conexao_id: CONEXAO, nome: "tokenUrl" })).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
    expect(dubles.carregarConexao).not.toHaveBeenCalled();
  });

  it("devolve o segredo gerado", async () => {
    dubles.carregarConexao.mockResolvedValue(conexao);
    const { ctx } = contexto();
    expect(await verSegredoGeradoLogica(ctx, { conexao_id: CONEXAO, nome: "tokenUrl" })).toEqual({
      ok: true,
      valor: "gerado-123",
    });
  });

  it("segredo colado nunca sai; conexão ou segredo ausente dá nao_encontrado", async () => {
    dubles.carregarConexao.mockResolvedValue(conexao);
    const { ctx } = contexto();
    const colado = await verSegredoGeradoLogica(ctx, {
      conexao_id: CONEXAO,
      nome: "instanceToken" as never,
    });
    expect(colado).toEqual({ ok: false, erro: "nao_encontrado" });
    expect(await verSegredoGeradoLogica(ctx, { conexao_id: CONEXAO, nome: "verifyToken" })).toEqual(
      {
        ok: false,
        erro: "nao_encontrado",
      },
    );
    dubles.carregarConexao.mockResolvedValue(null);
    expect(await verSegredoGeradoLogica(ctx, { conexao_id: CONEXAO, nome: "tokenUrl" })).toEqual({
      ok: false,
      erro: "nao_encontrado",
    });
  });
});
