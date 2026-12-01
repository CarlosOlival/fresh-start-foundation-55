// @vitest-environment node
// As corridas do pedido de permissão para ligar reservado antes do envio à Meta (v9 a v12 do 3º envio
// da permissão no chat; spec, seção 3): a resposta do lead e a confirmação da
// reserva em duas transações ao mesmo tempo (v11: a resposta casa só pelo wamid do pedido, sem a
// trava do destino; v12: a resposta sem pedido espera só a confirmação que já está gravando o wamid
// dela, pela trava do wamid, e a confirmação lenta devolve à fila do worker a resposta que gastou as
// tentativas antes dela; v13: e força o toque no worker, mesmo presa na linha do motor com o worker
// visto há pouco); duas confirmações da mesma reserva; e (v10) a ordem das travas das funções
// do pedido (a conversa antes do pedido): duas reservas ao mesmo tempo na mesma conversa, e a
// resposta e a confirmação com a conversa travada por outra transação.
// O PGlite tem uma sessão só e não as reproduz: este
// arquivo roda num PostgreSQL de verdade, só quando NINA_PG_URL aponta para um servidor descartável
// (o superusuário, num servidor sem os papéis da imitação, ou com os desta montagem). Sem ela, pula.
//
//   docker run --rm -d --name nina-corrida -e POSTGRES_PASSWORD=x -p 55432:5432 postgres:17-alpine
//   NINA_PG_URL=postgres://postgres:x@127.0.0.1:55432/postgres \
//     NINA_SQL_EXTRA=<o 3º envio> npx vitest run src/test/banco/permissao-corrida.test.ts
//
// O 3º envio vai em 6 partes desde 24/11/2026: em NINA_SQL_EXTRA, as 6 (caminhos absolutos), em
// ordem, separadas por vírgula.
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
const NOME_BANCO = `nina_corrida_${process.pid}_${Date.now()}`;

/** A imitação com os papéis criados só se faltarem (eles valem para o servidor inteiro). */
function imitacaoIdempotente(texto: string): string {
  return texto.replace(
    /^create role ([a-z_]+) ([^;]*);/gm,
    (_m, nome: string, resto: string) =>
      `do $r$ begin if not exists (select 1 from pg_catalog.pg_roles where rolname = '${nome}') then create role ${nome} ${resto}; end if; end $r$;`,
  );
}

async function montar(): Promise<{ url: string; temReserva: boolean } | null> {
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
      await db`select to_regprocedure('public.ligacao_permissao_confirmar(uuid, text, text)') is not null as tem`;
    return { url: url.toString(), temReserva: Boolean(r?.["tem"]) };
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

const TEXTO_PEDIDO = "Podemos te ligar por aqui, pelo WhatsApp?";
const URL_MOTOR = "https://nina-corrida.exemplo.test";

describe.skipIf(!banco?.temReserva)(
  "banco de verdade: a resposta e a confirmação da reserva ao mesmo tempo (v9 a v11 do 3º envio)",
  { timeout: TEMPO_TESTE },
  () => {
    let seq = 0;

    /**
     * Uma conexão nova: como service_role (as funções só são do servidor) ou, sem papel, como o
     * superusuário (o cenário e o pg_stat_activity da outra conexão).
     */
    function conectar(comoServidor = true) {
      return postgres(banco!.url, {
        max: 1,
        onnotice: () => {},
        ...(comoServidor ? { connection: { options: "-c role=service_role" } } : {}),
      });
    }

    async function cenario(sql: postgres.Sql) {
      seq += 1;
      const tel = `55119000077${String(seq).padStart(2, "0")}`;
      const [cx] = await sql`
        insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em, parametros)
        values ('meta', 'Corrida', ${`corrida-${seq}-${randomUUID()}`}, false, 'conectada',
                now() - interval '1 hour', '{}'::jsonb)
        returning id`;
      // o postgres.js serializa o parâmetro jsonb: vai o objeto, não o texto
      const ids = sql.json([{ tipo: "telefone", valor: tel }]);
      const msg = sql.json({
        id_externo: `wamid.corrida-${seq}`,
        tipo: "texto",
        texto: "Oi",
        momento: new Date(Date.now() - 600_000).toISOString(),
      });
      const [r] = await sql`
        select * from public.registrar_entrada(${cx!["id"]}, ${ids}, 'Carlos', ${msg})`;
      return { cx: cx!["id"] as string, conv: r!["conversa_id"] as string, tel };
    }

    async function reservar(sql: postgres.Sql, c: { cx: string; conv: string; tel: string }) {
      const reserva = `reserva:${randomUUID()}`;
      await sql`select public.ligacao_permissao_registrar_destino(${c.conv}, ${c.cx}, ${reserva}, null,
                                                                  ${TEXTO_PEDIDO}, now() - interval '1 minute',
                                                                  ${c.tel})`;
      return reserva;
    }

    /** Espera a outra conexão ficar parada numa trava (a de linha). */
    async function esperarTrava(sql: postgres.Sql, pid: number) {
      for (let i = 0; i < 100; i++) {
        const [r] = await sql`select wait_event_type from pg_stat_activity where pid = ${pid}`;
        if (r?.["wait_event_type"] === "Lock") return;
        await new Promise((ok) => setTimeout(ok, 20));
      }
      throw new Error("a resposta não esperou a trava da confirmação");
    }

    async function pidDe(sql: postgres.Sql) {
      const [r] = await sql`select pg_backend_pid() as pid`;
      return Number(r!["pid"]);
    }

    /** O código do erro do PostgreSQL (40P01 = deadlock, 55P03 = trava ocupada no nowait). */
    const codigo = (e: unknown) => (e as { code?: string } | null)?.code ?? String(e);

    /**
     * A outra conexão para numa trava ("esperando") ou termina sem parar ("terminou"): a confirmação
     * da v9 não esperava a conversa; a resposta da v11 não esperava a confirmação aberta, e a da v12
     * espera só a que já pegou a trava do wamid dela.
     */
    async function esperouOuTerminou(sql: postgres.Sql, pid: number, chamada: Promise<unknown>) {
      let fim = false;
      void chamada.then(
        () => (fim = true),
        () => (fim = true),
      );
      for (let i = 0; i < 100; i++) {
        if (fim) return "terminou";
        const [r] = await sql`select wait_event_type from pg_stat_activity where pid = ${pid}`;
        if (r?.["wait_event_type"] === "Lock") return "esperando";
        await new Promise((ok) => setTimeout(ok, 20));
      }
      return "nada";
    }

    /** A resposta do lead (v11: o wamid do pedido e o da resposta, sem o número de quem respondeu). */
    function responder(
      sql: postgres.Sql,
      cx: string,
      pedido: string,
      resposta: string,
      id: string,
    ) {
      const aceitou = resposta === "aceitou";
      return sql`
        select public.ligacao_permissao_responder_destino(${cx}, ${pedido}, ${resposta},
                                                          ${aceitou ? false : null},
                                                          ${aceitou ? new Date(Date.now() + 7 * 86_400_000) : null},
                                                          now(),
                                                          ${aceitou ? "Permitiu ligações pelo WhatsApp por 7 dias" : "Recusou as ligações pelo WhatsApp"},
                                                          ${id}) as n`.then((r) =>
        Number(r[0]!["n"]),
      );
    }

    /** Os toques no worker (acordar_motor grava o pedido do pg_net em net.http_request_queue). */
    async function toques(sql: postgres.Sql) {
      const [r] = await sql`select count(*)::int as n from net.http_request_queue`;
      return Number(r!["n"]);
    }

    /** O corpo do webhook da Meta com a resposta ao pedido (interactive.call_permission_reply). */
    function corpoDaResposta(pedido: string, respostaId: string) {
      return {
        object: "whatsapp_business_account",
        entry: [
          {
            id: "WABA-CORRIDA",
            changes: [
              {
                field: "messages",
                value: {
                  messaging_product: "whatsapp",
                  metadata: { phone_number_id: "PHONE-CORRIDA" },
                  messages: [
                    {
                      context: { from: "15550001111", id: pedido },
                      from: "5511900000099",
                      id: respostaId,
                      timestamp: String(Math.floor(Date.now() / 1000) - 120),
                      type: "interactive",
                      interactive: {
                        type: "call_permission_reply",
                        call_permission_reply: {
                          response: "accept",
                          response_source: "user_action",
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
    }

    /** O evento que o webhook grava (gravarEvento), recebido há 2 min: o worker já o pega. */
    async function gravarEvento(sql: postgres.Sql, cx: string, pedido: string, respostaId: string) {
      const [r] = await sql`
        insert into public.eventos_webhook (gateway, conexao_id, id_evento, tipo, payload, recebido_em)
        values ('meta', ${cx}, ${`sha256:${randomUUID()}`}, 'permissao_ligar',
                ${sql.json(corpoDaResposta(pedido, respostaId))}, now() - interval '2 minutes')
        returning id`;
      return Number(r!["id"]);
    }

    /**
     * Uma passada do worker sobre a resposta (reaplicarEvento, com as funções de verdade): se o
     * evento está entre os pegos, aplica a resposta e marca (processado com 1; falhar_evento com 0).
     * Devolve o que a função devolveu, ou null se o evento não foi pego.
     */
    async function passada(
      sql: postgres.Sql,
      cx: string,
      ev: number,
      pedido: string,
      respostaId: string,
    ): Promise<number | null> {
      const pegos = await sql`select id from public.pegar_eventos_pendentes(50)`;
      if (!pegos.some((p) => Number(p["id"]) === ev)) return null;
      const n = await responder(sql, cx, pedido, "aceitou", respostaId);
      if (n === 0) await sql`select public.falhar_evento(${ev}, 'status_sem_mensagem')`;
      else await sql`update public.eventos_webhook set processado_em = now() where id = ${ev}`;
      return n;
    }

    // 7ª reconferência do Sol 6.2, achado 1: a Meta recusou o pedido, e a confirmação sem o wamid
    // marca a mensagem 'falhou'. A resposta que chegava no meio esperava a trava, e a v8 lia a
    // reserva antes dela: casava com a reserva que tinha acabado de falhar. v11: a reserva sem o
    // wamid não casa com resposta nenhuma, e a resposta não espera nada (v12: a confirmação sem o
    // wamid não pega a trava do wamid)
    it("a reserva que a Meta recusou, marcada 'falhou' com a transação aberta: a resposta volta 0 sem esperar e não grava nada", async () => {
      const base = conectar(false);
      const a = conectar();
      const b = conectar();
      try {
        const c = await cenario(base);
        const reserva = await reservar(base, c);
        await a`begin`;
        const [conf] =
          await a`select public.ligacao_permissao_confirmar(${c.cx}, ${reserva}, null) as id`;
        expect(conf?.["id"]).toBeTruthy();
        const pidB = await pidDe(b);
        const resposta = responder(b, c.cx, "wamid.CORRIDA1", "aceitou", "wamid.RESP1");
        const estado = await esperouOuTerminou(base, pidB, resposta);
        await a`commit`;
        expect({ estado, n: await resposta }).toEqual({ estado: "terminou", n: 0 });
        const pedidos = await base`
          select p.id_gateway, p.resposta, m.status from public.ligacao_permissoes p
            join public.mensagens m on m.id = p.mensagem_id where p.conversa_id = ${c.conv}`;
        expect(pedidos.map((p) => ({ ...p }))).toEqual([
          { id_gateway: reserva, resposta: null, status: "falhou" },
        ]);
        const [entradas] = await base`
          select count(*)::int as n from public.mensagens
           where conversa_id = ${c.conv} and tipo = 'permissao_ligacao' and direcao = 'entrada'`;
        expect(entradas?.["n"]).toBe(0);
      } finally {
        await Promise.all([base.end(), a.end(), b.end()]);
      }
    });

    // v12 (10ª reconferência do Sol 6.2): a v11 devolvia 0 sem esperar a confirmação aberta, e o
    // evento da resposta, gravado pelo webhook depois de a confirmação ler os eventos, não era
    // devolvido à fila: com a confirmação aberta além das 5 tentativas, a resposta se perdia. Agora a
    // resposta sem pedido pega a trava do wamid (compartilhada), que a confirmação pega (exclusiva)
    // antes de gravar o wamid: ela espera o commit e casa na hora, uma vez só
    it("a resposta que chega enquanto a confirmação grava o wamid espera o commit dela (a trava do wamid) e casa na hora, uma vez só", async () => {
      const base = conectar(false);
      const a = conectar();
      const b = conectar();
      try {
        const c = await cenario(base);
        const reserva = await reservar(base, c);
        await base`update public.ligacao_permissoes set criado_em = now() - interval '10 minutes'
                    where id = ${reserva.slice("reserva:".length)}`;
        await a`begin`;
        await a`select public.ligacao_permissao_confirmar(${c.cx}, ${reserva}, 'wamid.CORRIDA2')`;
        // o webhook grava o evento da resposta depois de a confirmação ler os eventos (ela não o vê)
        const ev = await gravarEvento(base, c.cx, "wamid.CORRIDA2", "wamid.RESP2");
        const pidB = await pidDe(b);
        const resposta = responder(b, c.cx, "wamid.CORRIDA2", "recusou", "wamid.RESP2");
        const estado = await esperouOuTerminou(base, pidB, resposta);
        await a`commit`;
        expect({ estado, n: await resposta }).toEqual({ estado: "esperando", n: 1 });
        await base`update public.eventos_webhook set processado_em = now() where id = ${ev}`;
        // a repetição (a Meta manda de novo) não duplica nada
        expect(await responder(b, c.cx, "wamid.CORRIDA2", "recusou", "wamid.RESP2")).toBe(1);
        const pedidos = await base`
          select p.id_gateway, p.resposta, m.id_gateway as msg from public.ligacao_permissoes p
            join public.mensagens m on m.id = p.mensagem_id where p.conversa_id = ${c.conv}`;
        expect(pedidos.map((p) => ({ ...p }))).toEqual([
          { id_gateway: "wamid.CORRIDA2", resposta: "recusou", msg: "wamid.CORRIDA2" },
        ]);
        const [entradas] = await base`
          select count(*)::int as n from public.mensagens
           where conversa_id = ${c.conv} and tipo = 'permissao_ligacao' and direcao = 'entrada'`;
        expect(entradas?.["n"]).toBe(1);
      } finally {
        await Promise.all([base.end(), a.end(), b.end()]);
      }
    });

    // v12 (10ª reconferência do Sol 6.2), o cenário do revisor: a confirmação lenta (aqui, presa na
    // trava da conversa, antes de pegar a do wamid) e a resposta que gasta as 5 tentativas antes dela
    // (a 1ª no webhook e 4 do worker, cada uma com 0, sem esperar). Com a v11, depois do commit da
    // confirmação a função já achava o pedido, mas o evento tinha 5 tentativas e o worker não o pegava
    // mais. Com a v12, a confirmação devolve o evento à fila e acorda o worker
    it("a confirmação lenta chega depois de a resposta gastar as 5 tentativas: o evento volta à fila, o worker acorda e a reaplicação casa, uma vez só", async () => {
      const base = conectar(false);
      const x = conectar(false);
      const a = conectar();
      const b = conectar();
      try {
        const c = await cenario(base);
        const reserva = await reservar(base, c);
        await base`update public.ligacao_permissoes set criado_em = now() - interval '10 minutes'
                    where id = ${reserva.slice("reserva:".length)}`;
        await b`select public.motor_endereco(${URL_MOTOR})`;
        const toquesAntes = await toques(base);
        await x`begin`;
        await x`select 1 from public.conversas where id = ${c.conv} for update`;
        const pidA = await pidDe(a);
        const confirmacao =
          a`select public.ligacao_permissao_confirmar(${c.cx}, ${reserva}, 'wamid.LENTA') as id`.then(
            (r) => r[0]!["id"] as string | null,
          );
        await esperarTrava(base, pidA);
        // o webhook: o evento gravado e a 1ª tentativa (a resposta volta 0 na hora)
        const ev = await gravarEvento(base, c.cx, "wamid.LENTA", "wamid.LENTA_R");
        const pidB = await pidDe(b);
        const primeira = responder(b, c.cx, "wamid.LENTA", "aceitou", "wamid.LENTA_R");
        expect({
          estado: await esperouOuTerminou(base, pidB, primeira),
          n: await primeira,
        }).toEqual({ estado: "terminou", n: 0 });
        await b`select public.falhar_evento(${ev}, 'status_sem_mensagem')`;
        // o worker: as 4 reaplicações, com a confirmação ainda presa
        for (let i = 0; i < 4; i++) {
          expect(await passada(b, c.cx, ev, "wamid.LENTA", "wamid.LENTA_R")).toBe(0);
        }
        expect(await passada(b, c.cx, ev, "wamid.LENTA", "wamid.LENTA_R")).toBeNull();
        const [antes] = await base`select tentativas from public.eventos_webhook where id = ${ev}`;
        expect(antes?.["tentativas"]).toBe(5);
        // a confirmação termina
        await x`commit`;
        expect(await confirmacao).toBe(reserva.slice("reserva:".length));
        const [depois] = await base`
          select tentativas, processado_em is null as pendente from public.eventos_webhook
           where id = ${ev}`;
        expect({ ...depois }).toEqual({ tentativas: 0, pendente: true });
        expect(await toques(base)).toBe(toquesAntes + 1);
        // a passada seguinte do worker pega o evento e casa
        expect(await passada(b, c.cx, ev, "wamid.LENTA", "wamid.LENTA_R")).toBe(1);
        expect(await passada(b, c.cx, ev, "wamid.LENTA", "wamid.LENTA_R")).toBeNull();
        const [entradas] = await base`
          select count(*)::int as n from public.mensagens
           where conversa_id = ${c.conv} and tipo = 'permissao_ligacao' and direcao = 'entrada'`;
        expect(entradas?.["n"]).toBe(1);
        const [pedido] = await base`
          select resposta from public.ligacao_permissoes where conversa_id = ${c.conv}`;
        expect(pedido?.["resposta"]).toBe("aceitou");
      } finally {
        await Promise.all([base.end(), x.end(), a.end(), b.end()]);
      }
    });

    // v13 (11ª reconferência do Sol 6.2, achado 1), o cenário do revisor: a confirmação começa 39 s
    // depois do worker_visto_em (a chamada que o toque de 39 s atrás trouxe) e espera a linha do
    // motor (outra transação a segura, como um toque ao mesmo tempo); o commit passa dos 40 s. Com a
    // v12, o acordar_motor(false) comparava o worker_visto_em com o começo da transação e dava
    // 'recente': nenhum toque, e a chamada em curso, que só lê os eventos na 1ª passada, já tinha
    // feito a última leitura das pendências. Com a v13, o toque é forçado (só um toque de menos de
    // 10 s o segura)
    it("a confirmação presa na linha do motor, com o worker visto há 39 s: o commit passa dos 40 s, e ela toca mesmo assim", async () => {
      const base = conectar(false);
      const x = conectar(false);
      const a = conectar();
      try {
        const c = await cenario(base);
        const reserva = await reservar(base, c);
        await base`update public.ligacao_permissoes set criado_em = now() - interval '10 minutes'
                    where id = ${reserva.slice("reserva:".length)}`;
        await base`select public.motor_endereco(${URL_MOTOR})`;
        const ev = await gravarEvento(base, c.cx, "wamid.MOTOR", "wamid.MOTOR_R");
        await base`update public.eventos_webhook set tentativas = 5 where id = ${ev}`;
        await base`update public.configuracao set worker_visto_em = now() - interval '39 seconds'
                    where id = 1`;
        await base`update public.motor set tocado_em = now() - interval '39 seconds'`;
        const toquesAntes = await toques(base);
        await x`begin`;
        await x`select 1 from public.motor where id for update`;
        const pidA = await pidDe(a);
        const confirmacao =
          a`select public.ligacao_permissao_confirmar(${c.cx}, ${reserva}, 'wamid.MOTOR') as id`.then(
            (r) => r[0]!["id"] as string | null,
          );
        await esperarTrava(base, pidA);
        // a confirmação já devolveu o evento e espera a linha do motor; o commit vem depois dos 40 s
        await new Promise((ok) => setTimeout(ok, 1_500));
        await x`commit`;
        expect(await confirmacao).toBe(reserva.slice("reserva:".length));
        const [depois] = await base`
          select tentativas, processado_em is null as pendente,
                 (select worker_visto_em < now() - interval '40 seconds'
                    from public.configuracao where id = 1) as passou_dos_40
            from public.eventos_webhook where id = ${ev}`;
        expect({ ...depois }).toEqual({ tentativas: 0, pendente: true, passou_dos_40: true });
        expect(await toques(base)).toBe(toquesAntes + 1);
      } finally {
        await Promise.all([base.end(), x.end(), a.end()]);
      }
    });

    // v11: sem a trava do destino, a confirmação da requisição e a de segundo plano da mesma reserva
    // passam uma de cada vez pela trava da conversa: a 2ª espera a 1ª e acha o wamid já gravado
    it("duas confirmações da mesma reserva ao mesmo tempo: a 2ª espera a 1ª, e as duas devolvem o id da reserva", async () => {
      const base = conectar(false);
      const a = conectar();
      const b = conectar();
      try {
        const c = await cenario(base);
        const reserva = await reservar(base, c);
        await a`begin`;
        const [r1] =
          await a`select public.ligacao_permissao_confirmar(${c.cx}, ${reserva}, 'wamid.DUAS') as id`;
        const pidB = await pidDe(b);
        const segunda =
          b`select public.ligacao_permissao_confirmar(${c.cx}, ${reserva}, 'wamid.DUAS') as id`.then(
            (r) => r[0]!["id"] as string | null,
          );
        await esperarTrava(base, pidB);
        await a`commit`;
        const id = reserva.slice("reserva:".length);
        expect({ r1: r1?.["id"], r2: await segunda }).toEqual({ r1: id, r2: id });
        const pedidos = await base`
          select p.id_gateway, m.id_gateway as msg from public.ligacao_permissoes p
            join public.mensagens m on m.id = p.mensagem_id where p.conversa_id = ${c.conv}`;
        expect(pedidos.map((p) => ({ ...p }))).toEqual([
          { id_gateway: "wamid.DUAS", msg: "wamid.DUAS" },
        ]);
      } finally {
        await Promise.all([base.end(), a.end(), b.end()]);
      }
    });

    // 8ª reconferência do Sol 6.2, achado 3: duas reservas ao mesmo tempo na mesma conversa. Cada uma
    // pegava a trava KEY SHARE da conversa pela chave estrangeira (o pedido e a rodada) e depois
    // esperava a outra para o FOR UPDATE do gatilho de inserção da mensagem: o deadlock (40P01)
    // derrubava uma, antes do envio à Meta. Para as duas ficarem no meio ao mesmo tempo, uma 3ª
    // conexão segura a tabela das rodadas (share mode, que barra o insert) até as duas esperarem.
    // Com a v10, a 1ª trava a conversa antes do pedido, e a 2ª espera por ela sem trava nenhuma
    it("duas reservas ao mesmo tempo na mesma conversa: as duas gravam, sem deadlock", async () => {
      const base = conectar(false);
      const x = conectar(false);
      const a = conectar();
      const b = conectar();
      try {
        const c = await cenario(base);
        const [pidA, pidB] = await Promise.all([pidDe(a), pidDe(b)]);
        const gravar = (sql: postgres.Sql) =>
          sql`select public.ligacao_permissao_registrar_destino(${c.conv}, ${c.cx},
                                                                ${`reserva:${randomUUID()}`}, null,
                                                                ${TEXTO_PEDIDO}, now(), ${c.tel}) as id`.then(
            (r) => String(r[0]!["id"]),
          );
        await x`begin`;
        await x`lock table public.rodadas in share mode`;
        const r1 = gravar(a);
        await esperarTrava(base, pidA);
        const r2 = gravar(b);
        await esperarTrava(base, pidB);
        await x`commit`;
        const fim = await Promise.allSettled([r1, r2]);
        expect(fim.map((r) => (r.status === "fulfilled" ? "gravou" : codigo(r.reason)))).toEqual([
          "gravou",
          "gravou",
        ]);
        const [n] = await base`
          select (select count(*)::int from public.ligacao_permissoes where conversa_id = ${c.conv}) as pedidos,
                 (select count(*)::int from public.mensagens
                   where conversa_id = ${c.conv} and tipo = 'permissao_ligacao') as mensagens`;
        expect({ ...n }).toEqual({ pedidos: 2, mensagens: 2 });
      } finally {
        await Promise.all([base.end(), x.end(), a.end(), b.end()]);
      }
    });

    // 8ª reconferência do Sol 6.2, achado 3 (a ordem nas outras funções do pedido): a resposta da v9
    // travava o pedido e depois esperava a conversa. Quem segurava a conversa e pedia o pedido (a
    // ordem da registrar_destino e do gatilho) fechava o ciclo. Com a v10, ela espera a conversa sem
    // segurar o pedido
    it("a resposta trava a conversa antes do pedido: com a conversa travada por outra transação, ela espera sem segurar o pedido", async () => {
      const base = conectar(false);
      const x = conectar(false);
      const b = conectar();
      try {
        const c = await cenario(base);
        const reserva = await reservar(base, c);
        await base`select public.ligacao_permissao_confirmar(${c.cx}, ${reserva}, 'wamid.ORDEM1')`;
        const pidB = await pidDe(b);
        await x`begin`;
        await x`select 1 from public.conversas where id = ${c.conv} for update`;
        const resposta = responder(b, c.cx, "wamid.ORDEM1", "aceitou", "wamid.RESP3");
        await esperarTrava(base, pidB);
        const pedidoLivre = await x`
          select 1 from public.ligacao_permissoes where id_gateway = 'wamid.ORDEM1' for update nowait`.then(
          () => "livre",
          (e: unknown) => codigo(e),
        );
        await x`commit`;
        expect(pedidoLivre).toBe("livre");
        expect(await resposta).toBe(1);
      } finally {
        await Promise.all([base.end(), x.end(), b.end()]);
      }
    });

    it("a confirmação também trava a conversa antes do pedido", async () => {
      const base = conectar(false);
      const x = conectar(false);
      const a = conectar();
      try {
        const c = await cenario(base);
        const reserva = await reservar(base, c);
        const pidA = await pidDe(a);
        await x`begin`;
        await x`select 1 from public.conversas where id = ${c.conv} for update`;
        await a`begin`;
        const confirmacao =
          a`select public.ligacao_permissao_confirmar(${c.cx}, ${reserva}, 'wamid.ORDEM2') as id`.then(
            (r) => r[0]!["id"] as string | null,
          );
        const estado = await esperouOuTerminou(base, pidA, confirmacao);
        const pedidoLivre = await x`
          select 1 from public.ligacao_permissoes where id_gateway = ${reserva} for update nowait`.then(
          () => "livre",
          (e: unknown) => codigo(e),
        );
        await x`commit`;
        const id = await confirmacao;
        await a`commit`;
        expect({ estado, pedidoLivre }).toEqual({ estado: "esperando", pedidoLivre: "livre" });
        expect(id).toBe(reserva.slice("reserva:".length));
      } finally {
        await Promise.all([base.end(), x.end(), a.end()]);
      }
    });
  },
);
