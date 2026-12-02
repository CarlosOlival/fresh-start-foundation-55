-- nina_conversa_travas_1 (30/11/2026, parte 1 de 2: as travas depois de uma inserção).
-- Os deadlocks da mesma conversa, que já existiam antes do modo teste (docs/spec-modo-teste.md,
-- seção 9; o conserto em docs/spec-conversa-travas.md). Vai em 2 partes, cada uma numa mensagem ao
-- agente do Lovable; as duas são independentes (cada uma conserta uma classe de deadlock, e
-- qualquer ordem funciona), mas vão na ordem 1 e 2.
--   1. nina_conversa_travas_1: duas inserções na mesma conversa ao mesmo tempo (a entrada do lead
--      e a mensagem da equipe) seguram a conversa pela chave estrangeira (key share) ao inserir, e
--      depois um gatilho da mesma transação pedia a conversa com for update, que espera a chave
--      estrangeira da outra. Quem pode rodar depois de uma inserção na mesma transação passa a
--      pedir a conversa com for no key update (não espera a chave estrangeira e continua exclusivo
--      entre quem escreve na conversa): o gatilho mensagens_apos_inserir; o mensagens_apos_atualizar
--      (a mensagem da equipe cancela as bolhas da Ciranda na fila); a modo_teste_registrar_entradas (o
--      gatilho mensagens_sem_resposta a chama depois de inserir a entrada de quem está fora do
--      teste). E a entrada do lead (registrar_entrada) trava o contato com for no key update: a
--      equipe, que atualiza a conversa duas vezes na mesma transação, confere de novo a chave
--      estrangeira do contato.
--   2. nina_conversa_travas_2: a rodada que termina (concluir_rodada, falhar_rodada,
--      nina_passar_para_humano) travava a rodada e depois a conversa; a mensagem da equipe e o
--      Assumir travam a conversa e depois cancelam a rodada. As três passam a travar a conversa
--      antes da rodada, depois da trava compartilhada do modo teste (a troca de estado, com a
--      exclusiva, trava a rodada antes da conversa; com a compartilhada, ela e estas nunca rodam
--      juntas). A limpeza das rodadas presas (pegar_rodadas) já segura a rodada presa quando chama a
--      falhar_rodada: ela pega antes a conversa com skip locked e, ocupada, deixa a presa para a
--      passada seguinte.
-- Cada parte recria as funções dela a partir do texto mais recente de cada uma na base, com a mesma
-- assinatura, os mesmos atributos e os mesmos grants (os acréscimos marcados "novo (travas da
-- conversa)"). Nenhum gatilho muda. Nenhuma tabela nem coluna muda, nada é semeado, sem tempo real,
-- sem gatilho em auth.users e sem cron: a preparar_copia() não muda. Só acrescenta (as recriadas
-- mantêm a assinatura). Pode rodar duas vezes. Sem BEGIN/COMMIT.
-- Depende de: o modo teste inteiro (nina_modo_teste_enums a nina_modo_teste_regras_5: a trava
-- compartilhada é a mesma chave, e três das recriadas partem do texto dele).
-- Esta parte recria 4 funções: tg_mensagens_apos_inserir (base 0048), tg_mensagens_apos_atualizar (base 0006), modo_teste_registrar_entradas (base 0064), registrar_entrada (base 0070).
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado from (values
--   ('tg_mensagens_apos_inserir()', '3d3017e47e09cd194639962c88a7176a', '456d272787fe225a14a5f8f8008f0b3b'),
--   ('tg_mensagens_apos_atualizar()', '173398c67b9df6e667a0d7a0e3610051', 'ffae42a74218b7f2ec1c23337a76e028'),
--   ('modo_teste_registrar_entradas(uuid)', '15168492e2910538d899cb79a4a5ed8d', '9edb98dbfe5a961470c33225ad916b3f'),
--   ('registrar_entrada(uuid, jsonb, text, jsonb)', '764f218d9c048923879683b841ffa943', 'd41a2b239c4369f707903ef9d04cf0d9'))
--   e(nome, hp, he) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   order by 1
-- Antes: as 4 'partida'. Depois: as 4 'envio'. Se o agente do Lovable reformatar um corpo, sai
-- 'outro': comparar o arquivo de drizzle/ com este e só seguir se a diferença for de forma.

-- ---------------------------------------------------------------------
-- Trava: sem o modo teste no banco, para (falta_nina_modo_teste). Com uma das 4 recriadas desta
-- parte mudada por outra entrega (nem o texto de partida nem o deste envio, ou com outros atributos
-- de execução), para (funcao_mudou_antes_das_travas_da_conversa).
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if to_regprocedure('public.tg_mensagens_trava_modo_teste()') is null
     or to_regprocedure('public.modo_teste_fechar()') is null
     or not exists (select 1 from pg_catalog.pg_trigger tg
                     where tg.tgname = 'mensagens_sem_resposta' and not tg.tgisinternal) then
    raise exception using message = 'falta_nina_modo_teste',
      hint = 'Aplique antes os envios do modo teste (nina_modo_teste_enums a nina_modo_teste_regras_5).';
  end if;
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('tg_mensagens_apos_inserir()', '3d3017e47e09cd194639962c88a7176a', '456d272787fe225a14a5f8f8008f0b3b', 't v f u f 100 0 search_path=""'),
      ('tg_mensagens_apos_atualizar()', '173398c67b9df6e667a0d7a0e3610051', 'ffae42a74218b7f2ec1c23337a76e028', 't v f u f 100 0 search_path=""'),
      ('modo_teste_registrar_entradas(uuid)', '15168492e2910538d899cb79a4a5ed8d', '9edb98dbfe5a961470c33225ad916b3f', 't v f u f 100 0 search_path=""'),
      ('registrar_entrada(uuid, jsonb, text, jsonb)', '764f218d9c048923879683b841ffa943', 'd41a2b239c4369f707903ef9d04cf0d9', 't v f u f 100 1000 search_path=""')
    ) e(nome, h_partida, h_envio, atributos)
    left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where p.oid is null
      or md5(p.prosrc) not in (e.h_partida, e.h_envio)
      or concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
                   p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ','))
         is distinct from e.atributos;
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_das_travas_da_conversa',
      hint = 'Estas funcoes nao estao com o texto de partida nem com o deste envio: ' || v_mudou
             || '. Refaca este arquivo a partir do texto mais recente de cada uma na base (CLAUDE.md, item 12).';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- tg_mensagens_apos_inserir (base 0048): a conversa com for no key update.
-- ---------------------------------------------------------------------
create or replace function public.tg_mensagens_apos_inserir()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conv public.conversas%rowtype;
  v_espera integer;
  v_teto integer;
  v_primeira timestamptz;
  v_de text;
  v_canceladas integer;
begin
  -- novo (travas da conversa): no key update, e nao for update. Quem insere a mensagem (a entrada
  -- do lead, a equipe, a Ciranda) ja segura a conversa pela chave estrangeira (key share) quando este
  -- gatilho roda; o for update esperava a chave estrangeira da outra, e as duas se esperavam
  -- (deadlock). O no key update nao espera a chave estrangeira e continua exclusivo entre quem
  -- escreve na conversa.
  select * into v_conv from public.conversas c where c.id = new.conversa_id for no key update;
  if not found then
    return null;
  end if;

  -- Prévia: só a mensagem mais recente (pelo momento) e não cancelada.
  if new.status <> 'cancelada'
     and (v_conv.ultima_mensagem_em is null or new.momento >= v_conv.ultima_mensagem_em) then
    v_conv.ultima_mensagem_em := new.momento;
    v_conv.ultima_mensagem_id := new.id; -- novo
    v_conv.ultima_mensagem_preview := left(
      coalesce(nullif(btrim(new.texto), ''), '[' || new.tipo::text || ']'), 140);
  end if;

  if new.direcao = 'entrada' then
    v_conv.nao_lidas := v_conv.nao_lidas + 1;
    -- novo (permissão no chat, v4): a resposta ao pedido de permissão para ligar conta à parte também
    -- (o Dashboard tira estas das não lidas da conversa; a marcar_lida zera as duas). As duas mudam
    -- juntas, sob a trava da conversa
    if new.tipo = 'permissao_ligacao' then
      v_conv.nao_lidas_permissao := v_conv.nao_lidas_permissao + 1;
    end if;
    v_conv.ultima_do_lead_em := greatest(v_conv.ultima_do_lead_em, new.momento);
    if v_conv.modo = 'nina' then
      select cf.espera_lote_s, cf.espera_lote_max_s into v_espera, v_teto
      from public.configuracao cf where cf.id = 1;
      -- 1ª pendente do lote. Sem nada armado, o lote começa nesta mensagem. Senão,
      -- conta só as entradas soltas que chegaram depois da última rodada: as que
      -- ficaram soltas no modo humano ou numa rodada que falhou ou foi cancelada
      -- não podem puxar o teto para o passado. Um armado vencido há mais que o teto
      -- (a conversa esperou armada sem conexão ativa ou com a janela oficial
      -- fechada) conta como nada armado: o lote recomeça nesta mensagem.
      if v_conv.responder_apos is not null
         and v_conv.responder_apos < now() - make_interval(secs => coalesce(v_teto, 60)) then
        v_conv.responder_apos := null;
      end if;
      if v_conv.responder_apos is null then
        v_primeira := now();
      else
        select min(m.criado_em) into v_primeira
        from public.mensagens m
        where m.conversa_id = new.conversa_id and m.direcao = 'entrada' and m.rodada_id is null
          -- novo (permissão no chat, v4): a resposta ao pedido de permissão para ligar não é a 1ª
          -- do lote (ela não arma a Ciranda): solta e antiga, ela puxava o teto para o passado, e a
          -- fala seguinte do lead não renovava os 8 s
          and m.tipo <> 'permissao_ligacao'
          -- novo (permissão no chat, v5): a rodada mais recente que não é administrativa (a que o
          -- banco cria já concluída só para dar rodada à mensagem de origem 'nina': sem passos, sem
          -- retorno, sem entrada e com a saída que carrega; o pedido de permissão, base 0041, e o
          -- aviso de ligação não completada, base 0028). Ela não leu nada: o pedido no meio do lote
          -- reiniciava o teto de 60 s. A vazia da D7 cujo registro foi solto continua (sem saída)
          and m.criado_em > coalesce((select r.iniciada_em from public.rodadas r
                                      where r.conversa_id = new.conversa_id
                                        and not (r.status = 'concluida' and r.passos = 0
                                                 and r.retorno_id is null
                                                 and not exists (select 1 from public.mensagens e0
                                                                  where e0.rodada_id = r.id
                                                                    and e0.direcao = 'entrada')
                                                 and exists (select 1 from public.mensagens s0
                                                              where s0.rodada_id = r.id
                                                                and s0.direcao = 'saida'))
                                      order by r.iniciada_em desc
                                      limit 1), '-infinity'::timestamptz);
      end if;
      -- 8 s que recomeçam a cada mensagem, com teto de 60 s desde a 1ª pendente.
      -- Um re-armado que já está mais adiante (falha passageira: +30 s) é mantido.
      v_conv.responder_apos := greatest(
        coalesce(v_conv.responder_apos, '-infinity'::timestamptz),
        least(
          now() + make_interval(secs => coalesce(v_espera, 8)),
          coalesce(v_primeira, now()) + make_interval(secs => coalesce(v_teto, 60))
        )
      );
    elsif v_conv.responsavel_id is null and v_conv.aguardando_humano_desde is null then
      -- novo (decisão 4): conversa humana sem ninguém (atendida pelo celular): o lead
      -- que escreve entra em "Precisam de você".
      v_conv.aguardando_humano_desde := now();
    end if;
  elsif new.origem in ('humano_tela', 'humano_celular') then
    -- novo: de onde a conversa vem, antes de mudar.
    v_de := case when v_conv.modo = 'nina' then 'nina'
                 when v_conv.responsavel_id is not null then 'outro'
                 when v_conv.aguardando_humano_desde is null then 'celular'
                 else 'espera' end;
    if new.origem = 'humano_tela' and v_de <> 'outro' then
      -- Mandar pela tela tira a conversa da Ciranda, da espera ou do celular (com outra
      -- pessoa, o responsável continua quem estava: não é assumir).
      insert into public.conversa_eventos (conversa_id, tipo, membro_id, de, por_envio)
      values (new.conversa_id, 'assumiu', new.autor_membro_id, v_de, true);
    elsif new.origem = 'humano_celular' and v_de in ('nina', 'espera') then
      -- O celular tirou a conversa da Ciranda ou da espera (já no celular ou com uma
      -- pessoa, não muda de mãos: sem evento).
      insert into public.conversa_eventos (conversa_id, tipo, de)
      values (new.conversa_id, 'celular', v_de);
    end if;

    if new.origem = 'humano_tela' and v_conv.responsavel_id is null
       and new.autor_membro_id is not null then
      -- novo: a conversa vai para quem mandou. Espera o desativar_membro que
      -- estiver rodando (for update no membro) e confere de novo que a pessoa
      -- continua ativa; senão ela ficaria com uma conversa depois de desativada.
      perform 1 from public.membros mb
       where mb.id = new.autor_membro_id and mb.ativo
         for share;
      if not found then
        raise exception using message = 'sem_acesso', errcode = 'P0001';
      end if;
    end if;
    if v_conv.modo = 'nina' then
      v_conv.motivo_humano := new.origem::text::public.motivo_humano;
    end if;
    v_conv.modo := 'humano';
    v_conv.responsavel_id := coalesce(v_conv.responsavel_id, new.autor_membro_id);
    v_conv.aguardando_humano_desde := null;
    v_conv.responder_apos := null;
    update public.mensagens m
    set status = 'cancelada', status_em = now()
    where m.conversa_id = new.conversa_id and m.origem = 'nina' and m.status = 'na_fila';
    get diagnostics v_canceladas = row_count;
    if v_canceladas > 0 then
      -- novo: o gatilho mensagens_apos_atualizar pode ter refeito a prévia sem as
      -- canceladas (só quando a cancelada era a última); vale a da tabela. Quando
      -- a última era outra, a tabela ainda tem a prévia de antes desta mensagem:
      -- a regra da mensagem nova vale de novo por cima.
      select c.ultima_mensagem_em, c.ultima_mensagem_id, c.ultima_mensagem_preview
        into v_conv.ultima_mensagem_em, v_conv.ultima_mensagem_id, v_conv.ultima_mensagem_preview
        from public.conversas c where c.id = new.conversa_id;
      if new.status <> 'cancelada'
         and (v_conv.ultima_mensagem_em is null or new.momento >= v_conv.ultima_mensagem_em) then
        v_conv.ultima_mensagem_em := new.momento;
        v_conv.ultima_mensagem_id := new.id;
        v_conv.ultima_mensagem_preview := left(
          coalesce(nullif(btrim(new.texto), ''), '[' || new.tipo::text || ']'), 140);
      end if;
    end if;
    -- A rodada que ainda está rodando foi atropelada pelo humano: fica 'cancelada'
    -- (o concluir_rodada grava as respostas dela como canceladas) e solta as entradas.
    with canceladas as (
      update public.rodadas r
         set status = 'cancelada', terminada_em = now()
       where r.conversa_id = new.conversa_id and r.status = 'rodando'
      returning r.id
    )
    update public.mensagens m
       set rodada_id = null
      from canceladas k
     where m.rodada_id = k.id and m.direcao = 'entrada';
  end if;

  update public.conversas c
  set ultima_mensagem_em = v_conv.ultima_mensagem_em,
      ultima_mensagem_id = v_conv.ultima_mensagem_id,
      ultima_mensagem_preview = v_conv.ultima_mensagem_preview,
      nao_lidas = v_conv.nao_lidas,
      nao_lidas_permissao = v_conv.nao_lidas_permissao, -- novo (permissão no chat, v4)
      ultima_do_lead_em = v_conv.ultima_do_lead_em,
      responder_apos = v_conv.responder_apos,
      modo = v_conv.modo,
      motivo_humano = v_conv.motivo_humano,
      responsavel_id = v_conv.responsavel_id,
      aguardando_humano_desde = v_conv.aguardando_humano_desde
  where c.id = new.conversa_id;
  return null;
end;
$$;
revoke execute on function public.tg_mensagens_apos_inserir() from public, anon, authenticated, service_role;
grant execute on function public.tg_mensagens_apos_inserir() to postgres;

-- ---------------------------------------------------------------------
-- tg_mensagens_apos_atualizar (base 0006): a conversa com for no key update.
-- ---------------------------------------------------------------------
create or replace function public.tg_mensagens_apos_atualizar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_valia boolean := old.status <> 'cancelada' and old.apagada_em is null;
  v_vale boolean := new.status <> 'cancelada' and new.apagada_em is null;
  v_ult uuid;
  v_ult_em timestamptz;
  v_refaz boolean;
  v_m record;
begin
  if new.origem = 'nina'
     and new.status in ('enviada', 'entregue', 'lida')
     and old.status not in ('enviada', 'entregue', 'lida') then
    update public.conversas c
       set ultima_da_nina_em = greatest(c.ultima_da_nina_em, new.momento)
     where c.id = new.conversa_id
       and (c.ultima_da_nina_em is null or c.ultima_da_nina_em < new.momento);
  end if;

  select c.ultima_mensagem_id, c.ultima_mensagem_em into v_ult, v_ult_em
    from public.conversas c where c.id = new.conversa_id;
  if not found then
    return null;
  end if;

  v_refaz := case
    when v_valia and not v_vale then v_ult is null or v_ult = new.id
    when v_vale and not v_valia then v_ult is null or v_ult_em is null or new.momento >= v_ult_em
    else v_ult is null and v_ult_em is not null
  end;
  if not v_refaz then
    return null;
  end if;

  -- Vai refazer: trava a conversa (como o gatilho de inserir) e confere de novo.
  -- Uma mensagem nova que entrou enquanto isso (o lead apagou e mandou outra) já
  -- aparece aqui, e a escolha abaixo não grava a anterior por cima dela. Só trava
  -- quando vai refazer: a troca de status comum (pegar_envios, atualizar_status)
  -- continua sem trava na conversa.
  -- novo (travas da conversa): no key update, como o gatilho de inserir. A mensagem da equipe
  -- cancela as bolhas da Ciranda na fila (este gatilho roda na mesma transacao, que ja segura a
  -- conversa com no key update e a chave estrangeira); pedir for update aqui esperava a chave
  -- estrangeira de outra insercao na conversa, que esperava esta (deadlock).
  perform 1 from public.conversas c where c.id = new.conversa_id for no key update;
  select c.ultima_mensagem_id, c.ultima_mensagem_em into v_ult, v_ult_em
    from public.conversas c where c.id = new.conversa_id;
  if not found then
    return null;
  end if;
  v_refaz := case
    when v_valia and not v_vale then v_ult is null or v_ult = new.id
    when v_vale and not v_valia then v_ult is null or v_ult_em is null or new.momento >= v_ult_em
    else v_ult is null and v_ult_em is not null
  end;
  if not v_refaz then
    return null;
  end if;

  select m.id, m.momento,
         left(coalesce(nullif(btrim(m.texto), ''), '[' || m.tipo::text || ']'), 140) as previa
    into v_m
    from public.mensagens m
   where m.conversa_id = new.conversa_id
     and m.status <> 'cancelada'
     and m.apagada_em is null
   order by m.momento desc, m.criado_em desc, m.ordem desc nulls last, m.id desc
   limit 1;

  if found then
    update public.conversas c
       set ultima_mensagem_id = v_m.id,
           ultima_mensagem_em = v_m.momento,
           ultima_mensagem_preview = v_m.previa
     where c.id = new.conversa_id;
  else
    -- nenhuma vale: sem prévia (a hora da última atividade fica)
    update public.conversas c
       set ultima_mensagem_id = null,
           ultima_mensagem_preview = null
     where c.id = new.conversa_id
       and (c.ultima_mensagem_id is not null or c.ultima_mensagem_preview is not null);
  end if;
  return null;
end;
$$;
revoke execute on function public.tg_mensagens_apos_atualizar() from public, anon, authenticated, service_role;
grant execute on function public.tg_mensagens_apos_atualizar() to postgres;

-- ---------------------------------------------------------------------
-- modo_teste_registrar_entradas (base 0064): a conversa com for no key update.
-- ---------------------------------------------------------------------
create or replace function public.modo_teste_registrar_entradas(p_conversa uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rod    uuid;
  v_ultima uuid;
  v_status public.rodada_status;
begin
  -- novo (travas da conversa): no key update. O gatilho mensagens_sem_resposta chama esta funcao
  -- logo depois de inserir a entrada (a transacao ja segura a conversa pela chave estrangeira e
  -- com no key update); pedir for update aqui esperava a chave estrangeira de outra insercao na
  -- conversa, que esperava esta (deadlock).
  perform 1 from public.conversas c where c.id = p_conversa for no key update;
  if not found then
    return null;
  end if;
  update public.conversas c set responder_apos = null
   where c.id = p_conversa and c.responder_apos is not null;
  if not exists (select 1 from public.mensagens m
                  where m.conversa_id = p_conversa and m.direcao = 'entrada' and m.rodada_id is null) then
    return null;
  end if;

  select r.id, r.status into v_ultima, v_status
    from public.rodadas r
   where r.conversa_id = p_conversa
   order by r.criado_em desc, r.id desc
   limit 1;
  if v_status is not distinct from 'suprimida' then
    v_rod := v_ultima;
  else
    insert into public.rodadas (conversa_id, status, contexto_versao_id, provedor, modelo,
                                passos, tentativa, passou_humano, iniciada_em, terminada_em)
    values (p_conversa, 'suprimida', null, null, null, 0, 1, false, now(), now())
    returning id into v_rod;
  end if;

  update public.mensagens m
     set rodada_id = v_rod
   where m.conversa_id = p_conversa and m.direcao = 'entrada' and m.rodada_id is null;
  return v_rod;
end;
$$;
revoke execute on function public.modo_teste_registrar_entradas(uuid) from public, anon, authenticated, service_role;
grant execute on function public.modo_teste_registrar_entradas(uuid) to postgres;

-- ---------------------------------------------------------------------
-- registrar_entrada (base 0070): o contato com for no key update.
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
    -- novo (travas da conversa): no key update. Esta trava so serializa as entradas do mesmo
    -- contato; com for update, a mensagem da equipe na mesma conversa (que segura a conversa e
    -- confere de novo a chave estrangeira do contato ao atualizar a conversa duas vezes) esperava
    -- esta entrada, que esperava a conversa (deadlock).
    perform 1 from public.contatos c where c.id = v_contato for no key update;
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
