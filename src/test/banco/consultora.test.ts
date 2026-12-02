// @vitest-environment node
// A Ciranda consultora: o banco (spec, seções 6 e 9). Os 3 envios ao agente do
// Lovable, em ordem: nina_consultora_enums (o tipo de custo 'consultora'), nina_consultora_tabela
// (consultora_perguntas, as reservas do teto diário) e nina_consultora_funcoes (o teto, a reserva,
// o registro do custo, o uso do dia e a dashboard_custo com a linha da consultora). Aplicados em
// 27/11/2026 como drizzle 0005 a 0007, e na base como 0059 a 0061.
// Concorrência: o PGlite é um backend só, então duas reservas não se cruzam aqui. Este arquivo
// confere a trava pelo texto (o advisory lock antes da contagem) e cada ordem das chamadas; as
// corridas de verdade (reservas e registros ao mesmo tempo, em várias conexões) ficam em
// consultora-corrida.test.ts, num PostgreSQL de verdade.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { describe, it } from "vitest";
import {
  arquivosExtra,
  arquivosMigrations,
  montarBase,
  temFuncao,
  temValorEnum,
  TEMPO_TESTE,
  usarBanco,
  type Banco,
  type Linha,
} from "./montar";

const base = await montarBase();

const todos = [...(await arquivosMigrations()), ...arquivosExtra()];
const acharArquivo = (parte: string) => todos.find((a) => basename(a).includes(parte));
const ARQ_ENUMS = acharArquivo("nina_consultora_enums");
const ARQ_TABELA = acharArquivo("nina_consultora_tabela");
const ARQ_FUNCOES = acharArquivo("nina_consultora_funcoes");
if (!ARQ_ENUMS || !ARQ_TABELA || !ARQ_FUNCOES)
  throw new Error("os 3 envios nina_consultora_* têm de estar na base (0059 a 0061)");
if (!temValorEnum(base, "chamada_tipo", "consultora") || !temFuncao(base, "consultora_reservar"))
  throw new Error("a base montada não tem a consultora");

// O banco sem os 3 envios (a base sem eles e sem NINA_SQL_EXTRA): para as travas e para comparar a
// dashboard_custo com a de antes.
const baseAntes = await montarBase({
  semExtra: true,
  filtroMigrations: (nome) => !nome.includes("nina_consultora"),
});

const TETO = 50;
const PARTIDA_DASHBOARD_CUSTO = "a3489e39ac92f525f54e1aecc6d54c8f";
const FUNCOES_NOVAS = [
  "consultora_teto_diario()",
  "consultora_reservar(uuid)",
  "consultora_registrar(uuid,text,jsonb)",
  "consultora_uso(uuid)",
];
const SERVIDOR_SO = [
  "consultora_reservar(uuid)",
  "consultora_registrar(uuid,text,jsonb)",
  "consultora_uso(uuid)",
];

// ---------------------------------------------------------------------------
// ajudantes
// ---------------------------------------------------------------------------

/** Um comando como o servidor (service_role). */
function servidor(t: Banco, texto: string, params?: unknown[]) {
  return t.como("service_role", null, (q) => q(texto, params));
}

async function reservar(t: Banco, membro: string | null): Promise<Linha> {
  const [r] = await servidor(t, "select public.consultora_reservar($1) as r", [membro]);
  return r.r;
}

async function registrar(
  t: Banco,
  pergunta: string | null,
  resultado: string | null,
  chamadas: unknown,
): Promise<Linha> {
  const [r] = await servidor(t, "select public.consultora_registrar($1, $2, $3::jsonb) as r", [
    pergunta,
    resultado,
    chamadas === null ? null : JSON.stringify(chamadas),
  ]);
  return r.r;
}

async function uso(t: Banco, membro: string | null): Promise<Linha> {
  const [r] = await servidor(t, "select public.consultora_uso($1) as r", [membro]);
  return r.r;
}

/** Uma chamada do jeito que o servidor monta (os campos de ia_chamadas que ele calcula). */
function chamada(passo: number, usd: number | null, extra: Record<string, unknown> = {}) {
  return {
    provedor: "anthropic",
    modelo: "claude-haiku-teste",
    passo,
    tokens_entrada: 1000 * passo,
    tokens_cache_leitura: 0,
    tokens_cache_escrita: 0,
    tokens_saida: 100 * passo,
    tokens_raciocinio: 0,
    custo_usd: usd,
    custo_origem: usd === null ? "sem_preco" : "tabela",
    preco_id: null,
    request_id: `req-${passo}`,
    uso_bruto: { input_tokens: 1000 * passo },
    ...extra,
  };
}

/** Admin (a 1ª conta), atendente e uma conta sem membro. */
async function equipe(t: Banco) {
  const uAdmin = await t.criarUsuario("admin@empresa.exemplo", "Admin");
  const uAtend = await t.criarUsuario("atendente@empresa.exemplo", "Atendente");
  const uFora = await t.criarUsuario("fora@empresa.exemplo", "Sem convite");
  const [{ id: mAdmin }] = await t.sql("select id from public.membros where user_id = $1", [
    uAdmin,
  ]);
  const [{ id: mAtend }] = await t.sql(
    `insert into public.membros (user_id, nome, email, papel)
     values ($1, 'Marina', 'atendente@empresa.exemplo', 'atendente') returning id`,
    [uAtend],
  );
  return { uAdmin, uAtend, uFora, mAdmin: mAdmin as string, mAtend: mAtend as string };
}

/** Um membro a mais, sem conta (só para ocupar vagas do teto). */
async function membroExtra(t: Banco, n: number): Promise<string> {
  const [{ id }] = await t.sql(
    `insert into public.membros (nome, email, papel) values ($1, $2, 'atendente') returning id`,
    [`Extra ${n}`, `extra${n}@empresa.exemplo`],
  );
  return id as string;
}

/** Perguntas já gravadas (como superusuário), para encher o dia sem chamar a reserva. */
async function encher(t: Banco, n: number, dia = "hoje") {
  const expr =
    dia === "hoje"
      ? "(now() at time zone 'America/Sao_Paulo')::date"
      : "(now() at time zone 'America/Sao_Paulo')::date - 1";
  await t.sql(
    `insert into public.consultora_perguntas (dia, status, reservada_em, prazo_em, registrada_em, passos, tokens_entrada, tokens_saida)
     select ${expr}, 'respondida', now() - interval '1 hour', now() - interval '58 minutes', now() - interval '59 minutes', 1, 10, 10
       from generate_series(1, $1::int)`,
    [n],
  );
}

async function hojeSp(t: Banco): Promise<string> {
  const [r] = await t.sql(
    "select to_char((now() at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD') as d",
  );
  return r.d as string;
}

async function viradaSp(t: Banco): Promise<number> {
  const [r] = await t.sql(
    "select (((now() at time zone 'America/Sao_Paulo')::date + 1)::timestamp at time zone 'America/Sao_Paulo') as v",
  );
  return (r.v as Date).getTime();
}

async function md5s(t: Banco): Promise<Record<string, string>> {
  const linhas = await t.sql(
    `select e.nome, md5(p.prosrc) as h
       from unnest($1::text[]) e(nome)
       join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)`,
    [[...FUNCOES_NOVAS, "dashboard_custo(timestamptz,timestamptz)"]],
  );
  return Object.fromEntries(linhas.map((l) => [l.nome, l.h]));
}

const ms = (v: unknown) =>
  typeof v === "string" ? Date.parse(v) : v instanceof Date ? v.getTime() : NaN;
const centavos = (v: unknown) => Math.round(Number(v) * 1e6);

// ---------------------------------------------------------------------------
// os arquivos
// ---------------------------------------------------------------------------

describe("banco: consultora (os 3 envios)", { timeout: TEMPO_TESTE }, () => {
  it("cabeçalho, sem BEGIN/COMMIT, sem cron, sem pedido HTTP; a trava vem antes de tudo", async () => {
    for (const [arq, nome] of [
      [ARQ_ENUMS!, "nina_consultora_enums"],
      [ARQ_TABELA!, "nina_consultora_tabela"],
      [ARQ_FUNCOES!, "nina_consultora_funcoes"],
    ] as const) {
      const texto = await readFile(arq, "utf8");
      const codigo = texto.replace(/--[^\n]*/g, "");
      if (!basename(arq).match(/^[0-9]{4}_/)) {
        // o arquivo do envio (antes de o Lovable gravar a migration): o cabeçalho com o nome
        const t0 = texto.split("\n")[0] ?? "";
        if (!t0.startsWith(`-- ${nome} `)) throw new Error(`${nome}: 1ª linha ${t0}`);
      }
      for (const re of [/\bbegin\s*;/i, /\bcommit\s*;/i, /\bcron\./i, /\bnet\./i, /https?:\/\//i]) {
        if (re.test(codigo)) throw new Error(`${nome}: ${re} no SQL`);
      }
      if (nome !== "nina_consultora_enums") {
        const trava = codigo.search(/\bdo \$\$/);
        const primeiro = codigo.search(
          /\b(create|alter|revoke|grant|insert|update|delete|drop)\b/i,
        );
        if (trava < 0 || primeiro < trava)
          throw new Error(`${nome}: a trava não vem antes de tudo`);
      }
    }
    const enums = (await readFile(ARQ_ENUMS!, "utf8")).replace(/--[^\n]*/g, "").trim();
    if (enums !== "alter type public.chamada_tipo add value if not exists 'consultora';")
      throw new Error(`nina_consultora_enums tem mais que o valor novo: ${enums}`);
  });

  it("os hashes do cabeçalho e da trava são os do texto da base 0049 e os deste envio", async () => {
    const texto = await readFile(ARQ_FUNCOES!, "utf8");
    const t = usarBancoUnico(base);
    try {
      const reais = await t.md5s();
      for (const [nome, h] of Object.entries(reais)) {
        const esperado = new RegExp(
          `'${nome.replace(/[()]/g, "\\$&")}', (?:null|'[0-9a-f]{32}'), '${h}'`,
          "g",
        );
        const vezes = (texto.match(esperado) ?? []).length;
        if (vezes !== 2)
          throw new Error(`${nome}: o hash ${h} aparece ${vezes} vez(es) no cabeçalho e na trava`);
      }
      const partida = new RegExp(
        `'dashboard_custo\\(timestamptz,timestamptz\\)', '${PARTIDA_DASHBOARD_CUSTO}'`,
        "g",
      );
      if ((texto.match(partida) ?? []).length !== 2)
        throw new Error("o hash de partida da dashboard_custo");
    } finally {
      await t.fechar();
    }
    const antes = usarBancoUnico(baseAntes);
    try {
      const [r] = await antes.sql(
        "select md5(prosrc) as h from pg_catalog.pg_proc where oid = to_regprocedure('public.dashboard_custo(timestamptz,timestamptz)')",
      );
      if (r.h !== PARTIDA_DASHBOARD_CUSTO)
        throw new Error(`a dashboard_custo da base mudou: ${r.h}`);
    } finally {
      await antes.fechar();
    }
  });
});

// ---------------------------------------------------------------------------
// a estrutura e as permissões
// ---------------------------------------------------------------------------

describe("banco: consultora (estrutura e permissões)", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("chamada_tipo: 'consultora' no fim; os outros valores como antes", async () => {
    t.igual(base.enums["chamada_tipo"], [
      "resposta",
      "transcricao",
      "onboarding",
      "fala",
      "consultora",
    ]);
  });

  it("consultora_perguntas: colunas, nulos, defaults e checks", async () => {
    const cols = await t.sql(
      `select column_name as c, data_type as tipo, is_nullable as nulo, column_default as def
         from information_schema.columns
        where table_schema = 'public' and table_name = 'consultora_perguntas'
        order by ordinal_position`,
    );
    t.igual(
      cols.map((c) => [c.c, c.tipo, c.nulo]),
      [
        ["id", "uuid", "NO"],
        ["membro_id", "uuid", "YES"],
        ["dia", "date", "NO"],
        ["status", "text", "NO"],
        ["reservada_em", "timestamp with time zone", "NO"],
        ["prazo_em", "timestamp with time zone", "NO"],
        ["registrada_em", "timestamp with time zone", "YES"],
        ["passos", "smallint", "YES"],
        ["tokens_entrada", "integer", "YES"],
        ["tokens_saida", "integer", "YES"],
      ],
    );
    const def = Object.fromEntries(cols.map((c) => [c.c, c.def]));
    t.igual(def["status"], "'reservada'::text", "status nasce reservada");
    t.igual(def["reservada_em"], "now()", "reservada_em");
    t.igual(def["dia"], null, "o dia vem da reserva, sem default");
    const [fk] = await t.sql(
      `select confdeltype as d, confrelid::regclass::text as alvo from pg_catalog.pg_constraint
        where conrelid = 'public.consultora_perguntas'::regclass and contype = 'f'`,
    );
    t.igual(
      [fk.alvo, fk.d],
      ["membros", "n"],
      "membro apagado vira nulo; a pergunta continua contando",
    );

    // os checks
    const { mAdmin } = await equipe(t);
    const inserir = (cols: string, vals: string) =>
      t.sql(
        `insert into public.consultora_perguntas (membro_id, dia, prazo_em, ${cols}) values ('${mAdmin}', current_date, now() + interval '1 minute', ${vals})`,
      );
    await t.erro(
      inserir(
        "status, registrada_em, passos, tokens_entrada, tokens_saida",
        "'outra', now(), 0, 0, 0",
      ),
      "consultora_perguntas_status",
    );
    await t.erro(
      inserir("status, registrada_em", "'reservada', now()"),
      "consultora_perguntas_registro",
    );
    await t.erro(
      inserir("status, registrada_em", "'respondida', now()"),
      "consultora_perguntas_uso",
    );
    await t.erro(inserir("passos", "1"), "consultora_perguntas_uso");
    // registrada sem o uso (o nulo não passa no check)
    await t.erro(
      inserir("status, registrada_em, tokens_entrada, tokens_saida", "'respondida', now(), 0, 0"),
      "consultora_perguntas_uso",
    );
    await t.erro(
      inserir("status, registrada_em, passos, tokens_saida", "'falhou', now(), 0, 0"),
      "consultora_perguntas_uso",
    );
    await t.erro(
      inserir(
        "status, registrada_em, passos, tokens_entrada, tokens_saida",
        "'falhou', now(), 0, -1, 0",
      ),
      "consultora_perguntas_uso",
    );
    await t.erro(
      inserir(
        "status, registrada_em, passos, tokens_entrada, tokens_saida",
        "'falhou', now(), 9, 0, 0",
      ),
      "consultora_perguntas_uso",
    );
    await t.erro(
      t.sql(
        `insert into public.consultora_perguntas (dia, reservada_em, prazo_em) values (current_date, now(), now())`,
      ),
      "consultora_perguntas_prazo",
    );
    await inserir(
      "status, registrada_em, passos, tokens_entrada, tokens_saida",
      "'falhou', now(), 0, 0, 0",
    );
  });

  it("permissões: RLS sem policy; ninguém lê nem grava a tabela (nem o servidor)", async () => {
    const [c] = await t.sql(
      `select c.relrowsecurity as rls,
              (select count(*) from pg_catalog.pg_policy p where p.polrelid = c.oid)::int as policies
         from pg_catalog.pg_class c where c.oid = 'public.consultora_perguntas'::regclass`,
    );
    t.igual([c.rls, c.policies], [true, 0]);
    const privs = await t.sql(
      `select r.papel, p.priv
         from unnest(array['anon', 'authenticated', 'service_role']) r(papel)
         cross join unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p(priv)
        where has_table_privilege(r.papel, 'public.consultora_perguntas', p.priv)`,
    );
    t.igual(privs, [], "nenhum privilégio");
    const { uAdmin, uAtend } = await equipe(t);
    for (const u of [uAdmin, uAtend]) {
      await t.erro(
        t.como("authenticated", u, (q) => q("select count(*) from public.consultora_perguntas")),
        "permission denied",
      );
    }
  });

  it("permissões: as 3 do servidor só para o service_role; o teto para ninguém; a dashboard_custo como antes", async () => {
    const linhas = await t.sql(
      `select e.nome, r.papel
         from unnest($1::text[]) e(nome)
         cross join unnest(array['anon', 'authenticated', 'service_role']) r(papel)
        where has_function_privilege(r.papel, to_regprocedure('public.' || e.nome), 'execute')
        order by 1, 2`,
      [[...FUNCOES_NOVAS, "dashboard_custo(timestamptz,timestamptz)"]],
    );
    t.igual(
      linhas.map((l) => `${l.nome} ${l.papel}`),
      [
        "consultora_registrar(uuid,text,jsonb) service_role",
        "consultora_reservar(uuid) service_role",
        "consultora_uso(uuid) service_role",
        "dashboard_custo(timestamptz,timestamptz) authenticated",
        "dashboard_custo(timestamptz,timestamptz) service_role",
      ],
    );
    // nada para PUBLIC
    const publico = await t.sql(
      `select e.nome
         from unnest($1::text[]) e(nome)
         join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
        where exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                       where a.grantee = 0 and a.privilege_type = 'EXECUTE')`,
      [[...FUNCOES_NOVAS, "dashboard_custo(timestamptz,timestamptz)"]],
    );
    t.igual(publico, [], "PUBLIC sem execute");
    // atributos: security definer e search_path vazio nas do servidor; o teto é uma constante
    const attrs = await t.sql(
      `select e.nome, concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
                                p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ',')) as a
         from unnest($1::text[]) e(nome)
         join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
        order by 1`,
      [[...FUNCOES_NOVAS, "dashboard_custo(timestamptz,timestamptz)"]],
    );
    t.igual(
      attrs.map((l) => `${l.nome}: ${l.a}`),
      [
        'consultora_registrar(uuid,text,jsonb): true v false u false 100 0 search_path=""',
        'consultora_reservar(uuid): true v false u false 100 0 search_path=""',
        'consultora_teto_diario(): false i false u false 100 0 search_path=""',
        'consultora_uso(uuid): true s false u false 100 0 search_path=""',
        'dashboard_custo(timestamptz,timestamptz): true s false u false 100 0 search_path=""',
      ].map((s) => s.replace(/true/g, "t").replace(/false/g, "f")),
    );

    // a tela (admin e atendente) não chama as do servidor
    const { uAdmin, uAtend, mAdmin } = await equipe(t);
    for (const u of [uAdmin, uAtend]) {
      for (const sql of [
        `select public.consultora_reservar('${mAdmin}')`,
        `select public.consultora_uso('${mAdmin}')`,
        `select public.consultora_registrar(gen_random_uuid(), 'falhou', '[]'::jsonb)`,
        "select public.consultora_teto_diario()",
      ]) {
        await t.erro(
          t.como("authenticated", u, (q) => q(sql)),
          "permission denied",
        );
      }
    }
    await t.erro(
      t.como("anon", null, (q) => q(`select public.consultora_reservar('${mAdmin}')`)),
      "permission denied",
    );
  });

  it("a trava da reserva vem antes da contagem e da gravação (o advisory lock da transação)", async () => {
    const [r] = await t.sql(
      "select p.prosrc from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.consultora_reservar(uuid)')",
    );
    const src = r.prosrc as string;
    const trava = src.indexOf("pg_catalog.pg_advisory_xact_lock(");
    t.ok(trava > 0, "advisory lock da transação");
    t.ok(trava < src.indexOf("from public.consultora_perguntas"), "antes da 1ª leitura");
    t.ok(trava < src.indexOf("insert into public.consultora_perguntas"), "antes da gravação");
    const [rr] = await t.sql(
      "select p.prosrc from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.consultora_registrar(uuid,text,jsonb)')",
    );
    t.ok(
      /where p\.id = p_pergunta\s+for update;/.test(rr.prosrc as string),
      "o registro trava a reserva",
    );
  });

  it("a preparar_copia() não muda e não toca na consultora (nada a semear)", async () => {
    const [h] = await t.sql(
      "select md5(prosrc) as h from pg_catalog.pg_proc where oid = to_regprocedure('public.preparar_copia()')",
    );
    const antes = usarBancoUnico(baseAntes);
    try {
      const [h0] = await antes.sql(
        "select md5(prosrc) as h from pg_catalog.pg_proc where oid = to_regprocedure('public.preparar_copia()')",
      );
      t.igual(h.h, h0.h, "a mesma preparar_copia");
    } finally {
      await antes.fechar();
    }
    const [{ r }] = await t.como("service_role", null, (q) =>
      q("select public.preparar_copia() as r", []),
    );
    t.ok(["preparada", "pronta"].includes(r), `preparar_copia: ${r}`);
    const [n] = await t.sql("select count(*)::int as n from public.consultora_perguntas");
    t.igual(n.n, 0, "a cópia nasce sem perguntas");
    // na cópia, o 1º admin já pode perguntar
    const { mAdmin } = await equipe(t);
    t.igual((await reservar(t, mAdmin)).ok, true);
  });
});

// ---------------------------------------------------------------------------
// a reserva e o teto
// ---------------------------------------------------------------------------

describe("banco: consultora (reserva e teto)", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("reservar: admin e atendente reservam; grava a reserva do dia de São Paulo com prazo de 2 min", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    const a = await reservar(t, mAdmin);
    t.igual([a.ok, a.teto, a.usadas, a.restantes], [true, TETO, 1, TETO - 1]);
    const b = await reservar(t, mAtend);
    t.igual([b.ok, b.usadas, b.restantes], [true, 2, TETO - 2]);
    const [l] = await t.sql(
      `select membro_id, to_char(dia, 'YYYY-MM-DD') as dia, status, registrada_em,
              extract(epoch from (prazo_em - reservada_em))::int as prazo_s, reservada_em = now() as agora
         from public.consultora_perguntas where id = $1`,
      [a.pergunta],
    );
    t.igual(
      [l.membro_id, l.dia, l.status, l.registrada_em, l.prazo_s],
      [mAdmin, await hojeSp(t), "reservada", null, 120],
    );
    t.igual(
      ms(a.prazo),
      ms(
        (
          await t.sql("select prazo_em from public.consultora_perguntas where id = $1", [
            a.pergunta,
          ])
        )[0].prazo_em,
      ),
    );
  });

  it("reservar: a hora, o dia e o prazo vêm do relógio de depois da trava, não do começo da transação", async () => {
    const { mAdmin } = await equipe(t);
    const [l] = await t.como("service_role", null, async (q) => {
      await q("begin");
      // a transação começa, espera 0,4 s (como quem espera a trava) e só então reserva
      const [{ inicio }] = await q("select now() as inicio");
      await q("select pg_sleep(0.4)");
      const [{ r }] = await q("select public.consultora_reservar($1) as r", [mAdmin]);
      await q("commit");
      return [{ inicio, r }];
    });
    const [p] = await t.sql(
      `select reservada_em, extract(epoch from (prazo_em - reservada_em))::int as s,
              dia = (reservada_em at time zone 'America/Sao_Paulo')::date as dia_certo
         from public.consultora_perguntas where id = $1`,
      [l.r.pergunta],
    );
    t.ok(
      (p.reservada_em as Date).getTime() - (l.inicio as Date).getTime() >= 350,
      "reservada_em depois da espera",
    );
    t.igual([p.s, p.dia_certo], [120, true], "o prazo inteiro e o dia da hora gravada");
  });

  it("reservar: o dia é o de São Paulo, qualquer que seja o fuso da sessão", async () => {
    const { mAdmin } = await equipe(t);
    await t.sql("set timezone = 'Asia/Tokyo'");
    try {
      const a = await reservar(t, mAdmin);
      const [l] = await t.sql(
        "select to_char(dia, 'YYYY-MM-DD') as dia from public.consultora_perguntas where id = $1",
        [a.pergunta],
      );
      t.igual(l.dia, await hojeSp(t));
    } finally {
      await t.sql("reset timezone");
    }
  });

  it("reservar: membro nulo, inexistente ou inativo dá sem_acesso e não grava", async () => {
    const { mAtend } = await equipe(t);
    await t.erro(reservar(t, null), "sem_acesso");
    await t.erro(reservar(t, "00000000-0000-0000-0000-000000000000"), "sem_acesso");
    await t.sql("update public.membros set ativo = false where id = $1", [mAtend]);
    await t.erro(reservar(t, mAtend), "sem_acesso");
    const [n] = await t.sql("select count(*)::int as n from public.consultora_perguntas");
    t.igual(n.n, 0);
  });

  it("reservar: uma pergunta no ar por membro ('ocupada', sem gravar); o outro membro segue", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    const a = await reservar(t, mAdmin);
    const b = await reservar(t, mAdmin);
    t.igual([b.ok, b.motivo, ms(b.prazo)], [false, "ocupada", ms(a.prazo)]);
    t.igual((await reservar(t, mAtend)).ok, true, "o atendente não espera o admin");
    const [n] = await t.sql("select count(*)::int as n from public.consultora_perguntas");
    t.igual(n.n, 2, "a recusada não grava");
    // registrada, libera
    await registrar(t, a.pergunta, "respondida", [chamada(1, 0.01)]);
    t.igual((await reservar(t, mAdmin)).ok, true, "depois do registro");
  });

  it("reservar: depois do prazo, a reservada sem registro solta o membro e continua contando no dia", async () => {
    const { mAdmin } = await equipe(t);
    const a = await reservar(t, mAdmin);
    await t.sql(
      `update public.consultora_perguntas
          set reservada_em = now() - interval '3 minutes', prazo_em = now() - interval '1 minute'
        where id = $1`,
      [a.pergunta],
    );
    const b = await reservar(t, mAdmin);
    t.igual([b.ok, b.usadas], [true, 2], "a vencida conta");
    const [l] = await t.sql("select status from public.consultora_perguntas where id = $1", [
      a.pergunta,
    ]);
    t.igual(l.status, "reservada", "a vencida não muda sozinha");
  });

  it("reservar: o teto de 50 por dia na instalação; a 51ª é recusada sem gravar, com a hora da virada", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    // 49 por reservas de verdade (um membro, cada uma registrada)
    for (let i = 1; i <= TETO - 1; i++) {
      const r = await reservar(t, mAdmin);
      t.igual([r.ok, r.usadas, r.restantes], [true, i, TETO - i], `reserva ${i}`);
      await registrar(
        t,
        r.pergunta,
        i % 2 ? "respondida" : "falhou",
        i % 2 ? [chamada(1, 0.001)] : [],
      );
    }
    const ultima = await reservar(t, mAtend);
    t.igual([ultima.ok, ultima.usadas, ultima.restantes], [true, TETO, 0], "a 50ª");
    for (const m of [mAdmin, mAtend]) {
      const r = await reservar(t, m);
      // o atendente ainda tem a 50ª no ar: ocupada vem antes do teto
      if (m === mAtend) {
        t.igual(r.motivo, "ocupada");
        continue;
      }
      t.igual([r.ok, r.motivo, r.teto, r.usadas], [false, "teto", TETO, TETO], "a 51ª");
      t.igual(ms(r.voltaEm), await viradaSp(t), "volta às 00:00 de amanhã em São Paulo");
    }
    await registrar(t, ultima.pergunta, "falhou", []);
    t.igual((await reservar(t, mAtend)).motivo, "teto", "registrada, o atendente esbarra no teto");
    const [n] = await t.sql("select count(*)::int as n from public.consultora_perguntas");
    t.igual(n.n, TETO, "nenhuma a mais");
  });

  it("reservar: o teto é da instalação (todos os membros) e só do dia; as de ontem não contam", async () => {
    const { mAdmin } = await equipe(t);
    await encher(t, TETO, "ontem");
    await encher(t, TETO - 1);
    const r = await reservar(t, mAdmin);
    t.igual([r.ok, r.usadas, r.restantes], [true, TETO, 0]);
    const outro = await membroExtra(t, 1);
    t.igual((await reservar(t, outro)).motivo, "teto", "outro membro, o mesmo teto");
  });

  it("uso: teto, usadas, restantes, a pergunta no ar do membro e a virada; só lê", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    let u = await uso(t, mAdmin);
    t.igual([u.teto, u.usadas, u.restantes, u.ocupadaAte], [TETO, 0, TETO, null]);
    t.igual(ms(u.voltaEm), await viradaSp(t));
    const a = await reservar(t, mAdmin);
    u = await uso(t, mAdmin);
    t.igual([u.usadas, u.restantes, ms(u.ocupadaAte)], [1, TETO - 1, ms(a.prazo)]);
    t.igual((await uso(t, mAtend)).ocupadaAte, null, "a do admin não ocupa o atendente");
    t.igual((await uso(t, null)).usadas, 1, "sem membro: só o dia");
    await encher(t, TETO + 5);
    t.igual((await uso(t, mAdmin)).restantes, 0, "nunca negativo");
    const [n] = await t.sql("select count(*)::int as n from public.consultora_perguntas");
    t.igual(n.n, TETO + 6, "o uso não grava");
  });
});

// ---------------------------------------------------------------------------
// o registro do custo
// ---------------------------------------------------------------------------

describe("banco: consultora (registro do custo)", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("registrar: grava as chamadas como 'consultora', sem rodada nem conversa, e fecha a reserva com o uso", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin);
    const v = await registrar(t, r.pergunta, "respondida", [chamada(1, 0.0125), chamada(2, null)]);
    t.igual(v, { ok: true, repetida: false, status: "respondida", chamadas: 2, atrasada: false });
    const ch = await t.sql(
      `select tipo::text, provedor::text, modelo, passo, tokens_entrada, tokens_saida, custo_usd::text as usd,
              custo_origem::text, rodada_id, conversa_id, request_id, uso_bruto,
              criado_em = (select registrada_em from public.consultora_perguntas where id = $1) as agora
         from public.ia_chamadas order by passo`,
      [r.pergunta],
    );
    t.igual(
      ch.map((c) => [
        c.tipo,
        c.provedor,
        c.modelo,
        c.passo,
        c.tokens_entrada,
        c.tokens_saida,
        c.usd,
        c.custo_origem,
        c.rodada_id,
        c.conversa_id,
        c.request_id,
        c.agora,
      ]),
      [
        [
          "consultora",
          "anthropic",
          "claude-haiku-teste",
          1,
          1000,
          100,
          "0.012500",
          "tabela",
          null,
          null,
          "req-1",
          true,
        ],
        [
          "consultora",
          "anthropic",
          "claude-haiku-teste",
          2,
          2000,
          200,
          null,
          "sem_preco",
          null,
          null,
          "req-2",
          true,
        ],
      ],
    );
    t.igual(ch[0].uso_bruto, { input_tokens: 1000 });
    const [p] = await t.sql(
      "select status, registrada_em is not null as reg, passos, tokens_entrada, tokens_saida from public.consultora_perguntas where id = $1",
      [r.pergunta],
    );
    t.igual(
      [p.status, p.reg, p.passos, p.tokens_entrada, p.tokens_saida],
      ["respondida", true, 2, 3000, 300],
    );
  });

  it("registrar: os campos de fora (tipo, rodada, conversa, id, carimbo) que vierem no objeto são ignorados", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin);
    await registrar(t, r.pergunta, "respondida", [
      chamada(1, 0.01, {
        tipo: "resposta",
        rodada_id: "00000000-0000-0000-0000-000000000001",
        conversa_id: "00000000-0000-0000-0000-000000000002",
        id: 999,
        criado_em: "2020-01-01T00:00:00Z",
        caracteres: 5,
      }),
    ]);
    const [c] = await t.sql(
      "select id, tipo::text, rodada_id, conversa_id, caracteres, criado_em > now() - interval '1 minute' as agora from public.ia_chamadas",
    );
    t.igual(
      [c.tipo, c.rodada_id, c.conversa_id, c.caracteres, c.agora],
      ["consultora", null, null, null, true],
    );
    t.ok(c.id !== 999, "o id é do banco");
  });

  it("registrar: a 2ª vez da mesma reserva não grava nada (repetida)", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin);
    await registrar(t, r.pergunta, "respondida", [chamada(1, 0.01)]);
    const v = await registrar(t, r.pergunta, "falhou", [chamada(1, 0.01), chamada(2, 0.01)]);
    t.igual(v, { ok: true, repetida: true, status: "respondida" });
    const [n] = await t.sql("select count(*)::int as n from public.ia_chamadas");
    t.igual(n.n, 1);
  });

  it("registrar: 'falhou' sem chamada fecha a reserva com zero; ela continua contando no dia", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin);
    t.igual((await registrar(t, r.pergunta, "falhou", [])).chamadas, 0);
    const [p] = await t.sql(
      "select status, passos, tokens_entrada, tokens_saida from public.consultora_perguntas where id = $1",
      [r.pergunta],
    );
    t.igual([p.status, p.passos, p.tokens_entrada, p.tokens_saida], ["falhou", 0, 0, 0]);
    t.igual((await uso(t, mAdmin)).usadas, 1);
  });

  it("registrar: depois do prazo ainda grava o custo (o provedor cobrou) e avisa atrasada", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin);
    await t.sql(
      `update public.consultora_perguntas set reservada_em = now() - interval '5 minutes', prazo_em = now() - interval '3 minutes' where id = $1`,
      [r.pergunta],
    );
    const v = await registrar(t, r.pergunta, "respondida", [chamada(1, 0.02)]);
    t.igual([v.ok, v.repetida, v.atrasada], [true, false, true]);
    const [n] = await t.sql(
      "select count(*)::int as n from public.ia_chamadas where tipo = 'consultora'",
    );
    t.igual(n.n, 1);
  });

  it("registrar: parâmetros inválidos e reserva desconhecida lançam e não gravam nada", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin);
    for (const res of [null, "", "reservada", "ok"]) {
      await t.erro(registrar(t, r.pergunta, res, []), "p_resultado");
    }
    for (const ch of [
      null,
      {},
      "x",
      [1],
      [chamada(1, 0.01), "x"],
      Array.from({ length: 9 }, (_, i) => chamada(i + 1, 0.01)),
    ]) {
      await t.erro(registrar(t, r.pergunta, "falhou", ch), "p_chamadas");
    }
    await t.erro(registrar(t, r.pergunta, "respondida", []), "p_chamadas");
    await t.erro(
      registrar(t, "00000000-0000-0000-0000-000000000000", "falhou", []),
      "nao_encontrada",
    );
    await t.erro(registrar(t, null, "falhou", []), "nao_encontrada");
    // um erro no meio (provedor que não existe; custo sem preço com valor) desfaz tudo
    await t.erro(
      registrar(t, r.pergunta, "respondida", [
        chamada(1, 0.01),
        chamada(2, 0.01, { provedor: "outro" }),
      ]),
      "invalid input value",
    );
    await t.erro(
      registrar(t, r.pergunta, "respondida", [
        chamada(1, 0.01),
        chamada(2, 0.01, { custo_origem: "sem_preco" }),
      ]),
      "ia_chamadas_sem_preco",
    );
    await t.erro(
      registrar(t, r.pergunta, "respondida", [chamada(1, 0.01, { modelo: null })]),
      "null value",
    );
    const [n] = await t.sql("select count(*)::int as n from public.ia_chamadas");
    t.igual(n.n, 0, "nenhuma chamada gravada");
    const [p] = await t.sql("select status from public.consultora_perguntas where id = $1", [
      r.pergunta,
    ]);
    t.igual(p.status, "reservada", "a reserva continua aberta");
    // e depois o registro certo passa
    t.igual((await registrar(t, r.pergunta, "respondida", [chamada(1, 0.01)])).repetida, false);
  });
});

// ---------------------------------------------------------------------------
// o Dashboard
// ---------------------------------------------------------------------------

const SP = (s: string) => `${s}-03:00`;
const CUSTO = "select public.dashboard_custo($1, $2) as r";
const PERIODO = "select public.dashboard_periodo($1, $2, $3) as r";

/**
 * Os dados do teste do custo: um lead com 1ª mensagem no período, a Ciranda respondendo (rodada e
 * mensagem), chamadas de resposta, transcrição, onboarding e fala. Devolve o período.
 */
async function dadosDoCusto(q: (texto: string, params?: unknown[]) => Promise<Linha[]>) {
  const t0 = SP("2026-10-02T10:00:00");
  const [{ id: cx }] = await q(
    `insert into public.conexoes (gateway, nome, id_externo, status, ativa) values ('zapi', 'Teste', 'inst-1', 'conectada', true) returning id`,
  );
  const [{ id: etapa }] = await q("select id from public.etapas where chave = 'novo'");
  const [{ id: contato }] = await q(
    `insert into public.contatos (nome, etapa_id, primeira_mensagem_em, criado_em, etapa_desde) values ('Lead', $1, $2, $2, $2) returning id`,
    [etapa, t0],
  );
  const [{ id: conversa }] = await q(
    `insert into public.conversas (contato_id, conexao_id) values ($1, $2) returning id`,
    [contato, cx],
  );
  const [{ id: rodada }] = await q(
    `insert into public.rodadas (conversa_id, status, iniciada_em, terminada_em) values ($1, 'concluida', $2, $2) returning id`,
    [conversa, SP("2026-10-02T10:01:00")],
  );
  await q(
    `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, status, momento, rodada_id, texto)
     values ($1, $2, 'saida', 'nina', 'enviada', $3, $4, 'oi')`,
    [conversa, cx, SP("2026-10-02T10:01:00"), rodada],
  );
  const ins = (
    tipo: string,
    usd: number | null,
    em: string,
    r: string | null,
    modelo = "claude-haiku",
  ) =>
    q(
      `insert into public.ia_chamadas (tipo, provedor, modelo, custo_usd, custo_origem, criado_em, rodada_id)
       values ($1, 'anthropic', $2, $3, $4, $5, $6)`,
      [tipo, modelo, usd, usd === null ? "sem_preco" : "tabela", em, r],
    );
  await ins("resposta", 0.4, SP("2026-10-02T10:01:00"), rodada);
  await ins("resposta", 0.1, SP("2026-10-03T10:01:00"), null); // sem conversa: fora da coorte
  await ins("transcricao", 0.03, SP("2026-10-02T10:02:00"), null);
  await ins("onboarding", 0.5, SP("2026-10-01T09:00:00"), null, "claude-sonnet");
  await ins("fala", 0.02, SP("2026-10-02T10:03:00"), null);
  return {
    de: SP("2026-10-01T00:00:00"),
    ate: SP("2026-10-08T00:00:00"),
    estado: SP("2026-10-08T00:00:00"),
  };
}

describe("banco: consultora (Dashboard)", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("dashboard_custo: a consultora em linha própria, dentro do total e fora do custo por conversa e do fora da coorte", async () => {
    const { uAdmin, uAtend, mAdmin } = await equipe(t);
    const { de, ate, estado } = await dadosDoCusto((s, p) => t.sql(s, p));
    const antes = await t.como(
      "authenticated",
      uAdmin,
      async (q) => (await q(CUSTO, [de, ate]))[0].r,
    );
    t.igual(antes.porTipo.consultora, 0, "sem consultora: zero, não nulo");

    // duas perguntas registradas no período (o registro grava com now(): o carimbo vem para dentro)
    for (const usd of [[0.25, 0.05], [0.1]]) {
      const r = await reservar(t, mAdmin);
      await registrar(
        t,
        r.pergunta,
        "respondida",
        usd.map((u, i) => chamada(i + 1, u)),
      );
    }
    await t.sql("update public.ia_chamadas set criado_em = $1 where tipo = 'consultora'", [
      SP("2026-10-04T12:00:00"),
    ]);
    const c = await t.como("authenticated", uAdmin, async (q) => (await q(CUSTO, [de, ate]))[0].r);
    t.igual(centavos(c.porTipo.consultora), centavos(0.4), "consultora = 0,25 + 0,05 + 0,10");
    t.igual(centavos(c.total), centavos(antes.total) + centavos(0.4), "o total ganha a consultora");
    const soma = Object.values(c.porTipo as Record<string, number>).reduce(
      (s, v) => s + centavos(v),
      0,
    );
    t.igual(soma, centavos(c.total), "Σ porTipo = total");
    t.igual(centavos(c.porTipo.resposta), centavos(antes.porTipo.resposta), "a resposta não muda");
    t.igual(c.conversasComNina, antes.conversasComNina, "as conversas com a Ciranda não mudam");
    t.igual(c.porConversaUsd, antes.porConversaUsd, "o custo por conversa não muda");
    t.igual(c.foraDaCoorteUsd, antes.foraDaCoorteUsd, "o fora da coorte não muda");
    t.igual(c.semPreco, antes.semPreco);
    const porModelo = Object.fromEntries(
      (c.porModelo as Linha[]).map((m) => [m.modelo, centavos(m.usd)]),
    );
    t.igual(porModelo["claude-haiku-teste"], centavos(0.4), "o modelo da consultora no por modelo");
    // a série de custo do período soma o total (com a consultora)
    const p = await t.como(
      "authenticated",
      uAdmin,
      async (q) => (await q(PERIODO, [de, ate, estado]))[0].r,
    );
    const serie = (p.series.custoUsd as Linha[]).reduce((s, d) => s + centavos(d.valor), 0);
    t.igual(serie, centavos(c.total), "a série soma o total");
    // o atendente continua sem o custo
    await t.erro(
      t.como("authenticated", uAtend, (q) => q(CUSTO, [de, ate])),
      "sem_acesso",
    );
  });

  it("período só com gasto da consultora: o atendimento vazio não esconde o custo", async () => {
    const { uAdmin, mAdmin } = await equipe(t);
    // nenhum lead, nenhuma mensagem; só uma pergunta à consultora, gravada no período
    const r = await reservar(t, mAdmin);
    await registrar(t, r.pergunta, "respondida", [chamada(1, 0.03), chamada(2, 0.02)]);
    await t.sql("update public.ia_chamadas set criado_em = $1 where tipo = 'consultora'", [
      SP("2026-10-04T12:00:00"),
    ]);
    const de = SP("2026-10-01T00:00:00");
    const ate = SP("2026-10-08T00:00:00");
    const [c, p, f] = await t.como("authenticated", uAdmin, async (q) => [
      (await q(CUSTO, [de, ate]))[0].r,
      (await q(PERIODO, [de, ate, ate]))[0].r,
      (await q("select public.dashboard_funil($1, $2, $3) as r", [de, ate, ate]))[0].r,
    ]);
    // o vazio do atendimento
    t.igual(
      [p.conversas, p.recebidas, p.enviadas, f.leadsNovos],
      [0, 0, 0, 0],
      "atendimento vazio",
    );
    // o custo, separado dele
    t.igual(centavos(c.total), centavos(0.05), "o total com a consultora");
    t.igual(centavos(c.porTipo.consultora), centavos(0.05), "a linha da consultora");
    t.igual(
      [c.porTipo.resposta, c.porTipo.transcricao, c.porTipo.onboarding, c.porTipo.fala],
      [0, 0, 0, 0],
      "os outros tipos",
    );
    t.igual(
      [c.conversasComNina, c.porConversaUsd, c.foraDaCoorteUsd],
      [0, null, 0],
      "sem conversa",
    );
    const serie = (p.series.custoUsd as Linha[]).reduce((s, d) => s + centavos(d.valor), 0);
    t.igual(serie, centavos(0.05), "a série de custo do período tem o gasto");
  });

  it("dashboard_custo: sem consultora, dá o mesmo que a da base 0049, com 'consultora': 0 a mais", async () => {
    const { uAdmin } = await equipe(t);
    const { de, ate } = await dadosDoCusto((s, p) => t.sql(s, p));
    const nova = await t.como(
      "authenticated",
      uAdmin,
      async (q) => (await q(CUSTO, [de, ate]))[0].r,
    );

    const velho = usarBancoUnico(baseAntes);
    try {
      const u = await velho.criarUsuario("admin@empresa.exemplo");
      await dadosDoCusto((s, p) => velho.sql(s, p));
      const antiga = await velho.comoUsuario(u, CUSTO, [de, ate]);
      t.ok(!("consultora" in antiga.porTipo), "a antiga não tem a linha");
      t.igual(nova, { ...antiga, porTipo: { ...antiga.porTipo, consultora: 0 } });
    } finally {
      await velho.fechar();
    }
  });
});

// ---------------------------------------------------------------------------
// aplicar de novo e as travas
// ---------------------------------------------------------------------------

describe("banco: consultora (de novo e travas)", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("aplicar os 3 de novo não muda nada (nem com perguntas gravadas)", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin);
    await registrar(t, r.pergunta, "respondida", [chamada(1, 0.01)]);
    const antes = await md5s(t);
    const linhas = await t.sql("select * from public.consultora_perguntas");
    for (const arq of [ARQ_ENUMS!, ARQ_TABELA!, ARQ_FUNCOES!]) await t.aplicar(arq);
    t.igual(await md5s(t), antes, "as funções");
    t.igual(await t.sql("select * from public.consultora_perguntas"), linhas, "as perguntas");
    const [e] = await t.sql(
      "select count(*)::int as n from pg_catalog.pg_enum where enumtypid = 'public.chamada_tipo'::regtype and enumlabel = 'consultora'",
    );
    t.igual(e.n, 1, "o valor uma vez só");
    t.igual((await reservar(t, mAdmin)).ok, true, "segue funcionando");
  });
});

describe("banco: consultora (travas, sobre o banco de antes)", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(baseAntes);

  async function semNovas() {
    const l = await t.sql(
      `select e.nome from unnest($1::text[]) e(nome) where to_regprocedure('public.' || e.nome) is not null`,
      [FUNCOES_NOVAS],
    );
    t.igual(l, [], "nenhuma função nova");
  }

  it("o envio 2 sem o 1 para (falta_nina_consultora_enums) e não cria a tabela", async () => {
    await t.erro(t.aplicar(ARQ_TABELA!), "falta_nina_consultora_enums");
    const [r] = await t.sql("select to_regclass('public.consultora_perguntas') as c");
    t.igual(r.c, null);
  });

  it("o envio 3 sem o 1 ou sem o 2 para e não cria nada", async () => {
    await t.erro(t.aplicar(ARQ_FUNCOES!), "falta_nina_consultora_enums");
    await t.aplicar(ARQ_ENUMS!);
    await t.erro(t.aplicar(ARQ_FUNCOES!), "falta_nina_consultora_tabela");
    await semNovas();
    const [h] = await t.sql(
      "select md5(prosrc) as h from pg_catalog.pg_proc where oid = to_regprocedure('public.dashboard_custo(timestamptz,timestamptz)')",
    );
    t.igual(h.h, PARTIDA_DASHBOARD_CUSTO, "a dashboard_custo de antes");
  });

  it("o envio 3 recusa a dashboard_custo recriada por outra entrega (corpo ou atributos) e não deixa nada", async () => {
    await t.aplicar(ARQ_ENUMS!);
    await t.aplicar(ARQ_TABELA!);
    const [{ def }] = await t.sql(
      "select pg_get_functiondef(to_regprocedure('public.dashboard_custo(timestamptz,timestamptz)')) as def",
    );
    // outro corpo
    await t.sql((def as string).replace("'total',", "'total2', 0, 'total',"));
    await t.erro(t.aplicar(ARQ_FUNCOES!), "funcao_mudou_antes_da_consultora");
    await semNovas();
    // o corpo de volta, outro atributo
    await t.sql(def as string);
    await t.sql("alter function public.dashboard_custo(timestamptz, timestamptz) volatile");
    await t.erro(t.aplicar(ARQ_FUNCOES!), "funcao_mudou_antes_da_consultora");
    await semNovas();
    // tudo de volta: passa
    await t.sql("alter function public.dashboard_custo(timestamptz, timestamptz) stable");
    await t.aplicar(ARQ_FUNCOES!);
    const [r] = await t.sql(
      "select to_regprocedure('public.consultora_reservar(uuid)') is not null as ok",
    );
    t.igual(r.ok, true);
  });

  it("o envio 3 recusa uma função nova que já existe com outro texto", async () => {
    await t.aplicar(ARQ_ENUMS!);
    await t.aplicar(ARQ_TABELA!);
    await t.sql(
      `create function public.consultora_uso(p_membro uuid) returns jsonb language sql stable security definer set search_path = '' as $$ select '{}'::jsonb $$`,
    );
    await t.erro(t.aplicar(ARQ_FUNCOES!), "consultora_uso");
    const [r] = await t.sql(
      "select to_regprocedure('public.consultora_reservar(uuid)') is null as ok",
    );
    t.igual(r.ok, true, "nada criado");
  });
});

// ---------------------------------------------------------------------------
// um banco avulso (para comparar com o banco de antes no mesmo teste)
// ---------------------------------------------------------------------------

function usarBancoUnico(b: { dump: Blob }) {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp }, loadDataDir: b.dump });
  const sql = async (texto: string, params?: unknown[]) =>
    params === undefined
      ? (((await db.exec(texto)).at(-1)?.rows ?? []) as Linha[])
      : (await db.query<Linha>(texto, params)).rows;
  return {
    sql,
    async md5s() {
      const l = await sql(
        `select e.nome, md5(p.prosrc) as h
           from unnest($1::text[]) e(nome)
           join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)`,
        [[...FUNCOES_NOVAS, "dashboard_custo(timestamptz,timestamptz)"]],
      );
      return Object.fromEntries(l.map((x) => [x.nome as string, x.h as string]));
    },
    async criarUsuario(email: string): Promise<string> {
      await db.exec("set role supabase_auth_admin; set search_path = auth");
      try {
        const r = await db.query<{ id: string }>(
          "insert into users (email, raw_user_meta_data, email_confirmed_at) values ($1, '{}'::jsonb, now()) returning id",
          [email],
        );
        return r.rows[0]!.id;
      } finally {
        await db.exec("reset role; reset search_path");
      }
    },
    async comoUsuario(userId: string, texto: string, params: unknown[]) {
      const claims = JSON.stringify({ role: "authenticated", sub: userId, aud: "authenticated" });
      await db.query(
        `select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', 'authenticated', false),
                set_config('request.jwt.claims', $2, false)`,
        [userId, claims],
      );
      await db.exec("set role authenticated");
      try {
        return (await db.query<Linha>(texto, params)).rows[0].r;
      } finally {
        await db.exec("reset role");
      }
    },
    fechar: () => db.close(),
  };
}
