// O modo teste na tela (spec, seção 5): o cartão da Configuração (o interruptor,
// a lista e o incluir, com as confirmações das decisões do Alexandre) e o indicador discreto da
// casca, visível de qualquer tela e que leva ao cartão.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TelaConfiguracao } from "@/features/plataforma/configuracao";
import {
  CONFIRMAR_DESLIGAR,
  CONFIRMAR_LIGAR_VAZIO,
} from "@/features/plataforma/configuracao/CartaoModoTeste";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { criarEstadoInicial, type EstadoBase } from "@/features/plataforma/exemplo";
import { AREAS, AreaVazia, LayoutExemplo } from "@/features/plataforma/Layout";
import { ProvedorPapel, type Papel } from "@/features/plataforma/papel";

vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return { ...real, movimentoReduzido: () => true, rolarAteEMedir: () => Promise.resolve(null) };
});

const AGORA = new Date("2026-11-29T15:00:00-03:00");

function comModo(ligado: boolean, numeros: string[] = []) {
  return (b: EstadoBase): EstadoBase => ({
    ...b,
    modoTeste: {
      ligado,
      desde: ligado ? AGORA.toISOString() : null,
      numeros: numeros.map((numero, i) => ({
        id: `nt-${i}`,
        numero,
        nome: i === 0 ? "Meu celular" : null,
        contato_id: null,
        criado_em: AGORA.toISOString(),
      })),
    },
  });
}

function montarCartao(inicial?: (b: EstadoBase) => EstadoBase, papel: Papel = "admin") {
  const base = criarEstadoInicial(AGORA);
  return render(
    <ProvedorPapel inicial={papel}>
      <ProvedorDados
        exemplo={inicial ? inicial(base) : base}
        progredirEnvios={false}
        relogio={() => new Date(AGORA)}
      >
        <TelaConfiguracao />
      </ProvedorDados>
    </ProvedorPapel>,
    { reactStrictMode: false },
  );
}

const cartao = () => document.getElementById("cfg-card-teste")!;
const chave = () => within(cartao()).getByRole("switch", { name: "Modo teste" });

async function clicar(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
    await vi.advanceTimersByTimeAsync(50);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("o cartão do modo teste na Configuração", () => {
  it("nasce desligado e com a lista vazia; fica acima do ritmo", () => {
    montarCartao();
    expect(chave()).toHaveAttribute("aria-checked", "false");
    expect(
      within(cartao()).getByText("Desligado", { selector: "span:not([aria-hidden])" }),
    ).toBeInTheDocument();
    expect(within(cartao()).getByText(/Nenhum número ainda/)).toBeInTheDocument();
    expect(within(cartao()).getByText("0 de 50")).toBeInTheDocument();
    const ritmo = document.getElementById("cfg-card-ritmo")!;
    expect(cartao().compareDocumentPosition(ritmo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("incluir: a prévia do número, a recusa do inválido e do repetido (com e sem o 9) e o tirar", async () => {
    montarCartao();
    const campo = within(cartao()).getByLabelText("WhatsApp com DDD");
    fireEvent.change(campo, { target: { value: "(11) 98765-4321" } });
    expect(within(cartao()).getByText("Vai entrar como +55 11 98765-4321")).toBeInTheDocument();
    fireEvent.change(within(cartao()).getByLabelText("Nome (opcional)"), {
      target: { value: "Ana" },
    });
    await clicar(within(cartao()).getByRole("button", { name: "Incluir" }));
    const lista = within(cartao()).getByRole("list", { name: "Números de teste" });
    expect(within(lista).getByText("+55 11 98765-4321")).toBeInTheDocument();
    expect(within(lista).getByText("Ana")).toBeInTheDocument();
    expect(within(cartao()).getByText("1 de 50")).toBeInTheDocument();
    // o mesmo número sem o 9
    fireEvent.change(campo, { target: { value: "+55 11 8765-4321" } });
    await clicar(within(cartao()).getByRole("button", { name: "Incluir" }));
    expect(within(cartao()).getByText("Este número já está na lista.")).toBeInTheDocument();
    // inválido
    fireEvent.change(campo, { target: { value: "123" } });
    await clicar(within(cartao()).getByRole("button", { name: "Incluir" }));
    expect(within(cartao()).getByText(/não parece um WhatsApp/)).toBeInTheDocument();
    // tirar
    await clicar(within(lista).getByRole("button", { name: "Tirar +55 11 98765-4321 do teste" }));
    expect(within(cartao()).queryByRole("list", { name: "Números de teste" })).toBeNull();
  });

  it("ligar com a lista vazia pede confirmação (a pausa); cancelar não liga; confirmar liga", async () => {
    montarCartao();
    await clicar(chave());
    const dialogo = screen.getByRole("alertdialog");
    expect(within(dialogo).getByText(CONFIRMAR_LIGAR_VAZIO.titulo)).toBeInTheDocument();
    expect(within(dialogo).getByText(CONFIRMAR_LIGAR_VAZIO.texto)).toBeInTheDocument();
    await clicar(within(dialogo).getByRole("button", { name: "Cancelar" }));
    expect(chave()).toHaveAttribute("aria-checked", "false");
    await clicar(chave());
    await clicar(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: CONFIRMAR_LIGAR_VAZIO.acao,
      }),
    );
    expect(chave()).toHaveAttribute("aria-checked", "true");
    expect(within(cartao()).getByText("Ligado · Ciranda pausada")).toBeInTheDocument();
    expect(within(cartao()).getByText(/não responde ninguém agora/)).toBeInTheDocument();
  });

  it("ligar com a lista cheia liga direto; desligar pede confirmação (o que chegou fica sem resposta)", async () => {
    montarCartao(comModo(false, ["5511987654321", "14155550100"]));
    await clicar(chave());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(chave()).toHaveAttribute("aria-checked", "true");
    expect(within(cartao()).getByText("Ligado · 2 números")).toBeInTheDocument();
    expect(within(cartao()).getByText("+14155550100")).toBeInTheDocument();
    await clicar(chave());
    const dialogo = screen.getByRole("alertdialog");
    expect(within(dialogo).getByText(CONFIRMAR_DESLIGAR.texto)).toBeInTheDocument();
    expect(CONFIRMAR_DESLIGAR.texto).toMatch(/fica sem resposta.*próxima mensagem/);
    await clicar(within(dialogo).getByRole("button", { name: CONFIRMAR_DESLIGAR.acao }));
    expect(chave()).toHaveAttribute("aria-checked", "false");
  });
});

describe("o indicador do modo teste na casca", () => {
  function montarCasca(
    inicial: (b: EstadoBase) => EstadoBase,
    papel: Papel = "admin",
    url = "/app/chat",
  ) {
    const raiz = createRootRoute({ component: () => <Outlet /> });
    const app = createRoute({
      getParentRoute: () => raiz,
      path: "/app",
      component: () => (
        <LayoutExemplo exemplo={() => inicial(criarEstadoInicial(AGORA))} papelInicial={papel} />
      ),
    });
    const areas = AREAS.map((area) =>
      createRoute({
        getParentRoute: () => app,
        path: area.id,
        component: () => <AreaVazia area={area.id} />,
      }),
    );
    const router = createRouter({
      routeTree: raiz.addChildren([app.addChildren(areas)]),
      history: createMemoryHistory({ initialEntries: [url] }),
    });
    render(<RouterProvider router={router} />);
    return router;
  }

  it("desligado: nenhum indicador", async () => {
    montarCasca(comModo(false, ["5511987654321"]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(document.querySelector("[data-modo-teste]")).toBeNull();
  });

  it("ligado: no menu e no topo do celular, com a contagem, e leva o admin ao cartão da Configuração", async () => {
    montarCasca(comModo(true, ["5511987654321", "14155550100"]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    const links = screen.getAllByRole("link", {
      name: /^Modo teste ligado: a Ciranda só responde 2 números da lista/,
    });
    expect(links).toHaveLength(2);
    for (const l of links) expect(l.getAttribute("href")).toBe("/app/configuracao#cfg-card-teste");
    expect(screen.getAllByText("Modo teste · 2 números")).toHaveLength(2);
    expect(screen.getAllByText("Teste · 2")).toHaveLength(2);
  });

  it("ligado com a lista vazia: diz que a Ciranda está pausada", async () => {
    montarCasca(comModo(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getAllByText("Modo teste · Ciranda pausada")).toHaveLength(2);
    expect(
      screen.getAllByRole("link", { name: /a lista está vazia, e a Ciranda não responde ninguém/ }),
    ).toHaveLength(2);
  });

  it("o atendente vê o indicador, sem link (a Configuração é do admin)", async () => {
    montarCasca(comModo(true, ["5511987654321"]), "atendente");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.queryAllByRole("link", { name: /Modo teste ligado/ })).toHaveLength(0);
    expect(
      screen.getAllByText("Modo teste ligado: a Ciranda só responde 1 número da lista."),
    ).toHaveLength(2);
  });
});
