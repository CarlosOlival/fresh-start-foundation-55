// @vitest-environment node
// As corridas da Ciranda consultora (spec, seção 6): reservas ao mesmo tempo, em
// várias conexões, nunca passam do teto do dia nem dão duas perguntas no ar ao mesmo membro; dois
// registros da mesma reserva gravam o custo uma vez só; a reserva espera a trava da instalação; e
// a que esperou nasce com o relógio de depois da espera (o prazo inteiro e o dia da gravação).
// O PGlite tem uma sessão só e não as reproduz: este arquivo roda num PostgreSQL de verdade, só
// quando NINA_PG_URL aponta para um servidor descartável. Sem ele, pula.
//
//   docker run --rm -d --name nina-corrida -e POSTGRES_PASSWORD=x -p 55432:5432 postgres:17-alpine
//   NINA_PG_URL=postgres://postgres:x@127.0.0.1:55432/postgres \
//     npx vitest run src/test/banco/consultora-corrida.test.ts
//
// Cria um banco novo com a imitação do Supabase, a base, as migrations ainda sem cópia e
// NINA_SQL_EXTRA (como o montar.ts faz no PGlite), e o apaga no fim.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

import {
  ARQ_IMITACAO,
  arquivosExtra,
  arquivosMigrations,
  conferirPg17,
  limparSql,
  TEMPO_TESTE,
} from "./montar";

const URL_PG = process.env["NINA_PG_URL"] ?? "";
const NOME_BANCO = `nina_consultora_${process.pid}_${Date.now()}`;
const TETO = 50;
const CHAVE_TRAVA = "public.consultora_perguntas";

/** A imitação com os papéis criados só se faltarem (eles valem para o servidor inteiro). */
function imitacaoIdempotente(texto: string): string {
  return texto.replace(
    /^create role ([a-z_]+) ([^;]*);/gm,
    (_m, nome: string, resto: string) =>
      `do $r$ begin if not exists (select 1 from pg_catalog.pg_roles where rolname = '${nome}') then create role ${nome} ${resto}; end if; end $r$;`,
  );
}

async function montar(): Promise<{ url: string; temConsultora: boolean } | null> {
  if (!URL_PG) return null;
  const admin = postgres(URL_PG, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`create database ${NOME_BANCO}`);
  } finally {
    await admin.end();
  }
  const url = new URL(URL_PG);
  url.pathname = `/${NOME_BANCO}`;
  const db = postgres(url.toString(), { max: 1, onnotice: () => {} });
  try {
    await db.unsafe(imitacaoIdempotente(await readFile(ARQ_IMITACAO, "utf8")));
    for (const arq of [...(await arquivosMigrations()), ...arquivosExtra()]) {
      const texto = limparSql(await readFile(arq, "utf8"));
      conferirPg17(texto);
      await db.unsafe("set role dono_app");
      try {
        await db.unsafe(texto);
      } catch (e) {
        throw new Error(`${basename(arq)}: ${(e as Error).message}`);
      } finally {
        await db.unsafe("reset role");
      }
    }
    const [r] =
      await db`select to_regprocedure('public.consultora_reservar(uuid)') is not null as tem`;
    return { url: url.toString(), temConsultora: Boolean(r?.["tem"]) };
  } finally {
    await db.end();
  }
}

const banco = await montar();

afterAll(async () => {
  if (!banco) return;
  const admin = postgres(URL_PG, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`drop database if exists ${NOME_BANCO} with (force)`);
  } finally {
    await admin.end();
  }
});

describe.skipIf(!banco?.temConsultora)(
  "banco de verdade: a consultora com chamadas ao mesmo tempo",
  { timeout: TEMPO_TESTE },
  () => {
    /** Conexões do servidor (service_role), em paralelo de verdade. */
    function servidor(max: number) {
      return postgres(banco!.url, {
        max,
        onnotice: () => {},
        connection: { options: "-c role=service_role" },
      });
    }
    /** O superusuário (o cenário e a limpeza). */
    function dono() {
      return postgres(banco!.url, { max: 1, onnotice: () => {} });
    }

    async function limpar(sql: postgres.Sql) {
      await sql`delete from public.ia_chamadas where tipo::text = 'consultora'`;
      await sql`delete from public.consultora_perguntas`;
      await sql`delete from public.membros where email like 'corrida%'`;
    }

    async function membros(sql: postgres.Sql, n: number): Promise<string[]> {
      const linhas = await sql`
        insert into public.membros (nome, email, papel)
        select 'Corrida ' || i, 'corrida' || i || '@empresa.exemplo', 'atendente'
          from generate_series(1, ${n}::int) i
        returning id`;
      return linhas.map((l) => l["id"] as string);
    }

    it("60 membros reservam ao mesmo tempo com 30 vagas no dia: 30 entram, 30 esbarram no teto", async () => {
      const su = dono();
      const srv = servidor(30);
      try {
        await limpar(su);
        // 20 já gastas hoje (São Paulo)
        await su`
          insert into public.consultora_perguntas (dia, status, reservada_em, prazo_em, registrada_em, passos, tokens_entrada, tokens_saida)
          select (now() at time zone 'America/Sao_Paulo')::date, 'respondida', now() - interval '1 hour',
                 now() - interval '58 minutes', now() - interval '59 minutes', 1, 1, 1
            from generate_series(1, 20)`;
        const ids = await membros(su, 60);
        const rs = await Promise.all(
          ids.map(
            async (id) => (await srv`select public.consultora_reservar(${id}) as r`)[0]!["r"],
          ),
        );
        const ok = rs.filter((r) => r.ok);
        expect(ok.length).toBe(TETO - 20);
        expect(rs.filter((r) => !r.ok).every((r) => r.motivo === "teto")).toBe(true);
        // cada reserva aceita viu uma contagem diferente: 21..50
        expect(ok.map((r) => r.usadas).sort((a, b) => a - b)).toEqual(
          Array.from({ length: TETO - 20 }, (_, i) => 21 + i),
        );
        const [n] = await su`
          select count(*)::int as n from public.consultora_perguntas
           where dia = (now() at time zone 'America/Sao_Paulo')::date`;
        expect(n!["n"]).toBe(TETO);
      } finally {
        await limpar(su);
        await srv.end();
        await su.end();
      }
    });

    it("o mesmo membro, 10 reservas ao mesmo tempo: uma entra, 9 dão 'ocupada'", async () => {
      const su = dono();
      const srv = servidor(10);
      try {
        await limpar(su);
        const [id] = await membros(su, 1);
        const rs = await Promise.all(
          Array.from(
            { length: 10 },
            async () => (await srv`select public.consultora_reservar(${id!}) as r`)[0]!["r"],
          ),
        );
        expect(rs.filter((r) => r.ok).length).toBe(1);
        expect(rs.filter((r) => !r.ok).map((r) => r.motivo)).toEqual(Array(9).fill("ocupada"));
        const [n] = await su`select count(*)::int as n from public.consultora_perguntas`;
        expect(n!["n"]).toBe(1);
      } finally {
        await limpar(su);
        await srv.end();
        await su.end();
      }
    });

    it("a reserva espera quem segura a trava da instalação e, depois, lê o que ele gravou", async () => {
      const su = dono();
      const srv = servidor(2);
      const segura = postgres(banco!.url, { max: 1, onnotice: () => {} });
      try {
        await limpar(su);
        const [a, b] = await membros(su, 2);
        // 49 gastas: sobra uma vaga
        await su`
          insert into public.consultora_perguntas (dia, status, reservada_em, prazo_em, registrada_em, passos, tokens_entrada, tokens_saida)
          select (now() at time zone 'America/Sao_Paulo')::date, 'falhou', now() - interval '1 hour',
                 now() - interval '58 minutes', now() - interval '59 minutes', 0, 0, 0
            from generate_series(1, ${TETO - 1}::int)`;
        let pidEspera = 0;
        let espera: postgres.PendingQuery<postgres.Row[]> | null = null;
        await segura.begin(async (tx) => {
          await tx`select pg_advisory_xact_lock(hashtextextended(${CHAVE_TRAVA}, 0))`;
          // quem segura a trava grava a última vaga (como uma reserva em andamento)
          await tx`
            insert into public.consultora_perguntas (membro_id, dia, reservada_em, prazo_em)
            values (${a!}, (now() at time zone 'America/Sao_Paulo')::date, now(), now() + interval '2 minutes')`;
          // já começa (sem esperar): ela tem de parar na trava enquanto esta transação está aberta
          espera =
            srv`select pg_backend_pid() as pid, public.consultora_reservar(${b!}) as r`.execute();
          // a outra conexão para na trava
          let parada = false;
          for (let i = 0; i < 100 && !parada; i++) {
            const linhas = await su`
              select pid from pg_stat_activity
               where wait_event_type = 'Lock' and wait_event = 'advisory' and datname = current_database()`;
            if (linhas.length) {
              pidEspera = Number(linhas[0]!["pid"]);
              parada = true;
            } else await new Promise((ok) => setTimeout(ok, 20));
          }
          expect(parada).toBe(true);
        });
        // o commit solta a trava: a reserva segue e lê a vaga gravada
        const [r] = await espera!;
        expect(Number(r!["pid"])).toBe(pidEspera);
        expect(r!["r"].ok).toBe(false);
        expect(r!["r"].motivo).toBe("teto");
      } finally {
        await limpar(su);
        await segura.end();
        await srv.end();
        await su.end();
      }
    });

    it("a reserva que esperou a trava nasce com o relógio de depois da espera: prazo inteiro e o dia da gravação", async () => {
      const su = dono();
      const srv = servidor(1);
      const segura = postgres(banco!.url, { max: 1, onnotice: () => {} });
      try {
        await limpar(su);
        const [id] = await membros(su, 1);
        let espera: postgres.PendingQuery<postgres.Row[]> | null = null;
        let solta = 0;
        await segura.begin(async (tx) => {
          await tx`select pg_advisory_xact_lock(hashtextextended(${CHAVE_TRAVA}, 0))`;
          espera = srv`select public.consultora_reservar(${id!}) as r`.execute();
          let parada = false;
          for (let i = 0; i < 100 && !parada; i++) {
            const linhas = await su`
              select pid from pg_stat_activity
               where wait_event_type = 'Lock' and wait_event = 'advisory' and datname = current_database()`;
            if (linhas.length) parada = true;
            else await new Promise((ok) => setTimeout(ok, 20));
          }
          expect(parada).toBe(true);
          // a espera dura 1,5 s: com o now() (o começo da transação), a reserva nasceria 1,5 s velha
          await tx`select pg_sleep(1.5)`;
          const [c] = await tx`select clock_timestamp() as c`;
          solta = (c!["c"] as Date).getTime();
        });
        const [r] = await espera!;
        const pergunta = r!["r"].pergunta as string;
        const [l] = await su`
          select reservada_em, prazo_em, extract(epoch from (prazo_em - reservada_em))::int as s,
                 dia::text as dia, ((reservada_em at time zone 'America/Sao_Paulo')::date)::text as dia_sp
            from public.consultora_perguntas where id = ${pergunta}`;
        expect((l!["reservada_em"] as Date).getTime()).toBeGreaterThanOrEqual(solta);
        expect(l!["s"]).toBe(120);
        expect(l!["dia"]).toBe(l!["dia_sp"]);
        expect(
          Math.abs(Date.parse(r!["r"].prazo) - (l!["prazo_em"] as Date).getTime()),
        ).toBeLessThan(2);
      } finally {
        await limpar(su);
        await segura.end();
        await srv.end();
        await su.end();
      }
    });

    it("dois registros da mesma reserva ao mesmo tempo: um grava, o outro é repetida; o custo entra uma vez", async () => {
      const su = dono();
      const srv = servidor(2);
      try {
        await limpar(su);
        const [id] = await membros(su, 1);
        const [{ r }] = (await srv`select public.consultora_reservar(${id!}) as r`) as unknown as [
          { r: { pergunta: string } },
        ];
        const chamadas = [1, 2].map((passo) => ({
          provedor: "anthropic",
          modelo: "claude-haiku-teste",
          passo,
          tokens_entrada: 100,
          tokens_saida: 10,
          custo_usd: 0.01,
          custo_origem: "tabela",
        }));
        const vs = await Promise.all(
          [0, 1].map(
            async () =>
              (
                await srv`select public.consultora_registrar(${r.pergunta}, 'respondida', ${srv.json(chamadas)}) as v`
              )[0]!["v"],
          ),
        );
        expect(vs.map((v) => v.repetida).sort()).toEqual([false, true]);
        const [n] =
          await su`select count(*)::int as n from public.ia_chamadas where tipo::text = 'consultora'`;
        expect(n!["n"]).toBe(2);
      } finally {
        await limpar(su);
        await srv.end();
        await su.end();
      }
    });
  },
);
