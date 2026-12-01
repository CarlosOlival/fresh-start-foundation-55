// @vitest-environment node
// As entradas das três funções da edge (src/edge/*.server.ts; spec, §2): o
// caminho e o método exatos, o Request original e o ambiente da edge passados ao handler, o
// /versao, o ambiente fora do formato e o contexto de execução por pedido. Os handlers aqui são
// falsos; a paridade com as rotas do site, com os handlers de verdade, fica nos testes deles
// (webhook-paridade.test.ts, ligacoes/rotas.test.ts e nucleo/rota-cron.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  processarWebhook: vi.fn(),
  processarLigacao: vi.fn(),
  processarWorker: vi.fn(),
}));
vi.mock("@/features/mensageria/nucleo/webhook.server", () => ({
  processarWebhook: m.processarWebhook,
}));
vi.mock("@/features/mensageria/ligacoes/rotas.server", () => ({
  processarLigacao: m.processarLigacao,
}));
vi.mock("@/features/mensageria/nucleo/worker.server", () => ({
  processarWorker: m.processarWorker,
}));

const { tratar: whatsapp } = await import("./whatsapp.server");
const { tratar: ligacoes } = await import("./ligacoes.server");
const { tratar: worker } = await import("./worker.server");
const { VERSAO_DO_PACOTE } = await import("./versao");
const { emSegundoPlano } = await import("@/lib/segundo-plano");

const REF = "abcdefghij0123456789";
const AMBIENTE = { via: "edge", ref: REF };
const ID = "c0ffee00-abcd-4ef0-8123-0000000000aa";
/** O host que o runtime entrega (sem /functions/v1) e o público. */
const INTERNO = `http://${REF}.supabase.co`;
const PUBLICO = `https://${REF}.supabase.co/functions/v1`;

const pedido = (url: string, method = "POST", init: RequestInit = {}) =>
  new Request(url, { method, ...init });

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.processarWebhook.mockImplementation(async () => new Response("ok"));
  m.processarLigacao.mockImplementation(async () => Response.json({ ok: true }));
  m.processarWorker.mockImplementation(async () => Response.json({ passadas: 1 }));
  vi.stubEnv("SUPABASE_URL", `https://${REF}.supabase.co`);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("nina-whatsapp", () => {
  it.each([INTERNO, PUBLICO])(
    "%s/nina-whatsapp/<gateway>/<conexão>: o mesmo Request, o gateway, a conexão e o ambiente da edge",
    async (base) => {
      for (const gateway of ["meta", "zernio", "zapi", "evolution"]) {
        for (const metodo of ["GET", "POST"]) {
          m.processarWebhook.mockClear();
          const req = pedido(`${base}/nina-whatsapp/${gateway}/${ID}?t=abc&hub.mode=x`, metodo);
          const r = await whatsapp(req);
          expect(await r.text()).toBe("ok");
          expect(m.processarWebhook).toHaveBeenCalledTimes(1);
          const [recebido, g, c, ambiente] = m.processarWebhook.mock.calls[0]!;
          // o próprio Request, sem cópia: o corpo, a query e os cabeçalhos chegam como vieram
          expect(recebido).toBe(req);
          expect([g, c, ambiente]).toEqual([gateway, ID, AMBIENTE]);
        }
      }
    },
  );

  it.each([
    "/nina-whatsapp",
    "/nina-whatsapp/meta",
    `/nina-whatsapp/meta/${ID}/x`,
    `/nina-whatsapp/meta/${ID}/`,
    `/nina-whatsapp//meta/${ID}`,
    `/nina-whatsapp/outro/${ID}`,
    `/nina-whatsapp/META/${ID}`,
    `/nina-whatsapp/meta/${ID.toUpperCase()}`,
    `/nina-whatsapp/meta/${ID}x`,
    `/nina-whatsapp/meta/${ID.replace(/-/g, "")}`,
    `/nina-whatsapp/meta%2F${ID}`,
    `/nina-whatsapp/${ID}/meta`,
    `/nina-worker/meta/${ID}`,
    `/x/nina-whatsapp/meta/${ID}`,
    `/functions/v2/nina-whatsapp/meta/${ID}`,
    `/functions/nina-whatsapp/meta/${ID}`,
    `/functions/v1/functions/v1/nina-whatsapp/meta/${ID}`,
    `/api/public/whatsapp/meta/${ID}`,
    "/nina-whatsapp/versao/x",
    "/",
  ])("%s: 404, sem chamar o handler", async (caminho) => {
    const r = await whatsapp(pedido(`${INTERNO}${caminho}`));
    expect(r.status).toBe(404);
    expect(await r.text()).toBe("nao_encontrado");
    expect(m.processarWebhook).not.toHaveBeenCalled();
  });

  it.each(["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"])("%s: 405", async (metodo) => {
    const r = await whatsapp(pedido(`${INTERNO}/nina-whatsapp/meta/${ID}`, metodo));
    expect(r.status).toBe(405);
    expect(m.processarWebhook).not.toHaveBeenCalled();
  });
});

describe("nina-ligacoes", () => {
  it.each([INTERNO, PUBLICO])(
    "%s/nina-ligacoes/<conexão>/<ação>: POST ao handler",
    async (base) => {
      for (const acao of ["inicio", "equipe", "pos-chamada"]) {
        m.processarLigacao.mockClear();
        const req = pedido(`${base}/nina-ligacoes/${ID}/${acao}`, "POST", { body: "{}" });
        const r = await ligacoes(req);
        expect(await r.json()).toEqual({ ok: true });
        const [recebido, c, a, opcoes] = m.processarLigacao.mock.calls[0]!;
        expect(recebido).toBe(req);
        expect([c, a, opcoes]).toEqual([ID, acao, { ambiente: AMBIENTE }]);
      }
    },
  );

  it.each([
    `/nina-ligacoes/${ID}`,
    `/nina-ligacoes/${ID}/outra`,
    `/nina-ligacoes/${ID}/inicio/x`,
    `/nina-ligacoes/${ID}/inicio/`,
    `/nina-ligacoes/${ID.toUpperCase()}/inicio`,
    `/nina-ligacoes/inicio/${ID}`,
    `/nina-whatsapp/${ID}/inicio`,
    `/api/public/ligacoes/${ID}/inicio`,
  ])("%s: 404 em JSON, sem chamar o handler", async (caminho) => {
    const r = await ligacoes(pedido(`${INTERNO}${caminho}`));
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ erro: "nao_encontrado" });
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(m.processarLigacao).not.toHaveBeenCalled();
  });

  it("GET num callback: 405", async () => {
    const r = await ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`, "GET"));
    expect(r.status).toBe(405);
    expect(await r.json()).toEqual({ erro: "metodo_nao_permitido" });
    expect(m.processarLigacao).not.toHaveBeenCalled();
  });
});

describe("nina-worker", () => {
  it.each([INTERNO, PUBLICO])(
    "%s/nina-worker: POST ao handler, com o relógio da 1ª linha",
    async (base) => {
      const relogio = vi.spyOn(Date, "now").mockReturnValue(7_000_000);
      const req = pedido(`${base}/nina-worker`, "POST", { headers: { "x-nina-motor": "k" } });
      const r = await worker(req);
      relogio.mockRestore();
      expect(await r.json()).toEqual({ passadas: 1 });
      expect(m.processarWorker).toHaveBeenCalledWith(req, AMBIENTE, 7_000_000);
      expect(m.processarWorker.mock.calls[0]![0]).toBe(req);
    },
  );

  it.each(["/nina-worker/", "/nina-worker/x", "/nina-worker//", "/functions/v1/nina-worker/x"])(
    "%s: 404",
    async (caminho) => {
      const r = await worker(pedido(`${INTERNO}${caminho}`));
      expect(r.status).toBe(404);
      expect(m.processarWorker).not.toHaveBeenCalled();
    },
  );

  it.each(["GET", "PUT"])("%s: 405", async (metodo) => {
    const r = await worker(pedido(`${INTERNO}/nina-worker`, metodo));
    expect(r.status).toBe(405);
    expect(m.processarWorker).not.toHaveBeenCalled();
  });
});

describe("GET .../versao", () => {
  const funcoes = [
    ["nina-whatsapp", whatsapp],
    ["nina-ligacoes", ligacoes],
    ["nina-worker", worker],
  ] as const;

  it.each(funcoes)("%s: o nome e a versão do pacote, sem banco e sem ambiente", async (nome, f) => {
    vi.stubEnv("SUPABASE_URL", "");
    for (const base of [INTERNO, PUBLICO]) {
      const r = await f(pedido(`${base}/${nome}/versao`, "GET"));
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(await r.json()).toEqual({ funcao: nome, versao: VERSAO_DO_PACOTE });
    }
    expect((await f(pedido(`${INTERNO}/${nome}/versao`, "POST"))).status).toBe(405);
    expect(m.processarWebhook).not.toHaveBeenCalled();
    expect(m.processarLigacao).not.toHaveBeenCalled();
    expect(m.processarWorker).not.toHaveBeenCalled();
  });
});

describe("o ambiente: o ref do SUPABASE_URL da função", () => {
  it.each([
    undefined,
    "",
    "https://c--abc-prod.lovable.cloud",
    `http://${REF}.supabase.co`,
    `https://${REF}.supabase.co/functions/v1`,
    `https://${REF}.supabase.co:443`,
  ])("SUPABASE_URL %s: 500, sem chamar nenhum handler", async (valor) => {
    if (valor === undefined) vi.stubEnv("SUPABASE_URL", undefined);
    else vi.stubEnv("SUPABASE_URL", valor);
    const respostas = await Promise.all([
      whatsapp(pedido(`${INTERNO}/nina-whatsapp/meta/${ID}`)),
      ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`)),
      worker(pedido(`${INTERNO}/nina-worker`)),
    ]);
    expect(respostas.map((r) => r.status)).toEqual([500, 500, 500]);
    expect(m.processarWebhook).not.toHaveBeenCalled();
    expect(m.processarLigacao).not.toHaveBeenCalled();
    expect(m.processarWorker).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith("edge_ambiente", "ref_invalido");
  });

  it("o ref nunca vem do pedido (Host, Origin, Referer, x-forwarded-host)", async () => {
    const req = pedido(`${INTERNO}/nina-whatsapp/meta/${ID}`, "POST", {
      headers: {
        host: "zzzzzzzzzz9876543210.supabase.co",
        origin: "https://zzzzzzzzzz9876543210.supabase.co",
        referer: "https://zzzzzzzzzz9876543210.supabase.co/",
        "x-forwarded-host": "zzzzzzzzzz9876543210.supabase.co",
      },
    });
    await whatsapp(req);
    expect(m.processarWebhook.mock.calls[0]![3]).toEqual(AMBIENTE);
  });

  it("o erro que escapa do handler vira 500, com só um código no log", async () => {
    m.processarWorker.mockRejectedValueOnce(new Error("segredo: sk_123 vazou"));
    const r = await worker(pedido(`${INTERNO}/nina-worker`));
    expect(r.status).toBe(500);
    expect(await r.text()).toBe("erro");
    expect(console.error).toHaveBeenCalledWith("nina-worker_erro", "erro_interno");
  });
});

describe("o trabalho depois da resposta (EdgeRuntime.waitUntil, lib/segundo-plano.ts)", () => {
  it("cada pedido entrega ao waitUntil só o seu trabalho, mesmo com pedidos ao mesmo tempo", async () => {
    const entregues: unknown[] = [];
    vi.stubGlobal("EdgeRuntime", { waitUntil: (p: Promise<unknown>) => entregues.push(p) });
    const trabalhos: Record<string, Promise<string>> = {};
    m.processarWebhook.mockImplementation(async (req: Request, gateway: string) => {
      // os dois pedidos se intercalam antes de pedir o segundo plano
      await new Promise((ok) => setTimeout(ok, gateway === "meta" ? 5 : 0));
      const trabalho = Promise.resolve(gateway);
      trabalhos[gateway] = trabalho;
      emSegundoPlano(trabalho);
      return new Response(gateway);
    });
    const [a, b] = await Promise.all([
      whatsapp(pedido(`${INTERNO}/nina-whatsapp/meta/${ID}`)),
      whatsapp(pedido(`${INTERNO}/nina-whatsapp/zapi/${ID}`)),
    ]);
    expect([await a.text(), await b.text()]).toEqual(["meta", "zapi"]);
    expect(entregues).toHaveLength(2);
    // o que o waitUntil recebe é a promessa protegida (nunca rejeita), uma por pedido
    expect(((await Promise.all(entregues)) as string[]).sort()).toEqual(["meta", "zapi"]);
    // fora de um pedido não há contexto: nada vai ao waitUntil
    emSegundoPlano(Promise.resolve("fora"));
    expect(entregues).toHaveLength(2);
  });

  it("sem EdgeRuntime, ou com o waitUntil que lança, o pedido responde e o trabalho corre", async () => {
    let correu = 0;
    m.processarLigacao.mockImplementation(async () => {
      emSegundoPlano(
        Promise.resolve().then(() => {
          correu++;
        }),
      );
      emSegundoPlano(Promise.reject(new Error("falhou depois da resposta")));
      return Response.json({ ok: true });
    });
    vi.stubGlobal("EdgeRuntime", undefined);
    expect((await ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`))).status).toBe(200);
    vi.stubGlobal("EdgeRuntime", {
      waitUntil: () => {
        throw new Error("fora da requisição");
      },
    });
    expect((await ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`))).status).toBe(200);
    vi.stubGlobal("EdgeRuntime", { waitUntil: "não é função" });
    expect((await ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`))).status).toBe(200);
    await new Promise((ok) => setTimeout(ok, 0));
    expect(correu).toBe(3);
  });

  it("a rejeição entregue ao waitUntil vem protegida (nunca rejeita)", async () => {
    const entregues: Promise<unknown>[] = [];
    vi.stubGlobal("EdgeRuntime", { waitUntil: (p: Promise<unknown>) => entregues.push(p) });
    m.processarWorker.mockImplementation(async () => {
      emSegundoPlano(Promise.reject(new Error("x")));
      return new Response("ok");
    });
    await worker(pedido(`${INTERNO}/nina-worker`));
    expect(entregues).toHaveLength(1);
    await expect(entregues[0]).resolves.toBeUndefined();
  });
});
