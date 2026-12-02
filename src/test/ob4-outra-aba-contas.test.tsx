import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { assumirProgresso } from "@/features/conta/dono";
import { Onboarding } from "@/features/onboarding/Onboarding";
import {
  CHAVE_DONO_ONBOARDING,
  lerEstadoOnboarding,
  limparEstadoOnboarding,
  useOnboarding,
  type EstadoOnboarding,
} from "@/features/onboarding/estado";
import {
  criarDadosOnboardingMemoria,
  type DadosOnboarding,
  type GravadoOnboarding,
} from "@/features/plataforma/dados/onboarding";
import type { ModeloListado } from "@/features/servidor/listar-modelos";

// A cópia do progresso no navegador com várias abas e contas (a 2ª revisão do Sol, 30/11/2026). A
// cópia é uma por conta, só a própria conta a lê, e só uma ação da pessoa na aba a grava:
// - S2: a aba antiga recarregada depois de Sair e Entrar em outra aba não recria a cópia sozinha (o
//   Cérebro escolhe o modelo do OpenRouter ao montar); quando a pessoa age, recria a da própria conta;
// - S3: a aba atrasada recarregada não passa por cima da cópia mais nova com essa escolha automática;
// - S4: o concluir atrasado da conta anterior não apaga a cópia da conta atual nem a trava;
// - S5: a leitura da sessão que falha ao abrir não apaga nada: a aba segue do próprio estado.
// Cada aba tem a sessionStorage dela e, quando o teste pede, os módulos dela (o que a página guarda em
// memória); o localStorage é um só. As asserções olham o que a pessoa veria numa aba nova, sem depender
// do formato da cópia.

const auth = vi.hoisted(() => ({ signOut: vi.fn(), getSession: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth } }));
// o modo banco (S5) com os dados em memória: só a leitura da sessão é a de verdade
const banco = vi.hoisted(() => ({ dados: null as DadosOnboarding | null }));
vi.mock("@/features/plataforma/dados/onboarding", async (original) => ({
  ...(await original<typeof import("@/features/plataforma/dados/onboarding")>()),
  useDadosOnboardingBanco: () => banco.dados!,
}));
const listarModelos = vi.hoisted(() => vi.fn());
vi.mock("@/features/servidor/listar-modelos.functions", () => ({
  listarModelos: (arg: unknown) => listarModelos(arg),
}));
const voo = vi.hoisted(() => ({
  ativo: false,
  pousar: vi.fn(),
  voar: vi.fn(() => Promise.resolve()),
  mudarEstado: vi.fn(),
  legenda: vi.fn(),
  soltar: vi.fn(),
}));
vi.mock("@/components/nina/VooNina", async (original) => ({
  ...(await original<typeof import("@/components/nina/VooNina")>()),
  useVooNina: () => voo,
}));
// o Cérebro é o de verdade (ele escolhe o modelo sozinho); as outras etapas, só o título
const etapaFalsa = vi.hoisted(() => (titulo: string) => {
  return function EtapaFalsa() {
    return (
      <section>
        <h1 tabIndex={-1}>{titulo}</h1>
      </section>
    );
  };
});
vi.mock("@/features/onboarding/conexao", () => ({ EtapaConexao: etapaFalsa("WhatsApp") }));
vi.mock("@/features/onboarding/despertar", () => ({ EtapaDespertar: etapaFalsa("Ciranda") }));
vi.mock("@/features/onboarding/voz", () => ({ EtapaVoz: etapaFalsa("Voz") }));
vi.mock("@/features/onboarding/conversa", () => ({ EtapaConversa: etapaFalsa("Conversa") }));
vi.mock("@/features/onboarding/preparando", () => ({ EtapaPreparando: etapaFalsa("Preparo") }));

const CONEXAO: GravadoOnboarding["conexao"] = { gateway: "evolution", nome: "+55 11 90000-0000" };
/** Só o WhatsApp gravado: a aba abre no Cérebro. */
const SO_CONEXAO: GravadoOnboarding = {
  conexao: CONEXAO,
  cerebro: null,
  voz: null,
  escuta: false,
  contexto: null,
};
/** O WhatsApp e a chave gravados: a aba abre no despertar (ou na Conversa, com o estado da aba). */
const COM_CEREBRO: GravadoOnboarding = {
  ...SO_CONEXAO,
  cerebro: { provedor: "openai", modelo: "gpt-teste", ultimos4: "abcd" },
};
const RESPOSTAS = {
  empresa_oferta: "Loja",
  cliente_ideal: "Famílias",
  preco: "R$ 3 mil",
  diferenciais: "3D",
  objecoes: "Prazo",
  quando_passar_humano: "Visita",
  tom_voz: "Direto",
  horario: "8h às 18h",
};
/** Tudo gravado, menos o concluído: a aba abre no Preparo. */
const COM_CONTEXTO: GravadoOnboarding = {
  ...COM_CEREBRO,
  contexto: { id: 3, respostas: RESPOSTAS },
};

const OPENROUTER: ModeloListado[] = [
  {
    id: "mistralai/mistral-x",
    nome: "Mistral: Mistral X",
    fabricante: "Mistral",
    recomendado: false,
  },
  {
    id: "google/gemini-3.8-flash",
    nome: "Google: Gemini 3.8 Flash",
    fabricante: "Google",
    recomendado: false,
  },
  {
    id: "anthropic/claude-haiku-5.5",
    nome: "Anthropic: Claude Haiku 5.5",
    fabricante: "Anthropic",
    recomendado: true,
  },
];
const listaPronta = () =>
  listarModelos.mockResolvedValue({ ok: true, modelos: OPENROUTER, origem: "provedor" });
/** A lista do OpenRouter ainda chegando (a pessoa saiu antes). */
const listaChegando = () => listarModelos.mockReturnValue(new Promise(() => {}));

/** A tela /onboarding aberta (ou recarregada) com a sessão de `dono`. */
const abrir = (dono: string, gravado: GravadoOnboarding) =>
  render(
    <Onboarding
      aoConcluir={vi.fn()}
      dados={criarDadosOnboardingMemoria({ gravado })}
      dono={dono}
    />,
  );
const titulo = (nome: string) => screen.findByRole("heading", { level: 1, name: nome });
const motor = (nome: string) => screen.getByRole("button", { name: new RegExp(`^${nome}`) });
/** A pessoa age na página (uma tecla). */
const agir = () => fireEvent.keyDown(document.body, { key: "Shift" });

/** Tudo o que o onboarding guarda no localStorage, em texto (qualquer formato de cópia). */
function noNavegador(): string {
  const valores: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const chave = window.localStorage.key(i)!;
    if (chave.startsWith("nina:onboarding:")) valores.push(window.localStorage.getItem(chave)!);
  }
  return valores.join("\n");
}
function limparNavegador() {
  const chaves: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) chaves.push(window.localStorage.key(i)!);
  for (const chave of chaves)
    if (chave.startsWith("nina:onboarding:")) window.localStorage.removeItem(chave);
}

type Aba = Record<string, string>;

/** O que a aba atual guarda na sessionStorage. */
function guardarAba(): Aba {
  const aba: Aba = {};
  for (let i = 0; i < window.sessionStorage.length; i++) {
    const chave = window.sessionStorage.key(i)!;
    aba[chave] = window.sessionStorage.getItem(chave)!;
  }
  return aba;
}

/** Passa para outra aba: a sessionStorage dela (vazia numa aba nova); o localStorage é o mesmo. */
function irParaAba(aba: Aba = {}) {
  window.sessionStorage.clear();
  for (const [chave, valor] of Object.entries(aba)) window.sessionStorage.setItem(chave, valor);
}

/** Os módulos de outra página: o que ela guarda em memória é dela. */
async function modulosDeOutraAba() {
  vi.resetModules();
  const estado = await import("@/features/onboarding/estado");
  const dono = await import("@/features/conta/dono");
  return { estado, dono };
}

/** Uma aba nova da conta `dono` abre o onboarding: o estado de onde ela começa. */
async function abaNovaDe(dono: string, gravado: GravadoOnboarding): Promise<EstadoOnboarding> {
  irParaAba();
  const tela = abrir(dono, gravado);
  await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument());
  const estado = lerEstadoOnboarding();
  tela.unmount();
  return estado;
}

/** A aba A da u1 escolhe o OpenRouter no Cérebro, com a lista ainda chegando. */
async function abaComOpenRouter() {
  listaChegando();
  assumirProgresso("u1");
  const tela = abrir("u1", SO_CONEXAO);
  await titulo("Escolha o cérebro da Ciranda");
  fireEvent.click(motor("OpenRouter"));
  await waitFor(() =>
    expect(lerEstadoOnboarding().cerebro).toMatchObject({ provedor: "openrouter", modelo: null }),
  );
  // a outra aba da u1 continuaria dali
  expect(noNavegador()).toContain("openrouter");
  tela.unmount();
  return guardarAba();
}

beforeEach(() => {
  window.sessionStorage.clear();
  limparEstadoOnboarding();
  limparNavegador();
  auth.signOut.mockReset();
  auth.getSession.mockReset();
  listarModelos.mockReset();
  banco.dados = null;
  // movimento reduzido: o Cérebro abre e troca de motor sem animação
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
});
afterEach(() => {
  window.sessionStorage.clear();
  limparNavegador();
});

describe("S2: a aba antiga recarregada depois de Sair e Entrar em outra aba", () => {
  it("não recria a cópia sozinha; quando a pessoa age, recria a da própria conta, e outra conta não a vê", async () => {
    const abaA = await abaComOpenRouter();

    // aba B: a u1 sai (o Sair apaga a cópia dela) e entra de novo
    irParaAba();
    const b = await modulosDeOutraAba();
    b.dono.assumirProgresso("u1");
    b.estado.limparEstadoOnboarding();
    b.dono.assumirProgresso("u1");
    expect(noNavegador()).not.toContain("openrouter");

    // aba A recarregada: a lista chega e o Cérebro escolhe o modelo recomendado sozinho
    listaPronta();
    irParaAba(abaA);
    const tela = abrir("u1", SO_CONEXAO);
    await waitFor(() =>
      expect(lerEstadoOnboarding().cerebro.modelo).toBe("anthropic/claude-haiku-5.5"),
    );
    // a aba segue do próprio estado, e a cópia não volta sem a pessoa agir
    expect(lerEstadoOnboarding().cerebro.provedor).toBe("openrouter");
    expect(noNavegador()).not.toContain("openrouter");

    // a pessoa escolhe outro modelo nesta aba: é o progresso dela, e a cópia da u1 volta
    fireEvent.click(screen.getByRole("radio", { name: /Gemini 3\.8 Flash/ }));
    expect(lerEstadoOnboarding().cerebro.modelo).toBe("google/gemini-3.8-flash");
    tela.unmount();
    expect(await abaNovaDe("u1", SO_CONEXAO)).toMatchObject({
      etapa: "cerebro",
      cerebro: { provedor: "openrouter", modelo: "google/gemini-3.8-flash" },
    });
    // outra conta nunca lê
    expect(JSON.stringify(await abaNovaDe("u2", SO_CONEXAO))).not.toContain("openrouter");
  });
});

describe("S3: a aba atrasada recarregada", () => {
  it("o Cérebro que escolhe o modelo sozinho não passa por cima da cópia mais nova", async () => {
    const abaA = await abaComOpenRouter();

    // aba C, mais nova: continua da cópia, volta e troca para a Anthropic
    irParaAba();
    let tela = abrir("u1", SO_CONEXAO);
    await waitFor(() => expect(lerEstadoOnboarding().cerebro.provedor).toBe("openrouter"));
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    fireEvent.click(await waitFor(() => motor("Anthropic")));
    await waitFor(() => expect(lerEstadoOnboarding().cerebro.provedor).toBe("anthropic"));
    tela.unmount();

    // aba A recarregada: a lista chega e o Cérebro escolhe um modelo do OpenRouter sozinho
    listaPronta();
    irParaAba(abaA);
    tela = abrir("u1", SO_CONEXAO);
    await waitFor(() =>
      expect(lerEstadoOnboarding().cerebro.modelo).toBe("anthropic/claude-haiku-5.5"),
    );
    expect(lerEstadoOnboarding().cerebro.provedor).toBe("openrouter");
    tela.unmount();

    // uma terceira aba continua da mais nova (a Anthropic da aba C)
    expect(await abaNovaDe("u1", SO_CONEXAO)).toMatchObject({
      etapa: "cerebro",
      cerebro: { provedor: "anthropic", modelo: null },
    });
  });
});

describe("S4: o concluir atrasado da conta anterior", () => {
  it("não apaga a cópia da conta atual nem impede as gravações dela", async () => {
    // aba A, da u1: está no Preparo (o Contexto já no banco)
    assumirProgresso("u1");
    const tela = abrir("u1", COM_CONTEXTO);
    await titulo("Preparo");
    const a = renderHook(() => useOnboarding());
    const abaA = guardarAba();

    // aba B: a u1 sai, a u2 entra, abre o onboarding e responde a 1ª pergunta
    irParaAba();
    const b = await modulosDeOutraAba();
    b.dono.assumirProgresso("u1");
    b.estado.limparEstadoOnboarding();
    b.dono.assumirProgresso("u2");
    const aberto = b.estado.abrirProgresso("u2");
    agir();
    b.estado.gravarEstadoOnboarding({
      ...aberto.estado,
      etapa: "conversa",
      conversa: { respostas: { empresa_oferta: "Loja da u2" }, confirmado: false },
    });
    const abaB = guardarAba();

    // aba A, atrasada: o preparo termina e conclui
    irParaAba(abaA);
    act(() => a.result.current.concluir());

    // aba B segue: a u2 responde mais uma
    irParaAba(abaB);
    agir();
    b.estado.gravarEstadoOnboarding({
      ...b.estado.lerEstadoOnboarding(),
      conversa: {
        respostas: { empresa_oferta: "Loja da u2", cliente_ideal: "Famílias" },
        confirmado: false,
      },
    });
    a.unmount();
    tela.unmount();

    // uma aba nova da u2 continua da B, com as duas respostas
    expect(await abaNovaDe("u2", COM_CEREBRO)).toMatchObject({
      etapa: "conversa",
      conversa: { respostas: { empresa_oferta: "Loja da u2", cliente_ideal: "Famílias" } },
    });
  });
});

describe("S5: a leitura da sessão falha ao abrir (modo banco)", () => {
  it.each([
    [
      "com erro",
      () =>
        auth.getSession.mockResolvedValue({ data: { session: null }, error: new Error("rede") }),
    ],
    ["com exceção", () => auth.getSession.mockRejectedValue(new TypeError("Failed to fetch"))],
  ])(
    "%s: nada sai; a aba segue do próprio estado, sem ler nem gravar a cópia",
    async (_nome, falhar) => {
      // a u1 no meio da conversa, nesta aba
      assumirProgresso("u1");
      let tela = abrir("u1", COM_CEREBRO);
      await titulo("Ciranda");
      const h = renderHook(() => useOnboarding());
      agir();
      act(() => h.result.current.irPara("conversa"));
      act(() => h.result.current.responder("empresa_oferta", "Loja de móveis"));
      h.unmount();
      tela.unmount();
      const aba = guardarAba();

      // a aba recarregada, no modo banco, com a leitura da sessão falhando
      falhar();
      banco.dados = criarDadosOnboardingMemoria({ gravado: COM_CEREBRO });
      irParaAba(aba);
      tela = render(<Onboarding aoConcluir={vi.fn()} />);
      expect(await titulo("Conversa")).toBeInTheDocument();
      expect(auth.getSession).toHaveBeenCalled();
      expect(lerEstadoOnboarding().conversa.respostas.empresa_oferta).toBe("Loja de móveis");
      expect(window.sessionStorage.getItem(CHAVE_DONO_ONBOARDING)).toBe("u1");

      // a pessoa age nesta aba: sem saber a conta, a cópia não muda
      const h2 = renderHook(() => useOnboarding());
      agir();
      act(() => h2.result.current.responder("cliente_ideal", "Famílias"));
      h2.unmount();
      tela.unmount();
      expect(noNavegador()).not.toContain("Famílias");

      // e a cópia da u1 continua: uma aba nova dela segue na Conversa
      expect(await abaNovaDe("u1", COM_CEREBRO)).toMatchObject({
        etapa: "conversa",
        conversa: { respostas: { empresa_oferta: "Loja de móveis" } },
      });
    },
  );
});

describe("uma cópia por conta", () => {
  it("o Sair apaga só a cópia da conta que sai", async () => {
    // a u1 responde numa aba
    assumirProgresso("u1");
    let tela = abrir("u1", COM_CEREBRO);
    await titulo("Ciranda");
    let h = renderHook(() => useOnboarding());
    agir();
    act(() => h.result.current.irPara("conversa"));
    act(() => h.result.current.responder("empresa_oferta", "Loja da u1"));
    h.unmount();
    tela.unmount();

    // a u2 responde em outra aba e clica em Sair
    irParaAba();
    assumirProgresso("u2");
    tela = abrir("u2", COM_CEREBRO);
    await titulo("Ciranda");
    h = renderHook(() => useOnboarding());
    agir();
    act(() => h.result.current.irPara("conversa"));
    act(() => h.result.current.responder("empresa_oferta", "Loja da u2"));
    act(() => h.result.current.recomecar());
    h.unmount();
    tela.unmount();
    expect(noNavegador()).not.toContain("Loja da u2");

    // a u1 continua de onde parou
    expect(await abaNovaDe("u1", COM_CEREBRO)).toMatchObject({
      etapa: "conversa",
      conversa: { respostas: { empresa_oferta: "Loja da u1" } },
    });
  });

  it("S6: o Sair na aba antiga da u1, com a sessão da u2 (a u2 entrou em outra aba), apaga a cópia da u2, a conta que sai, e não a da u1, dona da aba", async () => {
    // a u2 responde numa aba
    assumirProgresso("u2");
    let tela = abrir("u2", COM_CEREBRO);
    await titulo("Ciranda");
    let h = renderHook(() => useOnboarding());
    agir();
    act(() => h.result.current.irPara("conversa"));
    act(() => h.result.current.responder("empresa_oferta", "Loja da u2"));
    h.unmount();
    tela.unmount();

    // a u1 responde em outra aba (dona dela)
    irParaAba();
    assumirProgresso("u1");
    tela = abrir("u1", COM_CEREBRO);
    await titulo("Ciranda");
    h = renderHook(() => useOnboarding());
    agir();
    act(() => h.result.current.irPara("conversa"));
    act(() => h.result.current.responder("empresa_oferta", "Loja da u1"));
    h.unmount();
    tela.unmount();

    // nesta aba, ainda da u1, o Sair com a sessão da u2 (o /sem-acesso e a plataforma passam a conta da sessão)
    limparEstadoOnboarding("u2");
    expect(noNavegador()).not.toContain("Loja da u2");
    expect(await abaNovaDe("u1", COM_CEREBRO)).toMatchObject({
      etapa: "conversa",
      conversa: { respostas: { empresa_oferta: "Loja da u1" } },
    });
  });
});

describe("S1 (a 1ª revisão): outra conta entra em outra aba", () => {
  /** A conta `dono` entra na aba atual, abre o onboarding, vai à Conversa e responde a 1ª pergunta. */
  async function responderNaAba(dono: string, resposta: string) {
    assumirProgresso(dono);
    const tela = abrir(dono, COM_CEREBRO);
    await titulo("Ciranda");
    const hook = renderHook(() => useOnboarding());
    agir();
    act(() => hook.result.current.irPara("conversa"));
    act(() => hook.result.current.responder("empresa_oferta", resposta));
    tela.unmount();
    return hook;
  }

  it("a aba antiga, que segue digitando, não passa as respostas da u1 para a aba nova da u2", async () => {
    const { result } = await responderNaAba("u1", "Segredo da u1");
    const abaA = guardarAba();

    // aba B: Sair e a u2 entra
    irParaAba();
    const b = await modulosDeOutraAba();
    b.dono.assumirProgresso("u1");
    b.estado.limparEstadoOnboarding();
    b.dono.assumirProgresso("u2");

    // aba A, sem recarregar: a pessoa segue digitando
    irParaAba(abaA);
    agir();
    act(() => result.current.responder("cliente_ideal", "Outro segredo da u1"));

    // uma aba nova da u2 não recomeça das respostas da u1
    expect(JSON.stringify(await abaNovaDe("u2", COM_CEREBRO))).not.toMatch(/segredo/i);
  });

  it("a aba antiga recarregada com a sessão da outra conta recomeça do zero", async () => {
    await responderNaAba("u1", "Segredo da u1");
    const abaA = guardarAba();
    irParaAba();
    const b = await modulosDeOutraAba();
    b.dono.assumirProgresso("u2");

    // aba A recarregada: a sessão (do navegador) já é a da u2
    irParaAba(abaA);
    abrir("u2", COM_CEREBRO);
    expect(await titulo("Ciranda")).toBeInTheDocument();
    expect(JSON.stringify(lerEstadoOnboarding())).not.toMatch(/segredo/i);
    expect(window.sessionStorage.getItem(CHAVE_DONO_ONBOARDING)).toBe("u2");
  });

  it("a u2 que entra na aba antiga (Entrar) não herda o estado da u1", async () => {
    await responderNaAba("u1", "Segredo da u1");
    assumirProgresso("u2");
    expect(JSON.stringify(lerEstadoOnboarding())).not.toMatch(/segredo/i);
    expect(window.sessionStorage.getItem(CHAVE_DONO_ONBOARDING)).toBe("u2");
  });
});
