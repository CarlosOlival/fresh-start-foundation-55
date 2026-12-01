// O indicador do modo teste nas telas cheias do celular (S5 da revisão da fase B; spec,
// seção 5): a gaveta, a etapa expandida do Kanban e as outras cobrem o topo, e o indicador tem de
// estar em toda tela. Aqui, a peça e o botão de fechar da gaveta; cada tela, na bancada em 390 px.
import { render, screen } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { FecharGaveta, Gaveta } from "@/features/plataforma/comum/Gaveta";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { criarEstadoInicial, type EstadoBase } from "@/features/plataforma/exemplo";
import { IndicadorModoTesteCheia } from "@/features/plataforma/IndicadorModoTeste";
import { ProvedorPapel, type Papel } from "@/features/plataforma/papel";

const AGORA = new Date("2026-11-29T15:00:00-03:00");

function comModo(ligado: boolean, n = 0) {
  return (b: EstadoBase): EstadoBase => ({
    ...b,
    modoTeste: {
      ligado,
      desde: ligado ? AGORA.toISOString() : null,
      numeros: Array.from({ length: n }, (_, i) => ({
        id: `nt-${i}`,
        numero: `551190000000${i}`,
        nome: null,
        contato_id: null,
        criado_em: AGORA.toISOString(),
      })),
    },
  });
}

/** Com o roteador (o admin vai pelo indicador à Configuração) e os dados do exemplo. */
function montar(ui: ReactNode, modo: (b: EstadoBase) => EstadoBase, papel: Papel = "admin") {
  const raiz = createRootRoute({
    component: () => (
      <ProvedorPapel inicial={papel}>
        <ProvedorDados exemplo={modo(criarEstadoInicial(AGORA))} progredirEnvios={false} relogio={() => new Date(AGORA)}>
          {ui}
        </ProvedorDados>
      </ProvedorPapel>
    ),
  });
  const router = createRouter({ routeTree: raiz, history: createMemoryHistory({ initialEntries: ["/"] }) });
  return render(<RouterProvider router={router} />);
}

const indicador = () => document.querySelector<HTMLElement>('[data-modo-teste][data-lugar="cheia"]');

describe("o indicador nas telas cheias", () => {
  it("com o modo ligado: a pílula curta, que no admin leva à Configuração; some acima do celular", async () => {
    montar(<IndicadorModoTesteCheia />, comModo(true, 2));
    const el = await screen.findByRole("link", { name: /modo teste/i });
    expect(el).toBe(indicador());
    expect(el).toHaveAttribute("href", expect.stringContaining("/app/configuracao"));
    expect(el).toHaveTextContent("Teste · 2");
    expect(el.className).toMatch(/ateCelular/);
  });

  it("a lista vazia: a pausa; o atendente só lê", async () => {
    montar(<IndicadorModoTesteCheia ate="sempre" />, comModo(true), "atendente");
    expect(await screen.findByText("Teste · pausa")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(indicador()!.className).not.toMatch(/ateCelular|ateTelefone/);
  });

  it("desligado: nada; sem os provedores (uma tela montada sozinha): nada, sem quebrar", async () => {
    montar(<IndicadorModoTesteCheia />, comModo(false));
    await screen.findByText((_, el) => el?.tagName === "BODY");
    expect(indicador()).toBeNull();
    render(<IndicadorModoTesteCheia />);
    expect(indicador()).toBeNull();
  });

  it("na gaveta modal, o botão de fechar traz o indicador antes dele, em toda largura", async () => {
    montar(
      <Gaveta aberta aoFechar={() => {}} rotulo="Convidar pessoa">
        <div>
          <h2>Convidar pessoa</h2>
          <FecharGaveta aoFechar={() => {}} />
        </div>
      </Gaveta>,
      comModo(true, 1),
    );
    const fechar = await screen.findByRole("button", { name: "Fechar" });
    const el = indicador();
    expect(el).not.toBeNull();
    expect(el!.nextElementSibling).toBe(fechar);
    expect(el!.className).not.toMatch(/ateCelular|ateTelefone/);
  });

  it("na gaveta ancorada (não cobre nada) e fora de gaveta, o botão de fechar vem sozinho", async () => {
    montar(
      <>
        <Gaveta ancorada aberta aoFechar={() => {}} rotulo="Ficha">
          <FecharGaveta aoFechar={() => {}} rotulo="Fechar a ficha" />
        </Gaveta>
        <FecharGaveta aoFechar={() => {}} rotulo="Fechar solto" />
      </>,
      comModo(true, 1),
    );
    await screen.findByRole("button", { name: "Fechar a ficha" });
    expect(screen.getByRole("button", { name: "Fechar solto" })).toBeInTheDocument();
    expect(indicador()).toBeNull();
  });
});
