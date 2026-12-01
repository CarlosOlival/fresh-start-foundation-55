import { act, cleanup, renderHook } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ESPERA_RETORNOS_MS, useEsperaDosRetornos } from "@/features/plataforma/dados/retornos";

// O teto da espera pelos retornos (a leitura lenta não esconde a conversa): o prazo é da leitura pendente.
describe("useEsperaDosRetornos", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const usar = (inicial: { carregando: boolean; id: string | undefined }, embrulho?: (p: { children: ReactNode }) => ReactNode) =>
    renderHook(({ carregando, id }: { carregando: boolean; id: string | undefined }) => useEsperaDosRetornos(carregando, id), {
      initialProps: inicial,
      ...(embrulho ? { wrapper: embrulho as never } : {}),
    });
  const passar = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it.each([
    ["sem StrictMode", undefined],
    ["com StrictMode", ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>],
  ] as const)("espera até o teto e solta (%s)", (_nome, embrulho) => {
    const h = usar({ carregando: true, id: "a" }, embrulho);
    expect(h.result.current).toBe(true);
    passar(ESPERA_RETORNOS_MS - 1);
    expect(h.result.current).toBe(true);
    passar(1);
    expect(h.result.current).toBe(false);
  });

  it("a leitura que termina solta na hora; sem conversa, não espera", () => {
    const h = usar({ carregando: true, id: "a" });
    h.rerender({ carregando: false, id: "a" });
    expect(h.result.current).toBe(false);
    expect(usar({ carregando: true, id: undefined }).result.current).toBe(false);
  });

  it("outra conversa, a volta à mesma e uma nova leitura começam outro prazo", () => {
    const h = usar({ carregando: true, id: "a" });
    passar(ESPERA_RETORNOS_MS);
    expect(h.result.current).toBe(false);
    h.rerender({ carregando: true, id: "b" });
    expect(h.result.current).toBe(true);
    passar(ESPERA_RETORNOS_MS);
    expect(h.result.current).toBe(false);
    h.rerender({ carregando: true, id: "a" });
    expect(h.result.current).toBe(true);
    passar(ESPERA_RETORNOS_MS);
    expect(h.result.current).toBe(false);
    h.rerender({ carregando: false, id: "a" });
    h.rerender({ carregando: true, id: "a" });
    expect(h.result.current).toBe(true);
  });
});
