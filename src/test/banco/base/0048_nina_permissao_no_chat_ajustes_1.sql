-- nina_permissao_no_chat_ajustes_1 (parte 1 de 6 do 3º envio da permissão no chat, PR #28): o chat.
-- Acrescenta as 2 colunas (conversas.nao_lidas_permissao, quantas das não lidas são resposta ao
-- pedido de permissão para ligar, e ligacao_permissoes.telefone, o número para onde o pedido foi),
-- recria o gatilho mensagens_envio_falhou (o pedido que a Meta marca 'falhou' não leva a conversa
-- para a equipe) e 3 funções: tg_mensagens_apos_inserir (a resposta ao pedido não abre o lote e
-- conta no nao_lidas_permissao; a rodada administrativa não corta o lote), marcar_lida (zera as
-- duas não lidas) e dashboard_agora (as não lidas do Dashboard sem a resposta; o pedido e a
-- resposta não são a Ciranda conversando nem esfriam o lead).
-- É a v13 do 3º envio (nina_permissao_no_chat_ajustes, 23/11/2026, aprovada pelo Sol 6.2) em 6
-- partes, cada uma numa mensagem ao agente do Lovable. Os blocos das funções (o comentário, o corpo,
-- o revoke e o grant), o das colunas e o do gatilho são os da v13, byte a byte; só o cabeçalho e a
-- trava são da repartição. O porquê: o comentário de cada função, o docs/spec-ligacao-saida.md
-- (seção 3) e o docs/spec-retornos.md (seção 5).
-- Depende de: nina_permissao_no_chat_tipo e nina_permissao_no_chat_funcoes (base 0040 e 0041), os
-- envios dos retornos (base 0042 a 0047) e nina_motor_acordado (base 0020). Ordem: a 1ª das 6,
-- depois dos envios dos retornos. As 6 vão em ordem e antes do merge do PR #28. Se o código do
-- PR #28 já gravou resposta ao pedido, a trava recusa (resposta_antes_do_ajuste): pare e avise.
-- Com a main (265062e) no ar: a main não grava mensagem do tipo 'permissao_ligacao', e as colunas
-- nascem 0 e nula. O gatilho e as 3 funções dão o mesmo de antes, salvo uma diferença de propósito
-- (v5): a rodada administrativa do aviso de ligação não completada (base 0028) não corta mais o
-- lote de 8 s.
-- Se parar depois desta: quem grava, zera e lê o nao_lidas_permissao (o gatilho de inserção, a
-- marcar_lida e a dashboard_agora) entra junto, e nenhuma outra função lê as colunas novas.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select x.nome, x.h, x.a, x.estado from (select e.nome, md5(p.prosrc) as h,
--   concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
--   p.procost, p.prorows, array_to_string(p.proconfig, ',')) as a, case when p.oid is null then
--   'ausente' when md5(p.prosrc) = e.hp then 'partida' when md5(p.prosrc) = e.he then 'envio'
--   else 'outro' end as estado from (values
--   ('tg_mensagens_apos_inserir', '747ba46804fab66701cfd010d4954909', '3d3017e47e09cd194639962c88a7176a'),
--   ('marcar_lida', '91dde95e8ab2a20d3c2a1d469a2d758e', '01758e5b0e1d2ea36a953200bb6cec30'),
--   ('dashboard_agora', '03e20448d3a93a6e9183309c67aed8cb', 'cab392bbb5a2e3b785695a2afa067097'))
--   e(nome, hp, he) left join (pg_catalog.pg_proc p join pg_catalog.pg_namespace n
--   on n.oid = p.pronamespace and n.nspname = 'public') on p.proname = e.nome
--   union all select 'gatilho ' || tg.tgenabled::text, md5(replace(pg_catalog.pg_get_triggerdef(tg.oid),
--   'public.', '')), null, case md5(replace(pg_catalog.pg_get_triggerdef(tg.oid), 'public.', ''))
--   when '7869a3a7124cfd889490d9788ae31ad5' then 'partida' when 'cd9a9261f407c85e05a32e5c51da0818' then 'envio'
--   else 'outro' end from pg_catalog.pg_trigger tg where tg.tgrelid = 'public.mensagens'::regclass
--   and tg.tgname = 'mensagens_envio_falhou'
--   union all select 'coluna ' || k.t || '.' || k.c, c.data_type::text,
--   c.is_nullable || ' ' || coalesce(c.column_default, 'null'), case when c.column_name is null
--   then 'ausente' else 'envio' end from (values ('conversas', 'nao_lidas_permissao'),
--   ('ligacao_permissoes', 'telefone')) k(t, c) left join information_schema.columns c
--   on c.table_schema = 'public' and c.table_name = k.t and c.column_name = k.c
--   union all select 'respostas com mensagem', count(*)::text, null, null
--   from public.ligacao_permissoes lp where lp.resposta_mensagem_id is not null
--   ) x order by 1
-- Antes: as 3 funções e o gatilho 'partida', as 2 colunas 'ausente', 0 respostas com mensagem.
-- Depois: tudo 'envio' (as colunas: integer NO 0 e text YES null) e o gatilho com a mesma letra
-- (O = ligado). Na coluna a, antes e depois, 't s f u f 100 0 search_path=""' na dashboard_agora e
-- 't v f u f 100 0 search_path=""' nas outras.
-- Nada é semeado, sem tempo real, sem gatilho em auth.users: a preparar_copia() não muda. Só
-- acrescenta (as recriadas mantêm a assinatura e os grants). Pode rodar duas vezes. Sem BEGIN/COMMIT.

-- ---------------------------------------------------------------------
-- Trava: a mesma nas 6 partes, salvo o c_parte; só a 1ª (esta) confere também as dependências do
-- envio (falta_o_tipo_permissao_ligacao a falta_nina_motor_acordado). Ela confere o envio inteiro
-- (a 1ª parte já recusa o que não chegaria ao fim) e para sem mudar nada:
-- - sem uma parte anterior: uma função dela com o texto de partida ou, a nova, ausente; depois da
--   1ª, o gatilho da base 0018 ou sem as colunas (falta_parte_anterior_do_ajuste);
-- - com uma das 19 funções recriada ou alterada por outra entrega: a de parte anterior sem o texto
--   deste envio (h_envio); a desta parte ou de uma seguinte sem o de partida (h_partida) nem o
--   deste envio; a nova que já existe sem o deste envio; qualquer uma com outros atributos de
--   execução (funcao_mudou_antes_do_ajuste);
-- - com o gatilho mensagens_envio_falhou que não é o da base 0018 nem o deste envio
--   (gatilho_mudou_antes_do_ajuste);
-- - com a ligacao_permissao_responder ainda a da base 0041 (antes da 6ª parte) e resposta ao
--   pedido já gravada com mensagem no chat: o código do PR #28 rodou antes (resposta_antes_do_ajuste).
-- ---------------------------------------------------------------------
do $$
declare
  c_parte   constant integer := 1;
  v_falta   text;
  v_mudou   text;
  v_gatilho text;
begin
  -- as dependências do envio (as da v13)
  if not exists (select 1 from pg_catalog.pg_enum e
                   join pg_catalog.pg_type t on t.oid = e.enumtypid
                   join pg_catalog.pg_namespace n on n.oid = t.typnamespace
                  where n.nspname = 'public' and t.typname = 'mensagem_tipo'
                    and e.enumlabel = 'permissao_ligacao') then
    raise exception using message = 'falta_o_tipo_permissao_ligacao',
      hint = 'Aplique antes o nina_permissao_no_chat_tipo.';
  end if;
  if to_regprocedure('public.ligacao_permissao_responder(uuid, text, text, boolean, timestamptz, timestamptz, text)') is null
     or to_regprocedure('public.ligacao_permissao_registrar(uuid, uuid, text, uuid, text, timestamptz)') is null then
    raise exception using message = 'falta_o_nina_permissao_no_chat_funcoes',
      hint = 'Aplique antes o nina_permissao_no_chat_funcoes.';
  end if;
  if to_regclass('public.retornos') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'rodadas'
                       and column_name = 'retorno_id') then
    raise exception using message = 'falta_nina_retornos_tabelas',
      hint = 'Aplique antes os envios dos retornos (nina_retornos_tabelas a nina_retornos_relogio).';
  end if;
  if to_regprocedure('public.pegar_rodadas_com_retornos(integer, integer)') is null
     or to_regprocedure('public.relogio_retornos()') is null then
    raise exception using message = 'falta_nina_retornos_funcoes',
      hint = 'Aplique antes o nina_retornos_funcoes: este envio parte da pegar_rodadas_com_retornos e da relogio_retornos dele.';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = to_regprocedure('public.dashboard_periodo(timestamptz, timestamptz, timestamptz)')
                    and p.prosrc like '%retorno_id%') then
    raise exception using message = 'falta_nina_retornos_dashboard',
      hint = 'Aplique antes o nina_retornos_dashboard: este envio parte da dashboard_periodo dele.';
  end if;
  if to_regprocedure('public.acordar_motor(boolean)') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'eventos_webhook'
                       and column_name = 'pego_em') then
    raise exception using message = 'falta_nina_motor_acordado',
      hint = 'Aplique antes o nina_motor_acordado (base 0020): a confirmação devolve a resposta pendente à fila do worker e o acorda.';
  end if;
  -- as 19 funções: a parte, o md5 do corpo de partida (h_partida; nulo na nova) e o deste envio
  -- (h_envio), a volatilidade e as linhas estimadas; os outros atributos são os mesmos em todas
  select string_agg(f.nome || ' (parte ' || f.parte || ')', ', ' order by f.parte, f.nome)
           filter (where f.falta),
         string_agg(f.nome, ', ' order by f.nome) filter (where not f.falta and f.mudou)
    into v_falta, v_mudou
    from (select e.parte, e.nome,
                 -- de parte anterior, sem aplicar: o texto de partida, ou a nova ausente
                 e.parte < c_parte and md5(p.prosrc) is not distinct from e.h_partida as falta,
                 -- ausente (a recriada, ou a nova de parte anterior), com outro texto ou com outros
                 -- atributos
                 (p.oid is null and (e.h_partida is not null or e.parte < c_parte))
                 or (p.oid is not null
                     and ((md5(p.prosrc) is distinct from e.h_envio
                           and (e.parte < c_parte or md5(p.prosrc) is distinct from e.h_partida))
                          or concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
                                       p.proleakproof, p.procost, p.prorows,
                                       array_to_string(p.proconfig, ','))
                             is distinct from 't ' || e.vol || ' f u f 100 ' || e.linhas
                                              || ' search_path=""')) as mudou
            from (values
      (1, 'tg_mensagens_apos_inserir', '747ba46804fab66701cfd010d4954909', '3d3017e47e09cd194639962c88a7176a', 'v', 0),
      (1, 'marcar_lida', '91dde95e8ab2a20d3c2a1d469a2d758e', '01758e5b0e1d2ea36a953200bb6cec30', 'v', 0),
      (1, 'dashboard_agora', '03e20448d3a93a6e9183309c67aed8cb', 'cab392bbb5a2e3b785695a2afa067097', 's', 0),
      (2, 'dashboard_periodo', '9c74ce222792da4ff5c4269e4367b467', 'd18ef382936d2f303b031afe8ebb18f6', 's', 0),
      (2, 'dashboard_custo', '18464ee9bb73e6c38f5e626496483f95', 'a3489e39ac92f525f54e1aecc6d54c8f', 's', 0),
      (2, 'dashboard_funil', '625a43896fa5b713570130075a8f24ff', '3059403ff01fe83c023ca6dda16a1863', 's', 0),
      (3, 'dashboard_problemas', '17aeaac5d3ee7aa392dacadc659093ab', '5d48f71e39b1a8572c32a34efe4a5514', 's', 0),
      (3, 'ligacao_avisar_falha', '9d5ac46a6429fd6f011a588cf380d5ab', '919d4c4323201820d557ffc62fdebcd1', 'v', 0),
      (3, 'dashboard', 'dc4ac0a1b6396da75fa9afb2e679ee30', '93746e0741252bc3df55d91625c43a18', 's', 0),
      (4, 'pegar_rodadas', 'fe19879f5479cf862bb5f65210441d22', 'f93404234203e3c47913c9a3cfc6bc18', 'v', 1000),
      (4, 'pegar_rodadas_com_retornos', '8184e62b6caeb3712b13fbdc4adcd32b', '81d524c15d0ce27d1eb4cc0594c18d3f', 'v', 1000),
      (4, 'relogio_retornos', '5756a38970d8f858e232b305c054939a', 'f83b6c2e61e84584f47a3d8d769c74a6', 'v', 0),
      (5, 'ligacao_permissao_registrar_destino', null, '6e407bf7b47bc46bc95289ae09082a8a', 'v', 0),
      (5, 'ligacao_permissao_registrar', '5ab0532f7cd39862dffbb0ff41217d4d', '9a1015ad6ba6a07d6b620d602e5a3c6c', 'v', 0),
      (5, 'ligacao_permissao_confirmar', null, '34ed43eb072154704bc81325b47e231d', 'v', 0),
      (6, 'devolver_para_nina', '9e28854fd0de22c7469a61efc2807318', '78a60056dc100091ec77b48e5ee89ed8', 'v', 0),
      (6, 'ligacao_permissao_responder_destino', null, '20ccc29aa058e9cac89072d995b80438', 'v', 0),
      (6, 'ligacao_permissao_responder', 'abeb0948e01552981aa762e41a82199d', 'bc7e12f5d82164cbd447c3e4a944efcb', 'v', 0),
      (6, 'concluir_envio', '9b36e733ae0979a150cb9545da59611a', '48e7bcaadc921202151d56d1b062ee75', 'v', 0)
            ) e(parte, nome, h_partida, h_envio, vol, linhas)
            left join (pg_catalog.pg_proc p
                       join pg_catalog.pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public')
              on p.proname = e.nome) f;
  -- o gatilho, pela definição sem o "public.": o da base 0018 ou o deste envio
  select md5(replace(pg_catalog.pg_get_triggerdef(tg.oid), 'public.', '')) into v_gatilho
    from pg_catalog.pg_trigger tg
   where tg.tgrelid = to_regclass('public.mensagens') and tg.tgname = 'mensagens_envio_falhou'
     and not tg.tgisinternal;
  if c_parte > 1 then
    if v_gatilho = '7869a3a7124cfd889490d9788ae31ad5' then
      v_falta := concat_ws(', ', v_falta, 'o gatilho mensagens_envio_falhou (parte 1)');
    end if;
    if (select count(*) from information_schema.columns c
         where c.table_schema = 'public'
           and (c.table_name, c.column_name) in (('conversas', 'nao_lidas_permissao'),
                                                 ('ligacao_permissoes', 'telefone'))) < 2 then
      v_falta := concat_ws(', ', v_falta, 'as colunas novas (parte 1)');
    end if;
  end if;
  if v_falta is not null then
    raise exception using message = 'falta_parte_anterior_do_ajuste',
      hint = 'As 6 partes do nina_permissao_no_chat_ajustes vão em ordem, e esta é a ' || c_parte
             || '. Aplique antes a parte de: ' || v_falta || '.';
  end if;
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_do_ajuste',
      hint = 'Recriadas ou alteradas por outra entrega depois do texto de partida deste envio, no corpo ou nos atributos (ou sem a função): ' || v_mudou
             || '. Refaça este envio a partir do texto e dos atributos em vigor de cada uma (CLAUDE.md, item 12) e troque os hashes e os atributos da lista.';
  end if;
  if v_gatilho is null
     or v_gatilho not in ('7869a3a7124cfd889490d9788ae31ad5', 'cd9a9261f407c85e05a32e5c51da0818') then
    raise exception using message = 'gatilho_mudou_antes_do_ajuste',
      hint = 'O gatilho mensagens_envio_falhou não é o da base 0018 nem o deste envio (ou não existe). Refaça este envio a partir da definição em vigor (CLAUDE.md, item 12) e troque os hashes do gatilho.';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p
              where p.oid = to_regprocedure('public.ligacao_permissao_responder(uuid, text, text, boolean, timestamptz, timestamptz, text)')
                and md5(p.prosrc) = 'abeb0948e01552981aa762e41a82199d')
     and exists (select 1 from public.ligacao_permissoes lp where lp.resposta_mensagem_id is not null) then
    raise exception using message = 'resposta_antes_do_ajuste',
      hint = 'Há resposta ao pedido de permissão gravada pela ligacao_permissao_responder da base 0041: o código do PR #28 entrou antes deste envio. Pare e avise: a janela de 24 h dessas conversas ficou com a resposta (docs/spec-ligacao-saida.md, seção 3).';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Colunas novas (v4), antes das funções que as usam. Só acrescentam, e podem rodar duas vezes.
-- ---------------------------------------------------------------------

-- Quantas das não lidas da conversa (nao_lidas) são resposta ao pedido de permissão para ligar. O
-- gatilho de inserção das mensagens conta as duas juntas, sob a trava da conversa, e a marcar_lida
-- zera as duas: o Dashboard mostra o nao_lidas menos esta; o chat, o nao_lidas.
alter table public.conversas
  add column if not exists nao_lidas_permissao integer not null default 0;
alter table public.conversas drop constraint if exists conversas_nao_lidas_permissao;
alter table public.conversas
  add constraint conversas_nao_lidas_permissao check (nao_lidas_permissao >= 0);

-- O telefone (só dígitos) para onde o pedido de permissão foi: a permissão da Meta é do número. Nulo
-- nos pedidos gravados antes deste envio (o servidor não espera o lead por eles: consulta a Meta).
alter table public.ligacao_permissoes add column if not exists telefone text;
alter table public.ligacao_permissoes drop constraint if exists ligacao_permissoes_telefone;
alter table public.ligacao_permissoes
  add constraint ligacao_permissoes_telefone check (telefone is null or telefone ~ '^[0-9]+$');

-- ---------------------------------------------------------------------
-- Gatilho mensagens_envio_falhou (texto da base 0018). Único acréscimo: o pedido de permissão para
-- ligar fica de fora. O pedido que falha mostra o "falhou" no próprio cartão; a conversa continua
-- com quem estava. A função tg_mensagens_envio_falhou não muda.
-- novo (v4): recriado só quando a definição em vigor ainda é a da base 0018 (a trava já recusou
-- qualquer outra que não a deste envio), e com o estado de antes: o create or replace trigger liga o
-- gatilho, e a reaplicação religava o gatilho que alguém tivesse desligado.
-- ---------------------------------------------------------------------
do $$
declare
  v_def    text;
  v_estado "char";
begin
  select md5(replace(pg_catalog.pg_get_triggerdef(tg.oid), 'public.', '')), tg.tgenabled
    into v_def, v_estado
    from pg_catalog.pg_trigger tg
   where tg.tgrelid = to_regclass('public.mensagens') and tg.tgname = 'mensagens_envio_falhou'
     and not tg.tgisinternal;
  -- já é a deste envio: nada a recriar, e o estado fica como está
  if v_def = 'cd9a9261f407c85e05a32e5c51da0818' then
    return;
  end if;
  create or replace trigger mensagens_envio_falhou
    after update of status on public.mensagens
    for each row
    when (new.status = 'falhou' and old.status is distinct from 'falhou'
          and new.direcao = 'saida' and new.origem = 'nina'
          -- novo (permissão no chat): o pedido de permissão para ligar fica de fora
          and new.tipo is distinct from 'permissao_ligacao')
    execute function public.tg_mensagens_envio_falhou();
  -- o estado de antes (O, ligado, é o do create): D desligado, R só na réplica, A sempre
  if v_estado = 'D' then
    alter table public.mensagens disable trigger mensagens_envio_falhou;
  elsif v_estado = 'R' then
    alter table public.mensagens enable replica trigger mensagens_envio_falhou;
  elsif v_estado = 'A' then
    alter table public.mensagens enable always trigger mensagens_envio_falhou;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- tg_mensagens_apos_inserir (texto da base 0006). Acréscimos marcados "novo (permissão no chat, v4)":
-- a resposta ao pedido de permissão para ligar não é a 1ª pendente do lote, e conta no
-- nao_lidas_permissao, junto com o nao_lidas; e "novo (permissão no chat, v5)": a rodada
-- administrativa não corta o lote. Mesma assinatura e grants.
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
  select * into v_conv from public.conversas c where c.id = new.conversa_id for update;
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

-- ---------------------------------------------------------------------
-- marcar_lida (texto da base 0002). Acréscimo marcado "novo (permissão no chat, v4)": zera também as
-- não lidas da resposta ao pedido de permissão para ligar. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.marcar_lida(p_conversa uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_membro uuid := public.membro_atual();
begin
  update public.conversas c
     set nao_lidas = 0,
         -- novo (permissão no chat, v4): as da resposta ao pedido, junto
         nao_lidas_permissao = 0
   where c.id = p_conversa;
  if not found then
    raise exception using message = 'conversa_nao_encontrada', errcode = 'P0001';
  end if;
end;
$$;

revoke execute on function public.marcar_lida(uuid) from public, anon;
grant execute on function public.marcar_lida(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- dashboard_agora (texto da base 0008). Acréscimos marcados "novo (permissão no chat)": o pedido e
-- a resposta não são a Ciranda conversando agora; e (v3) o "esfriando" sai da última mensagem de
-- conversa e as não lidas do Dashboard não contam a resposta ao pedido (o chat continua contando).
-- v4: as não lidas pelo nao_lidas_permissao, gravado junto com o nao_lidas sob a trava da conversa
-- (sem recontar pelo criado_em); e o "esfriando" sem as mensagens apagadas.
-- ---------------------------------------------------------------------
create or replace function public.dashboard_agora()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_res jsonb;
  v_ultima_nina timestamptz;
begin
  if not coalesce(public.eh_membro(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;

  select max(cv.ultima_da_nina_em) into v_ultima_nina from public.conversas cv;
  if v_ultima_nina is null then
    select max(m.momento) into v_ultima_nina
      from public.mensagens m
     where m.origem = 'nina' and m.status in ('enviada', 'entregue', 'lida')
       -- novo (permissão no chat): o pedido de permissão para ligar não é resposta da Ciranda
       and m.tipo <> 'permissao_ligacao';
  end if;

  with cv as (
    select c.id, c.contato_id, c.modo, c.responsavel_id, c.aguardando_humano_desde, c.motivo_humano,
           c.nao_lidas, c.ultima_do_lead_em, c.ultima_mensagem_em,
           c.ultima_mensagem_id, -- novo (permissão no chat, v3)
           c.nao_lidas_permissao, -- novo (permissão no chat, v4)
           ct.nome, ct.nome_whatsapp, ct.telefone, et.tipo as etapa_tipo,
           (c.modo = 'humano' and c.responsavel_id is null and c.aguardando_humano_desde is not null) as aguardando
      from public.conversas c
      join public.contatos ct on ct.id = c.contato_id
      left join public.etapas et on et.id = ct.etapa_id
  ),
  ativas as (
    select cv.id, cv.contato_id, cv.nome, cv.nome_whatsapp, cv.telefone,
           (select max(r.iniciada_em) from public.rodadas r where r.conversa_id = cv.id and r.status = 'rodando') as rodando_desde
      from cv
     where cv.modo = 'nina'
       and (cv.etapa_tipo is null or cv.etapa_tipo = 'aberta')
  ),
  ativas_agora as (
    select a.*
      from ativas a
     where a.rodando_desde is not null
        or exists (select 1 from public.mensagens m
                    where m.conversa_id = a.id
                      and m.origem in ('nina', 'lead')
                      -- novo (permissão no chat): o pedido e a resposta não são a Ciranda conversando
                      and m.tipo <> 'permissao_ligacao'
                      and m.status not in ('cancelada', 'falhou')
                      and m.momento >= now() - interval '5 minutes')
  ),
  ve as (
    select e.id, e.nome, e.tipo, e.ordem from public.etapas e where not e.arquivada
  ),
  -- novo (permissão no chat, v3 e v4): as não lidas de cada conversa sem a resposta ao pedido. O
  -- gatilho de inserção conta a resposta no nao_lidas e no nao_lidas_permissao, na mesma gravação e
  -- sob a trava da conversa, e a marcar_lida zera os dois: a diferença são as não lidas que não são
  -- a resposta (a v3 recontava as últimas entradas pelo criado_em, que é o início da transação, e a
  -- resposta gravada numa transação aberta antes de uma fala já lida fazia a fala contar)
  nl as (
    select cv.id, greatest(cv.nao_lidas - cv.nao_lidas_permissao, 0) as n
      from cv
  ),
  leads as (
    select ct.id, ct.etapa_id, ct.nome, ct.nome_whatsapp, ct.telefone, ct.etapa_desde,
           c.id as conversa_id,
           now() - coalesce(c.ultima_do_lead_em, ct.primeira_mensagem_em, ct.criado_em) > interval '7 days' as parado
      from public.contatos ct
      left join public.conversas c on c.contato_id = ct.id
  )
  select jsonb_build_object(
    'aguardando', jsonb_build_object(
      'total', (select count(*) from cv where cv.aguardando),
      'maisAntigaDesde', (select min(cv.aguardando_humano_desde) from cv where cv.aguardando),
      'itens', coalesce((select jsonb_agg(jsonb_build_object(
                                  'conversaId', cv.id, 'contatoId', cv.contato_id,
                                  'nome', cv.nome, 'nomeWhatsapp', cv.nome_whatsapp, 'telefone', cv.telefone,
                                  'motivo', cv.motivo_humano, 'aguardandoDesde', cv.aguardando_humano_desde)
                                order by cv.aguardando_humano_desde, cv.id)
                           from cv where cv.aguardando), '[]'::jsonb)),
    -- novo (permissão no chat, v3): as não lidas sem a resposta ao pedido (o chat continua com o
    -- nao_lidas da conversa, que a conta)
    'naoLidas', jsonb_build_object(
      'conversas', (select count(*) from nl where nl.n > 0),
      'mensagens', (select coalesce(sum(nl.n), 0) from nl)),
    'comQuem', jsonb_build_object(
      'nina', (select count(*) from cv where cv.modo = 'nina'),
      'membros', coalesce((select jsonb_agg(jsonb_build_object('membroId', x.id, 'nome', x.nome, 'n', x.n)
                                            order by x.n desc, x.nome, x.id)
                             from (select m.id, m.nome, count(*) as n
                                     from cv join public.membros m on m.id = cv.responsavel_id
                                    where cv.modo = 'humano'
                                    group by m.id, m.nome) x), '[]'::jsonb),
      'celular', (select count(*) from cv
                   where cv.modo = 'humano' and cv.responsavel_id is null and cv.aguardando_humano_desde is null)),
    'ninaAtiva', jsonb_build_object(
      'conversas', (select count(*) from ativas_agora),
      'digitando', (select jsonb_build_object('contatoId', a.contato_id, 'nome', a.nome,
                                              'nomeWhatsapp', a.nome_whatsapp, 'telefone', a.telefone)
                      from ativas a
                     where a.rodando_desde is not null
                     order by a.rodando_desde desc, a.id
                     limit 1)),
    'kanban', coalesce((select jsonb_agg(jsonb_build_object(
                                 'etapaId', ve.id, 'nome', ve.nome, 'tipo', ve.tipo,
                                 'n', (select count(*) from public.contatos ct where ct.etapa_id = ve.id))
                               order by ve.ordem, ve.nome, ve.id)
                          from ve), '[]'::jsonb),
    'esfriando', (select count(*) from cv
                   where not cv.aguardando
                     and cv.etapa_tipo = 'aberta'
                     and cv.ultima_do_lead_em is not null
                     and now() - cv.ultima_do_lead_em >= interval '24 hours'
                     -- novo (permissão no chat, v3): pela última mensagem de conversa. Quando a
                     -- última da conversa é o pedido de permissão para ligar ou a resposta do lead,
                     -- vale a mais nova antes deles (sem as canceladas e, v4, sem as apagadas, como a
                     -- prévia da conversa: a saída apagada não faz o lead esfriar)
                     and (case when exists (select 1 from public.mensagens u
                                             where u.id = cv.ultima_mensagem_id
                                               and u.tipo = 'permissao_ligacao')
                               then (select max(m.momento) from public.mensagens m
                                      where m.conversa_id = cv.id
                                        and m.tipo <> 'permissao_ligacao'
                                        and m.status <> 'cancelada'
                                        and m.apagada_em is null)
                               else cv.ultima_mensagem_em end) > cv.ultima_do_lead_em),
    'porEtapa', coalesce((select jsonb_agg(jsonb_build_object(
                                   'etapaId', ve.id,
                                   'paradosMais7d', case when ve.tipo = 'aberta'
                                                         then (select count(*) from leads l where l.etapa_id = ve.id and l.parado)
                                                         else 0 end,
                                   'leads', coalesce((select jsonb_agg(jsonb_build_object(
                                                               'contatoId', y.id, 'conversaId', y.conversa_id,
                                                               'nome', y.nome, 'nomeWhatsapp', y.nome_whatsapp,
                                                               'telefone', y.telefone, 'etapaDesde', y.etapa_desde)
                                                             order by y.etapa_desde, y.id)
                                                        from (select l.* from leads l
                                                               where l.etapa_id = ve.id
                                                               order by l.etapa_desde, l.id
                                                               limit 5) y), '[]'::jsonb))
                                 order by ve.ordem, ve.nome, ve.id)
                            from ve), '[]'::jsonb),
    'ultimaRecebidaEm', (select max(cv.ultima_do_lead_em) from cv),
    'ultimaDaNinaEm', v_ultima_nina
  )
  into v_res;

  return v_res;
end;
$$;
revoke execute on function public.dashboard_agora() from public, anon;
grant execute on function public.dashboard_agora() to authenticated, service_role;
