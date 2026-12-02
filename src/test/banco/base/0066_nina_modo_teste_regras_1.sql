-- nina_modo_teste_regras_1 (parte 1 de 5 do 4º envio do modo teste, 27/11/2026: a fila e as rodadas).
-- A trava do modo teste no banco (docs/spec-modo-teste.md, seções 2 e 3): com o modo ligado, a Ciranda
-- não manda nada automático a quem está fora da lista. A trava consultiva do modo teste (a chave
-- hashtextextended('nina_modo_teste', 0)): a troca de estado (as funções do admin e a
-- modo_teste_fechar, do nina_modo_teste_funcoes) pega a exclusiva; quem produz uma bolha da Ciranda na
-- fila, decide uma saída automática ou trava linhas que a troca também trava pega a compartilhada
-- como primeira instrução, antes de qualquer linha, e só depois lê o modo e a lista.
-- O 4º envio vai em 5 partes, cada uma numa mensagem ao agente do Lovable, em ordem: 1. a fila e as
-- rodadas; 2. os retornos e o Devolver; 3. as ligações e o pedido de permissão; 4. os produtores da
-- fila e a equipe; 5. a entrada do webhook e os gatilhos. Recria 22 funções, a partir do texto mais
-- recente de cada uma na base, com a mesma assinatura, os mesmos atributos e os mesmos grants (os
-- acréscimos marcados "novo (modo teste)"), e cria 2 gatilhos. Com o modo desligado (o padrão, nas
-- cópias e em quem já usa), tudo faz o mesmo de antes. O modo só liga com a parte 5
-- (modo_teste_definir recusa com 'modo_teste_incompleto' sem o gatilho mensagens_sem_resposta):
-- parar no meio não muda nada.
-- Depende de: nina_modo_teste_funcoes. Vai depois da revisão final do código da fase B e antes de
-- publicar a tela que liga o modo, junto com o deploy da nina-worker e da nina-ligacoes.
-- Nenhuma tabela nem coluna muda, nada é semeado, sem tempo real, sem gatilho em auth.users: a
-- preparar_copia() não muda. Só acrescenta (as recriadas mantêm a assinatura). Pode rodar duas
-- vezes. Sem BEGIN/COMMIT.
-- Esta parte: pegar_rodadas (base 0051; compartilhada): consome o armado de quem está fora e só pega
-- quem está na lista (a pegar_rodadas_com_retornos chama esta primeiro: a trava vale para a
-- transação inteira dela); pegar_envios (base 0002; compartilhada): a regra no ponto de saída;
-- retorno_pelas_bolhas (base 0043): a bolha cortada pelo modo teste decide o não enviado;
-- retorno_conversa_livre (base 0043): o retorno de quem está fora nunca fica pronto.
-- Depende de: nina_modo_teste_funcoes. Ordem: a 1ª das 5.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado from (values
--   ('pegar_rodadas(integer)', 'f93404234203e3c47913c9a3cfc6bc18', '3b81330aed3fa01eddffbd699fee799b'),
--   ('pegar_envios(integer)', '541d8e5c28b482e713670d42e99b88d1', 'ef3d045c2c500335fb5bead999c40721'),
--   ('retorno_pelas_bolhas(uuid)', '4146da98a6276aa47fba7941d25ed622', 'd7b986e2269d082abb8729a76dd18d59'),
--   ('retorno_conversa_livre(uuid)', '7b4afbd736cff295a7cc41526d88c825', 'a97cdb9b1978acf26ca2eeaa7f45f1bd'))
--   e(nome, hp, he) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   order by 1
-- Antes: as 4 'partida'. Depois: as 4 'envio'. Se o agente do Lovable reformatar um
-- corpo, sai 'outro': comparar o arquivo de drizzle/ com este e só seguir se a diferença for de
-- forma.

-- ---------------------------------------------------------------------
-- Trava: a mesma nas 5 partes, salvo o c_parte. Sem o nina_modo_teste_funcoes, para
-- (falta_nina_modo_teste_funcoes). Sem uma parte anterior (uma função dela ainda com o texto de
-- partida), para (falta_parte_anterior_do_modo_teste). Com uma das 22 recriadas mudada por outra
-- entrega (a de parte anterior sem o texto deste envio; a desta ou de uma seguinte sem o de partida
-- nem o deste envio; ou com outros atributos de execução), para (funcao_mudou_antes_do_modo_teste).
-- Com um dos 2 gatilhos com outra definição, para (gatilho_mudou_antes_do_modo_teste).
-- ---------------------------------------------------------------------
do $$
declare
  c_parte constant integer := 1;
  v_falta text;
  v_mudou text;
begin
  if to_regprocedure('public.nina_atende(uuid)') is null
     or to_regprocedure('public.nina_atende_ids(jsonb)') is null
     or to_regprocedure('public.numero_teste_do_contato(uuid)') is null
     or to_regprocedure('public.modo_teste_suprimir(integer, boolean)') is null
     or to_regprocedure('public.retornos_fora_do_teste(integer)') is null
     or to_regprocedure('public.modo_teste_registrar_entradas(uuid)') is null
     or to_regprocedure('public.tg_mensagens_sem_resposta()') is null
     or to_regprocedure('public.tg_mensagens_trava_modo_teste()') is null
     or to_regprocedure('public.modo_teste_fechar()') is null then
    raise exception using message = 'falta_nina_modo_teste_funcoes',
      hint = 'Aplique antes o nina_modo_teste_enums, o nina_modo_teste_tabelas e o nina_modo_teste_funcoes, nessa ordem.';
  end if;
  -- as 22 recriadas: a parte, a assinatura, o md5 do corpo de partida (h_partida, o da base citada no
  -- bloco de cada uma), o deste envio (h_envio) e os atributos de execução de sempre
  select string_agg(f.nome || ' (parte ' || f.parte || ')', ', ' order by f.parte, f.nome)
           filter (where f.falta),
         string_agg(f.nome, ', ' order by f.nome) filter (where not f.falta and f.mudou)
    into v_falta, v_mudou
    from (select e.parte, e.nome,
                 e.parte < c_parte and md5(p.prosrc) is not distinct from e.h_partida as falta,
                 p.oid is null
                 or (md5(p.prosrc) is distinct from e.h_envio
                     and (e.parte < c_parte or md5(p.prosrc) is distinct from e.h_partida))
                 or concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
                              p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ','))
                    is distinct from e.atributos as mudou
            from (values
      (1, 'pegar_rodadas(integer)', 'f93404234203e3c47913c9a3cfc6bc18', '3b81330aed3fa01eddffbd699fee799b', 't v f u f 100 1000 search_path=""'),
      (1, 'pegar_envios(integer)', '541d8e5c28b482e713670d42e99b88d1', 'ef3d045c2c500335fb5bead999c40721', 't v f u f 100 1000 search_path=""'),
      (1, 'retorno_pelas_bolhas(uuid)', '4146da98a6276aa47fba7941d25ed622', 'd7b986e2269d082abb8729a76dd18d59', 't v f u f 100 0 search_path=""'),
      (1, 'retorno_conversa_livre(uuid)', '7b4afbd736cff295a7cc41526d88c825', 'a97cdb9b1978acf26ca2eeaa7f45f1bd', 't s f u f 100 0 search_path=""'),
      (2, 'retornos_varrer(integer)', '6e388e8d6cf2e243dfcc7db8e28ea263', '75d7480179cb9fe543a7a5d2f365009b', 't v f u f 100 0 search_path=""'),
      (2, 'devolver_para_nina(uuid)', '78a60056dc100091ec77b48e5ee89ed8', 'fb851bdb62cd3e1277cec87832fa0986', 't v f u f 100 0 search_path=""'),
      (2, 'nina_marcar_retorno(uuid, date, time, text)', '11beed4cfe99d84eb46e6238950a55db', '9938e9fd4b9f8e1c77b4037b96efa07d', 't v f u f 100 0 search_path=""'),
      (2, 'nina_cancelar_retorno(uuid, text)', '8b25c8f23a597c9017ab4ac21640bc53', 'a15726421d145c63b3b9b81632bd4768', 't v f u f 100 0 search_path=""'),
      (3, 'ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean)', 'a806d7fa12f46059f907365f1399ea40', 'aab5436e1ddb2f47988d432a33e77b53', 't v f u f 100 1000 search_path=""'),
      (3, 'ligacao_iniciar_saida(uuid, uuid, timestamptz, text)', '26d6fe1cc71355e56cfa024258a0ec3a', '985820ac80e0c1b9c958ada03f92f104', 't v f u f 100 1000 search_path=""'),
      (3, 'ligacao_permissao_registrar_destino(uuid, uuid, text, uuid, text, timestamptz, text)', '6e407bf7b47bc46bc95289ae09082a8a', '051de99ef81533237dae95814921efe2', 't v f u f 100 0 search_path=""'),
      (3, 'ligacao_avisar_falha(uuid, text)', '919d4c4323201820d557ffc62fdebcd1', 'f6d5cf30b57d9bfd5f175af81de6bcda', 't v f u f 100 0 search_path=""'),
      (3, 'ligacao_encerrar(text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer)', '32ddb003efbaacd157ac8b153d64f691', 'c8e3fea872db9071360544d8f49771d1', 't v f u f 100 1000 search_path=""'),
      (3, 'ligacao_rearmar_depois(uuid)', '4750a40dd64ca9f06a9de387538817da', '5ac465e435fd58a7b8f9d8151452f559', 't v f u f 100 0 search_path=""'),
      (4, 'concluir_envio(uuid, text, text)', '48e7bcaadc921202151d56d1b062ee75', 'a38ec17accca078d4a4cef598c25bfbf', 't v f u f 100 0 search_path=""'),
      (4, 'falhar_envio(uuid, text, boolean)', 'd15e86b5b91897077cbb56f25b9a2f36', '3798e277092f7419dadc0d19aebd98ce', 't v f u f 100 0 search_path=""'),
      (4, 'assumir_conversa(uuid)', '5873891286c56e0146b904ee4f6ad4cd', 'e16face92cc327d287aa050f941ae90a', 't v f u f 100 0 search_path=""'),
      (4, 'registrar_saida_celular(uuid, jsonb, jsonb)', 'a934e18585883a991e430ea66074f575', 'f5b5122ab23b2d8ead1c75a183b871ab', 't v f u f 100 0 search_path=""'),
      (4, 'desativar_membro(uuid)', '6f98007a403a1b5f9350be80ba325a0d', '173c2fa0ccba38aac15cbe62935884b9', 't v f u f 100 0 search_path=""'),
      (5, 'registrar_entrada(uuid, jsonb, text, jsonb)', '44420ceeab1fd5b9f6e2722a331957ee', '764f218d9c048923879683b841ffa943', 't v f u f 100 1000 search_path=""'),
      (5, 'atualizar_status(uuid, text, public.mensagem_status, timestamptz)', 'f71627f2982acc458e7d7bc3baeff0f0', '57c45814acac3758a2e40a2769279694', 't v f u f 100 0 search_path=""'),
      (5, 'ligacao_permissao_responder_destino(uuid, text, text, boolean, timestamptz, timestamptz, text, text)', '20ccc29aa058e9cac89072d995b80438', '59b21f9dab829e3dd65d17dc352ef415', 't v f u f 100 0 search_path=""')
            ) e(parte, nome, h_partida, h_envio, atributos)
            left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)) f;
  if v_falta is not null then
    raise exception using message = 'falta_parte_anterior_do_modo_teste',
      hint = 'As 5 partes do nina_modo_teste_regras seguem a ordem; esta: parte ' || c_parte
             || '. Aplique antes a parte de: ' || v_falta || '.';
  end if;
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_do_modo_teste',
      hint = 'Recriadas ou alteradas por outra entrega depois do texto de partida deste envio, no corpo ou nos atributos (ou ausentes): ' || v_mudou
             || '. Monte este envio de novo a partir do texto e dos atributos em vigor de cada uma (CLAUDE.md, item 12) e troque os hashes da lista.';
  end if;
  -- os gatilhos (da parte 5), pela definição sem o "public.": ausentes ou os deste envio
  if exists (select 1 from pg_catalog.pg_trigger tg
              where tg.tgrelid = to_regclass('public.mensagens') and not tg.tgisinternal
                and ((tg.tgname = 'mensagens_sem_resposta'
                      and md5(replace(pg_catalog.pg_get_triggerdef(tg.oid), 'public.', ''))
                          is distinct from 'fea72824948e4b333d2cd63ad4020ea7')
                     or (tg.tgname = 'mensagens_trava_modo_teste'
                         and md5(replace(pg_catalog.pg_get_triggerdef(tg.oid), 'public.', ''))
                             is distinct from 'd897ab606721dfebc8b75eec1e964c3f'))) then
    raise exception using message = 'gatilho_mudou_antes_do_modo_teste',
      hint = 'O gatilho mensagens_sem_resposta ou o mensagens_trava_modo_teste existe com outro texto. Monte este envio de novo a partir do texto em vigor (CLAUDE.md, item 12) e troque o hash do gatilho.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- pegar_rodadas (texto da base 0051). Acréscimos marcados "novo (modo teste)": com o modo ligado,
-- antes de escolher, a conversa armada e vencida de quem está fora do teste é consumida
-- (modo_teste_suprimir: sem rodada de verdade, as entradas na rodada 'suprimida'), e o alvo só
-- pega quem está na lista. Com o modo desligado, o mesmo de antes. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.pegar_rodadas(p_limite int)
returns setof public.rodadas
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_velha  uuid;
  v_ctx    bigint;
  v_prov   public.ia_provedor;
  v_modelo text;
  v_ids    uuid[];
  -- novo (modo teste)
  v_teste  boolean;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));

  for v_velha in
    select r.id from public.rodadas r
    where r.status = 'rodando' and r.iniciada_em < now() - interval '5 minutes'
    order by r.iniciada_em
    for update skip locked
  loop
    perform public.falhar_rodada(v_velha, 'erro_provedor', true);
  end loop;

  -- novo
  if not exists (select 1 from public.configuracao cf
                 where cf.id = 1 and cf.onboarding_concluido_em is not null) then
    return;
  end if;

  -- novo (modo teste): ligado, quem está fora da lista não ganha rodada. A conversa armada e
  -- vencida dele é consumida (o armado some e as entradas soltas ficam na rodada 'suprimida': não
  -- são respondidas nem quando o modo desligar), e o alvo abaixo só pega quem está na lista. O modo
  -- é lido depois da trava compartilhada (não muda até o fim desta transação)
  select coalesce(cf.modo_teste, false) into v_teste from public.configuracao cf where cf.id = 1;
  v_teste := coalesce(v_teste, false);
  if v_teste then
    perform public.modo_teste_suprimir(200, true);
  end if;

  select max(cv.id) into v_ctx from public.contexto_versoes cv;
  select k.provedor, k.modelo into v_prov, v_modelo
  from public.ia_chaves k where k.finalidade = 'resposta';

  -- instrucao unica: trava (SKIP LOCKED), limpa responder_apos e cria a rodada
  with alvo as (
    select c.id
    from public.conversas c
    where c.responder_apos <= now()
      and c.modo = 'nina'
      and not exists (select 1 from public.rodadas r
                      where r.conversa_id = c.id and r.status = 'rodando')
      and not exists (select 1 from public.mensagens m
                      where m.conversa_id = c.id and m.direcao = 'entrada'
                        and m.midia_status = 'pendente'
                        and m.criado_em > now() - interval '2 minutes')
      and exists (select 1 from public.conexoes cx
                  where cx.ativa
                    and (not cx.oficial
                         or (c.ultima_do_lead_em is not null
                             and c.ultima_do_lead_em + interval '24 hours' > now())))
      -- novo (uma Ciranda por vez): com ligação em andamento dentro do teto, a conversa espera
      and not exists (select 1 from public.ligacoes l
                      where l.conversa_id = c.id and l.status = 'em_andamento'
                        and public.ligacao_teto(l.iniciada_em, l.agente_id) > now())
      -- novo (modo teste): ligado, só quem está na lista (a armada que o consumo acima pulou por
      -- trava fica para a próxima passada)
      and (not v_teste or public.numero_teste_do_contato(c.contato_id) is not null)
    order by c.responder_apos, c.id
    limit greatest(coalesce(p_limite, 0), 0)
    for update of c skip locked
  ), limpa as (
    update public.conversas c
       set responder_apos = null
      from alvo a
     where c.id = a.id
    returning c.id
  ), nova as (
    insert into public.rodadas (conversa_id, status, contexto_versao_id, provedor, modelo,
                                passos, tentativa, passou_humano, iniciada_em)
    select l.id, 'rodando', v_ctx, v_prov, v_modelo, 0,
           1 + (select count(*) from public.rodadas f
                where f.conversa_id = l.id and f.status = 'falhou'
                  and f.criado_em > greatest(
                        coalesce((select max(k.criado_em) from public.rodadas k
                                  where k.conversa_id = l.id and k.status = 'concluida'
                                    -- novo (permissão no chat, v3): sem a rodada
                                    -- administrativa (sem passos, sem retorno e sem
                                    -- entrada do lead: o pedido de permissão, base
                                    -- 0041, e o aviso de ligação, base 0028)
                                    and (k.passos > 0 or k.retorno_id is not null
                                         or exists (select 1 from public.mensagens e0
                                                     where e0.rodada_id = k.id
                                                       and e0.direcao = 'entrada'))),
                                 '-infinity'::timestamptz),
                        coalesce((select cv.devolvida_em from public.conversas cv where cv.id = l.id),
                                 '-infinity'::timestamptz))),
           false, now()
    from limpa l
    returning id
  )
  select array_agg(n.id) into v_ids from nova n;

  if v_ids is null then
    return;
  end if;

  -- liga as entradas ainda nao lidas a rodada
  update public.mensagens m
     set rodada_id = r.id
    from public.rodadas r
   where r.id = any (v_ids)
     and m.conversa_id = r.conversa_id
     and m.direcao = 'entrada'
     and m.rodada_id is null;

  return query
    select r.* from public.rodadas r where r.id = any (v_ids) order by r.criado_em, r.id;
end;
$$;

revoke execute on function public.pegar_rodadas(int) from public, anon, authenticated;
grant execute on function public.pegar_rodadas(int) to service_role;

-- ---------------------------------------------------------------------
-- pegar_envios (texto da base 0002). Acréscimos marcados "novo (modo teste)": com o modo ligado,
-- a regra vale no ponto de saída. Antes de escolher, até 200 bolhas da Ciranda na fila de quem está
-- fora do teste por passada (a resposta de uma rodada que começou antes, o retorno, o lembrete, o
-- aviso de ligação, a bolha devolvida pelo eco) viram 'cancelada', com erro 'fora_do_teste' (o
-- gatilho das bolhas fecha o retorno ou o lembrete que saía nelas com o mesmo motivo, pela
-- retorno_pelas_bolhas recriada abaixo); e a escolha final confere a regra de novo: a bolha da Ciranda
-- de quem está fora que o corte não pegou (além das 200, travada, ou que entrou depois) não sai e
-- fica para a passada seguinte. As mensagens da equipe nunca são tocadas. Com o modo desligado, o
-- mesmo de antes. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.pegar_envios(p_limite int)
returns setof public.mensagens
language plpgsql
security definer
set search_path = ''
as $$
-- novo (modo teste)
declare
  v_teste boolean;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  -- novo (modo teste): o modo, lido depois da trava (não muda até o fim desta transação)
  v_teste := coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false);

  with presas as (
    select m.id
    from public.mensagens m
    where m.direcao = 'saida' and m.status = 'enviando'
      and coalesce(m.status_em, m.criado_em) < now() - interval '2 minutes'
    for update skip locked
  )
  update public.mensagens m
     set status    = case when m.id_externo is not null then 'enviada'::public.mensagem_status
                          when m.tentativas >= 3 then 'falhou'::public.mensagem_status
                          else 'na_fila'::public.mensagem_status end,
         erro      = case when m.id_externo is null and m.tentativas >= 3 then 'sem_resposta_do_envio'
                          else m.erro end,
         momento   = case when m.id_externo is not null then coalesce(m.status_em, m.momento)
                          else m.momento end,
         status_em = now()
    from presas p
   where m.id = p.id;

  with orfas as (
    select m.id
    from public.mensagens m
    where m.direcao = 'saida' and m.status = 'na_fila'
      and exists (select 1 from public.conexoes a where a.ativa)
      and not exists (select 1 from public.conexoes cx where cx.id = m.conexao_id and cx.ativa)
    for update skip locked
  )
  update public.mensagens m
     set status = 'falhou', erro = 'conexao_inativa', status_em = now()
    from orfas o
   where m.id = o.id;

  -- novo (modo teste): ligado, a bolha da Ciranda na fila de quem está fora do teste não sai: até
  -- 200 por passada viram canceladas, com o motivo (a escolha abaixo confere de novo)
  if v_teste then
    update public.mensagens m
       set status = 'cancelada', erro = 'fora_do_teste', status_em = now()
      from (select m2.id
              from public.mensagens m2
              join public.conversas c on c.id = m2.conversa_id
             where m2.direcao = 'saida' and m2.origem = 'nina' and m2.status = 'na_fila'
               and public.numero_teste_do_contato(c.contato_id) is null
             order by m2.criado_em, m2.id
             limit 200
               for update of m2 skip locked) b
     where m.id = b.id;
  end if;

  -- instrucao unica: trava (SKIP LOCKED) e passa para 'enviando'
  return query
  with primeiras as (
    select distinct on (m.conversa_id) m.id
    from public.mensagens m
    where m.direcao = 'saida' and m.status = 'na_fila'
    order by m.conversa_id, m.criado_em, m.ordem nulls last, m.id
  ), alvo as (
    select m.id
    from public.mensagens m
    join primeiras p on p.id = m.id
    join public.conexoes cx on cx.id = m.conexao_id and cx.ativa
    where m.status = 'na_fila'
      and coalesce(m.enviar_apos, m.criado_em) <= now()
      and not exists (select 1 from public.mensagens e
                      where e.conversa_id = m.conversa_id
                        and e.direcao = 'saida' and e.status = 'enviando')
      -- novo (modo teste): a regra no ponto de saída (a bolha da Ciranda de quem está fora que o
      -- corte acima não pegou fica na fila para a passada seguinte)
      and (not v_teste or m.origem <> 'nina'
           or exists (select 1 from public.conversas c
                       where c.id = m.conversa_id
                         and public.numero_teste_do_contato(c.contato_id) is not null))
    order by coalesce(m.enviar_apos, m.criado_em), m.id
    limit greatest(coalesce(p_limite, 0), 0)
    for update of m skip locked
  )
  update public.mensagens m
     set status = 'enviando',
         tentativas = coalesce(m.tentativas, 0) + 1,
         status_em = now()
    from alvo a
   where m.id = a.id
  returning m.*;
end;
$$;

revoke execute on function public.pegar_envios(int) from public, anon, authenticated;
grant execute on function public.pegar_envios(int) to service_role;

-- ---------------------------------------------------------------------
-- retorno_pelas_bolhas (texto da base 0043). Acréscimo marcado "novo (modo teste)": sem bolha que
-- saiu nem na fila, uma bolha cancelada pelo modo teste (erro 'fora_do_teste') decide o não
-- enviado, 'fora_do_teste', antes da falha do envio (envio_recusado) e das canceladas por outro
-- motivo, também sobre um não enviado de antes (o recálculo que não conseguiu a trava gravou outro,
-- e o seguinte corrige), e o retorno não volta a pendente. Sem bolha do modo teste, o mesmo de
-- antes. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.retorno_pelas_bolhas(p_retorno uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rt       public.retornos;
  v_saiu     integer;
  v_fila     integer;
  v_falhou   integer;
  v_total    integer;
  v_primeira timestamptz;
  v_modo     public.conversa_modo;
  v_status   public.retorno_status;
  v_motivo   text;
  v_enviado  timestamptz;
  v_resolv   timestamptz;
begin
  select * into v_rt from public.retornos rt where rt.id = p_retorno;
  if not found or v_rt.rodada_id is null
     or v_rt.status not in ('saindo', 'enviado', 'nao_enviado') then
    return;
  end if;

  select count(*) filter (where m.status in ('enviada', 'entregue', 'lida')),
         count(*) filter (where m.status in ('na_fila', 'enviando')),
         count(*) filter (where m.status = 'falhou'),
         count(*),
         min(m.momento) filter (where m.status in ('enviada', 'entregue', 'lida'))
    into v_saiu, v_fila, v_falhou, v_total, v_primeira
    from public.mensagens m
   where m.rodada_id = v_rt.rodada_id and m.direcao = 'saida' and m.origem = 'nina';

  -- Sem bolha: o desfecho veio de outra fonte e não se recalcula.
  if v_total = 0 then
    return;
  end if;

  if v_saiu > 0 then
    v_status := 'enviado';
    v_motivo := null;
    v_enviado := v_primeira;
    -- a hora de quando já estava enviado fica; reaberto de não enviado, resolvido agora
    v_resolv := case when v_rt.status = 'enviado' then coalesce(v_rt.resolvido_em, now()) else now() end;
  elsif v_fila > 0 then
    v_status := 'saindo';
    v_motivo := null;
    v_enviado := null;
    v_resolv := null;
  -- novo (modo teste): nenhuma saiu nem está na fila, e uma foi cortada pelo modo teste: o motivo é
  -- este, antes da falha do envio e das canceladas por outro motivo (também sobre um não enviado de
  -- antes, gravado pelo recálculo que não conseguiu a trava), e o retorno não volta a pendente
  elsif exists (select 1 from public.mensagens m
                 where m.rodada_id = v_rt.rodada_id and m.direcao = 'saida' and m.origem = 'nina'
                   and m.status = 'cancelada' and m.erro = 'fora_do_teste') then
    v_status := 'nao_enviado';
    v_motivo := 'fora_do_teste';
    v_enviado := null;
    v_resolv := coalesce(v_rt.resolvido_em, now());
  elsif v_falhou > 0 then
    -- D7: o WhatsApp recusou o envio
    v_status := 'nao_enviado';
    v_motivo := 'envio_recusado';
    v_enviado := null;
    v_resolv := coalesce(v_rt.resolvido_em, now());
  else
    -- todas canceladas
    v_status := 'nao_enviado';
    v_enviado := null;
    v_resolv := coalesce(v_rt.resolvido_em, now());
    if v_rt.status = 'nao_enviado' then
      v_motivo := v_rt.nao_enviado_motivo;       -- decidido na hora certa: fica
    else
      select c.modo into v_modo from public.conversas c where c.id = v_rt.conversa_id;
      -- A mensagem da equipe (pela tela ou pelo celular) cancela as bolhas antes de gravar o modo
      -- humano na conversa (base 0006, tg_mensagens_apos_inserir): a mensagem humana gravada desde
      -- o começo da rodada também conta como "com a equipe".
      v_motivo := case
        when v_modo is distinct from 'nina'
          or exists (select 1
                       from public.mensagens h
                       join public.rodadas rd on rd.id = v_rt.rodada_id
                      where h.conversa_id = v_rt.conversa_id
                        and h.origem in ('humano_tela', 'humano_celular')
                        and h.criado_em >= rd.iniciada_em)
        then 'com_equipe' else 'desconectado' end;
    end if;
    -- A1 e caso 12: o retorno levado junto antes da hora (qualquer motivo), ou cancelado pelo
    -- Desconectar ou pelo Trocar de WhatsApp depois da hora, volta; a retorno_volta decide pelo
    -- prazo (pendente até expira_em, pronto quando o WhatsApp voltar; depois, desconectado ou
    -- passou_do_prazo). Na hora, o levado antes dela é decidido pela varredura (A ou C) ou pela
    -- faixa 1. A volta a pendente segura antes a conversa (a ordem do "um pendente por conversa":
    -- quem grava um pendente segura a conversa), com nowait: a varredura (F e G), o Assumir e a
    -- mensagem da equipe já a seguram; no gatilho das bolhas, a conversa ocupada (a nina_marcar_retorno
    -- em andamento) dá lock_not_available, que ele trata como adiado, e a varredura G faz a volta no
    -- minuto seguinte.
    if v_rt.tipo = 'retorno' and v_rt.status = 'saindo'
       and (now() < v_rt.vence_em or v_motivo = 'desconectado') then
      perform 1 from public.conversas c where c.id = v_rt.conversa_id for update nowait;
      update public.retornos rt set status = 'em_rodada' where rt.id = p_retorno;
      perform public.retorno_volta(p_retorno, now(), v_rt.rodada_id);
      return;
    end if;
  end if;

  if v_status is distinct from v_rt.status
     or v_motivo is distinct from v_rt.nao_enviado_motivo
     or v_enviado is distinct from v_rt.enviado_em then
    update public.retornos rt
       set status = v_status,
           nao_enviado_motivo = v_motivo,
           enviado_em = v_enviado,
           resolvido_em = v_resolv
     where rt.id = p_retorno;
  end if;
end;
$$;
revoke execute on function public.retorno_pelas_bolhas(uuid) from public, anon, authenticated, service_role;
grant execute on function public.retorno_pelas_bolhas(uuid) to postgres;

-- ---------------------------------------------------------------------
-- retorno_conversa_livre (texto da base 0043). Acréscimo marcado "novo (modo teste)": a Ciranda só
-- vai a esta conversa por um retorno ou um lembrete se atende o contato (nina_atende). Com o modo
-- ligado, o de quem está fora nunca fica pronto: não vira rodada (faixas 1 e 2), não acorda o
-- worker pelo relógio e não aparece como atraso na Saúde (motor_pendencias_com_retornos); na hora,
-- a varredura o fecha como não enviado, fora do teste. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.retorno_conversa_livre(p_conversa uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.conversas c
     where c.id = p_conversa
       and c.modo = 'nina'
       and c.responder_apos is null
       and not exists (select 1 from public.rodadas r
                        where r.conversa_id = c.id and r.status = 'rodando')
       and not exists (select 1 from public.retornos o
                        where o.conversa_id = c.id and o.status = 'em_rodada')
       and not exists (select 1 from public.mensagens m
                        where m.conversa_id = c.id and m.direcao = 'entrada'
                          and m.midia_status = 'pendente'
                          and m.criado_em > now() - interval '2 minutes')
       and exists (select 1 from public.conexoes cx
                    where cx.ativa and cx.status = 'conectada'
                      and (not cx.oficial
                           or (c.ultima_do_lead_em is not null
                               and c.ultima_do_lead_em + interval '24 hours' > now())))
       and not exists (select 1 from public.ligacoes l
                        where l.conversa_id = c.id and l.status = 'em_andamento'
                          and public.ligacao_teto(l.iniciada_em, l.agente_id) > now())
       -- novo (modo teste): com o modo ligado, só o contato da lista
       and public.nina_atende(c.id));
$$;
revoke execute on function public.retorno_conversa_livre(uuid) from public, anon, authenticated, service_role;
grant execute on function public.retorno_conversa_livre(uuid) to postgres;