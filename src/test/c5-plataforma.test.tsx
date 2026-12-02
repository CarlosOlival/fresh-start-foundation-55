import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHAVE_SESSION_STORAGE,
  ESTADO_INICIAL,
  gravarEstadoOnboarding,
  limparEstadoOnboarding,
  type EstadoOnboarding,
} from "@/features/onboarding/estado";
import type { JSX } from "react";
import { chaveDaCopia } from "@/features/onboarding/copia";

import { CHAVE_QR_PENDENTE } from "@/features/onboarding/conexao/qr/qrPendente";
import { areaVisivelPara, areasDoPapel, type AreaId } from "@/features/plataforma/areas";
import { atalhosDoPapel } from "@/features/plataforma/atalhos";
import { ProvedorExemplo, criarEstadoInicial, estaAguardando, useExemplo } from "@/features/plataforma/exemplo";
// A casca sobre o exemplo em memória (a do banco, Layout/LayoutBanco, tem os testes em f2-casca).
import { AREAS, AreaVazia, LayoutExemplo as Layout } from "@/features/plataforma/Layout";
import { TelaConfiguracao } from "@/features/plataforma/configuracao";
import { ProvedorPapel, usePapel } from "@/features/plataforma/papel";
import { CHAVE_TOUR_VISTO, PARADAS, molduraDe, paradasDoTour, posGuia } from "@/features/plataforma/tour";

// Supabase simulado: o nome vem de getUser().user_metadata.nome; sair chama signOut; o Layout
// assina onAuthStateChange (o ouvinte fica em `sessaoMuda.ouvinte` para o teste disparar eventos).
type OuvinteSessao = (evento: string, sessao: { user: { id: string } } | null) => void;
const { getUser, signOut, onAuthStateChange, sessaoMuda } = vi.hoisted(() => {
  const sessaoMuda = { ouvinte: null as OuvinteSessao | null, desassinou: 0 };
  return {
    getUser: vi.fn(),
    signOut: vi.fn(),
    sessaoMuda,
    onAuthStateChange: vi.fn((fn: OuvinteSessao) => {
      sessaoMuda.ouvinte = fn;
      return { data: { subscription: { unsubscribe: () => (sessaoMuda.desassinou += 1) } } };
    }),
  };
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getUser, signOut, onAuthStateChange } } }));

// O símbolo em trânsito: por padrão, sem voo (página aberta direto). O teste da chegada liga.
const voo = vi.hoisted(() => ({
  ativo: false,
  pousar: vi.fn(),
  voar: vi.fn(() => Promise.resolve()),
  mudarEstado: vi.fn(),
  legenda: vi.fn(),
  soltar: vi.fn(),
}));
const medir = vi.hoisted(() => ({
  ponto: null as null | { x: number; y: number; tamanho: number },
  rolouAte: [] as unknown[],
}));
vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return {
    ...real,
    useVooNina: () => voo,
    medirNina: () => medir.ponto,
    rolarAteEMedir: (alvo: unknown) => {
      medir.rolouAte.push(alvo);
      return Promise.resolve(medir.ponto);
    },
    esperarElemento: (id: string) => Promise.resolve(document.getElementById(id)),
  };
});

function onboardingConcluido(extra: Partial<EstadoOnboarding> = {}) {
  gravarEstadoOnboarding({
    ...ESTADO_INICIAL,
    etapa: "preparando",
    concluidoEm: "2026-10-28T12:00:00.000Z",
    ...extra,
  });
}

function montar(url = "/app/chat", telas: Partial<Record<string, () => JSX.Element>> = {}) {
  const raiz = createRootRoute({ component: () => <Outlet /> });
  const app = createRoute({ getParentRoute: () => raiz, path: "/app", component: Layout });
  const areas = AREAS.map((area) =>
    createRoute({ getParentRoute: () => app, path: area.id, component: telas[area.id] ?? (() => <AreaVazia area={area.id} />) }),
  );
  const entrar = createRoute({ getParentRoute: () => raiz, path: "/entrar", component: () => <h1>Entrar</h1> });
  const router = createRouter({
    routeTree: raiz.addChildren([app.addChildren(areas), entrar]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

// Sem o "Ver como" no topo (decisão de 30/10), o teste troca o papel de dentro da área: a tela que
// fica no <Outlet> do Layout está dentro do ProvedorPapel dele, como a tela do papel virá da conta.
function TrocaPapel({ area }: { area: AreaId }) {
  const { setPapel } = usePapel();
  return (
    <>
      <AreaVazia area={area} />
      <button type="button" onClick={() => setPapel("atendente")}>
        virar atendente
      </button>
      <button type="button" onClick={() => setPapel("admin")}>
        virar admin
      </button>
    </>
  );
}
const COM_PAPEL: Partial<Record<string, () => JSX.Element>> = Object.fromEntries(
  AREAS.map((a) => [a.id, () => <TrocaPapel area={a.id} />]),
);

// Passa o tempo em passos curtos: cada passo é um act() próprio, então o React pinta entre um
// temporizador e outro (como no navegador) e o foco programático acha o elemento novo.
async function passar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(20, ms - feito)));
  }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  limparEstadoOnboarding();
  window.sessionStorage.clear();
  getUser.mockReset().mockResolvedValue({ data: { user: { user_metadata: { nome: "Davi Souza" } } }, error: null });
  signOut.mockReset().mockResolvedValue({ error: null });
  onAuthStateChange.mockClear();
  sessaoMuda.ouvinte = null;
  sessaoMuda.desassinou = 0;
  voo.ativo = false;
  medir.ponto = null;
  medir.rolouAte = [];
  for (const f of [voo.pousar, voo.voar, voo.soltar]) f.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  window.sessionStorage.clear();
});

describe("casca da plataforma: topo e menu", () => {
  it("mostra o nome da conta e a empresa da 1ª resposta, e o menu das 8 áreas nos 2 grupos do F", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido({
      conversa: {
        respostas: { empresa_oferta: "Casa Verde Solar. Energia solar para casas e pequenos comércios" },
        confirmado: true,
      },
    });
    montar("/app/kanban");

    expect(await screen.findByRole("heading", { level: 1, name: "Kanban" })).toBeInTheDocument();
    expect(await screen.findAllByText("Davi Souza")).not.toHaveLength(0);
    expect(screen.getAllByText("DS").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Casa Verde Solar").length).toBeGreaterThan(0);

    const menu = screen.getByRole("navigation", { name: "Áreas da plataforma" });
    const atendimento = within(menu).getByRole("list", { name: "Atendimento" });
    const suaNina = within(menu).getByRole("list", { name: "Sua Ciranda" });
    expect(within(atendimento).getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Chat",
      "Ligações",
      "Contatos",
      "Kanban",
      "Dashboard",
      "Equipe",
    ]);
    expect(within(suaNina).getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Contexto",
      "Configuração",
    ]);
    // a barra de etapas do onboarding não aparece aqui
    expect(screen.queryByRole("navigation", { name: /Etapas/ })).not.toBeInTheDocument();
  });

  it("sem resposta de empresa nem nome na conta, não inventa: mostra 'Você' e nenhuma empresa", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    getUser.mockResolvedValue({ data: { user: { user_metadata: {} } }, error: null });
    onboardingConcluido();
    montar();
    expect(await screen.findByRole("heading", { level: 1, name: "Chat" })).toBeInTheDocument();
    expect((await screen.findAllByText("Você")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Sua empresa")).not.toBeInTheDocument();
  });

  it("enquanto a conta carrega, o topo não afirma 'Você' nem 'VC'", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    let responder: (v: unknown) => void = () => {};
    getUser.mockReset().mockReturnValue(new Promise((r) => (responder = r)));
    onboardingConcluido();
    montar();
    await screen.findByRole("heading", { level: 1, name: "Chat" });
    expect(screen.queryByText("Você")).not.toBeInTheDocument();
    expect(screen.queryByText("VC")).not.toBeInTheDocument();
    await act(async () => responder({ data: { user: { user_metadata: { nome: "Davi Souza" } } }, error: null }));
    expect(screen.getAllByText("Davi Souza").length).toBeGreaterThan(0);
    expect(screen.getAllByText("DS").length).toBeGreaterThan(0);
  });

  it("Sair chama o signOut, apaga o onboarding e o marcador do tour desta aba e volta para /entrar", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido({ conexao: { modo: "naooficial", gateway: "zapi", rotulo: "Instância 3C2A" } });
    const router = montar();
    await screen.findByRole("heading", { level: 1, name: "Chat" });
    expect(window.sessionStorage.getItem(CHAVE_SESSION_STORAGE)).not.toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Sair" })[0]!);
    await passar(50);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe("/entrar");
    // a próxima conta que entrar nesta aba não herda o onboarding nem o tour da anterior
    expect(window.sessionStorage.getItem(CHAVE_SESSION_STORAGE)).toBeNull();
    expect(window.sessionStorage.getItem(CHAVE_TOUR_VISTO)).toBeNull();
    expect(sessaoMuda.desassinou).toBeGreaterThan(0);
  });

  it("Sair também apaga o QR da Evolution pendente do onboarding, que fica no navegador e não na aba (spec-qr-whatsapp, seção 9); a troca de conta notada de outra aba não apaga", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "conta-a", user_metadata: { nome: "Davi Souza" } } }, error: null });
    // a troca de conta notada de outra aba: o pendente pode ser da conta que entrou lá
    window.localStorage.setItem(CHAVE_QR_PENDENTE, JSON.stringify({ dono: "eu-2", tentativa: "t2" }));
    onboardingConcluido({ conexao: { modo: "naooficial", gateway: "zapi", rotulo: "Instância 3C2A" } });
    let router = montar();
    expect((await screen.findAllByText("Davi Souza")).length).toBeGreaterThan(0);
    await act(async () => sessaoMuda.ouvinte!("SIGNED_IN", { user: { id: "conta-b" } }));
    await passar(50);
    expect(router.state.location.pathname).toBe("/entrar");
    expect(window.localStorage.getItem(CHAVE_QR_PENDENTE)).not.toBeNull();
    cleanup();
    // o Sair clicado nesta aba
    window.localStorage.setItem(CHAVE_QR_PENDENTE, JSON.stringify({ dono: "eu-1", tentativa: "t1" }));
    onboardingConcluido({ conexao: { modo: "naooficial", gateway: "zapi", rotulo: "Instância 3C2A" } });
    router = montar();
    expect((await screen.findAllByText("Davi Souza")).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Sair" })[0]!);
    await passar(50);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe("/entrar");
    expect(window.localStorage.getItem(CHAVE_QR_PENDENTE)).toBeNull();
  });

  it("enquanto o signOut não volta, a tela não esvazia e o Sair fica desligado", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido({
      conexao: { modo: "naooficial", gateway: "zapi", rotulo: "Instância 3C2A" },
      conversa: { respostas: { empresa_oferta: "Casa Verde Solar. Energia solar" }, confirmado: true },
    });
    let terminar: (v: unknown) => void = () => {};
    signOut.mockReset().mockReturnValue(new Promise((r) => (terminar = r)));
    const router = montar();
    await screen.findByRole("heading", { level: 1, name: "Chat" });
    fireEvent.click(screen.getAllByRole("button", { name: "Sair" })[0]!);
    await passar(50);
    // ainda na plataforma, com o que a sessão tem
    expect(router.state.location.pathname).toBe("/app/chat");
    expect(screen.getAllByText("Casa Verde Solar").length).toBeGreaterThan(0);
    expect(window.sessionStorage.getItem(CHAVE_SESSION_STORAGE)).not.toBeNull();
    for (const botao of screen.getAllByRole("button", { name: "Sair" })) {
      expect(botao).toBeDisabled();
      expect(botao).toHaveAttribute("aria-busy", "true");
    }
    fireEvent.click(screen.getAllByRole("button", { name: "Sair" })[1]!);
    await act(async () => terminar({ error: null }));
    await passar(50);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe("/entrar");
    expect(window.sessionStorage.getItem(CHAVE_SESSION_STORAGE)).toBeNull();
    expect(window.sessionStorage.getItem(CHAVE_TOUR_VISTO)).toBeNull();
  });

  it("a cópia do onboarding no navegador: a troca de conta notada de outra aba não apaga a cópia de ninguém; o Sair apaga só a da conta que clicou (S8)", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "conta-a", user_metadata: { nome: "Davi Souza" } } }, error: null });
    const copiaA = chaveDaCopia("conta-a");
    const copiaB = chaveDaCopia("conta-b");
    // a troca de conta notada de outra aba
    window.localStorage.setItem(copiaA, "{}");
    window.localStorage.setItem(copiaB, "{}");
    onboardingConcluido();
    let router = montar();
    expect((await screen.findAllByText("Davi Souza")).length).toBeGreaterThan(0);
    await act(async () => sessaoMuda.ouvinte!("SIGNED_IN", { user: { id: "conta-b" } }));
    await passar(50);
    expect(router.state.location.pathname).toBe("/entrar");
    expect(window.localStorage.getItem(copiaA)).not.toBeNull();
    expect(window.localStorage.getItem(copiaB)).not.toBeNull();
    cleanup();
    // o Sair clicado nesta aba
    onboardingConcluido();
    router = montar();
    expect((await screen.findAllByText("Davi Souza")).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Sair" })[0]!);
    await passar(50);
    expect(router.state.location.pathname).toBe("/entrar");
    expect(window.localStorage.getItem(copiaA)).toBeNull();
    expect(window.localStorage.getItem(copiaB)).not.toBeNull();
    window.localStorage.removeItem(copiaB);
  });

  it("saída ou troca de conta em outra aba: volta para /entrar e apaga o onboarding e o tour desta aba", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "conta-a", user_metadata: { nome: "Davi Souza" } } }, error: null });
    for (const [evento, sessao] of [
      ["SIGNED_IN", { user: { id: "conta-b" } }],
      ["SIGNED_OUT", null],
    ] as const) {
      window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
      onboardingConcluido();
      const router = montar();
      expect((await screen.findAllByText("Davi Souza")).length).toBeGreaterThan(0);
      // a mesma conta renovando o token não é troca
      await act(async () => sessaoMuda.ouvinte!("TOKEN_REFRESHED", { user: { id: "conta-a" } }));
      await passar(50);
      expect(router.state.location.pathname).toBe("/app/chat");
      expect(window.sessionStorage.getItem(CHAVE_SESSION_STORAGE)).not.toBeNull();

      await act(async () => sessaoMuda.ouvinte!(evento, sessao));
      await passar(50);
      expect(router.state.location.pathname).toBe("/entrar");
      expect(window.sessionStorage.getItem(CHAVE_SESSION_STORAGE)).toBeNull();
      expect(window.sessionStorage.getItem(CHAVE_TOUR_VISTO)).toBeNull();
      expect(signOut).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("o conteúdo da área fica no landmark main", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    montar("/app/kanban");
    const titulo = await screen.findByRole("heading", { level: 1, name: "Kanban" });
    expect(screen.getByRole("main")).toContainElement(titulo);
  });

  it("com o fluxo da Configuração em tela cheia aberto (portal no body), o menu e a área ficam inert e aria-hidden", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    montar("/app/kanban");
    await screen.findByRole("heading", { level: 1, name: "Kanban" });
    const main = screen.getByRole("main");
    const menu = screen.getByRole("complementary", { name: "Menu" });
    expect(main).not.toHaveAttribute("inert");
    expect(menu).not.toHaveAttribute("inert");

    // o que o Fluxo faz no celular: um portal no <body> com o diálogo modal
    const portal = document.createElement("div");
    portal.innerHTML = '<section id="cfg-fluxo" role="dialog" aria-modal="true"></section>';
    document.body.appendChild(portal);
    try {
      await vi.waitFor(() => {
        expect(main).toHaveAttribute("inert");
        expect(main).toHaveAttribute("aria-hidden", "true");
        expect(menu).toHaveAttribute("inert");
        expect(menu).toHaveAttribute("aria-hidden", "true");
      });

      // o mesmo fluxo no computador (região, sem aria-modal) não esconde nada
      portal.querySelector("section")!.removeAttribute("aria-modal");
      await vi.waitFor(() => expect(main).not.toHaveAttribute("inert"));

      portal.querySelector("section")!.setAttribute("aria-modal", "true");
      await vi.waitFor(() => expect(main).toHaveAttribute("inert"));
    } finally {
      portal.remove();
    }
    await vi.waitFor(() => {
      expect(main).not.toHaveAttribute("inert");
      expect(main).not.toHaveAttribute("aria-hidden");
      expect(menu).not.toHaveAttribute("inert");
    });
  });

  // Decisão de 30/10: no modo exemplo, o selo "Exemplo", o "Ver como" e o "Pausar a simulação" saem
  // do topo de todas as telas, no computador e no celular (a faixa do celular sumiu junto).
  for (const [largura, celular] of [
    ["no computador", false],
    ["no celular", true],
  ] as const) {
    it(`${largura}, o topo não tem o selo Exemplo, o 'Ver como' nem o 'Pausar a simulação' em nenhuma área`, async () => {
      window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
      onboardingConcluido();
      const original = window.matchMedia;
      window.matchMedia = ((q: string) => ({
        matches: celular && q === "(max-width: 899px)",
        media: q,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as typeof window.matchMedia;
      try {
        const router = montar("/app/chat");
        await screen.findByRole("heading", { level: 1, name: "Chat" });
        for (const area of AREAS) {
          await act(() => router.navigate({ to: area.rota }));
          const titulo = await screen.findByRole("heading", { level: 1, name: area.nome });
          const main = screen.getByRole("main");
          // o <main> tem só o topo do computador, o do celular e o conteúdo: nenhuma faixa a mais
          const foraDaArea = Array.from(main.children).filter((el) => !el.contains(titulo));
          expect(foraDaArea).toHaveLength(2);
          for (const topo of foraDaArea) {
            expect(within(topo as HTMLElement).queryByText(/Exemplo/)).toBeNull();
            expect(within(topo as HTMLElement).queryByText("Ver como")).toBeNull();
          }
          // em lugar nenhum da casca: nem o grupo, nem os botões de papel, nem a pausa, nem o aviso
          expect(screen.queryByRole("group", { name: "Ver a tela como" })).toBeNull();
          expect(screen.queryByRole("button", { name: "Admin" })).toBeNull();
          expect(screen.queryByRole("button", { name: "Atendente" })).toBeNull();
          expect(screen.queryByRole("button", { name: /a simulação$/ })).toBeNull();
          expect(screen.queryByTestId("aviso-papel")).toBeNull();
        }
      } finally {
        window.matchMedia = original;
      }
    });
  }

  it("o <main> diz qual área está aberta (data-area-aberta), e só o Kanban, o Chat e os Contatos tiram o limite de largura no CSS", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    const router = montar("/app/chat");
    await screen.findByRole("heading", { level: 1, name: "Chat" });
    for (const area of AREAS) {
      await act(() => router.navigate({ to: area.rota }));
      await screen.findByRole("heading", { level: 1, name: area.nome });
      expect(screen.getByRole("main")).toHaveAttribute("data-area-aberta", area.id);
    }
    // O jsdom não aplica o CSS: o teste lê o Plataforma.module.css e confere as regras que dão
    // largura ao .platConteudo. Só quatro: o limite de 1.344 px de todas, e a do Kanban, a do Chat e a dos
    // Contatos, sem limite.
    const css = readFileSync(path.resolve(__dirname, "../features/plataforma/Plataforma.module.css"), "utf-8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    const comLargura = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => /\.platConteudo(?![\w-])/.test(m[1]!) && /(^|[;\s])width\s*:/.test(m[2]!))
      .map((m) => [m[1]!.trim(), m[2]!.match(/(?:^|[;\s])width\s*:\s*([^;]+);/)![1]!.trim()]);
    expect(comLargura).toEqual([
      [".platConteudo", "min(100%, 1344px)"],
      [".platMain[data-area-aberta='kanban'] > .platConteudo", "100%"],
      [".platMain[data-area-aberta='chat'] > .platConteudo", "100%"],
      [".platMain[data-area-aberta='contatos'] > .platConteudo", "100%"],
    ]);
  });

  it("a casca lê o exemplo: o WhatsApp do rodapé acompanha a conexão e o Chat mostra quantas precisam de alguém", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    function Desconectar() {
      const { acoes } = useExemplo();
      return (
        <section data-area="configuracao">
          <h1>Configuração</h1>
          <button type="button" onClick={() => acoes.trocarConexao(null)}>
            Desconectar
          </button>
        </section>
      );
    }
    montar("/app/configuracao", { configuracao: Desconectar });
    await screen.findByRole("heading", { level: 1, name: "Configuração" });
    const menu = screen.getByRole("complementary", { name: "Menu" });
    expect(within(menu).getByText("WhatsApp conectado")).toBeInTheDocument();
    // o contador do Chat fica fora do texto do link (o nome continua só "Chat")
    const esperando = criarEstadoInicial(new Date()).conversas.filter(estaAguardando).length;
    expect(esperando).toBeGreaterThan(0);
    const chat = within(menu).getByRole("link", { name: "Chat" });
    expect(chat).toHaveAttribute("data-conta", String(esperando));
    expect(chat.textContent).toBe("Chat");
    expect(within(menu).getByRole("link", { name: "Kanban" })).not.toHaveAttribute("data-conta");

    fireEvent.click(screen.getByRole("button", { name: "Desconectar" }));
    expect(within(menu).getByText("WhatsApp desconectado")).toBeInTheDocument();
    expect(within(menu).queryByText("WhatsApp conectado")).toBeNull();
  });

  it("sem o 'Ver como', o exemplo fica sempre como admin: a conta real no topo, com 'Admin'", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido({
      conversa: { respostas: { empresa_oferta: "Casa Verde Solar. Energia solar" }, confirmado: true },
    });
    montar("/app/contatos");
    await screen.findByRole("heading", { level: 1, name: "Contatos" });
    expect(await screen.findByText("Admin · Casa Verde Solar")).toBeInTheDocument();
    expect(screen.getAllByText("Davi Souza").length).toBeGreaterThan(0);
    expect(screen.queryByText("Marina")).toBeNull();
    // e o admin vê as 8 áreas no menu (o mesmo <nav> é o dock do celular, com o data-dock)
    const menu = screen.getByRole("navigation", { name: "Áreas da plataforma" });
    expect(menu).toHaveAttribute("data-dock");
    expect(within(menu).getAllByRole("link")).toHaveLength(8);
    expect(within(menu).getByRole("link", { name: "Configuração" })).toBeInTheDocument();
  });

  it("como atendente, a conta do topo vira a da Marina (MA); de volta a admin, a conta real com 'Admin'", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido({
      conversa: { respostas: { empresa_oferta: "Casa Verde Solar. Energia solar" }, confirmado: true },
    });
    montar("/app/contatos", COM_PAPEL);
    await screen.findByRole("heading", { level: 1, name: "Contatos" });
    expect(await screen.findByText("Admin · Casa Verde Solar")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "virar atendente" }));
    expect(screen.getByText("Atendente · Casa Verde Solar")).toBeInTheDocument();
    expect(screen.getByText("Marina")).toBeInTheDocument();
    expect(screen.getByText("MA")).toBeInTheDocument();
    expect(screen.queryByText("Davi Souza")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "virar admin" }));
    expect(screen.getByText("Admin · Casa Verde Solar")).toBeInTheDocument();
    expect(screen.getAllByText("Davi Souza").length).toBeGreaterThan(0);
    expect(screen.queryByText("Marina")).toBeNull();
  });

  // Todas as áreas já são telas (a Equipe e o Contexto viraram em 01/11). A AreaVazia continua para quando
  // não houver dado; esta árvore a monta em toda área. O `vazio` de Contatos segue em areas.ts: a tabela
  // usa o texto quando não há contato nenhum (contatos/Tabela.tsx).
  it("a área vazia de cada tela diz o que vai aparecer, sem dado de exemplo nem 'Em breve'", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido();
    const router = montar("/app/chat");
    for (const area of AREAS) {
      await act(() => router.navigate({ to: `/app/${area.id}` }));
      const titulo = await screen.findByRole("heading", { level: 1, name: area.nome });
      const secao = titulo.closest("section")!;
      expect(within(secao).getByRole("heading", { level: 2, name: area.vazio.titulo })).toBeInTheDocument();
      expect(within(secao).getByText(area.vazio.texto)).toBeInTheDocument();
      expect(secao.textContent).not.toMatch(/Em breve|exemplo|Marina/i);
      // o `.vazio-plat` do F: esboço de 3 barras, sem ícone
      expect(secao.querySelector("svg")).toBeNull();
      expect(secao.querySelectorAll('[aria-hidden="true"] > span')).toHaveLength(3);
    }
  });
});

describe("tour", () => {
  it("aparece sozinho na 1ª visita depois do onboarding, passa pelas 10 paradas e termina no botão da Ciranda", async () => {
    onboardingConcluido();
    const router = montar("/app/chat");

    const regiao = await screen.findByRole("region", { name: "Tour da Ciranda" });
    expect(window.sessionStorage.getItem(CHAVE_TOUR_VISTO)).toBe("1");
    await passar(1300);
    expect(within(regiao).getByText("1 de 10")).toBeInTheDocument();
    expect(within(regiao).getByText(/nestas oito áreas/)).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Próximo" }));

    const rotulos = ["Chat", "Ligações", "Contatos", "Kanban", "Dashboard", "Equipe", "Contexto", "Configuração"];
    for (const [i, rotulo] of rotulos.entries()) {
      fireEvent.click(screen.getByRole("button", { name: "Próximo" }));
      await passar(900);
      expect(within(regiao).getByText(`${i + 2} de 10`)).toBeInTheDocument();
      expect(within(regiao).getByText(rotulo, { selector: "p" })).toBeInTheDocument();
      expect(router.state.location.pathname).toBe(AREAS[i]!.rota);
    }

    fireEvent.click(screen.getByRole("button", { name: "Próximo" }));
    await passar(900);
    expect(within(regiao).getByText("10 de 10")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/chat");

    fireEvent.click(screen.getByRole("button", { name: "Começar a usar" }));
    await passar(1000);
    expect(screen.queryByRole("region", { name: "Tour da Ciranda" })).not.toBeInTheDocument();
    const gatilho = screen.getByRole("button", { name: "Fale com a Ciranda (ela tem novidade)" });
    expect(gatilho).toHaveAttribute("data-nina-gatilho");
    expect(document.activeElement).toBe(gatilho);
    expect(screen.getAllByRole("button", { name: "Ver o tour de novo" }).length).toBeGreaterThan(0);
  });

  it("clicar num item do menu durante o tour vai para a parada daquela área", async () => {
    onboardingConcluido();
    const router = montar("/app/chat");
    const regiao = await screen.findByRole("region", { name: "Tour da Ciranda" });
    await passar(1300);
    fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
    await passar(900);
    expect(within(regiao).getByText("6 de 10")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/dashboard");
  });

  it("não aparece sozinho de novo quando o marcador já existe, mas dá para ver de novo", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido();
    montar();
    await screen.findByRole("heading", { level: 1, name: "Chat" });
    await passar(1300);
    expect(screen.queryByRole("region", { name: "Tour da Ciranda" })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Ver o tour de novo" })[0]!);
    await passar(1300);
    expect(screen.getByRole("region", { name: "Tour da Ciranda" })).toBeInTheDocument();
  });

  it("Pular tour leva a Ciranda para o canto", async () => {
    onboardingConcluido();
    montar();
    await screen.findByRole("region", { name: "Tour da Ciranda" });
    await passar(1300);
    fireEvent.click(screen.getByRole("button", { name: "Pular tour" }));
    await passar(1000);
    expect(screen.queryByRole("region", { name: "Tour da Ciranda" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Fale com a Ciranda/ })).toHaveFocus();
  });
});

describe("tour: o Voltar", () => {
  async function abrirTour() {
    onboardingConcluido();
    const router = montar("/app/chat");
    const regiao = await screen.findByRole("region", { name: "Tour da Ciranda" });
    await passar(1300);
    return { router, regiao };
  }
  const botoes = (regiao: HTMLElement) =>
    within(regiao)
      .getAllByRole("button")
      .map((b) => b.textContent);
  const voltar = () => screen.getByRole("button", { name: "Voltar" });
  const proximo = () => screen.getByRole("button", { name: "Próximo" });
  async function avancar(vezes: number, ms = 900) {
    for (let i = 0; i < vezes; i++) {
      fireEvent.click(proximo());
      await passar(ms);
    }
  }

  it("sem Voltar no '1 de 10'; o Pular tour fica no alto, e embaixo o Voltar vem antes do Próximo", async () => {
    const { regiao } = await abrirTour();
    expect(within(regiao).getByText("1 de 10")).toBeInTheDocument();
    expect(within(regiao).queryByRole("button", { name: "Voltar" })).not.toBeInTheDocument();
    expect(botoes(regiao)).toEqual(["Pular tour", "Próximo"]);
    // o Pular tour divide a linha com o rótulo da parada, acima do texto
    expect(screen.getByRole("button", { name: "Pular tour" }).parentElement).toHaveTextContent(
      "O menu",
    );

    await avancar(1);
    expect(botoes(regiao)).toEqual(["Pular tour", "Voltar", "Próximo"]);
  });

  it("de '4 de 10' volta para '3 de 10': a rota volta para as Ligações e o foco fica no Voltar", async () => {
    const { router, regiao } = await abrirTour();
    await avancar(3);
    expect(within(regiao).getByText("4 de 10")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/contatos");

    fireEvent.click(voltar());
    await passar(900);
    expect(within(regiao).getByText("3 de 10")).toBeInTheDocument();
    expect(within(regiao).getByText("Ligações", { selector: "p" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/ligacoes");
    expect(document.activeElement).toBe(voltar());
  });

  it("de '2 de 10' volta para '1 de 10': o Voltar some, a rota fica no Chat e o foco vai para o Próximo", async () => {
    const { router, regiao } = await abrirTour();
    await avancar(1);
    expect(within(regiao).getByText("2 de 10")).toBeInTheDocument();

    fireEvent.click(voltar());
    await passar(900);
    expect(within(regiao).getByText("1 de 10")).toBeInTheDocument();
    expect(within(regiao).getByText(/nestas oito áreas/)).toBeInTheDocument();
    expect(within(regiao).queryByRole("button", { name: "Voltar" })).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/chat");
    expect(document.activeElement).toBe(proximo());
  });

  it("na última parada o Voltar fica (sem o Pular tour) e leva de volta à Configuração", async () => {
    const { router, regiao } = await abrirTour();
    await avancar(9);
    expect(within(regiao).getByText("10 de 10")).toBeInTheDocument();
    expect(botoes(regiao)).toEqual(["Voltar", "Começar a usar"]);

    fireEvent.click(voltar());
    // no voo, o balão que sai ainda mostra o "Começar a usar": acionar não encerra o tour
    fireEvent.click(screen.getByRole("button", { name: "Começar a usar" }));
    await passar(900);
    expect(screen.getByRole("region", { name: "Tour da Ciranda" })).toBe(regiao);
    expect(within(regiao).getByText("9 de 10")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/configuracao");
    expect(document.activeElement).toBe(voltar());
  });

  it("com o guia voando, o 2º Voltar, o Próximo e o clique no menu não fazem nada (o duplo clique não pula duas)", async () => {
    const { router, regiao } = await abrirTour();
    await avancar(3);

    fireEvent.click(voltar());
    // ainda no voo: o balão escondido continua com os botões da parada anterior
    fireEvent.click(voltar());
    fireEvent.click(proximo());
    fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
    await passar(900);
    expect(within(regiao).getByText("3 de 10")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/ligacoes");

    // o duplo clique no Próximo também anda uma parada só
    fireEvent.click(proximo());
    fireEvent.click(proximo());
    await passar(900);
    expect(within(regiao).getByText("4 de 10")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/contatos");

    // parado, o menu volta a levar à parada da área
    fireEvent.click(screen.getByRole("link", { name: "Dashboard" }));
    await passar(900);
    expect(within(regiao).getByText("6 de 10")).toBeInTheDocument();
  });

  it("com movimento reduzido, o Voltar anda na hora, com o mesmo foco; no voo o 2º clique não conta, depois do pouso conta", async () => {
    const original = window.matchMedia;
    window.matchMedia = ((consulta: string) => ({
      ...original(consulta),
      matches: consulta.includes("prefers-reduced-motion"),
    })) as typeof window.matchMedia;
    try {
      onboardingConcluido();
      const router = montar("/app/chat");
      const regiao = await screen.findByRole("region", { name: "Tour da Ciranda" });
      await passar(200);
      expect(within(regiao).getByText("1 de 10")).toBeInTheDocument();
      await avancar(3, 200);
      expect(within(regiao).getByText("4 de 10")).toBeInTheDocument();

      // dois cliques de teclado no mesmo instante (detail 0): o voo de 60 ms segura o 2º
      fireEvent.click(voltar());
      fireEvent.click(voltar());
      await passar(200);
      expect(within(regiao).getByText("3 de 10")).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/app/ligacoes");
      expect(document.activeElement).toBe(voltar());

      // depois do pouso, todo clique conta, mesmo o 2º de um duplo clique (detail 2)
      fireEvent.click(voltar(), { detail: 1 });
      await passar(200);
      expect(within(regiao).getByText("2 de 10")).toBeInTheDocument();
      fireEvent.click(voltar(), { detail: 2 });
      await passar(200);
      expect(within(regiao).getByText("1 de 10")).toBeInTheDocument();
      expect(document.activeElement).toBe(proximo());
      fireEvent.click(proximo(), { detail: 2 });
      await passar(200);
      expect(within(regiao).getByText("2 de 10")).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/app/chat");
    } finally {
      window.matchMedia = original;
    }
  });
});

describe("Fale com a Ciranda", () => {
  async function abrirPainel() {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido({
      conversa: { respostas: { tom_voz: "Próximo e direto, sem formalidade." }, confirmado: true },
    });
    const router = montar("/app/chat");
    await screen.findByRole("heading", { level: 1, name: "Chat" });
    fireEvent.click(screen.getByRole("button", { name: "Fale com a Ciranda" }));
    await passar(700);
    const painel = screen.getByRole("dialog", { name: "Fale com a Ciranda" });
    return { router, painel };
  }

  it("sem a consultora: as sugestões por regra e os atalhos, sem campo de texto livre, e o foco na 1ª", async () => {
    const { painel } = await abrirPainel();
    expect(within(painel).getByText("Oi, Davi. Em que posso te ajudar?")).toBeInTheDocument();
    expect(within(painel).getByText("Online · atalhos para as áreas")).toBeInTheDocument();
    expect(within(painel).queryByRole("textbox")).not.toBeInTheDocument();
    const chips = within(within(painel).getByRole("group", { name: "Sugestões" })).getAllByRole("button");
    expect(chips.length).toBeLessThanOrEqual(4);
    // os atalhos de hoje completam as vagas, sem o "Pause o atendimento" (spec-consultora, seção 5)
    const atalhos = chips.map((b) => b.textContent).filter((t) => /\?|empresa|falando|amanhã/.test(t ?? ""));
    expect(atalhos).toEqual(
      ["Como estão meus leads hoje?", "Quero te ensinar algo novo sobre a empresa", "Revise como você está falando"].slice(0, atalhos.length),
    );
    expect(within(painel).queryByRole("button", { name: "Pause o atendimento até amanhã" })).toBeNull();
    expect(document.activeElement).toBe(chips[0]);
    expect(screen.queryByRole("button", { name: /^Fale com a Ciranda/ })).not.toBeInTheDocument();
  });

  it("um atalho faz a Ciranda responder com frase fixa e um botão que abre a área certa", async () => {
    const { router, painel } = await abrirPainel();
    fireEvent.click(within(painel).getByRole("button", { name: "Como estão meus leads hoje?" }));
    await passar(3000);
    const log = within(painel).getByRole("log");
    expect(within(log).getByText("Como estão meus leads hoje?")).toBeInTheDocument();
    // com os leads de exemplo nas telas, a Ciranda não diz mais que "nenhum lead chegou": manda para o Kanban
    expect(within(log).getByText(/Os seus leads estão no Kanban/)).toBeInTheDocument();
    expect(within(log).getByText(/Os números do atendimento estão no Dashboard\./)).toBeInTheDocument();
    expect(within(log).queryByText(/ainda está vazio/)).toBeNull();
    const abrir = within(log).getByRole("button", { name: "Abrir o Kanban" });
    expect(document.activeElement).toBe(abrir);

    fireEvent.click(abrir);
    await passar(500);
    expect(router.state.location.pathname).toBe("/app/kanban");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Kanban" }));
  });

  it("'Revise como você está falando' usa o tom de voz real do onboarding", async () => {
    const { painel } = await abrirPainel();
    fireEvent.click(within(painel).getByRole("button", { name: "Revise como você está falando" }));
    await passar(3000);
    expect(within(painel).getByText(/Hoje eu falo assim: próximo e direto, sem formalidade\./)).toBeInTheDocument();
    expect(within(painel).getByRole("button", { name: "Abrir o Contexto" })).toBeInTheDocument();
  });

  it("enquanto a Ciranda responde, o foco fica no painel (os atalhos saem da tela)", async () => {
    const { painel } = await abrirPainel();
    fireEvent.click(within(painel).getByRole("button", { name: "Como estão meus leads hoje?" }));
    await passar(100);
    expect(within(painel).queryByRole("button", { name: "Revise como você está falando" })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(painel);
    // o Esc continua fechando o painel nesse intervalo
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await passar(500);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reabrir o painel enquanto a Ciranda ainda responde põe o foco no painel", async () => {
    const { painel } = await abrirPainel();
    fireEvent.click(within(painel).getByRole("button", { name: "Como estão meus leads hoje?" }));
    await passar(100);
    fireEvent.keyDown(painel, { key: "Escape" });
    await passar(450);
    fireEvent.click(screen.getByRole("button", { name: /^Fale com a Ciranda/ }));
    await passar(200);
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Fale com a Ciranda" }));
  });

  it("Fechar o chat fecha como o minimizar e guarda as mensagens ao reabrir", async () => {
    const { painel } = await abrirPainel();
    fireEvent.click(within(painel).getByRole("button", { name: "Como estão meus leads hoje?" }));
    await passar(3000);
    fireEvent.click(within(painel).getByRole("button", { name: "Fechar o chat" }));
    await passar(500);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Fale com a Ciranda/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Fale com a Ciranda/ }));
    await passar(700);
    const log = within(screen.getByRole("dialog", { name: "Fale com a Ciranda" })).getByRole("log");
    expect(within(log).getByText("Como estão meus leads hoje?")).toBeInTheDocument();
    expect(within(log).getByText(/Os seus leads estão no Kanban/)).toBeInTheDocument();
  });

  it("Esc minimiza e o foco volta para o botão do canto", async () => {
    const { painel } = await abrirPainel();
    fireEvent.keyDown(painel, { key: "Escape" });
    await passar(500);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Fale com a Ciranda" }));
  });
});

describe("chegada vinda do preparo (E6)", () => {
  it("com o símbolo em voo: plataforma fechada, voo longo até o guia, solta e abre; o tour começa no Próximo", async () => {
    onboardingConcluido();
    voo.ativo = true;
    medir.ponto = { x: 42, y: 858, tamanho: 52 };
    montar("/app/chat");

    const plataforma = await screen.findByRole("region", { name: "Plataforma da Ciranda" });
    expect(plataforma.className).toMatch(/rev0/);
    await passar(10);
    // o guia é medido só depois de trazido para a vista e de a rolagem parar (decisão 5b)
    expect(medir.rolouAte).toEqual([document.getElementById("tour-ponto")]);
    expect(voo.voar).toHaveBeenCalledWith({ x: 42, y: 858, tamanho: 52 }, { duracaoMs: 950, estado: "acordada" });
    expect(voo.soltar).not.toHaveBeenCalled();

    await passar(100);
    expect(voo.soltar).toHaveBeenCalledTimes(1);
    expect(plataforma.className).toMatch(/revAbre/);
    await passar(2100);
    expect(plataforma.className).not.toMatch(/rev0|revAbre/);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Próximo" }));
    expect(window.sessionStorage.getItem(CHAVE_TOUR_VISTO)).toBe("1");
  });

  it("sem voo, a plataforma já aparece aberta", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido();
    montar();
    const plataforma = await screen.findByRole("region", { name: "Plataforma da Ciranda" });
    expect(plataforma.className).not.toMatch(/rev0|revAbre/);
    expect(voo.voar).not.toHaveBeenCalled();
  });
});

// Sem o "Ver como" (decisão de 30/10), a casca fica sempre como admin; a visão do atendente volta
// quando o papel vier da conta, com o banco. Até lá, o que o atendente vê se confere pelas funções
// puras que a casca usa (areasDoPapel, atalhosDoPapel, paradasDoTour, posGuia, molduraDe), pela
// casca com o papel trocado de dentro da área (TrocaPapel) e pela tela montada com ProvedorPapel
// inicial="atendente".
describe("o atendente, sem a Configuração (decisão de 30/10)", () => {
  async function comoAtendente(url = "/app/chat") {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido();
    const router = montar(url, COM_PAPEL);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "virar atendente" }));
    return router;
  }

  it("na casca, a Configuração some do menu do atendente (o mesmo <nav> é o dock, com o data-dock) e volta com o admin", async () => {
    await comoAtendente();
    const menu = screen.getByRole("navigation", { name: "Áreas da plataforma" });
    expect(menu).toHaveAttribute("data-dock");
    expect(within(menu).getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Chat",
      "Ligações",
      "Contatos",
      "Kanban",
      "Dashboard",
      "Equipe",
      "Contexto",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "virar admin" }));
    expect(within(menu).getByRole("link", { name: "Configuração" })).toBeInTheDocument();
  });

  it("na casca, o painel da Ciranda mostra ao atendente as sugestões e os atalhos sem a Configuração", async () => {
    await comoAtendente();
    fireEvent.click(screen.getByRole("button", { name: "Fale com a Ciranda" }));
    await passar(700);
    const painel = screen.getByRole("dialog", { name: "Fale com a Ciranda" });
    const chips = within(within(painel).getByRole("group", { name: "Sugestões" })).getAllByRole("button");
    const textos = chips.map((b) => b.textContent);
    expect(textos).toContain("Como estão meus leads hoje?");
    expect(textos).not.toContain("Pause o atendimento até amanhã");
    expect(textos).not.toContain("Configurar o cérebro");
    // a resposta de cada sugestão do atendente nunca leva à Configuração
    for (let i = 0; i < chips.length; i += 1) {
      const chip = within(within(screen.getByRole("dialog", { name: "Fale com a Ciranda" })).getByRole("group", { name: "Sugestões" })).getAllByRole("button")[i]!;
      fireEvent.click(chip);
      await passar(3000);
    }
    const log = within(screen.getByRole("dialog", { name: "Fale com a Ciranda" })).getByRole("log");
    expect(within(log).queryByRole("button", { name: "Abrir a Configuração" })).toBeNull();
  });

  it("na casca, o tour do atendente começa em '1 de 9' e conta sete áreas", async () => {
    await comoAtendente();
    fireEvent.click(screen.getAllByRole("button", { name: "Ver o tour de novo" })[0]!);
    await passar(1300);
    const regiao = screen.getByRole("region", { name: "Tour da Ciranda" });
    expect(within(regiao).getByText("1 de 9")).toBeInTheDocument();
    expect(within(regiao).getByText(/nestas sete áreas/)).toBeInTheDocument();
  });

  it("na casca, o Voltar do atendente sai do 'Pronto' (no Chat) para o Contexto, sem passar pela Configuração", async () => {
    const router = await comoAtendente();
    fireEvent.click(screen.getAllByRole("button", { name: "Ver o tour de novo" })[0]!);
    await passar(1300);
    const regiao = screen.getByRole("region", { name: "Tour da Ciranda" });
    for (let i = 0; i < 8; i++) {
      fireEvent.click(screen.getByRole("button", { name: "Próximo" }));
      await passar(900);
    }
    expect(within(regiao).getByText("9 de 9")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/chat");

    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    await passar(900);
    expect(within(regiao).getByText("8 de 9")).toBeInTheDocument();
    expect(within(regiao).getByText("Contexto", { selector: "p" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/contexto");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Voltar" }));
  });

  it("trocar o papel no meio do tour leva a rota junto com a parada", async () => {
    onboardingConcluido();
    const router = montar("/app/chat", COM_PAPEL);
    const regiao = await screen.findByRole("region", { name: "Tour da Ciranda" });
    await passar(1300);
    // o admin para na Configuração (9 de 10)
    for (let i = 0; i < 8; i++) {
      fireEvent.click(screen.getByRole("button", { name: "Próximo" }));
      await passar(900);
    }
    expect(within(regiao).getByText("9 de 10")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/configuracao");

    // virando atendente, a parada fica presa ao fim da lista dele (Pronto) e a rota volta ao Chat
    fireEvent.click(screen.getByRole("button", { name: "virar atendente" }));
    await passar(100);
    expect(within(regiao).getByText("9 de 9")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/chat");

    // de volta a admin, a parada 9 é a Configuração de novo, e a rota vai junto
    fireEvent.click(screen.getByRole("button", { name: "virar admin" }));
    await passar(100);
    expect(within(regiao).getByText("9 de 10")).toBeInTheDocument();
    expect(within(regiao).getByText("Configuração", { selector: "p" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/configuracao");
  });

  it("a troca de papel apaga a conversa e fecha o painel (spec-consultora, seção 8)", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido();
    montar("/app/chat", COM_PAPEL);
    await screen.findByRole("heading", { level: 1, name: "Chat" });
    fireEvent.click(screen.getByRole("button", { name: "Fale com a Ciranda" }));
    await passar(700);
    const painel = screen.getByRole("dialog", { name: "Fale com a Ciranda" });
    fireEvent.click(within(painel).getByRole("button", { name: "Como estão meus leads hoje?" }));
    await passar(3000);
    expect(within(within(painel).getByRole("log")).getByText(/Os seus leads estão no Kanban/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "virar atendente" }));
    await passar(100);
    expect(screen.queryByRole("dialog", { name: "Fale com a Ciranda" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Fale com a Ciranda/ }));
    await passar(700);
    const log2 = within(screen.getByRole("dialog", { name: "Fale com a Ciranda" })).getByRole("log");
    expect(within(log2).queryByText("Como estão meus leads hoje?")).toBeNull();
    expect(within(log2).queryByText(/Os seus leads estão no Kanban/)).toBeNull();
  });

  it("a resposta de um atalho que ainda vinha quando o papel mudou é descartada", async () => {
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    onboardingConcluido();
    montar("/app/chat", COM_PAPEL);
    await screen.findByRole("heading", { level: 1, name: "Chat" });
    fireEvent.click(screen.getByRole("button", { name: "Fale com a Ciranda" }));
    await passar(700);
    const painel = screen.getByRole("dialog", { name: "Fale com a Ciranda" });
    fireEvent.click(within(painel).getByRole("button", { name: "Como estão meus leads hoje?" }));
    await passar(100);
    fireEvent.click(screen.getByRole("button", { name: "virar atendente" }));
    await passar(3000);
    fireEvent.click(screen.getByRole("button", { name: /^Fale com a Ciranda/ }));
    await passar(700);
    const log = within(screen.getByRole("dialog", { name: "Fale com a Ciranda" })).getByRole("log");
    expect(within(log).queryByText(/Os seus leads estão no Kanban/)).toBeNull();
  });

  it("a Configuração some do menu do atendente (o mesmo <nav> é o dock do celular); o admin vê as 8", () => {
    expect(areasDoPapel("atendente").map((a) => a.nome)).toEqual([
      "Chat",
      "Ligações",
      "Contatos",
      "Kanban",
      "Dashboard",
      "Equipe",
      "Contexto",
    ]);
    expect(areasDoPapel("admin")).toBe(AREAS);
    expect(areaVisivelPara("configuracao", "atendente")).toBe(false);
    expect(areaVisivelPara("configuracao", "admin")).toBe(true);
    // as Ligações, todo membro vê (L9 da spec-ligacoes-tela); as abas de admin ficam dentro da área
    expect(areaVisivelPara("ligacoes", "atendente")).toBe(true);
  });

  it("os atalhos da Ciranda não levam o atendente à Configuração", () => {
    expect(atalhosDoPapel("atendente").map((a) => a.pergunta)).toEqual([
      "Como estão meus leads hoje?",
      "Quero te ensinar algo novo sobre a empresa",
      "Revise como você está falando",
    ]);
    expect(atalhosDoPapel("atendente").some((a) => a.area === "configuracao")).toBe(false);
    expect(atalhosDoPapel("admin").map((a) => a.pergunta)).toContain("Pause o atendimento até amanhã");
  });

  it("o tour do atendente tem 9 paradas, conta sete áreas e pula a Configuração", () => {
    const paradas = paradasDoTour("atendente");
    expect(paradas).toHaveLength(9);
    expect(paradas[0]!.texto).toMatch(/nestas sete áreas/);
    expect(paradas.map((p) => p.rotulo)).toEqual([
      "O menu",
      "Chat",
      "Ligações",
      "Contatos",
      "Kanban",
      "Dashboard",
      "Equipe",
      "Contexto",
      "Pronto",
    ]);
    // cada parada de área abre a rota dela, na ordem do menu; o fim volta ao Chat
    expect(paradas.slice(1, 8).map((p) => p.area)).toEqual(AREAS.slice(0, 7).map((a) => a.id));
    expect(paradas[8]!.vista).toBe("chat");
    expect(paradasDoTour("admin")).toHaveLength(10);
  });

  it("na parada da Equipe, só o admin ouve que convida a equipe", () => {
    const equipe = (papel: "admin" | "atendente") => paradasDoTour(papel).find((p) => p.area === "equipe")!.texto;
    expect(equipe("admin")).toBe(
      "Quem recebe os leads que eu passar. Aqui você convida a equipe e vê quem está atendendo agora.",
    );
    expect(equipe("atendente")).toBe("Quem recebe os leads que eu passar. Aqui você vê quem está atendendo agora.");
  });

  it("as paradas do tour ficam nos mesmos lugares; só o menu inteiro encolhe para o atendente", () => {
    const atendente = paradasDoTour("atendente");
    expect(paradasDoTour("admin")).toBe(PARADAS);
    expect(atendente.map((p) => p.area ?? p.vista ?? "menu")).toEqual([
      "menu",
      "chat",
      "ligacoes",
      "contatos",
      "kanban",
      "dashboard",
      "equipe",
      "contexto",
      "chat",
    ]);
    for (let i = 1; i <= 7; i++) {
      expect(posGuia(i, "ativo", false, atendente)).toEqual(posGuia(i, "ativo", false));
      expect(molduraDe(i, atendente)).toEqual(molduraDe(i));
    }
    // o fim fica no meio da área, como no tour do admin
    expect(posGuia(8, "ativo", false, atendente)).toEqual(posGuia(9, "ativo", false));
    expect(molduraDe(0)).toMatchObject({ height: "448px" });
    expect(molduraDe(0, atendente)).toMatchObject({ height: "406px" });
  });

  it("na rota da Configuração, o atendente vê só o aviso, e 'Ir para o Chat' leva ao Chat com o foco no título", async () => {
    // a tela montada sem a casca, com o papel do provedor (o que a casca fará quando o papel vier da conta)
    const raiz = createRootRoute({
      component: () => (
        <ProvedorPapel inicial="atendente">
          <ProvedorExemplo>
            <Outlet />
          </ProvedorExemplo>
        </ProvedorPapel>
      ),
    });
    const configuracao = createRoute({ getParentRoute: () => raiz, path: "/app/configuracao", component: TelaConfiguracao });
    const chatRota = createRoute({ getParentRoute: () => raiz, path: "/app/chat", component: () => <AreaVazia area="chat" /> });
    const router = createRouter({
      routeTree: raiz.addChildren([configuracao, chatRota]),
      history: createMemoryHistory({ initialEntries: ["/app/configuracao"] }),
    });
    render(<RouterProvider router={router} />);
    const titulo = await screen.findByRole("heading", { level: 1, name: "Configuração" });
    const secao = titulo.closest("section")!;
    expect(within(secao).getByText("Só o admin vê a Configuração.")).toBeInTheDocument();
    expect(within(secao).getAllByRole("button").map((b) => b.textContent)).toEqual(["Ir para o Chat"]);
    expect(document.getElementById("cfg-card-whats")).toBeNull();

    fireEvent.click(within(secao).getByRole("button", { name: "Ir para o Chat" }));
    const chat = await screen.findByRole("heading", { level: 1, name: "Chat" });
    expect(router.state.location.pathname).toBe("/app/chat");
    await passar(100);
    expect(document.activeElement).toBe(chat);
  });
});
