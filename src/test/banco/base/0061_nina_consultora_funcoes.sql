-- nina_consultora_funcoes (envio 3 de 3 da Ciranda consultora, 27/11/2026; docs/spec-consultora.md,
-- seções 6 e 9). O teto diário das perguntas livres à consultora, reservado antes de chamar o
-- provedor e à prova de chamadas ao mesmo tempo, o registro do custo real no tipo 'consultora' e o
-- Dashboard com esse tipo numa linha própria:
--   1. consultora_teto_diario(): o teto por instalação, 50 perguntas por dia (São Paulo). Mudar o
--      número = recriar esta função numa migration nova. Só as funções abaixo chamam.
--   2. consultora_reservar(p_membro) (servidor): com uma trava única da instalação (advisory lock da
--      transação), confere que o membro está ativo, que ele não tem outra pergunta no ar (reservada
--      e dentro do prazo, 2 min) e que o dia ainda tem vaga; então grava a reserva e devolve o id, o
--      prazo e quantas restam. O relógio (clock_timestamp), o dia em São Paulo e o prazo são lidos
--      DEPOIS de pegar a trava: uma reserva que esperou outra não nasce vencida nem conta no dia
--      anterior. Recusa sem gravar: 'ocupada' (com o prazo da que está no ar) ou 'teto' (com a hora
--      em que o dia vira). Toda reserva conta no dia, respondida ou não.
--   3. consultora_registrar(p_pergunta, p_resultado, p_chamadas) (servidor): trava a reserva e, se
--      ela ainda está 'reservada', grava as chamadas em ia_chamadas com tipo 'consultora' (sem
--      rodada nem conversa; o tipo, a rodada, a conversa e o carimbo não vêm de quem chama) e fecha
--      a reserva como 'respondida' ou 'falhou', com o uso somado. Aceita depois do prazo (o custo
--      aconteceu; volta atrasada = true, pelo relógio depois de travar a reserva). A 2ª chamada para
--      a mesma reserva não grava nada (repetida).
--   4. consultora_uso(p_membro) (servidor): o teto, as perguntas do dia, as que restam, até quando o
--      membro está com uma pergunta no ar e a hora em que o dia vira. Só lê.
--   5. dashboard_custo recriada (texto da base 0049): porTipo ganha 'consultora', para o total e o
--      detalhe por tipo baterem. O custo por conversa (porConversaUsd) e o fora da coorte
--      (foraDaCoorteUsd) continuam só com a resposta: a consultora não os infla. O resto é igual.
-- Depende de: nina_consultora_enums e nina_consultora_tabela (a trava confere). Ordem: o 3º dos 3.
-- Com o código de hoje no ar, nada muda: ninguém chama as funções novas, e a dashboard_custo dá o
-- mesmo de antes com 'consultora': 0 a mais em porTipo (a tela de hoje ignora a chave nova).
-- O types.ts ganha as 4 funções.
-- Nada é semeado, sem tempo real, sem gatilho em auth.users e sem cron: a preparar_copia() não
-- muda. Só acrescenta (a recriada mantém a assinatura, o resultado, o security definer, o stable,
-- o search_path vazio e os grants). Pode rodar duas vezes. Sem BEGIN/COMMIT.
-- Parte do texto da base 0049 (dashboard_custo): se outra entrega recriou a função, a trava recusa
-- (funcao_mudou_antes_da_consultora). Antes e depois de aplicar, conferir em produção, por SELECT
-- puro (uma instrução):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado, concat_ws(' ', p.prosecdef,
--   p.provolatile, p.proisstrict, p.proparallel, p.proleakproof, p.procost, p.prorows,
--   array_to_string(p.proconfig, ',')) as a from (values
--   ('dashboard_custo(timestamptz,timestamptz)', 'a3489e39ac92f525f54e1aecc6d54c8f', 'e75d1d61a7f23e5b84b8a48c51c09173'),
--   ('consultora_teto_diario()', null, '09657a2d7ddcb4b30daf1b82c8f97eed'),
--   ('consultora_reservar(uuid)', null, '77d415d6eca75342cfd2e831505da68d'),
--   ('consultora_registrar(uuid,text,jsonb)', null, 'c576cdc16036f2faf9d533d1f0121e6c'),
--   ('consultora_uso(uuid)', null, '626853baeb5e9248252473a6980ab246')) e(nome, hp, he)
--   left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome) order by 1
-- Antes: a dashboard_custo 'partida' e as 4 novas 'ausente'. Depois: as 5 'envio'. Na coluna a,
-- depois: 't s f u f 100 0 search_path=""' na dashboard_custo e na consultora_uso, 't v f u f 100 0
-- search_path=""' na consultora_reservar e na consultora_registrar, e 'f i f u f 100 0
-- search_path=""' na consultora_teto_diario. Se o agente do Lovable reformatar um corpo, sai
-- 'outro': comparar o arquivo de drizzle/ com este e só seguir se a diferença for de forma.

-- ---------------------------------------------------------------------
-- Trava: sem o nina_consultora_enums ou sem o nina_consultora_tabela, este envio para aqui. Depois,
-- também para se a dashboard_custo não tiver nem o texto da base 0049 nem o deste envio, se uma das
-- funções novas já existir com outro texto, ou se uma delas tiver outros atributos de execução:
-- foram recriadas por outra entrega, e este envio desfaria a mudança dela. Nada muda antes dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if not exists (select 1 from pg_catalog.pg_enum e
                  where e.enumtypid = to_regtype('public.chamada_tipo')
                    and e.enumlabel = 'consultora') then
    raise exception using message = 'falta_nina_consultora_enums',
      hint = 'Aplique antes o nina_consultora_enums: alter type public.chamada_tipo add value if not exists ''consultora''.';
  end if;
  if to_regclass('public.consultora_perguntas') is null
     or (select count(*) from information_schema.columns c
          where c.table_schema = 'public' and c.table_name = 'consultora_perguntas'
            and c.column_name in ('id', 'membro_id', 'dia', 'status', 'reservada_em', 'prazo_em',
                                  'registrada_em', 'passos', 'tokens_entrada', 'tokens_saida')) < 10 then
    raise exception using message = 'falta_nina_consultora_tabela',
      hint = 'Aplique antes o nina_consultora_tabela: a tabela public.consultora_perguntas com as 10 colunas.';
  end if;
  -- o texto em vigor: o de partida (a recriada, base 0049) ou o deste envio, aplicado de novo; e os
  -- atributos de execução de cada uma
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('dashboard_custo(timestamptz,timestamptz)', 'a3489e39ac92f525f54e1aecc6d54c8f', 'e75d1d61a7f23e5b84b8a48c51c09173', 't s f u f 100 0 search_path=""'),
      ('consultora_teto_diario()', null, '09657a2d7ddcb4b30daf1b82c8f97eed', 'f i f u f 100 0 search_path=""'),
      ('consultora_reservar(uuid)', null, '77d415d6eca75342cfd2e831505da68d', 't v f u f 100 0 search_path=""'),
      ('consultora_registrar(uuid,text,jsonb)', null, 'c576cdc16036f2faf9d533d1f0121e6c', 't v f u f 100 0 search_path=""'),
      ('consultora_uso(uuid)', null, '626853baeb5e9248252473a6980ab246', 't s f u f 100 0 search_path=""')
    ) e(nome, h_partida, h_envio, atributos)
    left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where (p.oid is null and e.h_partida is not null)
      or (p.oid is not null
          and ((md5(p.prosrc) is distinct from e.h_partida and md5(p.prosrc) is distinct from e.h_envio)
               or concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
                            p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ','))
                  is distinct from e.atributos));
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_da_consultora',
      hint = 'Recriadas ou alteradas por outra entrega depois do texto de partida deste envio, no corpo ou nos atributos (ou sem a função): ' || v_mudou
             || '. Refaça este envio a partir do texto e dos atributos em vigor de cada uma (CLAUDE.md, item 12) e troque os hashes e os atributos da lista.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. O teto diário (por instalação)
-- ---------------------------------------------------------------------
-- 50 perguntas livres por dia (São Paulo), somando todos os membros. As sugestões rápidas do painel
-- não contam: elas não chamam a IA. Só as funções da consultora chamam (elas são do dono).
create or replace function public.consultora_teto_diario()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 50
$$;
revoke execute on function public.consultora_teto_diario() from public, anon, authenticated, service_role;
-- GRANT explícito (regra do agente do Lovable): só o postgres, dono das funções que a chamam.
grant execute on function public.consultora_teto_diario() to postgres;

-- ---------------------------------------------------------------------
-- 2. A reserva (servidor), antes de chamar o provedor
-- ---------------------------------------------------------------------
-- O servidor confere o login da pessoa e passa o id do membro dela. A trava é uma só para a
-- instalação inteira (pg_advisory_xact_lock, solta no fim da transação): duas reservas ao mesmo
-- tempo não leem a mesma contagem, então o dia nunca passa do teto, e o membro nunca fica com duas
-- perguntas no ar. A hora da reserva, o dia e o prazo saem do clock_timestamp() lido depois da
-- trava, nunca do now() (o começo da transação, de antes da espera). Devolve:
--   {ok: true, pergunta, prazo, teto, usadas (com esta), restantes};
--   {ok: false, motivo: 'ocupada', prazo}: o membro já tem uma pergunta reservada dentro do prazo;
--   {ok: false, motivo: 'teto', teto, usadas, voltaEm}: o dia acabou as vagas (voltaEm = 00:00 de
--   amanhã em São Paulo).
-- Membro nulo, inexistente ou inativo: sem_acesso (lançado, nada gravado).
create or replace function public.consultora_reservar(p_membro uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teto   integer := public.consultora_teto_diario();
  v_agora  timestamptz;
  v_dia    date;
  v_usadas integer;
  v_prazo  timestamptz;
  v_id     uuid;
begin
  if p_membro is null
     or not exists (select 1 from public.membros m where m.id = p_membro and m.ativo) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;

  -- uma reserva por vez na instalação: a contagem e a gravação abaixo não se cruzam com as de outra
  -- chamada, que espera aqui e depois lê o que esta gravou
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('public.consultora_perguntas', 0));

  -- o relógio só depois da trava (o now() é o começo da transação, de antes da espera): a reserva
  -- que esperou outra nasce com o prazo inteiro e no dia em que foi gravada
  v_agora := pg_catalog.clock_timestamp();
  v_dia := (v_agora at time zone 'America/Sao_Paulo')::date;

  -- o membro já tem uma pergunta no ar: espera ela (ou o prazo dela)
  select max(p.prazo_em) into v_prazo
    from public.consultora_perguntas p
   where p.membro_id = p_membro and p.status = 'reservada' and p.prazo_em > v_agora;
  if v_prazo is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ocupada', 'prazo', v_prazo);
  end if;

  select count(*) into v_usadas from public.consultora_perguntas p where p.dia = v_dia;
  if v_usadas >= v_teto then
    return jsonb_build_object('ok', false, 'motivo', 'teto', 'teto', v_teto, 'usadas', v_usadas,
                              'voltaEm', ((v_dia + 1)::timestamp at time zone 'America/Sao_Paulo'));
  end if;

  insert into public.consultora_perguntas (membro_id, dia, reservada_em, prazo_em)
  values (p_membro, v_dia, v_agora, v_agora + interval '2 minutes')
  returning id, prazo_em into v_id, v_prazo;

  return jsonb_build_object('ok', true, 'pergunta', v_id, 'prazo', v_prazo, 'teto', v_teto,
                            'usadas', v_usadas + 1, 'restantes', v_teto - v_usadas - 1);
end;
$$;
revoke execute on function public.consultora_reservar(uuid) from public, anon, authenticated;
grant execute on function public.consultora_reservar(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 3. O registro (servidor), depois da resposta ou da falha
-- ---------------------------------------------------------------------
-- p_resultado: 'respondida' (com ao menos uma chamada) ou 'falhou' (com as chamadas que chegaram a
-- acontecer, ou nenhuma). p_chamadas: até 8 objetos, um por passo, com os campos de ia_chamadas
-- que o servidor calcula (provedor, modelo, passo, tokens_*, custo_usd, custo_origem, preco_id,
-- request_id e uso_bruto); os outros campos do objeto são ignorados. O check de ia_chamadas
-- (custo nulo se e só se sem_preco) vale aqui também. Devolve:
--   {ok: true, repetida: false, status, chamadas, atrasada}: gravou agora (atrasada = depois do prazo);
--   {ok: true, repetida: true, status}: a reserva já estava registrada; nada gravado.
-- Lança: parametro_invalido (22023; o detalhe diz o parâmetro) e nao_encontrada. Num erro, nada
-- fica gravado (nem as chamadas nem o fechamento da reserva).
create or replace function public.consultora_registrar(p_pergunta uuid, p_resultado text, p_chamadas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status  text;
  v_prazo   timestamptz;
  v_n       integer;
  v_entrada bigint;
  v_saida   bigint;
begin
  if p_resultado is null or p_resultado not in ('respondida', 'falhou') then
    raise exception using message = 'parametro_invalido', errcode = '22023', detail = 'p_resultado';
  end if;
  if p_chamadas is null
     or jsonb_typeof(p_chamadas) <> 'array'
     or jsonb_array_length(p_chamadas) > 8
     or (p_resultado = 'respondida' and jsonb_array_length(p_chamadas) = 0)
     or exists (select 1 from jsonb_array_elements(p_chamadas) x(v) where jsonb_typeof(x.v) <> 'object') then
    raise exception using message = 'parametro_invalido', errcode = '22023', detail = 'p_chamadas';
  end if;

  select p.status, p.prazo_em into v_status, v_prazo
    from public.consultora_perguntas p
   where p.id = p_pergunta
     for update;
  if not found then
    raise exception using message = 'nao_encontrada', errcode = 'P0001';
  end if;
  if v_status <> 'reservada' then
    return jsonb_build_object('ok', true, 'repetida', true, 'status', v_status);
  end if;

  with novas as (
    insert into public.ia_chamadas (rodada_id, conversa_id, tipo, provedor, modelo, passo,
                                    tokens_entrada, tokens_cache_leitura, tokens_cache_escrita,
                                    tokens_saida, tokens_raciocinio, custo_usd, custo_origem,
                                    preco_id, request_id, uso_bruto)
    select null, null, 'consultora', x.provedor, x.modelo, x.passo,
           x.tokens_entrada, x.tokens_cache_leitura, x.tokens_cache_escrita,
           x.tokens_saida, x.tokens_raciocinio, x.custo_usd, x.custo_origem,
           x.preco_id, x.request_id, x.uso_bruto
      from jsonb_to_recordset(p_chamadas) as x(
             provedor public.ia_provedor, modelo text, passo integer, tokens_entrada integer,
             tokens_cache_leitura integer, tokens_cache_escrita integer, tokens_saida integer,
             tokens_raciocinio integer, custo_usd numeric, custo_origem public.custo_origem,
             preco_id uuid, request_id text, uso_bruto jsonb)
    returning tokens_entrada, tokens_saida
  )
  select count(*), coalesce(sum(n.tokens_entrada), 0), coalesce(sum(n.tokens_saida), 0)
    into v_n, v_entrada, v_saida
    from novas n;

  update public.consultora_perguntas p
     set status = p_resultado,
         registrada_em = now(),
         passos = v_n,
         tokens_entrada = least(greatest(v_entrada, 0), 2147483647),
         tokens_saida = least(greatest(v_saida, 0), 2147483647)
   where p.id = p_pergunta;

  return jsonb_build_object('ok', true, 'repetida', false, 'status', p_resultado, 'chamadas', v_n,
                            'atrasada', pg_catalog.clock_timestamp() > v_prazo);
end;
$$;
revoke execute on function public.consultora_registrar(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.consultora_registrar(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- 4. O uso do dia (servidor), para o painel dizer quantas perguntas restam
-- ---------------------------------------------------------------------
-- {teto, usadas, restantes, ocupadaAte (nulo se o membro não tem pergunta no ar), voltaEm}. Só lê.
create or replace function public.consultora_uso(p_membro uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teto   integer := public.consultora_teto_diario();
  v_dia    date := (now() at time zone 'America/Sao_Paulo')::date;
  v_usadas integer;
  v_prazo  timestamptz;
begin
  select count(*) into v_usadas from public.consultora_perguntas p where p.dia = v_dia;
  select max(p.prazo_em) into v_prazo
    from public.consultora_perguntas p
   where p_membro is not null and p.membro_id = p_membro
     and p.status = 'reservada' and p.prazo_em > now();
  return jsonb_build_object('teto', v_teto, 'usadas', v_usadas,
                            'restantes', greatest(v_teto - v_usadas, 0), 'ocupadaAte', v_prazo,
                            'voltaEm', ((v_dia + 1)::timestamp at time zone 'America/Sao_Paulo'));
end;
$$;
revoke execute on function public.consultora_uso(uuid) from public, anon, authenticated;
grant execute on function public.consultora_uso(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 5. dashboard_custo (texto da base 0049). Acréscimo marcado "novo (consultora)": o tipo
-- 'consultora' em porTipo, para o total e o detalhe por tipo baterem. O custo por conversa e o fora
-- da coorte continuam só com a resposta.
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
             'fala', coalesce((select sum(ch.custo_usd) from ch where ch.tipo::text = 'fala'), 0),
             -- novo (consultora): o painel "Fale com a Ciranda" em linha própria; fora do porConversaUsd
             -- e do foraDaCoorteUsd, que usam só a resposta
             'consultora', coalesce((select sum(ch.custo_usd) from ch where ch.tipo::text = 'consultora'), 0)),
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