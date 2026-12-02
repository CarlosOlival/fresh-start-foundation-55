-- nina_permissao_no_chat_ajustes_4 (parte 4 de 6 do 3º envio da permissão no chat, PR #28): o
-- motor. Recria a pegar_rodadas e a pegar_rodadas_com_retornos (a rodada administrativa não zera a
-- tentativa; no levar junto, a resposta ao pedido não é fala do lead), a relogio_retornos (a rodada
-- administrativa não é a pilha andando; v13: acorda o worker por evento do webhook pronto, pela
-- regra da pegar_eventos_pendentes).
-- É a v13 do 3º envio (nina_permissao_no_chat_ajustes, 23/11/2026, aprovada pelo Sol 6.2) em 6
-- partes, cada uma numa mensagem ao agente do Lovable. Os blocos das funções (o comentário, o corpo,
-- o revoke e o grant), o das colunas e o do gatilho são os da v13, byte a byte; só o cabeçalho e a
-- trava são da repartição. O porquê: o comentário de cada função, o docs/spec-ligacao-saida.md
-- (seção 3) e o docs/spec-retornos.md (seção 5).
-- Depende de: nina_permissao_no_chat_ajustes_3 (e das anteriores). Ordem: a 4ª das 6.
-- Com a main (265062e) no ar, as diferenças de propósito da v13: a rodada administrativa do aviso
-- de ligação não completada (base 0028) deixa de zerar a tentativa e de contar como a pilha
-- andando; e o relógio nina-retornos (só com motor.relogio_versao >= 1) acorda o worker por evento
-- do webhook pronto sem worker (no máximo 5 toques por evento: cada um gasta uma tentativa).
-- Se parar depois desta: as duas que pegam rodadas entram juntas (a pegar_rodadas_com_retornos
-- chama a pegar_rodadas, e as duas contam a tentativa igual).
-- A volta atrás pesada dos retornos (src/test/banco/nina_retornos_desfazer.sql) troca a
-- pegar_rodadas_com_retornos e a relogio_retornos; no refazer, reaplicar esta parte depois do
-- nina_retornos_funcoes e do nina_retornos_rodada.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select x.nome, x.h, x.a, x.estado from (select e.nome, md5(p.prosrc) as h,
--   concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
--   p.procost, p.prorows, array_to_string(p.proconfig, ',')) as a, case when p.oid is null then
--   'ausente' when md5(p.prosrc) = e.hp then 'partida' when md5(p.prosrc) = e.he then 'envio'
--   else 'outro' end as estado from (values
--   ('pegar_rodadas', 'fe19879f5479cf862bb5f65210441d22', 'f93404234203e3c47913c9a3cfc6bc18'),
--   ('pegar_rodadas_com_retornos', '8184e62b6caeb3712b13fbdc4adcd32b', '81d524c15d0ce27d1eb4cc0594c18d3f'),
--   ('relogio_retornos', '5756a38970d8f858e232b305c054939a', 'f83b6c2e61e84584f47a3d8d769c74a6'))
--   e(nome, hp, he) left join (pg_catalog.pg_proc p join pg_catalog.pg_namespace n
--   on n.oid = p.pronamespace and n.nspname = 'public') on p.proname = e.nome
--   union all select 'respostas com mensagem', count(*)::text, null, null
--   from public.ligacao_permissoes lp where lp.resposta_mensagem_id is not null
--   union all select 'eventos não processados', count(*)::text, count(*) filter (where e.tentativas
--   < 5 and e.recebido_em < now() - interval '30 seconds' and (e.pego_em is null or e.pego_em < now()
--   - interval '2 minutes'))::text, null from public.eventos_webhook e where e.processado_em is null
--   ) x order by 1
-- Antes: as 3 'partida', 0 respostas com mensagem; depois: as 3 'envio'. Na coluna a, antes e
-- depois, 't v f u f 100 1000 search_path=""' nas duas que pegam rodadas e 't v f u f 100 0
-- search_path=""' na relogio_retornos. Em "eventos não processados", o h é quantos estão sem processar e o a,
-- quantos estão prontos para o worker (o relógio o acorda por eles no minuto seguinte): não
-- impedem o envio, mas um número alto pede para olhar antes o que são.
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
  c_parte   constant integer := 4;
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
-- pegar_rodadas (texto da base 0031). Acréscimo marcado "novo (permissão no chat, v3)": a
-- tentativa conta as falhas desde a última rodada concluída que não é administrativa (antes, o
-- pedido de permissão entre duas falhas zerava a conta). Mesma assinatura e grants.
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
begin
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
-- pegar_rodadas_com_retornos (texto da base 0044). Acréscimos marcados "novo (permissão no chat, v3)":
-- a tentativa da rodada pura, a mesma regra da pegar_rodadas; e "novo (permissão no chat, v4)": o
-- levar junto não conta a resposta ao pedido como fala do lead. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.pegar_rodadas_com_retornos(p_limite integer, p_limite_puras integer)
returns setof public.rodadas
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids    uuid[];
  v_novas  uuid[] := '{}'::uuid[];
  v_resto  integer;
  v_ctx    bigint;
  v_prov   public.ia_provedor;
  v_modelo text;
begin
  -- 1. faixa 0
  select coalesce(array_agg(r.id), '{}'::uuid[]) into v_ids from public.pegar_rodadas(p_limite) r;

  -- os retornos desligados: sem o relógio da versão 1 (nina_retornos_relogio) ou sem o gatilho das
  -- bolhas (nina_retornos_rodada), só a faixa 0
  if not public.retornos_ligados() then
    return query
      select r.* from public.rodadas r where r.id = any (v_ids) order by r.criado_em, r.id;
    return;
  end if;

  -- 2. varredura curta (antes do levar junto)
  begin
    perform public.retornos_varrer(50);
  exception when others then
    raise warning 'retornos_varrer_falhou: %', sqlerrm;
  end;

  -- 3. levar junto
  if cardinality(v_ids) > 0 then
    begin
      with par as (
        select rd.id as rodada_id, rt.id as retorno_id
          from public.rodadas rd
          join public.retornos rt on rt.conversa_id = rd.conversa_id
         where rd.id = any (v_ids)
           and rt.tipo = 'retorno' and rt.status = 'pendente'
           and (rt.vence_em <= now()
                or (rt.vence_em <= now() + interval '10 minutes'
                    and rt.marcado_em <= rt.vence_em - interval '30 minutes'))
           and rt.expira_em > now()
           -- novo (permissão no chat, v4): a fala do lead sem a resposta ao pedido de permissão
           -- para ligar (a regra da rodada_tem_fala_do_lead, base 0043, sem ela). A rodada que só
           -- lê a resposta (a retomada da fala que ficou sem resposta, quando a equipe devolve a
           -- conversa) não leva o retorno vencido, que sai depois pela faixa 1: com ele, o servidor
           -- concluía a rodada sem IA, a fala ficava sem resposta e a conversa desarmada. A
           -- rodada_tem_fala_do_lead não muda (nas outras regras, a resposta acaba o silêncio)
           and exists (select 1 from public.mensagens m
                        where m.rodada_id = rd.id
                          and m.direcao = 'entrada'
                          and m.tipo <> 'permissao_ligacao'
                          and (m.tipo <> 'ligacao'
                               or exists (select 1 from public.ligacoes l
                                           where l.mensagem_id = m.id and l.status = 'concluida')))
           and public.whatsapp_conectado_desde() is not null
           and not exists (select 1 from public.retornos o
                            where o.conversa_id = rd.conversa_id and o.status = 'em_rodada')
           for update of rt skip locked
      ), marca as (
        update public.retornos rt
           set status = 'em_rodada', rodada_id = p.rodada_id,
               tentativas = least(rt.tentativas + 1, 50), tentar_apos = null
          from par p
         where rt.id = p.retorno_id
        returning rt.id, p.rodada_id
      )
      update public.rodadas rd
         set retorno_id = m.id
        from marca m
       where rd.id = m.rodada_id;
    exception when others then
      raise warning 'retornos_levar_junto_falhou: %', sqlerrm;
    end;
  end if;

  -- 4. faixas 1 e 2
  begin
    v_resto := least(greatest(coalesce(p_limite, 0), 0) - cardinality(v_ids),
                     greatest(coalesce(p_limite_puras, 0), 0));
    if v_resto > 0 then
      select max(cv.id) into v_ctx from public.contexto_versoes cv;
      select k.provedor, k.modelo into v_prov, v_modelo
        from public.ia_chaves k where k.finalidade = 'resposta';

      with alvo as (
        select rt.id as retorno_id, c.id as conversa_id
          from public.retornos rt
          join public.conversas c on c.id = rt.conversa_id
         where rt.id in (select p.retorno_id from public.retornos_prontos() p
                          where p.pronto_em <= now())
           and rt.status = 'pendente' and c.modo = 'nina' and c.responder_apos is null
         order by case rt.tipo when 'retorno' then 1 else 2 end, rt.vence_em, c.id
         limit v_resto
           for update of c, rt skip locked
      ), nova as (
        insert into public.rodadas (conversa_id, status, contexto_versao_id, provedor, modelo,
                                    passos, tentativa, passou_humano, iniciada_em, retorno_id)
        select a.conversa_id, 'rodando', v_ctx, v_prov, v_modelo, 0,
               1 + (select count(*) from public.rodadas f
                    where f.conversa_id = a.conversa_id and f.status = 'falhou'
                      and f.criado_em > greatest(
                            coalesce((select max(k.criado_em) from public.rodadas k
                                      where k.conversa_id = a.conversa_id and k.status = 'concluida'
                                        -- novo (permissão no chat, v3): sem a rodada
                                        -- administrativa (sem passos, sem retorno e sem
                                        -- entrada do lead: o pedido de permissão, base
                                        -- 0041, e o aviso de ligação, base 0028)
                                        and (k.passos > 0 or k.retorno_id is not null
                                             or exists (select 1 from public.mensagens e0
                                                         where e0.rodada_id = k.id
                                                           and e0.direcao = 'entrada'))),
                                     '-infinity'::timestamptz),
                            coalesce((select cv.devolvida_em from public.conversas cv
                                      where cv.id = a.conversa_id),
                                     '-infinity'::timestamptz))),
               false, now(), a.retorno_id
          from alvo a
        on conflict (conversa_id) where status = 'rodando' do nothing
        returning id, retorno_id
      ), marca as (
        update public.retornos rt
           set status = 'em_rodada', rodada_id = n.id,
               tentativas = least(rt.tentativas + 1, 50), tentar_apos = null
          from nova n
         where rt.id = n.retorno_id
        returning rt.id
      )
      select coalesce(array_agg(n.id), '{}'::uuid[]) into v_novas from nova n;
    end if;
  exception when others then
    raise warning 'retornos_faixas_falhou: %', sqlerrm;
    v_novas := '{}'::uuid[];
  end;

  return query
    select r.* from public.rodadas r where r.id = any (v_ids || v_novas) order by r.criado_em, r.id;
end;
$$;
revoke execute on function public.pegar_rodadas_com_retornos(integer, integer) from public, anon, authenticated;
grant execute on function public.pegar_rodadas_com_retornos(integer, integer) to service_role;

-- ---------------------------------------------------------------------
-- relogio_retornos (texto da base 0044). Acréscimo marcado "novo (permissão no chat, v3)": a rodada
-- administrativa terminada há menos de 3 min não é a pilha andando (antes, o pedido de permissão
-- acordava o worker para um retorno pronto havia mais de 10 min). E o marcado "novo (permissão no
-- chat, v13)": o toque pelo evento do webhook pronto para o worker (a resposta e o status do
-- pedido que a ligacao_permissao_confirmar devolve à fila não ficam parados sem outro
-- acontecimento). Mesma assinatura e grants. O job nina-retornos que a chama a cada minuto só
-- existe com motor.relogio_versao >= 1 (a preparar_copia da base 0047): na Ciranda nova e nas cópias
-- preparadas.
-- ---------------------------------------------------------------------
create or replace function public.relogio_retornos()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_algum   boolean;
  v_recente boolean;
  v_preso   boolean;
  v_visto   timestamptz;
  v_andando boolean;
begin
  begin
    perform public.retornos_varrer(500);
  exception when others then
    raise warning 'retornos_varrer_falhou: %', sqlerrm;
  end;

  begin
    select count(*) > 0, coalesce(bool_or(p.pronto_em > now() - interval '10 minutes'), false)
      into v_algum, v_recente
      from public.retornos_prontos() p
     where p.pronto_em <= now();
    -- desligados, a irmã não pega o item pronto: o toque seria à toa (o preso, abaixo, continua)
    v_algum := v_algum and public.retornos_ligados();
    v_preso := exists (
                 select 1 from public.rodadas r
                  where r.status = 'rodando' and r.retorno_id is not null
                    and r.iniciada_em < now() - interval '5 minutes')
            or (public.whatsapp_conectado_desde() is not null
                and exists (
                  select 1 from public.retornos rt
                    join public.mensagens m on m.rodada_id = rt.rodada_id
                   where rt.status = 'saindo' and rt.expira_em > now()
                     and m.direcao = 'saida' and m.origem = 'nina'
                     and ((m.status = 'na_fila'
                           and coalesce(m.enviar_apos, m.criado_em) < now() - interval '1 minute')
                          or (m.status = 'enviando'
                              and coalesce(m.status_em, m.criado_em) < now() - interval '2 minutes'))));
    select cf.worker_visto_em into v_visto from public.configuracao cf where cf.id = 1;
    -- a pilha está andando: uma rodada qualquer (de retorno, de lembrete ou de resposta ao lead)
    -- terminou há menos de 3 min, concluída ou com falha (usa o índice rodadas_terminada)
    v_andando := v_algum and not v_recente and exists (
                   select 1 from public.rodadas r
                    where r.status in ('concluida', 'falhou')
                      and r.terminada_em > now() - interval '3 minutes'
                      -- novo (permissão no chat, v3): sem a rodada
                      -- administrativa (sem passos, sem retorno e sem
                      -- entrada do lead: o pedido de permissão, base
                      -- 0041, e o aviso de ligação, base 0028)
                      and (r.status = 'falhou' or r.passos > 0 or r.retorno_id is not null
                           or exists (select 1 from public.mensagens e0
                                       where e0.rodada_id = r.id
                                         and e0.direcao = 'entrada')));
    if v_preso
       or (v_algum and (((v_recente or v_andando) and public.retornos_no_ar())
                        or coalesce(v_visto, '-infinity'::timestamptz) < now() - interval '10 minutes')) then
      perform public.acordar_motor(false);
    end if;
  exception when others then
    raise warning 'relogio_retornos_toque_falhou: %', sqlerrm;
  end;

  -- novo (permissão no chat, v13; 11ª reconferência do Sol 6.2): o evento do webhook pronto para o
  -- worker, pela regra da pegar_eventos_pendentes (base 0020): não processado, com menos de 5
  -- tentativas, recebido há mais de 30 s e sem a trava de 2 min. A ligacao_permissao_confirmar
  -- devolve à fila a resposta e o status do pedido que chegaram antes dela, e o toque dela podia não
  -- chegar ao worker (falhou, ou um toque recente cuja chamada não os viu): sem outro
  -- acontecimento, o evento ficava parado até a limpeza de 30 dias. Num bloco à parte: um defeito
  -- nos retornos não segura este toque, e o toque de cima, se saiu, faz este dar 'recente' (o
  -- tocado_em desta transação). Pela acordar_motor(false): com o worker visto ou tocado há menos de
  -- 40 s, não toca (a chamada em curso termina com a leitura das pendências, que vê o evento
  -- vencido e pede a próxima). O esgotado (5 tentativas) e o preso na trava não contam, e o worker
  -- pega todo evento pronto na 1ª passada de cada chamada, gastando uma tentativa: o mesmo evento
  -- acorda o worker no máximo 5 vezes. A busca é pelo índice eventos_webhook_pendentes (recebido_em,
  -- só os não processados), que guarda os esgotados até a limpeza de 30 dias
  begin
    if exists (select 1 from public.eventos_webhook e
                where e.processado_em is null
                  and e.recebido_em < now() - interval '30 seconds'
                  and e.tentativas < 5
                  and (e.pego_em is null or e.pego_em < now() - interval '2 minutes')) then
      perform public.acordar_motor(false);
    end if;
  exception when others then
    raise warning 'relogio_eventos_toque_falhou: %', sqlerrm;
  end;
end;
$$;
revoke execute on function public.relogio_retornos() from public, anon, authenticated, service_role;
