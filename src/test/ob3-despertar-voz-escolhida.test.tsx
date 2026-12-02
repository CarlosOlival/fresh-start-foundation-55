import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// O despertar de quem já tem a chave de voz (o ensaio de 30/11/2026): sem voz escolhida no banco
// (configuracao.voz_id vazio), a Voz ainda falta e o botão leva a ela, que abre com a chave aceita e
// a lista de vozes. Com a voz escolhida, segue direto para a conversa, como antes.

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
  medirNina: vi.fn(() => ({ x: 200, y: 150, tamanho: 144 })),
  rolarAteEMedir: vi.fn(() => Promise.resolve({ x: 200, y: 150, tamanho: 144 })),
  movimentoReduzido: () => true,
}));

import { EtapaDespertar } from "@/features/onboarding/despertar";
import {
  ESTADO_INICIAL,
  gravarEstadoOnboarding,
  lerEstadoOnboarding,
  limparEstadoOnboarding,
} from "@/features/onboarding/estado";
import {
  NADA_GRAVADO,
  ProvedorDadosOnboarding,
  criarDadosOnboardingMemoria,
  gravadoDasLeituras,
  type GravadoOnboarding,
} from "@/features/plataforma/dados/onboarding";

const GRAVADO: GravadoOnboarding = {
  ...NADA_GRAVADO,
  conexao: { gateway: "evolution", nome: "+55 11 90000-0000" },
  cerebro: { provedor: "anthropic", modelo: "modelo-x", ultimos4: "abcd" },
  voz: { ultimos4: "1234" },
  escuta: true,
};

function abrir(gravado: GravadoOnboarding) {
  const avancar = vi.fn();
  render(
    <ProvedorDadosOnboarding dados={criarDadosOnboardingMemoria({ gravado })}>
      <EtapaDespertar avancar={avancar} voltar={vi.fn()} />
    </ProvedorDadosOnboarding>,
  );
  return avancar;
}

async function passar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  limparEstadoOnboarding();
  gravarEstadoOnboarding({
    ...ESTADO_INICIAL,
    etapa: "despertar",
    cerebro: { provedor: "anthropic", modelo: "modelo-x", ultimos4: "abcd" },
    voz: { ultimos4: "1234", pulou: false },
  });
});
afterEach(() => {
  vi.useRealTimers();
  limparEstadoOnboarding();
  window.sessionStorage.clear();
});

describe("o despertar com a chave de voz", () => {
  it("sem voz escolhida no banco: o botão leva à Voz (avancar), sem pular a escolha", async () => {
    const avancar = abrir({ ...GRAVADO, vozEscolhida: false });
    await passar(100);
    expect(
      screen.getByText("Já consigo escutar áudios. Falta escolher a voz com que vou responder."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Escolher a voz/ }));
    expect(avancar).toHaveBeenCalledTimes(1);
    expect(lerEstadoOnboarding().etapa).toBe("despertar");
  });

  it("com a voz escolhida: segue direto para a conversa, como antes", async () => {
    const avancar = abrir({ ...GRAVADO, vozEscolhida: true });
    await passar(100);
    fireEvent.click(screen.getByRole("button", { name: /Conversar com a Ciranda/ }));
    expect(avancar).not.toHaveBeenCalled();
    expect(lerEstadoOnboarding().etapa).toBe("conversa");
  });

  it("sem saber da voz (configuração não lida, ou o modo de teste): segue como antes", async () => {
    const avancar = abrir(GRAVADO);
    await passar(100);
    fireEvent.click(screen.getByRole("button", { name: /Conversar com a Ciranda/ }));
    expect(avancar).not.toHaveBeenCalled();
    expect(lerEstadoOnboarding().etapa).toBe("conversa");
  });
});

describe("gravadoDasLeituras: a voz escolhida vem da configuração", () => {
  it("voz_id preenchido = escolhida; vazio = não; sem configuração, o campo não vem", () => {
    expect(gravadoDasLeituras(null, [], null, { voz_id: "v1" }).vozEscolhida).toBe(true);
    expect(gravadoDasLeituras(null, [], null, { voz_id: null }).vozEscolhida).toBe(false);
    expect(gravadoDasLeituras(null, [], null)).not.toHaveProperty("vozEscolhida");
  });
});
