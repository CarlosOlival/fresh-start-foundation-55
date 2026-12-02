-- nina_modo_teste_regras_5 (parte 5 de 5 do 4º envio do modo teste, 28/11/2026: a entrada do webhook e os gatilhos).
-- A trava do modo teste no banco (docs/spec-modo-teste.md, seções 2 e 3): com o modo ligado, a Ciranda
-- não manda nada automático a quem está fora da lista. A trava consultiva do modo teste (a chave
-- hashtextextended('nina_modo_teste', 0)): a troca de estado (as funções do admin e a
-- modo_teste_fechar, do nina_modo_teste_funcoes) pega a exclusiva; quem produz uma bolha da Ciranda na
-- fila, decide uma saída automática ou trava linhas que a troca também trava pega a compartilhada
-- como primeira instrução, antes de qualquer linha, e só depois lê o modo e a lista.
-- O 4º envio vai em 5 partes, cada uma numa mensagem ao agente do Lovable, em ordem: 1. a fila e as
-- rodadas; 2. os retornos e o Devolver; 3. as ligações e o pedido de permissão; 4. os produtores da
-- fila e a equipe; 5. a entrada do webhook e os gatilhos. Recria 23 funções, a partir do texto mais
-- recente de cada uma na base, com a mesma assinatura, os mesmos atributos e os mesmos grants (os
-- acréscimos marcados "novo (modo teste)"), e cria 2 gatilhos. As partes 1 a 3, já aplicadas, dizem
-- 22 e não listam a 23ª, a tg_mensagens_envio_falhou, que entrou na parte 4 depois delas (S3 da
-- revisão da fase B): a trava delas não a confere, e elas continuam podendo rodar de novo. Com o
-- modo desligado (o padrão, nas cópias e em quem já usa), tudo faz o mesmo de antes. O modo só
-- liga com a parte 5 (modo_teste_definir recusa com 'modo_teste_incompleto' sem o gatilho
-- mensagens_sem_resposta): parar no meio não muda nada.
-- Depende de: nina_modo_teste_funcoes. Vai depois da revisão final do código da fase B e antes de
-- publicar a tela que liga o modo, junto com o deploy da nina-worker e da nina-ligacoes.
-- Nenhuma tabela nem coluna muda, nada é semeado, sem tempo real, sem gatilho em auth.users: a
-- preparar_copia() não muda. Só acrescenta (as recriadas mantêm a assinatura). Pode rodar duas
-- vezes. Sem BEGIN/COMMIT.
-- Esta parte: só a trava compartilhada, como primeira instrução, em registrar_entrada (base 0006; a
-- entrada nova, a edição e o apagamento pelo lead, e a identidade), atualizar_status (base 0002; o
-- status do envio) e ligacao_permissao_responder_destino (base 0053; a resposta ao pedido de
-- permissão). S14: elas travam o contato, a mensagem ou o pedido antes da conversa, a ordem inversa
-- da troca. E o gatilho mensagens_trava_modo_teste (antes de inserir mensagem da equipe: a trava
-- compartilhada, antes de o mensagens_apos_inserir travar a conversa e cancelar as bolhas e a
-- rodada da Ciranda; vale para a mensagem que a tela grava direto) e o gatilho mensagens_sem_resposta
-- (depois de inserir entrada: o registro sem resposta na chegada). Com eles no banco, o
-- modo_teste_definir passa a aceitar ligar o modo.
-- Depende de: nina_modo_teste_regras_4 (e das anteriores). Ordem: a 5ª das 5.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (duas instruções, uma de cada vez):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado from (values
--   ('registrar_entrada(uuid, jsonb, text, jsonb)', '44420ceeab1fd5b9f6e2722a331957ee', '764f218d9c048923879683b841ffa943'),
--   ('atualizar_status(uuid, text, public.mensagem_status, timestamptz)', 'f71627f2982acc458e7d7bc3baeff0f0', '57c45814acac3758a2e40a2769279694'),
--   ('ligacao_permissao_responder_destino(uuid, text, text, boolean, timestamptz, timestamptz, text, text)', '20ccc29aa058e9cac89072d995b80438', '59b21f9dab829e3dd65d17dc352ef415'))
--   e(nome, hp, he) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   order by 1
-- Antes: as 3 'partida'. Depois: as 3 'envio'.
--   select tg.tgname, md5(replace(pg_catalog.pg_get_triggerdef(tg.oid), 'public.', '')) as h
--   from pg_catalog.pg_trigger tg where tg.tgrelid = to_regclass('public.mensagens')
--   and tg.tgname in ('mensagens_sem_resposta', 'mensagens_trava_modo_teste') order by 1
-- Antes: nenhuma linha. Depois: mensagens_sem_resposta fea72824948e4b333d2cd63ad4020ea7 e
-- mensagens_trava_modo_teste d897ab606721dfebc8b75eec1e964c3f.

-- ---------------------------------------------------------------------
-- Trava: a mesma nas 5 partes, salvo o c_parte. Sem o nina_modo_teste_funcoes, para
-- (falta_nina_modo_teste_funcoes). Sem uma parte anterior (uma função dela ainda com o texto de
-- partida), para (falta_parte_anterior_do_modo_teste). Com uma das 23 recriadas mudada por outra
-- entrega (a de parte anterior sem o texto deste envio; a desta ou de uma seguinte sem o de partida
-- nem o deste envio; ou com outros atributos de execução), para (funcao_mudou_antes_do_modo_teste).
-- Com um dos 2 gatilhos com outra definição, para (gatilho_mudou_antes_do_modo_teste).
-- ---------------------------------------------------------------------
do $$
declare
  c_parte constant integer := 5;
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
  -- as 23 recriadas: a parte, a assinatura, o md5 do corpo de partida (h_partida, o da base citada no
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
      (4, 'tg_mensagens_envio_falhou()', '1bcb5757597d8934f79d5f914d89ca66', '77de095ca896efa01c274e06916d28b9', 't v f u f 100 0 search_path=""'),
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
-- registrar_entrada (texto da base 0006), a entrada do webhook: a mensagem nova do lead, a edição
-- e o apagamento pelo lead, e a identidade (contato_por_ids). Acréscimo marcado "novo (modo teste)": a
-- trava compartilhada do modo teste como primeira instrução (S14): ela trava o contato antes da
-- conversa, e o apagamento trava a mensagem antes da conversa (pelo mensagens_apos_atualizar), as
-- ordens inversas da troca de estado (que trava a conversa antes das entradas, e a inclusão pelo
-- contato confere a chave estrangeira do contato depois das conversas). Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.registrar_entrada(
  p_conexao uuid, p_ids jsonb, p_nome_whatsapp text, p_msg jsonb)
returns table (mensagem_id uuid, conversa_id uuid, nova boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_id_ext  text := nullif(btrim(coalesce(p_msg ->> 'id_externo', '')), '');
  v_momento timestamptz;
  v_ref     text := nullif(btrim(coalesce(p_msg ->> 'midia_ref_externa', '')), '');
  v_cita    text := nullif(btrim(coalesce(p_msg ->> 'responde_a_id_externo', '')), '');
  v_resp    uuid;
  v_contato uuid;
  v_conv    uuid;
  v_msg     uuid;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if v_id_ext is null or nullif(p_msg ->> 'tipo', '') is null or nullif(p_msg ->> 'momento', '') is null then
    raise exception using message = 'mensagem_invalida', errcode = 'P0001';
  end if;
  v_momento := (p_msg ->> 'momento')::timestamptz;

  -- ja existe (reentrega do webhook, edicao ou apagamento)
  select m.id, m.conversa_id into v_msg, v_conv
  from public.mensagens m
  where m.conexao_id = p_conexao and m.id_externo = v_id_ext;

  if v_msg is null then
    -- Apagamento de mensagem que nunca foi gravada (enviada antes da conexao, ou a
    -- original ainda em nova tentativa): nao cria contato, conversa nem mensagem
    -- (nao arma a Ciranda nem conta lead novo).
    if coalesce((p_msg ->> 'apagada')::boolean, false) then
      return query select null::uuid, null::uuid, false;
      return;
    end if;

    v_contato := public.contato_por_ids(p_conexao, p_ids, p_nome_whatsapp);
    -- Trava o contato antes da conversa (o gatilho do insert trava a conversa), na
    -- mesma ordem para todas as chamadas: duas entradas ao mesmo tempo nao se travam.
    perform 1 from public.contatos c where c.id = v_contato for update;
    v_conv := public.conversa_do_contato(v_contato, p_conexao);

    update public.conversas c
       set conexao_id = p_conexao
     where c.id = v_conv and c.conexao_id is distinct from p_conexao;

    -- novo: a citação, pela mesma conexão
    if v_cita is not null then
      select m.id into v_resp
      from public.mensagens m
      where m.conexao_id = p_conexao and m.id_externo = v_cita;
    end if;

    insert into public.mensagens (
      conversa_id, conexao_id, direcao, origem, tipo, texto, status,
      midia_ref_externa, midia_mime, midia_nome, midia_tamanho, midia_status,
      id_externo, id_gateway, momento, evento_id, editada, responde_a_id)
    values (
      v_conv, p_conexao, 'entrada', 'lead', public.tipo_de_mensagem(p_msg ->> 'tipo'),
      p_msg ->> 'texto', 'recebida',
      v_ref, p_msg ->> 'midia_mime', p_msg ->> 'midia_nome',
      (nullif(p_msg ->> 'midia_tamanho', ''))::bigint,
      case when v_ref is not null then 'pendente'::public.midia_status end,
      v_id_ext, nullif(p_msg ->> 'id_gateway', ''), v_momento,
      (nullif(p_msg ->> 'evento_id', ''))::bigint,
      -- edicao que chega antes da original ja entra marcada como editada
      coalesce((p_msg ->> 'editada')::boolean, false),
      v_resp)
    on conflict (conexao_id, id_externo) where id_externo is not null do nothing
    returning id into v_msg;

    if v_msg is not null then
      update public.contatos c
         set primeira_mensagem_em = v_momento
       where c.id = v_contato
         and (c.primeira_mensagem_em is null or c.primeira_mensagem_em > v_momento);

      return query select v_msg, v_conv, true;
      return;
    end if;

    -- outra chamada gravou o mesmo id agora ha pouco
    select m.id, m.conversa_id into v_msg, v_conv
    from public.mensagens m
    where m.conexao_id = p_conexao and m.id_externo = v_id_ext;
  end if;

  if coalesce((p_msg ->> 'editada')::boolean, false) then
    update public.mensagens m
       set texto = p_msg ->> 'texto', editada = true
     where m.id = v_msg;
  end if;
  if coalesce((p_msg ->> 'apagada')::boolean, false) then
    update public.mensagens m
       set apagada_em = coalesce(m.apagada_em, now())
     where m.id = v_msg;
  end if;

  return query select v_msg, v_conv, false;
end;
$$;

revoke execute on function public.registrar_entrada(uuid, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.registrar_entrada(uuid, jsonb, text, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- atualizar_status (texto da base 0002), o status do envio que o webhook traz. Acréscimo marcado
-- "novo (modo teste)": a trava compartilhada do modo teste como primeira instrução: ela trava a
-- bolha antes da conversa (pelos gatilhos de status). Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.atualizar_status(
  p_conexao uuid, p_id text, p_status public.mensagem_status, p_momento timestamptz)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_casaram int;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if nullif(btrim(coalesce(p_id, '')), '') is null then
    return 0;
  end if;

  with alvo as (
    select m.id, m.status
    from public.mensagens m
    where m.conexao_id = p_conexao
      and m.direcao = 'saida'
      and (m.id_externo = p_id or m.id_gateway = p_id)
    for update
  ), muda as (
    update public.mensagens m
       set status = p_status,
           status_em = coalesce(p_momento, now()),
           erro = case when p_status = 'falhou' then 'falha_no_gateway' else m.erro end,
           momento = case when a.status in ('na_fila', 'enviando') and p_status <> 'falhou'
                          then coalesce(m.status_em, m.momento) else m.momento end
      from alvo a
     where m.id = a.id
       and (
         (p_status in ('enviada', 'entregue', 'lida')
          and a.status in ('na_fila', 'enviando', 'enviada', 'entregue')
          and array_position(array['na_fila', 'enviando', 'enviada', 'entregue', 'lida'], p_status::text)
            > array_position(array['na_fila', 'enviando', 'enviada', 'entregue', 'lida'], a.status::text))
         or (p_status = 'falhou' and a.status in ('enviando', 'enviada'))
       )
    returning m.id
  )
  select count(*) into v_casaram from alvo;

  return v_casaram;
end;
$$;

revoke execute on function public.atualizar_status(uuid, text, public.mensagem_status, timestamptz) from public, anon, authenticated;
grant execute on function public.atualizar_status(uuid, text, public.mensagem_status, timestamptz) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_permissao_responder_destino (texto da base 0053), a resposta do lead ao pedido de
-- permissão que o webhook traz (a ligacao_permissao_responder, de 7 argumentos, só a chama).
-- Acréscimo marcado "novo (modo teste)": a trava compartilhada do modo teste como primeira
-- instrução: ela trava a conversa e o pedido, grava a entrada (o mensagens_sem_resposta trava as
-- entradas da conversa, que a troca solta da rodada que cancela antes de chegar à conversa) e apaga
-- o lembrete. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_permissao_responder_destino(
  p_conexao uuid,
  p_pedido_wamid text,
  p_resposta text,
  p_permanente boolean,
  p_expira_em timestamptz,
  p_momento timestamptz,
  p_texto text,
  p_resposta_wamid text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_wamid   text := nullif(btrim(coalesce(p_pedido_wamid, '')), '');
  v_texto   text := nullif(btrim(coalesce(p_texto, '')), '');
  -- novo (permissão no chat, v10): o wamid da própria resposta (vazio = sem ele, a função de antes)
  v_resp    text := nullif(btrim(coalesce(p_resposta_wamid, '')), '');
  v_p       public.ligacao_permissoes%rowtype;
  v_armado  timestamptz;
  v_lead_em timestamptz;
  v_espera  timestamptz;
  v_msg     uuid;
  -- novo (permissão no chat, v10): o pedido achado antes das travas (o id e a conversa), a chave da
  -- mensagem da resposta, se ela é nova e se ela é a decisão em vigor
  v_id      uuid;
  v_conv    uuid;
  v_chave   text;
  v_nova    boolean;
  v_vigor   boolean;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if p_conexao is null or v_wamid is null or p_momento is null or v_texto is null
     or p_resposta not in ('aceitou', 'recusou')
     -- novo (permissão no chat, v8): o id provisório da reserva não é o wamid de pedido nenhum
     or v_wamid like 'reserva:%'
     -- novo (permissão no chat, v10): nem o da resposta
     or v_resp like 'reserva:%' then
    raise exception using message = 'resposta_invalida', errcode = 'P0001';
  end if;

  -- o pedido que tem o wamid citado, achado sem travar a linha (novo, permissão no chat, v10): a
  -- conversa dele é travada antes, e ele é relido depois. Novo (permissão no chat, v11): só ele. A
  -- reserva ainda sem o wamid (o id provisório 'reserva:<uuid>') não casa com resposta nenhuma: só
  -- a ligacao_permissao_confirmar grava o wamid nela, com o que a Meta devolveu ao envio dela. Sem
  -- pedido com o wamid, a resposta fica pendente (0), e o webhook a reaplica
  select p.id, p.conversa_id into v_id, v_conv from public.ligacao_permissoes p
   where p.conexao_id = p_conexao and p.id_gateway = v_wamid;
  -- novo (permissão no chat, v12; 10ª reconferência do Sol 6.2): sem pedido com o wamid, a trava
  -- do wamid (compartilhada) e a releitura. A ligacao_permissao_confirmar pega a mesma trava,
  -- exclusiva, antes de gravar o wamid e de devolver à fila os eventos da resposta, e só a solta no
  -- commit: a confirmação que está gravando este wamid termina antes, e esta leitura (um comando
  -- novo, que enxerga o que ela gravou) acha o pedido. Sem confirmação em andamento, a trava é livre
  -- e a resposta fica pendente, como na v11; a confirmação que vier depois vê o evento dela, que o
  -- webhook gravou antes de chamar esta função, e o devolve à fila
  if v_id is null then
    perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended(
      'nina_permissao_pedido:' || p_conexao::text || ':' || v_wamid, 0));
    select p.id, p.conversa_id into v_id, v_conv from public.ligacao_permissoes p
     where p.conexao_id = p_conexao and p.id_gateway = v_wamid;
  end if;
  if v_id is null then
    return 0;
  end if;

  -- novo (permissão no chat, v10): a conversa antes do pedido, a ordem da
  -- ligacao_permissao_registrar_destino (que trava a conversa antes de gravar a reserva), da
  -- ligacao_permissao_confirmar e do gatilho de inserção das mensagens. O pedido é relido depois
  -- das travas (o wamid de um pedido não muda depois de gravado: isto é só a conferência)
  perform 1 from public.conversas c where c.id = v_conv for update;
  select p.* into v_p from public.ligacao_permissoes p where p.id = v_id for update;
  if v_p.id is null or v_p.id_gateway is distinct from v_wamid then
    return 0;
  end if;

  -- novo (permissão no chat, v10; 8ª reconferência do Sol 6.2, achado 2): a mensagem da resposta é
  -- achada pelo wamid dela, e não pelo pedido: cada resposta nova (outro wamid) é uma mensagem nova
  -- no chat. O id_externo continua começando por 'permissao:' (não é id da Meta: o "lido" e o
  -- Responder o deixam de fora). Sem o wamid da resposta (a função de antes), a chave é a do
  -- pedido, como na v9: uma mensagem por pedido
  v_chave := 'permissao:' || coalesce(v_resp, v_wamid);
  v_nova := not exists (select 1 from public.mensagens m
                         where m.conexao_id = p_conexao and m.id_externo = v_chave);
  -- a mesma resposta de novo (a repetição do webhook, ou a reaplicação do evento): nada muda, nem o
  -- estado do pedido (a v9 regravava o estado e voltava a decisão de antes)
  if not v_nova and v_resp is not null then
    return 1;
  end if;

  -- o estado do pedido é o da decisão mais recente, pelo momento da resposta: a resposta antiga que
  -- chega depois (o webhook atrasado) entra no chat, mas não volta o estado. No empate (o mesmo
  -- segundo), a que chega depois; sem o wamid da resposta, o empate é a repetição e não muda nada
  v_vigor := v_p.respondido_em is null or p_momento > v_p.respondido_em
             or (p_momento = v_p.respondido_em and v_resp is not null);
  if v_vigor then
    update public.ligacao_permissoes p
       set resposta = p_resposta,
           permanente = case when p_resposta = 'aceitou' then p_permanente else null end,
           expira_em = p_expira_em,
           respondido_em = p_momento
     where p.id = v_p.id;
  end if;

  -- sem o wamid da resposta, a mensagem do lead é uma por pedido (a resposta repetida da Meta só
  -- atualiza o pedido)
  if not v_nova then
    return 1;
  end if;

  -- o de antes: a resposta ao pedido não arma a Ciranda de texto, não abre a janela de 24 h (não
  -- está confirmado que a Meta a abre) e não põe a conversa em "Precisam de você"
  -- (novo (permissão no chat): o ultima_do_lead_em e o aguardando_humano_desde, além do responder_apos).
  -- v10: a conversa já está travada; vale para cada resposta
  select c.responder_apos, c.ultima_do_lead_em, c.aguardando_humano_desde
    into v_armado, v_lead_em, v_espera
    from public.conversas c
   where c.id = v_p.conversa_id
   for update;

  insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status,
                                id_externo, momento)
  values (v_p.conversa_id, p_conexao, 'entrada', 'lead', 'permissao_ligacao', v_texto, 'recebida',
          v_chave, p_momento)
  on conflict do nothing
  returning id into v_msg;

  if v_msg is not null then
    update public.conversas c
       set responder_apos = v_armado,
           ultima_do_lead_em = v_lead_em,
           aguardando_humano_desde = v_espera
     where c.id = v_p.conversa_id;
    -- novo (permissão no chat, v10): a mensagem da decisão em vigor (a resposta antiga que chega
    -- depois não a troca). Novo (permissão no chat, v11; 9ª reconferência do Sol 6.2): só quando o
    -- cartão é a decisão em vigor. A v10 preenchia também o ponteiro vazio, e o pedido respondido
    -- pela main (que grava a resposta sem cartão) ficava 'aceitou' apontando para a recusa mais
    -- antiga que chegasse depois do merge. Sem o cartão da decisão em vigor, o ponteiro fica vazio
    if v_vigor then
      update public.ligacao_permissoes p set resposta_mensagem_id = v_msg where p.id = v_p.id;
    end if;
    -- novo (permissão no chat): a resposta acaba o silêncio que o lembrete automático
    -- cobraria (as regras dos retornos já a tratam assim: a entrada solta do lead segura e
    -- apaga o lembrete). Apagado agora, o cartão do perfil não mostra um lembrete que não vai
    -- sair. A conversa já está travada (a ordem dos retornos: a conversa, depois o retorno).
    delete from public.retornos rt
     where rt.conversa_id = v_p.conversa_id and rt.tipo = 'lembrete' and rt.status = 'pendente';
  end if;
  return 1;
end;
$$;
revoke execute on function public.ligacao_permissao_responder_destino(uuid, text, text, boolean, timestamptz, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.ligacao_permissao_responder_destino(uuid, text, text, boolean, timestamptz, timestamptz, text, text) to service_role;

-- ---------------------------------------------------------------------
-- O gatilho mensagens_trava_modo_teste (novo; a função tg_mensagens_trava_modo_teste é do
-- nina_modo_teste_funcoes): antes de inserir uma mensagem da equipe (pela tela, que grava direto, ou
-- pelo celular), a trava compartilhada do modo teste, antes de o mensagens_apos_inserir travar a
-- conversa e cancelar as bolhas e a rodada da Ciranda. Quem grava mensagem da equipe dentro de uma
-- função que já trava linhas (a registrar_saida_celular) pega a trava no começo dela.
-- ---------------------------------------------------------------------
create or replace trigger mensagens_trava_modo_teste
  before insert on public.mensagens
  for each row
  when (new.origem in ('humano_tela', 'humano_celular'))
  execute function public.tg_mensagens_trava_modo_teste();

-- ---------------------------------------------------------------------
-- O gatilho mensagens_sem_resposta (novo; a função tg_mensagens_sem_resposta é do
-- nina_modo_teste_funcoes): com o modo ligado, a entrada de quem está fora do teste é registrada sem
-- direito a resposta na chegada (modo_teste_registrar_entradas), com a conversa com a Ciranda ou com a
-- equipe: nem o Devolver, nem o desligar, nem o processamento depois a fazem ser respondida. Pela
-- ordem do nome, roda depois do mensagens_apos_inserir (que arma a conversa): o armado some na
-- mesma transação. Com o modo desligado, sai na primeira leitura.
-- ---------------------------------------------------------------------
create or replace trigger mensagens_sem_resposta
  after insert on public.mensagens
  for each row
  when (new.direcao = 'entrada')
  execute function public.tg_mensagens_sem_resposta();