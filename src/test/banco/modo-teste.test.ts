// @vitest-environment node
// O modo teste no banco (spec): com o modo ligado, a Ciranda só atende os contatos
// da lista numeros_teste. A trava age na chegada (o gatilho mensagens_sem_resposta), na troca de
// estado (modo_teste_fechar, a cada mudança do modo ou da lista), na geração (pegar_rodadas,
// retornos, ligações, pedido de permissão) e na entrega (pegar_envios, também na escolha final); a
// equipe manda para qualquer um. A tabela de paridade do número (numeros-paridade.ts) vale para o
// app e para o banco.
//
// Os envios, na ordem em que são aplicados: nina_modo_teste_enums, nina_modo_teste_tabelas e
// nina_modo_teste_funcoes (aplicados em 28/11/2026: base 0062 a 0064), o nina_modo_teste_normalizar
// (o 3b: conserta a numero_teste_normalizar que o transporte até o Lovable estragou; aplicado em
// 29/11/2026, base 0065) e o nina_modo_teste_regras (5 partes). Até virar migration, o SQL do 4º
// fica fora do repositório e os testes que precisam dele pulam, salvo com os arquivos em
// NINA_SQL_EXTRA (caminhos absolutos, separados por vírgula, na ordem):
//   NINA_SQL_EXTRA=<4 parte 1>,...,<4 parte 5> npx vitest run src/test/banco/modo-teste.test.ts
// Cada grupo roda quando o banco tem os envios de que precisa. Os envios são citados pelo nome.
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { basename } from "node:path";
import { describe, it } from "vitest";
import { normalizarNumero } from "../../features/servidor/numero-whatsapp";
import { CASOS_NUMERO } from "./numeros-paridade";
import {
  arquivosBase,
  arquivosExtra,
  arquivosMigrations,
  montarBase,
  temFuncao,
  temValorEnum,
  TEMPO_TESTE,
  usarBanco,
  type Banco,
  type Base,
  type Linha,
} from "./montar";

const base = await montarBase();

const migrations = await arquivosMigrations();
const extras = arquivosExtra();
const acharArquivo = (parte: string) =>
  migrations.find((a) => basename(a).includes(parte)) ??
  extras.find((a) => basename(a).includes(parte));
const ARQ = {
  enums: acharArquivo("nina_modo_teste_enums"),
  tabelas: acharArquivo("nina_modo_teste_tabelas"),
  funcoes: acharArquivo("nina_modo_teste_funcoes"),
  normalizar: acharArquivo("nina_modo_teste_normalizar"),
};
// O md5 do corpo da numero_teste_normalizar como o 3º envio chegou ao banco (os espaços Unicode do
// 3º colchete trocados por espaços comuns no transporte até o Lovable).
const H_NORMALIZAR_APLICADA = "4e797b4d47e0fb7665f825763e47aae7";
// O 4º envio vai em 5 partes (nina_modo_teste_regras_1 a _5), em ordem de nome. As já aplicadas
// vêm da base (ou do drizzle); as que faltam, de NINA_SQL_EXTRA (desde 29/11/2026, as partes 1 a 3
// estão na base, 0066 a 0068, e só a 4 e a 5 ficam em NINA_SQL_EXTRA).
const acharTodos = (parte: string) => {
  const nome = (a: string) => basename(a).slice(basename(a).indexOf(parte));
  const naBase = migrations.filter((a) => basename(a).includes(parte));
  const jaNaBase = new Set(naBase.map(nome));
  const fora = extras.filter((a) => basename(a).includes(parte) && !jaNaBase.has(nome(a)));
  return [...naBase, ...fora].sort((a, b) => (nome(a) < nome(b) ? -1 : 1));
};
const PARTES = acharTodos("nina_modo_teste_regras_");
const aplicarPartes = async (t: Banco, partes = PARTES) => {
  for (const arq of partes) await t.aplicar(arq);
};

// O 4º envio inteiro só se vê pela parte 5 (os dois gatilhos) e pela 1ª (a pegar_rodadas passa a
// chamar a modo_teste_suprimir).
async function regrasNoBanco(b: Base): Promise<boolean> {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp }, loadDataDir: b.dump });
  try {
    await db.waitReady;
    const r = await db.query<{ tem: boolean }>(
      `select coalesce((select p.prosrc like '%modo_teste_suprimir%' from pg_catalog.pg_proc p
                         where p.oid = to_regprocedure('public.pegar_rodadas(integer)')), false)
          and (select count(*) = 2 from pg_catalog.pg_trigger tg
                where tg.tgname in ('mensagens_sem_resposta', 'mensagens_trava_modo_teste')) as tem`,
    );
    return r.rows[0]?.tem === true;
  } finally {
    await db.close();
  }
}

// Cada envio pela sua marca no banco montado; os estados encadeiam.
const marcaEnums = temValorEnum(base, "rodada_status", "suprimida");
const marcaTabelas = temFuncao(base, "numero_chave");
const marcaFuncoes = temFuncao(base, "nina_atende");
const marcaRegras = await regrasNoBanco(base);
// O 3b: a numero_teste_normalizar aceita o espaço que não quebra (U+00A0), como o app.
async function normalizarNoBanco(b: Base): Promise<boolean> {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp }, loadDataDir: b.dump });
  try {
    await db.waitReady;
    const r = await db.query<{ ok: boolean }>(
      `select coalesce((select public.numero_teste_normalizar('11' || chr(160) || '98765-4321')
                         where to_regprocedure('public.numero_teste_normalizar(text)') is not null)
                       = '5511987654321', false) as ok`,
    );
    return r.rows[0]?.ok === true;
  } finally {
    await db.close();
  }
}
const temNormalizar = marcaFuncoes && (await normalizarNoBanco(base));
const temEnums = marcaEnums;
const temTabelas = temEnums && marcaTabelas;
const temFuncoes = temTabelas && marcaFuncoes;
const temRegras = temFuncoes && marcaRegras;
// As travas da mesma conversa (spec) recriam, depois do modo teste, três
// funções dos envios dele: a parte 1 a registrar_entrada (parte 5 daqui) e a
// modo_teste_registrar_entradas (3º envio); a parte 2 a pegar_rodadas (parte 1 daqui). Com elas no
// banco, a trava de cada parte do 4º envio e a do 3º recusam rodar de novo, como com qualquer
// entrega que recria uma função delas.
const temTravas1 = base.aplicados.some((a) => a.includes("nina_conversa_travas_1"));
const temTravas2 = base.aplicados.some((a) => a.includes("nina_conversa_travas_2"));
const ARQ_TRAVAS = acharTodos("nina_conversa_travas_");

// A base sem nenhum envio do modo teste (para provar as travas): com o 1º já copiado para a base,
// corta pelo nome dele; senão, a base inteira sem NINA_SQL_EXTRA nem arquivo do modo teste.
const nomeE1 = ARQ.enums && (await arquivosBase()).includes(ARQ.enums) ? basename(ARQ.enums) : null;
const baseSem =
  ARQ.enums && ARQ.tabelas && ARQ.funcoes && (PARTES.length === 5 || ARQ.normalizar)
    ? await montarBase({
        semExtra: true,
        filtroMigrations: (nome: string) =>
          nomeE1 ? nome < nomeE1 : !/nina_modo_teste_/.test(nome),
      })
    : null;
const provaTrava = !!baseSem && !temValorEnum(baseSem, "rodada_status", "suprimida");

const DOM = "empresa.exemplo";

// ---------------------------------------------------------------------------
// ajudantes
// ---------------------------------------------------------------------------

const servidor = (t: Banco, texto: string, params: unknown[] = []) =>
  t.como("service_role", null, (q) => q(texto, params));

/** Roda um SQL como o dono das funções do app (como o pg_cron roda). */
async function comoDono(t: Banco, texto: string, params?: unknown[]) {
  await t.sql("set role dono_app");
  try {
    return await t.sql(texto, params);
  } finally {
    await t.sql("reset role");
  }
}

interface Preparo {
  uAdmin: string;
  mAdmin: string;
  uAtend: string;
  mAtend: string;
  cx: string;
}

// Admin (1ª conta), um atendente, a conexão ativa e conectada e o onboarding concluído, os dois
// há 1 dia. Com a Meta, as ligações ativas.
async function preparar(t: Banco, { gateway = "zapi" } = {}): Promise<Preparo> {
  const uAdmin = await t.criarUsuario(`admin@${DOM}`, "Admin");
  const [{ id: mAdmin }] = await t.sql("select id from public.membros where user_id = $1", [
    uAdmin,
  ]);
  const uAtend = await t.criarUsuario(`atendente@${DOM}`, "Atendente");
  const [{ id: mAtend }] = await t.sql(
    `insert into public.membros (user_id, nome, email, papel)
     values ($1, 'Atendente', $2, 'atendente') returning id`,
    [uAtend, `atendente@${DOM}`],
  );
  const oficial = gateway === "meta";
  const [{ id: cx }] = await t.sql(
    `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em, parametros)
     values ($1, 'Conexão de teste', $2, true, 'conectada', now() - interval '1 day', $3::jsonb)
     returning id`,
    [
      gateway,
      oficial ? "106540352242333" : "inst-teste-1",
      JSON.stringify(oficial ? { ligacoes: { situacao: "ativa" } } : {}),
    ],
  );
  await t.sql(
    "update public.configuracao set onboarding_concluido_em = now() - interval '1 day' where id = 1",
  );
  return { uAdmin, mAdmin, uAtend, mAtend, cx };
}

const comoAdmin = (t: Banco, b: Preparo, texto: string, params: unknown[] = []) =>
  t.como("authenticated", b.uAdmin, (q) => q(texto, params));
const comoAtendente = (t: Banco, b: Preparo, texto: string, params: unknown[] = []) =>
  t.como("authenticated", b.uAtend, (q) => q(texto, params));

async function definir(t: Banco, b: Preparo, ligado: boolean): Promise<Linha> {
  const [r] = await comoAdmin(t, b, "select public.modo_teste_definir($1) as r", [ligado]);
  return r.r as Linha;
}

async function incluir(t: Banco, b: Preparo, numero: string, nome: string | null = null) {
  const [r] = await comoAdmin(t, b, "select public.numero_teste_incluir($1, $2) as id", [
    numero,
    nome,
  ]);
  return r.id as string;
}

async function incluirContato(t: Banco, b: Preparo, contato: string, nome: string | null = null) {
  const [r] = await comoAdmin(t, b, "select public.numero_teste_incluir_contato($1, $2) as id", [
    contato,
    nome,
  ]);
  return r.id as string;
}

const remover = (t: Banco, b: Preparo, id: string) =>
  comoAdmin(t, b, "select public.numero_teste_remover($1)", [id]);

let seq = 0;
/** Um celular brasileiro de teste, com o 9 (13 dígitos); o final de 8 dígitos começa com 8. */
const fone = (n: number) => `55119${80000000 + n}`;
/** O mesmo número sem o 9 a mais (12 dígitos), como alguns gateways mandam. */
const semNove = (n: number) => `5511${80000000 + n}`;

type Id = { tipo: string; valor: string };

async function entrada(
  t: Banco,
  cx: string,
  quem: string | Id[],
  extra: Record<string, unknown> = {},
) {
  seq += 1;
  const ids = typeof quem === "string" ? [{ tipo: "telefone", valor: quem }] : quem;
  const m = {
    id_externo: `w-mt-${seq}`,
    tipo: "texto",
    texto: `oi ${seq}`,
    momento: new Date().toISOString(),
    ...extra,
  };
  const [r] = await servidor(
    t,
    "select * from public.registrar_entrada($1, $2::jsonb, 'Lead de teste', $3::jsonb)",
    [cx, JSON.stringify(ids), JSON.stringify(m)],
  );
  return r as { mensagem_id: string; conversa_id: string };
}

const vencer = (t: Banco, conversa: string) =>
  t.sql("update public.conversas set responder_apos = now() - interval '1 second' where id = $1", [
    conversa,
  ]);

/** A irmã, como o worker: pegar_rodadas_com_retornos(limite, limite das puras). */
const pegar = (t: Banco, limite = 10, puras = 3) =>
  servidor(t, "select * from public.pegar_rodadas_com_retornos($1, $2)", [limite, puras]);

/** A fila de envio, com tudo o que está na fila já liberado. */
async function envios(t: Banco): Promise<Linha[]> {
  await t.sql(
    "update public.mensagens set enviar_apos = now() - interval '1 second' where direcao = 'saida' and status = 'na_fila'",
  );
  return servidor(t, "select * from public.pegar_envios(50)");
}

async function concluir(
  t: Banco,
  rodada: string,
  textos: string[],
  ferramentas: unknown[] = [],
  passos = 1,
) {
  await servidor(t, "select public.concluir_rodada($1, $2::jsonb, $3::jsonb, $4)", [
    rodada,
    JSON.stringify(textos.map((texto) => ({ texto }))),
    JSON.stringify(ferramentas),
    passos,
  ]);
}

async function conversa(t: Banco, id: string) {
  const [c] = await t.sql(
    `select modo, responder_apos, aguardando_humano_desde, nao_lidas, contato_id
       from public.conversas where id = $1`,
    [id],
  );
  return c as Linha;
}

/** As rodadas da conversa, da mais velha para a mais nova. */
const rodadas = (t: Banco, conv: string) =>
  t.sql(
    `select id, status::text as status, passos, terminada_em, retorno_id
       from public.rodadas where conversa_id = $1 order by criado_em, id`,
    [conv],
  );

const rodadaDe = async (t: Banco, msg: string) =>
  (await t.sql("select rodada_id from public.mensagens where id = $1", [msg]))[0]?.rodada_id as
    string | null;

async function contar(t: Banco, texto: string, params: unknown[] = []): Promise<number> {
  const r = await t.sql(`select count(*)::int as n from (${texto}) x`, params);
  return r[0].n as number;
}

/** Os retornos ligados (o relógio da versão 1): a irmã leva às faixas 1 e 2. */
const ligarRetornos = (t: Banco) => t.sql("update public.motor set relogio_versao = 1");

async function inserirRetorno(
  t: Banco,
  conv: string,
  { tipo = "retorno", vence = "now() - interval '1 minute'" } = {},
): Promise<string> {
  const [{ id }] = await t.sql(
    `insert into public.retornos (conversa_id, tipo, vence_em, expira_em, marcado_em, motivo)
     values ($1, $2::public.retorno_tipo, ${vence}, now() + interval '1 hour', now() - interval '2 hours', $3)
     returning id`,
    [conv, tipo, tipo === "retorno" ? "Retomar a proposta" : null],
  );
  return id as string;
}

const retorno = async (t: Banco, id: string) =>
  (
    await t.sql(
      "select status::text as status, nao_enviado_motivo, resolvido_em, rodada_id from public.retornos where id = $1",
      [id],
    )
  )[0] as Linha;

/** Uma conversa de quem escreveu e foi atendido (a rodada concluída e as bolhas enviadas). */
async function atendida(t: Banco, b: Preparo, quem: string) {
  const e = await entrada(t, b.cx, quem);
  await vencer(t, e.conversa_id);
  const rs = (await pegar(t)).filter((r: Linha) => r.conversa_id === e.conversa_id);
  t.igual(rs.length, 1, "a rodada do lead");
  await concluir(t, rs[0].id as string, ["Oi! Posso ajudar?"]);
  for (const m of await envios(t)) {
    seq += 1;
    await servidor(t, "select public.concluir_envio($1, $2, null)", [m.id, `ext-mt-${seq}`]);
  }
  return e.conversa_id;
}

// ---------------------------------------------------------------------------

describe("banco: modo teste (montagem)", () => {
  it("os envios estão no banco em ordem: cada um só com os anteriores", () => {
    const marcas = [marcaEnums, marcaTabelas, marcaFuncoes, marcaRegras];
    const primeiroSem = marcas.indexOf(false);
    if (primeiroSem >= 0) {
      const depois = marcas.slice(primeiroSem + 1);
      if (depois.some(Boolean)) {
        throw new Error(`envio do modo teste fora de ordem: ${JSON.stringify(marcas)}`);
      }
    }
  });

  it("com um envio no banco, o arquivo dele é achado (na base, no drizzle ou em NINA_SQL_EXTRA)", () => {
    const pares: [boolean, string | undefined, string][] = [
      [marcaEnums, ARQ.enums, "nina_modo_teste_enums"],
      [marcaTabelas, ARQ.tabelas, "nina_modo_teste_tabelas"],
      [marcaFuncoes, ARQ.funcoes, "nina_modo_teste_funcoes"],
      [
        marcaRegras,
        PARTES.length === 5 ? PARTES[4] : undefined,
        "nina_modo_teste_regras (5 partes)",
      ],
    ];
    for (const [marca, arq, nome] of pares) {
      if (marca && !arq) throw new Error(`o banco tem o ${nome}, mas o arquivo não foi achado`);
    }
  });
});

describe("modo teste: a tabela de paridade do número vale para o app", () => {
  it("normalizarNumero dá o esperado em todos os casos (a numero_teste_normalizar confere a mesma tabela)", () => {
    for (const [entrada, saida] of CASOS_NUMERO) {
      const veio = normalizarNumero(entrada);
      if (veio !== saida) {
        throw new Error(
          `normalizarNumero(${JSON.stringify(entrada)}): veio ${veio}, esperava ${saida}`,
        );
      }
    }
  });
});

describe.skipIf(!temTabelas)(
  "banco: modo teste, a chave do número",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("número brasileiro válido: 55 + DDD + 8 últimos dígitos (com e sem o 9); o resto, exato", async () => {
      const casos: [string | null, string | null][] = [
        ["5511987654321", "551187654321"],
        ["551187654321", "551187654321"],
        ["+55 (11) 98765-4321", "551187654321"],
        ["551132345678", "551132345678"],
        ["5521999990000", "552199990000"],
        // internacional: exato (o 1 dos EUA, sem tolerância nenhuma)
        ["14155550100", "14155550100"],
        ["+1 415 555 0100", "14155550100"],
        ["351912345678", "351912345678"],
        // com 55, mas inválido (DDD com 0; 8 dígitos começando com 1): exato, sem cortar
        ["5501987654321", "5501987654321"],
        ["551112345678", "551112345678"],
        ["", null],
        [null, null],
      ];
      for (const [entrada, chave] of casos) {
        const [r] = await t.sql("select public.numero_chave($1) as c", [entrada]);
        t.igual(r.c, chave, `numero_chave(${entrada})`);
      }
    });
  },
);

describe.skipIf(!temFuncoes)(
  "banco: modo teste, a lista e o interruptor",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    // Com o 3b (nina_modo_teste_normalizar). Sem ele, a do 3º envio aplicado recusa os espaços
    // Unicode que o transporte trocou (o teste da reprodução, nas travas da ordem, mostra a falha).
    it.skipIf(!temNormalizar)(
      "numero_teste_normalizar dá o mesmo do normalizarNumero do app, na mesma tabela de casos",
      async () => {
        for (const [entrada, saida] of CASOS_NUMERO) {
          const [r] = await t.sql("select public.numero_teste_normalizar($1) as n", [entrada]);
          t.igual(r.n, saida, `numero_teste_normalizar(${JSON.stringify(entrada)})`);
        }
        const [r] = await t.sql("select public.numero_teste_normalizar(null) as n");
        t.igual(r.n, null, "nulo");
      },
    );

    it.skipIf(!temRegras)(
      "nasce desligado, com a lista vazia; ligar grava desde quando; o mesmo valor não grava nada",
      async () => {
        const b = await preparar(t);
        const [cf] = await t.sql("select modo_teste, modo_teste_desde from public.configuracao");
        t.igual([cf.modo_teste, cf.modo_teste_desde], [false, null], "o padrão");
        t.igual(await contar(t, "select 1 from public.numeros_teste"), 0, "a lista");
        const ligou = await definir(t, b, true);
        t.igual([ligou.ligado, ligou.numeros], [true, 0]);
        t.ok(ligou.desde, "desde");
        await definir(t, b, true);
        t.igual(
          await contar(t, "select 1 from public.auditoria where acao = 'modo_teste_alterado'"),
          1,
          "ligar de novo não grava",
        );
        const desligou = await definir(t, b, false);
        t.igual([desligou.ligado, desligou.desde], [false, null]);
        const aud = await t.sql(
          `select alvo, ultimos4, detalhe from public.auditoria
        where acao = 'modo_teste_alterado' order by id`,
        );
        t.igual(
          aud.map((a: Linha) => [a.alvo, a.ultimos4, a.detalhe.acao]),
          [
            ["modo_teste", null, "ligou"],
            ["modo_teste", null, "desligou"],
          ],
        );
        await t.erro(
          t.sql("update public.configuracao set modo_teste = true, modo_teste_desde = null"),
          "configuracao_modo_teste_desde",
        );
      },
    );

    it("incluir: com e sem o 9 é o mesmo número; inválido, nome grande e mais de 50 são recusados; a auditoria só tem os 4 últimos dígitos", async () => {
      const b = await preparar(t);
      const id = await incluir(t, b, "(11) 98000-0001", "Celular do Alexandre");
      const [l] = await t.sql(
        "select numero, chave, nome, contato_id, criado_por from public.numeros_teste",
      );
      t.igual(
        [l.numero, l.chave, l.nome, l.contato_id, l.criado_por],
        ["5511980000001", "551180000001", "Celular do Alexandre", null, b.mAdmin],
      );
      await t.erro(incluir(t, b, semNove(1)), "ja_incluido");
      await t.erro(incluir(t, b, "+55 11 98000-0001"), "ja_incluido");
      await t.erro(incluir(t, b, "123"), "numero_invalido");
      await t.erro(incluir(t, b, "+55 01 98765-4321"), "numero_invalido");
      await t.erro(incluir(t, b, fone(2), "x".repeat(61)), "nome_invalido");
      const [a] = await t.sql(
        "select alvo, ultimos4, detalhe::text as d from public.auditoria where acao = 'modo_teste_alterado'",
      );
      t.igual([a.alvo, a.ultimos4], [id, "0001"]);
      t.ok(!/98000|80000001|5511/.test(a.d as string), "o detalhe não tem o número");
      for (let n = 2; n <= 50; n++) await incluir(t, b, fone(n));
      t.igual(await contar(t, "select 1 from public.numeros_teste"), 50);
      await t.erro(incluir(t, b, fone(51)), "limite_numeros");
      await remover(t, b, id);
      await incluir(t, b, fone(51));
      await t.erro(remover(t, b, id), "nao_encontrado");
      t.igual(
        (
          await t.sql(
            `select detalhe ->> 'acao' as acao from public.auditoria
            where acao = 'modo_teste_alterado' and alvo = $1 order by id`,
            [id],
          )
        ).map((x: Linha) => x.acao),
        ["incluiu", "removeu"],
      );
    });

    it("incluir pela conversa: com telefone, entra o número; só com BSUID, entra o contato; o nome vem do contato", async () => {
      const b = await preparar(t);
      const comTel = await entrada(t, b.cx, [
        { tipo: "bsuid", valor: "BR.ComTel1" },
        { tipo: "telefone", valor: fone(10) },
      ]);
      const soBsuid = await entrada(t, b.cx, [{ tipo: "bsuid", valor: "BR.SoBsuid1" }]);
      const cTel = (await conversa(t, comTel.conversa_id)).contato_id as string;
      const cBs = (await conversa(t, soBsuid.conversa_id)).contato_id as string;
      await incluirContato(t, b, cTel);
      await incluirContato(t, b, cBs, "Teste BSUID");
      const linhas = await t.sql(
        "select numero, contato_id, nome from public.numeros_teste order by criado_em, id",
      );
      t.igual(
        linhas.map((x: Linha) => [x.numero, x.contato_id, x.nome]),
        [
          [fone(10), null, "Lead de teste"],
          [null, cBs, "Teste BSUID"],
        ],
      );
      await t.erro(incluirContato(t, b, cTel), "ja_incluido");
      await t.erro(incluirContato(t, b, cBs), "ja_incluido");
      await t.erro(incluir(t, b, semNove(10)), "ja_incluido");
      await t.erro(
        comoAdmin(t, b, "select public.numero_teste_incluir_contato(gen_random_uuid(), null)"),
        "contato_nao_encontrado",
      );
      // o contato apagado leva a linha dele (a do número fica)
      await t.sql("delete from public.contatos where id = $1", [cBs]);
      t.igual(await contar(t, "select 1 from public.numeros_teste"), 1);
    });

    it("tirar do teste pela conversa tira todas as linhas do contato (dois números); tirar uma linha só deixa o contato incluído pela outra", async () => {
      const b = await preparar(t);
      const e = await entrada(t, b.cx, [
        { tipo: "telefone", valor: fone(1) },
        { tipo: "telefone", valor: fone(5) },
      ]);
      const contato = (await conversa(t, e.conversa_id)).contato_id as string;
      const um = await incluir(t, b, fone(1));
      await incluir(t, b, semNove(5));
      const estado = async () =>
        (
          await comoAtendente(t, b, "select public.modo_teste_da_conversa($1) as r", [
            e.conversa_id,
          ])
        )[0].r as Linha;
      await remover(t, b, um);
      t.igual((await estado()).incluido, true, "ainda incluído pelo outro número");
      await incluir(t, b, fone(1));
      const [r] = await comoAdmin(t, b, "select public.numero_teste_remover_contato($1) as n", [
        contato,
      ]);
      t.igual(r.n, 2, "as duas linhas");
      t.igual((await estado()).incluido, false);
      t.igual(await contar(t, "select 1 from public.numeros_teste"), 0);
      await t.erro(
        comoAdmin(t, b, "select public.numero_teste_remover_contato($1)", [contato]),
        "nao_incluido",
      );
    });

    it.skipIf(!temRegras)(
      "permissões: o membro lê; só o admin muda, e só pelas funções; anon não chega; as internas, só o dono",
      async () => {
        const b = await preparar(t);
        const id = await incluir(t, b, fone(1));
        await definir(t, b, true);
        // o atendente lê a lista e o interruptor
        const lidas = await comoAtendente(t, b, "select id from public.numeros_teste");
        t.igual(
          lidas.map((x: Linha) => x.id),
          [id],
        );
        const [cf] = await comoAtendente(t, b, "select modo_teste from public.configuracao");
        t.igual(cf.modo_teste, true);
        // e não grava, nem pelas funções
        await t.erro(
          comoAtendente(t, b, "insert into public.numeros_teste (numero) values ($1)", [fone(2)]),
          "permission denied",
        );
        await t.erro(comoAtendente(t, b, "delete from public.numeros_teste"), "permission denied");
        await t.erro(
          comoAtendente(t, b, "select public.numero_teste_incluir($1, null)", [fone(2)]),
          "sem_acesso",
        );
        await t.erro(
          comoAtendente(t, b, "select public.numero_teste_remover($1)", [id]),
          "sem_acesso",
        );
        await t.erro(comoAtendente(t, b, "select public.modo_teste_definir(false)"), "sem_acesso");
        await t.erro(
          comoAtendente(
            t,
            b,
            "select public.numero_teste_incluir_contato(gen_random_uuid(), null)",
          ),
          "sem_acesso",
        );
        await t.erro(
          comoAtendente(t, b, "select public.numero_teste_remover_contato(gen_random_uuid())"),
          "sem_acesso",
        );
        // o admin também não grava direto (só pelas funções)
        await t.erro(
          comoAdmin(t, b, "insert into public.numeros_teste (numero) values ($1)", [fone(2)]),
          "permission denied",
        );
        await t.erro(
          comoAdmin(t, b, "update public.numeros_teste set nome = 'x'"),
          "permission denied",
        );
        // anon não chega
        await t.erro(
          t.como("anon", null, (q) => q("select * from public.numeros_teste")),
          "permission denied",
        );
        await t.erro(
          t.como("anon", null, (q) => q("select public.modo_teste_definir(false)")),
          "permission denied",
        );
        // a conta sem membro não lê nada
        const uSem = await t.criarUsuario(`sem@${DOM}`, "Sem convite");
        t.igual(
          await t.como("authenticated", uSem, (q) => q("select id from public.numeros_teste")),
          [],
        );
        // as internas: nem o servidor
        await t.erro(
          servidor(t, "select public.modo_teste_suprimir(10, true)"),
          "permission denied",
        );
        await t.erro(servidor(t, "select public.retornos_fora_do_teste(10)"), "permission denied");
        await t.erro(
          servidor(t, "select public.numero_teste_do_contato(gen_random_uuid())"),
          "permission denied",
        );
        await t.erro(servidor(t, "select public.modo_teste_fechar()"), "permission denied");
        await t.erro(
          servidor(t, "select public.modo_teste_registrar_entradas(gen_random_uuid())"),
          "permission denied",
        );
        await t.erro(servidor(t, "select public.tg_mensagens_sem_resposta()"), "permission denied");
        // a regra: o servidor (o worker, antes de transcrever)
        const [r] = await servidor(t, "select public.nina_atende(gen_random_uuid()) as a");
        t.igual(r.a, false, "conversa que não existe, com o modo ligado");
        await t.erro(
          comoAtendente(t, b, "select public.nina_atende(gen_random_uuid())"),
          "permission denied",
        );
      },
    );

    it.skipIf(!temRegras)("modo_teste_da_conversa: o que a tela da conversa mostra", async () => {
      const b = await preparar(t);
      const dentro = await entrada(t, b.cx, fone(1));
      const fora = await entrada(t, b.cx, fone(2));
      await incluir(t, b, semNove(1));
      const ler = async (c: string) =>
        (await comoAtendente(t, b, "select public.modo_teste_da_conversa($1) as r", [c]))[0]
          .r as Linha;
      t.igual(await ler(fora.conversa_id), { ligado: false, incluido: false, atende: true });
      await definir(t, b, true);
      t.igual(await ler(dentro.conversa_id), { ligado: true, incluido: true, atende: true });
      t.igual(await ler(fora.conversa_id), { ligado: true, incluido: false, atende: false });
      await t.erro(
        comoAtendente(t, b, "select public.modo_teste_da_conversa(gen_random_uuid())"),
        "conversa_nao_encontrada",
      );
      // as listas: das conversas dadas, as de quem está fora, numa leitura só
      const lista = async () =>
        (
          await comoAtendente(t, b, "select conversa_id from public.modo_teste_fora($1::uuid[])", [
            [dentro.conversa_id, fora.conversa_id],
          ])
        ).map((x: Linha) => x.conversa_id);
      t.igual(await lista(), [fora.conversa_id]);
      await t.erro(
        t.como("anon", null, (q) => q("select * from public.modo_teste_fora('{}'::uuid[])")),
        "permission denied",
      );
      await definir(t, b, false);
      t.igual(await lista(), [], "desligado: nenhuma");
      await t.erro(
        t.como("authenticated", await t.criarUsuario(`sem@${DOM}`), (q) =>
          q("select public.modo_teste_da_conversa($1)", [fora.conversa_id]),
        ),
        "sem_acesso",
      );
    });
  },
);

describe.skipIf(!temRegras)("banco: modo teste, a Ciranda", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("modo desligado não muda nada: quem está fora da lista é atendido como hoje", async () => {
    const b = await preparar(t);
    await incluir(t, b, fone(1));
    const e = await entrada(t, b.cx, fone(2));
    await vencer(t, e.conversa_id);
    const rs = await pegar(t);
    t.igual(rs.length, 1, "a rodada");
    t.igual(await rodadaDe(t, e.mensagem_id), rs[0].id, "a entrada ligada à rodada");
    await concluir(t, rs[0].id, ["Oi!"]);
    t.igual((await envios(t)).length, 1, "a bolha sai");
    t.igual(await contar(t, "select 1 from public.rodadas where status = 'suprimida'"), 0);
  });

  it("fora do teste: a mensagem é registrada sem resposta na chegada (sem armar, sem rodada, sem equipe) e fica no Chat", async () => {
    const b = await preparar(t);
    await incluir(t, b, fone(1));
    await definir(t, b, true);
    const e = await entrada(t, b.cx, fone(2));
    const c = await conversa(t, e.conversa_id);
    t.igual(
      [c.modo, c.responder_apos, c.aguardando_humano_desde, c.nao_lidas],
      ["nina", null, null, 1],
      "nem armada",
    );
    const [r] = await rodadas(t, e.conversa_id);
    t.igual([r.status, r.passos, r.retorno_id], ["suprimida", 0, null]);
    t.ok(r.terminada_em, "já terminada");
    t.igual(await rodadaDe(t, e.mensagem_id), r.id, "a entrada fica registrada nela");
    t.igual(await pegar(t), [], "nenhuma rodada");
    // a próxima mensagem vai para a mesma suprimida (a última rodada da conversa)
    const e2 = await entrada(t, b.cx, fone(2));
    t.igual((await rodadas(t, e.conversa_id)).length, 1, "uma suprimida só");
    t.igual(await rodadaDe(t, e2.mensagem_id), r.id);
    // armada sem entrada nova (o Devolver, a falha, o fim da ligação): a pegar_rodadas consome
    await vencer(t, e.conversa_id);
    t.igual(await pegar(t), []);
    t.igual((await conversa(t, e.conversa_id)).responder_apos, null, "consumida");
  });

  it("mais armadas de fora do que o consumo de uma passada (200): a que sobra também não vira rodada", async () => {
    const b = await preparar(t);
    await definir(t, b, true);
    await servidor(
      t,
      `select public.registrar_entrada($1, jsonb_build_array(jsonb_build_object('tipo', 'telefone', 'valor', '55119' || (81000000 + g)::text)),
                                      'Lead em massa', jsonb_build_object('id_externo', 'w-massa-' || g, 'tipo', 'texto', 'texto', 'oi', 'momento', now()))
         from generate_series(1, 201) g`,
      [b.cx],
    );
    t.igual(await contar(t, "select 1 from public.rodadas where status = 'suprimida'"), 201);
    // as 201 armadas de novo, sem entrada nova (como o Devolver faria)
    await t.sql("update public.conversas set responder_apos = now() - interval '1 second'");
    t.igual(await pegar(t), [], "nenhuma rodada, nem para a 201ª");
    t.igual(await contar(t, "select 1 from public.conversas where responder_apos is not null"), 1);
    t.igual(await pegar(t), [], "a passada seguinte consome a que sobrou");
    t.igual(await contar(t, "select 1 from public.conversas where responder_apos is not null"), 0);
    t.igual(await contar(t, "select 1 from public.rodadas where status <> 'suprimida'"), 0);
  });

  it("na lista: atendido como hoje, com e sem o 9, e o internacional exato", async () => {
    const b = await preparar(t);
    await incluir(t, b, "11 98000-0001");
    await incluir(t, b, "+1 415 555 0100");
    await definir(t, b, true);
    const semNoveNoGateway = await entrada(t, b.cx, semNove(1));
    const eua = await entrada(t, b.cx, "14155550100");
    const euaOutro = await entrada(t, b.cx, "14155550101");
    for (const e of [semNoveNoGateway, eua, euaOutro]) await vencer(t, e.conversa_id);
    const rs = await pegar(t);
    t.igual(
      rs.map((r: Linha) => r.conversa_id).sort(),
      [semNoveNoGateway.conversa_id, eua.conversa_id].sort(),
      "só os dois da lista",
    );
    t.igual((await rodadas(t, euaOutro.conversa_id))[0].status, "suprimida");
  });

  it("ligado com a lista vazia: ninguém recebe resposta (a pausa)", async () => {
    const b = await preparar(t);
    await definir(t, b, true);
    const es = [await entrada(t, b.cx, fone(1)), await entrada(t, b.cx, fone(2))];
    for (const e of es) await vencer(t, e.conversa_id);
    t.igual(await pegar(t), []);
    t.igual(await contar(t, "select 1 from public.rodadas where status = 'suprimida'"), 2);
    // a pegar_rodadas de hoje (o recuo do worker) também
    const e3 = await entrada(t, b.cx, fone(3));
    await vencer(t, e3.conversa_id);
    t.igual(await servidor(t, "select * from public.pegar_rodadas(10)"), []);
  });

  const bolhasDa = (t: Banco, rodada: string) =>
    t.sql(
      `select status::text as status, erro from public.mensagens
        where rodada_id = $1 and direcao = 'saida' order by ordem`,
      [rodada],
    );

  it("tirar o testador com a resposta já na fila: as bolhas viram canceladas na mesma transação, com o motivo", async () => {
    const b = await preparar(t);
    const id = await incluir(t, b, fone(1));
    await definir(t, b, true);
    const e = await entrada(t, b.cx, fone(1));
    await vencer(t, e.conversa_id);
    const [r] = await pegar(t);
    await concluir(t, r.id, ["Oi!", "Tudo bem?"]);
    await remover(t, b, id);
    t.igual(
      (await bolhasDa(t, r.id)).map((x: Linha) => [x.status, x.erro]),
      [
        ["cancelada", "fora_do_teste"],
        ["cancelada", "fora_do_teste"],
      ],
      "sem esperar a fila",
    );
    t.igual(await envios(t), [], "nada sai");
  });

  it("tirar o testador com a rodada rodando: a rodada é cancelada, as entradas ficam sem resposta e o fim dela não manda nada", async () => {
    const b = await preparar(t);
    const id = await incluir(t, b, fone(1));
    await definir(t, b, true);
    const e = await entrada(t, b.cx, fone(1));
    await vencer(t, e.conversa_id);
    const [r] = await pegar(t);
    await remover(t, b, id);
    const rs = await rodadas(t, e.conversa_id);
    t.igual(
      rs.map((x: Linha) => x.status),
      ["cancelada", "suprimida"],
    );
    t.igual(await rodadaDe(t, e.mensagem_id), rs[1].id, "a entrada, sem direito a resposta");
    // o worker termina a rodada depois: as bolhas já nascem canceladas
    await concluir(t, r.id, ["Oi!"]);
    t.igual(
      (await bolhasDa(t, r.id)).map((x: Linha) => x.status),
      ["cancelada"],
    );
    t.igual(await envios(t), [], "nada sai");
    // e a falha dela não arma nada
    await servidor(t, "select public.falhar_rodada($1, 'erro_provedor', true)", [r.id]);
    t.igual((await conversa(t, e.conversa_id)).responder_apos, null);
  });

  it("ligar o modo com a rodada de quem está fora rodando e desligar logo depois: nada dela sai", async () => {
    const b = await preparar(t);
    const e = await entrada(t, b.cx, fone(2));
    await vencer(t, e.conversa_id);
    const [r] = await pegar(t);
    await definir(t, b, true);
    t.igual((await rodadas(t, e.conversa_id))[0].status, "cancelada", "cancelada ao ligar");
    await definir(t, b, false);
    await concluir(t, r.id, ["Oi!"]);
    t.igual(await envios(t), [], "nada sai depois de desligar");
    t.igual(
      (await bolhasDa(t, r.id)).map((x: Linha) => x.status),
      ["cancelada"],
    );
  });

  it("desligar cancela a bolha da Ciranda ainda na fila de quem está fora, sem esperar uma passada do worker", async () => {
    const b = await preparar(t);
    await definir(t, b, true);
    const e = await entrada(t, b.cx, fone(2));
    // a bolha que entrou na fila depois do último corte (o aviso de ligação, a bolha do eco)
    const [{ id: rod }] = await t.sql(
      `insert into public.rodadas (conversa_id, status, passos, iniciada_em, terminada_em)
       values ($1, 'concluida', 0, now(), now()) returning id`,
      [e.conversa_id],
    );
    const [{ id: nina }] = await t.sql(
      `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, rodada_id)
       values ($1, $2, 'saida', 'nina', 'texto', 'Oi', 'na_fila', $3) returning id`,
      [e.conversa_id, b.cx, rod],
    );
    await definir(t, b, false);
    const [n] = await t.sql(
      "select status::text as status, erro from public.mensagens where id = $1",
      [nina],
    );
    t.igual([n.status, n.erro], ["cancelada", "fora_do_teste"]);
    t.igual(await envios(t), [], "nada sai depois de desligar");
  });

  it("a fila confere a regra no ponto de saída: além das 200 do corte de uma passada, nenhuma bolha da Ciranda de quem está fora sai", async () => {
    const b = await preparar(t);
    await definir(t, b, true);
    await servidor(
      t,
      `select public.registrar_entrada($1, jsonb_build_array(jsonb_build_object('tipo', 'telefone', 'valor', '55119' || (82000000 + g)::text)),
                                      'Lead em massa', jsonb_build_object('id_externo', 'w-fila-' || g, 'tipo', 'texto', 'texto', 'oi', 'momento', now()))
         from generate_series(1, 201) g`,
      [b.cx],
    );
    // uma bolha da Ciranda na fila de cada uma (entradas depois do último corte)
    await t.sql(
      `with r as (
         insert into public.rodadas (conversa_id, status, passos, iniciada_em, terminada_em)
         select c.id, 'concluida', 0, now(), now() from public.conversas c
         returning id, conversa_id)
       insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, rodada_id)
       select r.conversa_id, $1, 'saida', 'nina', 'texto', 'Oi', 'na_fila', r.id from r`,
      [b.cx],
    );
    t.igual(await envios(t), [], "nenhuma sai");
    const canceladas =
      "select 1 from public.mensagens where status = 'cancelada' and erro = 'fora_do_teste'";
    t.igual(await contar(t, canceladas), 200, "o corte de uma passada");
    t.igual(await envios(t), [], "nem na seguinte");
    t.igual(await contar(t, canceladas), 201);
  });

  it("a mensagem da equipe sai para quem está fora do teste, mesmo atrás de uma bolha da Ciranda na fila", async () => {
    const b = await preparar(t);
    await definir(t, b, true);
    const e = await entrada(t, b.cx, fone(2));
    await vencer(t, e.conversa_id);
    await pegar(t);
    // a bolha da Ciranda (de uma rodada administrativa, mais velha) e, depois, a da equipe
    const [{ id: rod }] = await t.sql(
      `insert into public.rodadas (conversa_id, status, passos, iniciada_em, terminada_em)
       values ($1, 'concluida', 0, now(), now()) returning id`,
      [e.conversa_id],
    );
    const [{ id: equipe }] = await t.sql(
      `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, autor_membro_id)
       values ($1, $2, 'saida', 'humano_tela', 'texto', 'Oi, aqui é a equipe', 'na_fila', $3) returning id`,
      [e.conversa_id, b.cx, b.mAtend],
    );
    const [{ id: nina }] = await t.sql(
      `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, rodada_id, criado_em)
       values ($1, $2, 'saida', 'nina', 'texto', 'Oi', 'na_fila', $3, now() - interval '1 minute') returning id`,
      [e.conversa_id, b.cx, rod],
    );
    const saem = await envios(t);
    t.igual(
      saem.map((m: Linha) => m.id),
      [equipe],
      "só a da equipe, e ela passa na frente",
    );
    const [n] = await t.sql(
      "select status::text as status, erro from public.mensagens where id = $1",
      [nina],
    );
    t.igual([n.status, n.erro], ["cancelada", "fora_do_teste"]);
  });

  it("desligar não responde o que chegou durante o teste (nem o que foi armado de novo); responde a próxima mensagem", async () => {
    const b = await preparar(t);
    await incluir(t, b, fone(1));
    await definir(t, b, true);
    const a = await entrada(t, b.cx, fone(2));
    // armada de novo sem entrada nova e ainda no lote (como o Devolver faria)
    await t.sql(
      "update public.conversas set responder_apos = now() + interval '5 seconds' where id = $1",
      [a.conversa_id],
    );
    await definir(t, b, false);
    const c = await conversa(t, a.conversa_id);
    t.igual(c.responder_apos, null, "o desligar consumiu");
    const [sup] = await rodadas(t, a.conversa_id);
    t.igual(sup.status, "suprimida");
    t.igual(await rodadaDe(t, a.mensagem_id), sup.id);
    t.igual(await pegar(t), [], "nada a responder");
    const bmsg = await entrada(t, b.cx, fone(2));
    await vencer(t, bmsg.conversa_id);
    const rs = await pegar(t);
    t.igual(rs.length, 1, "a próxima mensagem é respondida");
    const ligadas = await t.sql(
      "select id from public.mensagens where rodada_id = $1 and direcao = 'entrada'",
      [rs[0].id],
    );
    t.igual(
      ligadas.map((x: Linha) => x.id),
      [bmsg.mensagem_id],
      "só ela é a fala da rodada",
    );
  });

  it("devolver para a Ciranda não rearma a fala de quem estava fora, nem depois de desligar; a fala do tempo com a equipe rearma", async () => {
    const b = await preparar(t);
    await definir(t, b, true);
    const e = await entrada(t, b.cx, fone(2));
    await vencer(t, e.conversa_id);
    await pegar(t);
    const assumir = () =>
      comoAtendente(t, b, "select public.assumir_conversa($1)", [e.conversa_id]);
    const devolver = () =>
      comoAtendente(t, b, "select public.devolver_para_nina($1)", [e.conversa_id]);
    await assumir();
    await devolver();
    t.igual((await conversa(t, e.conversa_id)).responder_apos, null, "ligado");
    await definir(t, b, false);
    await assumir();
    await devolver();
    t.igual((await conversa(t, e.conversa_id)).responder_apos, null, "desligado");
    // a fala que chegou com a equipe (solta) e ficou sem resposta rearma, como hoje
    await assumir();
    await entrada(t, b.cx, fone(2));
    await devolver();
    t.ok((await conversa(t, e.conversa_id)).responder_apos, "a fala do tempo com a equipe");
  });

  it("com a equipe desde antes: a mensagem que chega durante o teste não é respondida nem depois de desligar e devolver", async () => {
    const b = await preparar(t);
    // atendida pela Ciranda (a resposta saiu), e a equipe assume
    const e0 = { conversa_id: await atendida(t, b, fone(2)) };
    await comoAtendente(t, b, "select public.assumir_conversa($1)", [e0.conversa_id]);
    await definir(t, b, true);
    const e = await entrada(t, b.cx, fone(2));
    t.igual((await conversa(t, e.conversa_id)).modo, "humano", "com a equipe");
    t.igual(
      (
        await t.sql(
          "select r.status::text as s from public.mensagens m join public.rodadas r on r.id = m.rodada_id where m.id = $1",
          [e.mensagem_id],
        )
      )[0]?.s,
      "suprimida",
      "registrada sem resposta na chegada",
    );
    await definir(t, b, false);
    await comoAtendente(t, b, "select public.devolver_para_nina($1)", [e.conversa_id]);
    t.igual((await conversa(t, e.conversa_id)).responder_apos, null, "não rearma");
    t.igual(await pegar(t), []);
  });

  it("devolver acha a última entrada primeiro: se ela chegou sem direito a resposta, não rearma (nem por uma mais antiga, de uma rodada que terminou sem saída)", async () => {
    const b = await preparar(t);
    // a 1ª fala: a rodada termina sem resposta (sem bolha), e a fala fica ligada a ela
    const e1 = await entrada(t, b.cx, fone(2));
    await vencer(t, e1.conversa_id);
    const [r1] = await pegar(t);
    await concluir(t, r1.id, [], [], 0);
    await comoAtendente(t, b, "select public.assumir_conversa($1)", [e1.conversa_id]);
    // a 2ª, durante o teste: sem direito a resposta
    await definir(t, b, true);
    await entrada(t, b.cx, fone(2));
    await definir(t, b, false);
    await comoAtendente(t, b, "select public.devolver_para_nina($1)", [e1.conversa_id]);
    t.igual((await conversa(t, e1.conversa_id)).responder_apos, null, "não rearma");
    t.igual(await pegar(t), []);
  });

  it("falha e nova tentativa: a rodada de quem saiu da lista por fora da troca de estado falha, e a volta é consumida", async () => {
    const b = await preparar(t);
    await incluir(t, b, fone(1));
    await definir(t, b, true);
    const e = await entrada(t, b.cx, fone(1));
    await vencer(t, e.conversa_id);
    const [r] = await pegar(t);
    // a linha some sem a modo_teste_fechar (a corrida que a troca de estado não pegou)
    await t.sql("delete from public.numeros_teste");
    await servidor(t, "select public.falhar_rodada($1, 'erro_provedor', true)", [r.id]);
    t.ok((await conversa(t, e.conversa_id)).responder_apos, "rearmada pela falha passageira");
    t.igual(await rodadaDe(t, e.mensagem_id), null, "a entrada solta pela falha");
    await vencer(t, e.conversa_id);
    t.igual(await pegar(t), [], "a nova tentativa não roda");
    const rs = await rodadas(t, e.conversa_id);
    t.igual(
      rs.map((x: Linha) => x.status),
      ["falhou", "suprimida"],
    );
    t.igual(await rodadaDe(t, e.mensagem_id), rs[1].id, "registrada sem resposta");
    // e a devolução depois não a rearma
    await comoAtendente(t, b, "select public.assumir_conversa($1)", [e.conversa_id]);
    await definir(t, b, false);
    await comoAtendente(t, b, "select public.devolver_para_nina($1)", [e.conversa_id]);
    t.igual((await conversa(t, e.conversa_id)).responder_apos, null);
  });

  it("testador pelo contato (só BSUID): atendido; outro só com BSUID, não", async () => {
    const b = await preparar(t);
    const dele = await entrada(t, b.cx, [{ tipo: "bsuid", valor: "BR.Testador1" }]);
    const outro = await entrada(t, b.cx, [{ tipo: "bsuid", valor: "BR.Outro1" }]);
    await t.sql("update public.conversas set responder_apos = null");
    await incluirContato(t, b, (await conversa(t, dele.conversa_id)).contato_id as string);
    await definir(t, b, true);
    const d2 = await entrada(t, b.cx, [{ tipo: "bsuid", valor: "BR.Testador1" }]);
    const o2 = await entrada(t, b.cx, [{ tipo: "bsuid", valor: "BR.Outro1" }]);
    await vencer(t, d2.conversa_id);
    await vencer(t, o2.conversa_id);
    const rs = await pegar(t);
    t.igual(
      rs.map((r: Linha) => r.conversa_id),
      [dele.conversa_id],
    );
    t.igual((await rodadas(t, outro.conversa_id))[0].status, "suprimida");
  });

  it("retorno e lembrete de quem está fora: nunca prontos (sem rodada, sem toque, sem atraso) e, na hora, não enviados, fora do teste", async () => {
    const b = await preparar(t);
    await ligarRetornos(t);
    await incluir(t, b, fone(1));
    const dentro = await atendida(t, b, fone(1));
    const fora = await atendida(t, b, fone(2));
    await definir(t, b, true);
    const rtFora = await inserirRetorno(t, fora);
    const lbFora = await inserirRetorno(t, fora, { tipo: "lembrete" });
    const rtDentro = await inserirRetorno(t, dentro);
    const prontos = (await comoDono(t, "select retorno_id from public.retornos_prontos()")).map(
      (x: Linha) => x.retorno_id,
    );
    t.igual(prontos, [rtDentro], "só o de quem está na lista fica pronto");
    // o relógio (a varredura) fecha os de fora na hora, com o motivo
    await comoDono(t, "select public.relogio_retornos()");
    for (const id of [rtFora, lbFora]) {
      const r = await retorno(t, id);
      t.igual([r.status, r.nao_enviado_motivo], ["nao_enviado", "fora_do_teste"], id);
      t.ok(r.resolvido_em, "resolvido");
    }
    t.igual((await retorno(t, rtDentro)).status, "pendente", "o de dentro segue");
    // e o de dentro vira rodada pela faixa 1; o de fora, não
    const rs = await pegar(t);
    t.igual(
      rs.map((r: Linha) => [r.conversa_id, r.retorno_id]),
      [[dentro, rtDentro]],
    );
  });

  it("o retorno vencido de quem está fora fecha ao desligar (sem disparo em lote depois)", async () => {
    const b = await preparar(t);
    await ligarRetornos(t);
    const fora = await atendida(t, b, fone(2));
    await definir(t, b, true);
    const rt = await inserirRetorno(t, fora);
    const futuro = await inserirRetorno(t, fora, {
      tipo: "lembrete",
      vence: "now() + interval '30 minutes'",
    });
    await definir(t, b, false);
    const r = await retorno(t, rt);
    t.igual([r.status, r.nao_enviado_motivo], ["nao_enviado", "fora_do_teste"]);
    t.igual(
      (await retorno(t, futuro)).status,
      "pendente",
      "o que ainda não venceu sai na hora dele",
    );
    t.igual(await pegar(t), [], "nada sai em lote");
  });

  it("o retorno que já saía numa bolha cortada pela fila fecha como fora do teste (e não como desconectado)", async () => {
    const b = await preparar(t);
    await ligarRetornos(t);
    const id = await incluir(t, b, fone(1));
    const conv = await atendida(t, b, fone(1));
    const rt = await inserirRetorno(t, conv);
    await definir(t, b, true);
    const [pura] = await pegar(t);
    t.igual(pura.retorno_id, rt, "a rodada pura do retorno");
    await concluir(t, pura.id, ["Oi! Voltei, como combinamos."]);
    t.igual((await retorno(t, rt)).status, "saindo");
    await remover(t, b, id);
    t.igual(await envios(t), [], "a bolha não sai");
    const r = await retorno(t, rt);
    t.igual([r.status, r.nao_enviado_motivo], ["nao_enviado", "fora_do_teste"]);
    // a varredura seguinte não muda o motivo
    await comoDono(t, "select public.relogio_retornos()");
    const r2 = await retorno(t, rt);
    t.igual([r2.status, r2.nao_enviado_motivo], ["nao_enviado", "fora_do_teste"]);
  });

  it("o recálculo pelas bolhas: a cortada pelo modo teste decide o motivo, e o retorno levado antes da hora não volta a pendente", async () => {
    const b = await preparar(t);
    await ligarRetornos(t);
    await incluir(t, b, fone(1));
    const conv = await atendida(t, b, fone(1));
    const rt = await inserirRetorno(t, conv);
    await definir(t, b, true);
    const [pura] = await pegar(t);
    await concluir(t, pura.id, ["Oi! Voltei, como combinamos."]);
    // levado antes da hora (A1: com outro motivo, voltaria a pendente)
    await t.sql(
      "update public.retornos set vence_em = now() + interval '10 minutes', expira_em = now() + interval '3 hours' where id = $1",
      [rt],
    );
    // a bolha cortada pela fila sem que a trava do retorno tenha sido pega (o gatilho recalcula)
    await t.sql(
      "update public.mensagens set status = 'cancelada', erro = 'fora_do_teste', status_em = now() where rodada_id = $1 and direcao = 'saida'",
      [pura.id],
    );
    const r = await retorno(t, rt);
    t.igual([r.status, r.nao_enviado_motivo], ["nao_enviado", "fora_do_teste"]);
  });

  it("o recálculo pelas bolhas: a bolha cortada pelo modo teste vence a que falhou no envio", async () => {
    const b = await preparar(t);
    const e = await entrada(t, b.cx, fone(2));
    const rt = await inserirRetorno(t, e.conversa_id);
    const [{ id: rod }] = await t.sql(
      `insert into public.rodadas (conversa_id, status, passos, iniciada_em, terminada_em, retorno_id)
       values ($1, 'concluida', 1, now(), now(), $2) returning id`,
      [e.conversa_id, rt],
    );
    await t.sql(
      `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, erro, rodada_id, ordem)
       values ($1, $2, 'saida', 'nina', 'texto', 'Oi! Voltei.', 'falhou', 'rede', $3, 1),
              ($1, $2, 'saida', 'nina', 'texto', 'Como combinamos.', 'cancelada', 'fora_do_teste', $3, 2)`,
      [e.conversa_id, b.cx, rod],
    );
    await t.sql("update public.retornos set status = 'saindo', rodada_id = $2 where id = $1", [
      rt,
      rod,
    ]);
    await comoDono(t, "select public.retorno_pelas_bolhas($1)", [rt]);
    const r = await retorno(t, rt);
    t.igual([r.status, r.nao_enviado_motivo], ["nao_enviado", "fora_do_teste"]);
  });

  it("o recálculo pelas bolhas corrige o lembrete já fechado com outro motivo", async () => {
    const b = await preparar(t);
    const e = await entrada(t, b.cx, fone(2));
    const [{ id: lb }] = await t.sql(
      `insert into public.retornos (conversa_id, tipo, vence_em, expira_em, marcado_em)
       values ($1, 'lembrete', now() - interval '5 minutes', now() + interval '1 hour', now() - interval '3 hours')
       returning id`,
      [e.conversa_id],
    );
    const [{ id: rod }] = await t.sql(
      `insert into public.rodadas (conversa_id, status, passos, iniciada_em, terminada_em, retorno_id)
       values ($1, 'concluida', 1, now(), now(), $2) returning id`,
      [e.conversa_id, lb],
    );
    await t.sql(
      `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, erro, rodada_id, ordem)
       values ($1, $2, 'saida', 'nina', 'texto', 'Conseguiu ver?', 'cancelada', 'fora_do_teste', $3, 1),
              ($1, $2, 'saida', 'nina', 'texto', 'Fico no aguardo.', 'cancelada', null, $3, 2)`,
      [e.conversa_id, b.cx, rod],
    );
    await t.sql(
      `update public.retornos set status = 'nao_enviado', nao_enviado_motivo = 'desconectado',
              resolvido_em = now(), rodada_id = $2 where id = $1`,
      [lb, rod],
    );
    await comoDono(t, "select public.retorno_pelas_bolhas($1)", [lb]);
    const r = await retorno(t, lb);
    t.igual([r.status, r.nao_enviado_motivo], ["nao_enviado", "fora_do_teste"]);
  });
});

describe.skipIf(!temRegras)(
  "banco: modo teste, a bolha reservada antes de o modo ligar",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    /** A resposta da Ciranda já reservada pela fila ('enviando'), com o modo ainda desligado. */
    async function reservada(b: Preparo, quem: string) {
      const e = await entrada(t, b.cx, quem);
      await vencer(t, e.conversa_id);
      const rs = (await pegar(t)).filter((r: Linha) => r.conversa_id === e.conversa_id);
      t.igual(rs.length, 1, "a rodada do lead");
      await concluir(t, rs[0].id as string, ["Oi! Posso ajudar?"]);
      const ms = (await envios(t)).filter((m: Linha) => m.conversa_id === e.conversa_id);
      t.igual(ms.length, 1, "a bolha reservada");
      return { conversa: e.conversa_id, msg: ms[0].id as string };
    }

    const passou = (conv: string) =>
      contar(
        t,
        "select 1 from public.conversa_eventos where conversa_id = $1 and tipo = 'passou'",
        [conv],
      );

    // S3 da revisão da fase B: a troca de estado só cancela as bolhas na fila; a que já saía
    // ('enviando') e falha depois ia para 'falhou', e o gatilho mensagens_envio_falhou passava a
    // conversa para a equipe
    it("a que falha depois: quem está fora não passa para a equipe, por nenhum caminho que grava 'falhou'; quem está na lista passa, como hoje", async () => {
      const b = await preparar(t);
      await incluir(t, b, fone(4));
      const a = await reservada(b, fone(1));
      const c = await reservada(b, fone(2));
      const d = await reservada(b, fone(3));
      const dentro = await reservada(b, fone(4));
      await definir(t, b, true);
      // 1. o gateway recusa (falhar_envio definitivo)
      await servidor(t, "select public.falhar_envio($1, 'numero_invalido', true)", [a.msg]);
      // 2. sem resposta do gateway há mais de 2 min, na 3ª tentativa (a presa do pegar_envios)
      await t.sql(
        "update public.mensagens set tentativas = 3, status_em = now() - interval '3 minutes' where id = $1",
        [c.msg],
      );
      await servidor(t, "select * from public.pegar_envios(50)");
      // 3. o gateway aceitou e avisa a falha depois (atualizar_status)
      await servidor(t, "select public.concluir_envio($1, 'wamid-mt-s3', null)", [d.msg]);
      await servidor(t, "select public.atualizar_status($1, 'wamid-mt-s3', 'falhou', now())", [
        b.cx,
      ]);
      // e quem está na lista: o gateway recusa
      await servidor(t, "select public.falhar_envio($1, 'numero_invalido', true)", [dentro.msg]);

      for (const [x, erro] of [
        [a, "numero_invalido"],
        [c, "sem_resposta_do_envio"],
        [d, "falha_no_gateway"],
      ] as const) {
        const [m] = await t.sql("select status::text as status, erro from public.mensagens where id = $1", [
          x.msg,
        ]);
        t.igual([m.status, m.erro], ["falhou", erro], `a bolha (${erro})`);
        const cv = await conversa(t, x.conversa);
        t.igual([cv.modo, cv.aguardando_humano_desde], ["nina", null], `a conversa (${erro})`);
        t.igual(await passou(x.conversa), 0, `sem passar (${erro})`);
      }
      const cv = await conversa(t, dentro.conversa);
      t.igual(cv.modo, "humano", "na lista: com a equipe");
      t.igual(await passou(dentro.conversa), 1, "na lista: o evento");
    });

    it("com o modo desligado, a mesma falha passa para a equipe, como hoje", async () => {
      const b = await preparar(t);
      const a = await reservada(b, fone(1));
      await servidor(t, "select public.falhar_envio($1, 'numero_invalido', true)", [a.msg]);
      t.igual((await conversa(t, a.conversa)).modo, "humano");
      t.igual(await passou(a.conversa), 1);
    });
  },
);

describe.skipIf(!temRegras)("banco: modo teste, as ligações", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  async function agente(): Promise<string> {
    const [{ id }] = await t.sql(
      `insert into public.ligacao_agentes (nome, atende, duracao_max_s, id_externo)
       values ('Ciranda', true, 600, 'agent_teste_1') returning id`,
    );
    return id as string;
  }

  const iniciar = async (cx: string, ids: Id[], ext: string, ag: string | null) =>
    (
      await servidor(
        t,
        `select * from public.ligacao_iniciar($1, $2::jsonb, 'Ana Lima', $3, $4, 'entrada', now(), true)`,
        [cx, JSON.stringify(ids), ext, ag],
      )
    )[0] as Linha;

  it("entrada: quem liga fora do teste é recusado com o motivo próprio, sem gravar nada; na lista, pelo número ou pelo contato, atendido", async () => {
    const b = await preparar(t, { gateway: "meta" });
    const ag = await agente();
    // as 3 ligações do teste ficam em andamento ao mesmo tempo
    await t.sql("update public.configuracao set ligacoes_simultaneas = 10");
    // o testador por contato (só BSUID), conhecido antes
    const conhecido = await entrada(t, b.cx, [{ tipo: "bsuid", valor: "BR.Ligacao1" }]);
    await incluirContato(t, b, (await conversa(t, conhecido.conversa_id)).contato_id as string);
    await incluir(t, b, "11 98000-0001");
    await definir(t, b, true);
    const contatosAntes = await contar(t, "select 1 from public.contatos");
    const fora = await iniciar(
      b.cx,
      [
        { tipo: "bsuid", valor: "BR.Desconhecido1" },
        { tipo: "telefone", valor: fone(2) },
      ],
      "conv_mt_1",
      ag,
    );
    t.igual(
      [fora.ligacao_id, fora.conversa_id, fora.permitida, fora.motivo],
      [null, null, false, "fora_do_teste"],
    );
    t.igual(await contar(t, "select 1 from public.contatos"), contatosAntes, "nenhum contato novo");
    t.igual(await contar(t, "select 1 from public.ligacoes"), 0, "nenhuma ligação gravada");
    // na lista pelo número (sem o 9 no que a Meta manda), ainda sem contato
    const pelaChave = await iniciar(
      b.cx,
      [{ tipo: "telefone", valor: semNove(1) }],
      "conv_mt_2",
      ag,
    );
    t.igual([pelaChave.permitida, pelaChave.motivo], [true, null]);
    // na lista pelo contato (só o BSUID)
    const peloContato = await iniciar(
      b.cx,
      [{ tipo: "bsuid", valor: "BR.Ligacao1" }],
      "conv_mt_3",
      ag,
    );
    t.igual([peloContato.permitida, peloContato.conversa_id], [true, conhecido.conversa_id]);
    // a repetição do início de uma ligação gravada segue, mesmo com o contato tirado da lista
    await t.sql("delete from public.numeros_teste");
    const repetida = await iniciar(
      b.cx,
      [{ tipo: "telefone", valor: semNove(1) }],
      "conv_mt_2",
      ag,
    );
    t.igual([repetida.permitida, repetida.ligacao_id], [true, pelaChave.ligacao_id]);
    // desligado, todo mundo
    await definir(t, b, false);
    const livre = await iniciar(b.cx, [{ tipo: "telefone", valor: fone(3) }], "conv_mt_4", ag);
    t.igual(livre.permitida, true);
  });

  it("entrada com identificadores em conflito: a mesma resolução de identidade da gravação (o contato do identificador de maior prioridade)", async () => {
    const b = await preparar(t, { gateway: "meta" });
    const ag = await agente();
    await t.sql("update public.configuracao set ligacoes_simultaneas = 10");
    // A: testador pelo telefone; B: fora da lista, só com BSUID; C: testador pelo contato, só com lid
    await entrada(t, b.cx, [
      { tipo: "bsuid", valor: "BR.A" },
      { tipo: "telefone", valor: fone(1) },
    ]);
    const deB = await entrada(t, b.cx, [{ tipo: "bsuid", valor: "BR.B" }]);
    const deC = await entrada(t, b.cx, [{ tipo: "lid", valor: "L.C" }]);
    await incluir(t, b, fone(1));
    await incluirContato(t, b, (await conversa(t, deC.conversa_id)).contato_id as string);
    await incluir(t, b, fone(3));
    await definir(t, b, true);
    // o BSUID de B com o telefone de A: a gravação iria para B (o BSUID manda; o telefone fica com A)
    const r1 = await iniciar(
      b.cx,
      [
        { tipo: "bsuid", valor: "BR.B" },
        { tipo: "telefone", valor: fone(1) },
      ],
      "conv_mt_id1",
      ag,
    );
    t.igual(
      [r1.permitida, r1.motivo],
      [false, "fora_do_teste"],
      "o telefone de outro contato não conta",
    );
    // o BSUID de B com o lid de C (testador pelo contato): também B
    const r2 = await iniciar(
      b.cx,
      [
        { tipo: "bsuid", valor: "BR.B" },
        { tipo: "lid", valor: "L.C" },
      ],
      "conv_mt_id2",
      ag,
    );
    t.igual(
      [r2.permitida, r2.motivo],
      [false, "fora_do_teste"],
      "o contato de menor prioridade não conta",
    );
    // o BSUID de B com um telefone da lista sem dono: o telefone vai para B na gravação, e a
    // conversa gravada também é atendida
    const r3 = await iniciar(
      b.cx,
      [
        { tipo: "bsuid", valor: "BR.B" },
        { tipo: "telefone", valor: fone(3) },
      ],
      "conv_mt_id3",
      ag,
    );
    t.igual([r3.permitida, r3.conversa_id], [true, deB.conversa_id]);
    const [a] = await servidor(t, "select public.nina_atende($1) as a", [deB.conversa_id]);
    t.igual(a.a, true, "a mesma resposta na conversa");
  });

  it("saída (o Ligar e o ligar com um agente): recusada para quem está fora, sem gravar nada", async () => {
    const b = await preparar(t, { gateway: "meta" });
    const ag = await agente();
    await incluir(t, b, fone(1));
    const dentro = await entrada(t, b.cx, fone(1));
    const fora = await entrada(t, b.cx, fone(2));
    await definir(t, b, true);
    const sair = async (c: string) =>
      (
        await servidor(t, "select * from public.ligacao_iniciar_saida($1, $2, now(), null)", [
          c,
          ag,
        ])
      )[0] as Linha;
    const r = await sair(fora.conversa_id);
    t.igual(
      [r.ligacao_id, r.id_externo, r.permitida, r.motivo],
      [null, null, false, "fora_do_teste"],
    );
    t.igual(await contar(t, "select 1 from public.ligacoes"), 0);
    const ok = await sair(dentro.conversa_id);
    t.igual([ok.permitida, ok.motivo], [true, null]);
  });

  it("pedido de permissão para ligar: a reserva para quem está fora é recusada antes da Meta; a de quem está na lista e o pedido que já saiu gravam", async () => {
    const b = await preparar(t, { gateway: "meta" });
    await incluir(t, b, fone(1));
    const dentro = await entrada(t, b.cx, fone(1));
    const fora = await entrada(t, b.cx, fone(2));
    await definir(t, b, true);
    const registrar = (c: string, wamid: string, tel: string) =>
      servidor(
        t,
        "select public.ligacao_permissao_registrar_destino($1, $2, $3, null, 'Podemos te ligar por aqui?', now(), $4) as id",
        [c, b.cx, wamid, tel],
      );
    await t.erro(
      registrar(fora.conversa_id, `reserva:${crypto.randomUUID()}`, fone(2)),
      "fora_do_teste",
    );
    t.igual(await contar(t, "select 1 from public.ligacao_permissoes"), 0, "nada gravado");
    const [ok] = await registrar(dentro.conversa_id, `reserva:${crypto.randomUUID()}`, fone(1));
    t.ok(ok.id, "a reserva de quem está na lista");
    // o pedido que já saiu (com o wamid) é registrado: ele aconteceu
    const [saiu] = await registrar(fora.conversa_id, "wamid.ja.saiu.1", fone(2));
    t.ok(saiu.id, "o pedido que já saiu fica no chat");
  });

  it("o aviso da ligação que não completou, de quem saiu do teste: a bolha não sai", async () => {
    const b = await preparar(t, { gateway: "meta" });
    const ag = await agente();
    const id = await incluir(t, b, fone(1));
    await definir(t, b, true);
    const lig = await iniciar(b.cx, [{ tipo: "telefone", valor: fone(1) }], "conv_mt_aviso", ag);
    t.igual(lig.permitida, true);
    await servidor(
      t,
      `select * from public.ligacao_encerrar('conv_mt_aviso', 'nao_completada', now(), null, 'nao_atendida', null, '[]'::jsonb, null)`,
    );
    await remover(t, b, id);
    const [a] = await servidor(
      t,
      "select public.ligacao_avisar_falha($1, 'Tentei te ligar, mas a ligação caiu.') as id",
      [lig.ligacao_id],
    );
    t.ok(a.id, "o aviso entra na fila");
    t.igual(await envios(t), [], "e não sai");
    const [m] = await t.sql(
      "select status::text as status, erro from public.mensagens where id = $1",
      [a.id],
    );
    t.igual([m.status, m.erro], ["cancelada", "fora_do_teste"]);
  });
});

describe.skipIf(!temRegras || !ARQ.enums)(
  "banco: modo teste, cada envio roda duas vezes",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    // O 3º envio como chegou ao banco não roda de novo: a trava dele confere o md5 do texto
    // mandado, e o transporte mudou o texto da numero_teste_normalizar (o teste abaixo). Os outros
    // rodam: o 1º, o 2º, o 3b e as 5 partes.
    it("reaplicar os envios, com o modo ligado e a lista cheia, não muda nada", async () => {
      const b = await preparar(t);
      const id = await incluir(t, b, fone(1));
      await definir(t, b, true);
      const antes = await t.sql("select modo_teste, modo_teste_desde from public.configuracao");
      for (const arq of [ARQ.enums, ARQ.tabelas]) await t.aplicar(arq!);
      if (ARQ.normalizar && temNormalizar) await t.aplicar(ARQ.normalizar);
      if (temTravas1 || temTravas2) {
        // as partes recusam (as travas da conversa recriaram funções delas); as travas rodam de novo
        for (const arq of PARTES) await t.erro(t.aplicar(arq), "funcao_mudou_antes_do_modo_teste");
        for (const arq of ARQ_TRAVAS) await t.aplicar(arq);
      } else {
        await aplicarPartes(t);
      }
      t.igual(
        await t.sql("select modo_teste, modo_teste_desde from public.configuracao"),
        antes,
        "o interruptor",
      );
      t.igual(
        (await t.sql("select id from public.numeros_teste")).map((x: Linha) => x.id),
        [id],
      );
      // e a regra continua valendo
      const e = await entrada(t, b.cx, fone(2));
      await vencer(t, e.conversa_id);
      t.igual(await pegar(t), []);
    });

    it("a trava de cada parte do 4º envio recusa a função recriada por outra entrega (de qualquer parte)", async () => {
      await t.sql(
        `create or replace function public.devolver_para_nina(p_conversa uuid) returns void
           language plpgsql security definer set search_path = '' as $f$ begin null; end; $f$`,
      );
      for (const arq of PARTES) await t.erro(t.aplicar(arq), "funcao_mudou_antes_do_modo_teste");
    });

    it("a trava de cada parte do 4º envio recusa a entrada do webhook (parte 5) recriada por outra entrega", async () => {
      await t.sql(
        `create or replace function public.registrar_entrada(
           p_conexao uuid, p_ids jsonb, p_nome_whatsapp text, p_msg jsonb)
           returns table (mensagem_id uuid, conversa_id uuid, nova boolean)
           language plpgsql security definer set search_path = '' as $f$ begin return; end; $f$`,
      );
      for (const arq of PARTES) {
        const e = await t.erro(t.aplicar(arq), "funcao_mudou_antes_do_modo_teste");
        t.ok(
          String((e as { hint?: string }).hint ?? "").includes("registrar_entrada"),
          "a dica nomeia a função",
        );
      }
    });

    // com as travas da conversa no banco, a trava das funções recusa antes da dos gatilhos (a mesma
    // prova vale na base sem elas)
    it.skipIf(temTravas1 || temTravas2)("a trava do 4º envio recusa um dos gatilhos com outra definição", async () => {
      await t.sql(
        `create or replace trigger mensagens_sem_resposta after insert on public.mensagens
           for each row execute function public.tg_mensagens_sem_resposta()`,
      );
      await t.erro(t.aplicar(PARTES[0]!), "gatilho_mudou_antes_do_modo_teste");
      await t.sql(
        `create or replace trigger mensagens_sem_resposta after insert on public.mensagens
           for each row when (new.direcao = 'entrada') execute function public.tg_mensagens_sem_resposta()`,
      );
      await t.sql(
        `create or replace trigger mensagens_trava_modo_teste before insert on public.mensagens
           for each row execute function public.tg_mensagens_trava_modo_teste()`,
      );
      await t.erro(t.aplicar(PARTES[4]!), "gatilho_mudou_antes_do_modo_teste");
    });

    it("o 3º envio como chegou ao banco não roda de novo: a trava dele não conhece o texto que o transporte mudou", async () => {
      const e = await t.erro(t.aplicar(ARQ.funcoes!), "funcao_mudou_antes_do_modo_teste");
      t.igual(
        String((e as { hint?: string }).hint ?? "").match(
          /Já existem com outro texto: ([^.]*)\./,
        )?.[1],
        temTravas1
          ? "modo_teste_registrar_entradas(uuid), numero_teste_normalizar(text)"
          : "numero_teste_normalizar(text)",
        "só a numero_teste_normalizar (e, com as travas da conversa, a modo_teste_registrar_entradas)",
      );
    });
  },
);

describe.skipIf(!provaTrava)(
  "banco: modo teste, as travas da ordem",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(baseSem!);

    it.skipIf(PARTES.length !== 5)(
      "sem o 1º, o 2º para; sem o 2º, o 3º para; sem o 3º, o 3b e o 4º param; as partes do 4º em ordem; em ordem, passam",
      async () => {
        await t.erro(t.aplicar(ARQ.tabelas!), "falta_nina_modo_teste_enums");
        await t.aplicar(ARQ.enums!);
        await t.erro(t.aplicar(ARQ.funcoes!), "falta_nina_modo_teste_tabelas");
        await t.erro(t.aplicar(PARTES[0]!), "falta_nina_modo_teste_funcoes");
        await t.aplicar(ARQ.tabelas!);
        await t.erro(t.aplicar(PARTES[0]!), "falta_nina_modo_teste_funcoes");
        if (ARQ.normalizar)
          await t.erro(t.aplicar(ARQ.normalizar), "falta_nina_modo_teste_funcoes");
        await t.aplicar(ARQ.funcoes!);
        // o 3b, entre o 3º e o 4º, ou depois (as partes não dependem dele)
        if (ARQ.normalizar) await t.aplicar(ARQ.normalizar);
        // sem o 4º inteiro, o interruptor não liga (ligado, não mudaria nada)
        const b = await preparar(t);
        await t.erro(definir(t, b, true), "modo_teste_incompleto");
        // cada parte do 4º só depois da anterior
        for (let i = 1; i < PARTES.length; i++) {
          await t.erro(t.aplicar(PARTES[i]!), "falta_parte_anterior_do_modo_teste");
          await t.aplicar(PARTES[i - 1]!);
          if (i < PARTES.length - 1) await t.erro(definir(t, b, true), "modo_teste_incompleto");
        }
        await t.aplicar(PARTES[PARTES.length - 1]!);
        t.igual((await definir(t, b, true)).ligado, true);
        const [r] = await t.sql(
          "select p.prosrc like '%modo_teste_suprimir%' as tem from pg_proc p where p.oid = 'public.pegar_rodadas(integer)'::regprocedure",
        );
        t.igual(r.tem, true);
      },
    );

    // O 3b (nina_modo_teste_normalizar) a partir do 3º envio como chegou ao banco (base 0064).
    async function ate3(): Promise<void> {
      for (const arq of [ARQ.enums!, ARQ.tabelas!, ARQ.funcoes!]) await t.aplicar(arq);
    }
    const hNormalizar = async () =>
      (
        await t.sql(
          "select md5(prosrc) as h from pg_proc where oid = 'public.numero_teste_normalizar(text)'::regprocedure",
        )
      )[0].h as string;
    const divergentes = async () => {
      const lista: string[] = [];
      for (const [entrada, saida] of CASOS_NUMERO) {
        const [r] = await t.sql("select public.numero_teste_normalizar($1) as n", [entrada]);
        if (r.n !== saida) lista.push(entrada);
      }
      return lista;
    };
    const NBSP = "11\u00a098765-4321";

    it.skipIf(!ARQ.normalizar)(
      "3b: o 3º envio como chegou recusa o espaço que não quebra (e os outros espaços Unicode) que o app aceita; o 3b conserta e a tabela de paridade inteira passa",
      async () => {
        await ate3();
        const b = await preparar(t);
        t.igual(await hNormalizar(), H_NORMALIZAR_APLICADA, "o texto aplicado");
        // a falha de hoje: o app aceita, o banco recusa
        t.igual(normalizarNumero(NBSP), "5511987654321", "o app");
        const [antes] = await t.sql("select public.numero_teste_normalizar($1) as n", [NBSP]);
        t.igual(antes.n, null, "a função aplicada");
        t.igual(
          await divergentes(),
          ["11\u00a098765-4321", "11\u200998765-4321", "+55\u202f11\u300098765-4321"],
          "os casos da paridade com espaço Unicode",
        );
        await t.erro(incluir(t, b, NBSP), "numero_invalido");
        // o conserto
        await t.aplicar(ARQ.normalizar!);
        const h3b = await hNormalizar();
        t.ok(h3b !== H_NORMALIZAR_APLICADA, "o texto novo");
        t.igual(await divergentes(), [], "a tabela de paridade inteira");
        const [nulo] = await t.sql("select public.numero_teste_normalizar(null) as n");
        t.igual(nulo.n, null, "nulo");
        // cada espaço que o \s do JS aceita, no meio e nas pontas
        const espacos = [
          0xa0,
          0x1680,
          ...Array.from({ length: 11 }, (_, i) => 0x2000 + i),
          0x2028,
          0x2029,
          0x202f,
          0x205f,
          0x3000,
        ];
        for (const c of espacos) {
          const ch = String.fromCodePoint(c);
          const texto = `${ch}+55${ch}11${ch}98765-4321${ch}`;
          const [r] = await t.sql("select public.numero_teste_normalizar($1) as n", [texto]);
          t.igual(
            r.n,
            normalizarNumero(texto),
            `U+${c.toString(16).toUpperCase().padStart(4, "0")}`,
          );
          t.igual(r.n, "5511987654321", `U+${c.toString(16)}`);
        }
        const id = await incluir(t, b, NBSP);
        const [n] = await t.sql("select numero from public.numeros_teste where id = $1", [id]);
        t.igual(n.numero, "5511987654321", "a inclusão pela tela");
        // roda duas vezes; os grants e os atributos ficam
        await t.aplicar(ARQ.normalizar!);
        t.igual(await hNormalizar(), h3b, "o mesmo texto");
        const [g] = await t.sql(
          `select has_function_privilege('authenticated', 'public.numero_teste_normalizar(text)', 'execute') as auth,
                  has_function_privilege('service_role', 'public.numero_teste_normalizar(text)', 'execute') as sv,
                  has_function_privilege('anon', 'public.numero_teste_normalizar(text)', 'execute') as anon,
                  p.provolatile, p.prosecdef, p.proconfig
             from pg_proc p where p.oid = 'public.numero_teste_normalizar(text)'::regprocedure`,
        );
        t.igual(
          [g.auth, g.sv, g.anon, g.provolatile, g.prosecdef, g.proconfig],
          [true, true, false, "i", false, ['search_path=""']],
        );
      },
    );

    it.skipIf(!ARQ.normalizar)(
      "3b: a trava recusa a numero_teste_normalizar com outro texto ou outros atributos, sem mudar nada",
      async () => {
        await ate3();
        await t.sql("alter function public.numero_teste_normalizar(text) stable");
        await t.erro(t.aplicar(ARQ.normalizar!), "funcao_mudou_antes_do_modo_teste");
        await t.sql("alter function public.numero_teste_normalizar(text) immutable");
        await t.sql(
          `create or replace function public.numero_teste_normalizar(p_texto text) returns text
             language sql immutable set search_path = '' as $f$ select p_texto $f$`,
        );
        const antes = await hNormalizar();
        const e = await t.erro(t.aplicar(ARQ.normalizar!), "funcao_mudou_antes_do_modo_teste");
        t.ok(
          String((e as { hint?: string }).hint ?? "").includes("numero_teste_normalizar"),
          "a dica",
        );
        t.igual(await hNormalizar(), antes, "nada mudou");
      },
    );
  },
);

describe.skipIf(!temRegras)("banco: modo teste na cópia do remix", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  // O que o remix traz: a estrutura, sem as linhas, sem os gatilhos em auth.users, sem o tempo
  // real e sem agendamento (o mesmo de preparar-copia.test.ts).
  async function virarCopia(): Promise<void> {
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

  it("a cópia nasce com o modo desligado e a lista vazia, e atende todo mundo", async () => {
    const b = await preparar(t);
    await incluir(t, b, fone(1));
    await definir(t, b, true);
    await virarCopia();
    const [p] = await servidor(t, "select public.preparar_copia() as r");
    t.igual(p.r, "preparada");
    const [cf] = await t.sql("select modo_teste, modo_teste_desde from public.configuracao");
    t.igual([cf.modo_teste, cf.modo_teste_desde], [false, null]);
    t.igual(await contar(t, "select 1 from public.numeros_teste"), 0);
    const [a] = await servidor(t, "select public.nina_atende(gen_random_uuid()) as a");
    t.igual(a.a, true, "desligado: atende");
  });
});
