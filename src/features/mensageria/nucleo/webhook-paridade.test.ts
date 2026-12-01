// @vitest-environment node
// Paridade do webhook (spec, §2 e §8): a rota do site
// (src/routes/api/public/whatsapp/$gateway/$conexao.ts) e a função nina-whatsapp da edge
// (src/edge/whatsapp.server.ts) dão a mesma resposta para o mesmo pedido, com os adaptadores de
// verdade (a assinatura da Meta sobre os bytes crus, o desafio, o ?t= da Z-API) e o motor de
// verdade sobre um banco falso. Desde a ativação da edge (PR 4), o toque também é o mesmo: nos três,
// o registro do endereço da edge (motor_endereco_edge) e o acordar_motor, nunca a origem do pedido
// (motor_endereco). O site registra o ref do .env (motor-site.server.ts), a edge o do SUPABASE_URL.
// Pedido recusado não prepara nem registra nada.
import { createHmac } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ConexaoServidor } from "./tipos";

const falso = vi.hoisted(() => {
  const estado = {
    eventos: [] as Record<string, unknown>[],
    proximoId: 1,
    rpcs: [] as { nome: string; args: unknown }[],
  };
  function from(tabela: string) {
    if (tabela !== "eventos_webhook") throw new Error(`tabela inesperada: ${tabela}`);
    const q = { op: "select", valores: {} as Record<string, unknown>, filtros: [] as unknown[][] };
    const executar = () => {
      if (q.op === "insert") {
        const v = q.valores;
        if (estado.eventos.some((e) => e["id_evento"] === v["id_evento"])) {
          return { data: null, error: { code: "23505", message: "duplicate key" } };
        }
        const linha = { ...v, id: estado.proximoId++ };
        estado.eventos.push(linha);
        return { data: { id: linha.id }, error: null };
      }
      for (const e of estado.eventos.filter((e) =>
        q.filtros.every(([c, v]) => e[c as string] === v),
      ))
        Object.assign(e, q.valores);
      return { data: null, error: null };
    };
    const b: Record<string, unknown> = {
      insert: (v: Record<string, unknown>) => ((q.op = "insert"), (q.valores = v), b),
      update: (v: Record<string, unknown>) => ((q.op = "update"), (q.valores = v), b),
      select: () => b,
      single: () => b,
      eq: (c: string, v: unknown) => (q.filtros.push([c, v]), b),
      then: (ok: (r: unknown) => unknown, erro?: (e: unknown) => unknown) =>
        Promise.resolve(executar()).then(ok, erro),
    };
    return b;
  }
  const respostas: Record<string, unknown> = {
    motor_endereco: true,
    motor_endereco_edge: true,
    acordar_motor: "tocado",
    preparar_copia: "pronta",
  };
  const supabaseAdmin = {
    from,
    rpc: async (nome: string, args?: unknown) => {
      estado.rpcs.push({ nome, args });
      return { data: respostas[nome] ?? null, error: null };
    },
  };
  return { estado, supabaseAdmin };
});
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: falso.supabaseAdmin }));

const META_ID = "11111111-1111-4111-8111-111111111111";
const ZAPI_ID = "22222222-2222-4222-8222-222222222222";
const APP_SECRET = "segredo-do-app-da-meta";
const VERIFY = "token-de-verificacao";
const TOKEN_URL = "Tk_-0123456789abcdef";
const CONEXOES: Record<string, ConexaoServidor> = {
  [META_ID]: {
    id: META_ID,
    gateway: "meta",
    id_externo: "1098765432",
    parametros: {},
    segredos: { token: "tok", appSecret: APP_SECRET, verifyToken: VERIFY },
    oficial: true,
  },
  [ZAPI_ID]: {
    id: ZAPI_ID,
    gateway: "zapi",
    id_externo: "inst-1",
    parametros: {},
    segredos: { instanceToken: "inst", clientToken: "cli", tokenUrl: TOKEN_URL },
    oficial: false,
  },
};
vi.mock("./conexoes.server", () => ({
  carregarConexao: async (id: string) => structuredClone(CONEXOES[id] ?? null),
  conexaoAtiva: async () => null,
}));

const REF = "abcdefghij0123456789";
const SITE = "https://app.exemplo";
/** O ref desta cópia no site (o .env), diferente do da edge falsa: cada lado registra o seu. */
const REF_SITE = import.meta.env["VITE_SUPABASE_PROJECT_ID"] as string;

type Onde = "site" | "interno" | "publico";
type Handler = (ctx: { request: Request; params: Record<string, string> }) => Promise<Response>;

let rotaSite: { GET: Handler; POST: Handler };
let tratar: (r: Request) => Promise<Response>;

beforeEach(async () => {
  // um motor novo por teste: o registro da edge lembrado na instância não vaza entre os testes
  vi.resetModules();
  const { Route } = await import("@/routes/api/public/whatsapp/$gateway/$conexao");
  rotaSite = (Route.options as unknown as { server: { handlers: typeof rotaSite } }).server
    .handlers;
  ({ tratar } = await import("@/edge/whatsapp.server"));
  falso.estado.eventos = [];
  falso.estado.proximoId = 1;
  falso.estado.rpcs = [];
  vi.stubEnv("SUPABASE_URL", `https://${REF}.supabase.co`);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

function url(onde: Onde, gateway: string, conexao: string, query = ""): string {
  const caminho = `${gateway}/${conexao}${query}`;
  if (onde === "site") return `${SITE}/api/public/whatsapp/${caminho}`;
  if (onde === "interno") return `http://${REF}.supabase.co/nina-whatsapp/${caminho}`;
  return `https://${REF}.supabase.co/functions/v1/nina-whatsapp/${caminho}`;
}

async function chamar(
  onde: Onde,
  gateway: string,
  conexao: string,
  init: RequestInit & { query?: string } = {},
) {
  const { query, ...resto } = init;
  const request = new Request(url(onde, gateway, conexao, query), resto);
  const metodo = (resto.method ?? "GET") as "GET" | "POST";
  const r =
    onde === "site"
      ? await rotaSite[metodo]({ request, params: { gateway, conexao } })
      : await tratar(request);
  // o trabalho em segundo plano (o preparo da edge) chega ao banco
  await new Promise((ok) => setTimeout(ok, 0));
  return { status: r.status, corpo: await r.text(), tipo: r.headers.get("content-type") };
}

const nomes = () => falso.estado.rpcs.map((r) => r.nome);
const ONDES: Onde[] = ["site", "interno", "publico"];

/** Roda o mesmo pedido nos três, com o banco zerado antes de cada um; devolve respostas e rpcs. */
async function nos3(
  gateway: string,
  conexao: string,
  init: () => RequestInit & { query?: string },
) {
  type Saida = {
    resposta: Awaited<ReturnType<typeof chamar>>;
    rpcs: string[];
    chamadas: { nome: string; args: unknown }[];
  };
  const saida = {} as Record<Onde, Saida>;
  for (const onde of ONDES) {
    falso.estado.eventos = [];
    falso.estado.rpcs = [];
    const resposta = await chamar(onde, gateway, conexao, init());
    saida[onde] = { resposta, rpcs: nomes(), chamadas: [...falso.estado.rpcs] };
  }
  return saida;
}

function assinar(corpo: string, segredo = APP_SECRET): string {
  return `sha256=${createHmac("sha256", segredo).update(corpo, "utf8").digest("hex")}`;
}

// o corpo cru, com acento, espaços e ordem que um JSON.stringify não reproduz: a assinatura só
// confere se os bytes chegam como vieram
const CORPO_META = '{ "object" :"whatsapp_business_account",  "entry":[ ], "nota":"ação" }\n';

describe("Meta: o desafio (GET)", () => {
  it("o token certo devolve o desafio nos três; nada vai ao banco", async () => {
    const r = await nos3("meta", META_ID, () => ({
      query: `?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345`,
    }));
    expect(r.site.resposta).toEqual({ status: 200, corpo: "12345", tipo: "text/plain" });
    expect(r.interno.resposta).toEqual(r.site.resposta);
    expect(r.publico.resposta).toEqual(r.site.resposta);
    for (const onde of ONDES) expect(r[onde].rpcs).toEqual([]);
  });

  it("token errado (403) e sem hub.mode (404): iguais nos três, sem preparo nem registro", async () => {
    for (const query of [
      "?hub.mode=subscribe&hub.verify_token=outro&hub.challenge=1",
      "?x=1",
      "",
    ]) {
      const r = await nos3("meta", META_ID, () => ({ query }));
      expect(r.site.resposta.status).not.toBe(200);
      expect(r.interno.resposta).toEqual(r.site.resposta);
      expect(r.publico.resposta).toEqual(r.site.resposta);
      for (const onde of ONDES) expect(r[onde].rpcs).toEqual([]);
    }
  });
});

describe("Meta: os eventos (POST assinado)", () => {
  const post =
    (corpo = CORPO_META, assinatura = assinar(CORPO_META)) =>
    () => ({
      method: "POST",
      headers: { "content-type": "application/json", "x-hub-signature-256": assinatura },
      body: corpo,
    });

  it("a mesma resposta; nos três, o toque registra o endereço da edge, sem origem", async () => {
    const r = await nos3("meta", META_ID, post());
    expect(r.site.resposta).toEqual({
      status: 200,
      corpo: "ok",
      tipo: "text/plain; charset=utf-8",
    });
    expect(r.interno.resposta).toEqual(r.site.resposta);
    expect(r.publico.resposta).toEqual(r.site.resposta);
    // o site: o registro com o ref do .env, o toque e o preparo ao lado (o 1º da instância)
    expect(r.site.chamadas.filter((x) => x.nome !== "preparar_copia")).toEqual([
      { nome: "motor_endereco_edge", args: { p_ref: REF_SITE } },
      { nome: "acordar_motor", args: { p_renovar: false } },
    ]);
    expect(r.site.rpcs.sort()).toEqual(["acordar_motor", "motor_endereco_edge", "preparar_copia"]);
    // a edge: o registro do próprio ref (o preparo já ficou lembrado na instância)
    expect(r.interno.chamadas).toEqual([
      { nome: "motor_endereco_edge", args: { p_ref: REF } },
      { nome: "acordar_motor", args: { p_renovar: false } },
    ]);
    // o registro lembrado na instância depois do 1º sucesso
    expect(r.publico.rpcs).toEqual(["acordar_motor"]);
    for (const onde of ONDES) expect(r[onde].rpcs).not.toContain("motor_endereco");
  });

  it("o site nunca grava a origem do pedido: registra a edge do ref do .env", async () => {
    await chamar("site", "meta", META_ID, post()());
    expect(falso.estado.rpcs).toContainEqual({
      nome: "motor_endereco_edge",
      args: { p_ref: REF_SITE },
    });
    expect(nomes()).not.toContain("motor_endereco");
    expect(JSON.stringify(falso.estado.rpcs)).not.toContain("app.exemplo");
  });

  it("o site sem o ref do .env: 500, sem gravar o evento nem tocar (sem fallback)", async () => {
    vi.stubEnv("VITE_SUPABASE_PROJECT_ID", "ref-invalido");
    try {
      const r = await chamar("site", "meta", META_ID, post()());
      expect(r.status).toBe(500);
      expect(falso.estado.rpcs).toEqual([]);
      expect(falso.estado.eventos).toEqual([]);
    } finally {
      // o SUPABASE_URL da edge volta no beforeEach
      vi.unstubAllEnvs();
    }
  });

  it("assinatura errada ou de outro corpo: 401 nos três, nada gravado, nada preparado", async () => {
    for (const init of [
      post(CORPO_META, assinar(CORPO_META, "outro-segredo")),
      post(CORPO_META.replace("ação", "acao"), assinar(CORPO_META)),
      post(CORPO_META, ""),
    ]) {
      const r = await nos3("meta", META_ID, init);
      expect(r.site.resposta.status).toBe(401);
      expect(r.interno.resposta).toEqual(r.site.resposta);
      expect(r.publico.resposta).toEqual(r.site.resposta);
      for (const onde of ONDES) expect(r[onde].rpcs).toEqual([]);
      expect(falso.estado.eventos).toEqual([]);
    }
  });

  it("a reentrega (o mesmo corpo de novo) responde 200 e não toca, nos dois", async () => {
    for (const onde of ["site", "interno"] as const) {
      falso.estado.eventos = [];
      expect((await chamar(onde, "meta", META_ID, post()())).status).toBe(200);
      falso.estado.rpcs = [];
      const de_novo = await chamar(onde, "meta", META_ID, post()());
      expect(de_novo).toMatchObject({ status: 200, corpo: "ok" });
      expect(nomes()).toEqual([]);
      expect(falso.estado.eventos).toHaveLength(1);
    }
  });
});

describe("Z-API: o ?t= da URL chega como veio", () => {
  const post = (t: string) => () => ({
    method: "POST",
    query: `?t=${t}`,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ instanceId: "inst-1", type: "OutroCallback" }),
  });

  it("o token certo: 200 nos três; o errado: 401 nos três, sem preparo nem registro", async () => {
    const certo = await nos3("zapi", ZAPI_ID, post(TOKEN_URL));
    expect(certo.site.resposta.status).toBe(200);
    expect([certo.interno.resposta, certo.publico.resposta]).toEqual([
      certo.site.resposta,
      certo.site.resposta,
    ]);
    const errado = await nos3("zapi", ZAPI_ID, post("outro"));
    expect(errado.site.resposta.status).toBe(401);
    expect([errado.interno.resposta, errado.publico.resposta]).toEqual([
      errado.site.resposta,
      errado.site.resposta,
    ]);
    for (const onde of ONDES) expect(errado[onde].rpcs).toEqual([]);
  });

  it("conexão de outro gateway ou que não existe: 404 nos três", async () => {
    for (const [g, id] of [
      ["zapi", META_ID],
      ["meta", ZAPI_ID],
      ["zapi", "33333333-3333-4333-8333-333333333333"],
    ] as const) {
      const r = await nos3(g, id, post(TOKEN_URL));
      expect(r.site.resposta.status).toBe(404);
      expect([r.interno.resposta, r.publico.resposta]).toEqual([r.site.resposta, r.site.resposta]);
    }
  });
});
