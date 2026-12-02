import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AdaptadorGateway } from "@/features/mensageria/nucleo/tipos";
import type { Fetch } from "@/features/servidor/http";

// Q9: o QR da Evolution em outra aba do onboarding (spec-qr-whatsapp, seção 9), no servidor e na
// camada de dados. A outra aba só sabe o endereço do servidor, o nome da instância e o número; o
// servidor refaz o token da instância (token-evolution.server) e pede o QR ou salva com ele. Não há
// desconectar pela retomada. O fetch e o banco são falsos: nada vai à rede nem grava no banco de
// verdade.

const dubles = vi.hoisted(() => ({
  conexaoAtiva: vi.fn(),
  gravarConexao: vi.fn(),
  lerParametrosPorExterno: vi.fn(),
  adaptadorDe: vi.fn(),
  real: null as null | ((g: string) => AdaptadorGateway | null),
}));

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
vi.mock("@/features/mensageria/nucleo/conexoes.server", () => ({
  gravarConexao: dubles.gravarConexao,
  gravarChaveIA: vi.fn(),
  carregarConexao: vi.fn(),
  conexaoAtiva: dubles.conexaoAtiva,
  lerParametrosPorExterno: dubles.lerParametrosPorExterno,
  confirmarGerados: vi.fn(async () => {}),
}));
// o endereço do motor na edge, que o salvar registra antes de tudo (spec, §3)
vi.mock("@/features/mensageria/nucleo/motor.server", async (original) => ({
  ...(await original<typeof import("@/features/mensageria/nucleo/motor.server")>()),
  garantirEnderecoEdge: vi.fn(async () => true),
}));
vi.mock("@/features/mensageria/gateways", async (original) => {
  const real = await original<typeof import("@/features/mensageria/gateways")>();
  dubles.real = real.adaptadorDe;
  return { ...real, adaptadorDe: dubles.adaptadorDe };
});

import type { ClienteUsuario, ContextoUsuario } from "@/features/mensageria/configuracao.server";
import { tokenDaInstanciaEvolution } from "@/features/mensageria/nucleo/token-evolution.server";
import * as funcoesQr from "@/features/mensageria/qr.functions";
import {
  lerEntradaDesconectarCelular,
  lerEntradaPedirQrRetomada,
  lerEntradaSalvarRetomada,
} from "@/features/mensageria/qr.functions";
import {
  MENSAGEM_SEM_CHAVE_AQUI,
  pedirQrRetomadaLogica,
  salvarRetomadaLogica,
} from "@/features/mensageria/qr.server";
import {
  criarDadosOnboardingMemoria,
  useDadosOnboardingBanco,
  type ServidorOnboarding,
} from "@/features/plataforma/dados/onboarding";
import { CHAVES } from "@/features/plataforma/dados/chaves";
import { criarClienteFalso } from "@/features/plataforma/dados/testes/clienteFalso";

const SERVIDOR = "https://evolution.suaempresa.com.br";
const CHAVE_SERVICO = "service-role-de-teste-q9-0123456789abcdef";
const BASE64_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PNG = `data:image/png;base64,${BASE64_PNG}`;

type Chamada = { url: string; init: RequestInit };
type Resposta = { status: number; corpo?: unknown } | "rede";

function fetchFalso(...respostas: Resposta[]): { fetch: Fetch; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  let i = 0;
  const fetch: Fetch = async (url, init) => {
    chamadas.push({ url, init: init ?? {} });
    const r = respostas[Math.min(i, respostas.length - 1)];
    i += 1;
    if (!r) throw new Error("sem resposta configurada");
    if (r === "rede") throw new TypeError(`fetch failed ${url}`);
    const texto =
      r.corpo === undefined ? "" : typeof r.corpo === "string" ? r.corpo : JSON.stringify(r.corpo);
    return { status: r.status, text: async () => texto } as unknown as Response;
  };
  return { fetch, chamadas };
}

const apikey = (c: Chamada) => (c.init.headers as Record<string, string>)["apikey"];

const FECHADA: Resposta = {
  status: 200,
  corpo: { instance: { instanceName: "nina", state: "close" } },
};
const ABERTA: Resposta = {
  status: 200,
  corpo: { instance: { instanceName: "nina", state: "open" } },
};
const QR: Resposta = {
  status: 200,
  corpo: { pairingCode: null, code: "2@abc", base64: PNG, count: 1 },
};
const RECUSADA: Resposta = {
  status: 401,
  corpo: { status: 401, error: "Unauthorized", response: { message: "Unauthorized" } },
};
/** O fetchInstances sem o dono (o número fica o digitado; seção 8). */
const SEM_DONO: Resposta = { status: 200, corpo: [] };

function contexto(o: { admin?: boolean } = {}) {
  const { admin = true } = o;
  const rpc = vi.fn(async () => ({ data: admin, error: null }));
  const consulta = {
    select: () => consulta,
    eq: () => consulta,
    maybeSingle: async () => ({
      data: { id: "9d1c7a20-0000-4000-8000-000000000001" },
      error: null,
    }),
  };
  const supabase = { rpc, from: vi.fn(() => consulta) } as unknown as ClienteUsuario;
  const ctx: ContextoUsuario = { supabase, userId: "00000000-0000-4000-8000-000000000001" };
  return { ctx, rpc };
}

let envAntes: string | undefined;
beforeEach(() => {
  envAntes = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  process.env["SUPABASE_SERVICE_ROLE_KEY"] = CHAVE_SERVICO;
  vi.clearAllMocks();
  dubles.conexaoAtiva.mockResolvedValue(null);
  dubles.lerParametrosPorExterno.mockResolvedValue(null);
  const configurarWebhook = vi.fn(async () => {});
  dubles.adaptadorDe.mockImplementation((g: string) => {
    const real = dubles.real?.(g) ?? null;
    return real ? { ...real, configurarWebhook } : null;
  });
  dubles.gravarConexao.mockResolvedValue({ id: "c0ffee00-0000-4000-8000-0000000000aa" });
});
afterEach(() => {
  if (envAntes === undefined) delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
  else process.env["SUPABASE_SERVICE_ROLE_KEY"] = envAntes;
});

/* ---------- entrada ---------- */

describe("as entradas da retomada só aceitam o que não é segredo", () => {
  it("pedir: serverUrl, instanceName e pedir; sem a chave", () => {
    expect(
      lerEntradaPedirQrRetomada({ serverUrl: SERVIDOR, instanceName: "vendas", pedir: "qr" }),
    ).toEqual({
      serverUrl: SERVIDOR,
      instanceName: "vendas",
      pedir: "qr",
    });
    expect(lerEntradaPedirQrRetomada({ serverUrl: SERVIDOR, pedir: "situacao" })).toEqual({
      serverUrl: SERVIDOR,
      instanceName: "",
      pedir: "situacao",
    });
    for (const ruim of [
      null,
      [],
      "x",
      { serverUrl: SERVIDOR, instanceName: "vendas" },
      { serverUrl: SERVIDOR, instanceName: "vendas", pedir: "outro" },
      // a chave nunca é aceita por aqui, nem o gateway nem os campos do pedido colado
      { serverUrl: SERVIDOR, instanceName: "vendas", pedir: "qr", apiKey: "chave" },
      { serverUrl: SERVIDOR, instanceName: "vendas", pedir: "qr", gateway: "evolution" },
      { serverUrl: 5, pedir: "qr" },
      { serverUrl: "h".repeat(2001), pedir: "qr" },
      { serverUrl: SERVIDOR, instanceName: "n".repeat(101), pedir: "qr" },
    ]) {
      expect(() => lerEntradaPedirQrRetomada(ruim)).toThrow(/Pedido inválido/);
    }
  });

  it("salvar: serverUrl, instanceName e numero; sem a chave", () => {
    expect(
      lerEntradaSalvarRetomada({ serverUrl: SERVIDOR, instanceName: "", numero: "11 98765-4321" }),
    ).toEqual({
      serverUrl: SERVIDOR,
      instanceName: "",
      numero: "11 98765-4321",
    });
    expect(() => lerEntradaSalvarRetomada({ serverUrl: SERVIDOR, numero: "1".repeat(41) })).toThrow(
      /Pedido inválido/,
    );
    expect(() =>
      lerEntradaSalvarRetomada({ serverUrl: SERVIDOR, numero: "11", apiKey: "x" }),
    ).toThrow(/Pedido inválido/);
  });

  it("a retomada não tem desconectar, e o desconectarCelular de hoje aceita só gateway e campos", () => {
    expect(
      Object.keys(funcoesQr)
        .filter((n) => /retomada/i.test(n))
        .sort(),
    ).toEqual([
      "lerEntradaPedirQrRetomada",
      "lerEntradaSalvarRetomada",
      "pedirQrEvolutionRetomada",
      "salvarEvolutionRetomada",
    ]);
    const campos = { serverUrl: SERVIDOR, instanceName: "nina", apiKey: "k" };
    expect(lerEntradaDesconectarCelular({ gateway: "evolution", campos })).toEqual({
      gateway: "evolution",
      campos,
    });
    expect(() =>
      lerEntradaDesconectarCelular({ gateway: "evolution", campos, jaConectada: true }),
    ).toThrow(/Pedido inválido/);
  });

  it("o erro não leva nenhum valor da entrada", () => {
    try {
      lerEntradaPedirQrRetomada({ serverUrl: `${SERVIDOR}/${"segredo".repeat(400)}`, pedir: "qr" });
      expect.unreachable();
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("segredo");
    }
  });
});

/* ---------- o QR ---------- */

describe("pedirQrRetomadaLogica", () => {
  it("sem admin: sem_acesso, sem chamar a Evolution", async () => {
    const { ctx } = contexto({ admin: false });
    const { fetch, chamadas } = fetchFalso(FECHADA, QR);
    expect(
      await pedirQrRetomadaLogica(
        ctx,
        { serverUrl: SERVIDOR, instanceName: "", pedir: "qr" },
        { fetch },
      ),
    ).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
    expect(chamadas).toHaveLength(0);
  });

  it("admin: confere a situação e pede o QR com o token da instância (nome vazio = 'nina'); o token não volta", async () => {
    const { ctx, rpc } = contexto();
    const token = await tokenDaInstanciaEvolution(SERVIDOR, "nina");
    const { fetch, chamadas } = fetchFalso(FECHADA, QR);
    const r = await pedirQrRetomadaLogica(
      ctx,
      { serverUrl: `${SERVIDOR}/`, instanceName: "", pedir: "qr" },
      { fetch },
    );
    expect(r).toEqual({ ok: true, conectado: false, qr: PNG, passkey: false });
    expect(rpc).toHaveBeenCalledWith("eh_admin");
    expect(chamadas.map((c) => c.url)).toEqual([
      `${SERVIDOR}/instance/connectionState/nina`,
      `${SERVIDOR}/instance/connect/nina`,
    ]);
    for (const c of chamadas) expect(apikey(c)).toBe(token);
    expect(JSON.stringify(r)).not.toContain(token);
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });

  it("'situacao' faz 1 chamada só; a instância conectada devolve conectado", async () => {
    const { ctx } = contexto();
    let f = fetchFalso(FECHADA);
    expect(
      await pedirQrRetomadaLogica(
        ctx,
        { serverUrl: SERVIDOR, instanceName: "vendas", pedir: "situacao" },
        { fetch: f.fetch },
      ),
    ).toEqual({
      ok: true,
      conectado: false,
      qr: null,
      passkey: false,
    });
    expect(f.chamadas.map((c) => c.url)).toEqual([`${SERVIDOR}/instance/connectionState/vendas`]);
    expect(apikey(f.chamadas[0]!)).toBe(await tokenDaInstanciaEvolution(SERVIDOR, "vendas"));

    f = fetchFalso(ABERTA, SEM_DONO);
    const r = await pedirQrRetomadaLogica(
      ctx,
      { serverUrl: SERVIDOR, instanceName: "vendas", pedir: "qr" },
      { fetch: f.fetch },
    );
    expect(r).toMatchObject({ ok: true, conectado: true });
  });

  it("a instância que não é da Ciranda recusa o token: pede a chave de novo, sem o texto do 'recusou a chave'", async () => {
    const { ctx } = contexto();
    const token = await tokenDaInstanciaEvolution(SERVIDOR, "vendas");
    const { fetch } = fetchFalso(RECUSADA);
    const r = await pedirQrRetomadaLogica(
      ctx,
      { serverUrl: SERVIDOR, instanceName: "vendas", pedir: "qr" },
      { fetch },
    );
    expect(r).toEqual({
      ok: false,
      erro: "credencial_invalida",
      campo: "apiKey",
      mensagem: MENSAGEM_SEM_CHAVE_AQUI,
    });
    expect(JSON.stringify(r)).not.toContain(token);
  });

  it("o endereço passa pela mesma regra de sempre (só https, sem rede interna): nada é chamado", async () => {
    const { ctx } = contexto();
    for (const url of [
      "http://evolution.suaempresa.com.br",
      "https://localhost:8080",
      "https://10.0.0.5",
      "https://192.168.0.10/evo",
      "https://169.254.169.254",
      "https://usuario:senha@evolution.suaempresa.com.br",
      "nada",
    ]) {
      const { fetch, chamadas } = fetchFalso(QR);
      const r = await pedirQrRetomadaLogica(
        ctx,
        { serverUrl: url, instanceName: "", pedir: "qr" },
        { fetch },
      );
      expect(r).toMatchObject({ ok: false, erro: "servidor_inacessivel", campo: "serverUrl" });
      expect(chamadas).toHaveLength(0);
    }
    const { fetch, chamadas } = fetchFalso(QR);
    expect(
      await pedirQrRetomadaLogica(ctx, { serverUrl: "", instanceName: "", pedir: "qr" }, { fetch }),
    ).toMatchObject({
      ok: false,
      campo: "serverUrl",
    });
    expect(chamadas).toHaveLength(0);
  });

  it("sem a variável da cifra: cifra_indisponivel, sem chamar a Evolution", async () => {
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
    const { ctx } = contexto();
    const { fetch, chamadas } = fetchFalso(QR);
    expect(
      await pedirQrRetomadaLogica(
        ctx,
        { serverUrl: SERVIDOR, instanceName: "x1", pedir: "qr" },
        { fetch },
      ),
    ).toEqual({
      ok: false,
      erro: "cifra_indisponivel",
    });
    expect(chamadas).toHaveLength(0);
  });

  it("a rede caiu: a frase do servidor Evolution, sem o token", async () => {
    const { ctx } = contexto();
    const token = await tokenDaInstanciaEvolution(SERVIDOR, "vendas");
    const { fetch } = fetchFalso("rede");
    const r = await pedirQrRetomadaLogica(
      ctx,
      { serverUrl: SERVIDOR, instanceName: "vendas", pedir: "qr" },
      { fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "servidor_inacessivel" });
    expect(JSON.stringify(r)).not.toContain(token);
  });
});

/* ---------- salvar ---------- */

describe("salvarRetomadaLogica", () => {
  it("sem admin: sem_acesso, sem falar com a Evolution nem gravar", async () => {
    const { fetch, chamadas } = fetchFalso(ABERTA, SEM_DONO);
    expect(
      await salvarRetomadaLogica(
        contexto({ admin: false }).ctx,
        { serverUrl: SERVIDOR, instanceName: "", numero: "11 98765-4321" },
        { fetch },
      ),
    ).toEqual({ ok: false, erro: "sem_acesso" });
    expect(chamadas).toHaveLength(0);
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });

  it("o celular leu: grava a conexão com o token da instância (nunca uma chave colada) e o nome 'nina'", async () => {
    const token = await tokenDaInstanciaEvolution(SERVIDOR, "nina");
    // a validação (aberta) e o número (fetchInstances): o token é a chave, então não há a conferência extra
    const { fetch, chamadas } = fetchFalso(ABERTA, SEM_DONO);
    const r = await salvarRetomadaLogica(
      contexto().ctx,
      { serverUrl: `${SERVIDOR}/`, instanceName: "", numero: "11 98765-4321" },
      { fetch },
    );
    expect(r).toMatchObject({ ok: true, gateway: "evolution", nome: "+55 11 98765-4321" });
    expect(chamadas.map((c) => c.url)).toEqual([
      `${SERVIDOR}/instance/connectionState/nina`,
      `${SERVIDOR}/instance/fetchInstances?instanceName=nina`,
    ]);
    for (const c of chamadas) expect(apikey(c)).toBe(token);
    const gravada = dubles.gravarConexao.mock.calls[0]![0] as {
      id_externo: string;
      segredos: Record<string, string>;
      parametros: Record<string, unknown>;
    };
    expect(gravada.id_externo).toBe("nina");
    expect(gravada.segredos["apiKey"]).toBe(token);
    expect(gravada.parametros["numero"]).toBe("5511987654321");
    expect(JSON.stringify(r)).not.toContain(token);
  });

  it("a instância que não é da Ciranda: nada é gravado, e a tela pede a chave de novo", async () => {
    const { fetch } = fetchFalso(RECUSADA);
    const r = await salvarRetomadaLogica(
      contexto().ctx,
      { serverUrl: SERVIDOR, instanceName: "vendas", numero: "11 98765-4321" },
      { fetch },
    );
    expect(r).toEqual({
      ok: false,
      erro: "credencial_invalida",
      campo: "apiKey",
      mensagem: MENSAGEM_SEM_CHAVE_AQUI,
    });
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });

  it("o número inválido volta antes de falar com a Evolution", async () => {
    const { fetch, chamadas } = fetchFalso(ABERTA);
    const r = await salvarRetomadaLogica(
      contexto().ctx,
      { serverUrl: SERVIDOR, instanceName: "", numero: "12" },
      { fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "numero_invalido", campo: "numero" });
    expect(chamadas).toHaveLength(0);
  });

  it("a instância ainda desconectada: instancia_desconectada (a tela volta ao QR), sem gravar", async () => {
    const { fetch } = fetchFalso(FECHADA);
    const r = await salvarRetomadaLogica(
      contexto().ctx,
      { serverUrl: SERVIDOR, instanceName: "", numero: "11 98765-4321" },
      { fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "instancia_desconectada" });
    expect(dubles.gravarConexao).not.toHaveBeenCalled();
  });
});

/* ---------- camada de dados ---------- */

describe("camada de dados da retomada", () => {
  it("onboarding: o modo de teste rejeita as funções não passadas; sem dono, nenhum membro conhecido", async () => {
    const dados = criarDadosOnboardingMemoria();
    await expect(
      dados.pedirQrRetomada({ serverUrl: SERVIDOR, instanceName: "", pedir: "qr" }),
    ).rejects.toThrow(/pedirQrRetomada/);
    await expect(
      dados.salvarRetomada({ serverUrl: SERVIDOR, instanceName: "", numero: "1" }),
    ).rejects.toThrow(/salvarRetomada/);
    expect(dados.membro.emCache()).toBeNull();
    expect(await dados.membro.agora()).toBeNull();
    const comDono = criarDadosOnboardingMemoria({ dono: "m-1" });
    expect(comDono.membro.emCache()).toBe("m-1");
    expect(await comDono.membro.agora()).toBe("m-1");
  });

  it("onboarding no banco: repassa ao servidor; só o salvar que deu certo relê a conexão; sem a função, rejeita", async () => {
    const f = criarClienteFalso({ consulta: () => ({ data: null, error: null }) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const espia = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const pedirQrRetomada = vi.fn(async () => ({
      ok: true as const,
      conectado: false as const,
      qr: PNG,
      passkey: false,
    }));
    const salvarRetomada = vi.fn(async () => ({
      ok: true as const,
      conexao_id: "c1",
      nome: "+55 11 98765-4321",
      gateway: "evolution" as const,
      url_webhook: "https://x",
      avisos: [],
    }));
    const base: ServidorOnboarding = {
      salvarConexao: vi.fn(),
      salvarChaveIA: vi.fn(),
      pedirQr: vi.fn(),
      listarVozes: vi.fn(),
      escolherVoz: vi.fn(),
      desconectarCelular: vi.fn(),
      usarChaveElevenLabs: vi.fn(),
    };
    const { result } = renderHook(
      () => useDadosOnboardingBanco(f.cliente, { ...base, pedirQrRetomada, salvarRetomada }),
      { wrapper },
    );
    expect(
      await result.current.pedirQrRetomada({ serverUrl: SERVIDOR, instanceName: "", pedir: "qr" }),
    ).toMatchObject({ qr: PNG });
    expect(pedirQrRetomada).toHaveBeenCalledWith({
      serverUrl: SERVIDOR,
      instanceName: "",
      pedir: "qr",
    });
    expect(espia).not.toHaveBeenCalled();
    await result.current.salvarRetomada({
      serverUrl: SERVIDOR,
      instanceName: "",
      numero: "11 98765-4321",
    });
    expect(espia).toHaveBeenCalledWith({ queryKey: CHAVES.conexao });
    // sem as funções (um servidor antigo nos testes), a retomada rejeita como uma falha de rede
    const sem = renderHook(() => useDadosOnboardingBanco(f.cliente, base), { wrapper });
    await expect(
      sem.result.current.pedirQrRetomada({ serverUrl: SERVIDOR, instanceName: "", pedir: "qr" }),
    ).rejects.toThrow(/pedirQrRetomada/);
    queryClient.clear();
  });

  it("onboarding no banco: o membro logado é o Eu em cache da mesma sessão; outra sessão relê o Eu; sem sessão, null", async () => {
    const membro = (id: string, uid: string) => ({
      id,
      nome: "Admin",
      email: "a@exemplo.com",
      papel: "admin",
      ativo: true,
      user_id: uid,
      criado_em: "2026-11-30T12:00:00Z",
      vistos: {},
    });
    const sessao = { uid: "u-1" as string | null };
    const f = criarClienteFalso({
      consulta: (c) =>
        c.tabela === "membros" ? { data: membro("m-2", "u-2"), error: null } : undefined,
    });
    // a sessão do navegador muda quando outra conta entra em outra aba
    f.cliente.auth.getSession = (async () => ({
      data: { session: sessao.uid ? { user: { id: sessao.uid } } : null },
      error: null,
    })) as unknown as typeof f.cliente.auth.getSession;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(CHAVES.eu, membro("m-1", "u-1"));
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const base = {} as ServidorOnboarding;
    const { result } = renderHook(() => useDadosOnboardingBanco(f.cliente, base), { wrapper });
    const lidos = () => f.consultas.filter((c) => c.tabela === "membros").length;

    expect(result.current.membro.emCache()).toBe("m-1");
    expect(await result.current.membro.agora()).toBe("m-1");
    expect(lidos()).toBe(0);
    // outra conta entrou em outra aba: a sessão é dela, e o Eu é lido de novo
    sessao.uid = "u-2";
    expect(await result.current.membro.agora()).toBe("m-2");
    expect(lidos()).toBe(1);
    sessao.uid = null;
    expect(await result.current.membro.agora()).toBeNull();
    queryClient.clear();
  });
});
