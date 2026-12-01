// Smoke dos três pacotes reais da edge no Deno (spec, §6.1), sem rede:
//   deno run --no-config --no-lock --no-npm --no-remote --allow-read=. --allow-env scripts/edge/smoke.mjs
// (de dentro da raiz do repositório; o src/edge/smoke.test.ts roda isto quando há Deno). Sem
// --allow-net: o banco é um fetch falso aqui dentro, e qualquer pedido de verdade falharia.
// Importa supabase/functions/nina-{whatsapp,worker,ligacoes}/pacote.js e confere:
// - o despacho dos caminhos (o prefixo interno e o público), 404 e 405;
// - o GET .../versao contra o manifesto (src/edge/pacotes.json);
// - a autenticação negativa: o worker sem chave, com a chave errada e com o Bearer errado dá 401, e
//   a chave inválida não recua para o Bearer certo; a ligação com o Bearer errado dá 401;
// - a cifra: os segredos da conexão, cifrados por outra implementação (a do Node, no smoke 1, e
//   uma feita aqui com a Web Crypto do Deno, nos outros), abrem no pacote; o desafio da Meta e a
//   assinatura HMAC do corpo cru conferem;
// - o contexto: o ref vem do SUPABASE_URL; o toque do webhook registra a edge
//   (motor_endereco_edge com o ref) e acorda o motor, sem motor_endereco; o preparo vai para o
//   EdgeRuntime.waitUntil.
// Nada aqui é segredo de verdade: a chave, os tokens e o ref são falsos.

const REF = "abcdefghij0123456789";
const CHAVE_SERVICO = "sb_secret_smoke_nina_edge_0123456789";
const SEGREDO_CRON = "segredo-do-cron-do-smoke";
const META_ID = "11111111-1111-4111-8111-111111111111";
const LIGACAO_ID = "22222222-2222-4222-8222-222222222222";
const VERIFY = "token-de-verificacao-do-smoke";
/** VERIFY cifrado pelo cifrar do Node (src/features/mensageria/nucleo/cifra.ts), com a CHAVE_SERVICO. */
const VERIFY_CIFRADO_PELO_NODE =
  "v1:6XE8czD0puQ1E86r:ZB0ECFyGeHTrlwW/G10Yk7UrZnyYQA+is52rD/3Ims/8fhVHK+jnR7E62Oor";
const APP_SECRET = "segredo-do-app-da-meta-do-smoke";
const TOKEN_LIGACAO = "token-da-ligacao-do-smoke-0123456789abcdef";

const raiz = new URL("../../", import.meta.url);
Deno.env.set("SUPABASE_URL", `https://${REF}.supabase.co`);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", CHAVE_SERVICO);
Deno.env.set("LOVABLE_CRON_SECRET", SEGREDO_CRON);
Deno.env.delete("LOVABLE_CRON_SECRET_PREVIOUS");

// ---------------------------------------------------------------------------
// A cifra feita aqui (HKDF-SHA256 da chave de serviço, AES-256-GCM), independente da do pacote
// ---------------------------------------------------------------------------
const texto = (s) => new TextEncoder().encode(s);
const base64 = (bytes) => btoa(String.fromCharCode(...bytes));
async function cifrarAqui(valor, aad) {
  const base = await crypto.subtle.importKey("raw", texto(CHAVE_SERVICO), "HKDF", false, [
    "deriveKey",
  ]);
  const chave = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: texto("nina-segredos"), info: texto("v1") },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: texto(aad), tagLength: 128 },
    chave,
    texto(valor),
  );
  return `v1:${base64(iv)}:${base64(new Uint8Array(cifrado))}`;
}
const aad = (id, nome) => `conexoes:${id}:${nome}`;

async function hmacHex(segredo, corpo) {
  const chave = await crypto.subtle.importKey(
    "raw",
    texto(segredo),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const assinatura = new Uint8Array(await crypto.subtle.sign("HMAC", chave, texto(corpo)));
  return [...assinatura].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// O banco falso (PostgREST do Supabase) e o EdgeRuntime
// ---------------------------------------------------------------------------
const conexoes = {
  [META_ID]: {
    id: META_ID,
    gateway: "meta",
    id_externo: "1098765432",
    parametros: {},
    segredos: {
      token: await cifrarAqui("token-da-meta", aad(META_ID, "token")),
      appSecret: await cifrarAqui(APP_SECRET, aad(META_ID, "appSecret")),
      verifyToken: VERIFY_CIFRADO_PELO_NODE,
    },
    oficial: true,
  },
  [LIGACAO_ID]: {
    id: LIGACAO_ID,
    gateway: "meta",
    id_externo: "1098765433",
    parametros: {
      ligacoes: {
        versao: 1,
        situacao: "ativa",
        origem: "https://nina.example",
        numero: "5511900000000",
        limiteMeta: "TIER_2K",
        ativadaEm: "2026-11-10T12:00:00.000Z",
        eleven: {
          segredoId: "s1",
          webhookId: "w1",
          ferramentaId: "f1",
          agenteId: "agent_1",
          troncoId: "t1",
        },
        metaSip: true,
        pendencias: [],
        atualizadaEm: "2026-11-10T12:00:00.000Z",
      },
    },
    segredos: {
      token: await cifrarAqui("token-da-meta", aad(LIGACAO_ID, "token")),
      appSecret: await cifrarAqui("app", aad(LIGACAO_ID, "appSecret")),
      verifyToken: await cifrarAqui("vt", aad(LIGACAO_ID, "verifyToken")),
      ligacaoToken: await cifrarAqui(TOKEN_LIGACAO, aad(LIGACAO_ID, "ligacaoToken")),
      ligacaoHmac: await cifrarAqui("wsec_smoke", aad(LIGACAO_ID, "ligacaoHmac")),
    },
    oficial: true,
  },
};
const RESPOSTAS_RPC = {
  motor_endereco_edge: true,
  acordar_motor: "tocado",
  preparar_copia: "pronta",
  motor_confere: false,
};
const pedidos = [];
let proximoEvento = 1;
globalThis.fetch = async (entrada, init) => {
  const req = new Request(entrada, init);
  const url = new URL(req.url);
  if (url.origin !== `https://${REF}.supabase.co` || !url.pathname.startsWith("/rest/v1/")) {
    throw new Error(`pedido fora do banco falso: ${url.origin}${url.pathname}`);
  }
  if (req.headers.get("apikey") !== CHAVE_SERVICO) throw new Error("pedido sem a chave de serviço");
  const corpo = req.method === "GET" ? null : await req.text();
  const rpc = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url.pathname)?.[1] ?? null;
  pedidos.push({
    metodo: req.method,
    caminho: url.pathname,
    rpc,
    args: corpo ? JSON.parse(corpo) : null,
  });
  if (url.pathname === "/rest/v1/conexoes" && req.method === "GET") {
    const id = (url.searchParams.get("id") ?? "").replace(/^eq\./, "");
    return Response.json(conexoes[id] ? [conexoes[id]] : []);
  }
  if (url.pathname === "/rest/v1/eventos_webhook") {
    if (req.method === "POST") return Response.json({ id: proximoEvento++ }, { status: 201 });
    if (req.method === "PATCH") return new Response(null, { status: 204 });
  }
  if (rpc) return Response.json(RESPOSTAS_RPC[rpc] ?? null);
  return Response.json({ message: "não existe no banco falso" }, { status: 404 });
};
const esperas = [];
globalThis.EdgeRuntime = { waitUntil: (p) => esperas.push(p) };

// ---------------------------------------------------------------------------
// Os pacotes reais
// ---------------------------------------------------------------------------
const manifesto = JSON.parse(await Deno.readTextFile(new URL("src/edge/pacotes.json", raiz)));
const funcoes = {};
for (const nome of ["nina-whatsapp", "nina-worker", "nina-ligacoes"]) {
  const inicio = performance.now();
  funcoes[nome] = await import(new URL(`supabase/functions/${nome}/pacote.js`, raiz).href);
  console.log(`importou ${nome} em ${Math.round(performance.now() - inicio)} ms`);
}

let falhas = 0;
let feitos = 0;
async function conferir(nome, fn) {
  try {
    await fn();
    feitos++;
    console.log(`ok   ${nome}`);
  } catch (erro) {
    falhas++;
    console.log(`FALHA ${nome}: ${erro instanceof Error ? erro.message : String(erro)}`);
  }
}
function igual(recebido, esperado, oque) {
  const a = JSON.stringify(recebido);
  const b = JSON.stringify(esperado);
  if (a !== b) throw new Error(`${oque}: recebido ${a}, esperado ${b}`);
}
const BASES = [`http://${REF}.supabase.co`, `https://${REF}.supabase.co/functions/v1`];
const chamar = (nome, caminho, init = {}, base = BASES[0]) =>
  funcoes[nome].tratar(new Request(`${base}${caminho}`, init));
const soltar = () => new Promise((ok) => setTimeout(ok, 0));

// ---------------------------------------------------------------------------
// As conferências
// ---------------------------------------------------------------------------
await conferir("o manifesto bate com os bytes dos pacotes", async () => {
  for (const nome of Object.keys(funcoes)) {
    for (const arquivo of ["index.ts", "pacote.js"]) {
      const bytes = await Deno.readFile(new URL(`supabase/functions/${nome}/${arquivo}`, raiz));
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const hex = [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
      igual(hex, manifesto.funcoes[nome][arquivo].sha256, `${nome}/${arquivo}`);
    }
  }
});

await conferir("GET .../versao: o nome e a versão do manifesto, nos dois prefixos", async () => {
  Deno.env.delete("SUPABASE_URL");
  try {
    for (const nome of Object.keys(funcoes)) {
      for (const base of BASES) {
        const r = await chamar(nome, `/${nome}/versao`, { method: "GET" }, base);
        igual(r.status, 200, `${nome} status`);
        igual(await r.json(), { funcao: nome, versao: manifesto.funcoes[nome].versao }, nome);
      }
      igual((await chamar(nome, `/${nome}/versao`, { method: "POST" })).status, 405, nome);
    }
  } finally {
    Deno.env.set("SUPABASE_URL", `https://${REF}.supabase.co`);
  }
});

await conferir("despacho: 404 sem ir ao banco e 405", async () => {
  pedidos.length = 0;
  const casos = [
    ["nina-whatsapp", `/nina-whatsapp/meta/${META_ID}/x`, "POST", 404],
    ["nina-whatsapp", `/nina-whatsapp/outro/${META_ID}`, "POST", 404],
    ["nina-whatsapp", "/nina-whatsapp/meta/AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE", "POST", 404],
    ["nina-whatsapp", `/nina-whatsapp//meta/${META_ID}`, "POST", 404],
    ["nina-whatsapp", `/x/nina-whatsapp/meta/${META_ID}`, "POST", 404],
    ["nina-whatsapp", `/nina-worker`, "POST", 404],
    ["nina-whatsapp", `/nina-whatsapp/meta/${META_ID}`, "PUT", 405],
    ["nina-ligacoes", `/nina-ligacoes/${LIGACAO_ID}/outra`, "POST", 404],
    ["nina-ligacoes", `/nina-ligacoes/${LIGACAO_ID}`, "POST", 404],
    ["nina-ligacoes", `/nina-ligacoes/${LIGACAO_ID}/inicio`, "GET", 405],
    ["nina-worker", `/nina-worker/`, "POST", 404],
    ["nina-worker", `/nina-worker/x`, "POST", 404],
    ["nina-worker", `/nina-worker`, "GET", 405],
  ];
  for (const [nome, caminho, method, status] of casos) {
    igual((await chamar(nome, caminho, { method })).status, status, `${method} ${caminho}`);
  }
  igual(pedidos.length, 0, "pedidos ao banco");
});

await conferir("worker: a autenticação negativa (401)", async () => {
  pedidos.length = 0;
  const casos = [
    [{}, "sem chave nem Bearer"],
    [{ authorization: "Bearer outro" }, "Bearer errado"],
    [{ "x-nina-motor": "curta", authorization: `Bearer ${SEGREDO_CRON}` }, "chave inválida"],
    [{ "x-nina-motor": "", authorization: `Bearer ${SEGREDO_CRON}` }, "chave vazia"],
  ];
  for (const [headers, oque] of casos) {
    for (const base of BASES) {
      const r = await chamar("nina-worker", "/nina-worker", { method: "POST", headers }, base);
      igual(r.status, 401, oque);
    }
  }
  // nenhuma dessas foi ao banco (a chave fora do formato nem é consultada)
  igual(pedidos.length, 0, "pedidos ao banco");
  // a chave no formato vai ao banco (motor_confere), que diz não: 401, sem recuar para o Bearer
  const r = await chamar("nina-worker", "/nina-worker", {
    method: "POST",
    headers: { "x-nina-motor": "a".repeat(64), authorization: `Bearer ${SEGREDO_CRON}` },
  });
  igual(r.status, 401, "chave errada");
  igual(
    pedidos.map((p) => p.rpc),
    ["motor_confere"],
    "rpcs",
  );
});

await conferir("ligações: o Bearer errado dá 401 (a conexão e a cifra abrem antes)", async () => {
  pedidos.length = 0;
  for (const base of BASES) {
    const r = await chamar(
      "nina-ligacoes",
      `/nina-ligacoes/${LIGACAO_ID}/inicio`,
      { method: "POST", headers: { authorization: "Bearer outro" }, body: "{}" },
      base,
    );
    igual(r.status, 401, "status");
    igual(await r.json(), { erro: "nao_autorizado" }, "corpo");
  }
  // no início, o modo teste (configuracao.modo_teste) é lido junto com a conexão, dentro do teto
  // (spec, seção 7): a leitura começa antes, e nada mais vai ao banco
  igual(
    pedidos.map((p) => p.caminho),
    ["/rest/v1/configuracao", "/rest/v1/conexoes", "/rest/v1/configuracao", "/rest/v1/conexoes"],
    "pedidos",
  );
  // a conexão que não existe: 404 do handler
  const r = await chamar(
    "nina-ligacoes",
    "/nina-ligacoes/33333333-3333-4333-8333-333333333333/pos-chamada",
    { method: "POST", body: "{}" },
  );
  igual(r.status, 404, "conexão que não existe");
});

await conferir("a cifra: o desafio da Meta com o token cifrado pelo Node", async () => {
  pedidos.length = 0;
  for (const base of BASES) {
    const ok = await chamar(
      "nina-whatsapp",
      `/nina-whatsapp/meta/${META_ID}?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=4242`,
      { method: "GET" },
      base,
    );
    igual([ok.status, await ok.text()], [200, "4242"], "desafio certo");
    const errado = await chamar(
      "nina-whatsapp",
      `/nina-whatsapp/meta/${META_ID}?hub.mode=subscribe&hub.verify_token=outro&hub.challenge=1`,
      { method: "GET" },
      base,
    );
    igual(errado.status, 403, "desafio errado");
  }
  // só a leitura da conexão: o desafio não toca nem prepara
  igual([...new Set(pedidos.map((p) => p.caminho))], ["/rest/v1/conexoes"], "pedidos");
});

await conferir(
  "o contexto: o POST assinado grava, registra a edge pelo ref e acorda o motor",
  async () => {
    pedidos.length = 0;
    esperas.length = 0;
    const corpo = '{ "object" :"whatsapp_business_account",  "entry":[ ], "nota":"ação" }\n';
    const assinatura = `sha256=${await hmacHex(APP_SECRET, corpo)}`;
    const errado = await chamar("nina-whatsapp", `/nina-whatsapp/meta/${META_ID}`, {
      method: "POST",
      headers: { "x-hub-signature-256": `sha256=${await hmacHex("outro", corpo)}` },
      body: corpo,
    });
    igual(errado.status, 401, "assinatura errada");
    igual(
      pedidos.filter((p) => p.rpc !== null),
      [],
      "o pedido recusado não prepara nem registra",
    );
    const r = await chamar(
      "nina-whatsapp",
      `/nina-whatsapp/meta/${META_ID}`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-hub-signature-256": assinatura },
        body: corpo,
      },
      BASES[1],
    );
    igual([r.status, await r.text()], [200, "ok"], "resposta");
    await Promise.all(esperas);
    await soltar();
    const rpcs = pedidos.filter((p) => p.rpc !== null);
    const semPreparo = rpcs.filter((p) => p.rpc !== "preparar_copia");
    igual(
      semPreparo.map((p) => [p.rpc, p.args]),
      [
        ["motor_endereco_edge", { p_ref: REF }],
        ["acordar_motor", { p_renovar: false }],
      ],
      "toque",
    );
    igual(
      rpcs.some((p) => p.rpc === "preparar_copia"),
      true,
      "preparo",
    );
    igual(
      rpcs.some((p) => p.rpc === "motor_endereco"),
      false,
      "sem motor_endereco",
    );
    if (esperas.length < 1) throw new Error("nada foi ao EdgeRuntime.waitUntil");
    igual(
      pedidos.filter((p) => p.caminho === "/rest/v1/eventos_webhook").map((p) => p.metodo),
      ["POST", "PATCH"],
      "evento gravado e marcado",
    );
  },
);

await conferir("o ambiente fora do formato: 500, sem ir ao banco", async () => {
  pedidos.length = 0;
  Deno.env.set("SUPABASE_URL", "https://c--abc-prod.lovable.cloud");
  try {
    const r = await chamar("nina-whatsapp", `/nina-whatsapp/meta/${META_ID}`, {
      method: "GET",
    });
    igual(r.status, 500, "status");
    igual(pedidos.length, 0, "pedidos ao banco");
  } finally {
    Deno.env.set("SUPABASE_URL", `https://${REF}.supabase.co`);
  }
});

console.log(`\n${feitos} ok, ${falhas} falha(s) (Deno ${Deno.version.deno})`);
Deno.exit(falhas === 0 ? 0 : 1);
