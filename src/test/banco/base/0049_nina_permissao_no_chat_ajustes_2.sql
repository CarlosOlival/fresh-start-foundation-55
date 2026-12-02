-- nina_permissao_no_chat_ajustes_2 (parte 2 de 6 do 3º envio da permissão no chat, PR #28): o
-- Dashboard por período. Recria a dashboard_periodo (com o filtro dos retornos da base 0046), a
-- dashboard_custo e a dashboard_funil: o pedido de permissão para ligar e a resposta do lead ficam
-- fora das contas (mensagens, conversas, autonomia, respostas da Ciranda e o tempo delas, 1ª resposta,
-- conversasComNina, as mensagens e o calado de cada etapa).
-- É a v13 do 3º envio (nina_permissao_no_chat_ajustes, 23/11/2026, aprovada pelo Sol 6.2) em 6
-- partes, cada uma numa mensagem ao agente do Lovable. Os blocos das funções (o comentário, o corpo,
-- o revoke e o grant), o das colunas e o do gatilho são os da v13, byte a byte; só o cabeçalho e a
-- trava são da repartição. O porquê: o comentário de cada função, o docs/spec-ligacao-saida.md
-- (seção 3) e o docs/spec-retornos.md (seção 5).
-- Depende de: nina_permissao_no_chat_ajustes_1. Ordem: a 2ª das 6.
-- Com a main (265062e) no ar: as 3 dão o mesmo de antes (a main não grava o pedido nem a resposta).
-- Se parar depois desta: as 3 só leem (stable), sem nada gravado.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select x.nome, x.h, x.a, x.estado from (select e.nome, md5(p.prosrc) as h,
--   concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
--   p.procost, p.prorows, array_to_string(p.proconfig, ',')) as a, case when p.oid is null then
--   'ausente' when md5(p.prosrc) = e.hp then 'partida' when md5(p.prosrc) = e.he then 'envio'
--   else 'outro' end as estado from (values
--   ('dashboard_periodo', '9c74ce222792da4ff5c4269e4367b467', 'd18ef382936d2f303b031afe8ebb18f6'),
--   ('dashboard_custo', '18464ee9bb73e6c38f5e626496483f95', 'a3489e39ac92f525f54e1aecc6d54c8f'),
--   ('dashboard_funil', '625a43896fa5b713570130075a8f24ff', '3059403ff01fe83c023ca6dda16a1863'))
--   e(nome, hp, he) left join (pg_catalog.pg_proc p join pg_catalog.pg_namespace n
--   on n.oid = p.pronamespace and n.nspname = 'public') on p.proname = e.nome
--   union all select 'respostas com mensagem', count(*)::text, null, null
--   from public.ligacao_permissoes lp where lp.resposta_mensagem_id is not null
--   ) x order by 1
-- Antes: as 3 'partida', 0 respostas com mensagem; depois: as 3 'envio'. Na coluna a, antes e
-- depois, 't s f u f 100 0 search_path=""' nas 3.
-- Nada é semeado, sem tempo real, sem gatilho em auth.users: a preparar_copia() não muda. Só
-- acrescenta (as recriadas mantêm a assinatura e os grants). Pode rodar duas vezes. Sem BEGIN/COMMIT.

-- ---------------------------------------------------------------------
-- Trava: a mesma nas 6 partes, salvo o c_parte; só a 1ª confere também as dependências do envio
-- (falta_o_tipo_permissao_ligacao a falta_nina_motor_acordado). Ela confere o envio inteiro (a 1ª
-- parte já recusa o que não chegaria ao fim) e para sem mudar nada:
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
  c_parte   constant integer := 2;
  v_falta   text;
  v_mudou   text;
  v_gatilho text;
begin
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
-- dashboard_periodo (texto da base 0046). Acréscimos marcados "novo (permissão no chat)": o pedido
-- e a resposta fora das mensagens, das conversas, das respostas da Ciranda e da 1ª resposta (o filtro
-- dos retornos fica).
-- ---------------------------------------------------------------------
create or replace function public.dashboard_periodo(p_de timestamptz, p_ate timestamptz, p_estado_em timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin boolean;
  v_estado timestamptz;
  v_d0 date;
  v_d1 date;
  v_msg jsonb;
  v_resp jsonb;
  v_coorte jsonb;
  v_pass jsonb;
  v_custo jsonb;
  v_conversas bigint;
  v_autonomas bigint;
begin
  if not coalesce(public.eh_membro(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  if p_de is null or p_ate is null or p_ate <= p_de or p_ate - p_de > interval '367 days' then
    raise exception using message = 'periodo_invalido', errcode = 'P0001';
  end if;

  v_admin := coalesce(public.eh_admin(), false);
  v_estado := coalesce(p_estado_em, now());
  v_d0 := (p_de at time zone 'America/Sao_Paulo')::date;
  v_d1 := ((p_ate - interval '1 microsecond') at time zone 'America/Sao_Paulo')::date;

  -- 1. Mensagens: contagens, origem, autonomia e as séries por dia.
  with msg as (
    select m.conversa_id, m.direcao, m.origem, m.status,
           (m.momento at time zone 'America/Sao_Paulo')::date as dia,
           (m.direcao = 'saida' and m.status in ('enviada', 'entregue', 'lida')) as saiu
      from public.mensagens m
     where m.momento >= p_de and m.momento < p_ate
       -- novo (permissão no chat): sem o pedido de permissão para ligar e a resposta do lead
       and m.tipo <> 'permissao_ligacao'
  ),
  conv as (
    select x.conversa_id,
           bool_or(x.direcao = 'entrada' or x.saiu) as conta,
           bool_or(x.origem in ('humano_tela', 'humano_celular') and x.status <> 'cancelada') as humano
      from msg x
     group by x.conversa_id
  ),
  passou as (
    -- passagem: a Ciranda passou ou alguém assumiu (pelo botão ou mandando mensagem)
    select distinct e.conversa_id
      from public.conversa_eventos e
     where e.tipo in ('passou', 'assumiu') and e.criado_em >= p_de and e.criado_em < p_ate
  ),
  dias as (
    select d::date as dia from generate_series(v_d0, v_d1, interval '1 day') d
  ),
  por_dia as (
    select x.dia,
           count(distinct x.conversa_id) filter (where x.direcao = 'entrada' or x.saiu) as conversas,
           count(*) filter (where x.direcao = 'entrada') as recebidas,
           count(*) filter (where x.saiu) as enviadas
      from msg x
     group by x.dia
  )
  select jsonb_build_object(
           'conversas', (select count(*) from conv c where c.conta),
           'conversasAutonomas', (select count(*) from conv c
                                   where c.conta and not c.humano
                                     and not exists (select 1 from passou p where p.conversa_id = c.conversa_id)),
           'recebidas', (select count(*) from msg x where x.direcao = 'entrada'),
           'enviadas', (select count(*) from msg x where x.saiu),
           'enviadasPorOrigem', jsonb_build_object(
             'nina', (select count(*) from msg x where x.saiu and x.origem = 'nina'),
             'humano_tela', (select count(*) from msg x where x.saiu and x.origem = 'humano_tela'),
             'humano_celular', (select count(*) from msg x where x.saiu and x.origem = 'humano_celular')),
           'series', jsonb_build_object(
             'conversas', (select jsonb_agg(jsonb_build_object('dia', to_char(d.dia, 'YYYY-MM-DD'), 'valor', coalesce(p.conversas, 0)) order by d.dia)
                             from dias d left join por_dia p on p.dia = d.dia),
             'recebidas', (select jsonb_agg(jsonb_build_object('dia', to_char(d.dia, 'YYYY-MM-DD'), 'valor', coalesce(p.recebidas, 0)) order by d.dia)
                             from dias d left join por_dia p on p.dia = d.dia),
             'enviadas', (select jsonb_agg(jsonb_build_object('dia', to_char(d.dia, 'YYYY-MM-DD'), 'valor', coalesce(p.enviadas, 0)) order by d.dia)
                            from dias d left join por_dia p on p.dia = d.dia)))
    into v_msg;

  v_conversas := (v_msg ->> 'conversas')::bigint;
  v_autonomas := (v_msg ->> 'conversasAutonomas')::bigint;

  -- 2. Respostas da Ciranda: por rodada, a 1ª bolha que saiu (na janela) menos a
  --    última mensagem do lead que a rodada leu (ou, sem ela, a última do lead
  --    antes da bolha). Mediana, p90 (posição mais próxima) e a mediana por dia.
  with bolhas as (
    select m.rodada_id, min(m.momento) as t
      from public.mensagens m
     where m.origem = 'nina' and m.status in ('enviada', 'entregue', 'lida')
       -- novo (permissão no chat): o pedido de permissão para ligar não é bolha da Ciranda
       and m.tipo <> 'permissao_ligacao'
       and m.rodada_id in (select m2.rodada_id
                             from public.mensagens m2
                            where m2.origem = 'nina' and m2.status in ('enviada', 'entregue', 'lida')
                              and m2.tipo <> 'permissao_ligacao'
                              and m2.momento >= p_de and m2.momento < p_ate)
     group by m.rodada_id
  ),
  resp as (
    select b.t, (b.t at time zone 'America/Sao_Paulo')::date as dia,
           extract(epoch from (b.t - coalesce(
             (select max(e.momento) from public.mensagens e
               where e.rodada_id = b.rodada_id and e.direcao = 'entrada' and e.momento <= b.t
                 -- novo (permissão no chat): a resposta ao pedido não é o que a Ciranda respondeu
                 and e.tipo <> 'permissao_ligacao'),
             (select max(e.momento) from public.mensagens e
                join public.rodadas r on r.id = b.rodada_id
               where e.conversa_id = r.conversa_id and e.direcao = 'entrada' and e.momento <= b.t
                 and e.tipo <> 'permissao_ligacao'))))::float8 as s
      from bolhas b
     where b.t >= p_de and b.t < p_ate
       -- novo (retornos): fora a rodada de retorno ou de lembrete que não leu fala do lead
       and not exists (select 1 from public.rodadas r0
                        where r0.id = b.rodada_id and r0.retorno_id is not null
                          and not exists (select 1 from public.mensagens e0
                                           where e0.rodada_id = r0.id and e0.direcao = 'entrada'
                                             -- novo (permissão no chat): a resposta ao pedido não é fala do lead
                                             and e0.tipo <> 'permissao_ligacao'))
  ),
  validas as (
    select r.dia, r.s from resp r where r.s is not null and r.s >= 0
  ),
  dias as (
    select d::date as dia from generate_series(v_d0, v_d1, interval '1 day') d
  ),
  med_dia as (
    select v.dia, percentile_cont(0.5) within group (order by v.s) as med from validas v group by v.dia
  )
  select jsonb_build_object(
           'respostaNinaS', (select round((percentile_cont(0.5) within group (order by v.s))::numeric)::bigint from validas v),
           'respostaNinaP90S', (select round((percentile_disc(0.9) within group (order by v.s))::numeric)::bigint from validas v),
           'serie', (select jsonb_agg(jsonb_build_object('dia', to_char(d.dia, 'YYYY-MM-DD'),
                                                         'valor', coalesce(round(md.med::numeric)::bigint, 0)) order by d.dia)
                       from dias d left join med_dia md on md.dia = d.dia))
    into v_resp;

  -- 3. Coorte: leads novos e a 1ª resposta (de qualquer origem, que saiu até p_estado_em).
  with coorte as (
    select c.id, c.primeira_mensagem_em as t0
      from public.contatos c
     where c.primeira_mensagem_em >= p_de and c.primeira_mensagem_em < p_ate
  ),
  primeiras as (
    select k.id,
           (select extract(epoch from (min(m.momento) - k.t0))::float8
              from public.conversas cv
              join public.mensagens m on m.conversa_id = cv.id
             where cv.contato_id = k.id
               and m.direcao = 'saida' and m.status in ('enviada', 'entregue', 'lida')
               -- novo (permissão no chat): o pedido de permissão para ligar não é resposta ao lead
               and m.tipo <> 'permissao_ligacao'
               and m.momento >= k.t0 and m.momento <= v_estado) as s
      from coorte k
  )
  select jsonb_build_object(
           'leadsNovos', (select count(*) from coorte),
           'primeiraRespostaS', (select round((percentile_cont(0.5) within group (order by p.s))::numeric)::bigint
                                   from primeiras p where p.s is not null))
    into v_coorte;

  -- 4. Passados para a equipe (9a): as passagens da janela, decisão × falha.
  --    novo: envio_falhou entra nas duas listas de falha.
  with ev as (
    select e.motivo
      from public.conversa_eventos e
     where e.tipo = 'passou' and e.criado_em >= p_de and e.criado_em < p_ate
  )
  select jsonb_build_object(
           'falha', (select count(*) from ev
                      where ev.motivo in ('chave_invalida', 'sem_credito', 'audio_sem_transcricao', 'limite_passos', 'erro_provedor', 'envio_falhou')),
           'ninaPassou', (select count(*) from ev
                           where ev.motivo is null
                              or ev.motivo not in ('chave_invalida', 'sem_credito', 'audio_sem_transcricao', 'limite_passos', 'erro_provedor', 'envio_falhou')),
           'porMotivo', coalesce((select jsonb_object_agg(x.motivo, x.n)
                                    from (select ev.motivo::text as motivo, count(*) as n
                                            from ev where ev.motivo is not null group by ev.motivo) x), '{}'::jsonb))
    into v_pass;

  -- 5. Custo por dia (só o admin): todas as chamadas com preço, pela data do gasto.
  if v_admin then
    with dias as (
      select d::date as dia from generate_series(v_d0, v_d1, interval '1 day') d
    ),
    por_dia as (
      select (ch.criado_em at time zone 'America/Sao_Paulo')::date as dia, sum(ch.custo_usd) as usd
        from public.ia_chamadas ch
       where ch.criado_em >= p_de and ch.criado_em < p_ate and ch.custo_usd is not null
       group by 1
    )
    select jsonb_agg(jsonb_build_object('dia', to_char(d.dia, 'YYYY-MM-DD'), 'valor', coalesce(p.usd, 0)) order by d.dia)
      into v_custo
      from dias d left join por_dia p on p.dia = d.dia;
  else
    v_custo := null;
  end if;

  return jsonb_build_object(
    'conversas', v_conversas,
    'leadsNovos', (v_coorte -> 'leadsNovos'),
    'recebidas', (v_msg -> 'recebidas'),
    'enviadas', (v_msg -> 'enviadas'),
    'enviadasPorOrigem', (v_msg -> 'enviadasPorOrigem'),
    'primeiraRespostaS', (v_coorte -> 'primeiraRespostaS'),
    'respostaNinaS', (v_resp -> 'respostaNinaS'),
    'respostaNinaP90S', (v_resp -> 'respostaNinaP90S'),
    'conversasAutonomas', v_autonomas,
    'autonomiaPct', case when v_conversas > 0 then round(v_autonomas * 100.0 / v_conversas, 1) end,
    'passados', v_pass,
    'series', (v_msg -> 'series')
                || jsonb_build_object('respostaNinaS', v_resp -> 'serie', 'custoUsd', v_custo)
  );
end;
$$;
revoke execute on function public.dashboard_periodo(timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.dashboard_periodo(timestamptz, timestamptz, timestamptz) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- dashboard_custo (texto da base 0014). Acréscimos marcados "novo (permissão no chat)": o pedido
-- não faz a conversa contar em conversasComNina.
-- ---------------------------------------------------------------------
create or replace function public.dashboard_custo(p_de timestamptz, p_ate timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_res jsonb;
  v_resposta numeric;
  v_no_funil numeric;
  v_conv bigint;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  if p_de is null or p_ate is null or p_ate <= p_de or p_ate - p_de > interval '367 days' then
    raise exception using message = 'periodo_invalido', errcode = 'P0001';
  end if;

  with ch as (
    select x.tipo, x.provedor, x.modelo, x.custo_usd, x.custo_origem
      from public.ia_chamadas x
     where x.criado_em >= p_de and x.criado_em < p_ate
  )
  select jsonb_build_object(
           'total', coalesce((select sum(ch.custo_usd) from ch), 0),
           'porTipo', jsonb_build_object(
             'resposta', coalesce((select sum(ch.custo_usd) from ch where ch.tipo = 'resposta'), 0),
             'transcricao', coalesce((select sum(ch.custo_usd) from ch where ch.tipo = 'transcricao'), 0),
             'onboarding', coalesce((select sum(ch.custo_usd) from ch where ch.tipo = 'onboarding'), 0),
             'fala', coalesce((select sum(ch.custo_usd) from ch where ch.tipo::text = 'fala'), 0)),
           'semPreco', (select count(*) from ch where ch.custo_origem = 'sem_preco'),
           'porModelo', coalesce((
             select jsonb_agg(jsonb_build_object('provedor', pm.provedor, 'modelo', pm.modelo, 'usd', pm.usd)
                              order by pm.usd desc, pm.provedor, pm.modelo)
               from (select ch.provedor::text as provedor, ch.modelo, sum(ch.custo_usd) as usd
                       from ch
                      group by ch.provedor, ch.modelo
                     having coalesce(sum(ch.custo_usd), 0) > 0) pm), '[]'::jsonb))
    into v_res;

  v_resposta := (v_res -> 'porTipo' ->> 'resposta')::numeric;

  select count(distinct m.conversa_id) into v_conv
    from public.mensagens m
   where m.origem = 'nina' and m.status in ('enviada', 'entregue', 'lida')
     -- novo (permissão no chat): o pedido de permissão para ligar não faz a conversa contar
     and m.tipo <> 'permissao_ligacao'
     and m.momento >= p_de and m.momento < p_ate;

  select coalesce(sum(ce.usd), 0) into v_no_funil
    from public.dashboard_custo_por_etapa(p_de, p_ate, now()) ce
    join public.etapas e on e.id = ce.etapa_id
   where not e.arquivada and e.tipo in ('aberta', 'ganho');

  return v_res || jsonb_build_object(
    'conversasComNina', v_conv,
    'porConversaUsd', case when v_conv > 0 then round(v_resposta / v_conv, 6) end,
    'foraDaCoorteUsd', v_resposta - v_no_funil
  );
end;
$$;
revoke execute on function public.dashboard_custo(timestamptz, timestamptz) from public, anon;
grant execute on function public.dashboard_custo(timestamptz, timestamptz) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- dashboard_funil (texto da base 0008). Acréscimos marcados "novo (permissão no chat)": o pedido e
-- a resposta fora das mensagens de cada etapa e do calado.
-- ---------------------------------------------------------------------
create or replace function public.dashboard_funil(p_de timestamptz, p_ate timestamptz, p_estado_em timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin boolean;
  v_estado timestamptz;
  v_d0 date;
  v_d1 date;
  v_res jsonb;
begin
  if not coalesce(public.eh_membro(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  if p_de is null or p_ate is null or p_ate <= p_de or p_ate - p_de > interval '367 days' then
    raise exception using message = 'periodo_invalido', errcode = 'P0001';
  end if;

  v_admin := coalesce(public.eh_admin(), false);
  v_estado := coalesce(p_estado_em, now());
  v_d0 := (p_de at time zone 'America/Sao_Paulo')::date;
  v_d1 := ((p_ate - interval '1 microsecond') at time zone 'America/Sao_Paulo')::date;

  with fe as (
    select e.id, e.nome, e.ordem, e.tipo, e.nina_pode_mover,
           row_number() over (order by e.ordem, e.nome, e.id) as pos
      from public.etapas e
     where not e.arquivada and e.tipo in ('aberta', 'ganho')
  ),
  k as (
    select c.id, c.primeira_mensagem_em as t0
      from public.contatos c
     where c.primeira_mensagem_em >= p_de and c.primeira_mensagem_em < p_ate
       and c.primeira_mensagem_em <= v_estado
  ),
  h as (
    select hh.id, hh.contato_id, hh.de_etapa_id, hh.para_etapa_id, hh.ator, hh.criado_em
      from public.contato_etapa_historico hh
      join k on k.id = hh.contato_id
     where hh.criado_em <= v_estado
  ),
  em as (
    select k.id, k.t0, public.dashboard_etapa_em(k.id, v_estado) as etapa_id from k
  ),
  vis as (
    select h.contato_id, h.para_etapa_id as etapa_id from h
    union
    select h.contato_id, h.de_etapa_id from h where h.de_etapa_id is not null
    union
    select em.id, em.etapa_id from em
  ),
  pc as (
    select em.id, em.t0, em.etapa_id, et.tipo as tipo_em,
           (select max(fe.pos) from vis join fe on fe.id = vis.etapa_id where vis.contato_id = em.id) as alcance,
           v_estado - coalesce(
             (select max(m.momento)
                from public.conversas cv
                join public.mensagens m on m.conversa_id = cv.id
               where cv.contato_id = em.id and m.direcao = 'entrada' and m.momento <= v_estado
                 -- novo (permissão no chat): a resposta ao pedido não tira o lead do calado
                 and m.tipo <> 'permissao_ligacao'),
             em.t0) > interval '7 days' as calado
      from em
      left join public.etapas et on et.id = em.etapa_id
  ),
  est as (
    select h.contato_id, h.para_etapa_id as etapa_id, h.criado_em as ini,
           lead(h.criado_em) over (partition by h.contato_id order by h.criado_em, h.id) as fim,
           row_number() over (partition by h.contato_id, h.para_etapa_id order by h.criado_em, h.id) as n
      from h
  ),
  tempos as (
    select est.etapa_id,
           percentile_cont(0.5) within group (order by extract(epoch from (est.fim - est.ini))::float8 / 3600) as med
      from est
     where est.n = 1 and est.fim is not null
     group by est.etapa_id
  ),
  entradas as (
    select est.etapa_id, (est.ini at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from est
     where est.n = 1 and est.ini >= p_de and est.ini < p_ate
     group by 1, 2
  ),
  dias as (
    select d::date as dia from generate_series(v_d0, v_d1, interval '1 day') d
  ),
  msgs as (
    select public.dashboard_etapa_em(k.id, m.momento) as etapa_id,
           count(*) filter (where m.direcao = 'entrada') as recebidas,
           count(*) filter (where m.direcao = 'saida') as enviadas
      from k
      join public.conversas cv on cv.contato_id = k.id
      join public.mensagens m on m.conversa_id = cv.id
     where m.momento >= p_de and m.momento < p_ate and m.momento <= v_estado
       and (m.direcao = 'entrada' or m.status in ('enviada', 'entregue', 'lida'))
       -- novo (permissão no chat): sem o pedido de permissão para ligar e a resposta do lead
       and m.tipo <> 'permissao_ligacao'
     group by 1
  ),
  pas as (
    select public.dashboard_etapa_em(k.id, e.criado_em) as etapa_id, count(*) as n
      from k
      join public.conversas cv on cv.contato_id = k.id
      join public.conversa_eventos e on e.conversa_id = cv.id
     where e.tipo = 'passou' and e.criado_em >= p_de and e.criado_em < p_ate and e.criado_em <= v_estado
     group by 1
  ),
  mov as (
    select f.id as etapa_id,
           count(*) filter (where x.ator = 'nina') as nina,
           count(*) filter (where x.ator is distinct from 'nina') as equipe
      from fe f
      join pc on pc.alcance > f.pos
      left join lateral (
        select hh.ator
          from h hh
          join fe f2 on f2.id = hh.para_etapa_id
         where hh.contato_id = pc.id and f2.pos > f.pos
         order by hh.criado_em, hh.id
         limit 1
      ) x on true
     where f.tipo = 'aberta'
     group by f.id
  ),
  custo as (
    select ce.etapa_id, ce.usd
      from public.dashboard_custo_por_etapa(p_de, p_ate, v_estado) ce
     where v_admin
  ),
  ciclo as (
    select percentile_cont(0.5) within group (order by extract(epoch from (g.t - pc.t0))::float8 / 86400) as med
      from pc
      join lateral (
        select min(hh.criado_em) as t
          from h hh
          join public.etapas e on e.id = hh.para_etapa_id
         where hh.contato_id = pc.id and e.tipo = 'ganho'
      ) g on true
     where pc.tipo_em = 'ganho' and g.t is not null
  ),
  linhas as (
    select f.pos,
           f.tipo,
           f.id,
           (select count(*) from pc where pc.alcance >= f.pos) as chegaram,
           case when f.tipo = 'aberta' then (select count(*) from pc where pc.alcance > f.pos) else 0 end as avancaram,
           case when f.tipo = 'aberta'
                then (select count(*) from pc where pc.alcance = f.pos and pc.tipo_em = 'perdido') else 0 end as perdido,
           case when f.tipo = 'aberta'
                then (select count(*) from pc where pc.alcance = f.pos and pc.tipo_em = 'aberta' and pc.calado) else 0 end as sem_resposta,
           case when f.tipo = 'aberta'
                then (select count(*) from pc
                       where pc.alcance = f.pos
                         and pc.tipo_em is distinct from 'perdido'
                         and not (pc.tipo_em = 'aberta' and pc.calado))
                else (select count(*) from pc where pc.etapa_id = f.id) end as ainda
      from fe f
  )
  select jsonb_build_object(
           'leadsNovos', (select count(*) from k),
           'ganhos', (select count(*) from pc where pc.tipo_em = 'ganho'),
           'cicloMedianoDias', (select round(c.med::numeric, 1) from ciclo c),
           'etapas', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'etapaId', f.id,
                      'nome', f.nome,
                      'ordem', f.ordem,
                      'tipo', f.tipo,
                      'ninaPodeMover', f.nina_pode_mover,
                      'chegaram', l.chegaram,
                      'avancaram', l.avancaram,
                      'aindaEstao', l.ainda,
                      'abandonaram', jsonb_build_object('total', l.perdido + l.sem_resposta,
                                                        'perdido', l.perdido,
                                                        'semResposta', l.sem_resposta),
                      'tempoMedianoH', case when f.tipo = 'aberta'
                                            then (select round(t.med::numeric, 1) from tempos t where t.etapa_id = f.id) end,
                      'custoUsd', case when v_admin
                                       then coalesce((select c.usd from custo c where c.etapa_id = f.id), 0) end,
                      'mensagens', jsonb_build_object(
                                     'recebidas', coalesce((select ms.recebidas from msgs ms where ms.etapa_id = f.id), 0),
                                     'enviadas', coalesce((select ms.enviadas from msgs ms where ms.etapa_id = f.id), 0)),
                      'movimentos', jsonb_build_object(
                                      'nina', coalesce((select mv.nina from mov mv where mv.etapa_id = f.id), 0),
                                      'equipe', coalesce((select mv.equipe from mov mv where mv.etapa_id = f.id), 0)),
                      'passadosParaEquipe', coalesce((select p.n from pas p where p.etapa_id = f.id), 0),
                      'entradasPorDia', (select jsonb_agg(jsonb_build_object('dia', to_char(d.dia, 'YYYY-MM-DD'),
                                                                             'valor', coalesce(en.n, 0)) order by d.dia)
                                           from dias d
                                           left join entradas en on en.etapa_id = f.id and en.dia = d.dia))
                    order by f.pos)
               from fe f
               join linhas l on l.id = f.id), '[]'::jsonb))
    into v_res;

  return v_res;
end;
$$;
revoke execute on function public.dashboard_funil(timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.dashboard_funil(timestamptz, timestamptz, timestamptz) to authenticated, service_role;
