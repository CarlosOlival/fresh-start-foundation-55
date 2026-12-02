-- nina_edge_motor (a Ciranda na edge, PR 2; docs/spec-nina-na-edge.md, seção 3, "Motor: única
-- migration"). O toque do motor passa a poder ir para a função nina-worker do Supabase da própria
-- cópia (https://<ref>.supabase.co/functions/v1/nina-worker), e a versão antiga do site, depois que
-- a edge foi registrada, não consegue mais devolver o motor ao site.
-- O que este envio faz:
--   1. a coluna motor.url_edge (text, nula), com o check motor_url_edge_formato: só o endereço exato
--      da nina-worker, com o ref de 20 letras minúsculas e números. A url (o site, check
--      motor_url_formato da base 0020) e as outras colunas ficam como estão;
--   2. motor_endereco_edge(p_ref) (servidor): confere o ref antes de qualquer escrita, cria a linha
--      única se faltar (sem marcar como preparada, como a motor_endereco), trava a linha e monta o
--      endereço por dentro. Grava se url_edge está vazio (com url_em) e devolve true; já igual,
--      devolve true sem mudar url_em; ref inválido ou outro ref já gravado, devolve false e não
--      muda nada. Não recebe URL pronta e não mexe na chave do motor;
--   3. motor_endereco(p_url) recriada (texto da base 0020): a mesma de antes, mas a atualização só
--      acontece com url_edge nulo, na mesma condição do update (a trava da linha é a mesma da
--      motor_endereco_edge). Depois do registro da edge, a chamada antiga não muda url nem url_em;
--   4. acordar_motor(p_renovar) recriada (texto da base 0020): o pedido vai para
--      coalesce(url_edge, url || '/api/public/cron/mensageria'). 'sem_endereco' só sem os dois.
--      Com url_edge, nunca volta para o site. O resto é igual: o for update, as janelas de 10 s e
--      40 s, o teto de 60 s, o corpo {}, o cabeçalho x-nina-motor e a motor_confere (não muda).
-- Depende de: nina_motor_acordado (base 0020); a trava abaixo para com erro claro sem ele. Ordem:
-- depois da base 0057, sozinho numa mensagem ao agente do Lovable, antes do código que chama a
-- motor_endereco_edge (as entradas edge do PR 3 e o site do PR 4). Com o código de hoje no ar, nada
-- muda: ninguém registra a edge,
-- url_edge fica nulo, e as duas recriadas dão o mesmo de antes.
-- O types.ts muda com ele (a coluna url_edge e a função motor_endereco_edge).
-- Nada é semeado (nenhum endereço, ref, segredo, id de usuário nem e-mail), sem tempo real, sem
-- gatilho em auth.users, sem cron e sem pedido HTTP na migration: a preparar_copia() não muda. O
-- remix não copia dados: na cópia url_edge nasce nulo, e o servidor da cópia registra o ref dela.
-- Só acrescenta (as recriadas mantêm a assinatura, o resultado, o security definer, o search_path
-- vazio e os grants; a tabela continua com RLS, sem policy e sem privilégio para ninguém). Pode
-- rodar duas vezes. Sem BEGIN/COMMIT.
-- Parte do texto da base 0020 (motor_endereco e acordar_motor): se outra entrega recriou uma delas,
-- a trava recusa (funcao_mudou_antes_do_motor_edge). Antes e depois de aplicar, conferir em
-- produção, por SELECT puro (uma instrução; não lê a tabela motor):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado from (values
--   ('motor_endereco(text)', '73ef9174825be58b314767de29a51d21', '5034058e765c57b02b1b63ff2319bcc3'),
--   ('acordar_motor(boolean)', 'b0240e6ecf3c4beb8e26305422883eef', 'b0850046d633e1785369475975a8de47'),
--   ('motor_endereco_edge(text)', null, '8cc1d95f3c015f279dc9ed0a7add98ee')) e(nome, hp, he)
--   left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   union all select 'coluna motor.url_edge', case when count(*) = 0 then 'ausente' else 'envio'
--   end from pg_catalog.pg_attribute a where a.attrelid = to_regclass('public.motor')
--   and a.attname = 'url_edge' and not a.attisdropped order by 1
-- Antes: as duas recriadas 'partida', a motor_endereco_edge e a coluna 'ausente'. Depois: tudo
-- 'envio'. Se o agente do Lovable reformatar um corpo, sai 'outro': comparar o arquivo de drizzle/
-- com este e só seguir se a diferença for de forma.

-- ---------------------------------------------------------------------
-- Trava: sem o nina_motor_acordado (a tabela motor com a coluna url e as três funções dele), este
-- envio para aqui. Depois, também para se a motor_endereco ou a acordar_motor não tiver nem o texto
-- da base 0020 nem o deste envio, ou se a motor_endereco_edge já existir com outro texto: foram
-- recriadas por outra entrega, e este envio desfaria a mudança dela.
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if to_regclass('public.motor') is null
     or not exists (select 1 from pg_catalog.pg_attribute a
                     where a.attrelid = to_regclass('public.motor')
                       and a.attname = 'url' and a.attnum > 0 and not a.attisdropped)
     or to_regprocedure('public.motor_endereco(text)') is null
     or to_regprocedure('public.acordar_motor(boolean)') is null
     or to_regprocedure('public.motor_confere(text)') is null then
    raise exception using message = 'falta_nina_motor_acordado',
      hint = 'Aplique antes o nina_motor_acordado (base 0020): a tabela public.motor e as funções motor_endereco, acordar_motor e motor_confere.';
  end if;
  -- o texto em vigor: o da base 0020 (h_partida) ou o deste envio, aplicado de novo (h_envio)
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('motor_endereco(text)', '73ef9174825be58b314767de29a51d21', '5034058e765c57b02b1b63ff2319bcc3'),
      ('acordar_motor(boolean)', 'b0240e6ecf3c4beb8e26305422883eef', 'b0850046d633e1785369475975a8de47'),
      ('motor_endereco_edge(text)', null, '8cc1d95f3c015f279dc9ed0a7add98ee')
    ) e(nome, h_partida, h_envio)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where md5(p.prosrc) is distinct from e.h_partida
     and md5(p.prosrc) is distinct from e.h_envio;
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_do_motor_edge',
      hint = 'Recriadas por outra entrega depois do texto de partida deste envio: ' || v_mudou
             || '. Refaça este envio a partir do texto mais recente de cada uma na base (CLAUDE.md, item 12) e troque os hashes da lista.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. O endereço da edge
-- ---------------------------------------------------------------------
-- url_edge: o endereço da função nina-worker do Supabase desta instalação, gravado só pela
-- motor_endereco_edge, uma vez. Com ele, o toque vai sempre para a edge. url_em passa a ser o
-- momento da última gravação de url ou de url_edge.
alter table public.motor add column if not exists url_edge text;
alter table public.motor drop constraint if exists motor_url_edge_formato;
alter table public.motor
  add constraint motor_url_edge_formato check (
    url_edge is null
    or url_edge ~ '^https://[a-z0-9]{20}[.]supabase[.]co/functions/v1/nina-worker$'
  );

-- ---------------------------------------------------------------------
-- 2. O registro da edge (servidor)
-- ---------------------------------------------------------------------
-- Grava o endereço da nina-worker a partir do ref do projeto (20 letras minúsculas e números), uma
-- vez só. O ref é conferido antes de qualquer escrita; o endereço é montado aqui dentro, nunca
-- recebido pronto. Cria a linha se faltar (na cópia ela nasce sem preparada_em, e a preparar_copia
-- semeia depois, como hoje). A linha fica travada até o fim: dois registros ao mesmo tempo dão uma
-- gravação só, e a motor_endereco antiga, que espera a mesma trava, vê o url_edge gravado.
--   true: gravou agora (url_edge estava vazio; url_em gravado) ou já era este endereço (sem mudar
--         url_em);
--   false: ref inválido, ou outro ref já gravado (nada muda).
-- Não lê nem muda a chave do motor.
create or replace function public.motor_endereco_edge(p_ref text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url  text;
  v_edge text;
begin
  if p_ref is null or p_ref !~ '^[a-z0-9]{20}$' then
    return false;
  end if;
  v_url := 'https://' || p_ref || '.supabase.co/functions/v1/nina-worker';
  insert into public.motor (id) values (true)
  on conflict (id) do nothing;
  select mo.url_edge into v_edge
    from public.motor mo where mo.id
     for update;
  if v_edge is null then
    update public.motor mo
       set url_edge = v_url, url_em = now()
     where mo.id;
    return true;
  end if;
  return v_edge = v_url;
end;
$$;

revoke execute on function public.motor_endereco_edge(text) from public, anon, authenticated;
grant execute on function public.motor_endereco_edge(text) to service_role;

-- ---------------------------------------------------------------------
-- 3. motor_endereco: o texto da base 0020, com a mudança marcada "novo (edge)"
-- ---------------------------------------------------------------------
-- Grava o endereço publicado, se for válido e diferente do atual e se a edge ainda não foi
-- registrada. Cria a linha se faltar (na cópia ela nasce sem preparada_em). Devolve se gravou.
-- A condição url_edge nulo vai no próprio update: se a motor_endereco_edge segura a linha, o update
-- espera e confere de novo a condição na linha gravada por ela (não grava).
create or replace function public.motor_endereco(p_url text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.motor (id) values (true)
  on conflict (id) do nothing;
  if p_url is null
     or char_length(p_url) > 261
     or p_url !~ '^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])?$' then
    return false;
  end if;
  -- novo (edge): depois do registro da edge, o endereço do site não muda mais
  update public.motor mo
     set url = p_url, url_em = now()
   where mo.id and mo.url is distinct from p_url
     and mo.url_edge is null;
  return found;
end;
$$;

revoke execute on function public.motor_endereco(text) from public, anon, authenticated;
grant execute on function public.motor_endereco(text) to service_role;

-- ---------------------------------------------------------------------
-- 4. acordar_motor: o texto da base 0020, com as mudanças marcadas "novo (edge)"
-- ---------------------------------------------------------------------
-- Pede ao worker uma passada: um POST com a chave no cabeçalho x-nina-motor, na nina-worker
-- (url_edge) quando a edge foi registrada; senão, na rota do site, como antes.
--   'sem_endereco': nenhum endereço gravado ainda (nem url_edge nem url);
--   'recente': houve toque ou o worker rodou nos últimos 40 s (contra toque em dobro);
--   'tocado': o pedido foi para a fila do pg_net (sai depois do commit) e tocado_em foi gravado.
-- p_renovar = true é só a renovação do fim do laço: o laço que pede ainda é o worker visto e o
-- toque que o abriu (38 a 45 s antes), então ela não olha worker_visto_em e só dá 'recente' se
-- outro toque saiu nos últimos 10 s.
-- A linha fica travada até o fim: dois pedidos ao mesmo tempo dão um toque só.
-- O teto de 60 s do pedido cobre a passada do worker (~45 s), para o pg_net não cortar antes.
-- Com url_edge, o pedido nunca volta para o site, nem se a edge falhar.
create or replace function public.acordar_motor(p_renovar boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url    text;
  v_edge   text;  -- novo (edge)
  v_chave  text;
  v_tocado timestamptz;
  v_visto  timestamptz;
begin
  -- novo (edge): lê também url_edge
  select mo.url, mo.url_edge, mo.chave, mo.tocado_em into v_url, v_edge, v_chave, v_tocado
    from public.motor mo where mo.id
     for update;
  -- novo (edge): sem endereço só sem os dois
  if v_url is null and v_edge is null then
    return 'sem_endereco';
  end if;
  if coalesce(p_renovar, false) then
    if v_tocado > now() - interval '10 seconds' then
      return 'recente';
    end if;
  else
    select cf.worker_visto_em into v_visto from public.configuracao cf where cf.id = 1;
    if v_tocado > now() - interval '40 seconds' or v_visto > now() - interval '40 seconds' then
      return 'recente';
    end if;
  end if;
  perform net.http_post(
    -- novo (edge): a nina-worker, quando registrada; senão a rota do site, como antes
    url := coalesce(v_edge, v_url || '/api/public/cron/mensageria'),
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-nina-motor', v_chave),
    timeout_milliseconds := 60000
  );
  update public.motor mo set tocado_em = now() where mo.id;
  return 'tocado';
end;
$$;

revoke execute on function public.acordar_motor(boolean) from public, anon, authenticated;
grant execute on function public.acordar_motor(boolean) to service_role;