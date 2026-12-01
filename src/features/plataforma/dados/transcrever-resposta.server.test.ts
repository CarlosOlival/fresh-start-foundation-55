// @vitest-environment node
// (o servidor: o Blob do Node, com arrayBuffer, como o do Worker; o do jsdom não tem)
import { beforeEach, describe, expect, it, vi } from "vitest";

// A resposta falada do onboarding (o microfone da conversa): a lógica do servidor, com o
// transcrever() da mensageria falso (o formatoDoMime é o de verdade) e o supabaseAdmin falso, que só
// responde as chaves de IA. Nada vai à rede nem ao banco.

type Chave = { id: string; finalidade: string; provedor: string; status: string };

const estado = vi.hoisted(() => ({
  chaves: [] as Chave[],
  /** As chaves depois da chamada ao provedor (o transcrever pode marcar a chave). */
  chavesDepois: null as Chave[] | null,
  erroBanco: false,
  leituras: 0,
  transcrever: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (tabela: string) => {
      if (tabela !== "ia_chaves") throw new Error(`tabela inesperada: ${tabela}`);
      return {
        select: () => ({
          in: async () => {
            estado.leituras += 1;
            if (estado.erroBanco) return { data: null, error: { message: "fora" } };
            const lista =
              estado.leituras > 1 && estado.chavesDepois ? estado.chavesDepois : estado.chaves;
            return { data: lista, error: null };
          },
        }),
      };
    },
  },
}));
vi.mock("@/features/mensageria/ia/transcrever.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/mensageria/ia/transcrever.server")>()),
  transcrever: estado.transcrever,
}));

import { TAXA_AUDIO_RESPOSTA_BPS } from "./resposta-falada";
import {
  MAX_BYTES_AUDIO_RESPOSTA,
  MAX_DURACAO_RESPOSTA_MS,
  MAX_TRANSCRICOES_POR_PESSOA,
  PRAZO_TRANSCRICAO_RESPOSTA_MS,
  esquecerTranscricoes,
  transcreverRespostaOnboardingLogica,
  type ContextoUsuario,
  type EntradaTranscreverResposta,
} from "./servidor.server";

const MEMBRO = "9d1c7a20-0000-4000-8000-000000000001";

function contexto(papel: { membro?: boolean; admin?: boolean } = {}, userId = "u-1") {
  const { membro = true, admin = true } = papel;
  const rpc = vi.fn(async (nome: string) => {
    if (nome === "eh_membro") return { data: membro, error: null };
    if (nome === "eh_admin") return { data: admin && membro, error: null };
    return { data: null, error: { message: "rpc desconhecida" } };
  });
  const consulta = {
    select: () => consulta,
    eq: () => consulta,
    maybeSingle: async () => ({ data: membro ? { id: MEMBRO } : null, error: null }),
  };
  return { supabase: { rpc, from: () => consulta }, userId } as unknown as ContextoUsuario;
}

/** O começo de cada tipo, como o MediaRecorder grava (o resto do arquivo é enchimento). */
const CABECALHOS: Record<string, number[]> = {
  webm: [0x1a, 0x45, 0xdf, 0xa3],
  mp4: [0, 0, 0, 0x24, ...Array.from("ftypisom", (c) => c.charCodeAt(0))],
  ogg: Array.from("OggS", (c) => c.charCodeAt(0)),
};

function audio(
  bytes = 2048,
  tipo = "audio/webm;codecs=opus",
  cabecalho: number[] | null = null,
): EntradaTranscreverResposta {
  const conteudo = new Uint8Array(bytes).fill(7);
  const base = tipo.split(";")[0]!.split("/")[1]!;
  conteudo.set((cabecalho ?? CABECALHOS[base] ?? []).slice(0, bytes));
  const blob = new Blob([conteudo], { type: tipo });
  return { audio: blob, mime: tipo, duracaoMs: 8_000 };
}

const OPENAI_RESPOSTA: Chave = {
  id: "k-resp",
  finalidade: "resposta",
  provedor: "openai",
  status: "ativa",
};
const ANTHROPIC: Chave = {
  id: "k-ant",
  finalidade: "resposta",
  provedor: "anthropic",
  status: "ativa",
};
const VOZ: Chave = { id: "k-voz", finalidade: "voz", provedor: "elevenlabs", status: "ativa" };
const ESCUTA: Chave = { id: "k-esc", finalidade: "transcricao", provedor: "groq", status: "ativa" };

beforeEach(() => {
  estado.chaves = [OPENAI_RESPOSTA];
  estado.chavesDepois = null;
  estado.erroBanco = false;
  estado.leituras = 0;
  estado.transcrever.mockReset();
  estado.transcrever.mockResolvedValue({ texto: "Vendemos móveis planejados" });
  esquecerTranscricoes();
});

describe("transcreverRespostaOnboarding: acesso e limites", () => {
  it("só admin: atendente e quem não é membro recebem sem_acesso, sem transcrever", async () => {
    expect(await transcreverRespostaOnboardingLogica(contexto({ admin: false }), audio())).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
    expect(await transcreverRespostaOnboardingLogica(contexto({ membro: false }), audio())).toEqual(
      {
        ok: false,
        erro: "sem_acesso",
      },
    );
    expect(estado.transcrever).not.toHaveBeenCalled();
  });

  it("até 4 MB e 2 min (com folga de 5 s): acima disso, grande, sem transcrever", async () => {
    const ctx = contexto();
    expect(
      await transcreverRespostaOnboardingLogica(ctx, audio(MAX_BYTES_AUDIO_RESPOSTA + 1)),
    ).toEqual({ ok: false, erro: "falha", mensagem: "grande" });
    expect(
      await transcreverRespostaOnboardingLogica(ctx, { ...audio(), duracaoMs: 125_001 }),
    ).toEqual({ ok: false, erro: "falha", mensagem: "grande" });
    expect(estado.transcrever).not.toHaveBeenCalled();
    // no limite, passa
    expect(
      await transcreverRespostaOnboardingLogica(ctx, {
        ...audio(MAX_BYTES_AUDIO_RESPOSTA),
        duracaoMs: 125_000,
      }),
    ).toEqual({ ok: true, texto: "Vendemos móveis planejados" });
  });

  it("os primeiros bytes têm de ser do tipo informado e de áudio: senão, formato, sem transcrever", async () => {
    const ctx = contexto();
    const pdf = Array.from("%PDF-1.7", (c) => c.charCodeAt(0));
    for (const entrada of [
      audio(2048, "audio/webm", CABECALHOS["mp4"]!), // MP4 dizendo que é WebM
      audio(2048, "audio/mp4", CABECALHOS["webm"]!), // WebM dizendo que é MP4
      audio(2048, "audio/ogg", pdf), // um PDF dizendo que é áudio
      audio(2048, "audio/webm", []), // nada reconhecível
    ]) {
      expect(await transcreverRespostaOnboardingLogica(ctx, entrada)).toEqual({
        ok: false,
        erro: "falha",
        mensagem: "formato",
      });
    }
    expect(estado.transcrever).not.toHaveBeenCalled();
    // os três que o navegador grava passam
    for (const tipo of ["audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) {
      expect(await transcreverRespostaOnboardingLogica(ctx, audio(2048, tipo))).toMatchObject({
        ok: true,
      });
    }
  });

  it("o teto é 1 MiB (32 kbps × 2 min = 480 kB, com folga)", () => {
    expect(MAX_BYTES_AUDIO_RESPOSTA).toBe(1024 * 1024);
    expect((TAXA_AUDIO_RESPOSTA_BPS * MAX_DURACAO_RESPOSTA_MS) / 1000 / 8).toBe(480_000);
    expect(MAX_BYTES_AUDIO_RESPOSTA).toBeGreaterThan(2 * 480_000);
  });

  it("formato recusado ou áudio vazio: formato, sem transcrever", async () => {
    const ctx = contexto();
    expect(await transcreverRespostaOnboardingLogica(ctx, audio(2048, "video/x-matroska"))).toEqual(
      {
        ok: false,
        erro: "falha",
        mensagem: "formato",
      },
    );
    expect(await transcreverRespostaOnboardingLogica(ctx, audio(0))).toEqual({
      ok: false,
      erro: "falha",
      mensagem: "formato",
    });
    expect(estado.transcrever).not.toHaveBeenCalled();
  });

  it("sem chave que transcreva (só Anthropic, ou chaves removidas e inválidas): sem_chave, sem custo", async () => {
    const ctx = contexto();
    for (const chaves of [
      [],
      [ANTHROPIC],
      [ANTHROPIC, { ...VOZ, status: "removida" }],
      [
        { ...OPENAI_RESPOSTA, status: "invalida" },
        { ...ESCUTA, status: "removida" },
      ],
    ]) {
      estado.chaves = chaves;
      expect(await transcreverRespostaOnboardingLogica(ctx, audio())).toEqual({
        ok: false,
        erro: "falha",
        mensagem: "sem_chave",
      });
    }
    expect(estado.transcrever).not.toHaveBeenCalled();
  });

  it("transcreve com a escuta, com a resposta OpenAI/OpenRouter ou com a voz (Anthropic + voz serve)", async () => {
    const ctx = contexto();
    for (const chaves of [
      [ESCUTA, ANTHROPIC],
      [OPENAI_RESPOSTA],
      [ANTHROPIC, VOZ],
      [{ ...VOZ, status: "sem_credito" }],
    ]) {
      estado.chaves = chaves;
      expect(await transcreverRespostaOnboardingLogica(ctx, audio())).toMatchObject({ ok: true });
    }
    expect(estado.transcrever).toHaveBeenCalledTimes(4);
  });

  it("o transcrever recebe os bytes, o tipo sem os codecs e o prazo de 30 s (sem conversa nem rodada)", async () => {
    const agora = Date.now();
    await transcreverRespostaOnboardingLogica(contexto(), audio(10, "audio/ogg;codecs=opus"));
    const [bytes, mime, opcoes] = estado.transcrever.mock.calls[0]!;
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect((bytes as Uint8Array).byteLength).toBe(10);
    expect(mime).toBe("audio/ogg");
    expect(Object.keys(opcoes)).toEqual(["fimEm"]);
    expect(opcoes.fimEm).toBeGreaterThanOrEqual(agora + PRAZO_TRANSCRICAO_RESPOSTA_MS);
    expect(opcoes.fimEm).toBeLessThan(agora + PRAZO_TRANSCRICAO_RESPOSTA_MS + 5_000);
  });
});

describe("transcreverRespostaOnboarding: o que o transcrever devolve", () => {
  it("texto: volta numa linha, sem espaços repetidos", async () => {
    estado.transcrever.mockResolvedValue({ texto: "  Atendemos   de segunda\na sexta.  " });
    expect(await transcreverRespostaOnboardingLogica(contexto(), audio())).toEqual({
      ok: true,
      texto: "Atendemos de segunda a sexta.",
    });
  });

  it("passageiro (tempo, 429, 5xx): demorou", async () => {
    estado.transcrever.mockResolvedValue({ erro: "passageiro" });
    expect(await transcreverRespostaOnboardingLogica(contexto(), audio())).toEqual({
      ok: false,
      erro: "falha",
      mensagem: "demorou",
    });
  });

  it("sem transcrição com a chave marcada como inválida (o 401): chave_recusada", async () => {
    estado.transcrever.mockResolvedValue({ erro: "audio_sem_transcricao" });
    estado.chavesDepois = [{ ...OPENAI_RESPOSTA, status: "invalida" }];
    expect(await transcreverRespostaOnboardingLogica(contexto(), audio())).toEqual({
      ok: false,
      erro: "falha",
      mensagem: "chave_recusada",
    });
    // a escuta recusada, e a voz segue na ordem: a chave usada mudou, também é recusa
    estado.leituras = 0;
    estado.chaves = [ESCUTA, VOZ];
    estado.chavesDepois = [{ ...ESCUTA, status: "invalida" }, VOZ];
    expect(await transcreverRespostaOnboardingLogica(contexto(), audio())).toMatchObject({
      mensagem: "chave_recusada",
    });
  });

  it("sem transcrição com a chave sem crédito: sem_credito", async () => {
    estado.transcrever.mockResolvedValue({ erro: "audio_sem_transcricao" });
    estado.chavesDepois = [{ ...OPENAI_RESPOSTA, status: "sem_credito" }];
    expect(await transcreverRespostaOnboardingLogica(contexto(), audio())).toEqual({
      ok: false,
      erro: "falha",
      mensagem: "sem_credito",
    });
  });

  it("sem transcrição com a mesma chave em uso (áudio mudo, formato que o provedor recusou): nao_entendi", async () => {
    estado.transcrever.mockResolvedValue({ erro: "audio_sem_transcricao" });
    expect(await transcreverRespostaOnboardingLogica(contexto(), audio())).toEqual({
      ok: false,
      erro: "falha",
      mensagem: "nao_entendi",
    });
    estado.transcrever.mockResolvedValue({ texto: "   " });
    expect(await transcreverRespostaOnboardingLogica(contexto(), audio())).toMatchObject({
      mensagem: "nao_entendi",
    });
  });

  it("o banco fora ao ler as chaves: falha com o código, sem transcrever", async () => {
    estado.erroBanco = true;
    expect(await transcreverRespostaOnboardingLogica(contexto(), audio())).toEqual({
      ok: false,
      erro: "falha",
      mensagem: "banco_ler_chave",
    });
    expect(estado.transcrever).not.toHaveBeenCalled();
  });
});

describe("transcreverRespostaOnboarding: chamadas ao mesmo tempo", () => {
  it(`até ${MAX_TRANSCRICOES_POR_PESSOA} por pessoa; a seguinte recebe ocupado; ao terminar, libera`, async () => {
    const pendentes: ((v: unknown) => void)[] = [];
    estado.transcrever.mockImplementation(() => new Promise((ok) => pendentes.push(ok)));
    const ctx = contexto();
    // uma de cada vez até o provedor (no vitest, duas importações dinâmicas do módulo com mock ao
    // mesmo tempo podem cair no original)
    const a = transcreverRespostaOnboardingLogica(ctx, audio());
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    const b = transcreverRespostaOnboardingLogica(ctx, audio());
    await vi.waitFor(() => expect(pendentes).toHaveLength(2));
    expect(await transcreverRespostaOnboardingLogica(ctx, audio())).toEqual({
      ok: false,
      erro: "falha",
      mensagem: "ocupado",
    });
    // outra pessoa não espera na fila desta
    const outra = transcreverRespostaOnboardingLogica(contexto({}, "u-2"), audio());
    await vi.waitFor(() => expect(pendentes).toHaveLength(3));

    for (const ok of pendentes) ok({ texto: "pronto" });
    expect(await a).toEqual({ ok: true, texto: "pronto" });
    expect(await b).toEqual({ ok: true, texto: "pronto" });
    expect(await outra).toEqual({ ok: true, texto: "pronto" });

    estado.transcrever.mockResolvedValue({ texto: "de novo" });
    expect(await transcreverRespostaOnboardingLogica(ctx, audio())).toEqual({
      ok: true,
      texto: "de novo",
    });
  });

  it("a vaga volta também quando a transcrição falha ou lança", async () => {
    estado.transcrever.mockRejectedValue(new Error("Falhou de um jeito inesperado."));
    const ctx = contexto();
    for (let i = 0; i < MAX_TRANSCRICOES_POR_PESSOA + 1; i++) {
      expect(await transcreverRespostaOnboardingLogica(ctx, audio())).toEqual({
        ok: false,
        erro: "falha",
        mensagem: "transcricao_indisponivel",
      });
    }
    estado.chaves = [];
    expect(await transcreverRespostaOnboardingLogica(ctx, audio())).toMatchObject({
      mensagem: "sem_chave",
    });
    estado.chaves = [OPENAI_RESPOSTA];
    estado.transcrever.mockResolvedValue({ texto: "ok" });
    expect(await transcreverRespostaOnboardingLogica(ctx, audio())).toEqual({
      ok: true,
      texto: "ok",
    });
  });
});
