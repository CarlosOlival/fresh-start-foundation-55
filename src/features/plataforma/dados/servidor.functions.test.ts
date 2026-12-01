import { beforeEach, describe, expect, it, vi } from "vitest";

// createServerFn falso (o mesmo padrão de mensageria/configuracao.functions.test.ts): guarda o
// validator e o handler e devolve uma função que roda os dois com o contexto que o
// requireSupabaseAuth poria lá.
const estado = vi.hoisted(() => ({
  contexto: { supabase: { cliente: "do usuário" }, userId: "u-1" } as Record<string, unknown>,
  pedido: null as Request | null,
  logica: {
    garantirBucketMidiasLogica: vi.fn(),
    pedirEnvioLogica: vi.fn(),
    acordarMotorPelaTelaLogica: vi.fn(),
    marcarLidaNoWhatsAppLogica: vi.fn(),
    apagarContatoLogica: vi.fn(),
    transcreverRespostaOnboardingLogica: vi.fn(),
  },
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validar: (d: unknown) => unknown = (d) => d;
    const construtor = {
      middleware: () => construtor,
      validator: (v: (d: unknown) => unknown) => {
        validar = v;
        return construtor;
      },
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) => async (o: { data: unknown }) =>
          h({ data: validar(o.data), context: estado.contexto }),
    };
    return construtor;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => {
    if (!estado.pedido) throw new Error("sem pedido");
    return estado.pedido;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("./servidor.server", () => estado.logica);

import {
  acordarMotorPelaTela,
  apagarContato,
  formularioDaResposta,
  garantirBucketMidias,
  lerEntradaTranscreverResposta,
  transcreverRespostaOnboarding,
  lerEntradaApagarContato,
  lerEntradaMarcarLida,
  lerEntradaVazia,
  marcarLidaNoWhatsApp,
  pedirEnvio,
  servidorDaPlataforma,
} from "./servidor.functions";

const CTX = { supabase: { cliente: "do usuário" }, userId: "u-1" };
const ID = "c0000000-0000-4000-8000-0000000000c1";

const URL_DO_APP = "https://nina.exemplo.com/_serverFn/abc";

beforeEach(() => {
  for (const f of Object.values(estado.logica)) {
    f.mockReset();
    f.mockResolvedValue({ ok: true });
  }
  estado.pedido = new Request(URL_DO_APP, { method: "POST" });
});

describe("leitura das entradas", () => {
  it("vazia: aceita nada ou {} e recusa campo a mais", () => {
    expect(lerEntradaVazia(undefined)).toEqual({});
    expect(lerEntradaVazia({})).toEqual({});
    expect(() => lerEntradaVazia({ x: 1 })).toThrow("Pedido inválido.");
    expect(() => lerEntradaVazia("x")).toThrow();
  });

  it("conversaId e contatoId: só texto de até 100 letras", () => {
    expect(lerEntradaMarcarLida({ conversaId: ID })).toEqual({ conversaId: ID });
    expect(lerEntradaApagarContato({ contatoId: ` ${ID} ` })).toEqual({ contatoId: ID });
    expect(() => lerEntradaMarcarLida({})).toThrow("Pedido inválido: conversaId.");
    expect(() => lerEntradaApagarContato({ contatoId: 5 })).toThrow("Pedido inválido: contatoId.");
    expect(() => lerEntradaApagarContato({ contatoId: "x".repeat(101) })).toThrow();
    expect(() => lerEntradaApagarContato(null)).toThrow();
  });
});

describe("funções de servidor", () => {
  it("cada uma passa o cliente do usuário e o userId para a lógica", async () => {
    await garantirBucketMidias({ data: {} });
    await pedirEnvio({ data: {} });
    await marcarLidaNoWhatsApp({ data: { conversaId: ID } });
    await apagarContato({ data: { contatoId: ID } });
    expect(estado.logica.garantirBucketMidiasLogica).toHaveBeenCalledWith(CTX);
    expect(estado.logica.pedirEnvioLogica).toHaveBeenCalledWith(CTX);
    expect(estado.logica.marcarLidaNoWhatsAppLogica).toHaveBeenCalledWith(CTX, { conversaId: ID });
    expect(estado.logica.apagarContatoLogica).toHaveBeenCalledWith(CTX, { contatoId: ID });
  });

  it("devolve o resultado da lógica como veio", async () => {
    estado.logica.apagarContatoLogica.mockResolvedValue({ ok: false, erro: "sem_acesso" });
    expect(await apagarContato({ data: { contatoId: ID } })).toEqual({ ok: false, erro: "sem_acesso" });
  });

  it("entrada inválida não chega à lógica", async () => {
    await expect(apagarContato({ data: { contatoId: 1 } as never })).rejects.toThrow();
    expect(estado.logica.apagarContatoLogica).not.toHaveBeenCalled();
  });
});

describe("o toque no motor pela tela (acordarMotorPelaTela e o fim do pedirEnvio)", () => {
  it("passa só o cliente do usuário: o toque vai pela edge, sem nada do pedido (spec-nina-na-edge, §3)", async () => {
    estado.logica.acordarMotorPelaTelaLogica.mockResolvedValue({ ok: true, toque: "tocado" });
    expect(await acordarMotorPelaTela({ data: {} })).toEqual({ ok: true, toque: "tocado" });
    expect(estado.logica.acordarMotorPelaTelaLogica).toHaveBeenCalledWith(CTX);
  });

  it("nem a URL nem o cabeçalho Origin do pedido chegam à lógica", async () => {
    estado.pedido = new Request(URL_DO_APP, {
      method: "POST",
      headers: { origin: "https://outro.exemplo" },
    });
    await acordarMotorPelaTela({ data: {} });
    await pedirEnvio({ data: {} });
    expect(estado.logica.acordarMotorPelaTelaLogica).toHaveBeenCalledWith(CTX);
    expect(estado.logica.pedirEnvioLogica).toHaveBeenCalledWith(CTX);
  });

  it("sem o pedido, o mesmo", async () => {
    estado.pedido = null;
    await acordarMotorPelaTela({ data: {} });
    expect(estado.logica.acordarMotorPelaTelaLogica).toHaveBeenCalledWith(CTX);
  });

  it("entrada com campo a mais não chega à lógica", async () => {
    await expect(
      acordarMotorPelaTela({ data: { origem: "https://outro.exemplo" } as never }),
    ).rejects.toThrow();
    expect(estado.logica.acordarMotorPelaTelaLogica).not.toHaveBeenCalled();
  });
});

describe("servidorDaPlataforma (a prop `servidor` do ProvedorDados)", () => {
  it("liga as 5 funções no formato que a camada de dados chama", async () => {
    estado.logica.marcarLidaNoWhatsAppLogica.mockResolvedValue({ ok: true, marcada: true });
    await servidorDaPlataforma.acordarMotor?.();
    expect(estado.logica.acordarMotorPelaTelaLogica).toHaveBeenCalledTimes(1);
    await servidorDaPlataforma.pedirEnvio?.();
    await servidorDaPlataforma.garantirBucketMidias?.();
    expect(await servidorDaPlataforma.marcarLidaNoWhatsApp?.(ID)).toEqual({ ok: true, marcada: true });
    await servidorDaPlataforma.apagarContato?.(ID);
    expect(estado.logica.pedirEnvioLogica).toHaveBeenCalledTimes(1);
    expect(estado.logica.garantirBucketMidiasLogica).toHaveBeenCalledTimes(1);
    expect(estado.logica.marcarLidaNoWhatsAppLogica).toHaveBeenCalledWith(CTX, { conversaId: ID });
    expect(estado.logica.apagarContatoLogica).toHaveBeenCalledWith(CTX, { contatoId: ID });
  });

  it("pela camada de dados: o apagarContato recusado volta traduzido para a tela", async () => {
    const { QueryClient } = await import("@tanstack/react-query");
    const { criarAcoesBanco } = await import("./ProvedorDados");
    const acoes = criarAcoesBanco({} as never, new QueryClient(), servidorDaPlataforma);

    estado.logica.apagarContatoLogica.mockResolvedValue({ ok: false, erro: "sem_acesso" });
    expect(await acoes.apagarContato(ID)).toEqual({ ok: false, erro: "sem_acesso" });
    estado.logica.apagarContatoLogica.mockResolvedValue({ ok: false, erro: "nao_encontrado" });
    expect(await acoes.apagarContato(ID)).toEqual({ ok: false, erro: "nao_encontrado" });
    estado.logica.apagarContatoLogica.mockResolvedValue({ ok: true });
    expect(await acoes.apagarContato(ID)).toEqual({ ok: true });
  });
});

describe("transcreverRespostaOnboarding (a resposta falada do onboarding)", () => {
  const audio = () => new Blob(["opus"], { type: "audio/ogg;codecs=opus" });

  it("o formulário leva o áudio em binário, com nome e tipo, e a duração em ms inteiros", () => {
    const form = formularioDaResposta({ audio: audio(), duracaoMs: 7_431.6 });
    const arquivo = form.get("audio") as File;
    expect(arquivo).toBeInstanceOf(Blob);
    expect(arquivo.name).toBe("resposta.ogg");
    expect(arquivo.type).toBe("audio/ogg;codecs=opus");
    expect(arquivo.size).toBe(4);
    expect(form.get("duracaoMs")).toBe("7432");
    expect((formularioDaResposta({ audio: new Blob(["x"], { type: "audio/mp4" }), duracaoMs: -3 }).get("audio") as File).name).toBe("resposta.m4a");
    expect(formularioDaResposta({ audio: new Blob(["x"], { type: "audio/mp4" }), duracaoMs: -3 }).get("duracaoMs")).toBe("0");
  });

  it("a leitura aceita só o formulário com um arquivo e a duração em ms", () => {
    const lido = lerEntradaTranscreverResposta(formularioDaResposta({ audio: audio(), duracaoMs: 9000 }));
    expect(lido.mime).toBe("audio/ogg;codecs=opus");
    expect(lido.duracaoMs).toBe(9000);
    expect(lido.audio.size).toBe(4);

    expect(() => lerEntradaTranscreverResposta({ audio: "x", duracaoMs: 1 })).toThrow("Pedido inválido.");
    expect(() => lerEntradaTranscreverResposta(undefined)).toThrow("Pedido inválido.");
    const semAudio = new FormData();
    semAudio.append("audio", "texto, não arquivo");
    semAudio.append("duracaoMs", "10");
    expect(() => lerEntradaTranscreverResposta(semAudio)).toThrow("Pedido inválido: audio.");
    for (const duracao of [null, "", "-1", "1.5", "abc", "9999999999"]) {
      const f = new FormData();
      f.append("audio", audio(), "a.ogg");
      if (duracao !== null) f.append("duracaoMs", duracao);
      expect(() => lerEntradaTranscreverResposta(f)).toThrow("Pedido inválido: duracaoMs.");
    }
  });

  it("passa o cliente do usuário e o áudio lido para a lógica; entrada inválida não chega lá", async () => {
    estado.logica.transcreverRespostaOnboardingLogica.mockResolvedValue({ ok: true, texto: "Olá" });
    const r = await transcreverRespostaOnboarding({
      data: formularioDaResposta({ audio: audio(), duracaoMs: 5000 }),
    });
    expect(r).toEqual({ ok: true, texto: "Olá" });
    const [ctx, entrada] = estado.logica.transcreverRespostaOnboardingLogica.mock.calls[0]!;
    expect(ctx).toEqual(CTX);
    expect(entrada).toMatchObject({ mime: "audio/ogg;codecs=opus", duracaoMs: 5000 });

    estado.logica.transcreverRespostaOnboardingLogica.mockClear();
    await expect(transcreverRespostaOnboarding({ data: {} as never })).rejects.toThrow();
    expect(estado.logica.transcreverRespostaOnboardingLogica).not.toHaveBeenCalled();
  });
});
