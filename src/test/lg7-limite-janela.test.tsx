import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BlocoLimite } from "@/features/plataforma/ligacoes/LimiteMeta";
import { BLOCO_LIMITE } from "@/features/plataforma/ligacoes/verificacao";

// O bloco do limite sozinho, com movimento normal (o lg1 simula movimento reduzido em tudo): a peça
// do seletor vai para o lado escolhido, e a janela do clipe sai com animação antes de desmontar.

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function andar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("O bloco do limite com movimento", () => {
  it("o seletor marca o lado escolhido, e a janela do clipe sai com animação e devolve o foco", async () => {
    render(<BlocoLimite valor="TIER_250" />);
    const opcoes = screen
      .getByRole("group", { name: BLOCO_LIMITE.pergunta })
      .querySelector<HTMLElement>("[class*='opcoes']")!;
    expect(opcoes).not.toHaveAttribute("data-caso");
    fireEvent.click(screen.getByRole("radio", { name: BLOCO_LIMITE.casos.verificada.opcao }));
    expect(opcoes).toHaveAttribute("data-caso", "verificada");
    // os passos entram em cascata: cada um sabe a sua posição
    const passos = screen.getByRole("list", { name: "Passos para liberar" });
    expect(passos.querySelectorAll("li")[1]!.style.getPropertyValue("--i")).toBe("1");
    const ver = screen.getAllByRole("button", { name: "Ver onde clicar" })[2]!;
    fireEvent.click(ver);
    const janela = screen.getByRole("dialog");
    fireEvent.keyDown(janela, { key: "Escape" });
    // a saída anima: a janela ainda está lá, marcada; some depois dela (aqui, pelo tempo-limite)
    expect(janela.parentElement).toHaveAttribute("data-saindo");
    expect(screen.getByRole("dialog")).toBe(janela);
    await andar(300);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(ver).toHaveFocus();
  });
});
