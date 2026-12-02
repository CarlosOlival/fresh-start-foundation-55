// @vitest-environment node
// A Ciranda na edge: o motor (spec, seção 3; migration nina_edge_motor, base
// 0058, aplicada pelo agente do Lovable em 26/11/2026 como drizzle 0004). A coluna motor.url_edge, a
// motor_endereco_edge, e a motor_endereco e a acordar_motor recriadas, sobre a imitação do pg_net de
// supabase-imitacao.sql (net.http_post só grava o pedido em net.http_request_queue).
// Concorrência: o PGlite é um backend só (uma conexão), então duas transações não se cruzam aqui.
// O teste confere a trava pelo texto (o for update da motor_endereco_edge e a condição url_edge nulo
// no próprio update da motor_endereco, que o Postgres confere de novo na linha gravada por quem
// segurava a trava) e cada ordem das chamadas, uma depois da outra. As corridas de verdade (duas
// sessões, uma segurando a linha por 3 s) foram conferidas à parte num Postgres 17 local em
// 26/11/2026: a motor_endereco antiga espera e não grava; outro ref espera e recebe false; o mesmo
// ref espera e recebe true sem mudar url_em; na cópia sem a linha, uma linha só; a acordar_motor que
// espera o registro toca a edge.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "vitest";
import {
  montarBase,
  PASTA_BASE,
  temFuncao,
  TEMPO_TESTE,
  usarBanco,
  type Banco,
  type Linha,
} from "./montar";

const base = await montarBase();

/** O envio, como foi aplicado (a cópia da migration do Lovable na base). */
const ARQ = join(PASTA_BASE, "0058_nina_edge_motor.sql");

// Base sem o nina_motor_acordado (as migrations de antes da 0020, sem NINA_SQL_EXTRA), para provar
// a trava.
const baseSemMotor = await montarBase({
  semExtra: true,
  filtroMigrations: (nome) => nome < "0020",
});

const REF_A = "abcdefghij0123456789";
const REF_B = "zyxwvutsrq9876543210";
const edgeDe = (ref: string) => `https://${ref}.supabase.co/functions/v1/nina-worker`;
const SITE_A = "https://nina-a.exemplo.test";
const SITE_B = "https://nina-b.exemplo.test";
const ROTA = "/api/public/cron/mensageria";
const FUNCOES = [
  "public.motor_endereco_edge(text)",
  "public.motor_endereco(text)",
  "public.acordar_motor(boolean)",
];

// ---------------------------------------------------------------------------
// ajudantes
// ---------------------------------------------------------------------------

/** Um comando como o servidor (service_role). */
function servidor(t: Banco, texto: string, params?: unknown[]) {
  return t.como("service_role", null, (q) => q(texto, params));
}

async function registrar(t: Banco, ref: string | null): Promise<boolean> {
  const [r] = await servidor(t, "select public.motor_endereco_edge($1) as r", [ref]);
  return r.r as boolean;
}

async function endereco(t: Banco, url: string | null): Promise<boolean> {
  const [r] = await servidor(t, "select public.motor_endereco($1) as r", [url]);
  return r.r as boolean;
}

async function acordar(t: Banco, renovar?: boolean): Promise<string> {
  const [r] =
    renovar === undefined
      ? await servidor(t, "select public.acordar_motor() as r", [])
      : await servidor(t, "select public.acordar_motor($1) as r", [renovar]);
  return r.r as string;
}

async function linhas(t: Banco) {
  return t.sql(
    `select url, url_edge, chave, url_em, tocado_em, preparada_em, relogio_em, relogio_versao
       from public.motor`,
  );
}

async function linha(t: Banco) {
  const l = await linhas(t);
  t.igual(l.length, 1, "uma linha no motor");
  return l[0];
}

async function chamadas(t: Banco) {
  return t.sql(
    "select method, url, headers, body, timeout_milliseconds from net.http_request_queue order by id",
  );
}

/** O pedido do toque, como o pg_net o recebe. */
function pedido(url: string, chave: string) {
  return {
    method: "POST",
    url,
    headers: { "Content-Type": "application/json", "x-nina-motor": chave },
    body: {},
    timeout_milliseconds: 60_000,
  };
}

const ms = (d: Date | null | undefined) => (d instanceof Date ? d.getTime() : null);

/** Põe url_em num momento conhecido do passado, para provar que uma chamada não o muda. */
async function urlEmAntigo(t: Banco): Promise<number | null> {
  await t.sql("update public.motor set url_em = now() - interval '1 hour'");
  return ms((await linha(t)).url_em);
}

/** Roda um SQL como o dono das funções do app (o "postgres" do real). */
async function comoDono(t: Banco, texto: string) {
  await t.sql("set role dono_app");
  try {
    return await t.sql(texto);
  } finally {
    await t.sql("reset role");
  }
}

// O que o remix trouxe: a estrutura, sem as linhas, sem os gatilhos em auth.users, sem as tabelas
// do tempo real e sem agendamento (como em preparar-copia.test.ts).
async function virarCopia(t: Banco): Promise<void> {
  await t.sql(`
    do $$
    declare
      r record;
    begin
      for r in select tablename from pg_catalog.pg_tables where schemaname = 'public' loop
        execute format('truncate table public.%I cascade', r.tablename);
      end loop;
      for r in select tgname from pg_catalog.pg_trigger
                where tgrelid = 'auth.users'::regclass and not tgisinternal loop
        execute format('drop trigger %I on auth.users', r.tgname);
      end loop;
      for r in select schemaname, tablename from pg_catalog.pg_publication_tables
                where pubname = 'supabase_realtime' loop
        execute format('alter publication supabase_realtime drop table %I.%I', r.schemaname, r.tablename);
      end loop;
      delete from cron.job;
    end;
    $$;
  `);
}

/** O que a preparar_copia deixa: os dados iniciais, o gatilho da 1ª conta, o tempo real e os jobs. */
async function preparo(t: Banco) {
  const [r] = await t.sql(
    `select (select count(*)::int from public.etapas) as etapas,
            (select count(*)::int from public.configuracao) as configuracao,
            (select count(*)::int from public.ia_precos) as precos,
            (select string_agg(tgname, ',' order by tgname) from pg_catalog.pg_trigger
              where tgrelid = 'auth.users'::regclass and not tgisinternal) as gatilhos,
            (select string_agg(tablename, ',' order by tablename) from pg_catalog.pg_publication_tables
              where pubname = 'supabase_realtime') as tempo_real,
            (select string_agg(jobname || ' ' || schedule || ' ' || command, ',' order by jobname)
               from cron.job where active) as jobs`,
  );
  return r;
}

async function preparar(t: Banco): Promise<string> {
  const [r] = await servidor(t, "select public.preparar_copia() as r", []);
  return r.r as string;
}

/** O corpo (prosrc) de cada função criada no arquivo, pelo nome. */
function corpos(texto: string): Map<string, string> {
  const m = new Map<string, string>();
  const re = /create\s+or\s+replace\s+function\s+public\.([a-z_]+)\s*\(/gi;
  let x: RegExpExecArray | null;
  while ((x = re.exec(texto))) {
    const ini = texto.indexOf("as $$", x.index) + "as $$".length;
    const fim = texto.indexOf("$$", ini);
    m.set(x[1]!, texto.slice(ini, fim));
  }
  return m;
}

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

// asserções fora de um banco (só comparam valores)
const t0 = {
  igual: (a: unknown, b: unknown, msg: string) => {
    if (JSON.stringify(a) !== JSON.stringify(b))
      throw new Error(`${msg}: veio ${JSON.stringify(a)}, esperava ${JSON.stringify(b)}`);
  },
  ok: (cond: unknown, msg: string) => {
    if (!cond) throw new Error(msg);
  },
};

// ---------------------------------------------------------------------------

describe("banco: motor na edge (montagem)", () => {
  it("a base aplica a 0058 depois da 0057 e tem a motor_endereco_edge; a base sem a 0020 não tem o motor", () => {
    const i = base.aplicados.indexOf("0058_nina_edge_motor.sql");
    t0.ok(i > 0, "a 0058 foi aplicada");
    t0.igual(base.aplicados[i - 1], "0057_nina_contexto_documentos_4.sql", "logo depois da 0057");
    t0.igual(temFuncao(base, "motor_endereco_edge"), true, "motor_endereco_edge");
    t0.igual(
      ["acordar_motor", "motor_endereco_edge"].map((f) => temFuncao(baseSemMotor, f)),
      [false, false],
      "a base sem a 0020",
    );
  });
});

describe("banco: motor na edge (o texto do envio)", () => {
  it("cabeçalho, trava antes de tudo, sem BEGIN/COMMIT, sem cron e sem pedido HTTP na migration", async () => {
    const bruto = await readFile(ARQ, "utf8");
    const cabecalho = bruto.slice(0, bruto.search(/^(?!--)/m));
    t0.ok(/^-- nina_edge_motor\b/.test(bruto), "o cabeçalho começa pelo nome do envio");
    t0.ok(/spec-nina-na-edge\.md/.test(cabecalho), "o cabeçalho cita a spec");
    t0.ok(/Depende de: nina_motor_acordado/.test(cabecalho), "o cabeçalho diz a dependência");
    t0.ok(/types\.ts muda/.test(cabecalho), "o cabeçalho diz que o types.ts muda com ele");
    const texto = bruto.replace(/--[^\n]*/g, "");
    const trava = texto.search(/^do \$\$/m);
    t0.ok(trava >= 0, "tem a trava");
    t0.ok(trava < texto.search(/alter\s+table/i), "a trava vem antes da coluna");
    t0.ok(
      texto.search(/alter\s+table/i) < texto.search(/create\s+or\s+replace\s+function/i),
      "a coluna vem antes das funções",
    );
    t0.igual(/^\s*(begin|commit)(\s+transaction)?\s*;/im.test(texto), false, "sem BEGIN/COMMIT");
    t0.igual(/cron\./i.test(bruto), false, "nada do cron");
    t0.igual(/create\s+extension/i.test(texto), false, "nenhuma extensão");
    // o único net.http_post é o do corpo da acordar_motor, que a migration não executa
    t0.igual((texto.match(/net\.http_post/gi) ?? []).length, 1, "um net.http_post só");
    t0.ok(
      (corpos(texto).get("acordar_motor") ?? "").includes("net.http_post"),
      "dentro da acordar_motor",
    );
  });

  it("cria a motor_endereco_edge e recria só a motor_endereco e a acordar_motor, com os grants", async () => {
    const texto = (await readFile(ARQ, "utf8")).replace(/--[^\n]*/g, "");
    t0.igual(
      [...corpos(texto).keys()],
      ["motor_endereco_edge", "motor_endereco", "acordar_motor"],
      "as funções do envio",
    );
    t0.igual(/preparar_copia/i.test(texto), false, "a preparar_copia não muda");
    for (const f of [
      "motor_endereco_edge(text)",
      "motor_endereco(text)",
      "acordar_motor(boolean)",
    ]) {
      const e = f.replace(/[()]/g, "\\$&");
      t0.ok(
        new RegExp(
          `revoke execute on function public\\.${e} from public, anon, authenticated;\\s*grant execute on function public\\.${e} to service_role;`,
        ).test(texto),
        `revoke e grant de ${f}`,
      );
    }
  });

  it("não semeia nada: sem endereço de verdade, ref, segredo, id nem e-mail; a tabela só ganha a linha vazia", async () => {
    const bruto = await readFile(ARQ, "utf8");
    const texto = bruto.replace(/--[^\n]*/g, "");
    t0.igual(/[a-z0-9]{20}\.supabase\.co/i.test(bruto), false, "nenhum ref de verdade");
    t0.igual(
      /lovable\.(app|dev|cloud)|lovableproject/i.test(bruto),
      false,
      "nenhum endereço do app",
    );
    t0.igual(/bearer|sbp_|sb_secret_|ghp_|sk-|password/i.test(bruto), false, "nenhum segredo");
    t0.igual(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(bruto), false, "nenhum id");
    t0.igual(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/i.test(bruto), false, "nenhum e-mail");
    const inserts = texto.match(/insert\s+into\s+public\.[a-z_]+\s*\([^)]*\)/gi) ?? [];
    t0.igual(
      inserts.map((s) => s.replace(/\s+/g, " ").toLowerCase()),
      ["insert into public.motor (id)", "insert into public.motor (id)"],
      "só a linha vazia, dentro das funções",
    );
    // fora dos corpos das funções, nada grava na tabela
    const foraDasFuncoes = texto.replace(/as \$\$[\s\S]*?\$\$;/g, "");
    t0.igual(
      /\b(insert|update|delete)\b/i.test(foraDasFuncoes),
      false,
      "nenhuma escrita fora das funções",
    );
  });

  it("os hashes da trava e do cabeçalho são os do texto da base 0020 e os deste envio", async () => {
    const bruto = await readFile(ARQ, "utf8");
    const d0020 = corpos(await readFile(join(PASTA_BASE, "0020_nina_motor_acordado.sql"), "utf8"));
    const envio = corpos(bruto);
    const esperado: [string, string | null, string][] = [
      [
        "motor_endereco(text)",
        md5(d0020.get("motor_endereco") ?? ""),
        md5(envio.get("motor_endereco") ?? ""),
      ],
      [
        "acordar_motor(boolean)",
        md5(d0020.get("acordar_motor") ?? ""),
        md5(envio.get("acordar_motor") ?? ""),
      ],
      ["motor_endereco_edge(text)", null, md5(envio.get("motor_endereco_edge") ?? "")],
    ];
    const tupla = ([nome, hp, he]: [string, string | null, string]) =>
      `('${nome}', ${hp ? `'${hp}'` : "null"}, '${he}')`;
    for (const e of esperado) {
      const l = tupla(e);
      // na trava (sem comentário) e no SELECT de conferência do cabeçalho (comentado)
      t0.ok(bruto.includes(`      ${l}`), `na trava: ${l}`);
      t0.ok(bruto.includes(`--   ${l}`), `no cabeçalho: ${l}`);
    }
    // os únicos 32 hexadecimais do arquivo são esses hashes
    const hashes = new Set(esperado.flatMap(([, hp, he]) => [hp, he]).filter(Boolean));
    t0.igual(
      [...new Set(bruto.match(/[0-9a-f]{32}/g) ?? [])].filter((h) => !hashes.has(h)),
      [],
      "nenhum outro hexadecimal de 32",
    );
  });
});

describe("banco: motor na edge", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  // -------------------------------------------------------------------------
  // a coluna
  // -------------------------------------------------------------------------

  it("url_edge: text, nula, nasce nula; url e o check dela como antes; nenhuma URL semeada", async () => {
    const cols = await t.sql(
      `select column_name as c, data_type as tipo, is_nullable as nulo, column_default as padrao
         from information_schema.columns
        where table_schema = 'public' and table_name = 'motor' and column_name in ('url', 'url_edge')
        order by 1`,
    );
    t.igual(
      cols,
      [
        { c: "url", tipo: "text", nulo: "YES", padrao: null },
        { c: "url_edge", tipo: "text", nulo: "YES", padrao: null },
      ],
      "as colunas",
    );
    const checks = await t.sql(
      `select conname as nome, pg_get_constraintdef(oid) as def from pg_constraint
        where conrelid = 'public.motor'::regclass and contype = 'c' order by 1`,
    );
    t.igual(
      checks.map((c: Linha) => c.nome),
      ["motor_linha_unica", "motor_url_edge_formato", "motor_url_formato"],
      "os checks da tabela",
    );
    const def = (n: string) => checks.find((c: Linha) => c.nome === n)?.def as string;
    t.ok(def("motor_url_formato").includes("char_length(url) <= 261"), "o check da url fica");
    t.ok(
      def("motor_url_edge_formato").includes(
        "^https://[a-z0-9]{20}[.]supabase[.]co/functions/v1/nina-worker$",
      ),
      "o check da url_edge é o exato",
    );
    const l = await linha(t);
    t.igual([l.url, l.url_edge, l.url_em, l.tocado_em], [null, null, null, null], "nada gravado");
    t.ok(l.preparada_em instanceof Date, "a linha do original continua preparada");
  });

  it("o check da url_edge aceita só o endereço exato da nina-worker", async () => {
    await t.sql("update public.motor set url_edge = $1", [edgeDe(REF_A)]);
    await t.sql("update public.motor set url_edge = null");
    for (const url of [
      "",
      `http://${REF_A}.supabase.co/functions/v1/nina-worker`,
      `https://${REF_A.toUpperCase()}.supabase.co/functions/v1/nina-worker`,
      `https://${REF_A.slice(1)}.supabase.co/functions/v1/nina-worker`,
      `https://${REF_A}x.supabase.co/functions/v1/nina-worker`,
      `https://abcdefghij-123456789.supabase.co/functions/v1/nina-worker`,
      `https://${REF_A}.supabase.com/functions/v1/nina-worker`,
      `https://${REF_A}.supabaseXco/functions/v1/nina-worker`,
      `https://${REF_A}.supabase.co.exemplo.test/functions/v1/nina-worker`,
      `https://${REF_A}.supabase.co:443/functions/v1/nina-worker`,
      `https://${REF_A}.supabase.co/functions/v1/nina-whatsapp`,
      `https://${REF_A}.supabase.co/functions/v1/nina-worker/`,
      `https://${REF_A}.supabase.co/functions/v1/nina-worker?x=1`,
      `https://${REF_A}.supabase.co/nina-worker`,
      `${edgeDe(REF_A)}\n`,
      ` ${edgeDe(REF_A)}`,
      `https://x@${REF_A}.supabase.co/functions/v1/nina-worker`,
      SITE_A,
      SITE_A + ROTA,
    ]) {
      await t.erro(t.sql("update public.motor set url_edge = $1", [url]), "motor_url_edge_formato");
    }
    t.igual((await linha(t)).url_edge, null, "nada mudou");
  });

  // -------------------------------------------------------------------------
  // motor_endereco_edge
  // -------------------------------------------------------------------------

  it("motor_endereco_edge: grava uma vez (true, url_em); o mesmo ref dá true sem mudar url_em; chave e resto intactos", async () => {
    const antes = await linha(t);
    t.igual(await registrar(t, REF_A), true, "1ª vez");
    const l1 = await linha(t);
    t.igual(l1.url_edge, edgeDe(REF_A), "url_edge montado por dentro");
    t.ok(l1.url_em instanceof Date, "url_em gravado");
    t.igual(
      [l1.url, l1.chave, ms(l1.preparada_em), l1.tocado_em, l1.relogio_em, l1.relogio_versao],
      [
        antes.url,
        antes.chave,
        ms(antes.preparada_em),
        antes.tocado_em,
        antes.relogio_em,
        antes.relogio_versao,
      ],
      "o resto da linha",
    );
    const urlEm = await urlEmAntigo(t);
    t.igual(await registrar(t, REF_A), true, "o mesmo ref");
    const l2 = await linha(t);
    t.igual(
      [l2.url_edge, ms(l2.url_em), l2.chave],
      [edgeDe(REF_A), urlEm, antes.chave],
      "sem mudar",
    );
    t.igual(await chamadas(t), [], "registrar não toca");
  });

  it("motor_endereco_edge: ref inválido ou outro ref já gravado dá false e não muda nada", async () => {
    const invalidos: (string | null)[] = [
      null,
      "",
      REF_A.slice(1),
      REF_A + "x",
      REF_A.toUpperCase(),
      "abcdefghij-123456789",
      "abcdefghij.123456789",
      "abcdefghij_123456789",
      `${REF_A}\n`,
      ` ${REF_A.slice(1)}`,
      "abcdefghijã123456789",
      edgeDe(REF_A),
      `${REF_A}.supabase.co`,
      "https://outro.exemplo.test",
    ];
    const vazio = await linha(t);
    for (const ref of invalidos) {
      t.igual(await registrar(t, ref), false, `inválido: ${JSON.stringify(ref)}`);
    }
    t.igual(await linha(t), vazio, "antes do registro, nada mudou");

    t.igual(await registrar(t, REF_A), true, "registra o A");
    const urlEm = await urlEmAntigo(t);
    const gravada = await linha(t);
    t.igual(await registrar(t, REF_B), false, "outro ref");
    for (const ref of invalidos) {
      t.igual(await registrar(t, ref), false, `inválido depois: ${JSON.stringify(ref)}`);
    }
    const depois = await linha(t);
    t.igual(depois, gravada, "depois do registro, nada mudou");
    t.igual([depois.url_edge, ms(depois.url_em)], [edgeDe(REF_A), urlEm], "o A e o url_em");
  });

  it("motor_endereco_edge na cópia sem a linha: ref inválido não cria nada; o válido cria a linha sem preparada_em", async () => {
    await t.sql("delete from public.motor");
    t.igual(await registrar(t, "invalido"), false, "inválido");
    t.igual(await linhas(t), [], "o ref inválido não cria a linha");
    t.igual(await registrar(t, REF_A), true, "válido");
    const l = await linha(t);
    t.igual(
      [l.url, l.url_edge, l.preparada_em, l.relogio_em, l.tocado_em],
      [null, edgeDe(REF_A), null, null, null],
      "a linha da cópia",
    );
    t.ok(l.url_em instanceof Date, "url_em");
    t.ok(/^[0-9a-f]{64}$/.test(l.chave), "chave nova, sorteada pelo banco");
  });

  it("na cópia do remix: registra antes de preparar; a preparar_copia semeia, guarda o endereço e o 1º admin funciona", async () => {
    t.igual(await preparar(t), "preparada", "o original instala o relógio");
    const original = await preparo(t);
    t.ok(
      original.etapas > 0 && original.precos > 0 && original.configuracao === 1,
      "dados do original",
    );
    t.ok(
      original.gatilhos && original.tempo_real && original.jobs,
      "gatilho, tempo real e jobs no original",
    );
    await virarCopia(t);
    t.igual(await linhas(t), [], "a cópia sem a linha do motor");
    t.igual(await registrar(t, REF_A), true, "o servidor da cópia registra o ref dela");
    t.igual(await preparar(t), "preparada", "a cópia se prepara");
    t.igual(await preparo(t), original, "igual ao original");
    const l = await linha(t);
    t.igual(l.url_edge, edgeDe(REF_A), "o endereço fica");
    t.ok(l.preparada_em instanceof Date && l.relogio_em instanceof Date, "preparada e com relógio");
    t.igual(await preparar(t), "pronta", "a 2ª chamada");
    const u = await t.criarUsuario("primeira@exemplo.test", "Primeira");
    t.igual(await t.sql("select user_id, papel::text from public.membros"), [
      { user_id: u, papel: "admin" },
    ]);
    // e o toque da cópia vai para a edge dela
    t.igual(await acordar(t), "tocado");
    t.igual(await chamadas(t), [pedido(edgeDe(REF_A), l.chave)], "o pedido");
  });

  // -------------------------------------------------------------------------
  // a motor_endereco antiga
  // -------------------------------------------------------------------------

  it("motor_endereco antes da edge: a mesma de antes (grava, troca e recusa o inválido)", async () => {
    t.igual(await endereco(t, SITE_A), true, "grava");
    t.igual(await endereco(t, SITE_A), false, "o mesmo não grava");
    t.igual(await endereco(t, SITE_B), true, "troca");
    t.igual(await endereco(t, "http://nina.exemplo.test"), false, "inválido");
    const l = await linha(t);
    t.igual([l.url, l.url_edge], [SITE_B, null], "a url");
    await t.sql("delete from public.motor");
    t.igual(await endereco(t, null), false, "sem endereço");
    const c = await linha(t);
    t.igual(
      [c.url, c.url_edge, c.preparada_em],
      [null, null, null],
      "cria a linha da cópia, como antes",
    );
  });

  it("motor_endereco depois da edge: não muda url nem url_em (nem com url vazia, nem na cópia)", async () => {
    t.igual(await endereco(t, SITE_A), true, "o site gravou antes");
    t.igual(await registrar(t, REF_A), true, "a edge");
    const urlEm = await urlEmAntigo(t);
    const antes = await linha(t);
    t.igual(await endereco(t, SITE_B), false, "outro site");
    t.igual(await endereco(t, SITE_A), false, "o mesmo site");
    t.igual(await linha(t), antes, "nada mudou");
    t.igual([antes.url, ms(antes.url_em)], [SITE_A, urlEm], "url e url_em");

    // a cópia: a edge registrada antes de qualquer site
    await t.sql("delete from public.motor");
    t.igual(await registrar(t, REF_B), true, "a edge na cópia");
    const urlEmCopia = await urlEmAntigo(t);
    t.igual(await endereco(t, SITE_A), false, "o site antigo depois");
    const c = await linha(t);
    t.igual([c.url, c.url_edge, ms(c.url_em)], [null, edgeDe(REF_B), urlEmCopia], "a cópia");
  });

  // -------------------------------------------------------------------------
  // acordar_motor
  // -------------------------------------------------------------------------

  it("acordar_motor sem endereço: sem_endereco e nenhum pedido (também sem a linha)", async () => {
    t.igual(await acordar(t), "sem_endereco");
    t.igual(await acordar(t, true), "sem_endereco");
    await t.sql("delete from public.motor");
    t.igual(await acordar(t), "sem_endereco", "sem a linha");
    t.igual(await chamadas(t), [], "nenhum pedido");
  });

  it("acordar_motor só com url (o site): a rota do worker, como antes", async () => {
    await endereco(t, SITE_A);
    t.igual(await acordar(t), "tocado");
    const l = await linha(t);
    t.ok(l.tocado_em instanceof Date, "tocado_em");
    t.igual(await chamadas(t), [pedido(SITE_A + ROTA, l.chave)], "o pedido");
  });

  it("acordar_motor só com url_edge: a nina-worker, com a chave no x-nina-motor, corpo {} e 60 s", async () => {
    await registrar(t, REF_A);
    t.igual(await acordar(t), "tocado");
    const l = await linha(t);
    t.ok(l.tocado_em instanceof Date, "tocado_em");
    t.igual(l.url, null, "sem site");
    t.igual(await chamadas(t), [pedido(edgeDe(REF_A), l.chave)], "o pedido");
  });

  it("acordar_motor com os dois: sempre a edge, nunca o site, nem depois da chamada antiga", async () => {
    await endereco(t, SITE_A);
    await registrar(t, REF_A);
    t.igual(await acordar(t), "tocado", "1º toque");
    // a versão antiga do site tenta gravar o endereço dela e tocar
    t.igual(await endereco(t, SITE_B), false, "a chamada antiga");
    await t.sql("update public.motor set tocado_em = now() - interval '41 seconds'");
    t.igual(await acordar(t), "tocado", "2º toque");
    await t.sql("update public.motor set tocado_em = now() - interval '11 seconds'");
    t.igual(await acordar(t, true), "tocado", "a renovação");
    const l = await linha(t);
    t.igual(l.url, SITE_A, "o site guardado não muda");
    t.igual(
      await chamadas(t),
      [1, 2, 3].map(() => pedido(edgeDe(REF_A), l.chave)),
      "os três pedidos na edge",
    );
  });

  it("acordar_motor com a edge: as janelas de 40 s (toque e worker) e de 10 s (renovação) valem igual", async () => {
    await registrar(t, REF_A);
    t.igual(await acordar(t), "tocado");
    t.igual(await acordar(t), "recente", "logo depois");
    await t.sql("update public.motor set tocado_em = now() - interval '39 seconds'");
    t.igual(await acordar(t), "recente", "39 s depois");
    await t.sql("update public.motor set tocado_em = now() - interval '41 seconds'");
    t.igual(await acordar(t), "tocado", "41 s depois");
    await t.sql("update public.motor set tocado_em = now() - interval '41 seconds'");
    await t.sql(
      "update public.configuracao set worker_visto_em = now() - interval '10 seconds' where id = 1",
    );
    t.igual(await acordar(t), "recente", "o worker rodou há 10 s");
    t.igual(await acordar(t, false), "recente", "false é o toque comum");
    t.igual(await acordar(t, true), "tocado", "a renovação não olha o worker");
    t.igual(await acordar(t, true), "recente", "renovação logo depois de um toque");
    await t.sql("update public.motor set tocado_em = now() - interval '11 seconds'");
    t.igual(await acordar(t, true), "tocado", "renovação 11 s depois");
    t.igual((await chamadas(t)).length, 4, "quatro pedidos");
  });

  // -------------------------------------------------------------------------
  // a trava da linha (concorrência)
  // -------------------------------------------------------------------------

  it("a trava: a motor_endereco_edge segura a linha; a motor_endereco confere url_edge nulo no próprio update", async () => {
    const [f] = await t.sql(
      `select (select prosrc from pg_proc where oid = 'public.motor_endereco_edge(text)'::regprocedure) as edge,
              (select prosrc from pg_proc where oid = 'public.motor_endereco(text)'::regprocedure) as antiga,
              (select prosrc from pg_proc where oid = 'public.acordar_motor(boolean)'::regprocedure) as acordar`,
    );
    const edge = (f.edge as string).replace(/\s+/g, " ");
    const validar = edge.indexOf(
      "if p_ref is null or p_ref !~ '^[a-z0-9]{20}$' then return false;",
    );
    const inserir = edge.indexOf(
      "insert into public.motor (id) values (true) on conflict (id) do nothing;",
    );
    const travar = edge.indexOf(
      "select mo.url_edge into v_edge from public.motor mo where mo.id for update;",
    );
    const gravar = edge.indexOf(
      "update public.motor mo set url_edge = v_url, url_em = now() where mo.id;",
    );
    t.ok(validar >= 0 && validar < inserir, "confere o ref antes de qualquer escrita");
    t.ok(inserir < travar && travar < gravar, "cria a linha, trava e só depois grava");
    t.igual(/chave/i.test(f.edge), false, "não lê nem muda a chave");
    t.ok(
      (f.antiga as string)
        .replace(/\s+/g, " ")
        .includes(
          "update public.motor mo set url = p_url, url_em = now() where mo.id and mo.url is distinct from p_url and mo.url_edge is null;",
        ),
      "a condição url_edge nulo no próprio update",
    );
    t.ok(
      (f.acordar as string)
        .replace(/\s+/g, " ")
        .includes("from public.motor mo where mo.id for update;"),
      "a acordar_motor segura a linha",
    );
    t.ok(
      (f.acordar as string).includes(
        "url := coalesce(v_edge, v_url || '/api/public/cron/mensageria')",
      ),
      "o destino",
    );
  });

  it("cada ordem das chamadas, uma depois da outra, dá o mesmo resultado que a trava garante", async () => {
    // edge e edge do mesmo ref: as duas true, uma gravação só
    t.igual([await registrar(t, REF_A), await registrar(t, REF_A)], [true, true], "A e A");
    // edge e edge de outro ref: só a primeira fica
    t.igual(await registrar(t, REF_B), false, "A e depois B");
    t.igual((await linha(t)).url_edge, edgeDe(REF_A), "fica o A");
    // site e depois edge: os dois gravam; edge e depois site: o site não grava
    await t.sql("delete from public.motor");
    t.igual([await endereco(t, SITE_A), await registrar(t, REF_A)], [true, true], "site e edge");
    await t.sql("delete from public.motor");
    t.igual([await registrar(t, REF_A), await endereco(t, SITE_A)], [true, false], "edge e site");
    t.igual((await linha(t)).url, null, "o site não entrou");
  });

  // -------------------------------------------------------------------------
  // permissões
  // -------------------------------------------------------------------------

  it("permissões: só o servidor executa as três; nada para PUBLIC; ninguém lê nem grava a tabela (nem a url_edge)", async () => {
    const exec = await t.sql(
      `select f, papel, has_function_privilege(papel, f, 'execute') as pode
         from unnest($1::text[]) with ordinality as x(f, i),
              unnest(array['anon', 'authenticated', 'service_role']) papel
        order by i, papel`,
      [FUNCOES],
    );
    t.igual(
      exec.map((r: Linha) => [r.f, r.papel, r.pode]),
      FUNCOES.flatMap((f) => [
        [f, "anon", false],
        [f, "authenticated", false],
        [f, "service_role", true],
      ]),
      "execute",
    );
    const publico = await t.sql(
      `select p.proname from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        where p.oid = any ($1::regprocedure[]) and a.grantee = 0`,
      [FUNCOES],
    );
    t.igual(publico, [], "nada para PUBLIC");

    const def = await t.sql(
      `select p.proname as nome, p.prosecdef as sd, p.proconfig as cfg, pg_get_userbyid(p.proowner) as dono,
              l.lanname as lingua, p.provolatile as vol,
              pg_get_function_identity_arguments(p.oid) as id_args,
              pg_get_function_arguments(p.oid) as args,
              pg_get_function_result(p.oid) as res
         from pg_proc p join pg_language l on l.oid = p.prolang
        where p.oid = any ($1::regprocedure[]) order by p.proname`,
      [FUNCOES],
    );
    t.igual(
      def.map((r: Linha) => [
        r.nome,
        r.sd,
        r.cfg,
        r.dono,
        r.lingua,
        r.vol,
        r.id_args,
        r.args,
        r.res,
      ]),
      [
        [
          "acordar_motor",
          true,
          ['search_path=""'],
          "dono_app",
          "plpgsql",
          "v",
          "p_renovar boolean",
          "p_renovar boolean DEFAULT false",
          "text",
        ],
        [
          "motor_endereco",
          true,
          ['search_path=""'],
          "dono_app",
          "plpgsql",
          "v",
          "p_url text",
          "p_url text",
          "boolean",
        ],
        [
          "motor_endereco_edge",
          true,
          ['search_path=""'],
          "dono_app",
          "plpgsql",
          "v",
          "p_ref text",
          "p_ref text",
          "boolean",
        ],
      ],
      "assinatura, resultado, security definer, search_path vazio e dono",
    );
    const sobrecargas = await t.sql(
      `select p.proname, count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('motor_endereco_edge', 'motor_endereco', 'acordar_motor')
        group by 1 order by 1`,
    );
    t.igual(
      sobrecargas.map((r: Linha) => [r.proname, r.n]),
      [
        ["acordar_motor", 1],
        ["motor_endereco", 1],
        ["motor_endereco_edge", 1],
      ],
      "uma assinatura só de cada",
    );

    const tab = await t.sql(
      `select papel, p from unnest(array['anon', 'authenticated', 'service_role']) papel,
              unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
        where has_table_privilege(papel, 'public.motor', p)`,
    );
    t.igual(tab, [], "nenhum privilégio na tabela");
    const col = await t.sql(
      `select papel, p from unnest(array['anon', 'authenticated', 'service_role']) papel,
              unnest(array['select', 'insert', 'update', 'references']) p
        where has_column_privilege(papel, 'public.motor', 'url_edge', p)`,
    );
    t.igual(col, [], "nenhum privilégio na url_edge");
    const [rls] = await t.sql(
      `select c.relrowsecurity as r,
              (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'motor') as n
         from pg_class c where c.oid = 'public.motor'::regclass`,
    );
    t.igual([rls.r, rls.n], [true, 0], "RLS ligada e sem policy");

    // chamadas de verdade
    for (const papel of ["anon", "authenticated"] as const) {
      for (const sql of [
        `select public.motor_endereco_edge('${REF_A}')`,
        "select public.motor_endereco('https://outro.exemplo.test')",
        "select public.acordar_motor()",
        "select url_edge from public.motor",
      ])
        await t.erro(
          t.como(papel, null, (q) => q(sql)),
          "permission denied",
        );
    }
    for (const sql of [
      "select url_edge from public.motor",
      `update public.motor set url_edge = '${edgeDe(REF_B)}'`,
    ])
      await t.erro(
        t.como("service_role", null, (q) => q(sql)),
        "permission denied",
      );
    t.igual((await linha(t)).url_edge, null, "nada mudou");
    t.igual(await chamadas(t), [], "nenhum toque");
  });

  it("a chave nunca sai do banco: só acordar_motor e motor_confere a leem; o registro não a muda", async () => {
    const leem = await t.sql(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prosrc ~* '\\.chave\\M' and p.prosrc ~* 'public\\.motor\\M'
        order by 1`,
    );
    t.igual(
      leem.map((r: Linha) => r.proname),
      ["acordar_motor", "motor_confere"],
      "as funções que leem a chave",
    );
    const { chave } = await linha(t);
    const saidas = [
      await registrar(t, REF_A),
      await registrar(t, REF_A),
      await registrar(t, REF_B),
      await registrar(t, "x"),
      await endereco(t, SITE_A),
      await acordar(t),
    ];
    t.igual(saidas, [true, true, false, false, false, "tocado"], "as saídas");
    t.igual((await linha(t)).chave, chave, "a chave não muda");
  });

  // -------------------------------------------------------------------------
  // o envio aplicado de novo e a trava
  // -------------------------------------------------------------------------

  it("aplicar o envio de novo não muda nada (a trava aceita o texto deste envio)", async () => {
    await endereco(t, SITE_A);
    await registrar(t, REF_A);
    await acordar(t);
    const antes = await linha(t);
    const funcoes = async () =>
      t.sql(
        `select p.proname, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p
          where p.oid = any ($1::regprocedure[]) order by 1`,
        [FUNCOES],
      );
    const f1 = await funcoes();
    await t.aplicar(ARQ);
    t.igual(await linha(t), antes, "a linha");
    t.igual(await funcoes(), f1, "as funções e os grants");
    await t.erro(
      t.sql("update public.motor set url_edge = 'https://x.exemplo.test'"),
      "motor_url_edge_formato",
    );
  });

  it("a trava recusa a função recriada por outra entrega e não deixa nada", async () => {
    await comoDono(
      t,
      `create or replace function public.acordar_motor(p_renovar boolean default false)
       returns text language plpgsql security definer set search_path = ''
       as $$ begin return 'outra'; end; $$;`,
    );
    const e1 = await t.erro(t.aplicar(ARQ), "funcao_mudou_antes_do_motor_edge");
    t.ok(
      String((e1 as { hint?: string }).hint).includes("acordar_motor(boolean)"),
      "a dica diz qual",
    );
    t.igual(await acordar(t), "outra", "a de outra entrega fica");

    await comoDono(
      t,
      `create or replace function public.motor_endereco_edge(p_ref text)
       returns boolean language plpgsql security definer set search_path = ''
       as $$ begin return false; end; $$;`,
    );
    const e2 = await t.erro(t.aplicar(ARQ), "funcao_mudou_antes_do_motor_edge");
    t.ok(
      String((e2 as { hint?: string }).hint).includes("motor_endereco_edge(text)"),
      "a dica diz qual",
    );
    t.igual(await registrar(t, REF_A), false, "a de outra entrega fica");
  });
});

// A trava do começo, num banco montado só até antes do nina_motor_acordado (base 0020).
describe("banco: motor na edge sem o nina_motor_acordado", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(baseSemMotor);

  it("o envio é recusado (falta_nina_motor_acordado) e não deixa nada", async () => {
    await t.erro(t.aplicar(ARQ), "falta_nina_motor_acordado");
    const [r] = await t.sql(
      `select to_regclass('public.motor') is null as sem_tabela,
              to_regprocedure('public.motor_endereco_edge(text)') is null as sem_funcao`,
    );
    t.igual(r, { sem_tabela: true, sem_funcao: true });
  });
});
