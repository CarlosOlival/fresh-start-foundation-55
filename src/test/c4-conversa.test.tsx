import { act, fireEvent, render as renderRTL, screen, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProvedorDadosOnboarding, criarDadosOnboardingMemoria, type DadosOnboarding } from "@/features/plataforma/dados/onboarding";

// C8: o "Pode montar" grava o Contexto pela camada de dados do onboarding (aqui, sem banco).
const salvarContexto = vi.fn<DadosOnboarding["salvarContexto"]>();
function render(ui: ReactElement) {
  const dados = criarDadosOnboardingMemoria({ salvarContexto });
  const wrapper = ({ children }: { children: ReactNode }) => <ProvedorDadosOnboarding dados={dados}>{children}</ProvedorDadosOnboarding>;
  return renderRTL(ui, { wrapper });
}
/** Deixa a gravação do Contexto (uma promessa) terminar. */
const gravou = () => act(async () => {});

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
  AVISO_SUGESTAO_NAO_CABE,
  DICA_MODO_TESTE,
  LIMITE_RESPOSTA_CHAT,
  ROTULO_MODO_TESTE,
} from "@/features/onboarding/conversa/EtapaConversa";
import { FALA_EDITAR, retomarConversa } from "@/features/onboarding/conversa/historico";
import { medirNina, rolarAteEMedir } from "@/components/nina/VooNina";
import {
  CAMPOS_CONTEXTO,
  ESTADO_INICIAL,
  gravarEstadoOnboarding,
  lerEstadoOnboarding,
  limparEstadoOnboarding,
} from "@/features/onboarding/estado";
import { INTRO, PERGUNTA_FINAL, RESUMO_ABRE, ROTEIRO } from "@/features/onboarding/roteiro";
import { CONSULTA_TOQUE } from "@/lib/teclado";

// Avança em passos de 20 ms, cada um no seu act: o React pinta entre um passo e outro, como no navegador.
async function passar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(20, ms - feito));
    });
  }
}

const RESPOSTAS_TESTE = ROTEIRO.map((p, i) => `Resposta de teste ${i + 1} para ${p.rotulo}`);

function gravarRespostas(n: number) {
  const respostas: Record<string, string> = {};
  ROTEIRO.slice(0, n).forEach((p, i) => (respostas[p.campo] = RESPOSTAS_TESTE[i]!));
  gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "conversa", conversa: { respostas, confirmado: false } });
}

const entrada = () => screen.getByRole("textbox", { name: "Sua resposta para a Ciranda" });

beforeEach(() => {
  vi.useFakeTimers();
  limparEstadoOnboarding();
  voo.ativo = false;
  vi.clearAllMocks();
  salvarContexto.mockReset();
  salvarContexto.mockResolvedValue({ ok: true, valor: { id: 7, numero: 1 } });
});
afterEach(() => {
  vi.useRealTimers();
  window.sessionStorage.clear();
});

describe("roteiro da conversa", () => {
  it("8 respostas digitadas preenchem os 8 campos e terminam no resumo com o botão de montar", async () => {
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 1, name: "Conversa com a Ciranda" })).toBeInTheDocument();
    await passar(20000);
    expect(screen.getByText(INTRO[0]!)).toBeInTheDocument();
    expect(screen.getByText(ROTEIRO[0]!.pergunta)).toBeInTheDocument();
    expect(screen.getByText("Pergunta 1 de 8")).toBeInTheDocument();

    for (let i = 0; i < ROTEIRO.length; i++) {
      fireEvent.change(entrada(), { target: { value: RESPOSTAS_TESTE[i] } });
      fireEvent.keyDown(entrada(), { key: "Enter" });
      expect(lerEstadoOnboarding().conversa.respostas[ROTEIRO[i]!.campo]).toBe(RESPOSTAS_TESTE[i]);
      await passar(20000);
      expect(screen.getByText(ROTEIRO[i]!.reagir(RESPOSTAS_TESTE[i]!))).toBeInTheDocument();
    }

    const respostas = lerEstadoOnboarding().conversa.respostas;
    expect(CAMPOS_CONTEXTO.every((c) => respostas[c])).toBe(true);
    expect(screen.getByText(RESUMO_ABRE)).toBeInTheDocument();
    expect(screen.getByText(FALA_EDITAR)).toBeInTheDocument();
    expect(screen.getByText(PERGUNTA_FINAL)).toBeInTheDocument();
    expect(screen.getByText("Meu jeito de trabalhar")).toBeInTheDocument();
    expect(screen.getByText("Conversa completa")).toBeInTheDocument();
    expect(screen.getByText("8 de 8")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pode montar/ })).toHaveFocus();
    expect(screen.queryByRole("textbox", { name: "Sua resposta para a Ciranda" })).toBeNull();
  });

  it("sem respostas de exemplo: nas 6 perguntas sem sugestão, a pessoa responde só pelo campo de texto", async () => {
    const { container } = render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    // Sugestão só no tom e no horário (decisão do dono do produto, 27/11/2026): são respostas reais,
    // que servem para qualquer empresa. Nas outras perguntas, nada de exemplo de empresa fictícia.
    const comSugestao = ["tom_voz", "horario"];
    for (let i = 0; i < ROTEIRO.length; i++) {
      const p = ROTEIRO[i]!;
      expect(screen.queryByText(/Respostas de exemplo|Casa Verde|empresa fictícia/)).toBeNull();
      expect(container.textContent).not.toMatch(/Casa Verde|fictícia/);
      const base = entrada().parentElement!.parentElement!;
      const botoes = within(base)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label") ?? b.textContent);
      if (comSugestao.includes(p.campo)) {
        expect(
          within(base).getByRole("group", {
            name: /Sugestões de instrução para a Ciranda/,
          }),
        ).toBeInTheDocument();
        expect(botoes).toEqual([...p.sugestoes!.map((x) => x.rotulo), "Enviar resposta"]);
      } else {
        // no pé do chat só fica o compositor: o campo e o botão de enviar
        expect(p.sugestoes).toBeUndefined();
        expect(within(base).queryByRole("group")).toBeNull();
        expect(botoes).toEqual(["Enviar resposta"]);
      }
      fireEvent.change(entrada(), { target: { value: RESPOSTAS_TESTE[i] } });
      fireEvent.keyDown(entrada(), { key: "Enter" });
      expect(lerEstadoOnboarding().conversa.respostas[p.campo]).toBe(RESPOSTAS_TESTE[i]);
      if (i === 0) {
        // enquanto a Ciranda fala, o envio fica bloqueado
        expect(screen.getByRole("button", { name: "Enviar resposta" })).toBeDisabled();
      }
      await passar(20000);
    }
  });

  it("clicar em Enviar resposta grava e o campo continua com o foco", async () => {
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    const enviar = screen.getByRole("button", { name: "Enviar resposta" });
    entrada().focus();
    fireEvent.change(entrada(), { target: { value: RESPOSTAS_TESTE[0] } });
    // o mousedown do botão é cancelado: o clique ou toque não tira o foco do campo
    expect(fireEvent.mouseDown(enviar)).toBe(false);
    // quem chegou pelo Tab: o foco está no botão, que fica desabilitado depois de enviar
    enviar.focus();
    fireEvent.click(enviar);
    expect(lerEstadoOnboarding().conversa.respostas[ROTEIRO[0]!.campo]).toBe(RESPOSTAS_TESTE[0]);
    expect(enviar).toBeDisabled();
    expect(entrada()).toHaveFocus();
    expect(entrada()).toHaveValue("");
    // depois da fala da Ciranda, a próxima resposta sai do mesmo campo, sem tocar nele de novo
    await passar(20000);
    expect(entrada()).toHaveFocus();
    fireEvent.change(entrada(), { target: { value: RESPOSTAS_TESTE[1] } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar resposta" }));
    expect(lerEstadoOnboarding().conversa.respostas[ROTEIRO[1]!.campo]).toBe(RESPOSTAS_TESTE[1]);
    expect(entrada()).toHaveFocus();
  });

  it("o campo da conversa não aceita mais do que o estado guarda", async () => {
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    expect(entrada()).toHaveAttribute("maxLength", String(LIMITE_RESPOSTA_CHAT));
  });

  it("não envia resposta vazia", async () => {
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    fireEvent.change(entrada(), { target: { value: "   " } });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(lerEstadoOnboarding().conversa.respostas).toEqual({});
  });

  it("ao recarregar no meio, retoma das respostas gravadas", async () => {
    gravarRespostas(3);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    expect(within(screen.getByRole("log")).getByText(RESPOSTAS_TESTE[2]!)).toBeInTheDocument();
    expect(screen.getByText("Pergunta 4 de 8")).toBeInTheDocument();
    expect(screen.getByText("3 de 8")).toBeInTheDocument();
    await passar(20000);
    expect(screen.getByText(ROTEIRO[3]!.pergunta)).toBeInTheDocument();
  });
});

describe("retomarConversa", () => {
  it("sem respostas, abre com a INTRO e a primeira pergunta", () => {
    const r = retomarConversa({});
    expect(r.mensagens).toEqual([]);
    expect(r.falar).toEqual([INTRO[0], INTRO[1], ROTEIRO[0]!.pergunta]);
  });

  it("com as 8 respostas, termina no resumo", () => {
    const todas = Object.fromEntries(ROTEIRO.map((p, i) => [p.campo, RESPOSTAS_TESTE[i]]));
    const r = retomarConversa(todas);
    expect(r.fim).toBe(true);
    expect(r.q).toBe(8);
    expect(r.mensagens.map((m) => m.de).slice(-4)).toEqual(["nina", "resumo", "nina", "nina"]);
    expect(r.mensagens.slice(-2).map((m) => m.texto)).toEqual([FALA_EDITAR, PERGUNTA_FINAL]);
    expect(r.falar).toEqual([]);
  });
});

const linhaResumo = (rotulo: string) =>
  within(screen.getByRole("log")).getByRole("button", { name: new RegExp(`^Alterar ${rotulo}`) });

describe("balões no formato do WhatsApp", () => {
  it("mensagens seguidas do mesmo autor formam um grupo: só a primeira tem a pontinha; sem horário", async () => {
    gravarRespostas(2);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    const msgs = Array.from(screen.getByRole("log").children) as HTMLElement[];
    // INTRO[0], INTRO[1], pergunta 1, resposta 1, reação 1, pergunta 2, resposta 2, reação 2
    expect(msgs.map((m) => m.dataset["de"])).toEqual(["nina", "nina", "nina", "eu", "nina", "nina", "eu", "nina"]);
    expect(msgs.map((m) => m.hasAttribute("data-turno"))).toEqual([true, false, false, true, true, false, true, true]);
    // cada fala é um balão
    for (const m of msgs) expect(m.firstElementChild?.className).toMatch(/bolha/);
    // sem horário e sem "vistos"
    expect(screen.getByRole("log").textContent).not.toMatch(/\d{1,2}:\d{2}|✓/);
  });

  it("o digitando também vem num balão, com a pontinha quando abre um grupo", async () => {
    gravarRespostas(1);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(500);
    const digitando = screen.getByText("A Ciranda está digitando").closest("[data-de]") as HTMLElement;
    expect(digitando.dataset["de"]).toBe("nina");
    // a última mensagem é a reação da Ciranda: o digitando continua o grupo dela, sem pontinha
    expect(digitando).not.toHaveAttribute("data-turno");
    expect(digitando.firstElementChild).toHaveAttribute("data-digitando");
  });
});

describe("editar no chat (fim da conversa)", () => {
  it("o painel O que eu já sei fica só leitura no fim: sem caixas de texto e sem Ajustar respostas", async () => {
    gravarRespostas(8);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    const painel = screen.getByRole("complementary", { name: "O que eu já sei" });
    expect(within(painel).queryAllByRole("textbox")).toHaveLength(0);
    expect(within(painel).queryAllByRole("button")).toHaveLength(0);
    expect(within(painel).queryByText(/Ajustar respostas|Fechar ajustes/)).toBeNull();
    expect(within(painel).getByText(RESPOSTAS_TESTE[0]!)).toBeInTheDocument();
    // o painel vem antes do chat no DOM (ordem do Tab igual à da tela no celular)
    const chat = document.getElementById("chat-painel")!;
    expect(painel.compareDocumentPosition(chat) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("clicar numa linha do resumo abre a caixa no chat; Enter salva e atualiza o painel", async () => {
    gravarRespostas(8);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    expect(screen.getByText(FALA_EDITAR)).toBeInTheDocument();
    const log = screen.getByRole("log");
    // as 8 linhas do resumo são botões
    expect(within(log).getAllByRole("button", { name: /^Alterar / })).toHaveLength(8);

    fireEvent.click(linhaResumo("Tom de voz"));
    const caixa = within(log).getByRole("textbox", { name: "Tom de voz" });
    expect(caixa).toHaveValue(RESPOSTAS_TESTE[ROTEIRO.findIndex((p) => p.campo === "tom_voz")]);
    await passar(60);
    expect(caixa).toHaveFocus();
    expect(within(log).getByRole("button", { name: "Salvar" })).toBeInTheDocument();
    expect(within(log).getByRole("button", { name: "Cancelar" })).toBeInTheDocument();

    // Shift+Enter quebra a linha: não salva
    fireEvent.change(caixa, { target: { value: "Leve e simpático" } });
    fireEvent.keyDown(caixa, { key: "Enter", shiftKey: true });
    expect(within(log).getByRole("textbox", { name: "Tom de voz" })).toBeInTheDocument();
    expect(lerEstadoOnboarding().conversa.respostas.tom_voz).not.toBe("Leve e simpático");

    fireEvent.keyDown(caixa, { key: "Enter" });
    expect(lerEstadoOnboarding().conversa.respostas.tom_voz).toBe("Leve e simpático");
    expect(within(log).queryByRole("textbox")).toBeNull();
    // o resumo e o painel mostram o valor novo
    expect(linhaResumo("Tom de voz")).toHaveTextContent("Leve e simpático");
    const painel = screen.getByRole("complementary", { name: "O que eu já sei" });
    expect(within(painel).getAllByText("Leve e simpático").length).toBeGreaterThan(0);
    await passar(60);
    expect(linhaResumo("Tom de voz")).toHaveFocus();
  });

  it("o botão Salvar grava sem os espaços das pontas", async () => {
    gravarRespostas(8);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    fireEvent.click(linhaResumo("Preço"));
    fireEvent.change(screen.getByRole("textbox", { name: "Preço" }), { target: { value: "  Valor de teste  " } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(lerEstadoOnboarding().conversa.respostas.preco).toBe("Valor de teste");
  });

  it("Cancelar e Esc fecham sem gravar", async () => {
    gravarRespostas(8);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    const antes = lerEstadoOnboarding().conversa.respostas.preco;

    fireEvent.click(linhaResumo("Preço"));
    fireEvent.change(screen.getByRole("textbox", { name: "Preço" }), { target: { value: "Outro valor" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("textbox", { name: "Preço" })).toBeNull();
    expect(lerEstadoOnboarding().conversa.respostas.preco).toBe(antes);
    await passar(60);
    expect(linhaResumo("Preço")).toHaveFocus();

    fireEvent.click(linhaResumo("Preço"));
    const caixa = screen.getByRole("textbox", { name: "Preço" });
    // ao reabrir, a caixa volta com o valor gravado, não com o rascunho cancelado
    expect(caixa).toHaveValue(antes);
    fireEvent.change(caixa, { target: { value: "Mais um valor" } });
    fireEvent.keyDown(caixa, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Preço" })).toBeNull();
    expect(lerEstadoOnboarding().conversa.respostas.preco).toBe(antes);
  });

  it("campo vazio não salva: a caixa continua aberta, com o erro", async () => {
    gravarRespostas(8);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    const antes = lerEstadoOnboarding().conversa.respostas.preco;
    fireEvent.click(linhaResumo("Preço"));
    const caixa = screen.getByRole("textbox", { name: "Preço" });
    fireEvent.change(caixa, { target: { value: "   " } });
    fireEvent.keyDown(caixa, { key: "Enter" });
    expect(caixa).toBeInTheDocument();
    expect(caixa).toHaveAttribute("aria-invalid", "true");
    expect(lerEstadoOnboarding().conversa.respostas.preco).toBe(antes);
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(lerEstadoOnboarding().conversa.respostas.preco).toBe(antes);
    // escrever de novo tira o erro
    fireEvent.change(caixa, { target: { value: "Valor" } });
    expect(caixa).not.toHaveAttribute("aria-invalid");
  });

  it("a caixa não aceita mais do que o estado guarda", async () => {
    gravarRespostas(8);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    fireEvent.click(linhaResumo("Tom de voz"));
    const caixa = screen.getByRole("textbox", { name: "Tom de voz" });
    fireEvent.change(caixa, { target: { value: "a".repeat(LIMITE_RESPOSTA_CHAT + 50) } });
    expect((caixa as HTMLTextAreaElement).value).toHaveLength(LIMITE_RESPOSTA_CHAT);
    fireEvent.keyDown(caixa, { key: "Enter" });
    expect(lerEstadoOnboarding().conversa.respostas.tom_voz).toHaveLength(LIMITE_RESPOSTA_CHAT);
  });

  it("as linhas do resumo só ficam clicáveis depois que a Ciranda termina de falar", async () => {
    gravarRespostas(7);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    fireEvent.change(entrada(), { target: { value: RESPOSTAS_TESTE[7] } });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    // espera o cartão do resumo aparecer, antes do fim das falas
    for (let i = 0; i < 400 && !screen.queryByText("Meu jeito de trabalhar"); i++) await passar(20);
    expect(screen.queryByText(PERGUNTA_FINAL)).toBeNull();
    expect(linhaResumo("Preço")).toBeDisabled();
    await passar(20000);
    expect(linhaResumo("Preço")).toBeEnabled();
  });

  it("Pode montar confirma o Contexto e segue para o preparo", async () => {
    gravarRespostas(8);
    const avancar = vi.fn();
    render(<EtapaConversa avancar={avancar} voltar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Pode montar/ }));
    // grava no banco antes de confirmar (contexto_salvar, origem onboarding)
    expect(lerEstadoOnboarding().conversa.confirmado).toBe(false);
    await gravou();
    expect(salvarContexto).toHaveBeenCalledTimes(1);
    expect(salvarContexto).toHaveBeenCalledWith(Object.fromEntries(ROTEIRO.map((p, i) => [p.campo, RESPOSTAS_TESTE[i]])));
    expect(lerEstadoOnboarding().conversa.confirmado).toBe(true);
    expect(avancar).not.toHaveBeenCalled();
    // a saída também traz o avatar para a vista antes de medir (decisão 5b)
    expect(rolarAteEMedir).toHaveBeenCalledWith("chat-avatar");
    await passar(520);
    expect(voo.pousar).toHaveBeenCalledWith(ponto, "carregando");
    expect(avancar).toHaveBeenCalledTimes(1);
  });

  it("o símbolo pousa no avatar medido na hora do pouso, não no da hora do clique", async () => {
    gravarRespostas(8);
    const avancar = vi.fn();
    render(<EtapaConversa avancar={avancar} voltar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Pode montar/ }));
    await passar(20);
    // a página rolou durante o recolhimento: o avatar está em outro lugar
    const depois = { x: 60, y: 300, tamanho: 40 };
    vi.mocked(medirNina).mockImplementation(() => depois);
    try {
      await passar(520);
      expect(voo.pousar).toHaveBeenCalledWith(depois, "carregando");
      expect(avancar).toHaveBeenCalledTimes(1);
    } finally {
      vi.mocked(medirNina).mockImplementation(() => ponto);
    }
  });

  it("com uma linha aberta em edição, Pode montar grava o texto novo antes de confirmar", async () => {
    gravarRespostas(8);
    const avancar = vi.fn();
    render(<EtapaConversa avancar={avancar} voltar={vi.fn()} />);
    fireEvent.click(linhaResumo("Preço"));
    fireEvent.change(screen.getByRole("textbox", { name: "Preço" }), { target: { value: "  Outro valor  " } });
    fireEvent.click(screen.getByRole("button", { name: /Pode montar/ }));
    await gravou();
    expect(salvarContexto.mock.calls[0]![0].preco).toBe("Outro valor");
    const conversa = lerEstadoOnboarding().conversa;
    expect(conversa.respostas.preco).toBe("Outro valor");
    expect(conversa.confirmado).toBe(true);
    await passar(520);
    expect(avancar).toHaveBeenCalledTimes(1);
  });

  it("com a linha em edição vazia, Pode montar não avança: a caixa fica aberta, com o erro e o foco", async () => {
    gravarRespostas(8);
    const avancar = vi.fn();
    render(<EtapaConversa avancar={avancar} voltar={vi.fn()} />);
    const antes = lerEstadoOnboarding().conversa.respostas.preco;
    fireEvent.click(linhaResumo("Preço"));
    fireEvent.change(screen.getByRole("textbox", { name: "Preço" }), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: /Pode montar/ }));
    const caixa = screen.getByRole("textbox", { name: "Preço" });
    expect(caixa).toHaveAttribute("aria-invalid", "true");
    await passar(600);
    expect(caixa).toHaveFocus();
    const conversa = lerEstadoOnboarding().conversa;
    expect(conversa.respostas.preco).toBe(antes);
    expect(conversa.confirmado).toBe(false);
    expect(avancar).not.toHaveBeenCalled();
    expect(voo.pousar).not.toHaveBeenCalled();
    expect(salvarContexto).not.toHaveBeenCalled();
  });

  it.each([
    ["limite_tamanho", "Uma das respostas passou de 2.000 letras. Encurte e tente de novo."],
    ["contexto_mudou", "Outra pessoa da equipe mudou o Contexto agora há pouco. Recarregue a página para ver o que mudou e monte de novo."],
    ["sem_acesso", "Sua conta não pode montar o Contexto. Só o admin da empresa faz esta etapa."],
    ["falha", "Não conseguimos guardar agora. Confira a sua internet e tente de novo."],
  ] as const)("o banco recusou (%s): não avança, mostra o texto certo e deixa tentar de novo", async (erro, texto) => {
    gravarRespostas(8);
    salvarContexto.mockResolvedValueOnce({ ok: false, erro });
    const avancar = vi.fn();
    render(<EtapaConversa avancar={avancar} voltar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Pode montar/ }));
    await gravou();
    expect(screen.getByRole("alert")).toHaveTextContent(texto);
    expect(lerEstadoOnboarding().conversa.confirmado).toBe(false);
    await passar(600);
    expect(avancar).not.toHaveBeenCalled();
    expect(voo.pousar).not.toHaveBeenCalled();
    const botao = screen.getByRole("button", { name: /Tentar de novo/ });
    expect(botao).toHaveFocus();
    // a segunda tentativa grava e segue
    fireEvent.click(botao);
    await gravou();
    expect(salvarContexto).toHaveBeenCalledTimes(2);
    expect(lerEstadoOnboarding().conversa.confirmado).toBe(true);
    await passar(520);
    expect(avancar).toHaveBeenCalledTimes(1);
  });

  it("enquanto grava, o botão fica ocupado e um 2º clique não grava de novo", async () => {
    gravarRespostas(8);
    let terminar: (r: { ok: true; valor: { id: number; numero: number } }) => void = () => {};
    salvarContexto.mockReturnValueOnce(new Promise((r) => (terminar = r)));
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Pode montar/ }));
    await gravou();
    const botao = screen.getByRole("button", { name: /Guardando/ });
    expect(botao).toBeDisabled();
    expect(botao).toHaveAttribute("aria-busy", "true");
    fireEvent.click(botao);
    expect(salvarContexto).toHaveBeenCalledTimes(1);
    await act(async () => terminar({ ok: true, valor: { id: 7, numero: 1 } }));
    expect(lerEstadoOnboarding().conversa.confirmado).toBe(true);
  });
});

/** Imita uma tela de toque (celular): a consulta de toque passa a casar. Devolve o desfazer. */
function comToque() {
  const original = window.matchMedia;
  window.matchMedia = ((q: string) => ({
    matches: q === CONSULTA_TOQUE,
    media: q,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}

const painelSaber = () => screen.getByRole("complementary", { name: "O que eu já sei" });

describe("caixa de várias linhas (a resposta longa quebra a linha, como em qualquer chat)", () => {
  it("é uma caixa de texto de várias linhas, com o mesmo nome, o limite e a dica do teclado", async () => {
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    expect(entrada().tagName).toBe("TEXTAREA");
    expect(entrada()).toHaveAttribute("rows", "1");
    expect(entrada()).toHaveAttribute("maxLength", String(LIMITE_RESPOSTA_CHAT));
    expect(entrada()).toHaveAccessibleDescription("Enter envia · Shift + Enter quebra a linha");
  });

  it("Shift+Enter, o Enter da composição de acentos (isComposing) e o keyCode 229 não enviam", async () => {
    gravarRespostas(3);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    fireEvent.change(entrada(), { target: { value: "Projeto em 3D" } });
    // Shift+Enter: o navegador quebra a linha (a tecla não é cancelada)
    expect(fireEvent.keyDown(entrada(), { key: "Enter", shiftKey: true })).toBe(true);
    // o Enter que confirma um acento: isComposing (Chrome, Firefox) ou keyCode 229 (Safari)
    expect(fireEvent.keyDown(entrada(), { key: "Enter", isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(entrada(), { key: "Enter", keyCode: 229 })).toBe(true);
    expect(lerEstadoOnboarding().conversa.respostas.diferenciais).toBeUndefined();
    expect(entrada()).toHaveValue("Projeto em 3D");
    // o Enter sozinho envia
    expect(fireEvent.keyDown(entrada(), { key: "Enter" })).toBe(false);
    expect(lerEstadoOnboarding().conversa.respostas.diferenciais).toBe("Projeto em 3D");
  });

  it("o botão não envia durante a composição de acentos (IME); depois dela, envia", async () => {
    gravarRespostas(3);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    const enviar = screen.getByRole("button", { name: "Enviar resposta" });
    fireEvent.compositionStart(entrada());
    fireEvent.change(entrada(), { target: { value: "Atendimento rápido e atenção" } });
    fireEvent.click(enviar);
    expect(lerEstadoOnboarding().conversa.respostas.diferenciais).toBeUndefined();
    expect(entrada()).toHaveValue("Atendimento rápido e atenção");
    fireEvent.compositionEnd(entrada());
    fireEvent.click(enviar);
    expect(lerEstadoOnboarding().conversa.respostas.diferenciais).toBe(
      "Atendimento rápido e atenção",
    );
  });

  it("no toque, o Enter quebra a linha (não envia) e quem envia é o botão; sem a dica do teclado", async () => {
    const desfazer = comToque();
    try {
      gravarRespostas(3);
      render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
      await passar(20000);
      expect(entrada()).not.toHaveAttribute("aria-describedby");
      expect(screen.queryByText(/Shift \+ Enter/)).toBeNull();
      fireEvent.change(entrada(), {
        target: { value: "Projeto em 3D\nMontagem própria" },
      });
      expect(fireEvent.keyDown(entrada(), { key: "Enter" })).toBe(true);
      expect(lerEstadoOnboarding().conversa.respostas.diferenciais).toBeUndefined();
      fireEvent.click(screen.getByRole("button", { name: "Enviar resposta" }));
      expect(lerEstadoOnboarding().conversa.respostas.diferenciais).toBe(
        "Projeto em 3D\nMontagem própria",
      );
    } finally {
      desfazer();
    }
  });

  it("grava só sem as pontas (e CRLF vira LF): as quebras de dentro ficam como a pessoa pôs", async () => {
    gravarRespostas(3);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    fireEvent.change(entrada(), {
      target: { value: "  \r\nProjeto em 3D\r\n\r\n\r\nMontagem própria  \n " },
    });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(lerEstadoOnboarding().conversa.respostas.diferenciais).toBe(
      "Projeto em 3D\n\n\nMontagem própria",
    );
  });

  it("a resposta com quebra aparece no balão como foi escrita e, no painel, numa linha só", async () => {
    gravarRespostas(3);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    fireEvent.change(entrada(), {
      target: { value: "Projeto em 3D\nMontagem própria" },
    });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    const balao = within(screen.getByRole("log"))
      .getAllByText((_, el) => el?.tagName === "P" && /Montagem própria/.test(el.textContent ?? ""))
      .at(-1)!;
    // o balão tem white-space: pre-line: a quebra aparece
    expect(balao.textContent).toBe("Você: Projeto em 3D\nMontagem própria");
    expect(
      within(painelSaber()).getAllByText("Projeto em 3D · Montagem própria").length,
    ).toBeGreaterThan(0);
  });

  it("o resumo guarda os parágrafos (sem as linhas vazias repetidas) e o painel mostra a frase corrida", async () => {
    const respostas = {
      ...Object.fromEntries(ROTEIRO.map((p, i) => [p.campo, RESPOSTAS_TESTE[i]!])),
      objecoes: "Prazo de entrega\nPreço\n\n\n\nMedo do 3D",
    };
    gravarEstadoOnboarding({
      ...ESTADO_INICIAL,
      etapa: "conversa",
      conversa: { respostas, confirmado: false },
    });
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    const valor = linhaResumo("Objeções").querySelector("[class*=resumoValor]")!;
    expect(valor.textContent).toBe("Prazo de entrega\nPreço\n\nMedo do 3D");
    expect(
      within(painelSaber()).getByText("Prazo de entrega · Preço · Medo do 3D"),
    ).toBeInTheDocument();
  });

  it("na edição do resumo vale a mesma regra: a composição de acentos não salva; no toque, o Enter quebra a linha", async () => {
    gravarRespostas(8);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    const antes = lerEstadoOnboarding().conversa.respostas.preco;
    fireEvent.click(linhaResumo("Preço"));
    const caixa = screen.getByRole("textbox", { name: "Preço" });
    fireEvent.change(caixa, { target: { value: "Valor novo" } });
    fireEvent.keyDown(caixa, { key: "Enter", isComposing: true });
    fireEvent.keyDown(caixa, { key: "Enter", keyCode: 229 });
    // Esc durante a composição só desfaz o acento: não fecha a caixa
    fireEvent.keyDown(caixa, { key: "Escape", isComposing: true });
    expect(screen.getByRole("textbox", { name: "Preço" })).toBeInTheDocument();
    expect(lerEstadoOnboarding().conversa.respostas.preco).toBe(antes);

    const desfazer = comToque();
    try {
      expect(fireEvent.keyDown(caixa, { key: "Enter" })).toBe(true);
      expect(screen.getByRole("textbox", { name: "Preço" })).toBeInTheDocument();
      expect(lerEstadoOnboarding().conversa.respostas.preco).toBe(antes);
    } finally {
      desfazer();
    }
    // no computador, o Enter salva, com as quebras de dentro
    fireEvent.change(caixa, { target: { value: " Valor novo\n\nà vista " } });
    fireEvent.keyDown(caixa, { key: "Enter" });
    expect(lerEstadoOnboarding().conversa.respostas.preco).toBe("Valor novo\n\nà vista");
  });
});

const grupoSugestoes = () =>
  screen.getByRole("group", { name: /Sugestões de instrução para a Ciranda/ });
const sugestao = (rotulo: string) => within(grupoSugestoes()).getByRole("button", { name: rotulo });
const TOM = ROTEIRO.find((p) => p.campo === "tom_voz")!.sugestoes!;
const HORARIO = ROTEIRO.find((p) => p.campo === "horario")!.sugestoes!;
const textoDe = (rotulo: string) => [...TOM, ...HORARIO].find((x) => x.rotulo === rotulo)!.texto;

describe("sugestões clicáveis (só no tom e no horário)", () => {
  it("os textos são os do dono do produto, com uma linha que diz o que são", async () => {
    gravarRespostas(6);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    expect(TOM).toEqual([
      {
        rotulo: "Próximo e leve",
        texto: "Próximo e leve: fale como alguém de confiança, com frases curtas e sem gírias.",
      },
      {
        rotulo: "Profissional e cordial",
        texto: "Profissional e cordial: educado e direto, sem intimidade demais.",
      },
      {
        rotulo: "Formal",
        texto: "Formal: trate por senhor ou senhora e evite abreviações.",
      },
      {
        rotulo: "Animado",
        texto: "Animado: bem-humorado, com um emoji de vez em quando.",
      },
    ]);
    expect(HORARIO).toEqual([
      { rotulo: "24 horas, todos os dias", texto: "24 horas, todos os dias." },
      {
        rotulo: "Segunda a sexta",
        texto: "De segunda a sexta, das 9h às 18h.",
      },
      {
        rotulo: "Segunda a sábado",
        texto: "De segunda a sexta, das 9h às 18h, e sábado das 9h às 13h.",
      },
    ]);
    expect(grupoSugestoes()).toHaveAccessibleName(
      "Sugestões de instrução para a Ciranda — dá para editar antes de enviar.",
    );
    expect(
      within(grupoSugestoes())
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(TOM.map((x) => x.rotulo));
    // a resposta livre continua: a caixa e o botão de enviar estão lá
    expect(entrada()).toHaveValue("");
    expect(screen.getByRole("button", { name: "Enviar resposta" })).toBeInTheDocument();
  });

  it("clicar põe o texto na caixa sem enviar, com o foco na caixa e o cursor no fim", async () => {
    gravarRespostas(6);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    // o clique do mouse não tira o foco da caixa (o mousedown é cancelado)
    expect(fireEvent.mouseDown(sugestao("Formal"))).toBe(false);
    fireEvent.click(sugestao("Formal"));
    expect(entrada()).toHaveValue(textoDe("Formal"));
    expect(entrada()).toHaveFocus();
    const caixa = entrada() as HTMLTextAreaElement;
    expect(caixa.selectionStart).toBe(caixa.value.length);
    expect(caixa.selectionEnd).toBe(caixa.value.length);
    expect(lerEstadoOnboarding().conversa.respostas.tom_voz).toBeUndefined();
    expect(screen.getByText("Pergunta 7 de 8")).toBeInTheDocument();
    // a pessoa completa e envia
    fireEvent.change(entrada(), {
      target: { value: `${textoDe("Formal")}\nSem gírias.` },
    });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(lerEstadoOnboarding().conversa.respostas.tom_voz).toBe(
      `${textoDe("Formal")}\nSem gírias.`,
    );
    // enquanto a Ciranda fala, as sugestões saem
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("com texto da pessoa na caixa, a sugestão entra em cima e o texto dela fica; trocar troca só a sugestão", async () => {
    gravarRespostas(6);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    fireEvent.change(entrada(), {
      target: { value: "Nunca prometa desconto." },
    });
    fireEvent.click(sugestao("Animado"));
    expect(entrada()).toHaveValue(`${textoDe("Animado")}\nNunca prometa desconto.`);
    fireEvent.click(sugestao("Formal"));
    expect(entrada()).toHaveValue(`${textoDe("Formal")}\nNunca prometa desconto.`);
    expect(lerEstadoOnboarding().conversa.respostas.tom_voz).toBeUndefined();
  });

  it("aria-pressed acompanha a caixa: só a sugestão que o chip pôs e que ainda abre a caixa, exata", async () => {
    gravarRespostas(6);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    const marcadas = () =>
      within(grupoSugestoes())
        .getAllByRole("button")
        .filter((b) => b.getAttribute("aria-pressed") === "true")
        .map((b) => b.textContent);
    expect(marcadas()).toEqual([]);
    fireEvent.click(sugestao("Formal"));
    expect(marcadas()).toEqual(["Formal"]);
    // a pessoa mexeu no texto: deixa de ser a sugestão
    fireEvent.change(entrada(), {
      target: { value: `${textoDe("Formal")} Sempre.` },
    });
    expect(marcadas()).toEqual([]);
    // voltar a escrever o texto exato não remarca: o texto agora é da pessoa
    fireEvent.change(entrada(), { target: { value: textoDe("Formal") } });
    expect(marcadas()).toEqual([]);
    // pelo chip, de novo: marca; clicar na marcada desmarca e a caixa volta vazia
    fireEvent.change(entrada(), { target: { value: "" } });
    fireEvent.click(sugestao("Animado"));
    expect(marcadas()).toEqual(["Animado"]);
    fireEvent.click(sugestao("Animado"));
    expect(entrada()).toHaveValue("");
    expect(marcadas()).toEqual([]);
  });

  it("perto do limite, a sugestão que não cabe não entra: nada do texto da pessoa é cortado, e há aviso", async () => {
    gravarRespostas(6);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    const fim = "Jamais ofereça desconto.";
    const longo = "a".repeat(1975 - fim.length) + fim;
    fireEvent.change(entrada(), { target: { value: longo } });
    fireEvent.click(sugestao("Formal"));
    // antes, o corte do limite levava o fim: "Jamais ofereça desconto." sumia
    expect(entrada()).toHaveValue(longo);
    expect(screen.getByRole("status")).toHaveTextContent(AVISO_SUGESTAO_NAO_CABE);
    // o aviso entra no lugar da linha de cima, que continua como rótulo do grupo
    expect(grupoSugestoes()).toBeInTheDocument();
    expect(sugestao("Formal")).toHaveAttribute("aria-pressed", "false");
    expect(lerEstadoOnboarding().conversa.respostas.tom_voz).toBeUndefined();
    // a pessoa mexe no texto: o aviso sai
    fireEvent.change(entrada(), { target: { value: "Curto." } });
    expect(screen.getByRole("status")).toHaveTextContent("");
    fireEvent.click(sugestao("Formal"));
    expect(entrada()).toHaveValue(`${textoDe("Formal")}\nCurto.`);
  });

  it("a sugestão mantida com o complemento da pessoa continua marcada; desmarcar tira só ela", async () => {
    gravarRespostas(6);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    fireEvent.click(sugestao("Formal"));
    fireEvent.change(entrada(), { target: { value: `${textoDe("Formal")}\nSem gírias.` } });
    expect(sugestao("Formal")).toHaveAttribute("aria-pressed", "true");
    expect(sugestao("Animado")).toHaveAttribute("aria-pressed", "false");
    // trocar de chip mantém o complemento, e a nova fica marcada
    fireEvent.click(sugestao("Animado"));
    expect(entrada()).toHaveValue(`${textoDe("Animado")}\nSem gírias.`);
    expect(sugestao("Animado")).toHaveAttribute("aria-pressed", "true");
    // clicar na marcada desmarca: sai a sugestão, o complemento fica
    fireEvent.click(sugestao("Animado"));
    expect(entrada()).toHaveValue("Sem gírias.");
    expect(sugestao("Animado")).toHaveAttribute("aria-pressed", "false");
  });

  it("o texto igual a uma sugestão, digitado ou colado, é da pessoa: o chip fica desmarcado e o clique não apaga nada", async () => {
    gravarRespostas(7);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    const dela = `${textoDe("Segunda a sexta")}\nExceto feriados.`;
    fireEvent.change(entrada(), { target: { value: dela } });
    expect(sugestao("Segunda a sexta")).toHaveAttribute("aria-pressed", "false");
    // clicar em outra: a sugestão entra em cima e o horário digitado fica
    fireEvent.click(sugestao("24 horas, todos os dias"));
    expect(entrada()).toHaveValue(`${textoDe("24 horas, todos os dias")}\n${dela}`);
    // clicar na igual também não apaga: o texto dela continua embaixo
    fireEvent.change(entrada(), { target: { value: dela } });
    fireEvent.click(sugestao("Segunda a sexta"));
    expect(entrada()).toHaveValue(`${textoDe("Segunda a sexta")}\n${dela}`);
    expect(lerEstadoOnboarding().conversa.respostas.horario).toBeUndefined();
  });

  it("selecionar tudo e colar o mesmo texto do chip com um complemento: o texto é da pessoa e o clique não apaga nada", async () => {
    gravarRespostas(7);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    const util = textoDe("Segunda a sexta");
    const caixa = entrada() as HTMLTextAreaElement;
    // a pessoa edita só depois da linha da sugestão (o complemento): o chip continua ativo
    fireEvent.click(sugestao("Segunda a sexta"));
    expect(caixa.selectionStart).toBe(util.length);
    fireEvent(
      caixa,
      new InputEvent("beforeinput", { inputType: "insertLineBreak", bubbles: true }),
    );
    fireEvent.change(caixa, { target: { value: `${util}\nSó com hora marcada.` } });
    expect(sugestao("Segunda a sexta")).toHaveAttribute("aria-pressed", "true");
    // o caso do Sol: seleciona tudo e cola o mesmo horário com um complemento
    caixa.setSelectionRange(0, caixa.value.length);
    fireEvent(
      caixa,
      new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true }),
    );
    const colado = `${util}\nExceto feriados.`;
    fireEvent.change(caixa, { target: { value: colado } });
    expect(sugestao("Segunda a sexta")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(sugestao("Segunda a sexta"));
    expect(entrada()).toHaveValue(`${util}\n${colado}`);
  });

  it("colar por cima de tudo um texto idêntico ao da caixa (sem onChange) também torna o texto da pessoa", async () => {
    gravarRespostas(7);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    const util = textoDe("Segunda a sexta");
    const caixa = entrada() as HTMLTextAreaElement;
    fireEvent.click(sugestao("Segunda a sexta"));
    fireEvent(
      caixa,
      new InputEvent("beforeinput", { inputType: "insertLineBreak", bubbles: true }),
    );
    const tudo = `${util}\nExceto feriados.`;
    fireEvent.change(caixa, { target: { value: tudo } });
    expect(sugestao("Segunda a sexta")).toHaveAttribute("aria-pressed", "true");
    // seleciona tudo e cola o mesmo conteúdo: o valor não muda, então não há onChange
    caixa.setSelectionRange(0, caixa.value.length);
    fireEvent(
      caixa,
      new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true }),
    );
    expect(entrada()).toHaveValue(tudo);
    expect(sugestao("Segunda a sexta")).toHaveAttribute("aria-pressed", "false");
    // o clique não apaga a 1ª linha: a sugestão entra em cima
    fireEvent.click(sugestao("Segunda a sexta"));
    expect(entrada()).toHaveValue(`${util}\n${tudo}`);
  });

  it("soltar um texto arrastado na caixa torna o texto da pessoa", async () => {
    gravarRespostas(7);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    fireEvent.click(sugestao("Segunda a sexta"));
    expect(sugestao("Segunda a sexta")).toHaveAttribute("aria-pressed", "true");
    fireEvent.drop(entrada());
    expect(sugestao("Segunda a sexta")).toHaveAttribute("aria-pressed", "false");
  });

  it("24 horas pela sugestão dá a reação de sempre; os outros horários, a de fora do horário", async () => {
    expect(HORARIO.map((x) => ROTEIRO[7]!.reagir(x.texto))).toEqual([
      "Perfeito. Vou estar sempre por aqui.",
      "Perfeito. Fora desse horário, eu aviso quando a equipe volta.",
      "Perfeito. Fora desse horário, eu aviso quando a equipe volta.",
    ]);
    gravarRespostas(7);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(20000);
    fireEvent.click(sugestao("24 horas, todos os dias"));
    expect(lerEstadoOnboarding().conversa.respostas.horario).toBeUndefined();
    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(lerEstadoOnboarding().conversa.respostas.horario).toBe("24 horas, todos os dias.");
    await passar(20000);
    expect(screen.getByText("Perfeito. Vou estar sempre por aqui.")).toBeInTheDocument();
  });
});

describe("chegada com o símbolo em voo", () => {
  it("o chat espera fechado, o símbolo voa até o avatar, é solto e o chat abre e começa a conversa", async () => {
    voo.ativo = true;
    const { container } = render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    const painel = container.querySelector("#chat-painel")!;
    expect(painel).toHaveAttribute("data-chat", "espera");
    expect(container.querySelector("#chat-avatar")).toHaveAttribute("data-oculto");

    await passar(60);
    // a chegada mede o avatar com rolarAteEMedir (traz para a vista e espera a rolagem parar)
    expect(rolarAteEMedir).toHaveBeenCalledWith("chat-avatar");
    expect(voo.voar).toHaveBeenCalledWith(ponto, { duracaoMs: 860, estado: "acordada" });
    expect(voo.soltar).toHaveBeenCalled();
    expect(painel).toHaveAttribute("data-chat", "abrindo");

    await passar(660);
    expect(painel).toHaveAttribute("data-chat", "aberto");
    await passar(60);
    expect(entrada()).toHaveFocus();
    await passar(20000);
    expect(screen.getByText(ROTEIRO[0]!.pergunta)).toBeInTheDocument();
  });
});

describe("o Começar em modo teste (spec, seção 12)", () => {
  it("fica antes do Pode montar, desmarcado; marcar grava a escolha na aba, e o Pode montar segue igual", async () => {
    gravarRespostas(8);
    const avancar = vi.fn();
    render(<EtapaConversa avancar={avancar} voltar={vi.fn()} />);
    const caixa = screen.getByRole("checkbox", { name: ROTULO_MODO_TESTE });
    expect(caixa).not.toBeChecked();
    expect(caixa).toHaveAccessibleDescription(DICA_MODO_TESTE);
    const botao = screen.getByRole("button", { name: /Pode montar/ });
    expect(caixa.compareDocumentPosition(botao) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(caixa);
    expect(caixa).toBeChecked();
    expect(lerEstadoOnboarding().modoTeste).toBe(true);
    fireEvent.click(botao);
    // gravando o Contexto, a escolha não muda
    expect(caixa).toBeDisabled();
    await gravou();
    expect(salvarContexto).toHaveBeenCalledTimes(1);
    await passar(520);
    expect(avancar).toHaveBeenCalledTimes(1);
    expect(lerEstadoOnboarding().modoTeste).toBe(true);
  });

  it("desmarcar volta ao padrão; sem tocar, a aba segue desmarcada (como hoje)", async () => {
    gravarRespostas(8);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    const caixa = screen.getByRole("checkbox", { name: ROTULO_MODO_TESTE });
    expect(lerEstadoOnboarding().modoTeste).toBe(false);
    fireEvent.click(caixa);
    fireEvent.click(caixa);
    expect(lerEstadoOnboarding().modoTeste).toBe(false);
  });

  it("só aparece no fim da conversa, junto do Pode montar", async () => {
    gravarRespostas(3);
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    expect(screen.queryByRole("checkbox", { name: ROTULO_MODO_TESTE })).toBeNull();
  });
});
