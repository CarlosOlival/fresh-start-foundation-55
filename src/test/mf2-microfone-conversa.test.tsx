import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render as renderRTL,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  NADA_GRAVADO,
  ProvedorDadosOnboarding,
  criarDadosOnboardingMemoria,
  gravadoDasLeituras,
  transcreveAudio,
  useDadosOnboardingBanco,
  type DadosOnboarding,
  type GravadoOnboarding,
  type ServidorOnboarding,
} from "@/features/plataforma/dados/onboarding";
import { CHAVES } from "@/features/plataforma/dados/chaves";
import { criarClienteFalso } from "@/features/plataforma/dados/testes/clienteFalso";
import type { ResultadoTranscreverResposta } from "@/features/plataforma/dados/servidor.functions";

// O microfone da conversa do onboarding (a resposta falada): a pessoa fala, o servidor transcreve e o
// texto entra no fim da caixa, sem enviar. O gravador e o microfone são falsos (como no d5), e a
// transcrição é a da camada de dados do onboarding, no modo de teste.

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
  AVISO_DITADO_CORTADO,
  AVISO_DITADO_NAO_CABE,
  AVISO_DITADO_OUTRA_PERGUNTA,
  LIMITE_RESPOSTA_CHAT,
} from "@/features/onboarding/conversa/EtapaConversa";
import {
  MAX_BYTES_AUDIO_RESPOSTA,
  TAXA_AUDIO_RESPOSTA_BPS,
} from "@/features/plataforma/dados/resposta-falada";
import {
  GRAVACAO_MAX_MS,
  erroDoServidor,
  juntarDitado,
  minutosSegundos,
  textoErroDitado,
} from "@/features/onboarding/conversa/ditado";
import {
  ESTADO_INICIAL,
  gravarEstadoOnboarding,
  lerEstadoOnboarding,
  limparEstadoOnboarding,
} from "@/features/onboarding/estado";
import { ROTEIRO } from "@/features/onboarding/roteiro";

/* ---------- o microfone falso ---------- */

const faixas: { stop: ReturnType<typeof vi.fn>; onended?: (() => void) | null }[] = [];
const gravadores: GravadorFalso[] = [];

class GravadorFalso {
  static isTypeSupported = vi.fn((t: string) => t === "audio/webm;codecs=opus");
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  opcoes: unknown;
  /** O que o stop() entrega (o teste troca para simular um áudio grande). */
  dados: BlobPart = "opus-falso";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  constructor(_stream: unknown, opcoes?: { mimeType?: string }) {
    this.opcoes = opcoes;
    this.mimeType = opcoes?.mimeType ?? "audio/webm";
    gravadores.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([this.dados], { type: this.mimeType }) });
    this.onstop?.();
  }
}

function streamFalso() {
  const faixa = { stop: vi.fn() };
  faixas.push(faixa);
  return { getTracks: () => [faixa] } as unknown as MediaStream;
}

let getUserMedia: ReturnType<typeof vi.fn>;

function instalarMicrofone(resposta: "ok" | "esperar" | Error = "ok") {
  let liberar: (() => void) | null = null;
  getUserMedia = vi.fn(() =>
    resposta === "ok"
      ? Promise.resolve(streamFalso())
      : resposta === "esperar"
        ? new Promise<MediaStream>((ok) => (liberar = () => ok(streamFalso())))
        : Promise.reject(resposta),
  );
  vi.stubGlobal("MediaRecorder", GravadorFalso);
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  return { liberar: () => liberar?.() };
}

function tirarMicrofone() {
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
}

function negado(nome: string) {
  const e = new Error("negado");
  e.name = nome;
  return e;
}

/* ---------- a tela ---------- */

const CEREBRO_OPENAI: GravadoOnboarding["cerebro"] = {
  provedor: "openai",
  modelo: "gpt-teste",
  ultimos4: "abcd",
};
const CEREBRO_ANTHROPIC: GravadoOnboarding["cerebro"] = {
  provedor: "anthropic",
  modelo: "claude-teste",
  ultimos4: "abcd",
};

/** Uma transcrição que o teste resolve quando quiser. */
function adiada() {
  let resolver!: (r: ResultadoTranscreverResposta) => void;
  let rejeitar!: (e: unknown) => void;
  const promessa = new Promise<ResultadoTranscreverResposta>((ok, erro) => {
    resolver = ok;
    rejeitar = erro;
  });
  return { promessa, resolver, rejeitar };
}

let transcrever: ReturnType<typeof vi.fn<NonNullable<DadosOnboarding["transcreverResposta"]>>>;

function render(
  ui: ReactElement,
  {
    gravado = { ...NADA_GRAVADO, cerebro: CEREBRO_OPENAI },
    comTranscricao = true,
  }: { gravado?: GravadoOnboarding; comTranscricao?: boolean } = {},
) {
  const dados = criarDadosOnboardingMemoria({
    gravado,
    ...(comTranscricao ? { transcreverResposta: transcrever } : {}),
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ProvedorDadosOnboarding dados={dados}>{children}</ProvedorDadosOnboarding>
  );
  return renderRTL(ui, { wrapper });
}

async function passar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(20, ms - feito));
    });
  }
}

/** Deixa as promessas (o getUserMedia, a transcrição) andarem. */
const esvaziar = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });

function gravarRespostas(n: number) {
  const respostas: Record<string, string> = {};
  ROTEIRO.slice(0, n).forEach((p, i) => (respostas[p.campo] = `Resposta ${i + 1}`));
  gravarEstadoOnboarding({
    ...ESTADO_INICIAL,
    etapa: "conversa",
    conversa: { respostas, confirmado: false },
  });
}

const entrada = () =>
  screen.getByRole("textbox", { name: "Sua resposta para a Ciranda" }) as HTMLTextAreaElement;
const microfone = () => screen.getByRole("button", { name: "Responder falando" });
const semMicrofone = () => screen.queryByRole("button", { name: "Responder falando" });
const anuncio = () =>
  screen.getAllByRole("status").find((el) => !el.textContent?.includes("Sugestões")) as HTMLElement;

/** Abre a conversa na pergunta n (0 = a primeira), com a Ciranda já calada. */
async function abrir(n = 0, opcoes?: Parameters<typeof render>[1]) {
  if (n > 0) gravarRespostas(n);
  const r = render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />, opcoes);
  await passar(20000);
  return r;
}

/** Grava `segundos` e para: o áudio vai para a transcrição. */
async function gravarEParar(segundos = 3) {
  fireEvent.click(microfone());
  await esvaziar();
  await passar(segundos * 1000);
  fireEvent.click(microfone());
  await esvaziar();
}

beforeEach(() => {
  vi.useFakeTimers();
  limparEstadoOnboarding();
  faixas.length = 0;
  gravadores.length = 0;
  transcrever = vi.fn(async () => ({ ok: true as const, texto: "Vendemos móveis planejados" }));
});

afterEach(() => {
  vi.useRealTimers();
  window.sessionStorage.clear();
  tirarMicrofone();
});

/* =============================================================================
   Quando o botão aparece
   ============================================================================= */

describe("microfone da conversa: quando aparece", () => {
  it("com o cérebro da OpenAI ou da OpenRouter, ou com a escuta (ou a voz), e um navegador que grava", async () => {
    instalarMicrofone();
    await abrir();
    const mic = microfone();
    expect(mic).toHaveAttribute("aria-pressed", "false");
    // fica no compositor, antes do enviar
    const botoes = within(entrada().parentElement!)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
    expect(botoes).toEqual(["Responder falando", "Enviar resposta"]);
  });

  it("sem chave que transcreva (só a Anthropic e a voz pulada): o botão não aparece", async () => {
    instalarMicrofone();
    await abrir(0, { gravado: { ...NADA_GRAVADO, cerebro: CEREBRO_ANTHROPIC, escuta: false } });
    expect(semMicrofone()).toBeNull();
    expect(screen.queryAllByRole("status")).toHaveLength(0);
  });

  it("Anthropic com a escuta (a voz da ElevenLabs): aparece", async () => {
    instalarMicrofone();
    await abrir(0, { gravado: { ...NADA_GRAVADO, cerebro: CEREBRO_ANTHROPIC, escuta: true } });
    expect(microfone()).toBeInTheDocument();
  });

  it("sem MediaRecorder (o navegador não grava), ou sem a transcrição na camada de dados: não aparece", async () => {
    const { unmount } = await abrir();
    expect(semMicrofone()).toBeNull();
    unmount();
    instalarMicrofone();
    await abrir(0, { comTranscricao: false });
    expect(semMicrofone()).toBeNull();
  });

  it("a chave do cérebro sem crédito continua habilitando o microfone (o servidor tenta; o erro explica)", () => {
    const chave = {
      id: "k1",
      finalidade: "resposta" as const,
      provedor: "openai" as const,
      modelo: "gpt-teste",
      status: "sem_credito" as const,
      ultimos4: "abcd",
      ultimo_erro: "http_402",
      validada_em: null,
      atualizada_em: "2026-11-27T12:00:00Z",
      atualizada_por: null,
    };
    const gravado = gravadoDasLeituras(null, [chave], null);
    // o cérebro (a chave ativa) some do gravado, mas quem transcreve continua lá
    expect(gravado.cerebro).toBeNull();
    expect(gravado.respostaTranscreve).toBe(true);
    expect(transcreveAudio(gravado)).toBe(true);
    // removida ou inválida, não
    expect(
      transcreveAudio(gravadoDasLeituras(null, [{ ...chave, status: "invalida" }], null)),
    ).toBe(false);
    expect(
      transcreveAudio(gravadoDasLeituras(null, [{ ...chave, status: "removida" }], null)),
    ).toBe(false);
    // a Anthropic sem crédito não transcreve
    expect(
      transcreveAudio(gravadoDasLeituras(null, [{ ...chave, provedor: "anthropic" }], null)),
    ).toBe(false);
  });

  it("transcreveAudio segue a ordem do servidor", () => {
    expect(transcreveAudio(undefined)).toBe(false);
    expect(transcreveAudio(NADA_GRAVADO)).toBe(false);
    expect(transcreveAudio({ ...NADA_GRAVADO, cerebro: CEREBRO_ANTHROPIC })).toBe(false);
    expect(transcreveAudio({ ...NADA_GRAVADO, cerebro: CEREBRO_OPENAI })).toBe(true);
    expect(
      transcreveAudio({ ...NADA_GRAVADO, cerebro: { ...CEREBRO_OPENAI!, provedor: "openrouter" } }),
    ).toBe(true);
    expect(transcreveAudio({ ...NADA_GRAVADO, cerebro: CEREBRO_ANTHROPIC, escuta: true })).toBe(
      true,
    );
    expect(transcreveAudio({ ...NADA_GRAVADO, escuta: true })).toBe(true);
  });
});

/* =============================================================================
   Gravar, parar, transcrever
   ============================================================================= */

describe("microfone da conversa: gravar e transcrever", () => {
  it("gravar → parar → o texto entra na caixa, sem enviar, com o foco e o cursor no fim", async () => {
    instalarMicrofone();
    const pedido = adiada();
    transcrever.mockReturnValue(pedido.promessa);
    await abrir();

    fireEvent.click(microfone());
    expect(anuncio()).toHaveTextContent("Pedindo o microfone.");
    expect(screen.getByText("Liberando o microfone…")).toBeInTheDocument();
    expect(microfone()).toHaveAttribute("aria-pressed", "true");
    await esvaziar();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(gravadores[0]!.state).toBe("recording");
    expect(anuncio()).toHaveTextContent(
      "Gravando. Para terminar, aperte Responder falando de novo. Esc cancela.",
    );
    expect(screen.getByText("0:00")).toBeInTheDocument();
    // a caixa continua lá: o rascunho fica
    expect(entrada()).toBeInTheDocument();

    await passar(3000);
    expect(screen.getByText("0:03")).toBeInTheDocument();

    fireEvent.click(microfone());
    // o microfone é solto assim que a gravação para
    expect(faixas[0]!.stop).toHaveBeenCalled();
    expect(gravadores[0]!.state).toBe("inactive");
    expect(screen.getByText("Transcrevendo o áudio…")).toBeInTheDocument();
    expect(anuncio()).toHaveTextContent("Transcrevendo o áudio.");
    expect(microfone()).toHaveAttribute("aria-busy", "true");
    expect(microfone()).toHaveAttribute("aria-disabled", "true");
    expect(microfone()).not.toBeDisabled();

    expect(transcrever).toHaveBeenCalledTimes(1);
    const [{ audio, duracaoMs }] = transcrever.mock.calls[0]!;
    expect(audio.type).toBe("audio/webm");
    expect(audio.size).toBeGreaterThan(0);
    expect(duracaoMs).toBeGreaterThanOrEqual(3000);
    expect(duracaoMs).toBeLessThan(3100);
    // ocupado: outro clique no microfone não faz nada
    fireEvent.click(microfone());
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    await act(async () => pedido.resolver({ ok: true, texto: "Vendemos móveis planejados" }));
    expect(entrada()).toHaveValue("Vendemos móveis planejados");
    expect(screen.queryByText("Transcrevendo o áudio…")).toBeNull();
    expect(anuncio()).toHaveTextContent(
      "O texto do áudio entrou no fim da caixa. Confira e envie.",
    );
    expect(entrada()).toHaveFocus();
    expect(entrada().selectionStart).toBe("Vendemos móveis planejados".length);
    // não enviou: nada gravado, e a Ciranda não reagiu
    expect(lerEstadoOnboarding().conversa.respostas[ROTEIRO[0]!.campo]).toBeUndefined();
    expect(screen.getByText("Pergunta 1 de 8")).toBeInTheDocument();
    expect(screen.queryByText(/Você: Vendemos/)).toBeNull();
    expect(microfone()).toHaveAttribute("aria-pressed", "false");

    // e quem envia é a pessoa
    fireEvent.click(screen.getByRole("button", { name: "Enviar resposta" }));
    expect(lerEstadoOnboarding().conversa.respostas[ROTEIRO[0]!.campo]).toBe(
      "Vendemos móveis planejados",
    );
  });

  it("com texto na caixa, o falado entra no fim, depois de um espaço; o rascunho fica inteiro", async () => {
    instalarMicrofone();
    transcrever.mockResolvedValue({ ok: true, texto: "e também cozinhas." });
    await abrir();
    fireEvent.change(entrada(), { target: { value: "Loja Teste, móveis planejados" } });
    await gravarEParar();
    expect(entrada()).toHaveValue("Loja Teste, móveis planejados e também cozinhas.");
    // terminando em quebra de linha, sem espaço a mais
    fireEvent.change(entrada(), { target: { value: "Primeira linha\n" } });
    await gravarEParar();
    expect(entrada()).toHaveValue("Primeira linha\ne também cozinhas.");
  });

  it("aos 2 minutos a gravação para sozinha e vai para a transcrição", async () => {
    instalarMicrofone();
    await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(GRAVACAO_MAX_MS);
    });
    await esvaziar();
    expect(transcrever).toHaveBeenCalledTimes(1);
    expect(transcrever.mock.calls[0]![0].duracaoMs).toBe(GRAVACAO_MAX_MS);
    expect(faixas[0]!.stop).toHaveBeenCalled();
    expect(entrada()).toHaveValue("Vendemos móveis planejados");
  });

  it("um toque curto (menos de 1 s) não vai ao servidor: avisa", async () => {
    instalarMicrofone();
    await abrir();
    await gravarEParar(0.4);
    expect(transcrever).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado("curto"));
    expect(faixas[0]!.stop).toHaveBeenCalled();
  });

  it("na sugestão do tom, com só o chip na caixa, o falado entra na linha de baixo e o chip continua marcado", async () => {
    instalarMicrofone();
    transcrever.mockResolvedValue({ ok: true, texto: "Use o nome do cliente." });
    const tom = ROTEIRO.findIndex((p) => p.campo === "tom_voz");
    await abrir(tom);
    const chip = screen.getByRole("button", { name: "Formal" });
    fireEvent.click(chip);
    const texto = ROTEIRO[tom]!.sugestoes!.find((x) => x.rotulo === "Formal")!.texto;
    await gravarEParar();
    expect(entrada()).toHaveValue(`${texto}\nUse o nome do cliente.`);
    expect(screen.getByRole("button", { name: "Formal" })).toHaveAttribute("aria-pressed", "true");
  });
});

/* =============================================================================
   Cancelar e soltar o microfone
   ============================================================================= */

describe("microfone da conversa: cancelar solta o microfone", () => {
  it("Esc gravando: para o gravador, solta o microfone e nada vai ao servidor", async () => {
    instalarMicrofone();
    await abrir();
    fireEvent.change(entrada(), { target: { value: "meu rascunho" } });
    fireEvent.click(microfone());
    await esvaziar();
    expect(gravadores[0]!.state).toBe("recording");
    fireEvent.keyDown(entrada(), { key: "Escape" });
    expect(faixas[0]!.stop).toHaveBeenCalled();
    expect(gravadores[0]!.state).toBe("inactive");
    expect(screen.queryByText(/Gravando/)).toBeNull();
    expect(anuncio()).toHaveTextContent("Gravação cancelada.");
    expect(microfone()).toHaveAttribute("aria-pressed", "false");
    await esvaziar();
    expect(transcrever).not.toHaveBeenCalled();
    expect(entrada()).toHaveValue("meu rascunho");
  });

  it("Esc enquanto o navegador pede o microfone: quando ele chega, é solto na hora", async () => {
    const mic = instalarMicrofone("esperar");
    await abrir();
    fireEvent.click(microfone());
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByText("Liberando o microfone…")).toBeNull();
    mic.liberar();
    await esvaziar();
    expect(faixas[0]!.stop).toHaveBeenCalled();
    expect(gravadores).toHaveLength(0);
  });

  it("o Cancelar na transcrição descarta o texto que chegar depois; o foco volta para o microfone", async () => {
    instalarMicrofone();
    const pedido = adiada();
    transcrever.mockReturnValue(pedido.promessa);
    await abrir();
    await gravarEParar();
    const cancelar = screen.getByRole("button", { name: "Cancelar" });
    expect(cancelar).toHaveAttribute("aria-keyshortcuts", "Escape");
    cancelar.focus();
    fireEvent.click(cancelar);
    await passar(100);
    expect(microfone()).toHaveFocus();
    await act(async () => pedido.resolver({ ok: true, texto: "não devia entrar" }));
    expect(entrada()).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sair da etapa (desmontar) gravando solta o microfone", async () => {
    instalarMicrofone();
    const { unmount } = await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    unmount();
    expect(faixas[0]!.stop).toHaveBeenCalled();
    expect(gravadores[0]!.state).toBe("inactive");
    expect(transcrever).not.toHaveBeenCalled();
  });
});

/* =============================================================================
   Erros
   ============================================================================= */

describe("microfone da conversa: só grava quando dá para responder", () => {
  it("depois da última resposta, enquanto a Ciranda monta o resumo, o microfone não grava; no fim, nada fica ligado", async () => {
    instalarMicrofone();
    await abrir(ROTEIRO.length - 1);
    fireEvent.change(entrada(), { target: { value: "De segunda a sexta" } });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    // a Ciranda fala o resumo: a caixa ainda está na tela, mas não aceita resposta
    expect(microfone()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(microfone());
    await esvaziar();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.queryByText("Liberando o microfone…")).toBeNull();
    await passar(20000);
    expect(screen.getByRole("button", { name: /Pode montar/ })).toBeInTheDocument();
    expect(gravadores).toHaveLength(0);
  });

  it("enquanto a Ciranda fala (antes da pergunta), o microfone fica apagado; depois, grava", async () => {
    instalarMicrofone();
    render(<EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />);
    await passar(300);
    expect(microfone()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(microfone());
    await esvaziar();
    expect(getUserMedia).not.toHaveBeenCalled();
    await passar(20000);
    expect(microfone()).not.toHaveAttribute("aria-disabled");
    fireEvent.click(microfone());
    await esvaziar();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });
});

describe("microfone da conversa: a taxa e o teto do áudio", () => {
  it("o gravador pede a taxa fixa de 32 kbps (2 min ficam em ~480 kB)", async () => {
    instalarMicrofone();
    await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    expect(gravadores[0]!.opcoes).toEqual({
      mimeType: "audio/webm;codecs=opus",
      audioBitsPerSecond: TAXA_AUDIO_RESPOSTA_BPS,
    });
    expect(TAXA_AUDIO_RESPOSTA_BPS).toBe(32_000);
  });

  it("o áudio acima do teto (o navegador que ignorou a taxa) não vai ao servidor: avisa", async () => {
    instalarMicrofone();
    await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    gravadores[0]!.dados = new Uint8Array(MAX_BYTES_AUDIO_RESPOSTA + 1);
    await passar(3000);
    fireEvent.click(microfone());
    await esvaziar();
    expect(transcrever).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado("grande"));
  });
});

describe("microfone da conversa: a gravação que falha no meio", () => {
  it("o MediaRecorder dá erro: o áudio é descartado, o microfone solto e há aviso", async () => {
    instalarMicrofone();
    await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    await passar(2000);
    act(() => gravadores[0]!.onerror?.(new Event("error")));
    await esvaziar();
    expect(faixas[0]!.stop).toHaveBeenCalled();
    expect(transcrever).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado("interrompida"));
    expect(microfone()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText(/Gravando/)).toBeNull();
  });

  it("o microfone some (a faixa acaba sozinha): o pedaço gravado não vai, há aviso", async () => {
    instalarMicrofone();
    await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    await passar(2000);
    act(() => faixas[0]!.onended?.());
    await esvaziar();
    expect(transcrever).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado("interrompida"));
    expect(faixas[0]!.stop).toHaveBeenCalled();
  });

  it("o MediaRecorder para sozinho (sem o Parar): o pedaço gravado não vai", async () => {
    instalarMicrofone();
    await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    await passar(2000);
    act(() => gravadores[0]!.stop());
    await esvaziar();
    expect(transcrever).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado("interrompida"));
  });
});

describe("microfone da conversa: erros recuperáveis", () => {
  it("permissão negada: aviso em português, o botão volta e dá para tentar de novo", async () => {
    instalarMicrofone(negado("NotAllowedError"));
    await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "O navegador não deixou usar o microfone. Libere o microfone para este site",
    );
    expect(microfone()).toHaveAttribute("aria-pressed", "false");
    expect(transcrever).not.toHaveBeenCalled();
    // liberou: o aviso sai ao tentar de novo
    instalarMicrofone();
    fireEvent.click(microfone());
    await esvaziar();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(gravadores).toHaveLength(1);
  });

  it("sem microfone no aparelho e falha do gravador: cada um com o seu texto", async () => {
    instalarMicrofone(negado("NotFoundError"));
    const { unmount } = await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Nenhum microfone encontrado neste aparelho.",
    );
    unmount();

    instalarMicrofone();
    vi.stubGlobal(
      "MediaRecorder",
      class extends GravadorFalso {
        override start() {
          throw new Error("não grava");
        }
      },
    );
    await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado("gravador"));
    expect(faixas.at(-1)!.stop).toHaveBeenCalled();
  });

  it("a transcrição falha: o texto da falha, o rascunho intacto, e dá para tentar de novo", async () => {
    instalarMicrofone();
    transcrever.mockResolvedValueOnce({ ok: false, erro: "falha", mensagem: "nao_entendi" });
    await abrir();
    fireEvent.change(entrada(), { target: { value: "rascunho" } });
    await gravarEParar();
    expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado("nao_entendi"));
    expect(entrada()).toHaveValue("rascunho");
    // dispensar o aviso
    fireEvent.click(screen.getByRole("button", { name: "Dispensar aviso" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await gravarEParar();
    expect(entrada()).toHaveValue("rascunho Vendemos móveis planejados");
  });

  it("chave recusada: o texto da falha e o foco na caixa (o caminho é escrever)", async () => {
    instalarMicrofone();
    transcrever.mockResolvedValue({ ok: false, erro: "falha", mensagem: "chave_recusada" });
    await abrir();
    await gravarEParar();
    await passar(100);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "O provedor recusou a chave que transcreve o áudio.",
    );
    expect(entrada()).toHaveFocus();
  });

  it("a chamada falha (rede): o texto de conferir a internet", async () => {
    instalarMicrofone();
    transcrever.mockRejectedValue(new Error("rede"));
    await abrir();
    await gravarEParar();
    expect(screen.getByRole("alert")).toHaveTextContent(textoErroDitado("rede"));
  });
});

/* =============================================================================
   A pergunta que iniciou e o limite de 2.000 letras
   ============================================================================= */

describe("microfone da conversa: a pergunta e o limite", () => {
  it("o resultado que chega depois de mudar de pergunta é descartado, com aviso", async () => {
    instalarMicrofone();
    const pedido = adiada();
    transcrever.mockReturnValue(pedido.promessa);
    await abrir();
    await gravarEParar();
    expect(screen.getByText("Transcrevendo o áudio…")).toBeInTheDocument();
    // a pessoa escreve e envia antes de o texto chegar: a pergunta muda
    fireEvent.change(entrada(), { target: { value: "Escrevi à mão" } });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    await esvaziar();
    expect(screen.getByText(AVISO_DITADO_OUTRA_PERGUNTA)).toBeInTheDocument();
    await passar(20000);
    await act(async () => pedido.resolver({ ok: true, texto: "Isto era da 1ª pergunta" }));
    expect(entrada()).toHaveValue("");
    expect(lerEstadoOnboarding().conversa.respostas[ROTEIRO[1]!.campo]).toBeUndefined();
  });

  it("gravando, enviar outra resposta para a gravação e solta o microfone", async () => {
    instalarMicrofone();
    await abrir();
    fireEvent.click(microfone());
    await esvaziar();
    fireEvent.change(entrada(), { target: { value: "Escrevi à mão" } });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    await esvaziar();
    expect(faixas[0]!.stop).toHaveBeenCalled();
    expect(transcrever).not.toHaveBeenCalled();
    expect(screen.getByText(AVISO_DITADO_OUTRA_PERGUNTA)).toBeInTheDocument();
  });

  it("perto de 2.000 letras: entra o começo, até a última palavra que cabe, e há aviso; o texto da pessoa fica", async () => {
    instalarMicrofone();
    transcrever.mockResolvedValue({ ok: true, texto: "um dois três quatro" });
    await abrir();
    const longo = "a".repeat(LIMITE_RESPOSTA_CHAT - 11);
    fireEvent.change(entrada(), { target: { value: longo } });
    await gravarEParar();
    // sobram 10 letras com o espaço: "um dois t" não cabe inteiro, fica "um dois"
    expect(entrada()).toHaveValue(`${longo} um dois`);
    expect(screen.getByText(AVISO_DITADO_CORTADO)).toBeInTheDocument();
  });

  it("no limite: nada entra, a caixa fica igual e há aviso", async () => {
    instalarMicrofone();
    await abrir();
    const cheio = "a".repeat(LIMITE_RESPOSTA_CHAT);
    fireEvent.change(entrada(), { target: { value: cheio } });
    await gravarEParar();
    expect(entrada()).toHaveValue(cheio);
    expect(screen.getByText(AVISO_DITADO_NAO_CABE)).toBeInTheDocument();
  });
});

/* =============================================================================
   As funções puras
   ============================================================================= */

describe("ditado: funções puras", () => {
  it("juntarDitado: espaço, quebra, sem separador, corte na palavra e nada quando não cabe", () => {
    expect(juntarDitado("", "  olá   mundo ", 100)).toEqual({
      texto: "olá mundo",
      situacao: "inteiro",
    });
    expect(juntarDitado("Oi", "tudo bem", 100)).toEqual({
      texto: "Oi tudo bem",
      situacao: "inteiro",
    });
    expect(juntarDitado("Oi ", "tudo", 100)).toEqual({ texto: "Oi tudo", situacao: "inteiro" });
    expect(juntarDitado("Oi", "tudo", 100, { novaLinha: true })).toEqual({
      texto: "Oi\ntudo",
      situacao: "inteiro",
    });
    expect(juntarDitado("abc", "um dois", 11)).toEqual({
      texto: "abc um dois",
      situacao: "inteiro",
    });
    expect(juntarDitado("abc", "um dois três", 11)).toEqual({
      texto: "abc um dois",
      situacao: "cortado",
    });
    expect(juntarDitado("abc", "palavralonga", 8)).toEqual({
      texto: "abc pala",
      situacao: "cortado",
    });
    expect(juntarDitado("abc", "x", 3)).toEqual({ texto: "abc", situacao: "nao_coube" });
    expect(juntarDitado("abc", "x", 4)).toEqual({ texto: "abc", situacao: "nao_coube" });
    expect(juntarDitado("abc", "   ", 4)).toEqual({ texto: "abc", situacao: "inteiro" });
    // letras, não unidades de UTF-16 (como a caixa)
    expect(juntarDitado("😀😀", "ok", 5)).toEqual({ texto: "😀😀 ok", situacao: "inteiro" });
  });

  it("erroDoServidor: os códigos conhecidos passam; o resto vira falha", () => {
    expect(erroDoServidor({ ok: false, erro: "sem_acesso" })).toBe("sem_acesso");
    expect(erroDoServidor({ ok: false, erro: "falha", mensagem: "sem_credito" })).toBe(
      "sem_credito",
    );
    expect(erroDoServidor({ ok: false, erro: "falha", mensagem: "banco_ler_chave" })).toBe("falha");
  });

  it("minutosSegundos", () => {
    expect(minutosSegundos(0)).toBe("0:00");
    expect(minutosSegundos(7.9)).toBe("0:07");
    expect(minutosSegundos(120)).toBe("2:00");
  });
});

/* =============================================================================
   O modo banco da camada de dados
   ============================================================================= */

describe("transcreverResposta no modo banco", () => {
  function servidorSem(extra: Partial<ServidorOnboarding> = {}): ServidorOnboarding {
    return {
      salvarConexao: vi.fn(),
      salvarChaveIA: vi.fn(),
      pedirQr: vi.fn(),
      listarVozes: vi.fn(),
      escolherVoz: vi.fn(),
      desconectarCelular: vi.fn(),
      usarChaveElevenLabs: vi.fn(),
      ...extra,
    };
  }

  function montar(servidor: ServidorOnboarding) {
    vi.useRealTimers();
    const f = criarClienteFalso();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidar = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useDadosOnboardingBanco(f.cliente, servidor), { wrapper });
    return { result, invalidar, queryClient };
  }

  it("sem a função no servidor, não há transcrição (nem microfone)", () => {
    const { result, queryClient } = montar(servidorSem());
    expect(result.current.transcreverResposta).toBeUndefined();
    queryClient.clear();
  });

  it("passa o áudio ao servidor; a chave recusada (ou nenhuma) relê as chaves; sem acesso relê o eu", async () => {
    const transcreverServidor = vi
      .fn<NonNullable<ServidorOnboarding["transcreverResposta"]>>()
      .mockResolvedValueOnce({ ok: true, texto: "oi" })
      .mockResolvedValueOnce({ ok: false, erro: "falha", mensagem: "chave_recusada" })
      .mockResolvedValueOnce({ ok: false, erro: "falha", mensagem: "sem_chave" })
      .mockResolvedValueOnce({ ok: false, erro: "falha", mensagem: "nao_entendi" })
      .mockResolvedValueOnce({ ok: false, erro: "sem_acesso" })
      .mockRejectedValueOnce(new Error("rede"));
    const { result, invalidar, queryClient } = montar(
      servidorSem({ transcreverResposta: transcreverServidor }),
    );
    await waitFor(() => expect(result.current.gravado.dados).toBeDefined());
    invalidar.mockClear();
    const entrada = { audio: new Blob(["x"], { type: "audio/webm" }), duracaoMs: 2000 };

    expect(await result.current.transcreverResposta!(entrada)).toEqual({ ok: true, texto: "oi" });
    expect(transcreverServidor).toHaveBeenCalledWith(entrada);
    expect(invalidar).not.toHaveBeenCalled();

    await result.current.transcreverResposta!(entrada);
    expect(invalidar).toHaveBeenLastCalledWith({ queryKey: CHAVES.chaves });
    invalidar.mockClear();
    await result.current.transcreverResposta!(entrada);
    expect(invalidar).toHaveBeenLastCalledWith({ queryKey: CHAVES.chaves });
    invalidar.mockClear();
    await result.current.transcreverResposta!(entrada);
    expect(invalidar).not.toHaveBeenCalled();
    await result.current.transcreverResposta!(entrada);
    expect(invalidar).toHaveBeenLastCalledWith({ queryKey: CHAVES.eu });
    await expect(result.current.transcreverResposta!(entrada)).rejects.toThrow("rede");
    queryClient.clear();
  });
});
