// Rota do worker (src/routes/api/public/cron/mensageria.ts), que chama o handler de
// nucleo/worker.server.ts (processarWorker) com o destino do motor na edge do ref do .env
// (motor-site.server.ts, ambienteDoSite; spec, §3). O teste fica aqui, e não ao lado da rota, porque o
// gerador de rotas do TanStack leria um .test.ts dentro de src/routes como rota. No fim, a paridade
// com a função nina-worker da edge (src/edge/worker.server.ts): o mesmo pedido, a mesma resposta.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rodarLaco: vi.fn(),
  achouTrabalho: vi.fn(),
  marcarWorkerVisto: vi.fn(),
  conferirChaveDoMotor: vi.fn(),
  prepararCopia: vi.fn(),
  pendenciasDoMotor: vi.fn(),
  acordarMotor: vi.fn(),
  esperarJanelaDoToque: vi.fn(),
  fecharLigacoesPresas: vi.fn(),
  // na edge: o toque com o destino da edge, o preparo com o endereço e o bastão com o destino
  tocarMotor: vi.fn(),
  garantirEdge: vi.fn(),
  passarBastao: vi.fn(),
}));
vi.mock("@/features/mensageria/nucleo/ciclo.server", () => ({
  rodarLaco: m.rodarLaco,
  achouTrabalho: m.achouTrabalho,
  ORCAMENTO_LACO_MS: 45_000,
}));
vi.mock("@/features/mensageria/nucleo/banco.server", () => ({
  marcarWorkerVisto: m.marcarWorkerVisto,
}));
// o motor de verdade (a regra de renovar e o teto), com o banco falso por baixo
vi.mock("@/features/mensageria/nucleo/motor.server", async (original) => ({
  ...(await original<typeof import("@/features/mensageria/nucleo/motor.server")>()),
  conferirChaveDoMotor: m.conferirChaveDoMotor,
  prepararCopia: m.prepararCopia,
  pendenciasDoMotor: m.pendenciasDoMotor,
  // o toque antigo (com ou sem origem): a rota do site não o usa mais
  acordarMotor: m.acordarMotor,
  // a espera da janela do "recente" (até ~41,5 s) não roda nos testes sem relógio falso; os testes
  // dela usam a de verdade (esperaDeVerdade)
  esperarJanelaDoToque: m.esperarJanelaDoToque,
  tocarMotor: m.tocarMotor,
  garantirEdge: m.garantirEdge,
  // o de verdade, espionado (beforeEach): a edge o chama com o destino dela
  passarBastao: m.passarBastao,
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/features/mensageria/ligacoes/presas.server", () => ({
  fecharLigacoesPresas: m.fecharLigacoesPresas,
}));

const { esperarJanelaDoToque: esperaDeVerdade, passarBastao: bastaoDeVerdade } =
  await vi.importActual<typeof import("@/features/mensageria/nucleo/motor.server")>(
    "@/features/mensageria/nucleo/motor.server",
  );

const { Route } = await import("@/routes/api/public/cron/mensageria");
const { tratar } = await import("@/edge/worker.server");

type Handler = (ctx: { request: Request }) => Promise<Response>;
const post = (Route.options as unknown as { server: { handlers: { POST: Handler } } }).server
  .handlers.POST;

const SEGREDO_FALSO = "segredo-de-teste-do-cron";
/**
 * O destino do motor na rota do site, desde a ativação da edge (spec, §3): a
 * nina-worker do ref do .env (motor-site.server.ts, ambienteDoSite), nunca a origem do pedido.
 */
const REF_SITE = import.meta.env["VITE_SUPABASE_PROJECT_ID"] as string;
const DESTINO_SITE = { via: "edge", ref: REF_SITE };

const CHAVE_DO_MOTOR = "a".repeat(64);

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.rodarLaco.mockResolvedValue({ duracao_ms: 1, passadas: 3 });
  m.achouTrabalho.mockReturnValue(false);
  m.marcarWorkerVisto.mockResolvedValue(true);
  m.conferirChaveDoMotor.mockImplementation(async (c: string | null) => c === CHAVE_DO_MOTOR);
  m.prepararCopia.mockResolvedValue("pronta");
  // sem pendência nenhuma: não renova
  m.pendenciasDoMotor.mockResolvedValue({
    proximoEm: null,
    vencidoDesde: null,
    atrasadoDesde: null,
  });
  m.acordarMotor.mockResolvedValue("tocado");
  m.esperarJanelaDoToque.mockResolvedValue(undefined);
  m.fecharLigacoesPresas.mockResolvedValue("nenhuma");
  m.tocarMotor.mockResolvedValue("tocado");
  m.garantirEdge.mockResolvedValue(undefined);
  m.passarBastao.mockImplementation(bastaoDeVerdade);
  vi.stubEnv("LOVABLE_CRON_SECRET", SEGREDO_FALSO);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const pedido = (auth?: string, motor?: string) => {
  const headers: Record<string, string> = {};
  if (auth) headers["authorization"] = auth;
  if (motor !== undefined) headers["x-nina-motor"] = motor;
  return new Request("https://app.exemplo/api/public/cron/mensageria", { method: "POST", headers });
};

describe("POST /api/public/cron/mensageria", () => {
  it("sem o ref do .env (fora do formato): 500, sem autenticar nem rodar nada (sem fallback)", async () => {
    vi.stubEnv("VITE_SUPABASE_PROJECT_ID", "ref-invalido");
    const erros = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await post({ request: pedido(`Bearer ${SEGREDO_FALSO}`) });
      expect(r.status).toBe(500);
      expect(m.rodarLaco).not.toHaveBeenCalled();
      expect(m.garantirEdge).not.toHaveBeenCalled();
      expect(m.acordarMotor).not.toHaveBeenCalled();
    } finally {
      erros.mockRestore();
    }
  });

  it("sem o segredo: 401 e o ciclo não roda", async () => {
    const r = await post({ request: pedido() });
    expect(r.status).toBe(401);
    expect(m.rodarLaco).not.toHaveBeenCalled();
    expect(m.marcarWorkerVisto).not.toHaveBeenCalled();
  });

  it("segredo errado: 401", async () => {
    const r = await post({ request: pedido("Bearer outro") });
    expect(r.status).toBe(401);
    expect(m.rodarLaco).not.toHaveBeenCalled();
  });

  it("com o segredo: roda o laço contado do início do pedido e só então devolve o resumo", async () => {
    // o relógio anda 700 ms entre a 1ª linha do handler e o laço (autenticação e import)
    let agora = 5_000_000;
    const relogio = vi.spyOn(Date, "now").mockImplementation(() => {
      const t = agora;
      agora += 700;
      return t;
    });
    try {
      const r = await post({ request: pedido(`Bearer ${SEGREDO_FALSO}`) });
      expect(r.status).toBe(200);
      expect(m.rodarLaco).toHaveBeenCalledTimes(1);
      // o orçamento (45 s) é o do ciclo; a rota passa o início (a 1ª leitura do relógio) e quem
      // passa o bastão no trecho final
      expect(m.rodarLaco).toHaveBeenCalledWith({
        inicioEm: 5_000_000,
        passarBastao: expect.any(Function),
      });
      await expect(r.json()).resolves.toEqual({
        duracao_ms: 1,
        passadas: 3,
        toque: null,
        presas: "nenhuma",
      });
    } finally {
      relogio.mockRestore();
    }
  });

  it("cada chamada grava o worker_visto_em sem esperar antes do laço", async () => {
    // a gravação fica pendurada: o laço começa mesmo assim
    let soltar: (v: boolean) => void = () => {};
    m.marcarWorkerVisto.mockReturnValueOnce(new Promise<boolean>((ok) => (soltar = ok)));
    let lacoComecou = false;
    m.rodarLaco.mockImplementationOnce(async () => {
      lacoComecou = true;
      soltar(true);
      return { duracao_ms: 1, passadas: 1 };
    });
    const r = await post({ request: pedido(`Bearer ${SEGREDO_FALSO}`) });
    expect(lacoComecou).toBe(true);
    expect(m.marcarWorkerVisto).toHaveBeenCalledTimes(1);
    expect(r.status).toBe(200);

    await post({ request: pedido(`Bearer ${SEGREDO_FALSO}`) });
    expect(m.marcarWorkerVisto).toHaveBeenCalledTimes(2);
  });

  it("falha ao gravar o worker_visto_em não muda a resposta do laço", async () => {
    m.marcarWorkerVisto.mockRejectedValueOnce(new Error("inesperado"));
    const r = await post({ request: pedido(`Bearer ${SEGREDO_FALSO}`) });
    expect(r.status).toBe(200);
    expect(m.rodarLaco).toHaveBeenCalledTimes(1);
    await expect(r.json()).resolves.toEqual({
      duracao_ms: 1,
      passadas: 3,
      toque: null,
      presas: "nenhuma",
    });
  });
});

describe("o toque do motor (x-nina-motor)", () => {
  it("chave certa: roda o laço, sem o Bearer do Lovable", async () => {
    vi.stubEnv("LOVABLE_CRON_SECRET", "");
    const r = await post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
    expect(r.status).toBe(200);
    expect(m.conferirChaveDoMotor).toHaveBeenCalledWith(CHAVE_DO_MOTOR);
    expect(m.rodarLaco).toHaveBeenCalledTimes(1);
    expect(m.marcarWorkerVisto).toHaveBeenCalledTimes(1);
  });

  it("chave errada: 401, mesmo com o Bearer certo junto (com o cabeçalho, a chave decide)", async () => {
    const r = await post({ request: pedido(`Bearer ${SEGREDO_FALSO}`, "b".repeat(64)) });
    expect(r.status).toBe(401);
    expect(m.rodarLaco).not.toHaveBeenCalled();
    expect(m.marcarWorkerVisto).not.toHaveBeenCalled();
    expect(m.garantirEdge).not.toHaveBeenCalled();
  });

  it("cabeçalho vazio: 401", async () => {
    const r = await post({ request: pedido(`Bearer ${SEGREDO_FALSO}`, "") });
    expect(r.status).toBe(401);
    expect(m.rodarLaco).not.toHaveBeenCalled();
  });

  it("o Bearer do Lovable continua valendo, sem consultar a chave do motor", async () => {
    const r = await post({ request: pedido(`Bearer ${SEGREDO_FALSO}`) });
    expect(r.status).toBe(200);
    expect(m.conferirChaveDoMotor).not.toHaveBeenCalled();
    expect(m.rodarLaco).toHaveBeenCalledTimes(1);
  });

  it("prepara a cópia e registra a edge junto com o worker_visto_em, sem esperar antes do laço", async () => {
    let soltar: (v: string) => void = () => {};
    m.garantirEdge.mockReturnValueOnce(new Promise<string>((ok) => (soltar = ok)));
    let lacoComecou = false;
    m.rodarLaco.mockImplementationOnce(async () => {
      lacoComecou = true;
      expect(m.garantirEdge).toHaveBeenCalledTimes(1);
      expect(m.marcarWorkerVisto).toHaveBeenCalledTimes(1);
      soltar("preparada");
      return { duracao_ms: 1, passadas: 1 };
    });
    const r = await post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
    expect(lacoComecou).toBe(true);
    expect(r.status).toBe(200);
  });

  it("a cópia (ou o registro) que falha não muda a resposta", async () => {
    m.garantirEdge.mockRejectedValueOnce(new Error("inesperado"));
    const r = await post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
    expect(r.status).toBe(200);
    await expect(r.json()).resolves.toEqual({
      duracao_ms: 1,
      passadas: 3,
      toque: null,
      presas: "nenhuma",
    });
  });
});

describe("a renovação do toque no fim do laço", () => {
  const AGORA = Date.parse("2026-11-03T12:00:00Z");
  const MIN = 60_000;
  const pendencias = (p: { proximoEm?: number; vencidoDesde?: number }) => ({
    proximoEm: p.proximoEm ?? null,
    vencidoDesde: p.vencidoDesde ?? null,
    atrasadoDesde: p.vencidoDesde ?? null,
  });

  async function fimDoLaco(): Promise<{ toque: unknown }> {
    const relogio = vi.spyOn(Date, "now").mockReturnValue(AGORA);
    try {
      const r = await post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
      expect(r.status).toBe(200);
      return (await r.json()) as { toque: unknown };
    } finally {
      relogio.mockRestore();
    }
  }

  it("item que fica pronto nos próximos 10 min: renova pela edge do site (tocarMotor, renovar)", async () => {
    m.pendenciasDoMotor.mockResolvedValue(pendencias({ proximoEm: AGORA + 10 * MIN }));
    const corpo = await fimDoLaco();
    expect(m.tocarMotor).toHaveBeenCalledTimes(1);
    expect(m.tocarMotor).toHaveBeenCalledWith(DESTINO_SITE, { renovar: true, tetoMs: 3_000 });
    expect(corpo).toEqual({ duracao_ms: 1, passadas: 3, toque: "tocado", presas: "nenhuma" });
  });

  it("as ligações presas correm junto com o laço, com o prazo da chamada, e a falha não derruba a rota", async () => {
    const corpo = await fimDoLaco();
    expect(m.fecharLigacoesPresas).toHaveBeenCalledWith({
      fimEm: AGORA + 30_000,
      destino: DESTINO_SITE,
    });
    expect(corpo).toMatchObject({ presas: "nenhuma" });
    m.fecharLigacoesPresas.mockRejectedValueOnce(new Error("x"));
    expect(await fimDoLaco()).toMatchObject({ presas: "falhou" });
  });

  it("com o bastão passado no laço, responde já: sem ler pendências nem renovar", async () => {
    m.rodarLaco.mockResolvedValue({ duracao_ms: 1, passadas: 3, bastao: true });
    m.pendenciasDoMotor.mockResolvedValue(pendencias({ proximoEm: AGORA + 1_000 }));
    const corpo = await fimDoLaco();
    expect(m.tocarMotor).not.toHaveBeenCalled();
    expect(m.pendenciasDoMotor).not.toHaveBeenCalled();
    // as presas seguem depois da resposta: o bastão não espera por elas
    expect(corpo).toEqual({
      duracao_ms: 1,
      passadas: 3,
      bastao: true,
      toque: null,
      presas: "segundo_plano",
    });
  });

  it("item vencido há menos de 10 min: renova", async () => {
    m.pendenciasDoMotor.mockResolvedValue(pendencias({ vencidoDesde: AGORA - 10 * MIN + 1 }));
    m.tocarMotor.mockResolvedValue("recente");
    const corpo = await fimDoLaco();
    expect(m.tocarMotor).toHaveBeenCalledWith(DESTINO_SITE, { renovar: true, tetoMs: 3_000 });
    expect(corpo.toque).toBe("recente");
  });

  it("trabalho achado no laço, com pendência sobrando (mesmo velha ou longe): renova", async () => {
    m.achouTrabalho.mockReturnValue(true);
    m.pendenciasDoMotor.mockResolvedValue(pendencias({ vencidoDesde: AGORA - 60 * MIN }));
    const corpo = await fimDoLaco();
    expect(m.achouTrabalho).toHaveBeenCalledWith({ duracao_ms: 1, passadas: 3 });
    expect(m.tocarMotor).toHaveBeenCalledWith(DESTINO_SITE, { renovar: true, tetoMs: 3_000 });
    expect(corpo.toque).toBe("tocado");
  });

  it("item vencido há mais de 10 min, sem trabalho achado: não renova", async () => {
    m.pendenciasDoMotor.mockResolvedValue(pendencias({ vencidoDesde: AGORA - 10 * MIN }));
    const corpo = await fimDoLaco();
    expect(m.tocarMotor).not.toHaveBeenCalled();
    expect(corpo.toque).toBeNull();
  });

  it("item pronto daqui a mais de 10 min, sem trabalho: não renova", async () => {
    m.pendenciasDoMotor.mockResolvedValue(pendencias({ proximoEm: AGORA + 10 * MIN + 1 }));
    await fimDoLaco();
    expect(m.tocarMotor).not.toHaveBeenCalled();
  });

  it("trabalho achado sem pendência sobrando: não renova", async () => {
    m.achouTrabalho.mockReturnValue(true);
    await fimDoLaco();
    expect(m.tocarMotor).not.toHaveBeenCalled();
  });

  it("sem a leitura das pendências: renova só se o laço achou trabalho", async () => {
    m.pendenciasDoMotor.mockResolvedValue(null);
    await fimDoLaco();
    expect(m.tocarMotor).not.toHaveBeenCalled();
    m.achouTrabalho.mockReturnValue(true);
    await fimDoLaco();
    expect(m.tocarMotor).toHaveBeenCalledTimes(1);
  });

  it("a leitura das pendências que não volta tem teto de 2 s", async () => {
    vi.useFakeTimers();
    try {
      m.pendenciasDoMotor.mockReturnValue(new Promise(() => {}));
      m.achouTrabalho.mockReturnValue(true);
      const resposta = post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
      await vi.advanceTimersByTimeAsync(1_999);
      expect(m.tocarMotor).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      const r = await resposta;
      expect(r.status).toBe(200);
      expect(m.tocarMotor).toHaveBeenCalledWith(DESTINO_SITE, { renovar: true, tetoMs: 3_000 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("o fim do laço ocioso não perde o toque do webhook (a janela do recente)", () => {
  const T0 = Date.parse("2026-11-03T12:00:00Z");

  afterEach(() => {
    vi.useRealTimers();
  });

  it("espera vistoEm + 41,5 s antes de ler as pendências, e renova com a conversa armada no fim", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    m.esperarJanelaDoToque.mockImplementation(esperaDeVerdade);
    // o laço ocioso acaba em 38,5 s, sem trabalho
    m.rodarLaco.mockImplementation(async () => {
      vi.setSystemTime(T0 + 38_500);
      return { duracao_ms: 38_500, passadas: 13 };
    });
    // o lead responde em 39 s: o webhook grava, arma a conversa (pronta em 39 s + 15 s) e leva
    // "recente" (o visto tem 39 s); só uma leitura feita depois disso enxerga a conversa
    const leituras: number[] = [];
    m.pendenciasDoMotor.mockImplementation(async () => {
      leituras.push(Date.now());
      return {
        proximoEm: Date.now() >= T0 + 39_000 ? T0 + 54_000 : null,
        vencidoDesde: null,
        atrasadoDesde: null,
      };
    });
    const resposta = post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
    await vi.advanceTimersByTimeAsync(10_000);
    const r = await resposta;
    expect(m.marcarWorkerVisto).toHaveBeenCalledWith(new Date(T0));
    expect(leituras).toHaveLength(1);
    expect(leituras[0]).toBeGreaterThanOrEqual(T0 + 41_500);
    expect(m.tocarMotor).toHaveBeenCalledWith(DESTINO_SITE, { renovar: true, tetoMs: 3_000 });
    await expect(r.json()).resolves.toMatchObject({ toque: "tocado" });
  });

  it("o laço ocupado que já passou da janela não espera", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    m.esperarJanelaDoToque.mockImplementation(esperaDeVerdade);
    m.rodarLaco.mockImplementation(async () => {
      vi.setSystemTime(T0 + 44_000);
      return { duracao_ms: 44_000, passadas: 5 };
    });
    const leituras: number[] = [];
    m.pendenciasDoMotor.mockImplementation(async () => {
      leituras.push(Date.now());
      return { proximoEm: null, vencidoDesde: null, atrasadoDesde: null };
    });
    const resposta = post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
    await vi.advanceTimersByTimeAsync(0);
    await resposta;
    expect(leituras).toEqual([T0 + 44_000]);
  });
});

describe("as leituras depois do laço cabem no limite duro (inicioEm + 50 s)", () => {
  const T0 = Date.parse("2026-11-03T12:00:00Z");

  it("com menos de 1,5 s até o limite: não lê as pendências e renova se achou trabalho", async () => {
    let agora = T0;
    const relogio = vi.spyOn(Date, "now").mockImplementation(() => agora);
    try {
      m.rodarLaco.mockImplementation(async () => {
        agora = T0 + 49_500;
        return { duracao_ms: 49_500, passadas: 4 };
      });
      m.achouTrabalho.mockReturnValue(true);
      const r = await post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
      expect(m.pendenciasDoMotor).not.toHaveBeenCalled();
      expect(m.tocarMotor).toHaveBeenCalledWith(DESTINO_SITE, { renovar: true, tetoMs: 500 });
      await expect(r.json()).resolves.toMatchObject({ toque: "tocado" });

      m.achouTrabalho.mockReturnValue(false);
      m.tocarMotor.mockClear();
      agora = T0;
      await post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
      expect(m.pendenciasDoMotor).not.toHaveBeenCalled();
      expect(m.tocarMotor).not.toHaveBeenCalled();
    } finally {
      relogio.mockRestore();
    }
  });

  it("com pouco tempo sobrando, o teto da leitura encolhe para deixar 1 s ao toque", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(T0);
      m.rodarLaco.mockImplementation(async () => {
        // sobram 2,5 s até o limite: a leitura tem teto de 1,5 s
        vi.setSystemTime(T0 + 47_500);
        return { duracao_ms: 47_500, passadas: 4 };
      });
      m.achouTrabalho.mockReturnValue(true);
      m.pendenciasDoMotor.mockReturnValue(new Promise(() => {}));
      const resposta = post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
      await vi.advanceTimersByTimeAsync(1_499);
      expect(m.tocarMotor).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await resposta;
      expect(m.tocarMotor).toHaveBeenCalledWith(DESTINO_SITE, { renovar: true, tetoMs: 1_000 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a partida a frio também termina até o limite duro (inicioEm + 50 s)", () => {
  const T0 = Date.parse("2026-11-03T12:00:00Z");

  afterEach(() => {
    vi.useRealTimers();
  });

  /** A chave conferida leva `ms` (a partida a frio): o vistoEm vem depois do inicioEm. */
  function partidaFria(ms: number) {
    m.conferirChaveDoMotor.mockImplementation(async (c: string | null) => {
      vi.setSystemTime(T0 + ms);
      return c === CHAVE_DO_MOTOR;
    });
  }

  /** O toque que o banco não responde: acaba no teto que a rota passou. */
  function toqueQueNaoVolta() {
    m.tocarMotor.mockImplementation(
      (_destino: unknown, opcoes: { tetoMs?: number }) =>
        new Promise((ok) => setTimeout(() => ok("falhou"), opcoes.tetoMs ?? 3_000)),
    );
  }

  it("vistoEm 5 s depois do inicioEm: espera a janela inteira, lê, renova e responde antes dos 50 s", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    m.esperarJanelaDoToque.mockImplementation(esperaDeVerdade);
    partidaFria(5_000);
    // o laço ocioso acaba em vistoEm + 38,5 s, sem trabalho
    m.rodarLaco.mockImplementation(async () => {
      vi.setSystemTime(T0 + 43_500);
      return { duracao_ms: 43_500, passadas: 13 };
    });
    // a leitura demora 1,9 s e acha uma conversa armada perto: renova
    const leituras: number[] = [];
    m.pendenciasDoMotor.mockImplementation(() => {
      leituras.push(Date.now());
      return new Promise((ok) =>
        setTimeout(
          () => ok({ proximoEm: Date.now() + 10_000, vencidoDesde: null, atrasadoDesde: null }),
          1_900,
        ),
      );
    });
    toqueQueNaoVolta();
    let fim = 0;
    const resposta = post({ request: pedido(undefined, CHAVE_DO_MOTOR) }).then((r) => {
      fim = Date.now();
      return r;
    });
    await vi.advanceTimersByTimeAsync(20_000);
    const r = await resposta;
    expect(m.marcarWorkerVisto).toHaveBeenCalledWith(new Date(T0 + 5_000));
    // a janela do "recente" ficou coberta: a leitura é de vistoEm + 41,5 s
    expect(leituras).toEqual([T0 + 46_500]);
    // sobram 1,6 s para o toque (de 46,5 + 1,9 s até os 50 s)
    expect(m.tocarMotor).toHaveBeenCalledWith(DESTINO_SITE, { renovar: true, tetoMs: 1_600 });
    expect(fim).toBeLessThanOrEqual(T0 + 50_000);
    await expect(r.json()).resolves.toMatchObject({ toque: "falhou" });
  });

  it("vistoEm 9 s depois: a espera para 3 s antes do limite, e a leitura e o toque cabem nele", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    m.esperarJanelaDoToque.mockImplementation(esperaDeVerdade);
    partidaFria(9_000);
    m.rodarLaco.mockImplementation(async () => {
      vi.setSystemTime(T0 + 45_000);
      return { duracao_ms: 45_000, passadas: 9 };
    });
    m.achouTrabalho.mockReturnValue(true);
    // a leitura que não volta: teto de 2 s
    const leituras: number[] = [];
    m.pendenciasDoMotor.mockImplementation(() => {
      leituras.push(Date.now());
      return new Promise(() => {});
    });
    toqueQueNaoVolta();
    let fim = 0;
    const resposta = post({ request: pedido(undefined, CHAVE_DO_MOTOR) }).then((r) => {
      fim = Date.now();
      return r;
    });
    await vi.advanceTimersByTimeAsync(20_000);
    await resposta;
    // a janela iria até 50,5 s; a espera para em 47 s
    expect(leituras).toEqual([T0 + 47_000]);
    expect(m.tocarMotor).toHaveBeenCalledWith(DESTINO_SITE, { renovar: true, tetoMs: 1_000 });
    expect(fim).toBeLessThanOrEqual(T0 + 50_000);
  });

  it("com menos de 500 ms até o limite: não toca e a resposta diz 'sem_tempo'", async () => {
    let agora = T0;
    const relogio = vi.spyOn(Date, "now").mockImplementation(() => agora);
    try {
      m.rodarLaco.mockImplementation(async () => {
        agora = T0 + 49_600;
        return { duracao_ms: 49_600, passadas: 4 };
      });
      m.achouTrabalho.mockReturnValue(true);
      const r = await post({ request: pedido(undefined, CHAVE_DO_MOTOR) });
      expect(m.pendenciasDoMotor).not.toHaveBeenCalled();
      expect(m.tocarMotor).not.toHaveBeenCalled();
      await expect(r.json()).resolves.toEqual({
        duracao_ms: 49_600,
        passadas: 4,
        toque: "sem_tempo",
        presas: "nenhuma",
      });
    } finally {
      relogio.mockRestore();
    }
  });
});

describe("paridade com a função nina-worker da edge (src/edge/worker.server.ts)", () => {
  const REF = "abcdefghij0123456789";
  const EDGE = { via: "edge", ref: REF };
  const AGORA = Date.parse("2026-11-03T12:00:00Z");

  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", `https://${REF}.supabase.co`);
  });

  const cabecalhos = (auth?: string, motor?: string) => {
    const h: Record<string, string> = {};
    if (auth) h["authorization"] = auth;
    if (motor !== undefined) h["x-nina-motor"] = motor;
    return h;
  };
  /** O mesmo pedido, no site e na edge (o prefixo interno e o público). */
  async function nos3(auth?: string, motor?: string) {
    const relogio = vi.spyOn(Date, "now").mockReturnValue(AGORA);
    try {
      const respostas: { status: number; corpo: string; tipo: string | null }[] = [];
      for (const url of [
        "https://app.exemplo/api/public/cron/mensageria",
        `http://${REF}.supabase.co/nina-worker`,
        `https://${REF}.supabase.co/functions/v1/nina-worker`,
      ]) {
        const request = new Request(url, { method: "POST", headers: cabecalhos(auth, motor) });
        const r = url.startsWith("https://app.") ? await post({ request }) : await tratar(request);
        respostas.push({
          status: r.status,
          corpo: await r.text(),
          tipo: r.headers.get("content-type"),
        });
      }
      return respostas;
    } finally {
      relogio.mockRestore();
    }
  }

  it.each([
    ["sem autenticação", undefined, undefined],
    ["Bearer errado", "Bearer outro", undefined],
    [
      "chave do motor errada (não recua para o Bearer certo)",
      `Bearer ${SEGREDO_FALSO}`,
      "b".repeat(64),
    ],
    ["cabeçalho da chave vazio", `Bearer ${SEGREDO_FALSO}`, ""],
  ])("%s: 401 nos três, sem laço, sem preparo e sem registro", async (_caso, auth, motor) => {
    const [site, interno, publico] = await nos3(auth, motor);
    expect(site!.status).toBe(401);
    expect(interno).toEqual(site);
    expect(publico).toEqual(site);
    expect(m.rodarLaco).not.toHaveBeenCalled();
    expect(m.marcarWorkerVisto).not.toHaveBeenCalled();
    expect(m.prepararCopia).not.toHaveBeenCalled();
    expect(m.garantirEdge).not.toHaveBeenCalled();
  });

  it("a mesma resposta; os três garantem o endereço da edge junto com o preparo (o site, pelo ref do .env)", async () => {
    const [site, interno, publico] = await nos3(undefined, CHAVE_DO_MOTOR);
    expect(site!.status).toBe(200);
    expect(interno).toEqual(site);
    expect(publico).toEqual(site);
    expect(m.rodarLaco).toHaveBeenCalledTimes(3);
    expect(m.prepararCopia).not.toHaveBeenCalled();
    expect(m.garantirEdge.mock.calls).toEqual([[REF_SITE], [REF], [REF]]);
    // o relógio de cada um é o da 1ª linha
    for (const [opcoes] of m.rodarLaco.mock.calls) expect(opcoes.inicioEm).toBe(AGORA);
  });

  it("o Bearer do Lovable vale nos três", async () => {
    const [site, interno, publico] = await nos3(`Bearer ${SEGREDO_FALSO}`);
    expect(site!.status).toBe(200);
    expect([interno, publico]).toEqual([site, site]);
  });

  it("a renovação: os três tocam pela edge, sem origem; o site, com o ref do .env", async () => {
    m.pendenciasDoMotor.mockResolvedValue({
      proximoEm: AGORA + 60_000,
      vencidoDesde: null,
      atrasadoDesde: null,
    });
    const [site, interno, publico] = await nos3(undefined, CHAVE_DO_MOTOR);
    expect(JSON.parse(site!.corpo)).toMatchObject({ toque: "tocado" });
    expect([interno, publico]).toEqual([site, site]);
    expect(m.acordarMotor).not.toHaveBeenCalled();
    expect(m.tocarMotor.mock.calls).toEqual([
      [DESTINO_SITE, { renovar: true, tetoMs: 3_000 }],
      [EDGE, { renovar: true, tetoMs: 3_000 }],
      [EDGE, { renovar: true, tetoMs: 3_000 }],
    ]);
  });

  it("as presas e o bastão levam o destino da edge, no site também (com o ref do .env)", async () => {
    let bastoes: ((fimEm: number) => Promise<unknown>)[] = [];
    m.rodarLaco.mockImplementation(async (o: { passarBastao: (f: number) => Promise<unknown> }) => {
      bastoes.push(o.passarBastao);
      return { duracao_ms: 1, passadas: 3 };
    });
    await nos3(undefined, CHAVE_DO_MOTOR);
    expect(m.fecharLigacoesPresas.mock.calls).toEqual([
      [{ fimEm: AGORA + 30_000, destino: DESTINO_SITE }],
      [{ fimEm: AGORA + 30_000, destino: EDGE }],
      [{ fimEm: AGORA + 30_000, destino: EDGE }],
    ]);
    m.passarBastao.mockResolvedValue("sem_trabalho");
    await bastoes[0]!(AGORA + 45_000);
    expect(m.passarBastao).toHaveBeenLastCalledWith(AGORA + 45_000, DESTINO_SITE);
    await bastoes[1]!(AGORA + 45_000);
    expect(m.passarBastao).toHaveBeenLastCalledWith(AGORA + 45_000, EDGE);
    bastoes = [];
  });

  /** O worker da edge com o registro (e o preparo) que nunca termina; o bastão como pedido. */
  async function edgeComRegistroLento(bastao: boolean) {
    const entregues: Promise<unknown>[] = [];
    vi.stubGlobal("EdgeRuntime", { waitUntil: (p: Promise<unknown>) => entregues.push(p) });
    m.garantirEdge.mockReturnValue(new Promise(() => {}));
    m.rodarLaco.mockResolvedValue({ duracao_ms: 1, passadas: 3, ...(bastao ? { bastao } : {}) });
    const estado: { resposta: Response | null } = { resposta: null };
    void tratar(
      new Request(`http://${REF}.supabase.co/nina-worker`, {
        method: "POST",
        headers: { "x-nina-motor": CHAVE_DO_MOTOR },
      }),
    ).then((r) => (estado.resposta = r));
    return { entregues, estado };
  }

  it("com o bastão passado e o registro lento, a edge responde já; o preparo segue no waitUntil", async () => {
    vi.useFakeTimers({ now: AGORA, toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const { entregues, estado } = await edgeComRegistroLento(true);
      // nenhum relógio anda: a resposta não espera o preparo
      await vi.advanceTimersByTimeAsync(0);
      expect(estado.resposta).not.toBeNull();
      const r = estado.resposta as unknown as Response;
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ bastao: true, presas: "segundo_plano" });
      expect(Date.now()).toBe(AGORA);
      // o preparo e as presas foram ao waitUntil
      expect(entregues).toHaveLength(2);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("sem o bastão e com o registro lento, a espera vai até 3 s antes do limite duro, e o preparo segue no waitUntil", async () => {
    vi.useFakeTimers({ now: AGORA, toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const { entregues, estado } = await edgeComRegistroLento(false);
      // a espera vai até 3 s antes do limite duro (inicio + 50 s)
      await vi.advanceTimersByTimeAsync(46_999);
      expect(estado.resposta).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(estado.resposta).not.toBeNull();
      const r = estado.resposta as unknown as Response;
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ presas: "nenhuma" });
      expect(entregues).toHaveLength(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("no site, o preparo e o registro lentos também param 3 s antes do limite duro (como na edge)", async () => {
    vi.useFakeTimers({ now: AGORA, toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      m.garantirEdge.mockReturnValue(new Promise(() => {}));
      let resposta: Response | null = null;
      void post({ request: pedido(undefined, CHAVE_DO_MOTOR) }).then((r) => (resposta = r));
      await vi.advanceTimersByTimeAsync(46_999);
      expect(resposta).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(resposta).not.toBeNull();
      expect(m.garantirEdge).toHaveBeenCalledWith(REF_SITE);
    } finally {
      vi.useRealTimers();
    }
  });

  it("com o bastão: a mesma resposta já, nos três", async () => {
    m.rodarLaco.mockResolvedValue({ duracao_ms: 1, passadas: 3, bastao: true });
    const [site, interno, publico] = await nos3(undefined, CHAVE_DO_MOTOR);
    expect(JSON.parse(site!.corpo)).toMatchObject({ bastao: true, presas: "segundo_plano" });
    expect([interno, publico]).toEqual([site, site]);
  });
});
