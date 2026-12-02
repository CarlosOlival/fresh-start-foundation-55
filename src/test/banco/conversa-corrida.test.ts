// @vitest-environment node
// Os deadlocks da mesma conversa (spec): a entrada do lead e a mensagem da
// equipe ao mesmo tempo, e a concluir_rodada com a mensagem da equipe. Os dois já existiam antes do
// modo teste (spec, seção 9) e o PostgreSQL desfazia um dos lados com 40P01.
// O PGlite tem uma sessão só e não os reproduz: este arquivo roda num PostgreSQL de verdade, só
// quando NINA_PG_URL aponta para um servidor descartável (como o modo-teste-corrida.test.ts). Sem
// ela, pula.
//
//   docker run --rm -d --name nina-conversa-corrida -e POSTGRES_PASSWORD=x \
//     -p 127.0.0.1:55441:5432 postgres:17-alpine
//   NINA_PG_URL=postgres://postgres:x@127.0.0.1:55441/postgres \
//     npx vitest run src/test/banco/conversa-corrida.test.ts
//
// Cria um banco novo com a imitação do Supabase, a base, as migrations ainda sem cópia e
// NINA_SQL_EXTRA (como o montar.ts faz no PGlite), e o apaga no fim.
import { randomUUID } from "node:crypto";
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
} from "./montar";

const URL_PG = process.env["NINA_PG_URL"] ?? "";
const NOME_BANCO = `nina_conversa_${process.pid}_${Date.now()}`;
/** Rodadas de cada corrida (NINA_CORRIDA_RODADAS muda, para medir). */
const RODADAS = Number(process.env["NINA_CORRIDA_RODADAS"] ?? 40);

/** A imitação com os papéis criados só se faltarem (eles valem para o servidor inteiro). */
function imitacaoIdempotente(texto: string): string {
  return texto.replace(
    /^create role ([a-z_]+) ([^;]*);/gm,
    (_m, nome: string, resto: string) =>
      `do $r$ begin if not exists (select 1 from pg_catalog.pg_roles where rolname = '${nome}') then create role ${nome} ${resto}; end if; end $r$;`,
  );
}

async function montar(): Promise<string | null> {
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
  } finally {
    await db.end();
  }
  return url.toString();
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

describe.skipIf(!banco)("banco de verdade: as travas da mesma conversa", { timeout: 180_000 }, () => {
  let seq = 0;
  const abertas: postgres.Sql[] = [];

  /** Uma conexão nova: como service_role, ou, sem papel, como o superusuário. */
  function conectar(comoServidor = true) {
    const sql = postgres(banco!, {
      max: 1,
      onnotice: () => {},
      ...(comoServidor ? { connection: { options: "-c role=service_role" } } : {}),
    });
    abertas.push(sql);
    return sql;
  }

  afterAll(async () => {
    await Promise.all(abertas.map((s) => s.end({ timeout: 1 })));
  });

  const fone = () => {
    seq += 1;
    return `55119${84000000 + seq + Math.floor(Math.random() * 100000) * 100}`;
  };

  /** A conexão da Meta, o onboarding concluído e um atendente (o id do usuário e o do membro). */
  async function preparar(su: postgres.Sql) {
    const [cx] = await su`select id from public.conexoes where ativa limit 1`;
    let conexao = cx?.["id"] as string | undefined;
    if (!conexao) {
      const [n] = await su`
        insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em)
        values ('meta', 'Corrida', ${`corrida-${randomUUID()}`}, true, 'conectada',
                now() - interval '1 day')
        returning id`;
      conexao = n!["id"] as string;
    }
    await su`update public.configuracao set onboarding_concluido_em = now() - interval '1 day'`;
    // a 1ª conta do banco vira admin sozinha (e não pode deixar de ser a última)
    const [adm] = await su`select user_id from public.membros where papel = 'admin' and ativo limit 1`;
    let admin = adm?.["user_id"] as string | undefined;
    if (!admin) {
      const emailAdm = `admin-${randomUUID()}@empresa.exemplo`;
      const [ua] = await su`
        insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
        values (${emailAdm}, '{"nome": "Admin"}'::jsonb, now()) returning id`;
      admin = ua!["id"] as string;
      await su`
        insert into public.membros (user_id, nome, email, papel)
        values (${admin}, 'Admin', ${emailAdm}, 'admin')
        on conflict (user_id) do update set papel = 'admin', ativo = true`;
    }
    seq += 1;
    const email = `atendente-${seq}-${randomUUID()}@empresa.exemplo`;
    const [u] = await su`
      insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
      values (${email}, '{"nome": "Atendente"}'::jsonb, now()) returning id`;
    const uid = u!["id"] as string;
    const [m] = await su`
      insert into public.membros (user_id, nome, email, papel)
      values (${uid}, 'Atendente', ${email}, 'atendente')
      on conflict (user_id) do update set papel = 'atendente', ativo = true
      returning id`;
    return { cx: conexao, uid, membro: m!["id"] as string, admin };
  }

  /** Liga ou desliga o modo teste como o admin logado. */
  function modoTeste(sql: postgres.Sql, admin: string, ligado: boolean) {
    return sql.begin(async (tx) => {
      const claims = JSON.stringify({ role: "authenticated", sub: admin, aud: "authenticated" });
      await tx`select set_config('request.jwt.claim.sub', ${admin}, true),
                      set_config('request.jwt.claims', ${claims}, true)`;
      await tx`set local role authenticated`;
      return tx`select public.modo_teste_definir(${ligado})`;
    });
  }

  /** A entrada do lead pelo webhook (a registrar_entrada, como o servidor). */
  async function entrada(sv: postgres.Sql, cx: string, tel: string) {
    seq += 1;
    const [r] = await sv`
      select * from public.registrar_entrada(${cx}, ${sv.json([{ tipo: "telefone", valor: tel }])},
                                             'Lead', ${sv.json({
                                               id_externo: `w-conv-${seq}-${randomUUID()}`,
                                               tipo: "texto",
                                               texto: "oi",
                                               momento: new Date().toISOString(),
                                             })})`;
    return r!["conversa_id"] as string;
  }

  /** A mensagem da equipe pela tela: o INSERT direto, como o atendente logado (RLS). */
  function equipe(sql: postgres.Sql, uid: string, membro: string, cx: string, conversa: string) {
    return sql.begin(async (tx) => {
      const claims = JSON.stringify({ role: "authenticated", sub: uid, aud: "authenticated" });
      await tx`select set_config('request.jwt.claim.sub', ${uid}, true),
                      set_config('request.jwt.claims', ${claims}, true)`;
      await tx`set local role authenticated`;
      return tx`
        insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, autor_membro_id)
        values (${conversa}, ${cx}, 'saida', 'humano_tela', 'texto', 'Oi, aqui é a equipe', 'na_fila', ${membro})`;
    });
  }

  /** Uma transação que fica aberta até liberar(): devolve a promessa do fim, o dentro e o liberar. */
  function segurar(sql: postgres.Sql, fn: (tx: postgres.TransactionSql) => Promise<unknown>) {
    let liberar!: () => void;
    const solto = new Promise<void>((ok) => (liberar = ok));
    let dentroOk!: () => void;
    const dentro = new Promise<void>((ok) => (dentroOk = ok));
    const fim = sql.begin(async (tx) => {
      await fn(tx);
      dentroOk();
      await solto;
    });
    return { fim, dentro, liberar };
  }

  const deadlocks = (fins: PromiseSettledResult<unknown>[]) =>
    fins.filter((f) => f.status === "rejected" && (f.reason as { code?: string }).code === "40P01")
      .length;

  const outrosErros = (fins: PromiseSettledResult<unknown>[]) =>
    fins
      .filter((f) => f.status === "rejected" && (f.reason as { code?: string }).code !== "40P01")
      .map((f) => (f as PromiseRejectedResult).reason as Error)
      .map((e) => e.message);

  /**
   * A entrada do lead e a mensagem da equipe na mesma conversa. Cada variante põe a conversa num
   * estado que leva um gatilho da mesma transação a pedir a conversa de novo depois da inserção.
   */
  const variantes: [string, "simples" | "bolha_na_fila" | "fora_do_teste"][] = [
    ["na conversa comum (o gatilho mensagens_apos_inserir)", "simples"],
    [
      "com uma bolha da Ciranda na fila como a última da conversa (a equipe a cancela e o gatilho mensagens_apos_atualizar refaz a prévia)",
      "bolha_na_fila",
    ],
    [
      "com o modo teste ligado e o lead fora da lista (o gatilho mensagens_sem_resposta chama a modo_teste_registrar_entradas)",
      "fora_do_teste",
    ],
  ];

  it.each(variantes)(
    "a entrada do lead e a mensagem da equipe ao mesmo tempo, %s: nenhum deadlock (as duas seguram a conversa pela chave estrangeira antes de o gatilho pedir a conversa)",
    async (_nome, variante) => {
      const su = conectar(false);
      const { cx, uid, membro, admin } = await preparar(su);
      const lead = conectar();
      const tela = conectar(false);
      const seguro = conectar(false);
      await modoTeste(su, admin, variante === "fora_do_teste");
      let total = 0;
      const erros: string[] = [];
      try {
        for (let i = 0; i < RODADAS; i++) {
          const tel = fone();
          const conversa = await entrada(lead, cx, tel);
          if (variante === "bolha_na_fila") {
            // a Ciranda respondeu e a bolha dela ainda está na fila (a última da conversa)
            await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${conversa}`;
            const rs = await lead`select * from public.pegar_rodadas(50)`;
            const rodada = rs.find((r) => r["conversa_id"] === conversa)?.["id"] as string;
            await lead`select public.concluir_rodada(${rodada}, ${lead.json([{ texto: "Oi, aqui é a Ciranda" }])}, '[]'::jsonb, 1)`;
          }
          // uma terceira transação segura a conversa: as duas chegam juntas e saem juntas da fila,
          // com a chave estrangeira de cada uma já pedida
          const trava = segurar(seguro, (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`);
          await trava.dentro;
          const a = entrada(lead, cx, tel);
          const b = equipe(tela, uid, membro, cx, conversa);
          await new Promise((ok) => setTimeout(ok, 30));
          trava.liberar();
          await trava.fim;
          const fins = await Promise.allSettled([a, b]);
          total += deadlocks(fins);
          erros.push(...outrosErros(fins));
        }
      } finally {
        await modoTeste(su, admin, false);
      }
      expect(erros).toEqual([]);
      expect(total).toBe(0);
    },
  );

  /** Quem termina a rodada pelo worker: cada uma travava a rodada e depois a conversa. */
  const terminam: [string, (w: postgres.Sql, rodada: string) => Promise<unknown>][] = [
    [
      "concluir_rodada",
      (w, rodada) =>
        w`select public.concluir_rodada(${rodada}, ${w.json([{ texto: "Oi!" }])}, '[]'::jsonb, 1)`,
    ],
    ["falhar_rodada", (w, rodada) => w`select public.falhar_rodada(${rodada}, 'erro_provedor', false)`],
    ["nina_passar_para_humano", (w, rodada) => w`select public.nina_passar_para_humano(${rodada})`],
  ];

  it.each(terminam)(
    "a %s e a mensagem da equipe na mesma conversa, ao mesmo tempo: nenhum deadlock (a rodada travava a rodada e depois a conversa; a mensagem trava a conversa e depois cancela a rodada)",
    async (_nome, terminar) => {
      const su = conectar(false);
      const { cx, uid, membro } = await preparar(su);
      const lead = conectar();
      const worker = conectar();
      const tela = conectar(false);
      const seguro = conectar(false);
      let total = 0;
      const erros: string[] = [];
      for (let i = 0; i < RODADAS; i++) {
        const conversa = await entrada(lead, cx, fone());
        await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${conversa}`;
        const rs = await worker`select * from public.pegar_rodadas(50)`;
        const rodada = rs.find((r) => r["conversa_id"] === conversa)?.["id"] as string | undefined;
        expect(rodada).toBeTruthy();
        const trava = segurar(seguro, (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`);
        await trava.dentro;
        const a = terminar(worker, rodada!);
        await new Promise((ok) => setTimeout(ok, 15));
        const b = equipe(tela, uid, membro, cx, conversa);
        await new Promise((ok) => setTimeout(ok, 30));
        trava.liberar();
        await trava.fim;
        const fins = await Promise.allSettled([a, b]);
        total += deadlocks(fins);
        // a rodada cancelada pela equipe antes de terminar é regra de negócio, não erro
        erros.push(...outrosErros(fins).filter((m) => m !== "rodada_nao_rodando"));
      }
      expect(erros).toEqual([]);
      expect(total).toBe(0);
    },
  );

  it("a limpeza das rodadas presas (pegar_rodadas) e o worker terminando a mesma rodada presa, ao mesmo tempo: nenhum deadlock (a limpeza segura a rodada e pega a conversa sem esperar)", async () => {
    const su = conectar(false);
    const { cx } = await preparar(su);
    const lead = conectar();
    const worker = conectar();
    const limpeza = conectar();
    const seguro = conectar(false);
    let total = 0;
    const erros: string[] = [];
    for (let i = 0; i < RODADAS; i++) {
      const conversa = await entrada(lead, cx, fone());
      await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${conversa}`;
      const rs = await worker`select * from public.pegar_rodadas(50)`;
      const rodada = rs.find((r) => r["conversa_id"] === conversa)?.["id"] as string | undefined;
      expect(rodada).toBeTruthy();
      // a rodada ficou presa (rodando há mais de 5 minutos)
      await su`update public.rodadas set iniciada_em = now() - interval '6 minutes' where id = ${rodada!}`;
      // uma terceira transação segura a conversa: o worker fica na fila dela, e a limpeza trava a
      // rodada presa antes de chegar a ela (a falhar_rodada)
      const trava = segurar(seguro, (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`);
      await trava.dentro;
      const a = worker`select public.concluir_rodada(${rodada!}, ${worker.json([{ texto: "Oi!" }])}, '[]'::jsonb, 1)`;
      await new Promise((ok) => setTimeout(ok, 15));
      const b = limpeza`select count(*) from public.pegar_rodadas(0)`;
      await new Promise((ok) => setTimeout(ok, 30));
      trava.liberar();
      await trava.fim;
      const fins = await Promise.allSettled([a, b]);
      total += deadlocks(fins);
      // a presa que a limpeza falhou antes de o worker terminar é regra de negócio, não erro
      erros.push(...outrosErros(fins).filter((m) => m !== "rodada_nao_rodando"));
      // a presa não fica rodando: o worker a terminou ou a limpeza a falhou (agora ou na passada seguinte)
      await limpeza`select count(*) from public.pegar_rodadas(0)`;
      const [st] = await su`select status from public.rodadas where id = ${rodada!}`;
      expect(st?.["status"]).not.toBe("rodando");
    }
    expect(erros).toEqual([]);
    expect(total).toBe(0);
  });

  it("a limpeza das presas com a conversa ocupada deixa a presa para a passada seguinte, e a passada seguinte a falha sozinha (sem o worker)", async () => {
    const su = conectar(false);
    const { cx } = await preparar(su);
    const lead = conectar();
    const limpeza = conectar();
    const seguro = conectar(false);
    const conversa = await entrada(lead, cx, fone());
    await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${conversa}`;
    const rs = await limpeza`select * from public.pegar_rodadas(50)`;
    const rodada = rs.find((r) => r["conversa_id"] === conversa)?.["id"] as string;
    await su`update public.rodadas set iniciada_em = now() - interval '6 minutes' where id = ${rodada}`;
    // a conversa ocupada: a limpeza não espera e não falha a presa
    const trava = segurar(seguro, (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`);
    await trava.dentro;
    await limpeza`select count(*) from public.pegar_rodadas(0)`;
    const [antes] = await su`select status from public.rodadas where id = ${rodada}`;
    expect(antes?.["status"]).toBe("rodando");
    trava.liberar();
    await trava.fim;
    // a passada seguinte, com a conversa livre, falha a presa
    await limpeza`select count(*) from public.pegar_rodadas(0)`;
    const [depois] = await su`select status, motivo from public.rodadas where id = ${rodada}`;
    expect([depois?.["status"], depois?.["motivo"]]).toEqual(["falhou", "erro_provedor"]);
  });
});
