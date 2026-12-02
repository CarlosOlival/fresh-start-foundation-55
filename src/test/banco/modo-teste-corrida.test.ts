// @vitest-environment node
// As corridas do modo teste (spec, seção 2, "A trava do modo teste"): a troca de
// estado (ligar, desligar, incluir, tirar) com a trava consultiva exclusiva, e quem produz uma bolha
// da Ciranda na fila ou decide uma saída automática com a compartilhada, da mesma chave. A troca espera
// quem está no meio, e quem vem depois vê o estado novo.
// O PGlite tem uma sessão só e não as reproduz: este arquivo roda num PostgreSQL de verdade, só
// quando NINA_PG_URL aponta para um servidor descartável (como o permissao-corrida.test.ts). Sem ela,
// ou sem os envios do modo teste, pula (os 1 a 3 e o 3b vêm da base; as 5 partes do 4º, de
// NINA_SQL_EXTRA).
//
//   docker run --rm -d --name nina-modoteste-corrida -e POSTGRES_PASSWORD=x \
//     -p 127.0.0.1:55433:5432 postgres:17-alpine
//   NINA_PG_URL=postgres://postgres:x@127.0.0.1:55433/postgres \
//     NINA_SQL_EXTRA=<4 parte 1>,...,<4 parte 5> npx vitest run src/test/banco/modo-teste-corrida.test.ts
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
  TEMPO_TESTE,
} from "./montar";

const URL_PG = process.env["NINA_PG_URL"] ?? "";
const NOME_BANCO = `nina_modoteste_${process.pid}_${Date.now()}`;

/** A imitação com os papéis criados só se faltarem (eles valem para o servidor inteiro). */
function imitacaoIdempotente(texto: string): string {
  return texto.replace(
    /^create role ([a-z_]+) ([^;]*);/gm,
    (_m, nome: string, resto: string) =>
      `do $r$ begin if not exists (select 1 from pg_catalog.pg_roles where rolname = '${nome}') then create role ${nome} ${resto}; end if; end $r$;`,
  );
}

async function montar(): Promise<{ url: string; temModoTeste: boolean } | null> {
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
    // os 4 envios: o gatilho mensagens_sem_resposta (4º) e a troca de estado com a trava
    // exclusiva (3º)
    const [r] = await db`
      select exists (select 1 from pg_catalog.pg_trigger
                      where tgname = 'mensagens_sem_resposta' and not tgisinternal)
         and coalesce((select p.prosrc like '%pg_advisory_xact_lock(%' from pg_catalog.pg_proc p
                        where p.oid = to_regprocedure('public.modo_teste_fechar()')), false) as tem`;
    return { url: url.toString(), temModoTeste: Boolean(r?.["tem"]) };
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

describe.skipIf(!banco?.temModoTeste)(
  "banco de verdade: a trava do modo teste (a troca de estado e quem produz ou decide)",
  { timeout: TEMPO_TESTE },
  () => {
    let seq = 0;
    const abertas: postgres.Sql[] = [];

    /** Uma conexão nova: como service_role, ou, sem papel, como o superusuário. */
    function conectar(comoServidor = true) {
      const sql = postgres(banco!.url, {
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
      return `55119${83000000 + seq + Math.floor(Math.random() * 100000) * 100}`;
    };

    /** Admin (a 1ª conta do banco, ou uma nova admin), a conexão da Meta e o onboarding. */
    async function preparar(su: postgres.Sql) {
      seq += 1;
      const email = `admin-${seq}-${randomUUID()}@empresa.exemplo`;
      const [u] = await su`
        insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
        values (${email}, '{"nome": "Admin"}'::jsonb, now()) returning id`;
      const uid = u!["id"] as string;
      await su`
        insert into public.membros (user_id, nome, email, papel)
        values (${uid}, 'Admin', ${email}, 'admin')
        on conflict (user_id) do update set papel = 'admin', ativo = true`;
      const [cx] = await su`select id from public.conexoes where ativa limit 1`;
      let conexao = cx?.["id"] as string | undefined;
      if (!conexao) {
        const [n] = await su`
          insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em, parametros)
          values ('meta', 'Corrida', ${`corrida-${randomUUID()}`}, true, 'conectada',
                  now() - interval '1 day', '{"ligacoes": {"situacao": "ativa"}}'::jsonb)
          returning id`;
        conexao = n!["id"] as string;
      }
      await su`update public.configuracao set onboarding_concluido_em = now() - interval '1 day',
                                              ligacoes_simultaneas = 200, ligacoes_por_dia = 10000`;
      return { uid, cx: conexao };
    }

    /** Uma chamada como o admin logado (authenticated, com o claim), numa transação. */
    function comoAdmin<T>(
      sql: postgres.Sql,
      uid: string,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) {
      return sql.begin(async (tx) => {
        const claims = JSON.stringify({ role: "authenticated", sub: uid, aud: "authenticated" });
        await tx`select set_config('request.jwt.claim.sub', ${uid}, true),
                        set_config('request.jwt.claims', ${claims}, true)`;
        await tx`set local role authenticated`;
        return fn(tx);
      });
    }

    const definir = (sql: postgres.Sql, uid: string, ligado: boolean) =>
      comoAdmin(sql, uid, (tx) => tx`select public.modo_teste_definir(${ligado})`);

    async function entrada(sv: postgres.Sql, cx: string, tel: string) {
      seq += 1;
      const [r] = await sv`
        select * from public.registrar_entrada(${cx}, ${sv.json([{ tipo: "telefone", valor: tel }])},
                                               'Lead', ${sv.json({
                                                 id_externo: `w-corrida-${seq}-${randomUUID()}`,
                                                 tipo: "texto",
                                                 texto: "oi",
                                                 momento: new Date().toISOString(),
                                               })})`;
      return { conversa: r!["conversa_id"] as string, mensagem: r!["mensagem_id"] as string };
    }

    /** A registrar_entrada do webhook com outros identificadores ou campos (a edição, o apagamento). */
    async function entradaIds(
      sv: postgres.Sql,
      cx: string,
      ids: { tipo: string; valor: string }[],
      msg: Record<string, unknown> = {},
    ) {
      seq += 1;
      const [r] = await sv`
        select * from public.registrar_entrada(${cx}, ${sv.json(ids)}, 'Lead', ${sv.json({
          id_externo: `w-corrida-${seq}-${randomUUID()}`,
          tipo: "texto",
          texto: "oi",
          momento: new Date().toISOString(),
          ...msg,
        } as postgres.JSONValue)})`;
      return {
        conversa: r?.["conversa_id"] as string | null,
        mensagem: r?.["mensagem_id"] as string | null,
      };
    }

    const bsuid = () => {
      seq += 1;
      return `BR.Corrida${seq}x${randomUUID().slice(0, 8)}`;
    };

    /** O código do erro de cada promessa terminada ("ok" quando cumpriu). */
    const codigos = (fins: PromiseSettledResult<unknown>[]) =>
      fins.map((f) =>
        f.status === "fulfilled"
          ? "ok"
          : `${(f.reason as { code?: string }).code ?? ""} ${(f.reason as Error).message}`.trim(),
      );

    async function pidDe(sql: postgres.Sql) {
      const [r] = await sql`select pg_backend_pid() as pid`;
      return Number(r!["pid"]);
    }

    /**
     * A outra conexão para numa trava ("esperando") ou termina sem parar ("terminou"). A trava
     * consultiva aparece em pg_stat_activity como wait_event_type 'Lock', wait_event 'advisory'.
     */
    async function esperouOuTerminou(su: postgres.Sql, pid: number, chamada: Promise<unknown>) {
      let fim = false;
      void chamada.then(
        () => (fim = true),
        () => (fim = true),
      );
      for (let i = 0; i < 150; i++) {
        if (fim) return "terminou";
        const [r] =
          await su`select wait_event_type, wait_event from pg_stat_activity where pid = ${pid}`;
        if (r?.["wait_event_type"] === "Lock") return `esperando:${String(r["wait_event"])}`;
        await new Promise((ok) => setTimeout(ok, 20));
      }
      return "nada";
    }

    /** Uma transação que fica aberta até liberar(): devolve a promessa do fim e o liberar. */
    function segurar<T>(sql: postgres.Sql, fn: (tx: postgres.TransactionSql) => Promise<T>) {
      let liberar!: () => void;
      const solta = new Promise<void>((ok) => (liberar = ok));
      let pronto!: () => void;
      const dentro = new Promise<void>((ok) => (pronto = ok));
      const fim = sql.begin(async (tx) => {
        const r = await fn(tx);
        pronto();
        await solta;
        return r;
      });
      // a falha antes de entrar também solta quem espera o "dentro"
      void fim.catch(() => pronto());
      return { fim, liberar, dentro };
    }

    async function bolhasDe(su: postgres.Sql, conversa: string) {
      return su`select status::text as status, erro from public.mensagens
                 where conversa_id = ${conversa} and direcao = 'saida' and origem = 'nina'
                 order by criado_em, ordem`;
    }

    it("S3: o aviso de ligação enfileirado no meio do desligar não sai depois (o desligar espera o produtor e o cancela)", async () => {
      const su = conectar(false);
      const a = conectar();
      const b = conectar(false);
      const { uid, cx } = await preparar(su);
      const tel = fone();
      await definir(su, uid, false);
      // a ligação começa com o modo desligado e não completa
      const ext = `conv_corrida_${randomUUID()}`;
      const [l] = await a`
        select * from public.ligacao_iniciar(${cx}, ${a.json([{ tipo: "telefone", valor: tel }])},
                                             'Lead', ${ext}, null, 'entrada', now(), true)`;
      expect(l!["permitida"]).toBe(true);
      await a`select * from public.ligacao_encerrar(${ext}, 'nao_completada', now(), null,
                                                    'nao_atendida', null, '[]'::jsonb, null)`;
      // o modo liga (o contato fica fora); o worker vai avisar a falha
      await definir(su, uid, true);
      const prod = segurar(
        a,
        (tx) =>
          tx`select public.ligacao_avisar_falha(${l!["ligacao_id"]}, 'Tentei te ligar, mas caiu.') as id`,
      );
      await prod.dentro;
      // o desligar espera o produtor
      const pidB = await pidDe(b);
      const desligar = definir(b, uid, false);
      const estado = await esperouOuTerminou(su, pidB, desligar);
      prod.liberar();
      const [[aviso]] = await Promise.all([prod.fim, desligar]);
      expect(estado).toBe("esperando:advisory");
      // e a troca viu a bolha dele: cancelada, com o motivo; a fila não a manda
      const [m] =
        await su`select status::text as status, erro from public.mensagens where id = ${aviso!["id"]}`;
      expect([m!["status"], m!["erro"]]).toEqual(["cancelada", "fora_do_teste"]);
      const saem = await a`select id from public.pegar_envios(50)`;
      expect(saem.map((x) => x["id"])).not.toContain(aviso!["id"]);
    });

    it("S3: a resposta gravada no meio do tirar o testador é cortada pela própria troca (a troca espera a rodada travada)", async () => {
      const su = conectar(false);
      const a = conectar();
      const b = conectar(false);
      const { uid, cx } = await preparar(su);
      const tel = fone();
      const [incluida] = await comoAdmin(
        su,
        uid,
        (tx) => tx`select public.numero_teste_incluir(${tel}, null) as r`,
      );
      const linha = incluida!["r"] as string;
      await definir(su, uid, true);
      const e = await entrada(a, cx, tel);
      await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${e.conversa}`;
      const rs = await a`select * from public.pegar_rodadas(50)`;
      const rodada = rs.find((r) => r["conversa_id"] === e.conversa)!["id"] as string;
      // o worker grava a resposta (a transação fica aberta)
      const prod = segurar(
        a,
        (tx) =>
          tx`select public.concluir_rodada(${rodada}, ${tx.json([{ texto: "Oi!" }])}, '[]'::jsonb, 1)`,
      );
      await prod.dentro;
      const pidB = await pidDe(b);
      const tirar = comoAdmin(b, uid, (tx) => tx`select public.numero_teste_remover(${linha})`);
      const estado = await esperouOuTerminou(su, pidB, tirar);
      prod.liberar();
      await Promise.all([prod.fim, tirar]);
      // a troca espera a concluir_rodada: pela linha da rodada, que ela trava antes de gravar a
      // resposta, ou, com o nina_conversa_travas_2 (spec), pela trava
      // compartilhada do modo teste, que ela pega antes de qualquer linha
      const [cr] = await su`
        select p.prosrc like '%pg_advisory_xact_lock_shared%' as compartilhada from pg_catalog.pg_proc p
         where p.oid = to_regprocedure('public.concluir_rodada(uuid, jsonb, jsonb, integer)')`;
      expect(estado).toBe(cr?.["compartilhada"] ? "esperando:advisory" : "esperando:transactionid");
      // logo depois da troca, sem passada nenhuma da fila: cortada
      const bs = await bolhasDe(su, e.conversa);
      expect(bs.map((x) => [x["status"], x["erro"]])).toEqual([["cancelada", "fora_do_teste"]]);
    });

    it("S1: ligar o modo espera a fila que está no meio (o modo dela não muda até ela terminar)", async () => {
      const su = conectar(false);
      const a = conectar();
      const b = conectar(false);
      const { uid } = await preparar(su);
      await definir(su, uid, false);
      const fila = segurar(a, (tx) => tx`select id from public.pegar_envios(0)`);
      await fila.dentro;
      const pidB = await pidDe(b);
      const ligar = definir(b, uid, true);
      const estado = await esperouOuTerminou(su, pidB, ligar);
      fila.liberar();
      await Promise.all([fila.fim, ligar]);
      expect(estado).toBe("esperando:advisory");
      await definir(su, uid, false);
    });

    it("S1: a fila que chega no meio do ligar espera a troca e vê o modo ligado (a bolha de quem está fora não sai)", async () => {
      const su = conectar(false);
      const a = conectar();
      const b = conectar(false);
      const { uid, cx } = await preparar(su);
      await definir(su, uid, false);
      const e = await entrada(a, cx, fone());
      // uma bolha da Ciranda na fila do contato (que vai ficar fora)
      const [rod] = await su`
        insert into public.rodadas (conversa_id, status, passos, iniciada_em, terminada_em)
        values (${e.conversa}, 'concluida', 1, now(), now()) returning id`;
      const [bolha] = await su`
        insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, rodada_id, enviar_apos)
        values (${e.conversa}, ${cx}, 'saida', 'nina', 'texto', 'Oi', 'na_fila', ${rod!["id"]}, now() - interval '1 second')
        returning id`;
      const ligar = segurar(b, async (tx) => {
        const claims = JSON.stringify({ role: "authenticated", sub: uid, aud: "authenticated" });
        await tx`select set_config('request.jwt.claim.sub', ${uid}, true),
                        set_config('request.jwt.claims', ${claims}, true)`;
        await tx`set local role authenticated`;
        return tx`select public.modo_teste_definir(true)`;
      });
      await ligar.dentro;
      const pidA = await pidDe(a);
      const fila = a`select id from public.pegar_envios(50)`;
      const estado = await esperouOuTerminou(su, pidA, fila);
      ligar.liberar();
      const [saem] = await Promise.all([fila, ligar.fim]);
      expect(estado).toBe("esperando:advisory");
      expect(saem.map((x) => x["id"])).not.toContain(bolha!["id"]);
      const [m] =
        await su`select status::text as status, erro from public.mensagens where id = ${bolha!["id"]}`;
      expect([m!["status"], m!["erro"]]).toEqual(["cancelada", "fora_do_teste"]);
      await definir(su, uid, false);
    });

    it("S1: a pegar_rodadas e os inícios de ligação e de permissão que chegam no meio do ligar esperam a troca e veem o modo ligado", async () => {
      const su = conectar(false);
      const b = conectar(false);
      const c1 = conectar();
      const c2 = conectar();
      const c3 = conectar();
      const { uid, cx } = await preparar(su);
      await definir(su, uid, false);
      const tel = fone();
      const e = await entrada(c1, cx, tel);
      const ligar = segurar(b, async (tx) => {
        const claims = JSON.stringify({ role: "authenticated", sub: uid, aud: "authenticated" });
        await tx`select set_config('request.jwt.claim.sub', ${uid}, true),
                        set_config('request.jwt.claims', ${claims}, true)`;
        await tx`set local role authenticated`;
        return tx`select public.modo_teste_definir(true)`;
      });
      await ligar.dentro;
      const [p1, p2, p3] = [await pidDe(c1), await pidDe(c2), await pidDe(c3)];
      const rodadas = c1`select conversa_id from public.pegar_rodadas(10)`;
      const saida = c2`select * from public.ligacao_iniciar_saida(${e.conversa}, null, now(), null)`;
      const reserva = c3`select public.ligacao_permissao_registrar_destino(${e.conversa}, ${cx},
                           ${`reserva:${randomUUID()}`}, null, 'Podemos ligar?', now(), ${tel}) as id`;
      void reserva.catch(() => undefined);
      const estados = await Promise.all([
        esperouOuTerminou(su, p1, rodadas),
        esperouOuTerminou(su, p2, saida),
        esperouOuTerminou(su, p3, reserva),
      ]);
      ligar.liberar();
      await ligar.fim;
      expect(estados).toEqual(["esperando:advisory", "esperando:advisory", "esperando:advisory"]);
      expect((await rodadas).map((r) => r["conversa_id"])).not.toContain(e.conversa);
      const [r2] = await saida;
      expect([r2!["permitida"], r2!["motivo"]]).toEqual([false, "fora_do_teste"]);
      await expect(reserva).rejects.toThrow("fora_do_teste");
      await definir(su, uid, false);
    });

    /** Uma chamada como um membro logado (authenticated, com o claim), numa transação. */
    function comoMembro<T>(
      sql: postgres.Sql,
      uid: string,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) {
      return comoAdmin(sql, uid, fn);
    }

    /** Uma chamada como o dono das funções (como o pg_cron roda o relógio), numa transação. */
    function comoDono<T>(sql: postgres.Sql, fn: (tx: postgres.TransactionSql) => Promise<T>) {
      return sql.begin(async (tx) => {
        await tx`set local role dono_app`;
        return fn(tx);
      });
    }

    /** Um membro atendente novo: o id do usuário e o do membro. */
    async function atendente(su: postgres.Sql) {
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
      return { uid, membro: m!["id"] as string };
    }

    /** Liga uma transação que segura o modo teste ligado (a trava exclusiva) até liberar(). */
    function segurarLigar(b: postgres.Sql, uid: string) {
      return segurar(b, async (tx) => {
        const claims = JSON.stringify({ role: "authenticated", sub: uid, aud: "authenticated" });
        await tx`select set_config('request.jwt.claim.sub', ${uid}, true),
                        set_config('request.jwt.claims', ${claims}, true)`;
        await tx`set local role authenticated`;
        return tx`select public.modo_teste_definir(true)`;
      });
    }

    it("S14: toda função que trava linhas da troca de estado espera a troca pela trava compartilhada, antes de travar a conversa ou a rodada", async () => {
      const su = conectar(false);
      const b = conectar(false);
      const { uid, cx } = await preparar(su);
      await definir(su, uid, false);
      const at = await atendente(su);
      const outro = await atendente(su);
      const sv = conectar();
      const [t1, t2, t3] = [fone(), fone(), fone()];
      await comoAdmin(su, uid, (tx) => tx`select public.numero_teste_incluir(${t1}, null)`);
      // X: na lista, com a rodada rodando; Y: fora, com a Ciranda; Z: uma ligação em curso
      const x = await entrada(sv, cx, t1);
      await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${x.conversa}`;
      const rs = await sv`select * from public.pegar_rodadas(50)`;
      const rodada = rs.find((r) => r["conversa_id"] === x.conversa)!["id"] as string;
      const y = await entrada(sv, cx, t2);
      const ext = `conv_s14_${randomUUID()}`;
      const [lig] = await sv`
        select * from public.ligacao_iniciar(${cx}, ${sv.json([{ tipo: "telefone", valor: t3 }])},
                                             'Lead', ${ext}, null, 'entrada', now(), true)`;
      // a troca segura o modo ligado
      const ligar = segurarLigar(b, uid);
      await ligar.dentro;
      const chamadas: [string, (sql: postgres.Sql) => Promise<unknown>][] = [
        [
          "assumir_conversa",
          (c) => comoMembro(c, at.uid, (tx) => tx`select public.assumir_conversa(${y.conversa})`),
        ],
        [
          "devolver_para_nina",
          (c) => comoMembro(c, at.uid, (tx) => tx`select public.devolver_para_nina(${x.conversa})`),
        ],
        [
          "nina_marcar_retorno",
          (c) =>
            c`select public.nina_marcar_retorno(${rodada}, current_date + 1, '09:00', 'Retomar')`,
        ],
        [
          "nina_cancelar_retorno",
          (c) => c`select public.nina_cancelar_retorno(${rodada}, 'Desistiu')`,
        ],
        [
          "relogio_retornos (varredura)",
          (c) => comoDono(c, (tx) => tx`select public.relogio_retornos()`),
        ],
        [
          "registrar_saida_celular",
          (c) =>
            c`select public.registrar_saida_celular(${cx}, ${c.json([{ tipo: "telefone", valor: t2 }])},
                                                  ${c.json({ id_externo: `cel-${randomUUID()}`, tipo: "texto", texto: "Oi, aqui é a equipe", momento: new Date().toISOString() })})`,
        ],
        [
          "mensagem da equipe pela tela",
          (c) =>
            comoMembro(
              c,
              at.uid,
              (tx) => tx`
            insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, autor_membro_id)
            values (${x.conversa}, ${cx}, 'saida', 'humano_tela', 'texto', 'Oi', 'na_fila', ${at.membro})`,
            ),
        ],
        [
          "ligacao_encerrar",
          (c) =>
            c`select * from public.ligacao_encerrar(${ext}, 'concluida', now(), 30, 'end_call', 'ok', '[]'::jsonb, 1)`,
        ],
        [
          "ligacao_rearmar_depois",
          (c) => c`select public.ligacao_rearmar_depois(${lig!["ligacao_id"]})`,
        ],
        [
          "desativar_membro",
          (c) => comoAdmin(c, uid, (tx) => tx`select public.desativar_membro(${outro.membro})`),
        ],
      ];
      const conexoes = chamadas.map((_, i) =>
        conectar(i !== 0 && i !== 1 && i !== 6 && i !== 9 && i !== 4),
      );
      const pids = await Promise.all(conexoes.map((c) => pidDe(c)));
      const promessas = chamadas.map(([, fn], i) => fn(conexoes[i]!));
      for (const p of promessas) void p.catch(() => undefined);
      const estados = await Promise.all(
        promessas.map((p, i) => esperouOuTerminou(su, pids[i]!, p)),
      );
      ligar.liberar();
      await ligar.fim;
      const fins = await Promise.allSettled(promessas);
      expect(Object.fromEntries(chamadas.map(([nome], i) => [nome, estados[i]]))).toEqual(
        Object.fromEntries(chamadas.map(([nome]) => [nome, "esperando:advisory"])),
      );
      // ninguém caiu em deadlock (os erros de negócio, como a rodada cancelada pela troca, valem)
      const deadlocks = fins.filter(
        (f) => f.status === "rejected" && (f.reason as { code?: string }).code === "40P01",
      );
      expect(deadlocks).toEqual([]);
      await definir(su, uid, false);
    });

    it("S14 (rodada 5): a entrada do webhook (a mensagem nova, com telefone ou só com BSUID, a edição, o apagamento), o status e a resposta ao pedido de permissão esperam a troca pela trava compartilhada", async () => {
      const su = conectar(false);
      const b = conectar(false);
      const { uid, cx } = await preparar(su);
      await definir(su, uid, false);
      const sv = conectar();
      const [o1, o2, o3] = [fone(), fone(), fone()];
      const extEditar = `w-editar-${randomUUID()}`;
      const extApagar = `w-apagar-${randomUUID()}`;
      await entradaIds(sv, cx, [{ tipo: "telefone", valor: o1 }], { id_externo: extEditar });
      await entradaIds(sv, cx, [{ tipo: "telefone", valor: o2 }], { id_externo: extApagar });
      // a troca segura o modo ligado
      const ligar = segurarLigar(b, uid);
      await ligar.dentro;
      const chamadas: [string, (sql: postgres.Sql) => Promise<unknown>][] = [
        ["entrada nova", (c) => entradaIds(c, cx, [{ tipo: "telefone", valor: o3 }])],
        [
          "entrada nova só com BSUID",
          (c) => entradaIds(c, cx, [{ tipo: "bsuid", valor: bsuid() }]),
        ],
        [
          "edição pelo lead",
          (c) =>
            entradaIds(c, cx, [{ tipo: "telefone", valor: o1 }], {
              id_externo: extEditar,
              texto: "editada",
              editada: true,
            }),
        ],
        [
          "apagamento pelo lead",
          (c) =>
            entradaIds(c, cx, [{ tipo: "telefone", valor: o2 }], {
              id_externo: extApagar,
              apagada: true,
            }),
        ],
        [
          "atualizar_status",
          (c) =>
            c`select public.atualizar_status(${cx}, ${`ext-${randomUUID()}`}, 'entregue', now())`,
        ],
        [
          "ligacao_permissao_responder_destino",
          (c) =>
            c`select public.ligacao_permissao_responder_destino(${cx}, ${`wamid.${randomUUID()}`}, 'aceitou',
                                                                true, null, now(), 'Aceito',
                                                                ${`wamid.${randomUUID()}`})`,
        ],
      ];
      const conexoes = chamadas.map(() => conectar());
      const pids = await Promise.all(conexoes.map((c) => pidDe(c)));
      const promessas = chamadas.map(([, fn], i) => fn(conexoes[i]!));
      for (const p of promessas) void p.catch(() => undefined);
      const estados = await Promise.all(
        promessas.map((p, i) => esperouOuTerminou(su, pids[i]!, p)),
      );
      ligar.liberar();
      await ligar.fim;
      const fins = await Promise.allSettled(promessas);
      expect(Object.fromEntries(chamadas.map(([nome], i) => [nome, estados[i]]))).toEqual(
        Object.fromEntries(chamadas.map(([nome]) => [nome, "esperando:advisory"])),
      );
      expect(codigos(fins).filter((c) => c.startsWith("40P01"))).toEqual([]);
      await definir(su, uid, false);
    });

    it("S14 (rodada 5), inversão do contato: a entrada nova de um contato só com BSUID e a inclusão dele pelo contato, ao mesmo tempo, sem deadlock (a entrada trava o contato antes da conversa; a inclusão, a conversa antes da chave estrangeira do contato)", async () => {
      const su = conectar(false);
      const { uid, cx } = await preparar(su);
      await definir(su, uid, true);
      const sv = conectar();
      // dois contatos só com BSUID, fora do teste: X (o de id menor, que a troca trava primeiro) e W
      const cs: { bsuid: string; conversa: string }[] = [];
      for (let i = 0; i < 2; i++) {
        const b = bsuid();
        const e = await entradaIds(sv, cx, [{ tipo: "bsuid", valor: b }]);
        cs.push({ bsuid: b, conversa: e.conversa! });
      }
      cs.sort((p, q) => (p.conversa < q.conversa ? -1 : 1));
      const [x, w] = [cs[0]!, cs[1]!];
      // as duas armadas: a troca (passo 3 da modo_teste_fechar) trava X e depois W
      await su`update public.conversas set responder_apos = now() - interval '1 second'
                where id in (${x.conversa}, ${w.conversa})`;
      const [ct] = await su`select contato_id from public.conversas where id = ${x.conversa}`;
      const contato = ct!["contato_id"] as string;
      // W fica travada por outra transação: a troca para nela, já com X travada
      const h = segurar(
        conectar(false),
        (tx) => tx`select 1 from public.conversas where id = ${w.conversa} for update`,
      );
      await h.dentro;
      const tc = conectar(false);
      const pidT = await pidDe(tc);
      const incluir = comoAdmin(
        tc,
        uid,
        (tx) => tx`select public.numero_teste_incluir_contato(${contato}, null)`,
      );
      void incluir.catch(() => undefined);
      const estadoTroca = await esperouOuTerminou(su, pidT, incluir);
      // a entrada nova do contato X: sem a trava, travaria o contato e esperaria X
      const e = conectar();
      const pidE = await pidDe(e);
      const nova = entradaIds(e, cx, [{ tipo: "bsuid", valor: x.bsuid }]);
      void nova.catch(() => undefined);
      const estadoEntrada = await esperouOuTerminou(su, pidE, nova);
      h.liberar();
      await h.fim;
      const fins = await Promise.allSettled([incluir, nova]);
      expect(codigos(fins)).toEqual(["ok", "ok"]);
      expect(estadoTroca).toMatch(/^esperando:(transactionid|tuple)$/);
      expect(estadoEntrada).toBe("esperando:advisory");
      // a entrada viu o estado novo: o contato na lista, a mensagem nova arma a conversa
      const [m] = await su`
        select m.rodada_id, c.responder_apos is not null as armada,
               public.numero_teste_do_contato(c.contato_id) is not null as na_lista
          from public.mensagens m join public.conversas c on c.id = m.conversa_id
         where m.id = ${(fins[1] as PromiseFulfilledResult<{ mensagem: string }>).value.mensagem}`;
      expect([m!["rodada_id"], m!["armada"], m!["na_lista"]]).toEqual([null, true, true]);
      await comoAdmin(su, uid, (tx) => tx`select public.numero_teste_remover_contato(${contato})`);
      await definir(su, uid, false);
    });

    it("S14 (rodada 5), inversão do apagamento: o lead apaga a última mensagem no meio da troca que tira o número dele, sem deadlock (o apagamento trava a mensagem antes da conversa; a troca, a conversa antes das entradas)", async () => {
      const su = conectar(false);
      const { uid, cx } = await preparar(su);
      const sv = conectar();
      const tel = fone();
      const [n] = await comoAdmin(
        su,
        uid,
        (tx) => tx`select public.numero_teste_incluir(${tel}, null) as r`,
      );
      await definir(su, uid, true);
      // X: na lista e armada, com a entrada M (a última da conversa) ainda sem rodada
      const ext = `w-apagar-${randomUUID()}`;
      const x = await entradaIds(sv, cx, [{ tipo: "telefone", valor: tel }], { id_externo: ext });
      // W: fora do teste e armada, de id maior que o de X (a troca trava X e depois W)
      let w: string | null = null;
      for (let i = 0; i < 40 && !w; i++) {
        const c = await entrada(sv, cx, fone());
        if (c.conversa > x.conversa!) w = c.conversa;
      }
      expect(w).not.toBeNull();
      await su`update public.conversas set responder_apos = now() - interval '1 second' where id = ${w}`;
      const h = segurar(
        conectar(false),
        (tx) => tx`select 1 from public.conversas where id = ${w} for update`,
      );
      await h.dentro;
      const tc = conectar(false);
      const pidT = await pidDe(tc);
      const tirar = comoAdmin(tc, uid, (tx) => tx`select public.numero_teste_remover(${n!["r"]})`);
      void tirar.catch(() => undefined);
      const estadoTroca = await esperouOuTerminou(su, pidT, tirar);
      // o apagamento de M: sem a trava, travaria M e esperaria X (pelo mensagens_apos_atualizar)
      const d = conectar();
      const pidD = await pidDe(d);
      const apagar = entradaIds(d, cx, [{ tipo: "telefone", valor: tel }], {
        id_externo: ext,
        apagada: true,
      });
      void apagar.catch(() => undefined);
      const estadoApagar = await esperouOuTerminou(su, pidD, apagar);
      h.liberar();
      await h.fim;
      const fins = await Promise.allSettled([tirar, apagar]);
      expect(codigos(fins)).toEqual(["ok", "ok"]);
      expect(estadoTroca).toMatch(/^esperando:(transactionid|tuple)$/);
      expect(estadoApagar).toBe("esperando:advisory");
      // a troca registrou M sem resposta (o número saiu), e o apagamento veio depois
      const [m] = await su`
        select m.apagada_em is not null as apagada, r.status::text as rodada
          from public.mensagens m left join public.rodadas r on r.id = m.rodada_id
         where m.id = ${x.mensagem}`;
      expect([m!["apagada"], m!["rodada"]]).toEqual([true, "suprimida"]);
      await definir(su, uid, false);
    });

    it("S15: o retorno que a varredura devolve a pendente no meio do desligar não sai depois (o desligar espera a varredura e o fecha)", async () => {
      const su = conectar(false);
      const a = conectar(false);
      const b = conectar(false);
      const { uid, cx } = await preparar(su);
      await definir(su, uid, false);
      const sv = conectar();
      const y = await entrada(sv, cx, fone());
      await su`update public.conversas set responder_apos = null where id = ${y.conversa}`;
      // um retorno de Y saindo, vencido, com a bolha cancelada (sem motivo do modo teste): a varredura
      // G o devolve a pendente ("desconectado" depois da hora: volta, pelo prazo)
      const [rt] = await su`
        insert into public.retornos (conversa_id, tipo, vence_em, expira_em, marcado_em, motivo)
        values (${y.conversa}, 'retorno', now() - interval '5 minutes', now() + interval '2 hours',
                now() - interval '1 day', 'Retomar a proposta') returning id`;
      const [rod] = await su`
        insert into public.rodadas (conversa_id, status, passos, iniciada_em, terminada_em, retorno_id)
        values (${y.conversa}, 'concluida', 1, now() - interval '2 minutes', now() - interval '2 minutes', ${rt!["id"]})
        returning id`;
      await su`
        insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, rodada_id, ordem)
        values (${y.conversa}, ${cx}, 'saida', 'nina', 'texto', 'Voltei', 'cancelada', ${rod!["id"]}, 1)`;
      await su`update public.retornos set status = 'saindo', rodada_id = ${rod!["id"]} where id = ${rt!["id"]}`;
      await definir(su, uid, true);
      // o relógio roda a varredura (a transação fica aberta, com o retorno de volta a pendente)
      const relogio = segurar(a, async (tx) => {
        await tx`set local role dono_app`;
        return tx`select public.relogio_retornos()`;
      });
      await relogio.dentro;
      const pidB = await pidDe(b);
      const desligar = definir(b, uid, false);
      const estado = await esperouOuTerminou(su, pidB, desligar);
      relogio.liberar();
      await Promise.all([relogio.fim, desligar]);
      expect(estado).toBe("esperando:advisory");
      const [r] =
        await su`select status::text as status, nao_enviado_motivo from public.retornos where id = ${rt!["id"]}`;
      expect([r!["status"], r!["nao_enviado_motivo"]]).toEqual(["nao_enviado", "fora_do_teste"]);
    });

    it("deadlock: trocas de estado sem parar (com a inclusão e a retirada de um contato só com BSUID) junto com Assumir, Devolver, a Ciranda marcando e cancelando retorno, a varredura, a equipe escrevendo, o worker e o lead escrevendo, editando, apagando e recebendo status", async () => {
      const su = conectar(false);
      const tg = conectar(false);
      const { uid, cx } = await preparar(su);
      await definir(su, uid, false);
      await su`update public.motor set relogio_versao = 1`;
      const at = await atendente(su);
      const sv = conectar();
      // o worker cuida de t1 e o2; a equipe, de t2 e o1; o celular, de o3; o lead escreve, edita e
      // apaga em o4 e no contato só com BSUID (que a troca inclui e tira pelo contato). A entrada do
      // lead e a mensagem da equipe na mesma conversa (e a concluir_rodada e a mensagem da equipe) já
      // se travam sem o modo teste (a chave estrangeira e o gatilho de inserção;
      // spec, seção 9): ficam em conversas separadas, para o teste medir só a
      // troca de estado
      const [t1, t2, o1, o2, o3, o4] = [fone(), fone(), fone(), fone(), fone(), fone()];
      const b1 = bsuid();
      const [n0] = await comoAdmin(
        su,
        uid,
        (tx) => tx`select public.numero_teste_incluir(${t1}, null) as r`,
      );
      const linhaT1 = n0!["r"] as string;
      await comoAdmin(su, uid, (tx) => tx`select public.numero_teste_incluir(${t2}, null)`);
      const convs: Record<string, string> = {};
      for (const tel of [t1, t2, o1, o2, o3, o4])
        convs[tel] = (await entrada(sv, cx, tel)).conversa;
      const convB = (await entradaIds(sv, cx, [{ tipo: "bsuid", valor: b1 }])).conversa!;
      const [cb] = await su`select contato_id from public.conversas where id = ${convB}`;
      const contatoB = cb!["contato_id"] as string;
      const enviadas: string[] = [];
      const doWorker = new Set<string>([convs[t1]!, convs[o2]!]);
      const erros: string[] = [];
      const anotar = (onde: string) => (e: unknown) => {
        const codigo = (e as { code?: string }).code ?? String(e);
        if (codigo !== "P0001") {
          const detalhe = String((e as { detail?: string }).detail ?? "").replace(/\s+/g, " ");
          erros.push(`${onde}: ${codigo} ${(e as Error).message} ${detalhe}`.trim());
        }
      };
      let parar = false;
      let linha = linhaT1;
      const trocas = (async () => {
        for (let i = 0; i < 16 && erros.length === 0; i++) {
          try {
            await definir(tg, uid, true);
            await comoAdmin(
              tg,
              uid,
              (tx) => tx`select public.numero_teste_incluir_contato(${contatoB}, null)`,
            );
            await comoAdmin(tg, uid, (tx) => tx`select public.numero_teste_remover(${linha})`);
            const [n] = (await comoAdmin(
              tg,
              uid,
              (tx) => tx`select public.numero_teste_incluir(${t1}, null) as r`,
            )) as unknown as { r: string }[];
            linha = n!.r;
            await comoAdmin(
              tg,
              uid,
              (tx) => tx`select public.numero_teste_remover_contato(${contatoB})`,
            );
            await definir(tg, uid, false);
          } catch (e) {
            anotar("troca")(e);
          }
        }
        parar = true;
      })();
      const worker = (async () => {
        const w = conectar();
        while (!parar) {
          try {
            for (const tel of [t1, o2]) await entrada(w, cx, tel);
            await su`update public.conversas set responder_apos = now() - interval '1 second'
                      where responder_apos is not null and id = any (${[...doWorker]}::uuid[])`;
            const rs = (await w`select * from public.pegar_rodadas_com_retornos(10, 3)`).filter(
              (r) => doWorker.has(r["conversa_id"] as string),
            );
            for (const r of rs) {
              await w`select public.nina_marcar_retorno(${r["id"]}, current_date + 1, '09:00', 'Retomar')`.catch(
                anotar("marcar"),
              );
              await w`select public.nina_cancelar_retorno(${r["id"]}, 'Desistiu')`.catch(
                anotar("cancelar"),
              );
              await w`select public.concluir_rodada(${r["id"]}, ${w.json([{ texto: "Oi" }])}, '[]'::jsonb, 1)`.catch(
                anotar("concluir"),
              );
            }
            await su`update public.mensagens set enviar_apos = now() - interval '1 second' where status = 'na_fila'`;
            for (const m of await w`select id from public.pegar_envios(50)`) {
              seq += 1;
              const ext = `ext-dl-${seq}-${randomUUID()}`;
              await w`select public.concluir_envio(${m["id"]}, ${ext}, null)`;
              enviadas.push(ext);
            }
          } catch (e) {
            anotar("worker")(e);
          }
        }
      })();
      const equipe = (async () => {
        const e1 = conectar(false);
        const e2 = conectar();
        while (!parar) {
          for (const tel of [t2, o1]) {
            const conv = convs[tel]!;
            await comoMembro(e1, at.uid, (tx) => tx`select public.assumir_conversa(${conv})`).catch(
              anotar("assumir"),
            );
            await comoMembro(
              e1,
              at.uid,
              (tx) => tx`
              insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, autor_membro_id)
              values (${conv}, ${cx}, 'saida', 'humano_tela', 'texto', 'Oi', 'na_fila', ${at.membro})`,
            ).catch(anotar("tela"));
            await comoMembro(
              e1,
              at.uid,
              (tx) => tx`select public.devolver_para_nina(${conv})`,
            ).catch(anotar("devolver"));
          }
          await e2`select public.registrar_saida_celular(${cx}, ${e2.json([{ tipo: "telefone", valor: o3 }])},
                                                         ${e2.json({ id_externo: `cel-${randomUUID()}`, tipo: "texto", texto: "Oi", momento: new Date().toISOString() })})`.catch(
            anotar("celular"),
          );
        }
      })();
      const relogio = (async () => {
        const r = conectar(false);
        while (!parar) {
          await comoDono(r, (tx) => tx`select public.relogio_retornos()`).catch(anotar("relogio"));
        }
      })();
      const lead = (async () => {
        const l = conectar();
        while (!parar) {
          for (const ids of [[{ tipo: "telefone", valor: o4 }], [{ tipo: "bsuid", valor: b1 }]]) {
            seq += 1;
            const ext = `w-lead-${seq}-${randomUUID()}`;
            await entradaIds(l, cx, ids, { id_externo: ext }).catch(anotar("lead"));
            await entradaIds(l, cx, ids, {
              id_externo: ext,
              texto: "editada",
              editada: true,
            }).catch(anotar("edicao"));
            await entradaIds(l, cx, ids, { id_externo: ext, apagada: true }).catch(
              anotar("apagamento"),
            );
          }
          for (const ext of enviadas.splice(0)) {
            await l`select public.atualizar_status(${cx}, ${ext}, 'entregue', now())`.catch(
              anotar("status"),
            );
          }
        }
      })();
      await Promise.all([trocas, worker, equipe, relogio, lead]);
      expect(erros).toEqual([]);
      await definir(su, uid, false);
    });

    it("as compartilhadas não se esperam: duas filas e uma resposta ao mesmo tempo, sem trava entre elas", async () => {
      const su = conectar(false);
      const a = conectar();
      const c = conectar();
      await preparar(su);
      const f1 = segurar(a, (tx) => tx`select id from public.pegar_envios(0)`);
      await f1.dentro;
      const pidC = await pidDe(c);
      const f2 = c`select id from public.pegar_envios(0)`;
      const estado = await esperouOuTerminou(su, pidC, f2);
      f1.liberar();
      await Promise.all([f1.fim, f2]);
      expect(estado).toBe("terminou");
    });

    it("estresse: ligar e desligar sem parar com o worker gravando, enviando e pegando rodadas, sem deadlock e sem bolha de quem está fora saindo com o modo ligado", async () => {
      const su = conectar(false);
      const w = conectar();
      const t2 = conectar(false);
      const { uid, cx } = await preparar(su);
      await definir(su, uid, false);
      const tels = Array.from({ length: 6 }, () => fone());
      const conversas: string[] = [];
      for (const tel of tels) conversas.push((await entrada(w, cx, tel)).conversa);
      const erros: string[] = [];
      const saidasComModoLigado: string[] = [];
      let parar = false;
      const trocas = (async () => {
        for (let i = 0; i < 30; i++) {
          try {
            await definir(t2, uid, i % 2 === 0);
          } catch (e) {
            erros.push(`troca: ${(e as { code?: string }).code ?? String(e)}`);
          }
        }
        parar = true;
      })();
      const worker = (async () => {
        while (!parar) {
          try {
            for (const conv of conversas) {
              await entrada(w, cx, tels[conversas.indexOf(conv)]!);
            }
            await su`update public.conversas set responder_apos = now() - interval '1 second'
                      where id = any (${conversas}::uuid[]) and responder_apos is not null`;
            const rs = await w`select * from public.pegar_rodadas(10)`;
            for (const r of rs) {
              await w`select public.concluir_rodada(${r["id"]}, ${w.json([{ texto: "Oi" }])}, '[]'::jsonb, 1)`;
            }
            await su`update public.mensagens set enviar_apos = now() - interval '1 second'
                      where direcao = 'saida' and status = 'na_fila'`;
            // a fila e a leitura do modo na mesma transação: com o modo ligado, nada da Ciranda sai
            const lote = await w.begin(async (tx) => {
              const env = await tx`select id, origem::text as origem from public.pegar_envios(50)`;
              const [cf] = await tx`select modo_teste from public.configuracao`;
              return { env, ligado: Boolean(cf!["modo_teste"]) };
            });
            if (lote.ligado) {
              for (const m of lote.env)
                if (m["origem"] === "nina") saidasComModoLigado.push(String(m["id"]));
            }
            for (const m of lote.env) {
              seq += 1;
              await w`select public.concluir_envio(${m["id"]}, ${`ext-corrida-${seq}-${randomUUID()}`}, null)`;
            }
          } catch (e) {
            erros.push(`worker: ${(e as { code?: string }).code ?? String(e)}`);
          }
        }
      })();
      await Promise.all([trocas, worker]);
      expect(erros).toEqual([]);
      expect(saidasComModoLigado).toEqual([]);
      await definir(su, uid, false);
    });
  },
);
