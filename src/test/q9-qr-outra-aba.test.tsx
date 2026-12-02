import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";

import { Onboarding } from "@/features/onboarding/Onboarding";
import { EtapaConexao } from "@/features/onboarding/conexao";
import { TEMPO_VOLTA_DISCO_MS, TEXTOS_QR } from "@/features/onboarding/conexao/qr/PassoQr";
import {
  CHAVE_QR_PENDENTE,
  VALIDADE_QR_PENDENTE_MS,
  apagarQrPendente,
  esquecerQrPendente,
  existeQrPendente,
  guardarQrPendente,
  lerQrPendente,
  sanearQrPendente,
} from "@/features/onboarding/conexao/qr/qrPendente";
import {
  CHAVE_SESSION_STORAGE,
  limparEstadoOnboarding,
  lerEstadoOnboarding,
} from "@/features/onboarding/estado";
import { consumirDesdobra } from "@/features/onboarding/lista";
import { PalcoContexto } from "@/features/onboarding/palco";
import type { ResultadoSalvarConexao } from "@/features/mensageria/configuracao.functions";
import { MENSAGEM_SEM_CHAVE_AQUI } from "@/features/mensageria/qr.server";
import type {
  EntradaDesconectarCelular,
  EntradaPedirQrRetomada,
  EntradaQr,
  EntradaSalvarRetomada,
  ResultadoDesconectarCelularConexao,
  ResultadoPedirQr,
  ResultadoPedirQrRetomada,
} from "@/features/mensageria/qr.functions";
import {
  ProvedorDadosOnboarding,
  criarDadosOnboardingMemoria,
} from "@/features/plataforma/dados/onboarding";

// Q9: o QR da Evolution em outra aba do onboarding (spec-qr-whatsapp, seção 9). A aba que clicou em
// "Conectar" guarda no navegador só a base do servidor, o nome da instância, o número, o dono, a
// tentativa e a hora; outra aba (ou a mesma, recarregada) abre direto no QR, acompanha e salva pelas
// funções da retomada, que refazem o token da instância no servidor. A aba retomada nunca desconecta;
// a aba original só tira sozinha o celular de outro número se o registro dela ainda existe. Mesmo
// molde do q3: dados em memória, palco e voo de mentira, nada vai à rede nem ao banco. Uma "outra
// aba" é desmontar e montar de novo com o sessionStorage limpo: as abas só se falam pelo localStorage.

const getSession = vi.fn();
const signOut = vi.fn(async () => ({ error: null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: () => getSession(), signOut: (...a: unknown[]) => signOut(...(a as [])) },
  },
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

const voo = {
  ativo: false,
  pousar: vi.fn(),
  voar: vi.fn(() => Promise.resolve()),
  mudarEstado: vi.fn(),
  legenda: vi.fn(),
  soltar: vi.fn(),
};
const reduzido = { sim: false };
vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return {
    ...real,
    useVooNina: () => voo,
    movimentoReduzido: () => reduzido.sim || real.movimentoReduzido(),
    rolarAteEMedir: (...a: Parameters<typeof real.rolarAteEMedir>) =>
      reduzido.sim ? Promise.resolve(null) : real.rolarAteEMedir(...a),
  };
});

const anunciar = vi.fn();
const salvarConexao =
  vi.fn<
    (e: { gateway: string; campos: Record<string, string> }) => Promise<ResultadoSalvarConexao>
  >();
const pedirQr = vi.fn<(e: EntradaQr) => Promise<ResultadoPedirQr>>();
const desconectarCelular =
  vi.fn<(e: EntradaDesconectarCelular) => Promise<ResultadoDesconectarCelularConexao>>();
const pedirQrRetomada = vi.fn<(e: EntradaPedirQrRetomada) => Promise<ResultadoPedirQrRetomada>>();
const salvarRetomada = vi.fn<(e: EntradaSalvarRetomada) => Promise<ResultadoSalvarConexao>>();
/** O membro logado agora: o teste troca para simular outra conta que entrou em outra aba. */
const membroAgora = vi.fn<() => Promise<string | null>>();

const DONO = "membro-a";
const CHAVE_COLADA = "evoChaveGlobalSecretaQ9-0011223344";
const CAMPOS = {
  numero: "11 98765-4321",
  serverUrl: "https://evo.exemplo.com.br",
  instanceName: "",
  apiKey: CHAVE_COLADA,
};
const PENDENTE = { serverUrl: CAMPOS.serverUrl, instanceName: "nina", numero: CAMPOS.numero };
const DESCONECTADA: ResultadoSalvarConexao = {
  ok: false,
  erro: "instancia_desconectada",
  mensagem: "A instância existe, mas o WhatsApp não está conectado nela.",
};
const SALVA: ResultadoSalvarConexao = {
  ok: true,
  conexao_id: "conexao-q9",
  nome: "+55 11 98765-4321",
  gateway: "evolution",
  url_webhook: "https://ref.supabase.co/functions/v1/nina-whatsapp/evolution/conexao-q9",
  avisos: [],
};
const CONECTADO = "+55 21 99876-5432";
const INFORMADO = "+55 11 98765-4321";
const DIFERENTE: ResultadoSalvarConexao = {
  ok: false,
  erro: "numero_diferente",
  numero_conectado: CONECTADO,
  numero_informado: INFORMADO,
  mensagem: `Este celular é do ${CONECTADO}, não do ${INFORMADO} que você informou.`,
};

/** O celular do teste: enquanto `leu` for falso, a instância fica esperando o QR. */
const celular = { leu: false };
let nImagem = 0;
function respostaQr(pedir: string): ResultadoPedirQrRetomada {
  if (celular.leu) return { ok: true, conectado: true, rotulo: "+55 11 98765-4321" };
  if (pedir === "situacao") return { ok: true, conectado: false, qr: null, passkey: false };
  return {
    ok: true,
    conectado: false,
    qr: `data:image/png;base64,UTlR${++nImagem}`,
    passkey: false,
  };
}

function montarOnboarding(o: { dono?: string | null; estrito?: boolean } = {}) {
  const dono = o.dono === undefined ? DONO : o.dono;
  const dados = criarDadosOnboardingMemoria({
    dono,
    membroAgora,
    salvarConexao,
    pedirQr,
    desconectarCelular,
    pedirQrRetomada,
    salvarRetomada,
  });
  membroAgora.mockResolvedValue(dono);
  const arvore = (
    <ProvedorDadosOnboarding dados={dados}>
      <PalcoContexto.Provider value={{ ninaNoPalco: vi.fn(), anunciar, recolherBarra: vi.fn() }}>
        <EtapaConexao avancar={vi.fn()} voltar={() => {}} />
      </PalcoContexto.Provider>
    </ProvedorDadosOnboarding>
  );
  // o StrictMode na raiz (como no app): passado como wrapper do render, ele não repete os efeitos
  return render(o.estrito ? <StrictMode>{arvore}</StrictMode> : arvore);
}

async function passar(ms: number, passo = 20) {
  for (let feito = 0; feito < ms; feito += passo) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(passo, ms - feito));
    });
  }
}

const campo = (id: string) => document.getElementById(`f-evolution-${id}`) as HTMLInputElement;
const fase = () => document.getElementById("lista-cartao")?.getAttribute("data-fase");
const tituloQr = () => screen.queryByRole("heading", { level: 2, name: TEXTOS_QR.titulo });
const tituloDiferente = () =>
  screen.queryByRole("heading", { level: 2, name: TEXTOS_QR.diferenteTitulo });
const imagemQr = () =>
  screen.queryByRole("img", { name: TEXTOS_QR.alt }) as HTMLImageElement | null;
const pendente = () => {
  const bruto = window.localStorage.getItem(CHAVE_QR_PENDENTE);
  return bruto === null ? null : (JSON.parse(bruto) as Record<string, unknown>);
};
const clicar = (nome: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name: nome }));

/** A aba A: escolhe a Evolution, cola tudo e clica em Conectar; o servidor responde "desconectada". */
async function abaQueConectou(o: { dono?: string | null; estrito?: boolean } = {}) {
  if (salvarConexao.getMockImplementation() === undefined)
    salvarConexao.mockResolvedValue(DESCONECTADA);
  pedirQr.mockImplementation(async (e) => respostaQr(e.pedir) as ResultadoPedirQr);
  montarOnboarding(o);
  fireEvent.click(screen.getByRole("button", { name: /^Não oficial/ }));
  await passar(10);
  fireEvent.click(screen.getByRole("button", { name: /^Evolution/ }));
  await passar(500);
  for (const [id, v] of Object.entries(CAMPOS))
    fireEvent.change(campo(id), { target: { value: v } });
  fireEvent.click(document.getElementById("btn-conectar-evolution")!);
  await passar(4500);
}

/** Uma aba nova: o sessionStorage é da aba (começa vazio); o localStorage é do navegador. */
function abrirOutraAba(o: { dono?: string | null; estrito?: boolean } = {}) {
  cleanup();
  window.sessionStorage.clear();
  return montarOnboarding(o);
}

/** Recomeça do zero no mesmo teste: nenhuma aba aberta, nada no navegador. */
function navegadorLimpo() {
  cleanup();
  window.sessionStorage.clear();
  limparEstadoOnboarding();
  window.localStorage.removeItem(CHAVE_QR_PENDENTE);
  celular.leu = false;
}

/** Na aba A, do QR ao "outro número": o celular errado lê, e o salvar volta numero_diferente. */
async function abaQueConectouNoDiferente() {
  salvarConexao
    .mockResolvedValueOnce(DESCONECTADA)
    .mockResolvedValueOnce(DIFERENTE)
    .mockResolvedValue(SALVA);
  await abaQueConectou();
  celular.leu = true;
  await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
  expect(tituloDiferente()).toBeInTheDocument();
}

beforeEach(() => {
  vi.useFakeTimers();
  limparEstadoOnboarding();
  window.localStorage.removeItem(CHAVE_QR_PENDENTE);
  for (const f of [
    salvarConexao,
    pedirQr,
    desconectarCelular,
    pedirQrRetomada,
    salvarRetomada,
    membroAgora,
    anunciar,
  ])
    f.mockReset();
  pedirQrRetomada.mockImplementation(async (e) => respostaQr(e.pedir));
  desconectarCelular.mockResolvedValue({ ok: true });
  celular.leu = false;
  nImagem = 0;
  reduzido.sim = false;
  voo.ativo = false;
  getSession.mockReset();
  getSession.mockResolvedValue({ data: { session: { access_token: "x" } }, error: null });
  signOut.mockClear();
  consumirDesdobra();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.sessionStorage.clear();
  window.localStorage.removeItem(CHAVE_QR_PENDENTE);
});

describe("o que fica guardado no navegador", () => {
  it("o Conectar da Evolution guarda só a base, o nome, o número, o dono, a tentativa e a hora; nunca a chave", async () => {
    await abaQueConectou();
    expect(tituloQr()).toBeInTheDocument();
    const registro = pendente()!;
    expect(Object.keys(registro).sort()).toEqual([
      "desde",
      "dono",
      "instanceName",
      "numero",
      "serverUrl",
      "tentativa",
    ]);
    expect(registro).toMatchObject({
      dono: DONO,
      serverUrl: CAMPOS.serverUrl,
      instanceName: "nina",
      numero: CAMPOS.numero,
    });
    // a chave não está em lugar nenhum do navegador, nem no estado do onboarding
    for (const armazem of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < armazem.length; i++)
        expect(armazem.getItem(armazem.key(i)!)).not.toContain(CHAVE_COLADA);
    }
    expect(window.sessionStorage.getItem(CHAVE_SESSION_STORAGE) ?? "").not.toContain("evo.exemplo");
  });

  it("a gravação e a leitura copiam só a lista branca; o que não serve, vence ou é de outro membro sai", () => {
    expect(
      guardarQrPendente({
        ...PENDENTE,
        dono: DONO,
        tentativa: "t1",
        apiKey: CHAVE_COLADA,
      } as never),
    ).toBe(true);
    expect(window.localStorage.getItem(CHAVE_QR_PENDENTE)).not.toContain(CHAVE_COLADA);
    const agora = Date.now();
    const bom = { ...PENDENTE, dono: "m1", tentativa: "t1", desde: agora };
    expect(
      sanearQrPendente(
        { ...bom, serverUrl: "https://evo.exemplo.com.br/api/?apikey=x#painel" },
        agora,
      ),
    ).toMatchObject({
      serverUrl: "https://evo.exemplo.com.br/api",
    });
    for (const ruim of [
      { ...bom, serverUrl: "http://evo.exemplo.com.br" },
      { ...bom, serverUrl: "https://10.0.0.1" },
      { ...bom, numero: "" },
      { ...bom, desde: agora - VALIDADE_QR_PENDENTE_MS - 1 },
      { ...bom, desde: "ontem" },
      { ...bom, dono: "" },
      { ...bom, dono: "um dono com espaço" },
      { ...bom, tentativa: undefined },
      [],
      null,
    ]) {
      expect(sanearQrPendente(ruim, agora)).toBeNull();
    }
    window.localStorage.setItem(CHAVE_QR_PENDENTE, "{quebrado");
    expect(lerQrPendente(DONO)).toBeNull();
    expect(pendente()).toBeNull();
    guardarQrPendente({ ...PENDENTE, dono: "outro", tentativa: "t1" });
    // sem membro conhecido, nada é lido nem apagado; com outro membro, o registro sai
    expect(lerQrPendente(null)).toBeNull();
    expect(pendente()).not.toBeNull();
    expect(lerQrPendente(DONO)).toBeNull();
    expect(pendente()).toBeNull();
  });

  it("cada aba apaga só a tentativa dela; o Sair apaga qualquer uma", () => {
    guardarQrPendente({ ...PENDENTE, dono: DONO, tentativa: "nova" });
    apagarQrPendente("velha");
    expect(existeQrPendente("nova")).toBe(true);
    expect(existeQrPendente("velha")).toBe(false);
    apagarQrPendente("nova");
    expect(pendente()).toBeNull();
    guardarQrPendente({ ...PENDENTE, dono: DONO, tentativa: "nova" });
    esquecerQrPendente();
    expect(pendente()).toBeNull();
  });

  it("a Z-API no passo do QR não guarda nada; sem membro conhecido, a Evolution também não", async () => {
    salvarConexao.mockResolvedValue(DESCONECTADA);
    pedirQr.mockImplementation(async (e) => respostaQr(e.pedir) as ResultadoPedirQr);
    montarOnboarding();
    fireEvent.click(screen.getByRole("button", { name: /^Não oficial/ }));
    await passar(10);
    fireEvent.click(screen.getByRole("button", { name: /^Z-API/ }));
    await passar(500);
    const z = {
      numero: "11 98765-4321",
      instanceId: "3C2A99",
      instanceToken: "tokenDaInstancia55",
      clientToken: "clienteToken44",
    };
    for (const [id, v] of Object.entries(z))
      fireEvent.change(document.getElementById(`f-zapi-${id}`)!, { target: { value: v } });
    fireEvent.click(document.getElementById("btn-conectar-zapi")!);
    await passar(4500);
    expect(tituloQr()).toBeInTheDocument();
    expect(pendente()).toBeNull();

    navegadorLimpo();
    await abaQueConectou({ dono: null });
    expect(tituloQr()).toBeInTheDocument();
    expect(pendente()).toBeNull();
  });
});

describe("outra aba e a aba recarregada mostram o QR", () => {
  it("a aba nova abre direto no QR, pela retomada, sem a chave; os campos ficam com o que não é segredo", async () => {
    await abaQueConectou();
    expect(imagemQr()?.src).toBe("data:image/png;base64,UTlR1");

    abrirOutraAba();
    await passar(200);
    expect(fase()).toBe("qr");
    expect(tituloQr()).toHaveFocus();
    expect(imagemQr()?.src).toBe("data:image/png;base64,UTlR2");
    expect(anunciar).toHaveBeenCalledWith("Falta ler o QR code com o WhatsApp do celular.");
    expect(pedirQrRetomada).toHaveBeenCalledWith({
      serverUrl: CAMPOS.serverUrl,
      instanceName: "nina",
      pedir: "qr",
    });
    expect(JSON.stringify(pedirQrRetomada.mock.calls)).not.toContain(CHAVE_COLADA);
    expect(campo("serverUrl").value).toBe(CAMPOS.serverUrl);
    expect(campo("instanceName").value).toBe("nina");
    expect(campo("numero").value).toBe(CAMPOS.numero);
    expect(campo("apiKey").value).toBe("");
    expect(document.body.textContent).toContain("+55 11 98765-4321");
    // o estado do onboarding desta aba sabe o modo e o gateway, e mais nada
    expect(lerEstadoOnboarding().conexao).toMatchObject({
      modo: "naooficial",
      gateway: "evolution",
      rotulo: null,
    });
  });

  it("recarregar a mesma aba (o sessionStorage fica) também volta ao QR", async () => {
    await abaQueConectou();
    cleanup();
    montarOnboarding();
    await passar(200);
    expect(tituloQr()).toBeInTheDocument();
    expect(pedirQrRetomada).toHaveBeenCalledWith({
      serverUrl: CAMPOS.serverUrl,
      instanceName: "nina",
      pedir: "qr",
    });
  });

  it("a retomada acompanha até conectar, salva sem a chave, mostra 'Tudo certo' e o registro sai assim que o salvar responde", async () => {
    salvarRetomada.mockResolvedValue(SALVA);
    await abaQueConectou();
    abrirOutraAba();
    await passar(3300);
    expect(pedirQrRetomada).toHaveBeenLastCalledWith({
      serverUrl: CAMPOS.serverUrl,
      instanceName: "nina",
      pedir: "situacao",
    });

    celular.leu = true;
    for (let i = 0; i < 80 && salvarRetomada.mock.calls.length === 0; i++) await passar(50);
    expect(salvarRetomada).toHaveBeenCalledWith({
      serverUrl: CAMPOS.serverUrl,
      instanceName: "nina",
      numero: CAMPOS.numero,
    });
    await passar(100);
    // ainda girando, e o registro já saiu: quem recarregar agora não volta ao QR
    expect(screen.queryByText("Tudo certo, WhatsApp conectado.")).toBeNull();
    expect(pendente()).toBeNull();
    await passar(4500);
    expect(screen.getByText("Tudo certo, WhatsApp conectado.")).toBeInTheDocument();
    expect(lerEstadoOnboarding().conexao).toMatchObject({
      gateway: "evolution",
      rotulo: "+55 11 98765-4321",
    });
    // o salvarConexao (com a chave) só foi chamado na aba que colou
    expect(salvarConexao).toHaveBeenCalledTimes(1);
    expect(desconectarCelular).not.toHaveBeenCalled();
  });

  it("o QR expira na outra aba como na primeira, e 'Gerar outro QR code' pede de novo pela retomada", async () => {
    await abaQueConectou();
    abrirOutraAba();
    await passar(60_700);
    expect(screen.getByText(TEXTOS_QR.expirado)).toBeInTheDocument();
    const antes = pedirQrRetomada.mock.calls.length;
    clicar(TEXTOS_QR.gerarOutro);
    await passar(200);
    expect(pedirQrRetomada.mock.calls.length).toBeGreaterThan(antes);
    expect(pedirQrRetomada).toHaveBeenLastCalledWith({
      serverUrl: CAMPOS.serverUrl,
      instanceName: "nina",
      pedir: "qr",
    });
    expect(pendente()).not.toBeNull();
  });

  it("a instância que não é da Ciranda recusa o token: o passo pede a chave, e 'Corrigir os dados' foca a chave e apaga o registro", async () => {
    pedirQrRetomada.mockResolvedValue({
      ok: false,
      erro: "credencial_invalida",
      campo: "apiKey",
      mensagem: MENSAGEM_SEM_CHAVE_AQUI,
    });
    guardarQrPendente({ ...PENDENTE, instanceName: "vendas", dono: DONO, tentativa: "t1" });
    reduzido.sim = true;
    montarOnboarding();
    await passar(300);
    expect(screen.getAllByText(/cole a chave de API de novo/).length).toBeGreaterThan(0);
    clicar("Corrigir os dados");
    await passar(300);
    expect(fase()).toBe("form");
    expect(campo("apiKey")).toHaveFocus();
    expect(campo("instanceName").value).toBe("vendas");
    expect(pendente()).toBeNull();
  });

  it("'Corrigir os dados' na aba que colou apaga o registro: outra aba abre nos campos", async () => {
    await abaQueConectou();
    expect(pendente()).not.toBeNull();
    clicar("Corrigir os dados");
    await passar(400);
    expect(pendente()).toBeNull();
    abrirOutraAba();
    await passar(200);
    expect(tituloQr()).toBeNull();
    expect(pedirQrRetomada).not.toHaveBeenCalled();
  });

  it("o registro vencido (mais de 30 min) não abre o QR", async () => {
    guardarQrPendente(
      { ...PENDENTE, dono: DONO, tentativa: "t1" },
      Date.now() - VALIDADE_QR_PENDENTE_MS - 1000,
    );
    montarOnboarding();
    await passar(200);
    expect(tituloQr()).toBeNull();
    expect(pedirQrRetomada).not.toHaveBeenCalled();
  });
});

describe("a aba retomada não tem como desconectar o celular", () => {
  /** Outra aba no QR; o celular de outro número lê, e o salvar da retomada volta numero_diferente. */
  async function retomadaNoDiferente() {
    salvarRetomada.mockResolvedValueOnce(DIFERENTE).mockResolvedValue(SALVA);
    await abaQueConectou();
    abrirOutraAba();
    await passar(200);
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(tituloDiferente()).toBeInTheDocument();
  }

  it("'Desconectar e ler de novo' volta ao formulário com a chave marcada; nada é desconectado e o registro sai", async () => {
    await retomadaNoDiferente();
    clicar(TEXTOS_QR.desconectar);
    await passar(400);
    expect(fase()).toBe("form");
    expect(campo("apiKey")).toHaveFocus();
    expect(campo("apiKey")).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText(
        "Para desconectar este celular, cole a chave de API de novo e clique em Conectar.",
      ),
    ).toBeInTheDocument();
    expect(campo("serverUrl").value).toBe(CAMPOS.serverUrl);
    expect(desconectarCelular).not.toHaveBeenCalled();
    expect(pendente()).toBeNull();
    // com a chave colada, vale o fluxo de antes (outra tentativa, com o salvarConexao)
    salvarConexao.mockResolvedValue(DIFERENTE);
    fireEvent.change(campo("apiKey"), { target: { value: CHAVE_COLADA } });
    fireEvent.click(document.getElementById("btn-conectar-evolution")!);
    await passar(4500);
    expect(salvarConexao).toHaveBeenLastCalledWith({
      gateway: "evolution",
      campos: { ...CAMPOS, instanceName: "nina" },
    });
    expect(tituloDiferente()).toBeInTheDocument();
  });

  it("'Corrigir os dados' e sair da etapa não desconectam", async () => {
    await retomadaNoDiferente();
    clicar("Corrigir os dados");
    await passar(400);
    expect(fase()).toBe("form");
    expect(desconectarCelular).not.toHaveBeenCalled();

    // de novo, e agora a etapa desmonta com o aviso na tela
    navegadorLimpo();
    salvarConexao.mockReset();
    await retomadaNoDiferente();
    cleanup();
    await passar(100);
    expect(desconectarCelular).not.toHaveBeenCalled();
  });

  it("'Usar o …' salva pela retomada com o número que leu", async () => {
    await retomadaNoDiferente();
    clicar(TEXTOS_QR.usarConectado(CONECTADO));
    await passar(4500);
    expect(salvarRetomada).toHaveBeenLastCalledWith({
      serverUrl: CAMPOS.serverUrl,
      instanceName: "nina",
      numero: CONECTADO,
    });
    expect(screen.getByText("Tudo certo, WhatsApp conectado.")).toBeInTheDocument();
    expect(pendente()).toBeNull();
  });
});

describe("S1: a aba que colou a chave só tira sozinha o celular de outro número se o registro dela existe", () => {
  it("o registro sumiu (outra aba salvou com este celular): 'Corrigir os dados' não desconecta", async () => {
    await abaQueConectouNoDiferente();
    // a outra aba: "Usar o …" salvou, e o registro saiu na resposta
    apagarQrPendente(pendente()!["tentativa"] as string);
    clicar("Corrigir os dados");
    await passar(400);
    expect(fase()).toBe("form");
    expect(desconectarCelular).not.toHaveBeenCalled();
  });

  it("o registro existe (ninguém salvou): 'Corrigir os dados' desconecta, como na seção 8, e o registro sai", async () => {
    await abaQueConectouNoDiferente();
    expect(pendente()).not.toBeNull();
    clicar("Corrigir os dados");
    await passar(400);
    expect(desconectarCelular).toHaveBeenCalledTimes(1);
    // o nome vazio não vai nos campos colados (o servidor usa a "nina")
    const { instanceName: _vazio, ...colados } = CAMPOS;
    expect(desconectarCelular).toHaveBeenCalledWith({ gateway: "evolution", campos: colados });
    expect(pendente()).toBeNull();
  });

  it("sair da etapa com o aviso na tela segue a mesma regra", async () => {
    await abaQueConectouNoDiferente();
    apagarQrPendente(pendente()!["tentativa"] as string);
    cleanup();
    await passar(100);
    expect(desconectarCelular).not.toHaveBeenCalled();

    navegadorLimpo();
    await abaQueConectouNoDiferente();
    cleanup();
    await passar(100);
    expect(desconectarCelular).toHaveBeenCalledTimes(1);
  });

  it("sem o registro gravado (sem membro conhecido), vale a seção 8 inteira: desconecta", async () => {
    salvarConexao
      .mockResolvedValueOnce(DESCONECTADA)
      .mockResolvedValueOnce(DIFERENTE)
      .mockResolvedValue(SALVA);
    await abaQueConectou({ dono: null });
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(tituloDiferente()).toBeInTheDocument();
    clicar("Corrigir os dados");
    await passar(400);
    expect(desconectarCelular).toHaveBeenCalledTimes(1);
  });
});

describe("S2: o registro só vale para o membro logado agora, conferido a cada uso", () => {
  it("na montagem: outro membro não retoma o QR, e o registro da conta anterior sai", async () => {
    guardarQrPendente({ ...PENDENTE, dono: "membro-anterior", tentativa: "t1" });
    montarOnboarding({ dono: "membro-novo" });
    await passar(200);
    expect(tituloQr()).toBeNull();
    expect(pedirQrRetomada).not.toHaveBeenCalled();
    expect(campo("serverUrl")).toBeNull();
    expect(pendente()).toBeNull();
  });

  it("com a etapa montada: outra conta entra em outra aba, e a próxima consulta leva a etapa ao começo", async () => {
    await abaQueConectou();
    abrirOutraAba();
    await passar(200);
    expect(tituloQr()).toBeInTheDocument();
    const pedidos = pedirQrRetomada.mock.calls.length;

    membroAgora.mockResolvedValue("membro-b");
    await passar(3300);
    expect(tituloQr()).toBeNull();
    expect(fase()).toBe("form");
    expect(screen.getByRole("button", { name: /^Não oficial/ })).toBeInTheDocument();
    expect(campo("serverUrl")).toBeNull();
    expect(lerEstadoOnboarding().conexao).toMatchObject({ modo: null, gateway: null });
    expect(pendente()).toBeNull();
    expect(pedirQrRetomada.mock.calls.length).toBe(pedidos);
    await passar(10_000);
    expect(pedirQrRetomada.mock.calls.length).toBe(pedidos);
    expect(salvarRetomada).not.toHaveBeenCalled();
  });

  it("antes de salvar: o celular leu, mas outra conta entrou; nada é salvo e a etapa volta ao começo", async () => {
    salvarRetomada.mockResolvedValue(SALVA);
    await abaQueConectou();
    abrirOutraAba();
    await passar(3300);
    // a consulta que vê o celular ainda é do mesmo membro; o salvar já não é
    membroAgora.mockResolvedValueOnce(DONO).mockResolvedValue("membro-b");
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(salvarRetomada).not.toHaveBeenCalled();
    expect(fase()).toBe("form");
    expect(screen.queryByText("Tudo certo, WhatsApp conectado.")).toBeNull();
    expect(pendente()).toBeNull();
  });

  it("sem sessão agora (membro desconhecido), a retomada segue e o servidor decide", async () => {
    await abaQueConectou();
    abrirOutraAba();
    membroAgora.mockResolvedValue(null);
    await passar(3300);
    expect(tituloQr()).toBeInTheDocument();
    expect(pendente()).not.toBeNull();
  });

  it("o Sair do onboarding apaga o registro: quem entra depois neste navegador não o vê", async () => {
    guardarQrPendente({ ...PENDENTE, dono: DONO, tentativa: "t1" });
    const dados = criarDadosOnboardingMemoria({ dono: DONO, pedirQrRetomada });
    const raiz = createRootRoute({ component: () => <Outlet /> });
    const router = createRouter({
      routeTree: raiz.addChildren([
        createRoute({
          getParentRoute: () => raiz,
          path: "/onboarding",
          component: () => <Onboarding aoConcluir={() => {}} dados={dados} />,
        }),
        createRoute({
          getParentRoute: () => raiz,
          path: "/entrar",
          component: () => <p>tela entrar</p>,
        }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/onboarding"] }),
    });
    render(<RouterProvider router={router} />);
    await passar(400);
    expect(tituloQr()).toBeInTheDocument();
    clicar("Sair da conta");
    await passar(400);
    expect(signOut).toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/entrar");
    expect(pendente()).toBeNull();
  });
});

describe("S5: um id por tentativa, do Conectar até o fim", () => {
  it("o 'Tentar de novo' que volta ao QR mantém o id; o sucesso na outra aba apaga e não sobra registro", async () => {
    // o celular leu, o salvar falhou (rede), o "Tentar de novo" achou a instância desconectada de novo
    salvarConexao
      .mockResolvedValueOnce(DESCONECTADA)
      .mockRejectedValueOnce(new Error("rede"))
      .mockResolvedValueOnce(DESCONECTADA)
      .mockResolvedValue(SALVA);
    await abaQueConectou();
    const id = pendente()!["tentativa"];
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(fase()).toBe("erro");
    celular.leu = false;
    clicar("Tentar de novo");
    await passar(4500);
    expect(tituloQr()).toBeInTheDocument();
    expect(pendente()!["tentativa"]).toBe(id);

    // a outra aba retomou esta tentativa e salva: o registro sai, sem sobrar um de id novo
    salvarRetomada.mockResolvedValue(SALVA);
    abrirOutraAba();
    await passar(200);
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS + 4500);
    expect(screen.getByText("Tudo certo, WhatsApp conectado.")).toBeInTheDocument();
    expect(pendente()).toBeNull();
  });

  it("a aba retomada que volta ao QR regrava a mesma tentativa; um Conectar novo, do formulário, ganha outro id", async () => {
    salvarRetomada.mockResolvedValueOnce(DESCONECTADA).mockResolvedValue(SALVA);
    await abaQueConectou();
    const id = pendente()!["tentativa"];
    abrirOutraAba();
    await passar(200);
    celular.leu = true;
    await passar(3100 + TEMPO_VOLTA_DISCO_MS);
    celular.leu = false;
    await passar(4500);
    expect(salvarRetomada).toHaveBeenCalledTimes(1);
    expect(tituloQr()).toBeInTheDocument();
    expect(pendente()!["tentativa"]).toBe(id);

    clicar("Corrigir os dados");
    await passar(400);
    expect(pendente()).toBeNull();
    salvarConexao.mockResolvedValue(DESCONECTADA);
    fireEvent.change(campo("apiKey"), { target: { value: CHAVE_COLADA } });
    fireEvent.click(document.getElementById("btn-conectar-evolution")!);
    await passar(4500);
    expect(pendente()!["tentativa"]).not.toBe(id);
  });
});

describe("S7: o StrictMode (a desmontagem de mentira) não apaga o registro", () => {
  it("a aba que colou guarda o registro, e a retomada abre o QR com ele no navegador", async () => {
    await abaQueConectou({ estrito: true });
    expect(tituloQr()).toBeInTheDocument();
    const id = pendente()!["tentativa"];

    anunciar.mockClear();
    abrirOutraAba({ estrito: true });
    await passar(200);
    expect(tituloQr()).toBeInTheDocument();
    expect(imagemQr()).not.toBeNull();
    expect(pedirQrRetomada).toHaveBeenCalledWith({
      serverUrl: CAMPOS.serverUrl,
      instanceName: "nina",
      pedir: "qr",
    });
    expect(pendente()!["tentativa"]).toBe(id);
    // a leitura não chamou o servidor sem alvo (a desmontagem de mentira apagou o alvo, e ele voltou)
    expect(screen.queryByText(TEXTOS_QR.expirado)).toBeNull();
    // uma entrada só no passo, mesmo com o efeito rodando duas vezes
    expect(
      anunciar.mock.calls.filter(([t]) => t === "Falta ler o QR code com o WhatsApp do celular."),
    ).toHaveLength(1);
    await passar(3300);
    expect(pendente()!["tentativa"]).toBe(id);
  });
});

describe("a 3ª revisão: o dono da tentativa e o QR depois de desconectar", () => {
  it("S2: outra conta entra durante a validação do Conectar: o QR desta aba não vira registro dela", async () => {
    let responder!: (v: ResultadoSalvarConexao) => void;
    salvarConexao.mockImplementation(() => new Promise<ResultadoSalvarConexao>((ok) => (responder = ok)));
    pedirQr.mockImplementation(async (e) => respostaQr(e.pedir) as ResultadoPedirQr);
    montarOnboarding();
    fireEvent.click(screen.getByRole("button", { name: /^Não oficial/ }));
    await passar(10);
    fireEvent.click(screen.getByRole("button", { name: /^Evolution/ }));
    await passar(500);
    for (const [id, v] of Object.entries(CAMPOS))
      fireEvent.change(campo(id), { target: { value: v } });
    fireEvent.click(document.getElementById("btn-conectar-evolution")!);
    await passar(200);
    // a validação ainda no ar, e outra conta entra neste navegador
    membroAgora.mockResolvedValue("membro-b");
    responder(DESCONECTADA);
    await passar(4500);
    expect(pendente()).toBeNull();
  });

  it("S8: a instância já estava conectada a outro número: depois de 'Desconectar e ler de novo', o QR novo fica registrado para outra aba", async () => {
    salvarConexao.mockResolvedValueOnce(DIFERENTE);
    await abaQueConectou();
    expect(tituloDiferente()).toBeInTheDocument();
    expect(pendente()).toBeNull();
    clicar(/Desconectar e ler de novo/);
    await passar(500);
    expect(desconectarCelular).toHaveBeenCalledTimes(1);
    expect(pendente()).toMatchObject({ serverUrl: CAMPOS.serverUrl, dono: DONO });
  });
});
