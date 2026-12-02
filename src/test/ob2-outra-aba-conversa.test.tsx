import { act, fireEvent, render as renderRTL, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ProvedorDadosOnboarding,
  criarDadosOnboardingMemoria,
} from "@/features/plataforma/dados/onboarding";

// O rascunho da caixa da conversa (o ensaio de 30/11/2026): o texto digitado e ainda não enviado
// fica no estado (a aba e a cópia do navegador) e volta para a caixa ao recarregar ou abrir outra
// aba, se ainda for da pergunta da vez. Nenhuma chamada paga se repete (o texto falado já está nele).

function render(ui: ReactElement) {
  const dados = criarDadosOnboardingMemoria();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ProvedorDadosOnboarding dados={dados}>{children}</ProvedorDadosOnboarding>
  );
  return renderRTL(ui, { wrapper });
}

const ponto = { x: 60, y: 120, tamanho: 40 };
const voo = {
  ativo: false,
  pousar: vi.fn(),
  voar: vi.fn(() => Promise.resolve()),
  mudarEstado: vi.fn(),
  legenda: vi.fn(),
  soltar: vi.fn(),
};

vi.mock("@/components/nina/VooNina", async (original) => ({
  ...(await original<typeof import("@/components/nina/VooNina")>()),
  useVooNina: () => voo,
  medirNina: vi.fn(() => ponto),
  rolarAteEMedir: vi.fn(() => Promise.resolve(ponto)),
  movimentoReduzido: () => false,
}));

import { EtapaConversa } from "@/features/onboarding/conversa";
import {
  ESTADO_INICIAL,
  abrirProgresso,
  chaveDaCopia,
  gravarEstadoOnboarding,
  lerCopiaDoNavegador,
  lerEstadoOnboarding,
  limparEstadoOnboarding,
} from "@/features/onboarding/estado";
import { ROTEIRO } from "@/features/onboarding/roteiro";

async function passar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(20, ms - feito));
    });
  }
}

const entrada = () =>
  screen.getByRole("textbox", { name: "Sua resposta para a Ciranda" }) as HTMLTextAreaElement;
const P = ROTEIRO.map((p) => p.campo);

beforeEach(() => {
  vi.useFakeTimers();
  limparEstadoOnboarding();
  // a página abriu o onboarding com a conta da sessão (como a casca faz antes de montar a etapa): só
  // assim, e depois de a pessoa agir (digitar), grava a cópia
  abrirProgresso("u1");
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
  window.sessionStorage.clear();
  window.localStorage.removeItem(chaveDaCopia("u1"));
});

describe("o rascunho da caixa da conversa", () => {
  it("o que se digita fica guardado como rascunho da pergunta da vez, e o envio o tira", async () => {
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    fireEvent.change(entrada(), { target: { value: "Loja de móveis" } });
    expect(lerEstadoOnboarding().conversa.rascunho).toEqual({
      campo: P[0],
      texto: "Loja de móveis",
    });
    expect(lerCopiaDoNavegador("u1")?.conversa.rascunho).toEqual({
      campo: P[0],
      texto: "Loja de móveis",
    });

    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(lerEstadoOnboarding().conversa.respostas[P[0]!]).toBe("Loja de móveis");
    expect(lerEstadoOnboarding().conversa.rascunho).toBeUndefined();
    await passar(20000);
    expect(entrada().value).toBe("");
    expect(lerEstadoOnboarding().conversa.rascunho).toBeUndefined();
  });

  it("ao voltar (recarregar ou outra aba), as respostas e o rascunho da pergunta da vez voltam", async () => {
    gravarEstadoOnboarding({
      ...ESTADO_INICIAL,
      etapa: "conversa",
      conversa: {
        respostas: { [P[0]!]: "Loja de móveis", [P[1]!]: "Famílias reformando" },
        confirmado: false,
        rascunho: { campo: P[2]!, texto: "De R$ 3 mil a R$ 40 mil" },
      },
    });
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    expect(screen.getByText("2 de 8")).toBeInTheDocument();
    expect(screen.getByText(ROTEIRO[2]!.pergunta)).toBeInTheDocument();
    expect(entrada().value).toBe("De R$ 3 mil a R$ 40 mil");
    // a retomada não apaga o rascunho guardado
    expect(lerEstadoOnboarding().conversa.rascunho).toEqual({
      campo: P[2],
      texto: "De R$ 3 mil a R$ 40 mil",
    });
  });

  it("o rascunho de outra pergunta não entra na caixa (e sai do estado)", async () => {
    gravarEstadoOnboarding({
      ...ESTADO_INICIAL,
      etapa: "conversa",
      conversa: {
        respostas: { [P[0]!]: "Loja de móveis", [P[1]!]: "Famílias reformando" },
        confirmado: false,
        rascunho: { campo: P[1]!, texto: "texto velho da pergunta 2" },
      },
    });
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    expect(entrada().value).toBe("");
    expect(lerEstadoOnboarding().conversa.rascunho).toBeUndefined();
  });
});
