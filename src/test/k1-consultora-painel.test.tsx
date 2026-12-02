// O painel "Fale com a Ciranda" com a Ciranda consultora (spec, seção 8), sobre o
// exemplo em memória e com as funções de servidor falsas: o campo de texto, as perguntas prontas, o
// "digitando", a resposta com os botões de tela, as perguntas restantes só a partir de 10, as recusas
// e a conversa apagada na troca de papel (com a resposta pendente descartada).
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { JSX } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ESTADO_INICIAL,
  gravarEstadoOnboarding,
  limparEstadoOnboarding,
} from "@/features/onboarding/estado";
import type { AreaId } from "@/features/plataforma/areas";
import type {
  EntradaPerguntar,
  ResultadoEstado,
  ResultadoPerguntar,
  ServidorConsultora,
} from "@/features/plataforma/consultora/tipos";
import { AREAS, AreaVazia, LayoutExemplo } from "@/features/plataforma/Layout";
import { usePapel } from "@/features/plataforma/papel";
import { CHAVE_TOUR_VISTO } from "@/features/plataforma/tour";

const { getUser, signOut, onAuthStateChange } = vi.hoisted(() => ({
  getUser: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: () => {} } } })),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser, signOut, onAuthStateChange } },
}));
vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return {
    ...real,
    useVooNina: () => ({
      ativo: false,
      pousar: vi.fn(),
      voar: vi.fn(() => Promise.resolve()),
      mudarEstado: vi.fn(),
      legenda: vi.fn(),
      soltar: vi.fn(),
    }),
    medirNina: () => null,
    rolarAteEMedir: () => Promise.resolve(null),
    esperarElemento: (id: string) => Promise.resolve(document.getElementById(id)),
  };
});

interface Pendente {
  entrada: EntradaPerguntar;
  responder: (r: ResultadoPerguntar) => void;
}

/** A consultora falsa: o estado fixo e cada pergunta fica pendente até o teste responder. */
function consultoraFalsa(estado: ResultadoEstado) {
  const pendentes: Pendente[] = [];
  const servidor: ServidorConsultora = {
    estado: vi.fn(() => Promise.resolve(estado)),
    perguntar: vi.fn(
      (entrada: EntradaPerguntar) =>
        new Promise<ResultadoPerguntar>((responder) => {
          pendentes.push({ entrada, responder });
        }),
    ),
  };
  return { servidor, pendentes };
}

function TrocaPapel({ area }: { area: AreaId }) {
  const { setPapel } = usePapel();
  return (
    <>
      <AreaVazia area={area} />
      <button type="button" onClick={() => setPapel("atendente")}>
        virar atendente
      </button>
    </>
  );
}

async function passar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(20, ms - feito)));
  }
}

async function abrir(servidor: ServidorConsultora) {
  window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
  gravarEstadoOnboarding({
    ...ESTADO_INICIAL,
    etapa: "preparando",
    concluidoEm: "2026-10-28T12:00:00.000Z",
  });
  const raiz = createRootRoute({ component: () => <Outlet /> });
  const app = createRoute({
    getParentRoute: () => raiz,
    path: "/app",
    component: () => <LayoutExemplo consultora={servidor} />,
  });
  const telas: Partial<Record<string, () => JSX.Element>> = Object.fromEntries(
    AREAS.map((a) => [a.id, () => <TrocaPapel area={a.id} />]),
  );
  const areas = AREAS.map((a) =>
    createRoute({ getParentRoute: () => app, path: a.id, component: telas[a.id]! }),
  );
  const router = createRouter({
    routeTree: raiz.addChildren([app.addChildren(areas)]),
    history: createMemoryHistory({ initialEntries: ["/app/chat"] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByRole("heading", { level: 1, name: "Chat" });
  fireEvent.click(screen.getByRole("button", { name: "Fale com a Ciranda" }));
  await passar(700);
  return { router, painel: () => screen.getByRole("dialog", { name: "Fale com a Ciranda" }) };
}

const campo = (painel: HTMLElement) =>
  within(painel).getByRole("textbox", { name: /Pergunte sobre o atendimento/ });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  limparEstadoOnboarding();
  window.sessionStorage.clear();
  getUser
    .mockReset()
    .mockResolvedValue({ data: { user: { user_metadata: { nome: "Davi Souza" } } }, error: null });
  signOut.mockReset().mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.useRealTimers();
  window.sessionStorage.clear();
});

describe("o painel com a Ciranda consultora", () => {
  it("com a consultora: o campo, 'Online', as perguntas prontas (que vão para o campo, sem enviar) e as restantes só a partir de 10", async () => {
    const { servidor } = consultoraFalsa({
      ok: true,
      disponivel: true,
      motivo: null,
      restantes: 8,
    });
    const { painel } = await abrir(servidor);
    expect(servidor.estado).toHaveBeenCalledTimes(1);
    expect(within(painel()).getByText("Online")).toBeInTheDocument();
    expect(within(painel()).getByText("Hoje ainda dá para fazer 8 perguntas.")).toBeInTheDocument();
    fireEvent.click(within(painel()).getByRole("button", { name: "Como foi a semana?" }));
    await passar(50);
    expect(campo(painel())).toHaveValue("Como foi a semana?");
    expect(servidor.perguntar).not.toHaveBeenCalled();
  });

  it("acima de 10 restantes, a linha não aparece", async () => {
    const { servidor } = consultoraFalsa({
      ok: true,
      disponivel: true,
      motivo: null,
      restantes: 42,
    });
    const { painel } = await abrir(servidor);
    expect(within(painel()).queryByText(/Hoje ainda dá para fazer/)).toBeNull();
  });

  it("a pergunta livre: Enter envia, 'digitando…', a resposta com os botões de tela; a 2ª leva o histórico", async () => {
    const { servidor, pendentes } = consultoraFalsa({
      ok: true,
      disponivel: true,
      motivo: null,
      restantes: 30,
    });
    const { painel, router } = await abrir(servidor);
    fireEvent.change(campo(painel()), { target: { value: "Como foi hoje?" } });
    fireEvent.keyDown(campo(painel()), { key: "Enter" });
    await passar(50);
    expect(
      within(within(painel()).getByRole("log")).getByText("Como foi hoje?"),
    ).toBeInTheDocument();
    expect(within(painel()).getByText("digitando…")).toBeInTheDocument();
    expect(pendentes[0]!.entrada).toEqual({
      pergunta: "Como foi hoje?",
      historico: [],
      geracao: 0,
    });
    await act(async () => {
      pendentes[0]!.responder({
        ok: true,
        texto: "Hoje chegaram 12 leads novos, 20% a mais que ontem até esta hora.",
        telas: [
          { area: "dashboard", botao: "Abrir o Dashboard" },
          { area: "chat", botao: "Abrir o Chat" },
        ],
        conferida: true,
        restantes: 9,
        geracao: 0,
      });
    });
    await passar(100);
    const log = within(within(painel()).getByRole("log"));
    expect(
      log.getByText("Hoje chegaram 12 leads novos, 20% a mais que ontem até esta hora."),
    ).toBeInTheDocument();
    expect(log.getByRole("button", { name: "Abrir o Chat" })).toBeInTheDocument();
    expect(within(painel()).getByText("Hoje ainda dá para fazer 9 perguntas.")).toBeInTheDocument();
    expect(document.activeElement).toBe(campo(painel()));
    // Shift+Enter não envia; a 2ª pergunta leva a 1ª troca
    fireEvent.change(campo(painel()), { target: { value: "E ontem?" } });
    fireEvent.keyDown(campo(painel()), { key: "Enter", shiftKey: true });
    expect(pendentes).toHaveLength(1);
    fireEvent.click(within(painel()).getByRole("button", { name: "Enviar a pergunta" }));
    await passar(50);
    expect(pendentes[1]!.entrada.historico).toEqual([
      {
        pergunta: "Como foi hoje?",
        resposta: "Hoje chegaram 12 leads novos, 20% a mais que ontem até esta hora.",
      },
    ]);
    // o botão de tela abre a área
    fireEvent.click(log.getByRole("button", { name: "Abrir o Dashboard" }));
    await passar(500);
    expect(router.state.location.pathname).toBe("/app/dashboard");
  });

  it("o teto: a fala da Ciranda, e o campo sai com o aviso", async () => {
    const { servidor, pendentes } = consultoraFalsa({
      ok: true,
      disponivel: true,
      motivo: null,
      restantes: 1,
    });
    const { painel } = await abrir(servidor);
    fireEvent.change(campo(painel()), { target: { value: "Oi?" } });
    fireEvent.keyDown(campo(painel()), { key: "Enter" });
    await passar(50);
    await act(async () =>
      pendentes[0]!.responder({ ok: false, erro: "teto", geracao: 0, voltaEm: null, restantes: 0 }),
    );
    await passar(100);
    expect(
      within(within(painel()).getByRole("log")).getByText(
        /Por hoje acabaram as perguntas da equipe/,
      ),
    ).toBeInTheDocument();
    expect(within(painel()).queryByRole("textbox")).toBeNull();
    expect(
      within(painel()).getByText(
        "Por hoje acabaram as perguntas da equipe. Volto a responder à meia-noite.",
      ),
    ).toBeInTheDocument();
  });

  it("ocupada e a IA fora: as falas da Ciranda, com o campo de volta", async () => {
    const { servidor, pendentes } = consultoraFalsa({
      ok: true,
      disponivel: true,
      motivo: null,
      restantes: 20,
    });
    const { painel } = await abrir(servidor);
    for (const [erro, fala] of [
      ["ocupada", "Ainda estou terminando a resposta anterior."],
      ["demorou", "Não consegui responder agora. Tente de novo em instantes."],
    ] as const) {
      fireEvent.change(campo(painel()), { target: { value: "Oi?" } });
      fireEvent.keyDown(campo(painel()), { key: "Enter" });
      await passar(50);
      await act(async () =>
        pendentes[pendentes.length - 1]!.responder({ ok: false, erro, geracao: 0 }),
      );
      await passar(100);
      expect(within(within(painel()).getByRole("log")).getByText(fala)).toBeInTheDocument();
      expect(campo(painel())).toBeInTheDocument();
    }
  });

  it("o atendente sem a IA: sem campo, com o aviso neutro, e as sugestões continuam", async () => {
    const { servidor } = consultoraFalsa({
      ok: true,
      disponivel: false,
      motivo: "indisponivel",
      restantes: null,
    });
    window.sessionStorage.setItem(CHAVE_TOUR_VISTO, "1");
    const { painel } = await abrir(servidor);
    fireEvent.click(screen.getByRole("button", { name: "virar atendente" }));
    await passar(100);
    fireEvent.click(screen.getByRole("button", { name: /^Fale com a Ciranda/ }));
    await passar(700);
    expect(within(painel()).queryByRole("textbox")).toBeNull();
    expect(
      within(painel()).getByText(
        "A conversa por texto está indisponível agora. Os atalhos continuam aqui; se continuar, avise o admin.",
      ),
    ).toBeInTheDocument();
    expect(within(painel()).queryByText(/chave|Configuração|crédito/)).toBeNull();
    expect(
      within(within(painel()).getByRole("group", { name: "Sugestões" })).getAllByRole("button")
        .length,
    ).toBeGreaterThan(0);
  });

  it("a falha depois da reserva também gasta a vaga: a linha das restantes se atualiza (S7)", async () => {
    const { servidor, pendentes } = consultoraFalsa({
      ok: true,
      disponivel: true,
      motivo: null,
      restantes: 11,
    });
    const { painel } = await abrir(servidor);
    expect(within(painel()).queryByText(/Hoje ainda dá para fazer/)).toBeNull();
    fireEvent.change(campo(painel()), { target: { value: "Oi?" } });
    fireEvent.keyDown(campo(painel()), { key: "Enter" });
    await passar(50);
    await act(async () =>
      pendentes[0]!.responder({ ok: false, erro: "demorou", geracao: 0, restantes: 10 }),
    );
    await passar(100);
    expect(
      within(painel()).getByText("Hoje ainda dá para fazer 10 perguntas."),
    ).toBeInTheDocument();
    expect(campo(painel())).toBeInTheDocument();
  });

  it("a resposta boa que gasta a última vaga fecha o campo, com o aviso do teto (S7)", async () => {
    const { servidor, pendentes } = consultoraFalsa({
      ok: true,
      disponivel: true,
      motivo: null,
      restantes: 1,
    });
    const { painel } = await abrir(servidor);
    fireEvent.change(campo(painel()), { target: { value: "Como foi hoje?" } });
    fireEvent.keyDown(campo(painel()), { key: "Enter" });
    await passar(50);
    await act(async () =>
      pendentes[0]!.responder({
        ok: true,
        texto: "Hoje chegaram 12 leads novos.",
        telas: [],
        conferida: true,
        restantes: 0,
        geracao: 0,
      }),
    );
    await passar(100);
    expect(
      within(within(painel()).getByRole("log")).getByText("Hoje chegaram 12 leads novos."),
    ).toBeInTheDocument();
    expect(within(painel()).queryByRole("textbox")).toBeNull();
    expect(
      within(painel()).getByText(
        "Por hoje acabaram as perguntas da equipe. Volto a responder à meia-noite.",
      ),
    ).toBeInTheDocument();
  });

  it("o atendente com a IA indisponível: a fala neutra, e o painel relê o estado (S2)", async () => {
    const { servidor, pendentes } = consultoraFalsa({
      ok: true,
      disponivel: true,
      motivo: null,
      restantes: 20,
    });
    const { painel } = await abrir(servidor);
    fireEvent.click(screen.getByRole("button", { name: "virar atendente" }));
    await passar(100);
    fireEvent.click(screen.getByRole("button", { name: /^Fale com a Ciranda/ }));
    await passar(700);
    const lidas = vi.mocked(servidor.estado).mock.calls.length;
    vi.mocked(servidor.estado).mockResolvedValue({
      ok: true,
      disponivel: false,
      motivo: "indisponivel",
      restantes: null,
    });
    fireEvent.change(campo(painel()), { target: { value: "Oi?" } });
    fireEvent.keyDown(campo(painel()), { key: "Enter" });
    await passar(50);
    await act(async () =>
      pendentes[pendentes.length - 1]!.responder({
        ok: false,
        erro: "ia_indisponivel",
        geracao: 1,
        restantes: 19,
      }),
    );
    await passar(100);
    expect(
      within(within(painel()).getByRole("log")).getByText(
        "Não consegui responder agora: a IA está indisponível. Tente de novo mais tarde; se continuar, avise o admin.",
      ),
    ).toBeInTheDocument();
    expect(vi.mocked(servidor.estado).mock.calls.length).toBe(lidas + 1);
    expect(within(painel()).queryByRole("textbox")).toBeNull();
    expect(
      within(painel()).getByText(
        "A conversa por texto está indisponível agora. Os atalhos continuam aqui; se continuar, avise o admin.",
      ),
    ).toBeInTheDocument();
  });

  it("a troca de papel apaga a conversa e o histórico, e a resposta que ainda vinha é descartada", async () => {
    const { servidor, pendentes } = consultoraFalsa({
      ok: true,
      disponivel: true,
      motivo: null,
      restantes: 30,
    });
    const { painel } = await abrir(servidor);
    fireEvent.change(campo(painel()), { target: { value: "Quanto custou?" } });
    fireEvent.keyDown(campo(painel()), { key: "Enter" });
    await passar(50);
    fireEvent.click(screen.getByRole("button", { name: "virar atendente" }));
    await passar(100);
    expect(screen.queryByRole("dialog", { name: "Fale com a Ciranda" })).toBeNull();
    // a resposta do admin chega depois da troca: some
    await act(async () =>
      pendentes[0]!.responder({
        ok: true,
        texto: "A IA custou US$ 1,23 (este mês).",
        telas: [],
        conferida: true,
        restantes: 29,
        geracao: 0,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Fale com a Ciranda/ }));
    await passar(700);
    expect(within(within(painel()).getByRole("log")).queryByText(/US\$ 1,23/)).toBeNull();
    expect(within(within(painel()).getByRole("log")).queryByText("Quanto custou?")).toBeNull();
    fireEvent.change(campo(painel()), { target: { value: "Oi" } });
    fireEvent.keyDown(campo(painel()), { key: "Enter" });
    await passar(50);
    expect(pendentes[1]!.entrada).toEqual({ pergunta: "Oi", historico: [], geracao: 1 });
  });
});
