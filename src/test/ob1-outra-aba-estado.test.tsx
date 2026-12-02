import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Onboarding } from "@/features/onboarding/Onboarding";
import {
  CHAVE_DONO_ONBOARDING,
  CHAVE_SESSION_STORAGE,
  ESTADO_INICIAL,
  abrirProgresso,
  chaveDaCopia,
  estadoParaRecomecar,
  gravarEstadoOnboarding,
  juntarComGravado,
  lerCopiaDoNavegador,
  lerEstadoOnboarding,
  limparEstadoOnboarding,
  sanearEstado,
  useOnboarding,
} from "@/features/onboarding/estado";
import {
  criarDadosOnboardingMemoria,
  type GravadoOnboarding,
} from "@/features/plataforma/dados/onboarding";

// O onboarding que continua em outra aba ou na aba reaberta (o ensaio de 30/11/2026): cada mudança
// que a pessoa faz na aba deixa uma cópia no navegador (localStorage, uma por conta), lida só quando a
// aba não tem estado. Antes, a aba nova voltava ao despertar, com a conversa do zero e, com a chave de
// voz, sem passar pela escolha da voz. As contas, as abas antigas e a sessão desconhecida estão no ob4.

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
// a casca com etapas de mentira (como o c1 e o mt4): só o título de cada uma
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
vi.mock("@/features/onboarding/cerebro", () => ({ EtapaCerebro: etapaFalsa("Cérebro") }));
vi.mock("@/features/onboarding/despertar", () => ({ EtapaDespertar: etapaFalsa("Ciranda") }));
vi.mock("@/features/onboarding/voz", () => ({ EtapaVoz: etapaFalsa("Voz") }));
vi.mock("@/features/onboarding/conversa", () => ({ EtapaConversa: etapaFalsa("Conversa") }));
vi.mock("@/features/onboarding/preparando", () => ({ EtapaPreparando: etapaFalsa("Preparo") }));

const GRAVADO: GravadoOnboarding = {
  conexao: { gateway: "evolution", nome: "+55 11 90000-0000" },
  cerebro: { provedor: "openai", modelo: "gpt-teste", ultimos4: "abcd" },
  voz: null,
  escuta: false,
  contexto: null,
};

/** A cópia da u1, a conta da sessão destes testes. */
const copia = () => window.localStorage.getItem(chaveDaCopia("u1"));
const estadoDaCopia = () => JSON.parse(copia() ?? "null");
/** Uma cópia escrita à mão (como outra aba da u1 deixaria). */
const copiaAtual = (estado: object) =>
  window.localStorage.setItem(chaveDaCopia("u1"), JSON.stringify(estado));
/** Uma aba nova: a sessionStorage vazia, o localStorage (a cópia) como a outra aba deixou. */
const abaNova = () => window.sessionStorage.clear();
/** A pessoa age na página (uma tecla): só depois disso as mudanças vão para a cópia. */
const agir = () => fireEvent.keyDown(document.body, { key: "Shift" });

beforeEach(() => {
  limparEstadoOnboarding();
  // a u1 entrou nesta aba, a página abriu o onboarding (como a casca faz antes de montar a primeira
  // etapa) e a pessoa já agiu nela
  window.sessionStorage.setItem(CHAVE_DONO_ONBOARDING, "u1");
  abrirProgresso("u1");
  agir();
  auth.signOut.mockReset();
});
afterEach(() => {
  window.sessionStorage.clear();
  for (const conta of ["u1", "u2"]) window.localStorage.removeItem(chaveDaCopia(conta));
});

describe("a cópia do estado no navegador", () => {
  it("cada mudança deixa a cópia, com a mesma lista branca da aba (nenhum segredo)", () => {
    gravarEstadoOnboarding(
      sanearEstado({
        ...ESTADO_INICIAL,
        etapa: "conversa",
        cerebro: {
          provedor: "openai",
          modelo: "gpt-teste",
          ultimos4: "sk-proj-abcdefgh1234",
          chave: "sk-proj-abcdefgh1234",
        },
        conversa: { respostas: { preco: "R$ 100" }, confirmado: false },
      }),
    );
    expect(estadoDaCopia()).toEqual(
      JSON.parse(window.sessionStorage.getItem(CHAVE_SESSION_STORAGE)!),
    );
    expect(copia()).not.toContain("sk-proj");
    expect(lerCopiaDoNavegador("u1")).toMatchObject({
      etapa: "conversa",
      conversa: { respostas: { preco: "R$ 100" } },
    });
  });

  it("só a ação da pessoa grava a cópia: abrir a página zera; uma tecla, um toque ou um clique liberam", () => {
    // abrir (ou recarregar): o que a abertura e as etapas gravam sozinhas fica só na aba
    abrirProgresso("u1");
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "voz" });
    expect(lerEstadoOnboarding().etapa).toBe("voz");
    expect(copia()).toBeNull();
    // o foco (a casca leva o foco ao título) não conta
    fireEvent.focus(document.body);
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "cerebro" });
    expect(copia()).toBeNull();

    const entradas = [
      () => fireEvent.keyDown(document.body, { key: "a" }),
      () => fireEvent.pointerDown(document.body),
      () => fireEvent.click(document.body),
    ];
    const etapas = ["despertar", "conversa", "preparando"] as const;
    entradas.forEach((entrada, i) => {
      abrirProgresso("u1");
      window.localStorage.removeItem(chaveDaCopia("u1"));
      entrada();
      gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: etapas[i]! });
      expect(estadoDaCopia()).toMatchObject({ etapa: etapas[i] });
    });
  });

  it("o onboarding concluído não fica no navegador, e o limpar (Sair, outra conta) apaga a cópia", () => {
    const { result } = renderHook(() => useOnboarding());
    act(() => result.current.irPara("preparando"));
    expect(copia()).not.toBeNull();
    act(() => result.current.concluir());
    expect(copia()).toBeNull();
    // uma cópia velha de um onboarding concluído também não vale
    copiaAtual({ etapa: "conversa", concluidoEm: "2026-11-30T10:00:00Z" });
    expect(lerCopiaDoNavegador("u1")).toBeNull();
    window.localStorage.removeItem(chaveDaCopia("u1"));

    // enquanto concluído (a aba guarda o concluidoEm), nenhuma gravação volta a criar a cópia
    act(() => result.current.irPara("conversa"));
    expect(copia()).toBeNull();

    // o recomeçar (o Sair) fecha o onboarding desta página: só depois de abrir de novo ela grava
    act(() => result.current.recomecar());
    act(() => result.current.irPara("conversa"));
    expect(copia()).toBeNull();
    act(() => void abrirProgresso("u1"));
    agir();
    act(() => result.current.irPara("voz"));
    expect(copia()).not.toBeNull();
    act(() => result.current.recomecar());
    expect(copia()).toBeNull();
  });

  it("sem localStorage (bloqueado), a aba segue gravando e nada quebra", () => {
    const original = Storage.prototype.setItem;
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      k: string,
      v: string,
    ) {
      if (this === window.localStorage) throw new Error("bloqueado");
      original.call(this, k, v);
    });
    try {
      gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "voz" });
      expect(lerEstadoOnboarding().etapa).toBe("voz");
      expect(window.sessionStorage.getItem(CHAVE_SESSION_STORAGE)).not.toBeNull();
      expect(copia()).toBeNull();
    } finally {
      setItem.mockRestore();
    }
  });

  it("estadoParaRecomecar: a aba vale sobre a cópia; sem aba, a cópia; sem nenhuma, o inicial", () => {
    expect(estadoParaRecomecar()).toEqual({ estado: ESTADO_INICIAL, temAba: false });

    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "voz" });
    abaNova();
    expect(estadoParaRecomecar()).toMatchObject({ temAba: true, estado: { etapa: "voz" } });

    // a aba tem estado próprio: a cópia (de outra aba) não entra
    window.sessionStorage.setItem(CHAVE_SESSION_STORAGE, JSON.stringify({ etapa: "cerebro" }));
    copiaAtual({ etapa: "conversa" });
    expect(estadoParaRecomecar()).toMatchObject({ temAba: true, estado: { etapa: "cerebro" } });

    // cópia ilegível ou de um onboarding concluído: como se não houvesse
    abaNova();
    for (const bruto of [
      "{não é json",
      JSON.stringify({ etapa: "conversa", concluidoEm: "2026-11-30T10:00:00Z" }),
    ]) {
      window.localStorage.setItem(chaveDaCopia("u1"), bruto);
      expect(estadoParaRecomecar()).toEqual({ estado: ESTADO_INICIAL, temAba: false });
    }
    // a cópia de outra conta nunca entra
    window.localStorage.removeItem(chaveDaCopia("u1"));
    window.localStorage.setItem(chaveDaCopia("u2"), JSON.stringify({ etapa: "conversa" }));
    expect(estadoParaRecomecar()).toEqual({ estado: ESTADO_INICIAL, temAba: false });
    // e a página que não sabe a conta (a sessão não foi lida) não lê cópia nenhuma
    copiaAtual({ etapa: "conversa" });
    abrirProgresso(null);
    expect(estadoParaRecomecar()).toEqual({ estado: ESTADO_INICIAL, temAba: false });
  });
});

describe("o rascunho da caixa da conversa", () => {
  it("guarda o texto da pergunta da vez, troca de pergunta e sai quando a resposta é enviada", () => {
    const { result } = renderHook(() => useOnboarding());
    act(() => result.current.definirRascunho("empresa_oferta", "Loja de mó"));
    expect(lerEstadoOnboarding().conversa.rascunho).toEqual({
      campo: "empresa_oferta",
      texto: "Loja de mó",
    });
    expect(lerCopiaDoNavegador("u1")?.conversa.rascunho).toEqual({
      campo: "empresa_oferta",
      texto: "Loja de mó",
    });

    act(() => result.current.responder("empresa_oferta", "Loja de móveis"));
    expect(lerEstadoOnboarding().conversa.rascunho).toBeUndefined();
    expect(lerEstadoOnboarding().conversa.respostas.empresa_oferta).toBe("Loja de móveis");

    // responder outra pergunta não apaga o rascunho desta
    act(() => result.current.definirRascunho("cliente_ideal", "Famílias"));
    act(() => result.current.responder("preco", "R$ 100"));
    expect(lerEstadoOnboarding().conversa.rascunho).toEqual({
      campo: "cliente_ideal",
      texto: "Famílias",
    });

    // caixa vazia: o rascunho sai
    act(() => result.current.definirRascunho("cliente_ideal", "   "));
    expect(lerEstadoOnboarding().conversa.rascunho).toBeUndefined();
  });

  it("o rascunho é saneado: campo do roteiro, texto não vazio e cortado no limite da resposta", () => {
    const longo = "a".repeat(2500);
    expect(
      sanearEstado({ conversa: { rascunho: { campo: "preco", texto: longo } } }).conversa.rascunho
        ?.texto,
    ).toHaveLength(2000);
    expect(
      sanearEstado({ conversa: { rascunho: { campo: "senha", texto: "x" } } }).conversa,
    ).not.toHaveProperty("rascunho");
    expect(
      sanearEstado({ conversa: { rascunho: { campo: "preco", texto: "  " } } }).conversa,
    ).not.toHaveProperty("rascunho");
    expect(sanearEstado({ conversa: { rascunho: "texto solto" } }).conversa).not.toHaveProperty(
      "rascunho",
    );
  });

  it("juntarComGravado: sem Contexto no banco, o rascunho fica; com o Contexto, sai", () => {
    const aba = {
      ...ESTADO_INICIAL,
      etapa: "conversa" as const,
      conversa: {
        respostas: { empresa_oferta: "Loja" },
        confirmado: false,
        rascunho: { campo: "cliente_ideal" as const, texto: "Famílias" },
      },
    };
    expect(juntarComGravado(aba, true, GRAVADO).conversa).toEqual(aba.conversa);
    const respostas = {
      empresa_oferta: "Loja",
      cliente_ideal: "a",
      preco: "b",
      diferenciais: "c",
      objecoes: "d",
      quando_passar_humano: "e",
      tom_voz: "f",
      horario: "g",
    };
    expect(
      juntarComGravado(aba, true, { ...GRAVADO, contexto: { id: 2, respostas } }).conversa,
    ).toEqual({
      respostas,
      confirmado: true,
    });
  });
});

describe("o onboarding aberto numa aba nova (o ensaio de 30/11/2026)", () => {
  const abrir = (gravado: GravadoOnboarding = GRAVADO) =>
    render(
      <Onboarding
        aoConcluir={vi.fn()}
        dados={criarDadosOnboardingMemoria({ gravado })}
        dono="u1"
      />,
    );

  it("no meio da conversa: a aba nova continua na Conversa, com as respostas e o rascunho", async () => {
    gravarEstadoOnboarding({
      ...ESTADO_INICIAL,
      etapa: "conversa",
      conversa: {
        respostas: { empresa_oferta: "Loja", cliente_ideal: "Famílias" },
        confirmado: false,
        rascunho: { campo: "preco", texto: "De R$ 3 mil" },
      },
    });
    abaNova();
    abrir();
    expect(await screen.findByRole("heading", { level: 1, name: "Conversa" })).toBeInTheDocument();
    expect(lerEstadoOnboarding().conversa).toEqual({
      respostas: { empresa_oferta: "Loja", cliente_ideal: "Famílias" },
      confirmado: false,
      rascunho: { campo: "preco", texto: "De R$ 3 mil" },
    });
  });

  it("na Voz, com a chave aceita: a aba nova continua na Voz (não pula a escolha da voz)", async () => {
    gravarEstadoOnboarding({
      ...ESTADO_INICIAL,
      etapa: "voz",
      voz: { ultimos4: "1234", pulou: false },
    });
    abaNova();
    abrir({ ...GRAVADO, voz: { ultimos4: "1234" } });
    expect(await screen.findByRole("heading", { level: 1, name: "Voz" })).toBeInTheDocument();
    expect(lerEstadoOnboarding().voz).toEqual({ ultimos4: "1234", pulou: false });
  });

  it("o banco ainda vale sobre a cópia: a conexão que caiu leva de volta ao WhatsApp", async () => {
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "conversa" });
    abaNova();
    abrir({ ...GRAVADO, conexao: null });
    expect(await screen.findByRole("heading", { level: 1, name: "WhatsApp" })).toBeInTheDocument();
  });

  it("sem cópia (outro navegador, ou depois do Sair): recomeça pelo despertar, como antes", async () => {
    abrir();
    expect(await screen.findByRole("heading", { level: 1, name: "Ciranda" })).toBeInTheDocument();
  });

  it("recarregar a mesma aba continua lendo a aba, mesmo com outra aba mais adiante", async () => {
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "voz" });
    copiaAtual({ ...ESTADO_INICIAL, etapa: "conversa" });
    abrir();
    expect(await screen.findByRole("heading", { level: 1, name: "Voz" })).toBeInTheDocument();
    await waitFor(() => expect(lerEstadoOnboarding().etapa).toBe("voz"));
    // e não passa por cima da cópia da outra aba (o S3 da revisão, no ob4)
    expect(estadoDaCopia()).toMatchObject({ etapa: "conversa" });
  });
});
