// @vitest-environment node
// O preparo antes da 1ª conta (preparo.server.ts; spec, §3, "Primeira conta"),
// com o motor de verdade sobre um banco lento: a preparar_copia() leva 5 s. A página (src/server.ts)
// para de esperar em 2 s; o cadastro espera o preparo terminar antes de criar a conta.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({
  /** quanto a preparar_copia demora, em ms; null = nunca responde */
  demora: 5_000 as number | null,
  resposta: { data: "preparada", error: null } as { data: unknown; error: unknown },
  rpcs: [] as string[],
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: (nome: string) => {
      banco.rpcs.push(nome);
      if (banco.demora === null) return new Promise(() => {});
      return new Promise((ok) => setTimeout(() => ok(banco.resposta), banco.demora!));
    },
  },
}));

type Preparo = typeof import("./preparo.server");
let preparo: Preparo;

beforeEach(async () => {
  banco.demora = 5_000;
  banco.resposta = { data: "preparada", error: null };
  banco.rpcs = [];
  // o preparo lembrado é de cada instância: um motor novo por teste
  vi.resetModules();
  preparo = await import("./preparo.server");
  // o motor carregado antes do relógio falso: o import dentro da lógica volta do cache
  await import("@/features/mensageria/nucleo/motor.server");
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Roda a promessa com o relógio falso e diz quando ela terminou (ms desde o começo). */
async function medir<T>(
  p: Promise<T>,
  ateMs: number,
): Promise<{ valor: T | null; emMs: number | null }> {
  const inicio = Date.now();
  let valor: T | null = null;
  let emMs: number | null = null;
  void p.then((v) => {
    valor = v;
    emMs = Date.now() - inicio;
  });
  await vi.advanceTimersByTimeAsync(ateMs);
  return { valor, emMs };
}

describe("prepararCadastroLogica: o cadastro espera a cópia preparada", () => {
  it("banco lento (5 s): espera o preparo inteiro, passando dos 2 s da página, e libera a conta", async () => {
    const r = await medir(preparo.prepararCadastroLogica(), 10_000);
    expect(r.valor).toEqual({ ok: true });
    expect(r.emMs).toBe(5_000);
    expect(banco.rpcs).toEqual(["preparar_copia"]);
  });

  it("o cadastro chega com o preparo da página ainda correndo: espera a mesma chamada, sem outra", async () => {
    const { prepararCopia } = await import("@/features/mensageria/nucleo/motor.server");
    // a 1ª página pediu o preparo; 2 s depois, desistiu de esperar e mostrou o cadastro
    void prepararCopia();
    await vi.advanceTimersByTimeAsync(2_000);
    const r = await medir(preparo.prepararCadastroLogica(), 10_000);
    expect(r.valor).toEqual({ ok: true });
    // termina junto com o preparo que já corria (5 s desde o começo)
    expect(r.emMs).toBe(3_000);
    expect(banco.rpcs).toEqual(["preparar_copia"]);
  });

  it("a cópia já preparada (pronta): libera na hora", async () => {
    banco.demora = 0;
    banco.resposta = { data: "pronta", error: null };
    expect((await medir(preparo.prepararCadastroLogica(), 10)).valor).toEqual({ ok: true });
  });

  it("o preparo que falha: a conta não é criada (preparo_falhou), e a próxima tentativa, passada a pausa, pede de novo", async () => {
    banco.demora = 0;
    banco.resposta = { data: null, error: { code: "57014", message: "x" } };
    expect((await medir(preparo.prepararCadastroLogica(), 10)).valor).toEqual({
      ok: false,
      erro: "preparo_falhou",
    });
    banco.resposta = { data: "preparada", error: null };
    await vi.advanceTimersByTimeAsync(preparo.PAUSA_APOS_FALHA_MS);
    expect((await medir(preparo.prepararCadastroLogica(), 10)).valor).toEqual({ ok: true });
    expect(banco.rpcs).toEqual(["preparar_copia", "preparar_copia"]);
  });

  describe("a pausa depois de uma falha (a mesma da página: 30 s por instância)", () => {
    const FALHA = { ok: false, erro: "preparo_falhou" };

    it("a falha rápida do banco: nos 30 s seguintes, o cadastro responde o tente de novo sem pedir o preparo", async () => {
      banco.demora = 0;
      banco.resposta = { data: null, error: { code: "57014", message: "x" } };
      expect((await medir(preparo.prepararCadastroLogica(), 10)).valor).toEqual(FALHA);
      expect(preparo.PAUSA_APOS_FALHA_MS).toBe(30_000);
      // o banco voltou, mas a pausa vale: nada vai ao banco
      banco.resposta = { data: "preparada", error: null };
      for (let i = 0; i < 5; i++) {
        const r = await medir(preparo.prepararCadastroLogica(), 0);
        // na hora, sem esperar relógio nenhum
        expect(r).toEqual({ valor: FALHA, emMs: 0 });
      }
      await vi.advanceTimersByTimeAsync(preparo.PAUSA_APOS_FALHA_MS - 11);
      expect((await medir(preparo.prepararCadastroLogica(), 0)).valor).toEqual(FALHA);
      expect(banco.rpcs).toEqual(["preparar_copia"]);
      // 30 s depois da falha: pede de novo, e o sucesso tira a pausa
      await vi.advanceTimersByTimeAsync(1);
      expect((await medir(preparo.prepararCadastroLogica(), 10)).valor).toEqual({ ok: true });
      expect((await medir(preparo.prepararCadastroLogica(), 10)).valor).toEqual({ ok: true });
      expect(banco.rpcs).toEqual(["preparar_copia", "preparar_copia"]);
    });

    it("o teto também conta como falha: a pausa vale, e o preparo que corria segue sendo o mesmo", async () => {
      banco.demora = null;
      expect((await medir(preparo.prepararCadastroLogica(), 25_000)).valor).toEqual(FALHA);
      expect((await medir(preparo.prepararCadastroLogica(), 0)).valor).toEqual(FALHA);
      await vi.advanceTimersByTimeAsync(preparo.PAUSA_APOS_FALHA_MS);
      // passada a pausa, espera de novo o preparo que ainda corre na instância (sem outro pedido)
      expect((await medir(preparo.prepararCadastroLogica(), 25_000)).valor).toEqual(FALHA);
      expect(banco.rpcs).toEqual(["preparar_copia"]);
    });

    it("cadastros ao mesmo tempo dividem o mesmo preparo (um pedido ao banco)", async () => {
      const a = preparo.prepararCadastroLogica();
      const b = preparo.prepararCadastroLogica();
      expect(b).toBe(a);
      const [ra, rb] = await Promise.all([medir(a, 10_000), medir(b, 0)]);
      expect(ra.valor).toEqual({ ok: true });
      expect(rb.valor).toEqual({ ok: true });
      expect(banco.rpcs).toEqual(["preparar_copia"]);
    });

    it("o preparo que falha divide a falha com quem chegou junto, e a pausa começa no fim dele", async () => {
      banco.resposta = { data: null, error: { code: "57014", message: "x" } };
      const a = preparo.prepararCadastroLogica();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(preparo.prepararCadastroLogica()).toBe(a);
      expect((await medir(a, 3_000)).valor).toEqual(FALHA);
      // a falha veio aos 5 s: aos 34,999 s ainda está na pausa
      await vi.advanceTimersByTimeAsync(preparo.PAUSA_APOS_FALHA_MS - 1);
      expect((await medir(preparo.prepararCadastroLogica(), 0)).valor).toEqual(FALHA);
      expect(banco.rpcs).toEqual(["preparar_copia"]);
    });
  });

  it("o banco que não responde: desiste no teto largo (20 s), sem criar a conta", async () => {
    banco.demora = null;
    const r = await medir(preparo.prepararCadastroLogica(), 25_000);
    expect(r.valor).toEqual({ ok: false, erro: "preparo_falhou" });
    expect(r.emMs).toBe(preparo.TETO_PREPARO_CADASTRO_MS);
    expect(preparo.TETO_PREPARO_CADASTRO_MS).toBeGreaterThan(2_000);
  });
});
