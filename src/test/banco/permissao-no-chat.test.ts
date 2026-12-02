// @vitest-environment node
// O pedido de permissão para ligar e a resposta do lead no chat (nina_permissao_no_chat_tipo e
// nina_permissao_no_chat_funcoes): mensagens do tipo 'permissao_ligacao' que não tiram a conversa
// da Ciranda nem armam a Ciranda de texto. Pulado enquanto o banco não tem os envios.
// Os ajustes da revisão (nina_permissao_no_chat_ajustes, 3º envio): o pedido que falha, o
// devolver_para_nina, o Dashboard, a janela de 24 h e o lembrete pendente; e a trava dele (parte do
// texto mais recente de cada função na base). Pulados enquanto o envio não está na base nem em
// NINA_SQL_EXTRA (o rascunho fica fora do repositório até o agente do Lovable aplicar). Desde
// 24/11/2026, o 3º envio vai em 6 partes (nina_permissao_no_chat_ajustes_1 a _6, a v13 repartida
// para caber numa mensagem ao agente do Lovable): em NINA_SQL_EXTRA, as 6, em ordem, separadas por
// vírgula.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";

import { traduzirMeta } from "../../features/mensageria/gateways/meta/traduzir";
import {
  arquivosBase,
  arquivosExtra,
  arquivosMigrations,
  montarBase,
  PASTA_BASE,
  TEMPO_TESTE,
  temFuncao,
  usarBanco,
  type Banco,
  type Linha,
} from "./montar";

const base = await montarBase();
const t = usarBanco(base);
const temEstrutura = temFuncao(base, "ligacao_permissao_registrar");
const temAjustes = base.aplicados.some((a) => a.includes("nina_permissao_no_chat_ajustes"));
// v8 do 3º envio: registrar antes de enviar (a reserva, a confirmação e a resposta)
const temReserva = temFuncao(base, "ligacao_permissao_confirmar");

// As partes do 3º envio, em ordem (na base e nas migrations do Lovable, ou em NINA_SQL_EXTRA), e a
// base de antes da 1ª, para provar a trava: com a cópia já na base, corta pelo nome da 1ª (ela e o
// que vem depois ficam fora); senão, a base inteira, sem NINA_SQL_EXTRA nem as migrations ainda sem
// cópia.
const NOME_AJUSTES = "nina_permissao_no_chat_ajustes";
const ajustesNaBase = (await arquivosMigrations()).filter((a) =>
  basename(a).includes(NOME_AJUSTES),
);
const arqsAjustes = ajustesNaBase.length
  ? ajustesNaBase
  : arquivosExtra().filter((a) => basename(a).includes(NOME_AJUSTES));
const arqAjustes = arqsAjustes[0];
const copiaNaBase =
  arqAjustes && (await arquivosBase()).includes(arqAjustes) ? basename(arqAjustes) : null;
const baseSem = arqAjustes
  ? await montarBase({
      semExtra: true,
      filtroMigrations: (nome) => (copiaNaBase ? nome < copiaNaBase : !nome.includes(NOME_AJUSTES)),
    })
  : null;

let seq = 0;
async function cenario() {
  seq += 1;
  const [{ id: cx }] = await t.sql(
    `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em, parametros)
     values ('meta', 'Conexão de teste', '10654035224${seq}', true, 'conectada', now() - interval '1 hour',
             '{"ligacoes": {"situacao": "ativa"}}'::jsonb)
     returning id`,
  );
  await t.sql(
    `update public.configuracao set onboarding_concluido_em = now() - interval '1 hour' where id = 1`,
  );
  const [r] = await t.sql(`select * from public.registrar_entrada($1, $2::jsonb, $3, $4::jsonb)`, [
    cx,
    JSON.stringify([{ tipo: "telefone", valor: `55119000006${String(seq).padStart(2, "0")}` }]),
    "Carlos",
    JSON.stringify({
      id_externo: `wamid.lead${seq}`,
      tipo: "texto",
      texto: "Oi",
      momento: new Date(Date.now() - 600_000).toISOString(),
    }),
  ]);
  return {
    cx: cx as string,
    conversa: r.conversa_id as string,
    tel: `55119000006${String(seq).padStart(2, "0")}`,
  };
}

async function conversa(id: string) {
  const [c] = await t.sql(
    `select modo, nao_lidas, ultima_do_lead_em, responder_apos, ultima_mensagem_preview
       from public.conversas where id = $1`,
    [id],
  );
  return c as Record<string, unknown>;
}

async function registrar(conv: string, cx: string, wamid: string) {
  const [r] = await t.como("service_role", null, (q) =>
    q(`select public.ligacao_permissao_registrar($1, $2, $3, null, $4, now()) as id`, [
      conv,
      cx,
      wamid,
      "Podemos te ligar por aqui, pelo WhatsApp?",
    ]),
  );
  return r.id as string;
}

async function admin(email: string) {
  return t.criarUsuario(email, "Admin");
}

async function responder(cx: string, wamid: string, resposta = "aceitou") {
  const [r] = await t.como("service_role", null, (q) =>
    q(
      `select public.ligacao_permissao_responder($1, $2, $3, false, now() + interval '7 days', now(), $4) as n`,
      [cx, wamid, resposta, "Permitiu ligações por 7 dias"],
    ),
  );
  return r.n as number;
}

describe.skipIf(!temEstrutura)(
  "banco: a permissão para ligar no chat",
  { timeout: TEMPO_TESTE },
  () => {
    it("o pedido vira mensagem de saída enviada, com o wamid, sem tirar a conversa da Ciranda; uma vez só", async () => {
      const { cx, conversa: conv } = await cenario();
      const antes = await conversa(conv);
      const id = await registrar(conv, cx, "wamid.pedido1");
      expect(await registrar(conv, cx, "wamid.pedido1")).toBe(id);
      const msgs = await t.sql(
        `select direcao, origem, tipo, status, id_gateway from public.mensagens
        where conversa_id = $1 and tipo = 'permissao_ligacao'`,
        [conv],
      );
      expect(msgs).toEqual([
        {
          direcao: "saida",
          origem: "nina",
          tipo: "permissao_ligacao",
          status: "enviada",
          id_gateway: "wamid.pedido1",
        },
      ]);
      const depois = await conversa(conv);
      expect(depois["modo"]).toBe(antes["modo"]);
      expect(depois["responder_apos"]).toEqual(antes["responder_apos"]);
      expect(depois["ultima_mensagem_preview"]).toContain("Podemos te ligar");
      // o status da Meta casa na mensagem do pedido
      const [s] = await t.como("service_role", null, (q) =>
        q(`select public.atualizar_status($1, $2, 'entregue', now()) as n`, [cx, "wamid.pedido1"]),
      );
      expect(Number(s.n)).toBe(1);
    });

    it("a resposta vira mensagem do lead (não lida) sem armar a Ciranda; uma vez só", async () => {
      const { cx, conversa: conv } = await cenario();
      await registrar(conv, cx, "wamid.pedido2");
      const antes = await conversa(conv);
      expect(await responder(cx, "wamid.pedido2")).toBe(1);
      expect(await responder(cx, "wamid.pedido2")).toBe(1);
      const msgs = await t.sql(
        `select direcao, origem, texto from public.mensagens
        where conversa_id = $1 and tipo = 'permissao_ligacao' order by momento`,
        [conv],
      );
      expect(msgs.map((m) => m.direcao)).toEqual(["saida", "entrada"]);
      expect(msgs[1]).toMatchObject({ origem: "lead", texto: "Permitiu ligações por 7 dias" });
      const depois = await conversa(conv);
      expect(depois["nao_lidas"]).toBe((antes["nao_lidas"] as number) + 1);
      expect(depois["responder_apos"]).toEqual(antes["responder_apos"]);
      const [p] = await t.sql(
        `select resposta, permanente, mensagem_id is not null as tem_pedido, resposta_mensagem_id is not null as tem_resposta
         from public.ligacao_permissoes where id_gateway = 'wamid.pedido2'`,
      );
      expect(p).toEqual({
        resposta: "aceitou",
        permanente: false,
        tem_pedido: true,
        tem_resposta: true,
      });
    });

    it("a resposta de um pedido que não está gravado: 0 (o webhook repete)", async () => {
      const { cx } = await cenario();
      expect(await responder(cx, "wamid.nao_existe")).toBe(0);
    });
  },
);

describe.skipIf(!temEstrutura || !temAjustes)(
  "banco: a permissão para ligar no chat, os ajustes da revisão",
  { timeout: TEMPO_TESTE },
  () => {
    it("o pedido que a Meta marca 'falhou' não tira a conversa da Ciranda", async () => {
      const { cx, conversa: conv } = await cenario();
      await registrar(conv, cx, "wamid.falha1");
      const [s] = await t.como("service_role", null, (q) =>
        q(`select public.atualizar_status($1, 'wamid.falha1', 'falhou', now()) as n`, [cx]),
      );
      expect(Number(s.n)).toBe(1);
      const [m] = await t.sql(
        `select status from public.mensagens where conversa_id = $1 and tipo = 'permissao_ligacao'`,
        [conv],
      );
      expect(m.status).toBe("falhou");
      const c = await t.sql(
        `select modo, motivo_humano, aguardando_humano_desde from public.conversas where id = $1`,
        [conv],
      );
      expect(c).toEqual([{ modo: "nina", motivo_humano: null, aguardando_humano_desde: null }]);
      const ev = await t.sql(`select tipo from public.conversa_eventos where conversa_id = $1`, [
        conv,
      ]);
      expect(ev).toEqual([]);
    });

    it("a bolha da Ciranda que falha continua passando a conversa para a equipe", async () => {
      const { cx, conversa: conv } = await cenario();
      const [{ id: rod }] = await t.sql(
        `insert into public.rodadas (conversa_id, status, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'concluida', 0, 1, false, now(), now()) returning id`,
        [conv],
      );
      await t.sql(
        `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, id_gateway, rodada_id)
         values ($1, $2, 'saida', 'nina', 'texto', 'Olá!', 'enviada', 'wamid.bolha1', $3)`,
        [conv, cx, rod],
      );
      await t.como("service_role", null, (q) =>
        q(`select public.atualizar_status($1, 'wamid.bolha1', 'falhou', now())`, [cx]),
      );
      const [c] = await t.sql(`select modo, motivo_humano from public.conversas where id = $1`, [
        conv,
      ]);
      expect(c).toEqual({ modo: "humano", motivo_humano: "envio_falhou" });
    });

    it("o devolver_para_nina depois do pedido continua armando a Ciranda para o lead que esperava", async () => {
      const { cx, conversa: conv } = await cenario();
      // a equipe está com a conversa; o lead escreveu "Oi" e ninguém respondeu
      await t.sql(
        `update public.conversas set modo = 'humano', responder_apos = null where id = $1`,
        [conv],
      );
      await registrar(conv, cx, "wamid.devolver1");
      const uid = await admin("admin-devolver@teste.local");
      await t.como("authenticated", uid, (q) => q(`select public.devolver_para_nina($1)`, [conv]));
      const [c] = await t.sql(
        `select modo, responder_apos is not null as armado from public.conversas where id = $1`,
        [conv],
      );
      expect(c).toEqual({ modo: "nina", armado: true });
    });

    it("o devolver_para_nina não arma a Ciranda só pela resposta ao pedido", async () => {
      const { cx, conversa: conv } = await cenario();
      // a Ciranda já respondeu o "Oi"; depois, o pedido e a resposta do lead
      const [{ id: rod }] = await t.sql(
        `insert into public.rodadas (conversa_id, status, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'concluida', 0, 1, false, now(), now()) returning id`,
        [conv],
      );
      await t.sql(
        `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, id_gateway, rodada_id)
         values ($1, $2, 'saida', 'nina', 'texto', 'Olá!', 'enviada', 'wamid.ola1', $3)`,
        [conv, cx, rod],
      );
      await t.sql(
        `update public.conversas set modo = 'humano', responder_apos = null where id = $1`,
        [conv],
      );
      await registrar(conv, cx, "wamid.devolver2");
      await responder(cx, "wamid.devolver2");
      const uid = await admin("admin-devolver2@teste.local");
      await t.como("authenticated", uid, (q) => q(`select public.devolver_para_nina($1)`, [conv]));
      const [c] = await t.sql(`select modo, responder_apos from public.conversas where id = $1`, [
        conv,
      ]);
      expect(c).toEqual({ modo: "nina", responder_apos: null });
    });

    it("o dashboard ignora o pedido e a resposta", async () => {
      const { cx, conversa: conv } = await cenario();
      await t.sql(
        `update public.conversas set modo = 'humano', responder_apos = null where id = $1`,
        [conv],
      );
      await registrar(conv, cx, "wamid.dash1");
      await responder(cx, "wamid.dash1");
      const uid = await admin("admin-dash@teste.local");
      const [d] = await t.como("authenticated", uid, (q) =>
        q(
          `select public.dashboard_periodo(now() - interval '1 day', now() + interval '1 hour', now()) as d`,
        ),
      );
      const [k] = await t.como("authenticated", uid, (q) =>
        q(
          `select public.dashboard_custo(now() - interval '1 day', now() + interval '1 hour') as d`,
        ),
      );
      const x = d.d as Record<string, unknown>;
      expect(x["respostaNinaS"]).toBeNull();
      expect(x["enviadas"]).toBe(0);
      expect(x["recebidas"]).toBe(1); // só o "Oi"
      expect(x["enviadasPorOrigem"]).toEqual({ nina: 0, humano_tela: 0, humano_celular: 0 });
      expect(x["primeiraRespostaS"]).toBeNull();
      expect((k.d as Record<string, unknown>)["conversasComNina"]).toBe(0);
    });

    it("a resposta não mexe na janela de 24 h nem põe a conversa em espera", async () => {
      const { cx, conversa: conv } = await cenario();
      // conversa humana sem responsável (atendida pelo celular) e fora de "Precisam de você"
      await t.sql(
        `update public.conversas set modo = 'humano', responsavel_id = null,
                aguardando_humano_desde = null, responder_apos = null where id = $1`,
        [conv],
      );
      await registrar(conv, cx, "wamid.janela1");
      const antes = await conversa(conv);
      expect(await responder(cx, "wamid.janela1")).toBe(1);
      const depois = await conversa(conv);
      expect(depois["ultima_do_lead_em"]).toEqual(antes["ultima_do_lead_em"]);
      expect(depois["nao_lidas"]).toBe((antes["nao_lidas"] as number) + 1);
      const [c] = await t.sql(
        `select aguardando_humano_desde from public.conversas where id = $1`,
        [conv],
      );
      expect(c.aguardando_humano_desde).toBeNull();
    });

    it("o funil e a Ciranda conversando agora também ignoram o pedido e a resposta", async () => {
      const { cx, conversa: conv } = await cenario();
      // o "Oi" foi há 8 dias: o lead está calado; o pedido e a resposta são de agora
      await t.sql(
        `update public.mensagens set momento = now() - interval '8 days' where conversa_id = $1`,
        [conv],
      );
      await t.sql(
        `update public.contatos set primeira_mensagem_em = now() - interval '8 days'
          where id = (select contato_id from public.conversas where id = $1)`,
        [conv],
      );
      await registrar(conv, cx, "wamid.funil1");
      await responder(cx, "wamid.funil1");
      const uid = await admin("admin-funil@teste.local");
      const [f] = await t.como("authenticated", uid, (q) =>
        q(
          `select public.dashboard_funil(now() - interval '9 days', now() + interval '1 hour', now()) as d`,
        ),
      );
      const etapas = (f.d as { etapas: Record<string, unknown>[] }).etapas;
      const soma = (k: "recebidas" | "enviadas") =>
        etapas.reduce((n, e) => n + Number((e["mensagens"] as Record<string, number>)[k]), 0);
      expect(soma("recebidas")).toBe(1); // só o "Oi"
      expect(soma("enviadas")).toBe(0);
      const semResposta = etapas.reduce(
        (n, e) => n + Number((e["abandonaram"] as Record<string, number>)["semResposta"]),
        0,
      );
      expect(semResposta).toBe(1); // a resposta ao pedido não tira o lead do calado
      const [a] = await t.como("authenticated", uid, (q) =>
        q(`select public.dashboard_agora() as d`),
      );
      expect((a.d as { ninaAtiva: { conversas: number } }).ninaAtiva.conversas).toBe(0);
    });

    it("a dashboard_periodo continua com o filtro dos retornos (base 0046)", async () => {
      const [p] = await t.sql(
        `select p.prosrc from pg_proc p
          where p.oid = 'public.dashboard_periodo(timestamptz, timestamptz, timestamptz)'::regprocedure`,
      );
      expect(p.prosrc).toContain("r0.retorno_id is not null");
      expect(p.prosrc).toContain("permissao_ligacao");
    });

    it("a resposta apaga o lembrete pendente da conversa; o retorno combinado e o lembrete de outra conversa ficam", async () => {
      const { cx, conversa: conv } = await cenario();
      const [o] = await t.sql(
        `select * from public.registrar_entrada($1, $2::jsonb, 'Bia', $3::jsonb)`,
        [
          cx,
          JSON.stringify([
            { tipo: "telefone", valor: `55119000007${String(seq).padStart(2, "0")}` },
          ]),
          JSON.stringify({
            id_externo: `wamid.outra${seq}`,
            tipo: "texto",
            texto: "Oi",
            momento: new Date().toISOString(),
          }),
        ],
      );
      const outra = o.conversa_id as string;
      const lembrete = (c: string) =>
        t.sql(
          `insert into public.retornos (conversa_id, tipo, vence_em, expira_em, lembrete_horas)
           values ($1, 'lembrete', now() + interval '3 hours', now() + interval '5 hours', 3) returning id`,
          [c],
        );
      const [{ id: lemb }] = await lembrete(conv);
      const [{ id: lembOutra }] = await lembrete(outra);
      const [{ id: ret }] = await t.sql(
        `insert into public.retornos (conversa_id, tipo, vence_em, expira_em, motivo)
         values ($1, 'retorno', now() - interval '1 minute', now() + interval '3 hours', 'Retomar a proposta')
         returning id`,
        [conv],
      );
      await registrar(conv, cx, "wamid.lembrete1");
      expect(await responder(cx, "wamid.lembrete1")).toBe(1);
      const linhas = await t.sql(`select id, status from public.retornos order by criado_em, id`);
      const ids = linhas.map((l) => l.id);
      expect(ids).not.toContain(lemb);
      expect(linhas).toContainEqual({ id: lembOutra, status: "pendente" });
      expect(linhas).toContainEqual({ id: ret, status: "pendente" });
      // o retorno combinado continua podendo sair na hora (a resposta não o trava)
      await t.sql(`update public.conversas set responder_apos = null where id = $1`, [conv]);
      const prontos = await t.sql(`select retorno_id from public.retornos_prontos()`);
      expect(prontos.map((r) => r.retorno_id)).toContain(ret);
      // a resposta repetida da Meta não apaga o lembrete armado depois dela (um silêncio novo)
      const [{ id: depois }] = await lembrete(conv);
      expect(await responder(cx, "wamid.lembrete1")).toBe(1);
      const [d] = await t.sql(`select status from public.retornos where id = $1`, [depois]);
      expect(d).toEqual({ status: "pendente" });
    });

    // Achado 3 da revisão do Sol 6.2: a sequência no banco. O que o servidor faz com a rodada que só
    // lê o aceite está em src/features/mensageria/ia/responder.test.ts ("a Ciranda retoma a fala").
    it("a retomada: a resposta da Ciranda falha, a equipe pede a permissão e o lead aceita, a equipe devolve; a rodada nova só lê o aceite, e o lead tem fala sem resposta", async () => {
      const { cx, conversa: conv } = await cenario();
      const servidor = (texto: string, params: unknown[] = []) =>
        t.como("service_role", null, (q) => q(texto, params));
      const armar = () =>
        t.sql(
          `update public.conversas set responder_apos = now() - interval '1 second' where id = $1`,
          [conv],
        );
      // 1. o lead escreve, e a rodada da Ciranda lê o "Oi"
      await armar();
      const [r1] = await servidor(`select * from public.pegar_rodadas(10)`);
      expect(r1.conversa_id).toBe(conv);
      // 2. a resposta da Ciranda falha no envio: a equipe assume
      await servidor(`select public.concluir_rodada($1, $2::jsonb, '[]'::jsonb, 1)`, [
        r1.id,
        JSON.stringify([{ texto: "Oi! O plano custa R$ 1.000." }]),
      ]);
      await t.sql(
        `update public.mensagens set status = 'falhou', erro = 'teste' where rodada_id = $1 and direcao = 'saida'`,
        [r1.id],
      );
      const [c1] = await t.sql(`select modo, motivo_humano from public.conversas where id = $1`, [
        conv,
      ]);
      expect(c1).toEqual({ modo: "humano", motivo_humano: "envio_falhou" });
      // 3. a equipe pede a permissão e o lead aceita
      await registrar(conv, cx, "wamid.retomada1");
      expect(await responder(cx, "wamid.retomada1")).toBe(1);
      // 4. a equipe devolve: a Ciranda fica armada pela fala do lead sem resposta
      const uid = await admin("admin-retomada@teste.local");
      await t.como("authenticated", uid, (q) => q(`select public.devolver_para_nina($1)`, [conv]));
      const [c2] = await t.sql(
        `select modo, responder_apos is not null as armado from public.conversas where id = $1`,
        [conv],
      );
      expect(c2).toEqual({ modo: "nina", armado: true });
      await armar();
      const [r3] = await servidor(`select * from public.pegar_rodadas(10)`);
      expect(r3.conversa_id).toBe(conv);
      // a rodada nova só lê o aceite; o "Oi" ficou na rodada da resposta que falhou
      const entradas = await t.sql(
        `select tipo::text as tipo, rodada_id from public.mensagens
          where conversa_id = $1 and direcao = 'entrada' order by criado_em`,
        [conv],
      );
      expect(entradas).toEqual([
        { tipo: "texto", rodada_id: r1.id },
        { tipo: "permissao_ligacao", rodada_id: r3.id },
      ]);
      // a regra do servidor (temFalaSemResposta, a mesma do devolver_para_nina): a última entrada
      // que não é a resposta é mais nova que a última saída que saiu (sem o pedido)
      const [f] = await t.sql(
        `select (select max(m.criado_em) from public.mensagens m
                  where m.conversa_id = $1 and m.direcao = 'entrada' and m.tipo <> 'permissao_ligacao')
                > coalesce((select max(m.criado_em) from public.mensagens m
                             where m.conversa_id = $1 and m.direcao = 'saida'
                               and m.tipo <> 'permissao_ligacao' and m.status not in ('cancelada', 'falhou')),
                           '-infinity'::timestamptz) as pendente`,
        [conv],
      );
      expect(f.pendente).toBe(true);
    });

    // v3 (achado 1 da revisão do Sol 6.2): o Dashboard ainda contava a permissão no "esfriando" e
    // nas não lidas
    async function agora(uid: string) {
      const [a] = await t.como("authenticated", uid, (q) =>
        q(`select public.dashboard_agora() as d`),
      );
      return a.d as { esfriando: number; naoLidas: { conversas: number; mensagens: number } };
    }

    it("o pedido dentro da janela e a resposta não fazem o lead esfriar (a última mensagem de conversa); a fala da Ciranda, sim", async () => {
      const { cx, conversa: conv } = await cenario();
      // o "Oi" do lead foi há 25 h; o pedido saiu dentro da janela, há 23 h; a resposta, agora
      await t.sql(
        `update public.mensagens set momento = now() - interval '25 hours' where conversa_id = $1`,
        [conv],
      );
      await t.sql(
        `update public.conversas set ultima_do_lead_em = now() - interval '25 hours',
                ultima_mensagem_em = now() - interval '25 hours' where id = $1`,
        [conv],
      );
      const uid = await admin("admin-esfriando@teste.local");
      expect((await agora(uid)).esfriando).toBe(0);
      await t.como("service_role", null, (q) =>
        q(
          `select public.ligacao_permissao_registrar($1, $2, 'wamid.esfria1', null, $3, now() - interval '23 hours')`,
          [conv, cx, "Podemos te ligar por aqui, pelo WhatsApp?"],
        ),
      );
      expect((await agora(uid)).esfriando).toBe(0);
      expect(await responder(cx, "wamid.esfria1")).toBe(1);
      expect((await agora(uid)).esfriando).toBe(0);
      // contraprova: a Ciranda escreveu depois do lead (há 24 h e meia), e o lead não respondeu
      const [{ id: rod }] = await t.sql(
        `insert into public.rodadas (conversa_id, status, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'concluida', 1, 1, false, now(), now()) returning id`,
        [conv],
      );
      await t.sql(
        `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, id_gateway, rodada_id, momento)
         values ($1, $2, 'saida', 'nina', 'texto', 'Conseguiu ver?', 'enviada', 'wamid.nina-esfria', $3,
                 now() - interval '24 hours 30 minutes')`,
        [conv, cx, rod],
      );
      expect((await agora(uid)).esfriando).toBe(1);
    });

    it("as não lidas do Dashboard não contam a resposta ao pedido; o chat conta", async () => {
      const { cx, conversa: conv } = await cenario(); // o "Oi": 1 não lida
      const uid = await admin("admin-naolidas@teste.local");
      // as entradas em ordem de chegada, sem depender do relógio do banco de teste
      const ordenar = () =>
        t.sql(
          `update public.mensagens m set criado_em = now() - make_interval(secs => 100 - x.n)
             from (select id, row_number() over (order by criado_em, momento, id) as n
                     from public.mensagens where conversa_id = $1) x
            where m.id = x.id`,
          [conv],
        );
      await registrar(conv, cx, "wamid.nl1");
      expect(await responder(cx, "wamid.nl1")).toBe(1);
      await ordenar();
      expect((await conversa(conv))["nao_lidas"]).toBe(2);
      expect((await agora(uid)).naoLidas).toEqual({ conversas: 1, mensagens: 1 });
      // lida a conversa, só a resposta de outro pedido: o chat mostra 1; o Dashboard, nada
      await t.como("authenticated", uid, (q) => q(`select public.marcar_lida($1)`, [conv]));
      await registrar(conv, cx, "wamid.nl2");
      expect(await responder(cx, "wamid.nl2")).toBe(1);
      await ordenar();
      expect((await conversa(conv))["nao_lidas"]).toBe(1);
      expect((await agora(uid)).naoLidas).toEqual({ conversas: 0, mensagens: 0 });
      // a ligação feita pela empresa grava uma entrada que não é não lida (ligacao_iniciar_saida)
      const [{ id: ag }] = await t.sql(
        `insert into public.ligacao_agentes (nome, atende, duracao_max_s) values ('Ciranda', true, 600) returning id`,
      );
      const [s] = await t.como("service_role", null, (q) =>
        q(`select * from public.ligacao_iniciar_saida($1, $2, now())`, [conv, ag]),
      );
      expect(s.permitida).toBe(true);
      await ordenar();
      expect((await conversa(conv))["nao_lidas"]).toBe(1);
      expect((await agora(uid)).naoLidas).toEqual({ conversas: 0, mensagens: 0 });
      // o lead escreve de verdade: 2 no chat, 1 no Dashboard
      await t.sql(`select * from public.registrar_entrada($1, $2::jsonb, 'Carlos', $3::jsonb)`, [
        cx,
        JSON.stringify([{ tipo: "telefone", valor: `55119000006${String(seq).padStart(2, "0")}` }]),
        JSON.stringify({
          id_externo: `wamid.lead-nl${seq}`,
          tipo: "texto",
          texto: "Pode ligar",
          momento: new Date().toISOString(),
        }),
      ]);
      await ordenar();
      expect((await conversa(conv))["nao_lidas"]).toBe(2);
      expect((await agora(uid)).naoLidas).toEqual({ conversas: 1, mensagens: 1 });
    });

    // v4 (achado 2a da 3ª revisão do Sol 6.2): a v3 recontava as não lidas pelas últimas entradas em
    // ordem de criado_em, que é o início da transação. A resposta gravada numa transação aberta antes
    // de uma fala do lead que a equipe já leu ficava "antes" dela, e a fala lida contava como não
    // lida. O PGlite tem uma conexão só: a transação aberta antes é imitada pelo criado_em da resposta
    // (o now() dela), posto antes do da fala. Com a v4, o nao_lidas_permissao é gravado junto com o
    // nao_lidas, sob a trava da conversa, e a ordem não importa
    it("as não lidas do Dashboard não dependem da ordem do criado_em: a resposta gravada numa transação aberta antes de uma fala já lida não faz a fala contar", async () => {
      const { cx, conversa: conv } = await cenario();
      const uid = await admin("admin-nl-trava@teste.local");
      await registrar(conv, cx, "wamid.nl-trava1");
      const [fala] = await t.sql(
        `select * from public.registrar_entrada($1, $2::jsonb, 'Carlos', $3::jsonb)`,
        [
          cx,
          JSON.stringify([
            { tipo: "telefone", valor: `55119000006${String(seq).padStart(2, "0")}` },
          ]),
          JSON.stringify({
            id_externo: `wamid.fala-nl-trava${seq}`,
            tipo: "texto",
            texto: "Pode me ligar amanhã?",
            momento: new Date().toISOString(),
          }),
        ],
      );
      // a equipe lê a conversa (a fala e o "Oi")
      await t.como("authenticated", uid, (q) => q(`select public.marcar_lida($1)`, [conv]));
      expect((await agora(uid)).naoLidas).toEqual({ conversas: 0, mensagens: 0 });
      // a resposta ao pedido chega de uma transação aberta antes da fala
      expect(await responder(cx, "wamid.nl-trava1")).toBe(1);
      await t.sql(
        `update public.mensagens set criado_em = (select criado_em from public.mensagens where id = $2) - interval '1 second'
          where conversa_id = $1 and direcao = 'entrada' and tipo = 'permissao_ligacao'`,
        [conv, fala.mensagem_id],
      );
      expect((await conversa(conv))["nao_lidas"]).toBe(1); // o chat: a resposta
      expect((await agora(uid)).naoLidas).toEqual({ conversas: 0, mensagens: 0 });
      const [c] = await t.sql(`select nao_lidas_permissao from public.conversas where id = $1`, [
        conv,
      ]);
      expect(c.nao_lidas_permissao).toBe(1);
      // lida de novo, as duas contas zeram juntas
      await t.como("authenticated", uid, (q) => q(`select public.marcar_lida($1)`, [conv]));
      const [z] = await t.sql(
        `select nao_lidas, nao_lidas_permissao from public.conversas where id = $1`,
        [conv],
      );
      expect(z).toEqual({ nao_lidas: 0, nao_lidas_permissao: 0 });
    });

    // v4 (achado 2b da 3ª revisão do Sol 6.2): quando a última da conversa é o pedido, o "esfriando"
    // procura a mais nova antes dele; a v3 achava a saída apagada (a prévia da conversa não a conta)
    it("o esfriando não recupera a saída apagada quando o pedido é a última mensagem", async () => {
      const { cx, conversa: conv } = await cenario();
      await t.sql(
        `update public.mensagens set momento = now() - interval '25 hours' where conversa_id = $1`,
        [conv],
      );
      await t.sql(
        `update public.conversas set ultima_do_lead_em = now() - interval '25 hours',
                ultima_mensagem_em = now() - interval '25 hours' where id = $1`,
        [conv],
      );
      const uid = await admin("admin-esfria-apagada@teste.local");
      // a Ciranda escreveu depois do lead (há 24 h e meia): esfriando
      const [{ id: rod }] = await t.sql(
        `insert into public.rodadas (conversa_id, status, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'concluida', 1, 1, false, now(), now()) returning id`,
        [conv],
      );
      const [{ id: saida }] = await t.sql(
        `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, id_gateway, rodada_id, momento)
         values ($1, $2, 'saida', 'nina', 'texto', 'Conseguiu ver?', 'enviada', 'wamid.nina-apagada', $3,
                 now() - interval '24 hours 30 minutes') returning id`,
        [conv, cx, rod],
      );
      expect((await agora(uid)).esfriando).toBe(1);
      // a saída é apagada: a prévia volta para a fala do lead, e o lead não esfria mais
      await t.sql(`update public.mensagens set apagada_em = now() where id = $1`, [saida]);
      expect((await agora(uid)).esfriando).toBe(0);
      // o pedido (dentro da janela) vira a última mensagem: continua 0
      await t.como("service_role", null, (q) =>
        q(
          `select public.ligacao_permissao_registrar($1, $2, 'wamid.esfria-apagada', null, $3, now() - interval '23 hours')`,
          [conv, cx, "Podemos te ligar por aqui, pelo WhatsApp?"],
        ),
      );
      expect((await agora(uid)).esfriando).toBe(0);
    });

    // v4 (achado 3 da 3ª revisão do Sol 6.2): o gatilho de inserção procura a 1ª entrada pendente do
    // lote para o teto de 60 s. A resposta ao pedido, solta (ela não arma) e antiga, virava a 1ª
    // quando chegava a 2ª fala do lead, e a 2ª fala não renovava os 8 s de espera
    it("a resposta antiga ao pedido, solta, não é a 1ª do lote: a 2ª fala do lead renova os 8 s", async () => {
      const { cx, conversa: conv } = await cenario();
      // o "Oi" já foi lido por uma rodada de há 2 min, e a Ciranda não está armada
      const [{ id: rod }] = await t.sql(
        `insert into public.rodadas (conversa_id, status, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'concluida', 1, 1, false, now() - interval '2 minutes', now() - interval '2 minutes') returning id`,
        [conv],
      );
      await t.sql(
        `update public.mensagens set rodada_id = $2 where conversa_id = $1 and direcao = 'entrada'`,
        [conv, rod],
      );
      await t.sql(`update public.conversas set responder_apos = null where id = $1`, [conv]);
      // o pedido (rodada administrativa) há 60 s, e a resposta há 55 s, solta
      await registrar(conv, cx, "wamid.lote1");
      await t.sql(
        `update public.rodadas set iniciada_em = now() - interval '60 seconds', terminada_em = now() - interval '60 seconds'
          where conversa_id = $1 and id <> $2`,
        [conv, rod],
      );
      expect(await responder(cx, "wamid.lote1")).toBe(1);
      await t.sql(
        `update public.mensagens set criado_em = now() - interval '55 seconds'
          where conversa_id = $1 and direcao = 'entrada' and tipo = 'permissao_ligacao'`,
        [conv],
      );
      expect((await conversa(conv))["responder_apos"]).toBeNull();
      const fala = (texto: string) =>
        t.sql(`select * from public.registrar_entrada($1, $2::jsonb, 'Carlos', $3::jsonb)`, [
          cx,
          JSON.stringify([
            { tipo: "telefone", valor: `55119000006${String(seq).padStart(2, "0")}` },
          ]),
          JSON.stringify({
            id_externo: `wamid.lote-${texto}-${seq}`,
            tipo: "texto",
            texto,
            momento: new Date().toISOString(),
          }),
        ]);
      // a 1ª fala do lead chegou há 6 s (a espera dela vai até daqui a 2 s)
      const [f1] = await fala("Oi de novo");
      await t.sql(
        `update public.mensagens set criado_em = now() - interval '6 seconds' where id = $1`,
        [f1.mensagem_id],
      );
      await t.sql(
        `update public.conversas set responder_apos = now() + interval '2 seconds' where id = $1`,
        [conv],
      );
      // a 2ª fala renova os 8 s (o teto de 60 s conta da 1ª fala, não da resposta ao pedido)
      await fala("Quero saber o preço");
      const [c] = await t.sql(
        `select responder_apos >= now() + interval '7 seconds' as renovou from public.conversas where id = $1`,
        [conv],
      );
      expect(c.renovou).toBe(true);
    });

    // v5 (achado 4 da 4ª revisão do Sol 6.2): a busca da 1ª entrada pendente do lote contava só as
    // soltas depois da rodada mais recente, e a rodada administrativa do pedido (criada já concluída,
    // no meio do lote) reiniciava o teto de 60 s
    /** Uma conversa com o "Oi" já lido (rodada de há 2 min) e a Ciranda desarmada; a fala do lead. */
    async function loteLimpo() {
      const c = await cenario();
      const [{ id: rod }] = await t.sql(
        `insert into public.rodadas (conversa_id, status, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'concluida', 1, 1, false, now() - interval '2 minutes', now() - interval '2 minutes') returning id`,
        [c.conversa],
      );
      await t.sql(
        `update public.mensagens set rodada_id = $2 where conversa_id = $1 and direcao = 'entrada'`,
        [c.conversa, rod],
      );
      await t.sql(`update public.conversas set responder_apos = null where id = $1`, [c.conversa]);
      const tel = `55119000006${String(seq).padStart(2, "0")}`;
      const fala = async (texto: string) => {
        const [f] = await t.sql(
          `select * from public.registrar_entrada($1, $2::jsonb, 'Carlos', $3::jsonb)`,
          [
            c.cx,
            JSON.stringify([{ tipo: "telefone", valor: tel }]),
            JSON.stringify({
              id_externo: `wamid.lote5-${texto}-${seq}`,
              tipo: "texto",
              texto,
              momento: new Date().toISOString(),
            }),
          ],
        );
        return f.mensagem_id as string;
      };
      /** Segundos até a Ciranda responder. */
      const espera = async () => {
        const [e] = await t.sql(
          `select extract(epoch from responder_apos - now())::float8 as s from public.conversas where id = $1`,
          [c.conversa],
        );
        return Number(e.s);
      };
      return { ...c, fala, espera };
    }

    it("o pedido de permissão no meio do lote não reinicia o teto de 60 s: a 2ª fala espera até os 60 s da 1ª", async () => {
      const { cx, conversa: conv, fala, espera } = await loteLimpo();
      // a 1ª fala chegou há 58 s (o lote dela vai até daqui a 2 s)
      const f1 = await fala("Oi de novo");
      await t.sql(
        `update public.mensagens set criado_em = now() - interval '58 seconds' where id = $1`,
        [f1],
      );
      await t.sql(
        `update public.conversas set responder_apos = now() + interval '2 seconds' where id = $1`,
        [conv],
      );
      // a equipe pede a permissão (a rodada administrativa nasce agora, no meio do lote)
      await registrar(conv, cx, "wamid.lote5");
      // a 2ª fala: o teto continua a 60 s da 1ª (a v4 dava 8 s)
      await fala("Quero saber o preço");
      const s = await espera();
      expect(s).toBeLessThan(3);
      expect(s).toBeGreaterThan(0);
    });

    it("a rodada vazia da D7 cujo registro de ligação foi solto continua cortando o lote (ela não tem saída): a fala renova os 8 s", async () => {
      const { conversa: conv, fala, espera } = await loteLimpo();
      // o registro da ligação, de há 5 min, lido pela rodada vazia da D7 de há 4 min e solto pelo
      // ligacao_rearmar_depois (rodada_id nulo), que armou a conversa
      await t.sql(
        `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, id_externo, momento, criado_em)
         select $1, c.conexao_id, 'entrada', 'lead', 'outro', '[ligação] não completada', 'recebida', 'ligacao:conv_d7', now() - interval '5 minutes', now() - interval '5 minutes'
           from public.conversas c where c.id = $1`,
        [conv],
      );
      await t.sql(
        `insert into public.rodadas (conversa_id, status, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'concluida', 0, 1, false, now() - interval '4 minutes', now() - interval '4 minutes')`,
        [conv],
      );
      await t.sql(`update public.conversas set responder_apos = now() where id = $1`, [conv]);
      await fala("Alô?");
      expect(await espera()).toBeGreaterThan(7);
    });

    // v5 (a varredura da 4ª revisão): a rodada administrativa e o pedido no Dashboard de problemas
    /** Uma conversa com uma falha da IA há 30 min, o pedido (rodada administrativa) há 20 e outra falha há 10. */
    async function falhasComPedido() {
      const { cx, conversa: conv } = await cenario();
      const uid = await admin(`problemas-v5-${seq}@teste.dev`);
      const falhou = (minutos: number) =>
        t.sql(
          `insert into public.rodadas (conversa_id, status, motivo, passos, tentativa, passou_humano, iniciada_em, terminada_em)
           values ($1, 'falhou', 'erro_provedor', 0, 1, false, now() - make_interval(mins => $2), now() - make_interval(mins => $2))`,
          [conv, minutos],
        );
      await falhou(30);
      await registrar(conv, cx, `wamid.prob${seq}`);
      await t.sql(
        `update public.rodadas set iniciada_em = now() - interval '20 minutes', terminada_em = now() - interval '20 minutes'
          where conversa_id = $1 and status = 'concluida'`,
        [conv],
      );
      await falhou(10);
      const problemas = async (de: string) => {
        const [r] = await t.como("authenticated", uid, (q) =>
          q(
            `select public.dashboard_problemas(now() - $1::interval, now() + interval '1 minute') as r`,
            [de],
          ),
        );
        return (r.r as { tipo: string; quantidade: number }[]).map((p) => [p.tipo, p.quantidade]);
      };
      return { cx, conv, uid, problemas };
    }

    it("dashboard_problemas: a rodada do pedido de permissão não separa as falhas seguidas da IA", async () => {
      const { problemas } = await falhasComPedido();
      expect(await problemas("1 hour")).toEqual([["falha_ia", 2]]);
    });

    it("dashboard_problemas: a rodada do pedido não é 'a última rodada concluída antes do período' (o problema que começou antes fica fora)", async () => {
      const { problemas } = await falhasComPedido();
      // o período começa entre o pedido e a 2ª falha: o problema começou antes, na 1ª falha
      expect(await problemas("15 minutes")).toEqual([]);
    });

    it("dashboard_problemas: o pedido de permissão que a Meta recusa não é falha de envio", async () => {
      const { cx, conversa: conv } = await cenario();
      const uid = await admin(`problemas-envio-v5-${seq}@teste.dev`);
      await registrar(conv, cx, "wamid.prob-envio");
      await t.como("service_role", null, (q) =>
        q(`select public.atualizar_status($1, 'wamid.prob-envio', 'falhou', now())`, [cx]),
      );
      const [r] = await t.como("authenticated", uid, (q) =>
        q(
          `select public.dashboard_problemas(now() - interval '1 hour', now() + interval '1 minute') as r`,
        ),
      );
      expect(r.r).toEqual([]);
    });

    // v6 (5ª revisão do Sol 6.2, achado 4): a rodada que só leu a resposta ao pedido e terminou sem
    // IA (concluída, sem passos) também não é a IA voltando
    /** Uma falha da IA há 30 min, a rodada que só leu o aceite há 20 (vazia) e outra falha há 10. */
    async function falhasComAceite() {
      const { cx, conversa: conv } = await cenario();
      const uid = await admin(`problemas-v6-${seq}@teste.dev`);
      const falhou = (minutos: number) =>
        t.sql(
          `insert into public.rodadas (conversa_id, status, motivo, passos, tentativa, passou_humano, iniciada_em, terminada_em)
           values ($1, 'falhou', 'erro_provedor', 0, 1, false, now() - make_interval(mins => $2), now() - make_interval(mins => $2))`,
          [conv, minutos],
        );
      await falhou(30);
      // o pedido (a rodada administrativa dele, há 25 min: a v5 já a deixa de fora) e o aceite
      await registrar(conv, cx, `wamid.aceite${seq}`);
      await t.sql(
        `update public.rodadas set iniciada_em = now() - interval '25 minutes', terminada_em = now() - interval '25 minutes'
          where conversa_id = $1 and status = 'concluida'`,
        [conv],
      );
      expect(await responder(cx, `wamid.aceite${seq}`)).toBe(1);
      // a rodada que só leu o aceite e terminou vazia (o servidor não achou fala sem resposta)
      const [{ id: soAceite }] = await t.sql(
        `insert into public.rodadas (conversa_id, status, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'concluida', 0, 1, false, now() - interval '20 minutes', now() - interval '20 minutes')
         returning id`,
        [conv],
      );
      await t.sql(
        `update public.mensagens set rodada_id = $2
          where conversa_id = $1 and direcao = 'entrada' and tipo = 'permissao_ligacao'`,
        [conv, soAceite],
      );
      await falhou(10);
      const problemas = async (de: string) => {
        const [r] = await t.como("authenticated", uid, (q) =>
          q(
            `select public.dashboard_problemas(now() - $1::interval, now() + interval '1 minute') as r`,
            [de],
          ),
        );
        return (r.r as { tipo: string; quantidade: number }[]).map((p) => [p.tipo, p.quantidade]);
      };
      return { conv, problemas };
    }

    it("dashboard_problemas: a rodada que só leu o aceite e terminou sem IA não separa as falhas seguidas da IA", async () => {
      const { problemas } = await falhasComAceite();
      expect(await problemas("1 hour")).toEqual([["falha_ia", 2]]);
    });

    it("dashboard_problemas: a rodada que só leu o aceite não é 'a última rodada concluída antes do período' (o problema que começou antes fica fora)", async () => {
      const { problemas } = await falhasComAceite();
      // o período começa entre o aceite e a 2ª falha: o problema começou antes, na 1ª falha
      expect(await problemas("15 minutes")).toEqual([]);
    });

    it("dashboard_problemas: a rodada que leu o aceite e respondeu com a IA (a retomada) continua separando as falhas", async () => {
      const { conv, problemas } = await falhasComAceite();
      await t.sql(
        `update public.rodadas set passos = 1 where conversa_id = $1 and status = 'concluida'
            and exists (select 1 from public.mensagens m where m.rodada_id = rodadas.id)
            and not exists (select 1 from public.mensagens m where m.rodada_id = rodadas.id and m.direcao = 'saida')`,
        [conv],
      );
      expect(await problemas("1 hour")).toEqual([
        ["falha_ia", 1],
        ["falha_ia", 1],
      ]);
    });

    it("pegar_rodadas: a rodada que só leu o aceite continua zerando a tentativa (ela passou pelo worker, de propósito)", async () => {
      const { cx, conversa: conv } = await cenario();
      await t.sql(
        `insert into public.rodadas (conversa_id, status, motivo, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'falhou', 'erro_provedor', 0, 1, false, now() - interval '3 minutes', now() - interval '3 minutes'),
                ($1, 'falhou', 'erro_provedor', 0, 2, false, now() - interval '2 minutes', now() - interval '2 minutes')`,
        [conv],
      );
      await registrar(conv, cx, "wamid.tentativa6");
      expect(await responder(cx, "wamid.tentativa6")).toBe(1);
      const [{ id: soAceite }] = await t.sql(
        `insert into public.rodadas (conversa_id, status, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'concluida', 0, 1, false, now() - interval '1 minute', now() - interval '1 minute')
         returning id`,
        [conv],
      );
      await t.sql(
        `update public.mensagens set rodada_id = $2
          where conversa_id = $1 and direcao = 'entrada' and tipo = 'permissao_ligacao'`,
        [conv, soAceite],
      );
      await t.sql(
        `update public.conversas set responder_apos = now() - interval '1 second' where id = $1`,
        [conv],
      );
      const rs = await t.como("service_role", null, (q) =>
        q(`select id, tentativa from public.pegar_rodadas(10)`),
      );
      expect(rs).toHaveLength(1);
      expect(rs[0].tentativa).toBe(1);
    });

    // v6 (achado 5): a RPC antiga do Dashboard, por datas, continua executável
    it("dashboard (a RPC antiga): o pedido de permissão não é a 1ª resposta ao lead", async () => {
      const { cx, conversa: conv } = await cenario();
      const uid = await admin(`dashboard-antiga-v6-${seq}@teste.dev`);
      const id = await registrar(conv, cx, "wamid.antiga6");
      // o pedido saiu 60 s depois da 1ª mensagem do lead; nenhuma outra saída
      await t.sql(
        `update public.mensagens m set momento = k.primeira_mensagem_em + interval '60 seconds'
           from public.conversas c join public.contatos k on k.id = c.contato_id
          where c.id = $1 and m.conversa_id = c.id and m.direcao = 'saida' and m.tipo = 'permissao_ligacao'`,
        [conv],
      );
      expect(id).toBeTruthy();
      const mediana = async () => {
        const [r] = await t.como("authenticated", uid, (q) =>
          q(
            `select public.dashboard(((now() at time zone 'America/Sao_Paulo')::date - 1), ((now() at time zone 'America/Sao_Paulo')::date + 1)) as r`,
          ),
        );
        return (r.r as Record<string, unknown>)["mediana_primeira_resposta_s"];
      };
      expect(await mediana()).toBeNull();
      // a resposta da Ciranda continua contando
      const [{ id: rodada }] = await t.sql(
        `insert into public.rodadas (conversa_id, status, passos, tentativa, passou_humano, iniciada_em, terminada_em)
         values ($1, 'concluida', 1, 1, false, now(), now()) returning id`,
        [conv],
      );
      await t.sql(
        `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, rodada_id, momento)
         select c.id, c.conexao_id, 'saida', 'nina', 'texto', 'Oi! Como posso ajudar?', 'enviada', $2,
                k.primeira_mensagem_em + interval '90 seconds'
           from public.conversas c join public.contatos k on k.id = c.contato_id where c.id = $1`,
        [conv, rodada],
      );
      expect(Number(await mediana())).toBe(90);
    });

    // v6 (achado 6): o caminho do eco duplicado do concluir_envio. O aviso de ligação não completada
    // sai pela conexão ativa, que pode ser de gateway com eco (a Meta trocada pela Evolution)
    /** O lead escreveu e ligou; a ligação não completou; o aviso sai pela Evolution. */
    async function avisoPelaEvolution() {
      const { cx, conversa: conv } = await cenario();
      const [{ telefone }] = await t.sql(
        `select k.telefone from public.conversas c join public.contatos k on k.id = c.contato_id where c.id = $1`,
        [conv],
      );
      const [{ id: ag }] = await t.sql(
        `insert into public.ligacao_agentes (nome, atende, duracao_max_s) values ('Ciranda', true, 600) returning id`,
      );
      const [lig] = await t.como("service_role", null, (q) =>
        q(
          `select * from public.ligacao_iniciar($1, $2::jsonb, 'Carlos', $3, $4, 'entrada', now() - interval '1 minute')`,
          [cx, JSON.stringify([{ tipo: "telefone", valor: telefone }]), `conv_eco${seq}`, ag],
        ),
      );
      expect(lig.conversa_id).toBe(conv);
      await t.como("service_role", null, (q) =>
        q(
          `select * from public.ligacao_encerrar($1, 'nao_completada', now(), null, 'nao_atendida', null, '[]'::jsonb, null)`,
          [`conv_eco${seq}`],
        ),
      );
      await t.sql(`update public.conexoes set ativa = false where id = $1`, [cx]);
      const [{ id: evo }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em)
         values ('evolution', 'Evolution', 'inst-eco${seq}', true, 'conectada', now() - interval '1 hour')
         returning id`,
      );
      return { conv, evo, telefone: telefone as string, ligacao: lig.ligacao_id as string };
    }

    /** O eco do envio volta como mensagem do celular (o gateway mudou o texto) e o envio conclui. */
    async function ecoDuplicado(evo: string, telefone: string, msgId: string, texto: string) {
      await t.como("service_role", null, (q) => q(`select id from public.pegar_envios(10)`));
      await t.como("service_role", null, (q) =>
        q(`select public.registrar_saida_celular($1, $2::jsonb, $3::jsonb) as id`, [
          evo,
          JSON.stringify([{ tipo: "telefone", valor: telefone }]),
          JSON.stringify({
            id_externo: `wamid.eco${seq}`,
            tipo: "texto",
            texto: `*${texto}*`,
            momento: new Date().toISOString(),
          }),
        ]),
      );
      await t.como("service_role", null, (q) =>
        q(`select public.concluir_envio($1, $2, null)`, [msgId, `wamid.eco${seq}`]),
      );
    }

    it("concluir_envio: no eco duplicado do aviso de ligação, a fala do lead que a rodada do aviso não leu continua armada", async () => {
      const { conv, evo, telefone, ligacao } = await avisoPelaEvolution();
      expect((await conversa(conv))["responder_apos"]).toBeTruthy();
      const texto = "Vi que você me ligou e a ligação não completou.";
      const [a] = await t.como("service_role", null, (q) =>
        q(`select public.ligacao_avisar_falha($1, $2) as id`, [ligacao, texto]),
      );
      expect(a.id).toBeTruthy();
      const [{ conexao_id: conexaoDoAviso }] = await t.sql(
        `select conexao_id from public.mensagens where id = $1`,
        [a.id],
      );
      expect(conexaoDoAviso).toBe(evo);
      await ecoDuplicado(evo, telefone, a.id as string, texto);
      const c = await conversa(conv);
      expect(c["modo"]).toBe("nina");
      // a fala solta do lead (de antes da rodada do aviso) continua esperando a Ciranda
      expect(c["responder_apos"]).toBeTruthy();
    });

    it("concluir_envio: no eco duplicado, a resposta ao pedido de permissão solta não arma a Ciranda", async () => {
      const { cx, conversa: conv } = await cenario();
      // a Ciranda respondeu o "Oi" (a rodada leu a fala) e a bolha está saindo
      await t.sql(
        `update public.conversas set responder_apos = now() - interval '1 second' where id = $1`,
        [conv],
      );
      const [r] = await t.como("service_role", null, (q) =>
        q(`select id from public.pegar_rodadas(10)`),
      );
      await t.sql(`select public.concluir_rodada($1, $2::jsonb, '[]'::jsonb, 1)`, [
        r.id,
        JSON.stringify([{ texto: "Oi! Como posso ajudar?" }]),
      ]);
      const [{ id: bolha }] = await t.sql(
        `select id from public.mensagens where rodada_id = $1 and direcao = 'saida'`,
        [r.id],
      );
      // o pedido e o aceite (solto: ele não arma a Ciranda)
      await registrar(conv, cx, "wamid.eco-aceite");
      expect(await responder(cx, "wamid.eco-aceite")).toBe(1);
      expect((await conversa(conv))["responder_apos"]).toBeNull();
      const [{ telefone }] = await t.sql(
        `select k.telefone from public.conversas c join public.contatos k on k.id = c.contato_id where c.id = $1`,
        [conv],
      );
      await ecoDuplicado(cx, telefone as string, bolha as string, "Oi! Como posso ajudar?");
      const c = await conversa(conv);
      expect(c["modo"]).toBe("nina");
      expect(c["responder_apos"]).toBeNull();
    });

    it("ligacao_avisar_falha: a resposta ao pedido de permissão depois do começo da ligação não segura o aviso", async () => {
      const { cx } = await cenario();
      const [{ id: ag }] = await t.sql(
        `insert into public.ligacao_agentes (nome, atende, duracao_max_s) values ('Ciranda', true, 600) returning id`,
      );
      const [lig] = await t.como("service_role", null, (q) =>
        q(
          `select * from public.ligacao_iniciar($1, $2::jsonb, 'Ana Lima', 'conv_aviso_v5', $3, 'entrada', now() - interval '1 minute')`,
          [cx, JSON.stringify([{ tipo: "telefone", valor: "5511900000777" }]), ag],
        ),
      );
      const conv = lig.conversa_id as string;
      // o pedido de antes e o aceite, que chega depois de a ligação começar
      await registrar(conv, cx, "wamid.aviso5");
      expect(await responder(cx, "wamid.aviso5")).toBe(1);
      await t.como("service_role", null, (q) =>
        q(
          `select * from public.ligacao_encerrar('conv_aviso_v5', 'nao_completada', now(), null, 'nao_atendida', null, '[]'::jsonb, null)`,
        ),
      );
      const [a] = await t.como("service_role", null, (q) =>
        q(`select public.ligacao_avisar_falha($1, 'Vi que você me ligou.') as id`, [
          lig.ligacao_id,
        ]),
      );
      expect(a.id).toBeTruthy();
    });

    // v4 (achado 7 da 3ª revisão do Sol 6.2): o pedido guarda o telefone para onde foi
    it("a ligacao_permissao_registrar_destino grava o telefone (só dígitos); a de antes, sem ele; a repetição do wamid fica com o 1º", async () => {
      const { cx, conversa: conv } = await cenario();
      const destino = (wamid: string, tel: string | null) =>
        t.como("service_role", null, (q) =>
          q(
            `select public.ligacao_permissao_registrar_destino($1, $2, $3, null, $4, now(), $5) as id`,
            [conv, cx, wamid, "Podemos te ligar por aqui, pelo WhatsApp?", tel],
          ),
        );
      const [a] = await destino("wamid.destino1", "+55 (11) 98888-7777");
      const [b] = await destino("wamid.destino1", "5511900000000");
      expect(b.id).toBe(a.id);
      await destino("wamid.destino2", "   ");
      await registrar(conv, cx, "wamid.destino3");
      const linhas = await t.sql(
        `select id_gateway, telefone, mensagem_id is not null as tem_msg from public.ligacao_permissoes
          where conversa_id = $1 order by id_gateway`,
        [conv],
      );
      expect(linhas).toEqual([
        { id_gateway: "wamid.destino1", telefone: "5511988887777", tem_msg: true },
        { id_gateway: "wamid.destino2", telefone: null, tem_msg: true },
        { id_gateway: "wamid.destino3", telefone: null, tem_msg: true },
      ]);
      // só o servidor
      await t.erro(
        t.como("authenticated", null, (q) =>
          q(
            `select public.ligacao_permissao_registrar_destino($1, $2, 'wamid.x', null, 'x', now(), '1')`,
            [conv, cx],
          ),
        ),
        "permission denied",
      );
    });

    // v3 (achado 8): duas gravações do mesmo wamid ao mesmo tempo. O PGlite tem uma conexão só: a
    // outra gravação, que entra entre a leitura e o insert desta, é imitada por um gatilho do banco
    // de teste que grava o mesmo wamid logo antes do insert
    it("a gravação que perde a corrida pelo mesmo wamid não dá erro: liga a mensagem ao pedido que a outra gravou", async () => {
      const { cx, conversa: conv } = await cenario();
      await t.sql(`
        create function public.tst_corrida_permissao() returns trigger language plpgsql as $f$
        begin
          if pg_trigger_depth() = 1 then
            insert into public.ligacao_permissoes (conversa_id, conexao_id, id_gateway, pedido_em)
            values (new.conversa_id, new.conexao_id, new.id_gateway, new.pedido_em);
          end if;
          return new;
        end;
        $f$;
        create trigger tst_corrida_permissao before insert on public.ligacao_permissoes
          for each row execute function public.tst_corrida_permissao();
      `);
      const id = await registrar(conv, cx, "wamid.corrida1");
      await t.sql(`drop trigger tst_corrida_permissao on public.ligacao_permissoes`);
      const pedidos = await t.sql(
        `select id, mensagem_id from public.ligacao_permissoes where id_gateway = 'wamid.corrida1'`,
      );
      expect(pedidos).toHaveLength(1);
      expect(pedidos[0].id).toBe(id);
      const msgs = await t.sql(
        `select id from public.mensagens where conversa_id = $1 and tipo = 'permissao_ligacao'`,
        [conv],
      );
      expect(msgs.map((m) => m.id)).toEqual([pedidos[0].mensagem_id]);
      // e a repetição devolve o mesmo pedido, sem outra mensagem
      expect(await registrar(conv, cx, "wamid.corrida1")).toBe(id);
      expect(
        await t.sql(
          `select 1 from public.mensagens where conversa_id = $1 and tipo = 'permissao_ligacao'`,
          [conv],
        ),
      ).toHaveLength(1);
    });
  },
);

// ---------------------------------------------------------------------------
// v8 do 3º envio (6ª reconferência do Sol 6.2): registrar antes de enviar. O servidor reserva o
// pedido (a ligacao_permissao_registrar_destino com o id provisório 'reserva:<uuid>') antes de chamar
// a Meta e o confirma com o wamid depois (ligacao_permissao_confirmar). spec,
// seção 3. v9 (7ª reconferência do Sol 6.2, achados 1 e 2): o uuid da reserva é o id do pedido (o
// identificador estável), e a confirmação só devolve o id da própria reserva. v11 (9ª reconferência
// do Sol 6.2): a resposta do lead (ligacao_permissao_responder_destino) casa só com o pedido que tem
// o wamid que ela cita, nunca pelo número de quem respondeu: a reserva ainda sem o wamid deixa a
// resposta pendente (0), e a confirmação que o gravar a faz casar na reaplicação do webhook. Da v8 à
// v10, a resposta sem pedido casava com a reserva sem o wamid do mesmo número. As corridas com duas
// transações só se provam num Postgres de verdade: permissao-corrida.test.ts.
// ---------------------------------------------------------------------------
const TEXTO_PEDIDO = "Podemos te ligar por aqui, pelo WhatsApp?";

/** O id provisório de cada reserva do teste, pelo nome: "reserva:<uuid>" (v9: o uuid é o id do pedido). */
const reservas = new Map<string, string>();
function res(nome: string): string {
  let r = reservas.get(nome);
  if (!r) {
    r = `reserva:${crypto.randomUUID()}`;
    reservas.set(nome, r);
  }
  return r;
}
/** O id do pedido de uma reserva (v9: o uuid dela). */
const idDe = (nome: string) => res(nome).slice("reserva:".length);
/** O id provisório pelo nome; um texto que não é nome (com ":" ou "."), cru, para as inválidas. */
const reservaDe = (nome: string) => (/^[a-z0-9_]+$/.test(nome) ? res(nome) : nome);

async function reservar(conv: string, cx: string, nome: string, tel: string, momento = "now()") {
  const [r] = await t.como("service_role", null, (q) =>
    q(
      `select public.ligacao_permissao_registrar_destino($1, $2, $3, null, $4, ${momento}, $5) as id`,
      [conv, cx, reservaDe(nome), TEXTO_PEDIDO, tel],
    ),
  );
  return r.id as string;
}

async function confirmar(cx: string, nome: string, wamid: string | null) {
  const [r] = await t.como("service_role", null, (q) =>
    q(`select public.ligacao_permissao_confirmar($1, $2, $3) as id`, [cx, reservaDe(nome), wamid]),
  );
  return (r.id as string | null) ?? null;
}

const TEXTO_PERMITIU = "Permitiu ligações pelo WhatsApp por 7 dias";
const TEXTO_RECUSOU = "Recusou as ligações pelo WhatsApp";

/**
 * A resposta do lead pelo webhook (a ligacao_permissao_responder_destino): o wamid do pedido que ela
 * cita (o context.id) e, desde a v10, o wamid da própria resposta (sem dizer, um por pedido e
 * decisão: a reaplicação do mesmo evento leva o mesmo). v11: sem o número de quem respondeu.
 */
async function responderAoPedido(
  cx: string,
  wamid: string,
  resposta = "aceitou",
  momento = "now()",
  respostaId: string | null = `resp.${wamid}.${resposta}`,
  permanente = false,
) {
  const [r] = await t.como("service_role", null, (q) =>
    q(
      `select public.ligacao_permissao_responder_destino($1, $2, $3, $6,
                                                         case when $3 = 'aceitou' and not $6
                                                              then now() + interval '7 days' end,
                                                         ${momento}, $4, $5) as n`,
      [
        cx,
        wamid,
        resposta,
        resposta === "recusou"
          ? TEXTO_RECUSOU
          : permanente
            ? "Permitiu ligações pelo WhatsApp"
            : TEXTO_PERMITIU,
        respostaId,
        permanente,
      ],
    ),
  );
  return r.n as number;
}

/** O pedido (a linha de ligacao_permissoes) e as mensagens de permissão da conversa. */
async function estadoDoPedido(conv: string) {
  const pedidos = await t.sql(
    `select p.id_gateway, p.resposta, p.telefone, m.id_gateway as msg_gateway, m.status as msg_status,
            p.resposta_mensagem_id is not null as tem_resposta
       from public.ligacao_permissoes p left join public.mensagens m on m.id = p.mensagem_id
      where p.conversa_id = $1 order by p.pedido_em, p.criado_em`,
    [conv],
  );
  const mensagens = await t.sql(
    `select direcao, status, id_gateway, texto from public.mensagens
      where conversa_id = $1 and tipo = 'permissao_ligacao' order by momento, criado_em`,
    [conv],
  );
  return { pedidos, mensagens };
}

/** O id_gateway de cada pedido da conversa, com o nome da reserva no lugar do id provisório. */
async function gateways(conv: string) {
  const nomes = new Map([...reservas].map(([nome, r]) => [r, nome]));
  return (await estadoDoPedido(conv)).pedidos.map((p) => {
    const g = p.id_gateway as string;
    return nomes.has(g) ? `reserva:${nomes.get(g)}` : g;
  });
}

/** Outra conversa, de outro contato, na mesma conexão. */
async function outraConversa(cx: string, tel: string) {
  const [r] = await t.sql(`select * from public.registrar_entrada($1, $2::jsonb, $3, $4::jsonb)`, [
    cx,
    JSON.stringify([{ tipo: "telefone", valor: tel }]),
    "Bia",
    JSON.stringify({
      id_externo: `wamid.outra-${tel}`,
      tipo: "texto",
      texto: "Oi",
      momento: new Date(Date.now() - 600_000).toISOString(),
    }),
  ]);
  return r.conversa_id as string;
}

/** O que a resposta muda na conversa (e o que ela não pode mudar). */
async function conversaDaResposta(conv: string) {
  const [c] = await t.sql(
    `select nao_lidas, nao_lidas_permissao, responder_apos, ultima_do_lead_em,
            aguardando_humano_desde, modo
       from public.conversas where id = $1`,
    [conv],
  );
  return c as Record<string, unknown>;
}

/** As mensagens de permissão da conversa, na ordem do chat (o momento). */
async function cartoes(conv: string) {
  return t.sql(
    `select direcao, texto, id_externo from public.mensagens
      where conversa_id = $1 and tipo = 'permissao_ligacao' order by momento, criado_em`,
    [conv],
  );
}

/** O estado do pedido (a decisão em vigor) e o texto da mensagem que ele aponta. */
async function decisao(conv: string) {
  const [p] = await t.sql(
    `select p.resposta, p.permanente, p.expira_em is not null as tem_validade,
            to_char(p.respondido_em at time zone 'UTC', 'HH24:MI:SS') as respondido,
            m.texto as texto_em_vigor
       from public.ligacao_permissoes p left join public.mensagens m on m.id = p.resposta_mensagem_id
      where p.conversa_id = $1 and p.mensagem_id is not null
      order by p.pedido_em desc limit 1`,
    [conv],
  );
  return p as Record<string, unknown>;
}

const lembretePendente = (conv: string) =>
  t.sql(
    `insert into public.retornos (conversa_id, tipo, vence_em, expira_em, lembrete_horas)
     values ($1, 'lembrete', now() + interval '3 hours', now() + interval '5 hours', 3) returning id`,
    [conv],
  );

async function existe(id: string) {
  const r = await t.sql(`select 1 from public.retornos where id = $1`, [id]);
  return r.length > 0;
}

describe.skipIf(!temEstrutura || !temReserva)(
  "banco: o pedido reservado antes do envio à Meta (v8, v9 e v11 do 3º envio)",
  { timeout: TEMPO_TESTE },
  () => {
    it("a reserva grava o pedido (com o uuid dela no id) e a mensagem com o id provisório; a confirmação troca pelo wamid nas duas; repetida, devolve o mesmo pedido", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      const id = await reservar(conv, cx, "r1", tel);
      // v9: o identificador estável da reserva é o id do pedido
      expect(id).toBe(idDe("r1"));
      expect((await estadoDoPedido(conv)).mensagens).toEqual([
        { direcao: "saida", status: "enviada", id_gateway: res("r1"), texto: TEXTO_PEDIDO },
      ]);
      expect(await confirmar(cx, "r1", "wamid.R1")).toBe(id);
      // a idempotência: a confirmação repetida não grava nada a mais
      expect(await confirmar(cx, "r1", "wamid.R1")).toBe(id);
      // e a reserva repetida, depois de confirmada, devolve o mesmo pedido, sem outra linha
      expect(await reservar(conv, cx, "r1", tel)).toBe(id);
      expect(await estadoDoPedido(conv)).toEqual({
        pedidos: [
          {
            id_gateway: "wamid.R1",
            resposta: null,
            telefone: tel,
            msg_gateway: "wamid.R1",
            msg_status: "enviada",
            tem_resposta: false,
          },
        ],
        mensagens: [
          { direcao: "saida", status: "enviada", id_gateway: "wamid.R1", texto: TEXTO_PEDIDO },
        ],
      });
      // os status da Meta e a resposta casam pelo wamid, como no pedido gravado depois do envio
      const [s] = await t.como("service_role", null, (q) =>
        q(`select public.atualizar_status($1, 'wamid.R1', 'entregue', now()) as n`, [cx]),
      );
      expect(Number(s.n)).toBe(1);
      expect(await responderAoPedido(cx, "wamid.R1")).toBe(1);
      expect((await estadoDoPedido(conv)).pedidos[0]).toMatchObject({
        resposta: "aceitou",
        tem_resposta: true,
      });
    });

    // v11 (9ª reconferência do Sol 6.2): da v8 à v10, a resposta casava com a reserva pelo número
    it("o Worker parou depois da Meta (a reserva sem o wamid): a resposta fica pendente e não muda nada, nas reaplicações também", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      await reservar(conv, cx, "r2", tel, "now() - interval '1 minute'");
      const antes = await conversaDaResposta(conv);
      // a resposta cita o wamid que a Meta deu e o servidor não gravou: nenhum pedido o tem, e a
      // reserva do mesmo número não é o pedido dele (o webhook reaplica até 5 vezes)
      for (let i = 0; i < 5; i++) expect(await responderAoPedido(cx, "wamid.R2")).toBe(0);
      expect(await estadoDoPedido(conv)).toEqual({
        pedidos: [
          {
            id_gateway: res("r2"),
            resposta: null,
            telefone: tel,
            msg_gateway: res("r2"),
            msg_status: "enviada",
            tem_resposta: false,
          },
        ],
        mensagens: [
          { direcao: "saida", status: "enviada", id_gateway: res("r2"), texto: TEXTO_PEDIDO },
        ],
      });
      expect(await conversaDaResposta(conv)).toEqual(antes);
    });

    it("a confirmação que falhou e a resposta depois: pendente; a confirmação em segundo plano grava o wamid, e a reaplicação casa, uma vez só", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      const id = await reservar(conv, cx, "r3", tel, "now() - interval '1 minute'");
      const antes = await conversaDaResposta(conv);
      // as tentativas de confirmar falharam (nada gravado); a resposta chega e fica pendente
      expect(await responderAoPedido(cx, "wamid.R3", "recusou")).toBe(0);
      expect(await conversaDaResposta(conv)).toEqual(antes);
      // a confirmação em segundo plano passa: a reaplicação do webhook casa pelo wamid, e a
      // repetição não grava outra mensagem
      expect(await confirmar(cx, "r3", "wamid.R3")).toBe(id);
      expect(await responderAoPedido(cx, "wamid.R3", "recusou")).toBe(1);
      expect(await responderAoPedido(cx, "wamid.R3", "recusou")).toBe(1);
      const fim = await estadoDoPedido(conv);
      expect(fim).toEqual({
        pedidos: [
          {
            id_gateway: "wamid.R3",
            resposta: "recusou",
            telefone: tel,
            msg_gateway: "wamid.R3",
            msg_status: "enviada",
            tem_resposta: true,
          },
        ],
        mensagens: [
          { direcao: "saida", status: "enviada", id_gateway: "wamid.R3", texto: TEXTO_PEDIDO },
          { direcao: "entrada", status: "recebida", id_gateway: null, texto: TEXTO_RECUSOU },
        ],
      });
      // a resposta continua sem armar a Ciranda e sem mexer na janela (as regras da v7)
      const depois = await conversaDaResposta(conv);
      expect(depois["responder_apos"]).toEqual(antes["responder_apos"]);
      expect(depois["ultima_do_lead_em"]).toEqual(antes["ultima_do_lead_em"]);
      // a confirmação repetida, depois, devolve o mesmo pedido sem mudar nada
      expect(await confirmar(cx, "r3", "wamid.R3")).toBe(id);
      expect((await estadoDoPedido(conv)).pedidos).toEqual(fim.pedidos);
    });

    it("a Meta recusou o pedido: a mensagem fica 'falhou', a conversa fica com a Ciranda, e a reserva não casa com resposta nenhuma", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      const id = await reservar(conv, cx, "r4", tel);
      expect(await confirmar(cx, "r4", null)).toBe(id);
      expect(await confirmar(cx, "r4", null)).toBe(id);
      expect((await estadoDoPedido(conv)).mensagens).toEqual([
        { direcao: "saida", status: "falhou", id_gateway: res("r4"), texto: TEXTO_PEDIDO },
      ]);
      const c = await t.sql(
        `select modo, motivo_humano, aguardando_humano_desde from public.conversas where id = $1`,
        [conv],
      );
      expect(c).toEqual([{ modo: "nina", motivo_humano: null, aguardando_humano_desde: null }]);
      expect(await responderAoPedido(cx, "wamid.R4")).toBe(0);
      expect((await estadoDoPedido(conv)).pedidos[0]).toMatchObject({
        id_gateway: res("r4"),
        resposta: null,
      });
    });

    // v11 (9ª reconferência do Sol 6.2): da v8 à v10, a única reserva candidata do número casava
    it("a resposta casa só pelo wamid do pedido: nunca com uma reserva sem o wamid, nem com o pedido de outra conexão", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      // outra conexão (desligada: o banco tem uma ativa só)
      const [{ id: cx2 }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em, parametros)
         values ('meta', 'Outra conexão', '106540352249999', false, 'desconectada', now(), '{}'::jsonb)
         returning id`,
      );
      // o pedido de outra conexão com o wamid citado não é o desta
      await reservar(conv, cx2 as string, "outra_conexao", tel, "now() - interval '3 hours'");
      expect(await confirmar(cx2 as string, "outra_conexao", "wamid.U2")).toBe(
        idDe("outra_conexao"),
      );
      // a única reserva sem o wamid do número, recente (da v8 à v10, a resposta casava com ela)
      await reservar(conv, cx, "unica", tel, "now() - interval '2 hours'");
      expect(await responderAoPedido(cx, "wamid.U1")).toBe(0);
      expect(await responderAoPedido(cx, "wamid.U2")).toBe(0);
      expect(await gateways(conv)).toEqual(["wamid.U2", "reserva:unica"]);
      expect((await estadoDoPedido(conv)).mensagens).toHaveLength(2);
      // pela conexão dele, o pedido casa; e a confirmação da única grava o wamid dela, e só então a
      // resposta a ela casa
      expect(await responderAoPedido(cx2 as string, "wamid.U2")).toBe(1);
      expect(await confirmar(cx, "unica", "wamid.U1")).toBe(idDe("unica"));
      expect(await responderAoPedido(cx, "wamid.U1")).toBe(1);
      expect((await estadoDoPedido(conv)).pedidos.map((p) => [p.id_gateway, p.resposta])).toEqual([
        ["wamid.U2", "aceitou"],
        ["wamid.U1", "aceitou"],
      ]);
    });

    // 7ª reconferência do Sol 6.2, achado 2: a v8 procurava a reserva pelo id_gateway e, sem achar,
    // devolvia o id do pedido que tinha o wamid; o servidor o tomava por confirmado
    it("a confirmação só devolve o id da própria reserva: o wamid que já é de outro pedido, e a reserva já confirmada com outro wamid, voltam nulos sem mudar nada", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      // um pedido gravado com o wamid (o caminho de antes da reserva)
      await registrar(conv, cx, "wamid.OUTRO");
      const id = await reservar(conv, cx, "q1", tel, "now() - interval '1 hour'");
      expect(await confirmar(cx, "q1", "wamid.OUTRO")).toBeNull();
      expect(await gateways(conv)).toEqual(["reserva:q1", "wamid.OUTRO"]);
      // confirmada com o wamid dela; a confirmação com outro wamid, ou sem nenhum, não é desta
      expect(await confirmar(cx, "q1", "wamid.Q1")).toBe(id);
      expect(await confirmar(cx, "q1", "wamid.Q9")).toBeNull();
      expect(await confirmar(cx, "q1", null)).toBeNull();
      expect(await gateways(conv)).toEqual(["wamid.Q1", "wamid.OUTRO"]);
      expect((await estadoDoPedido(conv)).pedidos[0]).toMatchObject({ msg_status: "enviada" });
      expect(await confirmar(cx, "q1", "wamid.Q1")).toBe(id);
    });

    it("entradas inválidas recusam; só o servidor chama", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      await reservar(conv, cx, "i1", tel);
      await t.erro(confirmar(cx, "wamid.nao_e_reserva", "wamid.I1"), "confirmacao_invalida");
      await t.erro(confirmar(cx, "i1", res("i2")), "confirmacao_invalida");
      // v9: o id provisório é 'reserva:' || o uuid do pedido, em minúsculas
      await t.erro(confirmar(cx, "reserva:r-sem-uuid", "wamid.I1"), "confirmacao_invalida");
      await t.erro(confirmar(cx, res("i1").toUpperCase(), "wamid.I1"), "confirmacao_invalida");
      await t.erro(reservar(conv, cx, "reserva:r-sem-uuid", tel), "pedido_invalido");
      // o uuid de uma reserva de outra conversa não grava outro pedido com ele
      const convB = await outraConversa(cx, "5511955553333");
      await t.erro(reservar(convB, cx, "i1", tel), "pedido_invalido");
      await t.erro(responderAoPedido(cx, res("i1")), "resposta_invalida");
      // v10: o wamid da resposta também não é um id provisório
      await t.erro(
        responderAoPedido(cx, "wamid.I1", "aceitou", "now()", res("i1")),
        "resposta_invalida",
      );
      expect(await confirmar(cx, "nao_existe", "wamid.I1")).toBeNull();
      expect(await confirmar(cx, "nao_existe", null)).toBeNull();
      for (const sql of [
        `select public.ligacao_permissao_confirmar($1, '${res("i1")}', 'wamid.I1')`,
        `select public.ligacao_permissao_responder_destino($1, 'wamid.I1', 'aceitou', false, null, now(), 'x', 'wamid.RI1')`,
      ]) {
        await t.erro(
          t.como("authenticated", null, (q) => q(sql, [cx])),
          "permission denied",
        );
      }
    });
  },
);

// ---------------------------------------------------------------------------
// v11 do 3º envio (9ª reconferência do Sol 6.2): a resposta casa só pelo wamid do pedido. Os três
// cenários do revisor, com a v10 (que casava a resposta sem pedido com a reserva pelo número):
// - a reserva única do número recebia a resposta de outro pedido (o que a main mandou e não gravou);
// - o 9º dígito: a Meta pode mudar o prefixo extra do número brasileiro. Com uma reserva, a resposta
//   não casava sem o wamid; com duas, de formatos diferentes e em conversas distintas, a resposta a
//   A entrava no chat de B, apagava o lembrete de B e impedia a confirmação de B;
// - o ponteiro na transição da main: o aceite gravado sem cartão e a recusa mais antiga depois do
//   merge deixavam o pedido 'aceitou' apontando para a recusa.
// ---------------------------------------------------------------------------
describe.skipIf(!temEstrutura || !temReserva)(
  "banco: a resposta só pelo wamid do pedido (v11 do 3º envio)",
  { timeout: TEMPO_TESTE },
  () => {
    it("a reserva única do número não recebe a resposta de outro pedido: a resposta ao pedido que a main não gravou fica pendente, e a reserva continua com a confirmação e a resposta dela", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      // a main mandou o pedido A 48 h antes e falhou ao gravá-lo (nada no banco); depois do merge, a
      // reserva B é a única sem confirmar do número
      const b = await reservar(conv, cx, "so_b", tel, "now() - interval '1 hour'");
      const [{ id: lemb }] = await lembretePendente(conv);
      const antes = await conversaDaResposta(conv);
      const respostaA = () =>
        responderAoPedido(cx, "wamid.A_DA_MAIN", "aceitou", "now() - interval '1 minute'");
      // a v10 gravava o wamid de A em B e devolvia 1
      expect(await respostaA()).toBe(0);
      expect(await gateways(conv)).toEqual(["reserva:so_b"]);
      expect(await cartoes(conv)).toHaveLength(1);
      expect(await conversaDaResposta(conv)).toEqual(antes);
      expect(await existe(lemb as string)).toBe(true);
      // a confirmação verdadeira de B acha a própria reserva (a v10 devolvia nulo)
      expect(await confirmar(cx, "so_b", "wamid.B")).toBe(b);
      expect(await responderAoPedido(cx, "wamid.B", "recusou")).toBe(1);
      // a resposta a A continua pendente nas reaplicações
      expect(await respostaA()).toBe(0);
      expect((await estadoDoPedido(conv)).pedidos.map((p) => [p.id_gateway, p.resposta])).toEqual([
        ["wamid.B", "recusou"],
      ]);
      expect((await cartoes(conv)).map((c) => c.texto)).toEqual([TEXTO_PEDIDO, TEXTO_RECUSOU]);
    });

    // guarda: com uma reserva só, a v10 também devolvia 0 sem o wamid (o número não batia)
    it("o 9º dígito, com uma reserva: a resposta do número sem o 9 fica pendente até a confirmação e depois casa pelo wamid", async () => {
      const { cx, conversa: conv } = await cenario();
      const id = await reservar(
        conv,
        cx,
        "com_nove",
        "5511912345678",
        "now() - interval '10 minutes'",
      );
      // a resposta vem de 551112345678 (sem o 9): o número não importa, só o wamid
      expect(await responderAoPedido(cx, "wamid.NOVE")).toBe(0);
      expect(await confirmar(cx, "com_nove", "wamid.NOVE")).toBe(id);
      expect(await responderAoPedido(cx, "wamid.NOVE")).toBe(1);
      expect((await estadoDoPedido(conv)).pedidos).toEqual([
        {
          id_gateway: "wamid.NOVE",
          resposta: "aceitou",
          telefone: "5511912345678",
          msg_gateway: "wamid.NOVE",
          msg_status: "enviada",
          tem_resposta: true,
        },
      ]);
    });

    it("o 9º dígito, com duas reservas em formatos diferentes, em conversas distintas: a resposta a A não toca B; cada confirmação acha a própria reserva, e a reaplicação casa A na conversa dele", async () => {
      const { cx, conversa: convA } = await cenario();
      // o mesmo lead em dois contatos, um com cada formato do número
      const convB = await outraConversa(cx, "551112345678");
      const a = await reservar(
        convA,
        cx,
        "fmt_a",
        "5511912345678",
        "now() - interval '20 minutes'",
      );
      const b = await reservar(convB, cx, "fmt_b", "551112345678", "now() - interval '10 minutes'");
      const [{ id: lembB }] = await lembretePendente(convB);
      const antesA = await conversaDaResposta(convA);
      const antesB = await conversaDaResposta(convB);
      // a resposta a A vem do número no formato de B: a v10 a casava com B (a única reserva desse
      // número), no chat de B, apagava o lembrete de B, e a confirmação de B voltava nula
      const respostaA = () =>
        responderAoPedido(cx, "wamid.FMT_A", "aceitou", "now() - interval '1 minute'");
      expect(await respostaA()).toBe(0);
      expect(await cartoes(convA)).toHaveLength(1);
      expect(await cartoes(convB)).toHaveLength(1);
      expect(await conversaDaResposta(convA)).toEqual(antesA);
      expect(await conversaDaResposta(convB)).toEqual(antesB);
      expect(await existe(lembB as string)).toBe(true);
      expect(await gateways(convB)).toEqual(["reserva:fmt_b"]);
      // cada confirmação acha a própria reserva
      expect(await confirmar(cx, "fmt_b", "wamid.FMT_B")).toBe(b);
      expect(await confirmar(cx, "fmt_a", "wamid.FMT_A")).toBe(a);
      // a reaplicação da resposta a A casa com A, na conversa dele; B continua sem resposta
      expect(await respostaA()).toBe(1);
      expect((await cartoes(convA)).map((c) => c.texto)).toEqual([TEXTO_PEDIDO, TEXTO_PERMITIU]);
      expect((await cartoes(convB)).map((c) => c.texto)).toEqual([TEXTO_PEDIDO]);
      expect(await estadoDoPedido(convB)).toMatchObject({
        pedidos: [{ id_gateway: "wamid.FMT_B", resposta: null, tem_resposta: false }],
      });
      expect(await existe(lembB as string)).toBe(true);
    });

    it("o ponteiro na transição da main: com o aceite gravado sem cartão, a recusa mais antiga entra no chat sem virar o ponteiro; o aceite reaplicado vira", async () => {
      const { cx, conversa: conv } = await cenario();
      // o pedido e o aceite como a main os grava: direto na ligacao_permissoes, pelo wamid, sem
      // mensagem no chat (o momento em segundos inteiros, como o da Meta)
      const seg = Math.floor(Date.now() / 1000) * 1000;
      const aceiteEm = `'${new Date(seg - 60_000).toISOString()}'::timestamptz`;
      const recusaEm = `'${new Date(seg - 120_000).toISOString()}'::timestamptz`;
      await t.sql(
        `insert into public.ligacao_permissoes (conversa_id, conexao_id, id_gateway, pedido_em)
         values ($1, $2, 'wamid.MAIN', now() - interval '1 hour')`,
        [conv, cx],
      );
      await t.sql(
        `update public.ligacao_permissoes
            set resposta = 'aceitou', permanente = false, expira_em = now() + interval '7 days',
                respondido_em = ${aceiteEm}
          where conexao_id = $1 and id_gateway = 'wamid.MAIN'`,
        [cx],
      );
      const pedido = async () => {
        const [p] = await t.sql(
          `select p.resposta, m.texto as texto_em_vigor from public.ligacao_permissoes p
             left join public.mensagens m on m.id = p.resposta_mensagem_id
            where p.conexao_id = $1 and p.id_gateway = 'wamid.MAIN'`,
          [cx],
        );
        return { ...p };
      };
      // a recusa mais antiga, depois do merge: entra no chat e não volta o estado nem vira o
      // ponteiro (a v10 preenchia o ponteiro vazio com ela)
      expect(await responderAoPedido(cx, "wamid.MAIN", "recusou", recusaEm, "wamid.MAIN_R")).toBe(
        1,
      );
      expect(await pedido()).toEqual({ resposta: "aceitou", texto_em_vigor: null });
      expect((await cartoes(conv)).map((c) => c.texto)).toEqual([TEXTO_RECUSOU]);
      // o aceite reaplicado (o mesmo momento, com o wamid dele): o cartão dele vira o ponteiro
      expect(await responderAoPedido(cx, "wamid.MAIN", "aceitou", aceiteEm, "wamid.MAIN_A")).toBe(
        1,
      );
      expect(await pedido()).toEqual({ resposta: "aceitou", texto_em_vigor: TEXTO_PERMITIU });
      expect((await cartoes(conv)).map((c) => c.texto)).toEqual([TEXTO_RECUSOU, TEXTO_PERMITIU]);
    });
  },
);

// ---------------------------------------------------------------------------
// v10 do 3º envio (8ª reconferência do Sol 6.2), achado 2: o lead pode aceitar o pedido que recusou,
// e o contrário. Cada resposta (o wamid dela) é uma mensagem do chat, a mesma repetida não muda
// nada, e o pedido fica com a decisão mais recente, pelo momento. A v9 deixava no chat só a 1ª
// resposta e regravava o estado a cada reaplicação. A ordem das travas (achado 3) só se prova com
// duas transações: permissao-corrida.test.ts.
// ---------------------------------------------------------------------------
describe.skipIf(!temEstrutura || !temReserva)(
  "banco: cada resposta no chat (v10 do 3º envio)",
  { timeout: TEMPO_TESTE },
  () => {
    // 8ª reconferência do Sol 6.2, achado 2 (o cenário do revisor): o pedido confirmado recebe
    // "recusou" e depois "aceitou". A v9 passava a dizer "aceitou" no banco, mas o chat ficava só
    // com a recusa
    it("o pedido confirmado recebe a recusa e depois o aceite: um cartão para cada, e o pedido fica com o aceite; cada resposta não arma a Ciranda, não mexe na janela e apaga o lembrete", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      await reservar(conv, cx, "muda", tel, "now() - interval '10 minutes'");
      await confirmar(cx, "muda", "wamid.MUDA");
      // a conversa com a equipe, fora de "Precisam de você", para ver que nenhuma resposta a põe lá
      await t.sql(
        `update public.conversas set modo = 'humano', responsavel_id = null,
                aguardando_humano_desde = null, responder_apos = null where id = $1`,
        [conv],
      );
      const antes = await conversaDaResposta(conv);
      const [{ id: lemb1 }] = await lembretePendente(conv);
      expect(
        await responderAoPedido(
          cx,
          "wamid.MUDA",
          "recusou",
          "now() - interval '2 minutes'",
          "wamid.RECUSA",
        ),
      ).toBe(1);
      expect(await existe(lemb1 as string)).toBe(false);
      const [{ id: lemb2 }] = await lembretePendente(conv);
      expect(
        await responderAoPedido(
          cx,
          "wamid.MUDA",
          "aceitou",
          "now() - interval '1 minute'",
          "wamid.ACEITE",
          true,
        ),
      ).toBe(1);
      expect(await existe(lemb2 as string)).toBe(false);
      expect(await cartoes(conv)).toEqual([
        { direcao: "saida", texto: TEXTO_PEDIDO, id_externo: null },
        // o id_externo começa por "permissao:" (não é id da Meta: o "lido" e o Responder o deixam de fora)
        { direcao: "entrada", texto: TEXTO_RECUSOU, id_externo: "permissao:wamid.RECUSA" },
        {
          direcao: "entrada",
          texto: "Permitiu ligações pelo WhatsApp",
          id_externo: "permissao:wamid.ACEITE",
        },
      ]);
      expect(await decisao(conv)).toMatchObject({
        resposta: "aceitou",
        permanente: true,
        tem_validade: false,
        texto_em_vigor: "Permitiu ligações pelo WhatsApp",
      });
      // as duas contam como não lidas (no chat; o Dashboard as tira), e nenhuma arma a Ciranda, mexe
      // na janela de 24 h ou põe a conversa em "Precisam de você"
      const depois = await conversaDaResposta(conv);
      expect(depois).toEqual({
        ...antes,
        nao_lidas: (antes["nao_lidas"] as number) + 2,
        nao_lidas_permissao: (antes["nao_lidas_permissao"] as number) + 2,
      });
    });

    // 8ª reconferência do Sol 6.2, achado 2: a v9 regravava o estado a cada reaplicação, e a recusa
    // antiga reaplicada voltava o pedido aceito
    it("reaplicar a recusa antiga (o mesmo wamid da resposta) não volta o estado nem duplica o cartão", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      await reservar(conv, cx, "volta", tel, "now() - interval '10 minutes'");
      await confirmar(cx, "volta", "wamid.VOLTA");
      const recusa = () =>
        responderAoPedido(cx, "wamid.VOLTA", "recusou", "now() - interval '2 minutes'", "wamid.VR");
      const aceite = () =>
        responderAoPedido(cx, "wamid.VOLTA", "aceitou", "now() - interval '1 minute'", "wamid.VA");
      expect(await recusa()).toBe(1);
      expect(await aceite()).toBe(1);
      const antes = await conversaDaResposta(conv);
      const [{ id: lemb }] = await lembretePendente(conv);
      // a recusa antiga reaplicada: o pedido continua aceito (a v9 voltava para "recusou")
      expect(await recusa()).toBe(1);
      expect(await decisao(conv)).toMatchObject({
        resposta: "aceitou",
        texto_em_vigor: TEXTO_PERMITIU,
      });
      expect(await aceite()).toBe(1);
      expect(await decisao(conv)).toMatchObject({
        resposta: "aceitou",
        tem_validade: true,
        texto_em_vigor: TEXTO_PERMITIU,
      });
      expect((await cartoes(conv)).map((c) => c.texto)).toEqual([
        TEXTO_PEDIDO,
        TEXTO_RECUSOU,
        TEXTO_PERMITIU,
      ]);
      // a repetição não é resposta nova: nem não lida, nem apaga o lembrete armado depois dela
      expect(await conversaDaResposta(conv)).toEqual(antes);
      expect(await existe(lemb as string)).toBe(true);
    });

    it("a resposta antiga que chega depois (fora de ordem): entra no chat no lugar dela e não volta o estado", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      await reservar(conv, cx, "ordem", tel, "now() - interval '10 minutes'");
      await confirmar(cx, "ordem", "wamid.ORDEM");
      expect(
        await responderAoPedido(
          cx,
          "wamid.ORDEM",
          "aceitou",
          "now() - interval '1 minute'",
          "wamid.OA",
        ),
      ).toBe(1);
      expect(
        await responderAoPedido(
          cx,
          "wamid.ORDEM",
          "recusou",
          "now() - interval '2 minutes'",
          "wamid.OR",
        ),
      ).toBe(1);
      expect((await cartoes(conv)).map((c) => c.texto)).toEqual([
        TEXTO_PEDIDO,
        TEXTO_RECUSOU,
        TEXTO_PERMITIU,
      ]);
      expect(await decisao(conv)).toMatchObject({
        resposta: "aceitou",
        texto_em_vigor: TEXTO_PERMITIU,
      });
    });

    // v11: antes da confirmação, as duas respostas ficam pendentes (da v8 à v10, a 1ª casava com a
    // reserva pelo número); depois dela, o webhook as reaplica na ordem que vier
    it("a mudança de decisão antes da confirmação: as duas respostas ficam pendentes; confirmada a reserva, as reaplicações (fora de ordem) casam as duas, e o pedido fica com a mais recente", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      const id = await reservar(conv, cx, "sem_conf", tel, "now() - interval '10 minutes'");
      const recusa = () =>
        responderAoPedido(cx, "wamid.SC", "recusou", "now() - interval '2 minutes'", "wamid.SCR");
      const aceite = () =>
        responderAoPedido(cx, "wamid.SC", "aceitou", "now() - interval '1 minute'", "wamid.SCA");
      expect(await recusa()).toBe(0);
      expect(await aceite()).toBe(0);
      expect(await cartoes(conv)).toHaveLength(1);
      expect(await confirmar(cx, "sem_conf", "wamid.SC")).toBe(id);
      // o aceite (o mais recente) reaplicado primeiro, e a recusa depois
      expect(await aceite()).toBe(1);
      expect(await recusa()).toBe(1);
      expect(await gateways(conv)).toEqual(["wamid.SC"]);
      expect((await cartoes(conv)).map((c) => c.texto)).toEqual([
        TEXTO_PEDIDO,
        TEXTO_RECUSOU,
        TEXTO_PERMITIU,
      ]);
      expect(await decisao(conv)).toMatchObject({
        resposta: "aceitou",
        texto_em_vigor: TEXTO_PERMITIU,
      });
    });

    // a função de antes (a ligacao_permissao_responder, sem o wamid da resposta): uma mensagem por
    // pedido, como na v9, mas o estado também segue a decisão mais recente
    it("sem o wamid da resposta (a função de antes): um cartão por pedido, e a recusa antiga reaplicada não volta o estado", async () => {
      const { cx, conversa: conv } = await cenario();
      await registrar(conv, cx, "wamid.ANTIGA");
      const responderAntiga = async (resposta: string, momento: string) => {
        const [r] = await t.como("service_role", null, (q) =>
          q(
            `select public.ligacao_permissao_responder($1, 'wamid.ANTIGA', $2, false, null, ${momento}, $3) as n`,
            [cx, resposta, resposta === "recusou" ? TEXTO_RECUSOU : TEXTO_PERMITIU],
          ),
        );
        return r.n as number;
      };
      // o pedido é de agora (a registrar grava com now()): as respostas, depois dele
      expect(await responderAntiga("recusou", "now() + interval '1 minute'")).toBe(1);
      expect(await responderAntiga("aceitou", "now() + interval '2 minutes'")).toBe(1);
      expect(await responderAntiga("recusou", "now() + interval '1 minute'")).toBe(1);
      expect(await decisao(conv)).toMatchObject({ resposta: "aceitou" });
      expect(await cartoes(conv)).toEqual([
        { direcao: "saida", texto: "Podemos te ligar por aqui, pelo WhatsApp?", id_externo: null },
        { direcao: "entrada", texto: TEXTO_RECUSOU, id_externo: "permissao:wamid.ANTIGA" },
      ]);
    });
  },
);

// ---------------------------------------------------------------------------
// v12 do 3º envio (10ª reconferência do Sol 6.2): a resposta que chega antes da confirmação fica
// pendente em eventos_webhook, e o worker a reaplica até 5 vezes (a 1ª no próprio webhook). Com a
// confirmação lenta, as 5 acabavam antes dela, e o evento esgotado não era mais pego, mesmo com o
// pedido já achável pelo wamid. Agora a ligacao_permissao_confirmar devolve à fila, na transação em
// que grava o wamid, os eventos da resposta a esse wamid, e acorda o worker. Aqui, o webhook e o
// worker são imitados com as funções de verdade do banco (pegar_eventos_pendentes e falhar_evento);
// a corrida com a confirmação aberta está em permissao-corrida.test.ts.
// ---------------------------------------------------------------------------
const URL_MOTOR = "https://nina-permissao.exemplo.test";

/**
 * O corpo do webhook da Meta com uma mensagem (como o webhook grava em eventos_webhook): a resposta
 * ao pedido de permissão (interactive.call_permission_reply) ou, com `comum`, um texto que cita o
 * pedido (o lead respondeu à mensagem do pedido pelo "Responder" do WhatsApp).
 */
function corpoDaResposta(pedido: string, respostaId: string, comum = false) {
  const base = {
    context: { from: "15550001111", id: pedido },
    from: "5511900000099",
    id: respostaId,
    timestamp: String(Math.floor(Date.now() / 1000) - 120),
  };
  const msg = comum
    ? { ...base, type: "text", text: { body: "Pode ligar" } }
    : {
        ...base,
        type: "interactive",
        interactive: {
          type: "call_permission_reply",
          call_permission_reply: {
            response: "accept",
            is_permanent: false,
            expiration_timestamp: String(Math.floor(Date.now() / 1000) + 7 * 86_400),
            response_source: "user_action",
          },
        },
      };
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA-TESTE",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550001111", phone_number_id: "PHONE-TESTE" },
              contacts: [{ wa_id: "5511900000099", profile: { name: "Carlos" } }],
              messages: [msg],
            },
          },
        ],
      },
    ],
  };
}

/** O evento gravado pelo webhook (gravarEvento): pendente, recebido há 2 min (o worker já o pega). */
async function eventoDaResposta(
  cx: string,
  pedido: string,
  respostaId: string,
  opcoes: {
    comum?: boolean;
    tentativas?: number;
    recebido?: string;
    processado?: boolean;
  } = {},
) {
  const [r] = await t.sql(
    `insert into public.eventos_webhook (gateway, conexao_id, id_evento, tipo, payload, tentativas,
                                         recebido_em, processado_em)
     values ('meta', $1, $2, $3, $4::jsonb, $5, ${opcoes.recebido ?? "now() - interval '2 minutes'"},
             case when $6 then now() end)
     returning id`,
    [
      cx,
      `sha256:${crypto.randomUUID()}`,
      opcoes.comum ? "entrada" : "permissao_ligar",
      JSON.stringify(corpoDaResposta(pedido, respostaId, opcoes.comum)),
      opcoes.tentativas ?? 0,
      Boolean(opcoes.processado),
    ],
  );
  return Number(r.id);
}

/** Os eventos que o worker pega agora (pegar_eventos_pendentes, como o servidor). */
async function pegarEventos() {
  const r = await t.como("service_role", null, (q) =>
    q(`select id from public.pegar_eventos_pendentes(50)`),
  );
  return r.map((l) => Number(l.id));
}

/** O evento continua pendente: mais uma tentativa e a trava solta (falhar_evento, como o servidor). */
async function falharEvento(id: number) {
  await t.como("service_role", null, (q) =>
    q(`select public.falhar_evento($1, 'status_sem_mensagem')`, [id]),
  );
}

async function processarEvento(id: number) {
  await t.sql(
    `update public.eventos_webhook set processado_em = now(), erro = null where id = $1`,
    [id],
  );
}

/** As tentativas, se está processado e se a trava (pego_em) venceu agora (o "pronto" do motor). */
async function estadoDoEvento(id: number) {
  const [e] = await t.sql(
    `select tentativas, processado_em is not null as processado,
            pego_em is not null and pego_em + interval '2 minutes' between now() - interval '1 minute' and now()
              as pronto_agora
       from public.eventos_webhook where id = $1`,
    [id],
  );
  return e as { tentativas: number; processado: boolean; pronto_agora: boolean };
}

/** Os toques no worker (acordar_motor grava o pedido do pg_net em net.http_request_queue). */
async function toques() {
  const [r] = await t.sql(`select count(*)::int as n from net.http_request_queue`);
  return r.n as number;
}

async function comMotor() {
  await t.como("service_role", null, (q) => q(`select public.motor_endereco($1)`, [URL_MOTOR]));
}

/** A reserva feita há 10 min (o criado_em também: a resposta só chega depois dela). */
async function reservarAntes(conv: string, cx: string, nome: string, tel: string) {
  const id = await reservar(conv, cx, nome, tel, "now() - interval '10 minutes'");
  await t.sql(
    `update public.ligacao_permissoes set criado_em = now() - interval '10 minutes' where id = $1`,
    [id],
  );
  return id;
}

/**
 * Uma passada do worker sobre a resposta (reaplicarEvento): se o evento está entre os pegos, aplica
 * a resposta e marca (processado com 1; mais uma tentativa com 0). Devolve o que a função devolveu,
 * ou null se o evento não foi pego.
 */
async function passadaDoWorker(
  cx: string,
  id: number,
  pedido: string,
  respostaId: string,
): Promise<number | null> {
  if (!(await pegarEventos()).includes(id)) return null;
  const n = await responderAoPedido(
    cx,
    pedido,
    "aceitou",
    "now() - interval '2 minutes'",
    respostaId,
  );
  if (n === 0) await falharEvento(id);
  else await processarEvento(id);
  return n;
}

describe.skipIf(!temEstrutura || !temReserva)(
  "banco: a confirmação devolve à fila a resposta que chegou antes dela (v12 do 3º envio)",
  { timeout: TEMPO_TESTE },
  () => {
    it("o corpo que a confirmação procura é o que o tradutor da Meta lê como a resposta ao pedido (o context.id); o texto que cita o pedido, não", () => {
      expect(traduzirMeta(corpoDaResposta("wamid.TR", "wamid.TR_R"), "PHONE-TESTE")).toMatchObject([
        { tipo: "permissao_ligar", pedidoId: "wamid.TR", respostaId: "wamid.TR_R" },
      ]);
      expect(
        traduzirMeta(corpoDaResposta("wamid.TR", "wamid.TR_T", true), "PHONE-TESTE"),
      ).toMatchObject([{ tipo: "entrada" }]);
    });

    // o cenário do revisor: a confirmação lenta (a da requisição falhou, e a de segundo plano
    // demorou) chega depois de a resposta gastar a 1ª tentativa no webhook e as 4 do worker. Com a
    // v11, o evento ficava com 5 tentativas e o worker não o pegava mais: a resposta se perdia
    it("a confirmação que chega depois de a resposta gastar as 5 tentativas devolve o evento à fila e acorda o worker; a reaplicação casa, uma vez só", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      await comMotor();
      const id = await reservarAntes(conv, cx, "lenta", tel);
      const [{ id: lemb }] = await lembretePendente(conv);
      const antes = await conversaDaResposta(conv);
      // o webhook: grava o evento, a resposta não acha o pedido (0) e a 1ª tentativa vai
      const ev = await eventoDaResposta(cx, "wamid.LENTA", "wamid.LENTA_R");
      expect(
        await responderAoPedido(
          cx,
          "wamid.LENTA",
          "aceitou",
          "now() - interval '2 minutes'",
          "wamid.LENTA_R",
        ),
      ).toBe(0);
      await falharEvento(ev);
      // o worker: as 4 reaplicações, sem a confirmação
      for (let i = 0; i < 4; i++) {
        expect(await passadaDoWorker(cx, ev, "wamid.LENTA", "wamid.LENTA_R")).toBe(0);
      }
      expect(await estadoDoEvento(ev)).toEqual({
        tentativas: 5,
        processado: false,
        pronto_agora: false,
      });
      expect(await passadaDoWorker(cx, ev, "wamid.LENTA", "wamid.LENTA_R")).toBeNull();
      expect(await conversaDaResposta(conv)).toEqual(antes);
      const toquesAntes = await toques();

      // a confirmação, enfim: grava o wamid e devolve o evento à fila, pronto agora
      expect(await confirmar(cx, "lenta", "wamid.LENTA")).toBe(id);
      expect(await estadoDoEvento(ev)).toEqual({
        tentativas: 0,
        processado: false,
        pronto_agora: true,
      });
      // e acorda o worker (o pedido do pg_net, que sai depois do commit)
      expect(await toques()).toBe(toquesAntes + 1);
      const [toque] = await t.sql(
        `select url from net.http_request_queue order by id desc limit 1`,
      );
      expect(toque.url).toBe(`${URL_MOTOR}/api/public/cron/mensageria`);

      // a reaplicação casa: o cartão da resposta, o pedido aceito, o lembrete apagado e nada mais na
      // conversa (as regras de cada resposta)
      expect(await passadaDoWorker(cx, ev, "wamid.LENTA", "wamid.LENTA_R")).toBe(1);
      expect(await estadoDoEvento(ev)).toMatchObject({ processado: true });
      expect((await cartoes(conv)).map((c) => c.texto)).toEqual([TEXTO_PEDIDO, TEXTO_PERMITIU]);
      expect(await decisao(conv)).toMatchObject({
        resposta: "aceitou",
        texto_em_vigor: TEXTO_PERMITIU,
      });
      expect(await existe(lemb as string)).toBe(false);
      const depois = await conversaDaResposta(conv);
      expect(depois["responder_apos"]).toEqual(antes["responder_apos"]);
      expect(depois["ultima_do_lead_em"]).toEqual(antes["ultima_do_lead_em"]);
      // a Meta repete a resposta (ou duas passadas a pegam): nada duplica
      expect(
        await responderAoPedido(
          cx,
          "wamid.LENTA",
          "aceitou",
          "now() - interval '2 minutes'",
          "wamid.LENTA_R",
        ),
      ).toBe(1);
      expect(await cartoes(conv)).toHaveLength(2);
      // a confirmação repetida não devolve nada de novo nem toca de novo
      expect(await confirmar(cx, "lenta", "wamid.LENTA")).toBe(id);
      expect(await estadoDoEvento(ev)).toMatchObject({ processado: true });
      expect(await toques()).toBe(toquesAntes + 1);
    });

    it("só voltam à fila os eventos da resposta a este pedido, nesta conexão, desde a reserva; uma vez só, na troca pelo wamid; o worker só acorda quando algum volta", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      // outra conexão (desligada: o banco tem uma ativa só)
      const [{ id: cx2 }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em, parametros)
         values ('meta', 'Outra conexão', '106540352248888', false, 'desconectada', now(), '{}'::jsonb)
         returning id`,
      );
      await comMotor();
      const id = await reservarAntes(conv, cx, "so_esta", tel);
      const esgotada = await eventoDaResposta(cx, "wamid.SO", "wamid.SO_1", { tentativas: 5 });
      const pendente = await eventoDaResposta(cx, "wamid.SO", "wamid.SO_2", { tentativas: 2 });
      // a resposta a outro pedido (o que nunca foi confirmado): esgotada, e fica assim
      const outroPedido = await eventoDaResposta(cx, "wamid.NUNCA", "wamid.NUNCA_R", {
        tentativas: 5,
      });
      // o mesmo wamid citado em outra conexão
      const outraConexao = await eventoDaResposta(cx2 as string, "wamid.SO", "wamid.SO_3", {
        tentativas: 5,
      });
      // já processado (a Meta mandou de novo, e casou por outro caminho)
      const processado = await eventoDaResposta(cx, "wamid.SO", "wamid.SO_4", {
        tentativas: 1,
        processado: true,
      });
      // recebido antes da reserva (não é resposta a ela)
      const antesDaReserva = await eventoDaResposta(cx, "wamid.SO", "wamid.SO_5", {
        tentativas: 5,
        recebido: "now() - interval '11 minutes'",
      });
      // a mensagem comum que cita o pedido (o "Responder" do WhatsApp): não é resposta de permissão
      const comum = await eventoDaResposta(cx, "wamid.SO", "wamid.SO_6", {
        tentativas: 5,
        comum: true,
      });
      const toquesAntes = await toques();

      expect(await confirmar(cx, "so_esta", "wamid.SO")).toBe(id);
      const estados = async () =>
        Object.fromEntries(
          await Promise.all(
            Object.entries({
              esgotada,
              pendente,
              outroPedido,
              outraConexao,
              processado,
              antesDaReserva,
              comum,
            }).map(async ([nome, ev]) => {
              const e = await estadoDoEvento(ev);
              return [nome, [e.tentativas, e.processado]] as const;
            }),
          ),
        );
      expect(await estados()).toEqual({
        esgotada: [0, false],
        pendente: [0, false],
        outroPedido: [5, false],
        outraConexao: [5, false],
        processado: [1, true],
        antesDaReserva: [5, false],
        comum: [5, false],
      });
      expect(await toques()).toBe(toquesAntes + 1);
      const pegos = await pegarEventos();
      expect(pegos).toEqual(expect.arrayContaining([esgotada, pendente]));
      expect(
        pegos.filter((p) => [outroPedido, outraConexao, antesDaReserva, comum].includes(p)),
      ).toEqual([]);

      // uma vez só: esgotada de novo (a resposta falhou por outro motivo nas 5), a confirmação
      // repetida não a devolve, e o evento para nas 5 tentativas (não gira)
      await t.sql(
        `update public.eventos_webhook set tentativas = 5, pego_em = null where id = $1`,
        [esgotada],
      );
      expect(await confirmar(cx, "so_esta", "wamid.SO")).toBe(id);
      expect((await estadoDoEvento(esgotada)).tentativas).toBe(5);
      expect(await pegarEventos()).not.toContain(esgotada);
      expect(await toques()).toBe(toquesAntes + 1);

      // a confirmação de outro pedido, sem resposta pendente, não toca o worker
      const conv2 = await outraConversa(cx, "5511900000088");
      const id2 = await reservarAntes(conv2, cx, "sem_resposta", "5511900000088");
      expect(await confirmar(cx, "sem_resposta", "wamid.SEM_RESPOSTA")).toBe(id2);
      expect(await toques()).toBe(toquesAntes + 1);
      // e a falha (a Meta recusou: sem o wamid) não devolve nada nem toca
      const conv3 = await outraConversa(cx, "5511900000077");
      const id3 = await reservarAntes(conv3, cx, "recusada", "5511900000077");
      expect(await confirmar(cx, "recusada", null)).toBe(id3);
      expect((await estadoDoEvento(outroPedido)).tentativas).toBe(5);
      expect(await toques()).toBe(toquesAntes + 1);
    });

    it("o toque que falha não desfaz a confirmação: o evento volta à fila do mesmo jeito", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      await comMotor();
      const id = await reservarAntes(conv, cx, "toque_falha", tel);
      const ev = await eventoDaResposta(cx, "wamid.TF", "wamid.TF_R", { tentativas: 5 });
      await t.sql(
        `create or replace function net.http_post(
           url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
           headers jsonb default '{"Content-Type": "application/json"}'::jsonb,
           timeout_milliseconds integer default 5000)
         returns bigint language plpgsql as $$ begin raise exception 'pg_net_fora'; end $$`,
      );
      expect(await confirmar(cx, "toque_falha", "wamid.TF")).toBe(id);
      expect(await estadoDoEvento(ev)).toEqual({
        tentativas: 0,
        processado: false,
        pronto_agora: true,
      });
      expect(await gateways(conv)).toEqual(["wamid.TF"]);
      expect(await passadaDoWorker(cx, ev, "wamid.TF", "wamid.TF_R")).toBe(1);
    });
  },
);

// ---------------------------------------------------------------------------
// v13 do 3º envio (11ª reconferência do Sol 6.2):
// - achado 1: a resposta devolvida à fila ficava parada. A confirmação da v12 tocava com
//   acordar_motor(false), que dá 'recente' com o worker visto há menos de 40 s pelo começo da
//   transação, e a chamada em curso do worker só lê os eventos na 1ª passada; a falha do toque dava
//   no mesmo, e nenhum relógio acordava o worker por um evento sozinho. Agora a confirmação força o
//   toque, e a relogio_retornos (o job nina-retornos, a cada minuto) acorda o worker quando há
//   evento do webhook pronto pela regra da pegar_eventos_pendentes;
// - achado 2: o status do pedido (o 'failed' da Meta) que chegava antes da confirmação esgotava as
//   tentativas sem achar a mensagem (o id provisório) e não voltava: o cartão ficava 'enviada'.
//   Agora a confirmação devolve à fila também os eventos de status desse wamid.
// A corrida com a linha do motor travada está em permissao-corrida.test.ts.
// ---------------------------------------------------------------------------

/** O relógio dos retornos como o pg_cron o roda (o dono das funções do app). */
async function relogio() {
  await t.sql("set role dono_app");
  try {
    await t.sql("select public.relogio_retornos()");
  } finally {
    await t.sql("reset role");
  }
}

/** O worker visto há `ha` (null: nunca) e o último toque há `toque` (null: nenhum). */
async function motorEm(ha: string | null, toque: string | null = null) {
  await t.sql(
    `update public.configuracao
        set worker_visto_em = ${ha ? `now() - interval '${ha}'` : "null"} where id = 1`,
  );
  await t.sql(
    `update public.motor set tocado_em = ${toque ? `now() - interval '${toque}'` : "null"}`,
  );
}

/** O net.http_post da imitação (supabase-imitacao.sql), para voltar depois de quebrar. */
const HTTP_POST = `
  create or replace function net.http_post(
    url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
    headers jsonb default '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds integer default 5000)
  returns bigint language plpgsql security definer set search_path = '' as $$
  declare v_id bigint;
  begin
    insert into net.http_request_queue (method, url, headers, body, params, timeout_milliseconds)
    values ('POST', url, headers, body, params, timeout_milliseconds) returning id into v_id;
    return v_id;
  end $$`;

async function pgNetFora() {
  await t.sql(
    `create or replace function net.http_post(
       url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
       headers jsonb default '{"Content-Type": "application/json"}'::jsonb,
       timeout_milliseconds integer default 5000)
     returns bigint language plpgsql as $$ begin raise exception 'pg_net_fora'; end $$`,
  );
}

/**
 * O corpo do webhook da Meta com o status de uma mensagem (como o webhook grava em
 * eventos_webhook): entry[].changes[].value.statuses[], com o id (o wamid) e o status ('sent',
 * 'delivered', 'read' ou 'failed', este com os errors).
 */
function corpoDoStatus(wamid: string, status: string) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA-TESTE",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550001111", phone_number_id: "PHONE-TESTE" },
              statuses: [
                {
                  id: wamid,
                  status,
                  timestamp: String(Math.floor(Date.now() / 1000) - 120),
                  recipient_id: "5511900000099",
                  ...(status === "failed"
                    ? {
                        errors: [
                          {
                            code: 131026,
                            title: "Message undeliverable",
                            message: "Message undeliverable",
                          },
                        ],
                      }
                    : {}),
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

/** O evento de status gravado pelo webhook: pendente, recebido há 2 min (ou `recebido`). */
async function eventoDoStatus(
  cx: string,
  wamid: string,
  status: string,
  opcoes: { tentativas?: number; recebido?: string; processado?: boolean } = {},
) {
  const [r] = await t.sql(
    `insert into public.eventos_webhook (gateway, conexao_id, id_evento, tipo, payload, tentativas,
                                         recebido_em, processado_em)
     values ('meta', $1, $2, 'status', $3::jsonb, $4,
             ${opcoes.recebido ?? "now() - interval '2 minutes'"}, case when $5 then now() end)
     returning id`,
    [
      cx,
      `sha256:${crypto.randomUUID()}`,
      JSON.stringify(corpoDoStatus(wamid, status)),
      opcoes.tentativas ?? 0,
      Boolean(opcoes.processado),
    ],
  );
  return Number(r.id);
}

/**
 * A reaplicação de um evento de status pelo worker (reaplicarEvento): traduz o corpo gravado pelo
 * tradutor da Meta e aplica cada status pela atualizar_status (o servidor); com algum que não casou,
 * falhar_evento, senão processado. Devolve quantos casaram.
 */
async function reaplicarStatus(cx: string, id: number) {
  const [e] = await t.sql(`select payload from public.eventos_webhook where id = $1`, [id]);
  let casaram = 0;
  let pendente = false;
  for (const ev of traduzirMeta(e.payload, "PHONE-TESTE")) {
    if (ev.tipo !== "status") continue;
    const [r] = await t.como("service_role", null, (q) =>
      q(`select public.atualizar_status($1, $2, $3::public.mensagem_status, $4) as n`, [
        cx,
        ev.id,
        ev.status,
        ev.momento,
      ]),
    );
    if (Number(r.n) === 0) pendente = true;
    casaram += Number(r.n);
  }
  if (pendente) await falharEvento(id);
  else await processarEvento(id);
  return casaram;
}

describe.skipIf(!temEstrutura || !temReserva)(
  "banco: o worker acorda pela resposta e pelo status devolvidos à fila (v13 do 3º envio)",
  { timeout: TEMPO_TESTE },
  () => {
    it("o relógio acorda o worker com um evento do webhook pronto; não com o esgotado, o preso na trava, o recém-chegado nem o processado, e não com o worker ou o toque de menos de 40 s", async () => {
      const { cx } = await cenario();
      await comMotor();
      await motorEm("5 minutes");
      const antes = await toques();
      await relogio();
      expect(await toques()).toBe(antes);

      // os que a pegar_eventos_pendentes não pega não acordam ninguém
      await eventoDaResposta(cx, "wamid.RL1", "wamid.RL1_R", { tentativas: 5 });
      const preso = await eventoDaResposta(cx, "wamid.RL2", "wamid.RL2_R", { tentativas: 1 });
      await t.sql(
        `update public.eventos_webhook set pego_em = now() - interval '1 minute' where id = $1`,
        [preso],
      );
      await eventoDaResposta(cx, "wamid.RL3", "wamid.RL3_R", {
        recebido: "now() - interval '10 seconds'",
      });
      await eventoDaResposta(cx, "wamid.RL4", "wamid.RL4_R", { processado: true });
      await relogio();
      expect(await toques()).toBe(antes);
      expect(await pegarEventos()).toEqual([]);

      // o pronto (o worker falhou nele 4 vezes e soltou a trava): o relógio acorda o worker
      const pronto = await eventoDaResposta(cx, "wamid.RL5", "wamid.RL5_R", { tentativas: 4 });
      await relogio();
      expect(await toques()).toBe(antes + 1);
      const [toque] = await t.sql(
        `select url from net.http_request_queue order by id desc limit 1`,
      );
      expect(toque.url).toBe(`${URL_MOTOR}/api/public/cron/mensageria`);
      // no minuto seguinte, com o toque de agora (menos de 40 s): não toca de novo
      await relogio();
      expect(await toques()).toBe(antes + 1);
      // com o worker visto há 20 s (a chamada em curso termina lendo as pendências): não toca
      await motorEm("20 seconds", "5 minutes");
      await relogio();
      expect(await toques()).toBe(antes + 1);
      // o worker pega o pronto e falha de novo (a 5ª tentativa): esgotado, o relógio não toca mais
      await motorEm("5 minutes");
      expect(await pegarEventos()).toEqual([pronto]);
      await falharEvento(pronto);
      await relogio();
      expect(await toques()).toBe(antes + 1);
    });

    // o cenário do revisor, sem a corrida: a confirmação começa 39 s depois do worker_visto_em (a
    // chamada que o toque de 39 s atrás trouxe). Com a v12, o acordar_motor(false) dava 'recente', e
    // a chamada em curso não lê os eventos de novo; se o commit passava da última leitura das
    // pendências dela, a resposta devolvida ficava parada
    it("a confirmação toca mesmo com o worker visto há 39 s (o toque forçado); só um toque de menos de 10 s a segura", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      await comMotor();
      const id = await reservarAntes(conv, cx, "forcado", tel);
      const ev = await eventoDaResposta(cx, "wamid.FORCADO", "wamid.FORCADO_R", { tentativas: 5 });
      await motorEm("39 seconds", "39 seconds");
      const antes = await toques();
      expect(await confirmar(cx, "forcado", "wamid.FORCADO")).toBe(id);
      expect(await estadoDoEvento(ev)).toMatchObject({ tentativas: 0, pronto_agora: true });
      expect(await toques()).toBe(antes + 1);

      // com um toque de 5 s atrás (outra chamada acabou de ser pedida e vai ler os eventos depois
      // deste commit), a confirmação não pede outra
      const conv2 = await outraConversa(cx, "5511900000066");
      const id2 = await reservarAntes(conv2, cx, "forcado_recente", "5511900000066");
      const ev2 = await eventoDaResposta(cx, "wamid.FORCADO2", "wamid.FORCADO2_R", {
        tentativas: 5,
      });
      await motorEm("39 seconds", "5 seconds");
      expect(await confirmar(cx, "forcado_recente", "wamid.FORCADO2")).toBe(id2);
      expect(await estadoDoEvento(ev2)).toMatchObject({ tentativas: 0, pronto_agora: true });
      expect(await toques()).toBe(antes + 1);
    });

    it("a confirmação com o toque falhando (o pg_net fora): o relógio acorda o worker no minuto seguinte, a reaplicação casa, e o relógio para", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      await comMotor();
      await motorEm("5 minutes");
      const id = await reservarAntes(conv, cx, "relogio_salva", tel);
      const ev = await eventoDaResposta(cx, "wamid.RS", "wamid.RS_R", { tentativas: 5 });
      const antes = await toques();
      await pgNetFora();
      expect(await confirmar(cx, "relogio_salva", "wamid.RS")).toBe(id);
      expect(await estadoDoEvento(ev)).toEqual({
        tentativas: 0,
        processado: false,
        pronto_agora: true,
      });
      // a confirmação repetida não devolve nem toca de novo
      await t.sql(HTTP_POST);
      expect(await confirmar(cx, "relogio_salva", "wamid.RS")).toBe(id);
      expect(await toques()).toBe(antes);

      // o minuto seguinte: o relógio vê o evento pronto e acorda o worker
      await relogio();
      expect(await toques()).toBe(antes + 1);
      expect(await passadaDoWorker(cx, ev, "wamid.RS", "wamid.RS_R")).toBe(1);
      expect(await decisao(conv)).toMatchObject({ resposta: "aceitou" });
      // processado: o relógio não toca mais
      await motorEm("5 minutes");
      await relogio();
      expect(await toques()).toBe(antes + 1);
    });

    it("o corpo de status que a confirmação procura é o que o tradutor da Meta lê como status da mensagem (o id)", () => {
      expect(traduzirMeta(corpoDoStatus("wamid.ST", "failed"), "PHONE-TESTE")).toMatchObject([
        { tipo: "status", id: "wamid.ST", status: "falhou" },
      ]);
      expect(traduzirMeta(corpoDoStatus("wamid.ST", "sent"), "PHONE-TESTE")).toMatchObject([
        { tipo: "status", id: "wamid.ST", status: "enviada" },
      ]);
    });

    // achado 2, o cenário do revisor: o 'failed' do pedido chega antes da confirmação, não acha a
    // mensagem (ainda com o id provisório) e gasta as 5 tentativas. Com a v12, depois da
    // confirmação o evento continuava esgotado, e o cartão ficava 'enviada' (o painel esperava o
    // lead por até 24 h)
    it("o status do pedido que chegou antes da confirmação e esgotou (o 'failed' da Meta) volta à fila e é aplicado depois dela: o cartão fica 'falhou', e a conversa continua com a Ciranda", async () => {
      const { cx, conversa: conv, tel } = await cenario();
      await comMotor();
      await motorEm("5 minutes");
      const id = await reservarAntes(conv, cx, "status_falhou", tel);
      const antes = await conversaDaResposta(conv);
      // o webhook e as 4 do worker: o status não acha a mensagem (o id provisório)
      const enviado = await eventoDoStatus(cx, "wamid.SF", "sent", { tentativas: 4 });
      const falhou = await eventoDoStatus(cx, "wamid.SF", "failed", { tentativas: 4 });
      expect(await pegarEventos()).toEqual([enviado, falhou]);
      expect(await reaplicarStatus(cx, enviado)).toBe(0);
      expect(await reaplicarStatus(cx, falhou)).toBe(0);
      expect(await estadoDoEvento(falhou)).toMatchObject({ tentativas: 5, processado: false });
      expect(await pegarEventos()).toEqual([]);
      // os que não voltam: o status de outro pedido, o de outra conexão, o recebido antes da
      // reserva e o já processado
      const [{ id: cx2 }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em, parametros)
         values ('meta', 'Outra conexão', '106540352247777', false, 'desconectada', now(), '{}'::jsonb)
         returning id`,
      );
      const outroPedido = await eventoDoStatus(cx, "wamid.SF_OUTRO", "failed", { tentativas: 5 });
      const outraConexao = await eventoDoStatus(cx2 as string, "wamid.SF", "failed", {
        tentativas: 5,
      });
      const antesDaReserva = await eventoDoStatus(cx, "wamid.SF", "failed", {
        tentativas: 5,
        recebido: "now() - interval '11 minutes'",
      });
      const processado = await eventoDoStatus(cx, "wamid.SF", "delivered", {
        tentativas: 1,
        processado: true,
      });
      const toquesAntes = await toques();

      expect(await confirmar(cx, "status_falhou", "wamid.SF")).toBe(id);
      const estados = Object.fromEntries(
        await Promise.all(
          Object.entries({
            enviado,
            falhou,
            outroPedido,
            outraConexao,
            antesDaReserva,
            processado,
          }).map(async ([nome, e]) => {
            const s = await estadoDoEvento(e);
            return [nome, [s.tentativas, s.processado]] as const;
          }),
        ),
      );
      expect(estados).toEqual({
        enviado: [0, false],
        falhou: [0, false],
        outroPedido: [5, false],
        outraConexao: [5, false],
        antesDaReserva: [5, false],
        processado: [1, true],
      });
      expect(await toques()).toBe(toquesAntes + 1);

      // o worker os pega na ordem em que chegaram e aplica: o 'sent' (já enviada) e o 'failed'
      expect(await pegarEventos()).toEqual([enviado, falhou]);
      expect(await reaplicarStatus(cx, enviado)).toBe(1);
      expect(await reaplicarStatus(cx, falhou)).toBe(1);
      const [msg] = await t.sql(
        `select m.status, m.erro from public.mensagens m
           join public.ligacao_permissoes p on p.mensagem_id = m.id where p.id = $1`,
        [id],
      );
      expect({ ...msg }).toEqual({ status: "falhou", erro: "falha_no_gateway" });
      // o pedido que a Meta marca 'failed' não tira a conversa da Ciranda (o gatilho o deixa de fora)
      expect(await conversaDaResposta(conv)).toEqual(antes);
      // uma vez por pedido: a confirmação repetida não devolve nada nem toca
      expect(await confirmar(cx, "status_falhou", "wamid.SF")).toBe(id);
      expect(await estadoDoEvento(outroPedido)).toMatchObject({ tentativas: 5 });
      expect(await toques()).toBe(toquesAntes + 1);
    });
  },
);

// ---------------------------------------------------------------------------
// A trava do 3º envio: ele parte do texto mais recente de cada função na base (o rascunho de 18/11
// partia da dashboard_periodo da 0017 e desfaria o filtro dos retornos da 0046). Desde 24/11/2026,
// em 6 partes: a trava é a mesma nas 6, salvo o c_parte (e as dependências do envio, só na 1ª), e
// confere o envio inteiro: a lista das 19 funções traz a parte que recria (ou cria) cada uma.
// ---------------------------------------------------------------------------
/** O gatilho mensagens_envio_falhou (md5 da definição sem o "public."): o da base 0018 e o do envio. */
const GATILHO_PARTIDA = "7869a3a7124cfd889490d9788ae31ad5";
const GATILHO_ENVIO = "cd9a9261f407c85e05a32e5c51da0818";

/**
 * A única diferença conhecida entre as partes aplicadas e as aprovadas (24/11/2026): na migration
 * da parte 3 (drizzle 0028, base 0050), o agente do Lovable errou o h_partida da marcar_lida na
 * lista da trava ao redigitar o texto. Foi o que rodou no banco (o LEIA-ME da base). Não muda nada:
 * a marcar_lida já está com o texto do envio desde a parte 1, e a trava não deixa nada no banco. O
 * linhasDaTrava não reconhece a tupla truncada.
 */
const MARCAR_LIDA_TRUNCADA =
  "(1, 'marcar_lida', '91dde95e8ab2a20d3c2a1d4954909', '01758e5b0e1d2ea36a953200bb6cec30', 'v', 0)";

/**
 * A lista da trava: (parte, nome, h_partida ou null na função nova, h_envio, volatilidade, linhas
 * estimadas). Os SELECTs do cabeçalho também têm tuplas com o nome e os hashes, mas sem a parte.
 */
function linhasDaTrava(texto: string) {
  return [
    ...texto.matchAll(
      /\(([1-9]), '([a-z_]+)', (?:'([0-9a-f]{32})'|null), '([0-9a-f]{32})', '([sv])', ([0-9]+)\)/g,
    ),
  ].map((m) => ({
    parte: Number(m[1]),
    nome: m[2]!,
    partida: m[3] ?? null,
    envio: m[4]!,
    vol: m[5]!,
    // v9: as linhas estimadas (prorows) que a trava confere
    linhas: m[6]!,
  }));
}

/** As 16 funções que o envio recria (com o texto de partida). */
async function lista(arq: string) {
  return linhasDaTrava(await readFile(arq, "utf8"))
    .filter((x) => x.partida !== null)
    .map((x) => ({ ...x, partida: x.partida! }));
}

/** Aplica as partes do 3º envio, em ordem (cada uma num exec, como uma migration). */
async function aplicarAjustes(b: Banco) {
  for (const arq of arqsAjustes) await b.aplicar(arq);
}

/** O SELECT de conferência do cabeçalho de uma parte (uma instrução). */
function selectDoCabecalho(texto: string) {
  const m = /Antes e depois de aplicar, conferir em produção[^\n]*\n((?:-- {3}[^\n]*\n)+)/.exec(
    texto,
  );
  return m
    ? m[1]!
        .replace(/^-- {3}/gm, "")
        .replace(/\n/g, " ")
        .trim()
    : null;
}

/**
 * Os atributos de execução que a trava confere desde a v7 (6ª revisão do Sol 6.2, achado 4), no
 * formato dela: security definer, volatilidade, strict, parallel, leakproof, o custo e as linhas
 * estimadas (v9, 7ª reconferência, achado 3) e as configurações.
 */
async function atributos(b: Banco, nome: string) {
  const [a] = await b.sql(
    `select concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
                      p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ',')) as a
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = $1`,
    [nome],
  );
  return a?.a as string | undefined;
}

/** As funções que o envio cria (v4; v8: as 3), sem o texto de partida, em ordem de nome. */
async function novas(arq: string) {
  return linhasDaTrava(await readFile(arq, "utf8"))
    .filter((x) => x.partida === null)
    .map((x) => ({ nome: x.nome, envio: x.envio, parte: x.parte }))
    .sort((a, b) => (a.nome < b.nome ? -1 : 1));
}

async function md5Das(b: Banco, nomes: string[]) {
  const r = await b.sql(
    `select p.proname as nome, md5(p.prosrc) as h from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any ($1::text[]) order by 1`,
    [nomes],
  );
  return Object.fromEntries(r.map((l) => [l.nome as string, l.h as string]));
}

async function acl(b: Banco, nomes: string[]) {
  return b.sql(
    `select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.proacl::text as acl,
            p.prosecdef, p.proconfig::text as config, pg_get_userbyid(p.proowner) as dono,
            p.provolatile::text as vol, p.proisstrict, p.proparallel::text as par, p.proleakproof
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any ($1::text[]) order by 1, 2`,
    [nomes],
  );
}

async function gatilho(b: Banco) {
  const [g] = await b.sql(
    `select pg_get_triggerdef(tg.oid) as def from pg_trigger tg
      where tg.tgrelid = 'public.mensagens'::regclass and tg.tgname = 'mensagens_envio_falhou'`,
  );
  return g?.def as string | undefined;
}

/** O estado do gatilho (tgenabled: O ligado, D desligado, R só na réplica, A sempre). */
async function estadoDoGatilho(b: Banco) {
  const [g] = await b.sql(
    `select tg.tgenabled::text as e from pg_trigger tg
      where tg.tgrelid = 'public.mensagens'::regclass and tg.tgname = 'mensagens_envio_falhou'`,
  );
  return g?.e as string | undefined;
}

async function colunas(b: Banco) {
  return b.sql(
    `select table_name, column_name, data_type, is_nullable, column_default
       from information_schema.columns
      where table_schema = 'public'
        and (table_name, column_name) in (('conversas', 'nao_lidas_permissao'),
                                          ('ligacao_permissoes', 'telefone'))
      order by 1, 2`,
  );
}

describe.skipIf(!arqAjustes || !baseSem)(
  "banco: a trava do nina_permissao_no_chat_ajustes",
  { timeout: TEMPO_TESTE },
  () => {
    const s = usarBanco(baseSem!);

    it("antes dele, o texto da base (h_partida); depois, o do envio (h_envio); de novo, igual; a mesma assinatura e os mesmos grants", async () => {
      const l = await lista(arqAjustes!);
      const nomes = l.map((x) => x.nome);
      expect(nomes.sort()).toEqual([
        "concluir_envio",
        "dashboard",
        "dashboard_agora",
        "dashboard_custo",
        "dashboard_funil",
        "dashboard_periodo",
        "dashboard_problemas",
        "devolver_para_nina",
        "ligacao_avisar_falha",
        "ligacao_permissao_registrar",
        "ligacao_permissao_responder",
        "marcar_lida",
        "pegar_rodadas",
        "pegar_rodadas_com_retornos",
        "relogio_retornos",
        "tg_mensagens_apos_inserir",
      ]);
      // v4: a função que o envio cria fica na lista sem o h_partida, só com o h_envio (v8: e as duas
      // da reserva antes do envio à Meta)
      const n = await novas(arqAjustes!);
      expect(n.map((x) => x.nome)).toEqual([
        "ligacao_permissao_confirmar",
        "ligacao_permissao_registrar_destino",
        "ligacao_permissao_responder_destino",
      ]);
      // cada função recriada pelo envio (nas partes, uma vez só) está na trava (nenhuma recriada
      // sem conferir o texto de antes)
      const recriadas = (await Promise.all(arqsAjustes.map((a) => readFile(a, "utf8")))).flatMap(
        (texto) =>
          [...texto.matchAll(/create or replace function public\.([a-z_]+)\(/g)].map((m) => m[1]!),
      );
      expect([...recriadas].sort()).toEqual([...nomes, ...n.map((x) => x.nome)].sort());
      expect(await md5Das(s, nomes)).toEqual(Object.fromEntries(l.map((x) => [x.nome, x.partida])));
      expect(
        await md5Das(
          s,
          n.map((x) => x.nome),
        ),
      ).toEqual({});
      expect(await colunas(s)).toEqual([]);
      const aclAntes = await acl(s, nomes);
      expect(await gatilho(s)).not.toContain("permissao_ligacao");
      await aplicarAjustes(s);
      const depois = {
        ...Object.fromEntries(l.map((x) => [x.nome, x.envio])),
        ...Object.fromEntries(n.map((x) => [x.nome, x.envio])),
      };
      const todas = [...nomes, ...n.map((x) => x.nome)];
      expect(await md5Das(s, todas)).toEqual(depois);
      expect(await acl(s, nomes)).toEqual(aclAntes);
      // a nova: security definer, search_path vazio, só o service_role executa (como a registrar)
      const [nova] = await acl(s, ["ligacao_permissao_registrar_destino"]);
      const [velha] = aclAntes.filter((a) => a.proname === "ligacao_permissao_registrar");
      expect(nova).toEqual({
        ...velha,
        proname: "ligacao_permissao_registrar_destino",
        args: `${velha.args}, p_telefone text`,
      });
      // v8: as da reserva, iguais às de antes (só o service_role executa)
      const [respostaNova] = await acl(s, ["ligacao_permissao_responder_destino"]);
      const [respostaVelha] = aclAntes.filter((a) => a.proname === "ligacao_permissao_responder");
      expect(respostaNova).toEqual({
        ...respostaVelha,
        proname: "ligacao_permissao_responder_destino",
        // v10: e o wamid da própria resposta (cada resposta é uma mensagem do chat); v11: sem o
        // número de quem respondeu (a resposta casa só pelo wamid do pedido)
        args: `${respostaVelha.args}, p_resposta_wamid text`,
      });
      const [confirmacao] = await acl(s, ["ligacao_permissao_confirmar"]);
      expect(confirmacao).toEqual({
        ...velha,
        proname: "ligacao_permissao_confirmar",
        args: "p_conexao uuid, p_reserva text, p_wamid text",
      });
      expect(await gatilho(s)).toContain("permissao_ligacao");
      expect(await estadoDoGatilho(s)).toBe("O");
      // as colunas novas só acrescentam: a das não lidas nasce 0 (com default), o telefone nulo
      expect(await colunas(s)).toEqual([
        {
          table_name: "conversas",
          column_name: "nao_lidas_permissao",
          data_type: "integer",
          is_nullable: "NO",
          column_default: "0",
        },
        {
          table_name: "ligacao_permissoes",
          column_name: "telefone",
          data_type: "text",
          is_nullable: "YES",
          column_default: null,
        },
      ]);
      await aplicarAjustes(s);
      expect(await md5Das(s, todas)).toEqual(depois);
      expect(await acl(s, nomes)).toEqual(aclAntes);
    });

    // 24/11/2026: a v13 em 6 partes, cada uma numa mensagem ao agente do Lovable. A trava é a mesma
    // nas 6, salvo o c_parte (e as dependências do envio, que só a 1ª confere); cada parte recria
    // só as funções que a lista dá a ela, e a 1ª também o gatilho e as colunas
    it("as partes: a mesma lista na trava de cada uma, o c_parte na ordem e cada função na parte que a lista diz", async () => {
      const textos = await Promise.all(arqsAjustes.map((a) => readFile(a, "utf8")));
      const listas = textos.map(linhasDaTrava);
      expect(listas[0]!.length).toBe(19);
      for (const [i, x] of listas.entries()) {
        // a parte 3 como o Lovable a aplicou (MARCAR_LIDA_TRUNCADA): a lista sem a marcar_lida
        if (textos[i]!.includes(MARCAR_LIDA_TRUNCADA)) {
          expect(i + 1, "o literal truncado só na parte 3").toBe(3);
          expect(x).toEqual(listas[0]!.filter((y) => y.nome !== "marcar_lida"));
        } else {
          expect(x).toEqual(listas[0]);
        }
      }
      const k = textos.map((_t, i) => i + 1);
      expect(
        textos.map((t) => Number(/c_parte\s+constant integer := ([0-9]+);/.exec(t)?.[1])),
      ).toEqual(k);
      expect(
        textos.map((t) =>
          [...t.matchAll(/^create or replace function public\.([a-z_]+)\(/gm)]
            .map((m) => m[1])
            .sort(),
        ),
      ).toEqual(
        k.map((p) =>
          listas[0]!
            .filter((x) => x.parte === p)
            .map((x) => x.nome)
            .sort(),
        ),
      );
      // as colunas antes de quem as usa; a função nova antes da que a chama
      const parteDe = (nome: string) => listas[0]!.find((x) => x.nome === nome)!.parte;
      expect(parteDe("ligacao_permissao_registrar_destino")).toBeLessThanOrEqual(
        parteDe("ligacao_permissao_registrar"),
      );
      expect(parteDe("ligacao_permissao_responder_destino")).toBeLessThanOrEqual(
        parteDe("ligacao_permissao_responder"),
      );
      expect(parteDe("pegar_rodadas")).toBe(parteDe("pegar_rodadas_com_retornos"));
      const naPrimeira = k.map((p) => p === 1);
      expect(textos.map((t) => /create or replace trigger mensagens_envio_falhou/.test(t))).toEqual(
        naPrimeira,
      );
      expect(textos.map((t) => /^ {2}add column if not exists/m.test(t))).toEqual(naPrimeira);
      expect(textos.map((t) => /message = 'falta_nina_motor_acordado'/.test(t))).toEqual(
        naPrimeira,
      );
      // as que leem ou zeram o nao_lidas_permissao entram com o gatilho de inserção que o grava
      expect(["marcar_lida", "dashboard_agora", "tg_mensagens_apos_inserir"].map(parteDe)).toEqual([
        1, 1, 1,
      ]);
    });

    it("cada parte, em ordem: antes, as dela e as das seguintes com o texto de partida (as novas, ausentes); depois, as dela com o do envio; de novo, nada muda", async () => {
      const lst = linhasDaTrava(await readFile(arqAjustes!, "utf8"));
      const todas = lst.map((x) => x.nome);
      const esperado = (aplicadas: number) =>
        Object.fromEntries(
          lst
            .filter((x) => x.parte <= aplicadas || x.partida !== null)
            .map((x) => [x.nome, x.parte <= aplicadas ? x.envio : x.partida]),
        );
      for (const [i, arq] of arqsAjustes.entries()) {
        expect(await md5Das(s, todas), `antes da parte ${i + 1}`).toEqual(esperado(i));
        await s.aplicar(arq);
        expect(await md5Das(s, todas), `depois da parte ${i + 1}`).toEqual(esperado(i + 1));
        const g = await gatilho(s);
        await s.aplicar(arq);
        expect(await md5Das(s, todas), `a parte ${i + 1} de novo`).toEqual(esperado(i + 1));
        expect(await gatilho(s)).toBe(g);
      }
      expect(await gatilho(s)).toContain("permissao_ligacao");
      // a 1ª de novo, depois da última: nada muda
      await s.aplicar(arqsAjustes[0]!);
      expect(await md5Das(s, todas)).toEqual(esperado(arqsAjustes.length));
    });

    it.skipIf(arqsAjustes.length < 2)(
      "uma parte sem a anterior recusa sem mudar nada (falta_parte_anterior_do_ajuste)",
      async () => {
        const todas = linhasDaTrava(await readFile(arqAjustes!, "utf8")).map((x) => x.nome);
        for (let k = 2; k <= arqsAjustes.length; k++) {
          // aplicadas as partes 1 a k-2: a k recusa, e a k-1 entra
          for (let j = k; j <= arqsAjustes.length; j++) {
            const antes = { f: await md5Das(s, todas), g: await gatilho(s), c: await colunas(s) };
            const e = await s.erro(
              s.aplicar(arqsAjustes[j - 1]!),
              "falta_parte_anterior_do_ajuste",
            );
            expect(String((e as { hint?: string }).hint)).toContain(`(parte ${k - 1})`);
            expect({ f: await md5Das(s, todas), g: await gatilho(s), c: await colunas(s) }).toEqual(
              antes,
            );
          }
          await s.aplicar(arqsAjustes[k - 2]!);
        }
      },
    );

    it.skipIf(arqsAjustes.length < 2).each([
      [
        "só num atributo (o search_path da marcar_lida)",
        "marcar_lida",
        async (b: Banco) => {
          await b.sql(`alter function public.marcar_lida(uuid) set search_path = public`);
        },
      ],
      [
        "no corpo (um comentário a mais na dashboard_agora)",
        "dashboard_agora",
        async (b: Banco) => {
          const [d] = await b.sql(
            `select pg_get_functiondef('public.dashboard_agora()'::regprocedure) as def`,
          );
          await b.sql(String(d.def).replace("begin\n", "begin\n  -- outra entrega\n"));
        },
      ],
    ])(
      "uma função da 1ª parte mudada %s depois dela, por outra entrega: a 2ª recusa sem mudar nada (funcao_mudou_antes_do_ajuste)",
      async (_como, nome, mudar) => {
        const todas = linhasDaTrava(await readFile(arqAjustes!, "utf8")).map((x) => x.nome);
        await s.aplicar(arqsAjustes[0]!);
        await mudar(s);
        const antes = { f: await md5Das(s, todas), a: await atributos(s, nome) };
        const e = await s.erro(s.aplicar(arqsAjustes[1]!), "funcao_mudou_antes_do_ajuste");
        expect(String((e as { hint?: string }).hint)).toContain(nome);
        expect({ f: await md5Das(s, todas), a: await atributos(s, nome) }).toEqual(antes);
      },
    );

    // v4 (achado 5 da 3ª revisão do Sol 6.2): o create or replace trigger liga o gatilho; a
    // reaplicação religava o gatilho desligado (tgenabled de D para O)
    it("o gatilho desligado continua desligado: na 1ª aplicação e na reaplicação", async () => {
      await s.sql(`alter table public.mensagens disable trigger mensagens_envio_falhou`);
      await aplicarAjustes(s);
      expect(await gatilho(s)).toContain("permissao_ligacao");
      expect(await estadoDoGatilho(s)).toBe("D");
      await aplicarAjustes(s);
      expect(await estadoDoGatilho(s)).toBe("D");
      // ligado depois, a reaplicação não mexe; o "sempre" (A) também fica
      await s.sql(`alter table public.mensagens enable always trigger mensagens_envio_falhou`);
      await aplicarAjustes(s);
      expect(await estadoDoGatilho(s)).toBe("A");
    });

    it("o gatilho só na réplica (R), ainda com a definição da base 0018: recriado com o tipo de fora, e continua R", async () => {
      await s.sql(`alter table public.mensagens enable replica trigger mensagens_envio_falhou`);
      await aplicarAjustes(s);
      expect(await gatilho(s)).toContain("permissao_ligacao");
      expect(await estadoDoGatilho(s)).toBe("R");
    });

    // v4 (achado 4 da 3ª revisão do Sol 6.2): o envio vai antes do código do PR #28. Com a resposta
    // gravada pela ligacao_permissao_responder da base 0041 (o código veio antes), a 1ª aplicação
    // recusa; aplicado antes, a reaplicação passa mesmo com respostas gravadas
    async function pedidoRespondido(b: Banco, wamid: string) {
      const [{ id: cx }] = await b.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em)
         values ('meta', 'Conexão da trava', $1, true, 'conectada', now() - interval '1 hour') returning id`,
        [`trava-${wamid}`],
      );
      const [r] = await b.sql(
        `select * from public.registrar_entrada($1, $2::jsonb, 'Lia', $3::jsonb)`,
        [
          cx,
          JSON.stringify([
            { tipo: "telefone", valor: `551190000${wamid.length}${wamid.length}99` },
          ]),
          JSON.stringify({
            id_externo: `wamid.lead-${wamid}`,
            tipo: "texto",
            texto: "Oi",
            momento: new Date().toISOString(),
          }),
        ],
      );
      await b.como("service_role", null, (q) =>
        q(`select public.ligacao_permissao_registrar($1, $2, $3, null, 'Podemos ligar?', now())`, [
          r.conversa_id,
          cx,
          wamid,
        ]),
      );
      await b.como("service_role", null, (q) =>
        q(
          `select public.ligacao_permissao_responder($1, $2, 'aceitou', false, now() + interval '7 days', now(), 'Permitiu')`,
          [cx, wamid],
        ),
      );
      return r.conversa_id as string;
    }

    it("com resposta ao pedido já gravada pela função da base 0041 (o código do PR #28 veio antes), recusa sem mudar nada", async () => {
      const nomes = (await lista(arqAjustes!)).map((x) => x.nome);
      await pedidoRespondido(s, "wamid.trava-ordem1");
      const antes = { f: await md5Das(s, nomes), g: await gatilho(s), c: await colunas(s) };
      const e = await s.erro(aplicarAjustes(s), "resposta_antes_do_ajuste");
      expect(String((e as { hint?: string }).hint)).toContain("PR #28");
      expect({ f: await md5Das(s, nomes), g: await gatilho(s), c: await colunas(s) }).toEqual(
        antes,
      );
    });

    // 24/11/2026: com as partes, a ligacao_permissao_responder só muda na última; até lá, cada parte
    // confere de novo que o código do PR #28 não gravou resposta
    it.skipIf(arqsAjustes.length < 2)(
      "depois da 1ª parte, com resposta já gravada pela função da base 0041, a parte seguinte também recusa sem mudar nada",
      async () => {
        const todas = linhasDaTrava(await readFile(arqAjustes!, "utf8")).map((x) => x.nome);
        await s.aplicar(arqsAjustes[0]!);
        await pedidoRespondido(s, "wamid.trava-partes");
        const antes = await md5Das(s, todas);
        await s.erro(s.aplicar(arqsAjustes[1]!), "resposta_antes_do_ajuste");
        expect(await md5Das(s, todas)).toEqual(antes);
      },
    );

    it("aplicado antes do código: a resposta gravada depois não impede a reaplicação", async () => {
      await aplicarAjustes(s);
      await pedidoRespondido(s, "wamid.trava-ordem2");
      await aplicarAjustes(s);
    });

    // v8: as duas funções da reserva antes do envio à Meta entram na mesma lista
    it.each([
      [
        "ligacao_permissao_registrar_destino",
        `p_conversa uuid, p_conexao uuid, p_wamid text, p_membro uuid, p_texto text,
         p_momento timestamptz, p_telefone text`,
        "uuid",
      ],
      ["ligacao_permissao_confirmar", "p_conexao uuid, p_reserva text, p_wamid text", "uuid"],
      [
        "ligacao_permissao_responder_destino",
        `p_conexao uuid, p_pedido_wamid text, p_resposta text, p_permanente boolean,
         p_expira_em timestamptz, p_momento timestamptz, p_texto text, p_resposta_wamid text`,
        "integer",
      ],
    ])(
      "com a função nova %s já criada por outra entrega com outro texto, recusa sem mudar nada",
      async (nome, args, volta) => {
        const nomes = (await lista(arqAjustes!)).map((x) => x.nome);
        await s.sql(`
          create function public.${nome}(${args})
          returns ${volta} language sql as $f$ select null::${volta} $f$`);
        const antes = await md5Das(s, nomes);
        const e = await s.erro(aplicarAjustes(s), "funcao_mudou_antes_do_ajuste");
        expect(String((e as { hint?: string }).hint)).toContain(nome);
        expect(await md5Das(s, nomes)).toEqual(antes);
        expect(await colunas(s)).toEqual([]);
      },
    );

    // 24/11/2026: cada parte tem o SELECT dela, com os objetos que ela muda e o estado de cada um
    // ('partida', 'envio', 'ausente' ou 'outro'), as respostas com mensagem e, na parte da
    // relogio_retornos, os eventos do webhook (v13)
    it("o SELECT de conferência de cada parte roda numa instrução só: antes dela, os objetos dela com o texto de partida (ou ausentes); depois, com o deste envio", async () => {
      const porNome = (a: { nome: string }, b: { nome: string }) => (a.nome < b.nome ? -1 : 1);
      const ordenado = (linhas: Linha[]) => [...linhas].sort(porNome);
      const todas = linhasDaTrava(await readFile(arqAjustes!, "utf8"));
      let comEventos = 0;
      for (const [i, arq] of arqsAjustes.entries()) {
        const k = i + 1;
        const texto = await readFile(arq, "utf8");
        const select = selectDoCabecalho(texto);
        expect(select, `o SELECT no cabeçalho da parte ${k}`).toBeTruthy();
        expect(select).not.toContain(";");
        const daParte = todas.filter((x) => x.parte === k);
        // v7: a coluna a, com os atributos de execução que a trava confere (v9: o custo e as linhas)
        const funcao = (x: (typeof todas)[number], depois: boolean) =>
          depois
            ? {
                nome: x.nome,
                h: x.envio,
                a: `t ${x.vol} f u f 100 ${x.linhas} search_path=""`,
                estado: "envio",
              }
            : x.partida
              ? {
                  nome: x.nome,
                  h: x.partida,
                  a: `t ${x.vol} f u f 100 ${x.linhas} search_path=""`,
                  estado: "partida",
                }
              : // a função nova, ainda ausente: sem o md5 e sem os atributos (o concat_ws de nulos dá '')
                { nome: x.nome, h: null, a: "", estado: "ausente" };
        const temEventos = /'eventos não processados'/.test(select!);
        if (temEventos) comEventos += 1;
        const esperado = (depois: boolean) =>
          [
            ...daParte.map((x) => funcao(x, depois)),
            ...(k === 1
              ? [
                  {
                    nome: "gatilho O",
                    h: depois ? GATILHO_ENVIO : GATILHO_PARTIDA,
                    a: null,
                    estado: depois ? "envio" : "partida",
                  },
                  {
                    nome: "coluna conversas.nao_lidas_permissao",
                    h: depois ? "integer" : null,
                    a: depois ? "NO 0" : null,
                    estado: depois ? "envio" : "ausente",
                  },
                  {
                    nome: "coluna ligacao_permissoes.telefone",
                    h: depois ? "text" : null,
                    a: depois ? "YES null" : null,
                    estado: depois ? "envio" : "ausente",
                  },
                ]
              : []),
            { nome: "respostas com mensagem", h: "0", a: null, estado: null },
            // v13: os eventos do webhook sem processar (h) e os prontos para o worker (a)
            ...(temEventos
              ? [{ nome: "eventos não processados", h: "0", a: "0", estado: null }]
              : []),
          ].sort(porNome);
        expect(ordenado(await s.sql(select!)), `parte ${k}, antes`).toEqual(esperado(false));
        await s.aplicar(arq);
        expect(ordenado(await s.sql(select!)), `parte ${k}, depois`).toEqual(esperado(true));
        if (temEventos) {
          // v13: o esgotado e o preso na trava contam só no h; o pronto, nos dois; o processado,
          // em nenhum
          await s.sql(
            `insert into public.eventos_webhook (gateway, id_evento, payload, tentativas, recebido_em,
                                                 pego_em, processado_em)
             values ('meta', 'sel-1', '{}'::jsonb, 5, now() - interval '1 hour', null, null),
                    ('meta', 'sel-2', '{}'::jsonb, 1, now() - interval '1 hour', now(), null),
                    ('meta', 'sel-3', '{}'::jsonb, 2, now() - interval '1 hour', null, null),
                    ('meta', 'sel-4', '{}'::jsonb, 0, now() - interval '1 hour', null, now())`,
          );
          expect((await s.sql(select!)).find((x) => x.nome === "eventos não processados")).toEqual({
            nome: "eventos não processados",
            h: "3",
            a: "1",
            estado: null,
          });
          await s.sql(`delete from public.eventos_webhook where id_evento like 'sel-%'`);
        }
      }
      // a linha dos eventos fica na parte da relogio_retornos (o toque pelo evento pronto, v13)
      expect(comEventos).toBe(1);
      const l = await lista(arqAjustes!);
      // as 6 do Dashboard são stable; as outras, volatile (o que está na base de partida); o custo
      // é o padrão (100) em todas, e as linhas estimadas, 1000 nas duas que devolvem setof
      for (const x of l) {
        expect(await atributos(s, x.nome)).toBe(`t ${x.vol} f u f 100 ${x.linhas} search_path=""`);
      }
      expect(
        l
          .filter((x) => x.linhas !== "0")
          .map((x) => [x.nome, x.linhas])
          .sort(),
      ).toEqual([
        ["pegar_rodadas", "1000"],
        ["pegar_rodadas_com_retornos", "1000"],
      ]);
      expect(
        l
          .filter((x) => x.vol === "s")
          .map((x) => x.nome)
          .sort(),
      ).toEqual([
        "dashboard",
        "dashboard_agora",
        "dashboard_custo",
        "dashboard_funil",
        "dashboard_periodo",
        "dashboard_problemas",
      ]);
    });

    // v7 (6ª revisão do Sol 6.2, achado 4): a trava conferia só o corpo. Uma entrega que mudou só um
    // atributo de execução passava, e o create or replace deste envio o desfazia
    it.each([
      [
        "o search_path",
        "marcar_lida",
        "alter function public.marcar_lida(uuid) set search_path = public",
        "t v f u f 100 0 search_path=public",
      ],
      [
        "o security definer",
        "devolver_para_nina",
        "alter function public.devolver_para_nina(uuid) security invoker",
        'f v f u f 100 0 search_path=""',
      ],
      [
        "a volatilidade",
        "dashboard_agora",
        "alter function public.dashboard_agora() volatile",
        't v f u f 100 0 search_path=""',
      ],
      [
        "uma configuração a mais",
        "pegar_rodadas",
        "alter function public.pegar_rodadas(integer) set statement_timeout = '5s'",
        't v f u f 100 1000 search_path="",statement_timeout=5s',
      ],
      // v9 (7ª reconferência do Sol 6.2, achado 3): o custo e as linhas estimadas
      [
        "o custo (COST)",
        "devolver_para_nina",
        "alter function public.devolver_para_nina(uuid) cost 500",
        't v f u f 500 0 search_path=""',
      ],
      [
        "as linhas estimadas (ROWS)",
        "pegar_rodadas_com_retornos",
        "alter function public.pegar_rodadas_com_retornos(integer, integer) rows 10",
        't v f u f 100 10 search_path=""',
      ],
    ])(
      "com %s de uma função mudado por outra entrega (só o atributo, o corpo igual), recusa sem mudar nada",
      async (_atributo, nome, alterar, mudado) => {
        const nomes = (await lista(arqAjustes!)).map((x) => x.nome);
        await s.sql(alterar);
        expect(await atributos(s, nome)).toBe(mudado);
        const antes = await md5Das(s, nomes);
        const e = await s.erro(aplicarAjustes(s), "funcao_mudou_antes_do_ajuste");
        expect(String((e as { hint?: string }).hint)).toContain(nome);
        expect(await md5Das(s, nomes)).toEqual(antes);
        expect(await atributos(s, nome)).toBe(mudado);
        expect(await colunas(s)).toEqual([]);
      },
    );

    it("aplicado, e um atributo mudado depois por outra entrega: a reaplicação recusa e o atributo fica", async () => {
      await aplicarAjustes(s);
      await s.sql(
        `alter function public.dashboard_problemas(timestamptz, timestamptz) set search_path = public`,
      );
      const e = await s.erro(aplicarAjustes(s), "funcao_mudou_antes_do_ajuste");
      expect(String((e as { hint?: string }).hint)).toContain("dashboard_problemas");
      expect(await atributos(s, "dashboard_problemas")).toBe("t s f u f 100 0 search_path=public");
    });

    it("aplicado, e a função nova mudada depois só nos atributos: a reaplicação recusa e o atributo fica", async () => {
      await aplicarAjustes(s);
      await s.sql(
        `alter function public.ligacao_permissao_registrar_destino(uuid, uuid, text, uuid, text, timestamptz, text)
           security invoker`,
      );
      const e = await s.erro(aplicarAjustes(s), "funcao_mudou_antes_do_ajuste");
      expect(String((e as { hint?: string }).hint)).toContain(
        "ligacao_permissao_registrar_destino",
      );
      expect(await atributos(s, "ligacao_permissao_registrar_destino")).toBe(
        'f v f u f 100 0 search_path=""',
      );
    });

    it("aplicado, e a função nova mudada depois só no custo: a reaplicação recusa e o custo fica (v9, achado 3)", async () => {
      await aplicarAjustes(s);
      await s.sql(`alter function public.ligacao_permissao_confirmar(uuid, text, text) cost 1`);
      const e = await s.erro(aplicarAjustes(s), "funcao_mudou_antes_do_ajuste");
      expect(String((e as { hint?: string }).hint)).toContain("ligacao_permissao_confirmar");
      expect(await atributos(s, "ligacao_permissao_confirmar")).toBe(
        't v f u f 1 0 search_path=""',
      );
    });

    it("com uma função recriada por outra entrega depois do texto de partida, recusa sem mudar nada", async () => {
      const l = await lista(arqAjustes!);
      const nomes = l.map((x) => x.nome);
      // outra entrega mudou a devolver_para_nina (aqui, só um comentário a mais no corpo)
      const [d] = await s.sql(
        `select pg_get_functiondef('public.devolver_para_nina(uuid)'::regprocedure) as def`,
      );
      await s.sql(String(d.def).replace("begin\n", "begin\n  -- outra entrega\n"));
      const antes = await md5Das(s, nomes);
      const e = await s.erro(aplicarAjustes(s), "funcao_mudou_antes_do_ajuste");
      expect(String((e as { hint?: string }).hint)).toContain("devolver_para_nina");
      expect(await md5Das(s, nomes)).toEqual(antes);
      expect(await gatilho(s)).not.toContain("permissao_ligacao");
    });

    // v3 (achado 2 da revisão do Sol 6.2): com o when do gatilho mudado por outra entrega, a v2
    // reaplicada apagava a condição a mais. A trava confere a definição do gatilho
    // (pg_get_triggerdef, sem o "public.") contra a de partida (base 0018) e a deste envio.
    const comCondicaoAMais = (comPermissao: boolean) => `
      create or replace trigger mensagens_envio_falhou
        after update of status on public.mensagens
        for each row
        when (new.status = 'falhou' and old.status is distinct from 'falhou'
              and new.direcao = 'saida' and new.origem = 'nina'
              ${comPermissao ? "and new.tipo is distinct from 'permissao_ligacao'" : ""}
              and new.texto is distinct from 'outra entrega')
        execute function public.tg_mensagens_envio_falhou()`;

    it("com o when do gatilho mudado por outra entrega antes dele, recusa sem mudar nada", async () => {
      const nomes = (await lista(arqAjustes!)).map((x) => x.nome);
      await s.sql(comCondicaoAMais(false));
      const antes = { f: await md5Das(s, nomes), g: await gatilho(s) };
      expect(antes.g).toContain("outra entrega");
      const e = await s.erro(aplicarAjustes(s), "gatilho_mudou_antes_do_ajuste");
      expect(String((e as { hint?: string }).hint)).toContain("mensagens_envio_falhou");
      expect({ f: await md5Das(s, nomes), g: await gatilho(s) }).toEqual(antes);
    });

    it("aplicado, e o when mudado depois por outra entrega: a reaplicação recusa e a condição a mais fica", async () => {
      const nomes = (await lista(arqAjustes!)).map((x) => x.nome);
      await aplicarAjustes(s);
      await s.sql(comCondicaoAMais(true));
      const antes = { f: await md5Das(s, nomes), g: await gatilho(s) };
      expect(antes.g).toContain("permissao_ligacao");
      expect(antes.g).toContain("outra entrega");
      await s.erro(aplicarAjustes(s), "gatilho_mudou_antes_do_ajuste");
      expect({ f: await md5Das(s, nomes), g: await gatilho(s) }).toEqual(antes);
    });

    it("sem o gatilho, recusa", async () => {
      await s.sql(`drop trigger mensagens_envio_falhou on public.mensagens`);
      await s.erro(aplicarAjustes(s), "gatilho_mudou_antes_do_ajuste");
      expect(await gatilho(s)).toBeUndefined();
    });

    it("com a dashboard_periodo de antes dos retornos (o texto da 0017, de que o rascunho partia), recusa", async () => {
      const arq0017 = (await arquivosBase()).find((a) => basename(a).startsWith("0017_"));
      expect(arq0017, `a 0017 em ${PASTA_BASE}`).toBeTruthy();
      const m = /^create or replace function public\.dashboard_periodo\(.*?^\$\$;\n/ms.exec(
        await readFile(arq0017!, "utf8"),
      );
      expect(m).toBeTruthy();
      await s.sql(m![0]);
      const e = await s.erro(aplicarAjustes(s), "falta_nina_retornos_dashboard");
      expect(String((e as { hint?: string }).hint)).toContain("nina_retornos_dashboard");
      const [p] = await s.sql(
        `select p.prosrc from pg_proc p
          where p.oid = 'public.dashboard_periodo(timestamptz, timestamptz, timestamptz)'::regprocedure`,
      );
      expect(p.prosrc).not.toContain("permissao_ligacao");
    });
  },
);
