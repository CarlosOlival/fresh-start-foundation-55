-- nina_permissao_no_chat_ajustes_3 (parte 3 de 6 do 3º envio da permissão no chat, PR #28): os
-- problemas, o aviso da ligação e o Dashboard antigo. Recria a dashboard_problemas (a rodada
-- administrativa e a que só leu a resposta ao pedido não separam as falhas da IA nem são o corte de
-- onde o problema começa; o pedido fica fora dos envios), a ligacao_avisar_falha (a resposta ao
-- pedido não segura o aviso da ligação não completada) e a dashboard (a RPC antiga por datas: o
-- pedido não é a 1ª resposta ao lead).
-- É a v13 do 3º envio (nina_permissao_no_chat_ajustes, 23/11/2026, aprovada pelo Sol 6.2) em 6
-- partes, cada uma numa mensagem ao agente do Lovable. Os blocos das funções (o comentário, o corpo,
-- o revoke e o grant), o das colunas e o do gatilho são os da v13, byte a byte; só o cabeçalho e a
-- trava são da repartição. O porquê: o comentário de cada função, o docs/spec-ligacao-saida.md
-- (seção 3) e o docs/spec-retornos.md (seção 5).
-- Depende de: nina_permissao_no_chat_ajustes_2 (e das anteriores). Ordem: a 3ª das 6.
-- Com a main (265062e) no ar: as 3 dão o mesmo de antes, salvo uma diferença de propósito (v5): a
-- rodada administrativa do aviso de ligação não completada não separa mais as falhas seguidas da IA
-- em dois problemas.
-- Se parar depois desta: a dashboard_problemas e a dashboard só leem (stable); a
-- ligacao_avisar_falha só muda quando há resposta ao pedido, que a main não grava.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select x.nome, x.h, x.a, x.estado from (select e.nome, md5(p.prosrc) as h,
--   concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
--   p.procost, p.prorows, array_to_string(p.proconfig, ',')) as a, case when p.oid is null then
--   'ausente' when md5(p.prosrc) = e.hp then 'partida' when md5(p.prosrc) = e.he then 'envio'
--   else 'outro' end as estado from (values
--   ('dashboard_problemas', '17aeaac5d3ee7aa392dacadc659093ab', '5d48f71e39b1a8572c32a34efe4a5514'),
--   ('ligacao_avisar_falha', '9d5ac46a6429fd6f011a588cf380d5ab', '919d4c4323201820d557ffc62fdebcd1'),
--   ('dashboard', 'dc4ac0a1b6396da75fa9afb2e679ee30', '93746e0741252bc3df55d91625c43a18'))
--   e(nome, hp, he) left join (pg_catalog.pg_proc p join pg_catalog.pg_namespace n
--   on n.oid = p.pronamespace and n.nspname = 'public') on p.proname = e.nome
--   union all select 'respostas com mensagem', count(*)::text, null, null
--   from public.ligacao_permissoes lp where lp.resposta_mensagem_id is not null
--   ) x order by 1
-- Antes: as 3 'partida', 0 respostas com mensagem; depois: as 3 'envio'. Na coluna a, antes e
-- depois, 't v f u f 100 0 search_path=""' na ligacao_avisar_falha e 't s f u f 100 0
-- search_path=""' nas outras 2.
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
  c_parte   constant integer := 3;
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
      (1, 'marcar_lida', '91dde95e8ab2a20d3c2a1d4954909', '01758e5b0e1d2ea36a953200bb6cec30', 'v', 0),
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
-- dashboard_problemas (texto da base 0008). Acréscimos marcados "novo (permissão no chat, v5)": a
-- rodada administrativa fica fora das falhas da IA (o corte e as seguidas) e o pedido de permissão
-- fica fora dos envios; e "novo (permissão no chat, v6)": a rodada que só leu a resposta ao pedido e
-- terminou sem IA também fica fora das falhas da IA (o corte e as seguidas). Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.dashboard_problemas(p_de timestamptz, p_ate timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_corte timestamptz;
  v_ia jsonb;
  v_envio jsonb;
  v_midia jsonb;
  v_conexao jsonb;
begin
  if not coalesce(public.eh_membro(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  if p_de is null or p_ate is null or p_ate <= p_de or p_ate - p_de > interval '367 days' then
    raise exception using message = 'periodo_invalido', errcode = 'P0001';
  end if;

  -- 1. Falhas da IA. Começa da última rodada concluída antes do período: o que
  --    vem antes dela é outro problema.
  select max(r.terminada_em) into v_corte
    from public.rodadas r
   where r.status = 'concluida' and r.terminada_em < p_de
     -- novo (permissão no chat, v5): sem a rodada administrativa (a que o banco cria
     -- já concluída só para carregar a mensagem de origem 'nina': sem passos, sem
     -- retorno, sem entrada e com a saída; o pedido de permissão, base 0041, e o aviso
     -- de ligação, base 0028): ela não é a IA voltando
     and not (r.passos = 0 and r.retorno_id is null
              and not exists (select 1 from public.mensagens e0
                               where e0.rodada_id = r.id and e0.direcao = 'entrada')
              and exists (select 1 from public.mensagens s0
                           where s0.rodada_id = r.id and s0.direcao = 'saida'))
     -- novo (permissão no chat, v6): sem a rodada que só leu a resposta ao pedido de
     -- permissão e terminou sem IA (sem passos): ela também não é a IA voltando
     and not (r.passos = 0
              and exists (select 1 from public.mensagens e1
                           where e1.rodada_id = r.id and e1.direcao = 'entrada')
              and not exists (select 1 from public.mensagens e2
                               where e2.rodada_id = r.id and e2.direcao = 'entrada'
                                 and e2.tipo <> 'permissao_ligacao'));

  with ev as (
    select r.id, r.conversa_id, (r.status = 'falhou') as falhou, r.motivo, r.terminada_em as t
      from public.rodadas r
     where r.status in ('concluida', 'falhou')
       and r.terminada_em is not null
       and r.terminada_em > coalesce(v_corte, '-infinity'::timestamptz)
       and r.terminada_em < p_ate
       -- novo (permissão no chat, v5): a rodada administrativa não separa as falhas
       and not (r.status = 'concluida' and r.passos = 0 and r.retorno_id is null
                and not exists (select 1 from public.mensagens e0
                                 where e0.rodada_id = r.id and e0.direcao = 'entrada')
                and exists (select 1 from public.mensagens s0
                             where s0.rodada_id = r.id and s0.direcao = 'saida'))
       -- novo (permissão no chat, v6): a rodada que só leu a resposta ao pedido e terminou
       -- sem IA também não separa as falhas
       and not (r.status = 'concluida' and r.passos = 0
                and exists (select 1 from public.mensagens e1
                             where e1.rodada_id = r.id and e1.direcao = 'entrada')
                and not exists (select 1 from public.mensagens e2
                                 where e2.rodada_id = r.id and e2.direcao = 'entrada'
                                   and e2.tipo <> 'permissao_ligacao'))
  ),
  l as (
    select ev.*,
           lag(ev.falhou) over w as falhou_antes,
           lag(ev.motivo) over w as motivo_antes
      from ev
    window w as (order by ev.t, ev.id)
  ),
  g as (
    select l.*,
           sum(case when l.falhou and (l.falhou_antes is distinct from true or l.motivo_antes is distinct from l.motivo)
                    then 1 else 0 end) over (order by l.t, l.id) as grupo
      from l
  ),
  runs as (
    select g.grupo, g.motivo, min(g.t) as inicio, max(g.t) as fim, count(*) as falhas,
           (array_agg(g.id order by g.t, g.id))[1] as primeira
      from g
     where g.falhou
     group by g.grupo, g.motivo
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', 'falha_ia:' || x.primeira::text,
           'tipo', 'falha_ia',
           'quando', x.inicio,
           'fim', x.fim,
           'durMin', round(extract(epoch from (x.fim - x.inicio))::numeric / 60)::bigint,
           'motivo', x.motivo,
           'quantidade', x.falhas,
           'conversasAfetadas', (select count(distinct e.conversa_id)
                                   from public.conversa_eventos e
                                  where e.tipo = 'passou' and e.motivo is not distinct from x.motivo
                                    and e.criado_em >= x.inicio and e.criado_em <= x.fim))), '[]'::jsonb)
    into v_ia
    from runs x
   where x.inicio >= p_de;

  -- 2. Envios que falharam (Ciranda e tela; o celular não passa pelo nosso envio).
  select max(m.momento) into v_corte
    from public.mensagens m
   where m.direcao = 'saida' and m.origem in ('nina', 'humano_tela')
     -- novo (permissão no chat, v5): sem o pedido de permissão para ligar
     and m.tipo <> 'permissao_ligacao'
     and m.status in ('enviada', 'entregue', 'lida') and m.momento < p_de;

  with ev as (
    select x.id, x.conversa_id, x.falhou, x.t
      from (select m.id, m.conversa_id, (m.status = 'falhou') as falhou,
                   case when m.status = 'falhou' then coalesce(m.status_em, m.momento) else m.momento end as t
              from public.mensagens m
             where m.direcao = 'saida' and m.origem in ('nina', 'humano_tela')
               -- novo (permissão no chat, v5): o pedido que a Meta recusa não é falha do envio
               -- (o gatilho mensagens_envio_falhou também o deixa de fora), e o que sai não
               -- separa as falhas
               and m.tipo <> 'permissao_ligacao'
               and m.status in ('enviada', 'entregue', 'lida', 'falhou')) x
     where x.t > coalesce(v_corte, '-infinity'::timestamptz) and x.t < p_ate
  ),
  g as (
    select ev.*, sum(case when ev.falhou then 0 else 1 end) over (order by ev.t, ev.id) as grupo
      from ev
  ),
  runs as (
    select g.grupo, min(g.t) as inicio, max(g.t) as fim, count(*) as n,
           count(distinct g.conversa_id) as conversas,
           (array_agg(g.id order by g.t, g.id))[1] as primeira
      from g
     where g.falhou
     group by g.grupo
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', 'envio:' || x.primeira::text,
           'tipo', 'envio',
           'quando', x.inicio,
           'fim', x.fim,
           'durMin', round(extract(epoch from (x.fim - x.inicio))::numeric / 60)::bigint,
           'motivo', null,
           'quantidade', x.n,
           'conversasAfetadas', x.conversas)), '[]'::jsonb)
    into v_envio
    from runs x
   where x.inicio >= p_de;

  -- 3. Mídias recebidas que não foram copiadas.
  select max(m.momento) into v_corte
    from public.mensagens m
   where m.midia_ref_externa is not null and m.midia_status = 'copiada' and m.momento < p_de;

  with ev as (
    select m.id, m.conversa_id, (m.midia_status = 'falhou') as falhou, m.momento as t
      from public.mensagens m
     where m.midia_ref_externa is not null
       and m.midia_status in ('copiada', 'falhou')
       and m.momento > coalesce(v_corte, '-infinity'::timestamptz) and m.momento < p_ate
  ),
  g as (
    select ev.*, sum(case when ev.falhou then 0 else 1 end) over (order by ev.t, ev.id) as grupo
      from ev
  ),
  runs as (
    select g.grupo, min(g.t) as inicio, max(g.t) as fim, count(*) as n,
           count(distinct g.conversa_id) as conversas,
           (array_agg(g.id order by g.t, g.id))[1] as primeira
      from g
     where g.falhou
     group by g.grupo
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', 'midia:' || x.primeira::text,
           'tipo', 'midia',
           'quando', x.inicio,
           'fim', x.fim,
           'durMin', round(extract(epoch from (x.fim - x.inicio))::numeric / 60)::bigint,
           'motivo', null,
           'quantidade', x.n,
           'conversasAfetadas', x.conversas)), '[]'::jsonb)
    into v_midia
    from runs x
   where x.inicio >= p_de;

  -- 4. Quedas da conexão ativa: de uma ida para desconectada/erro até a volta a conectada.
  with ev as (
    select e.id, e.conexao_id, e.status_para, e.ativa_para, e.criado_em as t,
           sum(case when e.status_para = 'conectada' then 1 else 0 end)
             over (partition by e.conexao_id order by e.criado_em, e.id) as grupo
      from public.conexao_eventos e
     where e.criado_em < p_ate
  ),
  runs as (
    select ev.conexao_id, ev.grupo, min(ev.t) as inicio, count(*) as n,
           (array_agg(ev.id order by ev.t, ev.id))[1] as primeira
      from ev
     where ev.status_para in ('desconectada', 'erro') and ev.ativa_para
     group by ev.conexao_id, ev.grupo
  ),
  com_fim as (
    select x.*,
           (select min(e2.criado_em)
              from public.conexao_eventos e2
             where e2.conexao_id = x.conexao_id and e2.status_para = 'conectada' and e2.criado_em > x.inicio) as fim
      from runs x
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', 'conexao:' || x.primeira::text,
           'tipo', 'conexao',
           'quando', x.inicio,
           'fim', x.fim,
           'durMin', round(extract(epoch from (coalesce(x.fim, now()) - x.inicio))::numeric / 60)::bigint,
           'motivo', null,
           'quantidade', x.n,
           'conversasAfetadas', 0)), '[]'::jsonb)
    into v_conexao
    from com_fim x
   where x.inicio >= p_de;

  return coalesce((
    select jsonb_agg(p.v order by (p.v ->> 'quando')::timestamptz desc, p.v ->> 'id')
      from jsonb_array_elements(v_ia || v_envio || v_midia || v_conexao) as p(v)
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.dashboard_problemas(timestamptz, timestamptz) from public, anon;
grant execute on function public.dashboard_problemas(timestamptz, timestamptz) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- ligacao_avisar_falha (texto da base 0028). Acréscimo marcado "novo (permissão no chat, v5)": a
-- resposta ao pedido de permissão não segura o aviso da ligação não completada. Mesma assinatura e
-- grants.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_avisar_falha(p_ligacao uuid, p_texto text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l       public.ligacoes;
  v_c       public.conversas;
  v_texto   text := btrim(coalesce(p_texto, ''));
  v_conexao uuid;
  v_rod     uuid;
  v_id      uuid;
begin
  if v_texto = '' or char_length(v_texto) > 500 then
    raise exception using message = 'texto_invalido', errcode = 'P0001';
  end if;

  select * into v_l from public.ligacoes l where l.id = p_ligacao;
  if not found or v_l.direcao <> 'entrada' or v_l.status <> 'nao_completada'
     or v_l.aviso_falha_em is not null
     or v_l.conversa_id is null then
    return null;
  end if;

  -- trava a conversa: duas falhas ao mesmo tempo não avisam duas vezes
  select * into v_c from public.conversas c where c.id = v_l.conversa_id for update;
  if not found or v_c.modo <> 'nina' then
    return null;
  end if;

  if v_l.iniciada_em < now() - interval '2 hours' then
    return null;
  end if;
  if exists (select 1 from public.ligacoes l2
              where l2.conversa_id = v_c.id and l2.id <> v_l.id
                and l2.iniciada_em > v_l.iniciada_em) then
    return null;
  end if;
  if exists (select 1 from public.ligacoes l2
              where l2.conversa_id = v_c.id
                and l2.aviso_falha_em > now() - interval '10 minutes') then
    return null;
  end if;
  -- novo (permissão no chat, v5): a resposta ao pedido de permissão para ligar não é o lead
  -- escrevendo (a Ciranda não responde a ela: com ela, o lead ficava sem o aviso e sem resposta)
  if exists (select 1 from public.mensagens m
              where m.conversa_id = v_c.id and m.direcao = 'entrada' and m.tipo <> 'ligacao'
                and m.tipo <> 'permissao_ligacao'
                and m.momento > v_l.iniciada_em) then
    return null;
  end if;

  select cx.id into v_conexao from public.conexoes cx where cx.ativa limit 1;
  v_conexao := coalesce(v_conexao, v_c.conexao_id);

  begin
    -- a rodada só dá a rodada que a mensagem da Ciranda exige; nada a rodar
    insert into public.rodadas (conversa_id, status, contexto_versao_id, provedor, modelo,
                                passos, tentativa, passou_humano, iniciada_em, terminada_em)
    values (v_c.id, 'concluida', (select max(cv.id) from public.contexto_versoes cv), null, null,
            0, 1, false, now(), now())
    returning id into v_rod;

    insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto,
                                  status, ordem, enviar_apos, rodada_id, momento)
    values (v_c.id, v_conexao, 'saida', 'nina', 'texto', v_texto,
            'na_fila', 1, now(), v_rod, now())
    returning id into v_id;
  exception when sqlstate 'P0001' then
    -- sem conexão ativa ou janela fechada: a rodada e a mensagem saem juntas, nada fica
    return null;
  end;

  update public.ligacoes set aviso_falha_em = now() where id = v_l.id;
  return v_id;
end;
$$;

revoke execute on function public.ligacao_avisar_falha(uuid, text) from public, anon, authenticated;
grant execute on function public.ligacao_avisar_falha(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- dashboard (texto da base 0002: a RPC antiga do Dashboard, por datas; a tela de hoje usa a
-- dashboard_periodo, mas ela continua executável por quem é membro). Acréscimo marcado "novo
-- (permissão no chat, v6)": o pedido de permissão para ligar não é a 1ª resposta ao lead (a
-- mediana_primeira_resposta_s). Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.dashboard(p_inicio date, p_fim date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin boolean;
  v_de timestamptz;
  v_ate timestamptz;
  v_custo numeric;
  v_sem_preco bigint;
  v_res jsonb;
begin
  if not coalesce(public.eh_membro(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;

  v_admin := coalesce(public.eh_admin(), false);

  -- Meia-noite de São Paulo do primeiro dia e do dia seguinte ao último.
  v_de  := p_inicio::timestamp at time zone 'America/Sao_Paulo';
  v_ate := (p_fim + 1)::timestamp at time zone 'America/Sao_Paulo';

  with coorte as (
    select c.id, c.etapa_id, c.primeira_mensagem_em
    from public.contatos c
    where c.primeira_mensagem_em >= v_de
      and c.primeira_mensagem_em <  v_ate
  ),
  -- Etapas por onde cada contato da coorte passou: destino e origem do histórico
  -- e a etapa atual (a atual entra para não depender só do histórico).
  passagens as (
    select h.contato_id, h.para_etapa_id as etapa_id
    from public.contato_etapa_historico h
    join coorte k on k.id = h.contato_id
    where h.para_etapa_id is not null
    union
    select h.contato_id, h.de_etapa_id
    from public.contato_etapa_historico h
    join coorte k on k.id = h.contato_id
    where h.de_etapa_id is not null
    union
    select k.id, k.etapa_id
    from coorte k
    where k.etapa_id is not null
  ),
  resumo as (
    select p.contato_id,
           max(e.ordem) filter (where e.tipo <> 'perdido') as max_ordem_nao_perdida,
           array_agg(p.etapa_id) as etapas
    from passagens p
    join public.etapas e on e.id = p.etapa_id
    group by p.contato_id
  ),
  funil as (
    select e.id, e.nome, e.ordem, e.tipo,
           count(r.contato_id) as chegaram
    from public.etapas e
    left join resumo r
      on r.max_ordem_nao_perdida > e.ordem
      or e.id = any (r.etapas)
    where not e.arquivada
    group by e.id, e.nome, e.ordem, e.tipo
  ),
  primeiras_respostas as (
    select k.id,
           extract(epoch from (min(m.momento) - k.primeira_mensagem_em)) as segundos
    from coorte k
    join public.conversas cv on cv.contato_id = k.id
    join public.mensagens m on m.conversa_id = cv.id
    where m.direcao = 'saida'
      -- novo (permissão no chat, v6): o pedido de permissão para ligar não é resposta
      and m.tipo <> 'permissao_ligacao'
      and m.status in ('enviada', 'entregue', 'lida')
      and m.momento >= k.primeira_mensagem_em
    group by k.id, k.primeira_mensagem_em
  )
  select jsonb_build_object(
    'leads_novos', (select count(*) from coorte),
    'funil', coalesce(
      (select jsonb_agg(
                jsonb_build_object(
                  'etapa_id', f.id,
                  'nome', f.nome,
                  'ordem', f.ordem,
                  'tipo', f.tipo,
                  'chegaram', f.chegaram
                )
                order by f.ordem, f.nome, f.id
              )
       from funil f),
      '[]'::jsonb),
    'ganhos', (select count(*)
               from coorte k
               join public.etapas e on e.id = k.etapa_id
               where e.tipo = 'ganho'),
    'perdidos', (select count(*)
                 from coorte k
                 join public.etapas e on e.id = k.etapa_id
                 where e.tipo = 'perdido'),
    'mediana_primeira_resposta_s', (select (percentile_cont(0.5) within group (order by pr.segundos))::numeric
                                    from primeiras_respostas pr),
    'passados_para_humano', (select count(*)
                             from coorte k
                             where exists (
                               select 1
                               from public.conversas cv
                               join public.rodadas r on r.conversa_id = cv.id
                               where cv.contato_id = k.id
                                 and r.passou_humano
                             )),
    'aguardando_agora', (select count(*)
                         from public.conversas cv
                         where cv.aguardando_humano_desde is not null)
  )
  into v_res;

  if v_admin then
    select coalesce(sum(ch.custo_usd), 0),
           count(*) filter (where ch.custo_origem = 'sem_preco')
    into v_custo, v_sem_preco
    from public.ia_chamadas ch
    where ch.criado_em >= v_de
      and ch.criado_em <  v_ate;

    v_res := v_res || jsonb_build_object('custo_usd', v_custo, 'chamadas_sem_preco', v_sem_preco);
  else
    v_res := v_res || jsonb_build_object('custo_usd', null, 'chamadas_sem_preco', null);
  end if;

  return v_res;
end;
$$;

revoke execute on function public.dashboard(date, date) from public, anon;
grant execute on function public.dashboard(date, date) to authenticated, service_role;
