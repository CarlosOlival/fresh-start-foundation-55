import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Onboarding } from "@/features/onboarding/Onboarding";
import {
  ESTADO_INICIAL,
  gravarEstadoOnboarding,
  juntarComGravado,
  lerEstadoOnboarding,
  limparEstadoOnboarding,
  sanearEstado,
} from "@/features/onboarding/estado";
import type { ResultadoModoTeste } from "@/features/plataforma/comum/modoTeste";
import { CHAVES, RAIZ_MODO_TESTE } from "@/features/plataforma/dados/chaves";
import {
  criarAcoesOnboardingBanco,
  criarDadosOnboardingMemoria,
  type DadosOnboarding,
  type GravadoOnboarding,
} from "@/features/plataforma/dados/onboarding";
import { criarClienteFalso } from "@/features/plataforma/dados/testes/clienteFalso";

// O "Começar em modo teste" no fim do onboarding (spec, seção 12): marcado, o
// modo teste liga antes do concluir_onboarding, nessa ordem; sem ele ligado, nada conclui.

const auth = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth } }));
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
// a casca com etapas de mentira (como o c1): a última conclui
const etapaFalsa = vi.hoisted(() => (titulo: string, ultima = false) => {
  return function EtapaFalsa({ avancar }: { avancar: () => void }) {
    return (
      <section>
        <h1 tabIndex={-1}>{titulo}</h1>
        <button type="button" onClick={avancar}>
          {ultima ? "Ir para a plataforma" : "Avançar"}
        </button>
      </section>
    );
  };
});
vi.mock("@/features/onboarding/conexao", () => ({ EtapaConexao: etapaFalsa("WhatsApp") }));
vi.mock("@/features/onboarding/cerebro", () => ({ EtapaCerebro: etapaFalsa("Cérebro") }));
vi.mock("@/features/onboarding/despertar", () => ({ EtapaDespertar: etapaFalsa("Ciranda") }));
vi.mock("@/features/onboarding/voz", () => ({ EtapaVoz: etapaFalsa("Voz") }));
vi.mock("@/features/onboarding/conversa", () => ({ EtapaConversa: etapaFalsa("Conversa") }));
vi.mock("@/features/onboarding/preparando", () => ({
  EtapaPreparando: etapaFalsa("Preparo", true),
}));

const TUDO_GRAVADO: GravadoOnboarding = {
  conexao: { gateway: "zapi", nome: "+55 11 90000-0000" },
  cerebro: { provedor: "openai", modelo: "gpt-teste", ultimos4: "abcd" },
  voz: null,
  escuta: false,
  contexto: {
    id: 3,
    respostas: {
      empresa_oferta: "Loja Teste",
      cliente_ideal: "a",
      preco: "b",
      diferenciais: "c",
      objecoes: "d",
      quando_passar_humano: "e",
      tom_voz: "f",
      horario: "g",
    },
  },
};

/** As duas ações do fim, com a ordem em que foram chamadas. */
function fim(ligar: ResultadoModoTeste[] = [{ ok: true }]) {
  const ordem: string[] = [];
  const ligarModoTeste = vi.fn<DadosOnboarding["ligarModoTeste"]>(async () => {
    ordem.push("ligar");
    return ligar.length > 1 ? ligar.shift()! : ligar[0]!;
  });
  const concluir = vi.fn<DadosOnboarding["concluir"]>(async () => {
    ordem.push("concluir");
    return { ok: true, valor: "2026-11-30T10:00:00.000Z" };
  });
  const dados = criarDadosOnboardingMemoria({ gravado: TUDO_GRAVADO, ligarModoTeste, concluir });
  return { ordem, ligarModoTeste, concluir, dados };
}

const noPreparo = (modoTeste: boolean) =>
  gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "preparando", modoTeste });

beforeEach(() => {
  limparEstadoOnboarding();
  auth.signOut.mockReset();
});
afterEach(() => window.sessionStorage.clear());

describe("o fim do onboarding com o Começar em modo teste", () => {
  it("marcado: liga o modo teste antes de concluir, nessa ordem, e só então vai para a plataforma", async () => {
    noPreparo(true);
    const f = fim();
    const aoConcluir = vi.fn();
    render(<Onboarding aoConcluir={aoConcluir} dados={f.dados} />);
    fireEvent.click(screen.getByRole("button", { name: "Ir para a plataforma" }));
    await waitFor(() => expect(aoConcluir).toHaveBeenCalledTimes(1));
    expect(f.ordem).toEqual(["ligar", "concluir"]);
  });

  it("desmarcado: como hoje, só o concluir", async () => {
    noPreparo(false);
    const f = fim();
    const aoConcluir = vi.fn();
    render(<Onboarding aoConcluir={aoConcluir} dados={f.dados} />);
    fireEvent.click(screen.getByRole("button", { name: "Ir para a plataforma" }));
    await waitFor(() => expect(aoConcluir).toHaveBeenCalledTimes(1));
    expect(f.ordem).toEqual(["concluir"]);
    expect(f.ligarModoTeste).not.toHaveBeenCalled();
  });

  it("a ligação falha: não conclui, mostra o erro, e o Tentar de novo liga e conclui", async () => {
    noPreparo(true);
    const f = fim([{ ok: false, erro: "modo_teste_incompleto" }, { ok: true }]);
    const aoConcluir = vi.fn();
    render(<Onboarding aoConcluir={aoConcluir} dados={f.dados} />);
    fireEvent.click(screen.getByRole("button", { name: "Ir para a plataforma" }));
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("Não deu para ligar o modo teste");
    expect(alerta).toHaveTextContent("O modo teste ainda não está pronto neste banco.");
    expect(alerta).toHaveTextContent("O onboarding ainda não foi concluído.");
    expect(f.concluir).not.toHaveBeenCalled();
    expect(aoConcluir).not.toHaveBeenCalled();
    expect(lerEstadoOnboarding().concluidoEm).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(aoConcluir).toHaveBeenCalledTimes(1));
    expect(f.ordem).toEqual(["ligar", "ligar", "concluir"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a ligação falha: o Concluir sem o modo teste desmarca e conclui como hoje", async () => {
    noPreparo(true);
    const f = fim([{ ok: false, erro: "falha" }]);
    const aoConcluir = vi.fn();
    render(<Onboarding aoConcluir={aoConcluir} dados={f.dados} />);
    fireEvent.click(screen.getByRole("button", { name: "Ir para a plataforma" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não deu para salvar agora. Verifique a internet e tente de novo.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Concluir sem o modo teste" }));
    await waitFor(() => expect(aoConcluir).toHaveBeenCalledTimes(1));
    expect(f.ordem).toEqual(["ligar", "concluir"]);
    expect(lerEstadoOnboarding().modoTeste).toBe(false);
  });

  it("nunca conclui achando que ligou: a ligação que não responde segura o concluir", async () => {
    noPreparo(true);
    let responder: (r: ResultadoModoTeste) => void = () => {};
    const concluir = vi.fn<DadosOnboarding["concluir"]>(async () => ({
      ok: true,
      valor: "2026-11-30T10:00:00.000Z",
    }));
    const dados = criarDadosOnboardingMemoria({
      gravado: TUDO_GRAVADO,
      ligarModoTeste: () => new Promise((r) => (responder = r)),
      concluir,
    });
    const aoConcluir = vi.fn();
    render(<Onboarding aoConcluir={aoConcluir} dados={dados} />);
    fireEvent.click(screen.getByRole("button", { name: "Ir para a plataforma" }));
    // um segundo toque no fim não dispara outra ligação nem o concluir
    fireEvent.click(screen.getByRole("button", { name: "Ir para a plataforma" }));
    await act(async () => {});
    expect(concluir).not.toHaveBeenCalled();
    await act(async () => responder({ ok: true }));
    await waitFor(() => expect(aoConcluir).toHaveBeenCalledTimes(1));
    expect(concluir).toHaveBeenCalledTimes(1);
  });
});

describe("a escolha na aba", () => {
  it("nasce desmarcada; só true marca; a junção com o banco a mantém só com estado na aba", () => {
    expect(ESTADO_INICIAL.modoTeste).toBe(false);
    expect(sanearEstado({}).modoTeste).toBe(false);
    expect(sanearEstado({ modoTeste: "sim" }).modoTeste).toBe(false);
    expect(sanearEstado({ modoTeste: true }).modoTeste).toBe(true);
    const aba = { ...ESTADO_INICIAL, etapa: "conversa" as const, modoTeste: true };
    expect(juntarComGravado(aba, true, TUDO_GRAVADO).modoTeste).toBe(true);
    expect(juntarComGravado(aba, false, TUDO_GRAVADO).modoTeste).toBe(false);
  });
});

describe("ligarModoTeste no banco", () => {
  function deps(cliente: ReturnType<typeof criarClienteFalso>["cliente"]) {
    const queryClient = new QueryClient();
    const invalidar = vi.spyOn(queryClient, "invalidateQueries");
    const acoes = criarAcoesOnboardingBanco({
      cliente,
      queryClient,
      base: () => null,
      aoGravarContexto: vi.fn(),
    });
    return { acoes, invalidar };
  }

  it("chama a modo_teste_definir(true) e relê o modo teste (o indicador e o cartão)", async () => {
    const f = criarClienteFalso({ rpc: () => ({ data: null, error: null }) });
    const { acoes, invalidar } = deps(f.cliente);
    expect(await acoes.ligarModoTeste()).toEqual({ ok: true });
    expect(f.rpcs).toEqual([{ nome: "modo_teste_definir", args: { p_ligado: true } }]);
    expect(invalidar).toHaveBeenCalledWith({ queryKey: RAIZ_MODO_TESTE });
    expect(RAIZ_MODO_TESTE).toEqual([...CHAVES.configuracao, "modo-teste"]);
  });

  it("as recusas viram o erro do modo teste, sem lançar", async () => {
    for (const [erro, esperado] of [
      [{ code: "P0001", message: "modo_teste_incompleto" }, "modo_teste_incompleto"],
      [{ code: "P0001", message: "sem_acesso" }, "sem_acesso"],
      [{ code: "08006", message: "conexao" }, "falha"],
    ] as const) {
      const f = criarClienteFalso({ rpc: () => ({ data: null, error: erro }) });
      expect(await deps(f.cliente).acoes.ligarModoTeste()).toMatchObject({
        ok: false,
        erro: esperado,
      });
    }
    const rede = criarClienteFalso({
      rpc: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    expect(await deps(rede.cliente).acoes.ligarModoTeste()).toMatchObject({
      ok: false,
      erro: "falha",
    });
  });
});
