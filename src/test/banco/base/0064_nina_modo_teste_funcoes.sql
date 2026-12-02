-- nina_modo_teste_funcoes (envio 3 de 4 do modo teste, 27/11/2026; docs/spec-modo-teste.md).
-- As funções novas do modo teste. Todas novas (nenhuma que existe muda) e inertes: com o modo
-- desligado, as regras dizem "atende" para todo mundo, nenhuma função de hoje chama estas (quem
-- passa a chamá-las é o nina_modo_teste_regras, o 4º envio) e o modo não liga antes do 4º envio
-- (modo_teste_definir recusa com 'modo_teste_incompleto').
-- 1. Regras (leitura):
-- - numero_teste_normalizar(p_texto): o número digitado na tela, só dígitos e com o código do país,
--   pela mesma regra do normalizarNumero do app (src/features/servidor/numero-whatsapp.ts), com os
--   mesmos caracteres: tira as marcas invisíveis de direção e o BOM, os traços Unicode contam como
--   hífen, os espaços Unicode como espaço; com "+", 8 a 15 dígitos; sem "+", tira os zeros da
--   frente, 10 ou 11 dígitos ganham o 55 e 12 ou 13 começando com 55 ficam; com o 55, só número
--   brasileiro válido. Nulo = inválido;
-- - numero_teste_do_contato(p_contato): a linha da lista que inclui o contato (pelo contato_id, ou
--   pela chave de um telefone dele: os identificadores 'telefone' e contatos.telefone). Nula = fora;
-- - nina_atende(p_conversa): a Ciranda pode atender esta conversa agora (o modo desligado, ou o
--   contato dela na lista). A regra única de "pode responder" do modo teste;
-- - nina_atende_ids(p_ids): a mesma regra para quem liga, com a mesma resolução de identidade da
--   contato_por_ids (base 0002): o contato do identificador de maior prioridade e o telefone que
--   fica com ele (o de outro contato não conta). Também antes de existir contato;
-- - modo_teste_da_conversa(p_conversa): o que a tela da conversa mostra (membro);
-- - modo_teste_fora(p_conversas): das conversas dadas, as de quem está fora do teste (membro): as
--   listas do Chat e do Kanban mostram "Fora do teste" no lugar de "Ciranda atendendo", pela mesma
--   regra, numa leitura só.
-- 2. Transições internas (o modo ligado; quem chama já decidiu):
-- - modo_teste_registrar_entradas(p_conversa): o registro "sem direito a resposta": as entradas
--   soltas da conversa vão para a rodada 'suprimida' dela (a última rodada, se for suprimida; senão
--   uma nova, já terminada, sem IA e sem saída) e o armado some. Elas viram histórico da próxima
--   rodada e não armam a conversa de novo sozinhas (nem pelo devolver_para_nina);
-- - tg_mensagens_sem_resposta(): a função do gatilho mensagens_sem_resposta (o gatilho é criado no
--   4º envio): a entrada de quem está fora do teste é registrada na chegada, qualquer que seja o
--   modo da conversa (com a Ciranda ou com a equipe);
-- - tg_mensagens_trava_modo_teste(): a função do gatilho mensagens_trava_modo_teste (criado no 4º
--   envio): antes de inserir uma mensagem da equipe, a trava compartilhada do modo teste;
-- - modo_teste_suprimir(p_max, p_so_vencidas): o mesmo registro para a conversa armada de quem está
--   fora sem entrada nova (rearmada pelo Devolver, pela falha passageira, pelo fim de uma ligação);
--   a pegar_rodadas chama (skip locked);
-- - retornos_fora_do_teste(p_max): o retorno e o lembrete pendentes e vencidos de quem está fora
--   viram 'nao_enviado', 'fora_do_teste' (a varredura dos retornos chama; skip locked);
-- - modo_teste_fechar(): a troca de estado consistente, na transação de quem muda o modo ou a lista,
--   com a trava exclusiva do modo teste e sem pular linha: para todo contato fora do teste, as bolhas da Ciranda na fila viram
--   canceladas ('fora_do_teste'), as rodadas rodando são canceladas (as entradas delas registradas
--   sem resposta, o retorno ou lembrete que levavam não enviado), as armadas são registradas e os
--   retornos e lembretes vencidos fecham.
-- 3. Ações do admin (pela tela, com o login), cada uma com a auditoria 'modo_teste_alterado' (só os
--   4 últimos dígitos) e a modo_teste_fechar na mesma transação (antes de quem fica dentro passar a
--   ficar: desligar e incluir; depois de quem fica fora passar a ficar: ligar e tirar). Toda troca
--   de estado pega a trava exclusiva do modo teste (pg_advisory_xact_lock, a chave
--   hashtextextended('nina_modo_teste', 0)) no começo; quem produz ou decide uma saída automática
--   pega a compartilhada da mesma chave (as recriadas do 4º envio) antes de ler o modo e a lista:
--   a troca espera quem está no meio, e quem vem depois vê o estado novo:
--   modo_teste_definir, numero_teste_incluir, numero_teste_incluir_contato (o "Incluir no teste" da
--   conversa), numero_teste_remover (uma linha) e numero_teste_remover_contato (todas as linhas que
--   incluem o contato: o "Tirar do teste" da conversa).
-- Depende de: nina_modo_teste_tabelas. Ordem: 3º envio do modo teste, antes do código da tela (que
-- precisa do types.ts com estas funções) e antes do nina_modo_teste_regras. O types.ts muda com ele.
-- Nada é semeado, sem tempo real, sem gatilho em auth.users: a preparar_copia() não muda. Só
-- acrescenta. Pode rodar duas vezes. Sem BEGIN/COMMIT.
-- GRANT explícito em toda função nova (regra do agente do Lovable): as internas, sem acesso para
-- nenhum papel do app, dão EXECUTE só ao postgres, o dono, que já o tem (nada muda).

-- ---------------------------------------------------------------------
-- Trava: sem o nina_modo_teste_tabelas, este envio para aqui. Também para se uma das funções novas
-- já existir com outro texto (outra entrega a mudou: reaplicar este envio desfaria a mudança).
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if to_regclass('public.numeros_teste') is null
     or to_regprocedure('public.numero_chave(text)') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'configuracao'
                       and column_name = 'modo_teste')
     or not exists (select 1 from pg_catalog.pg_constraint k
                     where k.conrelid = to_regclass('public.retornos')
                       and k.conname = 'retornos_nao_enviado_motivo'
                       and pg_catalog.pg_get_constraintdef(k.oid) like '%fora_do_teste%') then
    raise exception using message = 'falta_nina_modo_teste_tabelas',
      hint = 'Aplique antes o nina_modo_teste_enums e o nina_modo_teste_tabelas, nessa ordem.';
  end if;
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('numero_teste_normalizar(text)', null, 'a18c99e06497c43278e7affce874a77e'),
      ('numero_teste_do_contato(uuid)', null, '7921610b59b86eb71afbae25b91b3621'),
      ('nina_atende(uuid)', null, 'c922238dd620689948af3f8a919be22b'),
      ('nina_atende_ids(jsonb)', null, '85ded09ba8a8749e27f75445f8fa050a'),
      ('modo_teste_fora(uuid[])', null, '934b4798a5d15e0eefeba461d9975707'),
      ('modo_teste_da_conversa(uuid)', null, 'ab758716e2e5b89a14d6f06034057808'),
      ('modo_teste_registrar_entradas(uuid)', null, '15168492e2910538d899cb79a4a5ed8d'),
      ('tg_mensagens_trava_modo_teste()', null, 'a9c53ae49072218fd97a92e61ae161cb'),
      ('tg_mensagens_sem_resposta()', null, 'e14d380f836009fc17cd05645b690d8b'),
      ('modo_teste_suprimir(integer, boolean)', null, '1ae6012557456f00e9794d2d0a2b2698'),
      ('retornos_fora_do_teste(integer)', null, 'd7e9d40dc86b39f9eff5903d9e916397'),
      ('modo_teste_fechar()', null, '041a57da4075de8b7bde7603152bc59b'),
      ('modo_teste_definir(boolean)', null, 'b8bc7ff3bf7b6afbab6ed5bbcc9dc143'),
      ('numero_teste_incluir(text, text)', null, '8b1bb879a0d17c7de5008466593687f4'),
      ('numero_teste_incluir_contato(uuid, text)', null, 'bb2767f594d7438adc055a4478f8602a'),
      ('numero_teste_remover(uuid)', null, 'd541ced6243a310a036fb076ce6c8a3b'),
      ('numero_teste_remover_contato(uuid)', null, 'bd63474ca184fba725dea319e82cd856')
    ) e(nome, h_partida, h_envio)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where md5(p.prosrc) is distinct from e.h_envio;
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_do_modo_teste',
      hint = 'Já existem com outro texto: ' || v_mudou
             || '. Refaça este envio a partir do texto em vigor de cada uma (CLAUDE.md, item 12) e troque os hashes da lista.';
  end if;
end;
$$;

-- =====================================================================
-- 1. Regras (leitura)
-- =====================================================================

-- O número digitado na tela: só dígitos, com o código do país. A regra e os caracteres do
-- normalizarNumero do app: as marcas invisíveis (U+200E, U+200F, U+202A a U+202E, U+2066 a U+2069,
-- U+FEFF) saem; os traços (U+2010 a U+2015, U+2212) viram hífen; os espaços que o \s do JS aceita
-- (U+00A0, U+1680, U+2000 a U+200A, U+2028, U+2029, U+202F, U+205F, U+3000) viram espaço. Só
-- dígitos, espaço, tab, quebra de linha, parênteses, ponto e hífen; o resto torna o número inválido.
create or replace function public.numero_teste_normalizar(p_texto text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when y.d is null then null
           when y.d ~ '^55' and y.d !~ '^55[1-9]{2}([2-9][0-9]{7}|9[0-9]{8})$' then null
           else y.d
         end
    from (select case
                   when x.t = '' then null
                   when left(x.t, 1) = '+' then
                     case when substr(x.t, 2) ~ E'^[0-9 \\t\\n\\v\\f\\r().-]+$'
                               and length(regexp_replace(x.t, '[^0-9]', '', 'g')) between 8 and 15
                          then regexp_replace(x.t, '[^0-9]', '', 'g') end
                   when x.t ~ E'^[0-9 \\t\\n\\v\\f\\r().-]+$' then
                     case when length(x.z) in (10, 11) then '55' || x.z
                          when length(x.z) in (12, 13) and x.z like '55%' then x.z end
                 end as d
            from (select w.t,
                         regexp_replace(regexp_replace(w.t, '[^0-9]', '', 'g'), '^0+', '') as z
                    from (select btrim(
                                   regexp_replace(
                                     regexp_replace(
                                       regexp_replace(coalesce(p_texto, ''),
                                                      '[‎‏‪-‮⁦-⁩﻿]', '', 'g'),
                                       '[‐-―−]', '-', 'g'),
                                     '[   -     　]', ' ', 'g'),
                                   E' \t\n\f\r' || chr(11)) as t) w) x) y;
$$;
revoke execute on function public.numero_teste_normalizar(text) from public, anon;
grant execute on function public.numero_teste_normalizar(text) to authenticated, service_role;

-- A linha da lista que inclui o contato: pelo contato_id, ou pela chave de um telefone dele (os
-- identificadores 'telefone' e contatos.telefone). Nula = o contato está fora da lista. Não olha o
-- interruptor.
create or replace function public.numero_teste_do_contato(p_contato uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select nt.id
    from public.numeros_teste nt
   where p_contato is not null
     and (nt.contato_id = p_contato
          or nt.chave in (select public.numero_chave(ci.valor)
                            from public.contato_identificadores ci
                           where ci.contato_id = p_contato and ci.tipo = 'telefone'
                          union all
                          select public.numero_chave(ct.telefone)
                            from public.contatos ct
                           where ct.id = p_contato))
   order by nt.criado_em, nt.id
   limit 1;
$$;
revoke execute on function public.numero_teste_do_contato(uuid) from public, anon, authenticated, service_role;
grant execute on function public.numero_teste_do_contato(uuid) to postgres;

-- A regra única do modo teste: a Ciranda pode atender esta conversa agora (o modo desligado, ou o
-- contato dela na lista). Conversa que não existe, com o modo ligado: não atende.
create or replace function public.nina_atende(p_conversa uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false)
      or coalesce((select public.numero_teste_do_contato(c.contato_id) is not null
                     from public.conversas c where c.id = p_conversa), false);
$$;
revoke execute on function public.nina_atende(uuid) from public, anon, authenticated;
grant execute on function public.nina_atende(uuid) to service_role;

-- A mesma regra para quem liga, pelos identificadores do início da ligação ([{tipo, valor}], como na
-- ligacao_iniciar), com a resolução de identidade da contato_por_ids (base 0002), que a
-- registrar_entrada usa: os identificadores normalizados (ids_normalizados), o contato do de maior
-- prioridade (bsuid, lid, telefone, zernio_conversa) e, do que chega, só o telefone que fica com
-- ele (sem dono, ou já dele). A resposta é a mesma da nina_atende na conversa que a ligação grava.
create or replace function public.nina_atende_ids(p_ids jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with ids as (
    select i.tipo, i.valor, i.prio
      from jsonb_to_recordset(public.ids_normalizados(p_ids)) as i(tipo text, valor text, prio int)
  ), dono as (
    select ci.contato_id
      from public.contato_identificadores ci
      join ids on ci.tipo = ids.tipo::public.identificador_tipo and ci.valor = ids.valor
     order by ids.prio
     limit 1
  )
  select not coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false)
      or coalesce((select public.numero_teste_do_contato(d.contato_id) is not null from dono d), false)
      or exists (select 1
                   from ids
                   join public.numeros_teste nt on nt.chave = public.numero_chave(ids.valor)
                  where ids.tipo = 'telefone'
                    and not exists (select 1 from public.contato_identificadores ci
                                     where ci.tipo = 'telefone' and ci.valor = ids.valor
                                       and ci.contato_id is distinct from (select d.contato_id from dono d)));
$$;
revoke execute on function public.nina_atende_ids(jsonb) from public, anon, authenticated;
grant execute on function public.nina_atende_ids(jsonb) to service_role;

-- O que a tela da conversa mostra (o selo "Fora do teste", o "Incluir no teste", o "Tirar do teste"
-- e o Ligar): o modo, se o contato está na lista e se a Ciranda atende.
create or replace function public.modo_teste_da_conversa(p_conversa uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ligado  boolean;
  v_contato uuid;
  v_dentro  boolean;
begin
  if not coalesce(public.eh_membro(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  select c.contato_id into v_contato from public.conversas c where c.id = p_conversa;
  if not found then
    raise exception using message = 'conversa_nao_encontrada', errcode = 'P0001';
  end if;
  select coalesce(cf.modo_teste, false) into v_ligado from public.configuracao cf where cf.id = 1;
  v_ligado := coalesce(v_ligado, false);
  v_dentro := public.numero_teste_do_contato(v_contato) is not null;
  return jsonb_build_object('ligado', v_ligado, 'incluido', v_dentro,
                            'atende', not v_ligado or v_dentro);
end;
$$;
revoke execute on function public.modo_teste_da_conversa(uuid) from public, anon;
grant execute on function public.modo_teste_da_conversa(uuid) to authenticated, service_role;

-- Das conversas dadas (até 500), as de quem está fora do teste agora: as listas do Chat e do Kanban
-- numa leitura só. Com o modo desligado, nenhuma.
create or replace function public.modo_teste_fora(p_conversas uuid[])
returns table (conversa_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not coalesce(public.eh_membro(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  if cardinality(p_conversas) > 500 then
    raise exception using message = 'lista_grande', errcode = 'P0001';
  end if;
  if not coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false) then
    return;
  end if;
  return query
    select c.id
      from public.conversas c
     where c.id = any (coalesce(p_conversas, '{}'::uuid[]))
       and public.numero_teste_do_contato(c.contato_id) is null
     order by c.id;
end;
$$;
revoke execute on function public.modo_teste_fora(uuid[]) from public, anon;
grant execute on function public.modo_teste_fora(uuid[]) to authenticated, service_role;

-- =====================================================================
-- 2. Transições internas (só com o modo ligado)
-- =====================================================================

-- O registro "sem direito a resposta" de uma conversa: trava a conversa, tira o armado e liga as
-- entradas soltas à rodada 'suprimida' dela (a última rodada da conversa, se for suprimida; senão
-- uma nova, já terminada, sem IA e sem saída). Devolve a rodada (nula sem entrada solta). Quem chama
-- já decidiu que o contato está fora.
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
  perform 1 from public.conversas c where c.id = p_conversa for update;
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

-- O gatilho mensagens_sem_resposta (criado no 4º envio, depois do mensagens_apos_inserir pela ordem
-- do nome): com o modo ligado, a entrada de quem está fora do teste é registrada sem direito a
-- resposta na chegada, com a conversa com a Ciranda ou com a equipe. Protegido: um defeito aqui não
-- derruba a gravação da mensagem (a pegar_rodadas não pega quem está fora e consome o armado).
create or replace function public.tg_mensagens_sem_resposta()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false)
     or public.nina_atende(new.conversa_id) then
    return null;
  end if;
  begin
    perform public.modo_teste_registrar_entradas(new.conversa_id);
  exception when others then
    raise warning 'modo_teste_registrar_falhou: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke execute on function public.tg_mensagens_sem_resposta() from public, anon, authenticated, service_role;
grant execute on function public.tg_mensagens_sem_resposta() to postgres;

-- O gatilho mensagens_trava_modo_teste (criado no 4º envio): antes de inserir uma mensagem da equipe
-- (pela tela, que grava direto, ou pelo celular), a trava compartilhada do modo teste, antes de o
-- mensagens_apos_inserir travar a conversa e cancelar as bolhas e a rodada da Ciranda (a ordem inversa
-- da troca de estado, que trava a rodada antes da conversa).
create or replace function public.tg_mensagens_trava_modo_teste()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  return new;
end;
$$;
revoke execute on function public.tg_mensagens_trava_modo_teste() from public, anon, authenticated, service_role;
grant execute on function public.tg_mensagens_trava_modo_teste() to postgres;

-- A conversa armada de quem está fora do teste, sem entrada nova (rearmada pelo Devolver, pela
-- falha passageira, pelo fim de uma ligação, ou armada antes de o modo ligar): registrada sem
-- resposta. p_so_vencidas: só as armadas vencidas (a pegar_rodadas) ou todas. A conversa com
-- rodada rodando espera. Trava com skip locked (a pegar_rodadas não espera ninguém; o alvo dela
-- confere a regra de novo). Devolve quantas conversas registrou. Com o modo desligado, nada.
create or replace function public.modo_teste_suprimir(p_max integer, p_so_vencidas boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n    integer := 0;
  v_item record;
begin
  if coalesce(p_max, 0) <= 0
     or not coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false) then
    return 0;
  end if;
  for v_item in
    select c.id
      from public.conversas c
     where c.responder_apos is not null
       and (not coalesce(p_so_vencidas, true) or c.responder_apos <= now())
       and c.modo = 'nina'
       and not exists (select 1 from public.rodadas r
                        where r.conversa_id = c.id and r.status = 'rodando')
       and public.numero_teste_do_contato(c.contato_id) is null
     order by c.responder_apos, c.id
     limit p_max
       for update of c skip locked
  loop
    perform public.modo_teste_registrar_entradas(v_item.id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.modo_teste_suprimir(integer, boolean) from public, anon, authenticated, service_role;
grant execute on function public.modo_teste_suprimir(integer, boolean) to postgres;

-- O retorno e o lembrete pendentes e vencidos de quem está fora do teste: não enviados, fora do
-- teste (na hora, como a "com a equipe na hora" da varredura). Trava conversa e retorno com skip
-- locked; cada item num bloco protegido. Devolve quantos fechou. Com o modo desligado, nada.
create or replace function public.retornos_fora_do_teste(p_max integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer := 0;
  v_item  record;
begin
  if coalesce(p_max, 0) <= 0
     or not coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false) then
    return 0;
  end if;
  for v_item in
    select rt.id
      from public.retornos rt
      join public.conversas c on c.id = rt.conversa_id
     where rt.status = 'pendente' and rt.vence_em <= now()
       and public.numero_teste_do_contato(c.contato_id) is null
     order by rt.vence_em
     limit p_max
       for update of c, rt skip locked
  loop
    begin
      update public.retornos rt
         set status = 'nao_enviado', nao_enviado_motivo = 'fora_do_teste', resolvido_em = now()
       where rt.id = v_item.id;
      v_total := v_total + 1;
    exception when others then
      raise warning 'retornos_varrer_item_falhou: M %: %', v_item.id, sqlerrm;
    end;
  end loop;
  return v_total;
end;
$$;
revoke execute on function public.retornos_fora_do_teste(integer) from public, anon, authenticated, service_role;
grant execute on function public.retornos_fora_do_teste(integer) to postgres;

-- A troca de estado do modo teste, na transação de quem muda o modo ou a lista, com trava e sem
-- pular linha (espera quem segura a linha): para todo contato fora do teste agora,
-- 1. a rodada rodando vira 'cancelada' (o fim dela, pelo worker, grava as bolhas já canceladas e a
--    falha dela não arma nada); as entradas dela são registradas sem resposta; o retorno ou o
--    lembrete que ela levava fica não enviado, fora do teste. Vem antes das bolhas: espera a
--    concluir_rodada que está gravando a resposta (ela trava a rodada primeiro);
-- 2. a bolha da Ciranda na fila vira 'cancelada', erro 'fora_do_teste' (o gatilho das bolhas fecha o
--    retorno ou o lembrete que saía nela com o mesmo motivo);
-- 3. a conversa armada (vencida ou não) é registrada sem resposta;
-- 4. o retorno e o lembrete pendentes e vencidos fecham, fora do teste.
-- Com o modo desligado, nada.
create or replace function public.modo_teste_fechar()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
begin
  -- a trava exclusiva do modo teste: espera quem produz ou decide uma saída automática (a
  -- compartilhada, no 4º envio) e segura os de depois até o fim desta transação
  perform pg_advisory_xact_lock(hashtextextended('nina_modo_teste', 0));
  if not coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false) then
    return;
  end if;

  -- 1. as rodadas rodando, antes das bolhas: a concluir_rodada trava a rodada antes de gravar a
  --    resposta, então esta espera a que está gravando e, depois, o passo 2 vê as bolhas dela; a que
  --    chega depois espera esta troca e grava as bolhas já canceladas
  for v_item in
    select r.id, r.conversa_id
      from public.rodadas r
      join public.conversas c on c.id = r.conversa_id
     where r.status = 'rodando'
       and public.numero_teste_do_contato(c.contato_id) is null
     order by r.id
       for update of r
  loop
    update public.rodadas r set status = 'cancelada', terminada_em = now() where r.id = v_item.id;
    update public.retornos rt
       set status = 'nao_enviado', nao_enviado_motivo = 'fora_do_teste', resolvido_em = now()
     where rt.rodada_id = v_item.id and rt.status = 'em_rodada';
    update public.mensagens m set rodada_id = null
     where m.rodada_id = v_item.id and m.direcao = 'entrada';
    perform public.modo_teste_registrar_entradas(v_item.conversa_id);
  end loop;

  -- 2. as bolhas da Ciranda na fila
  update public.mensagens m
     set status = 'cancelada', erro = 'fora_do_teste', status_em = now()
    from (select m2.id
            from public.mensagens m2
            join public.conversas c on c.id = m2.conversa_id
           where m2.direcao = 'saida' and m2.origem = 'nina' and m2.status = 'na_fila'
             and public.numero_teste_do_contato(c.contato_id) is null
           order by m2.id
             for update of m2) b
   where m.id = b.id;

  -- 3. as armadas
  for v_item in
    select c.id
      from public.conversas c
     where c.responder_apos is not null
       and public.numero_teste_do_contato(c.contato_id) is null
     order by c.id
       for update of c
  loop
    perform public.modo_teste_registrar_entradas(v_item.id);
  end loop;

  -- 4. os retornos e os lembretes vencidos
  update public.retornos rt
     set status = 'nao_enviado', nao_enviado_motivo = 'fora_do_teste', resolvido_em = now()
    from (select rt2.id
            from public.retornos rt2
            join public.conversas c on c.id = rt2.conversa_id
           where rt2.status = 'pendente' and rt2.vence_em <= now()
             and public.numero_teste_do_contato(c.contato_id) is null
           order by rt2.id
             for update of rt2) x
   where rt.id = x.id;
end;
$$;
revoke execute on function public.modo_teste_fechar() from public, anon, authenticated, service_role;
grant execute on function public.modo_teste_fechar() to postgres;

-- =====================================================================
-- 3. Ações do admin (pela tela, com o login)
-- =====================================================================

-- Liga ou desliga o modo teste. Ao desligar, antes de soltar, e ao ligar, depois: a
-- modo_teste_fechar na mesma transação (nada do tempo do teste sai depois, e nada pendente de quem
-- ficou fora sai agora). Ligar exige o 4º envio (o gatilho mensagens_sem_resposta): sem ele, o
-- interruptor ligado não mudaria nada. O mesmo valor de agora não grava nada. Devolve {ligado,
-- desde, numeros}.
create or replace function public.modo_teste_definir(p_ligado boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu    uuid;
  v_atual boolean;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();
  if p_ligado is null then
    raise exception using message = 'valor_invalido', errcode = 'P0001';
  end if;
  -- a trava exclusiva do modo teste: espera quem produz ou decide uma saída automática (a
  -- compartilhada, no 4º envio) e segura os de depois até o fim desta transação
  perform pg_advisory_xact_lock(hashtextextended('nina_modo_teste', 0));

  select cf.modo_teste into v_atual from public.configuracao cf where cf.id = 1 for update;
  if not found then
    raise exception using message = 'sem_configuracao', errcode = 'P0001';
  end if;

  if v_atual is distinct from p_ligado then
    if p_ligado and not exists (select 1 from pg_catalog.pg_trigger tg
                                 where tg.tgrelid = to_regclass('public.mensagens')
                                   and tg.tgname = 'mensagens_sem_resposta'
                                   and not tg.tgisinternal) then
      raise exception using message = 'modo_teste_incompleto', errcode = 'P0001',
        hint = 'Falta o nina_modo_teste_regras (o 4º envio do modo teste).';
    end if;
    if not p_ligado then
      perform public.modo_teste_fechar();
    end if;
    update public.configuracao cf
       set modo_teste = p_ligado,
           modo_teste_desde = case when p_ligado then now() end
     where cf.id = 1;
    if p_ligado then
      perform public.modo_teste_fechar();
    end if;
    insert into public.auditoria (ator_membro_id, acao, alvo, detalhe)
    values (v_eu, 'modo_teste_alterado', 'modo_teste',
            jsonb_build_object('acao', case when p_ligado then 'ligou' else 'desligou' end,
                               'numeros', (select count(*) from public.numeros_teste)));
  end if;

  return (select jsonb_build_object('ligado', cf.modo_teste, 'desde', cf.modo_teste_desde,
                                    'numeros', (select count(*) from public.numeros_teste))
            from public.configuracao cf where cf.id = 1);
end;
$$;
revoke execute on function public.modo_teste_definir(boolean) from public, anon;
grant execute on function public.modo_teste_definir(boolean) to authenticated, service_role;

-- Inclui um número na lista (o texto digitado; a regra do normalizarNumero). Até 50 linhas; a
-- chave não se repete (com e sem o 9 é o mesmo número). Antes de incluir, a modo_teste_fechar (o
-- pendente do tempo em que ele estava fora não sai depois). Devolve o id da linha.
create or replace function public.numero_teste_incluir(p_numero text, p_nome text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu   uuid;
  v_num  text := public.numero_teste_normalizar(p_numero);
  v_nome text := nullif(btrim(coalesce(p_nome, '')), '');
  v_id   uuid;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();
  -- o check da lista (numeros_teste_numero): sem o zero na frente do código do país
  if v_num is null or v_num !~ '^[1-9][0-9]{7,14}$' then
    raise exception using message = 'numero_invalido', errcode = 'P0001';
  end if;
  if v_nome is not null and char_length(v_nome) > 60 then
    raise exception using message = 'nome_invalido', errcode = 'P0001';
  end if;

  -- uma troca por vez (a trava exclusiva do modo teste): o limite e a repetição conferidos sem
  -- corrida, e quem produz ou decide uma saída automática espera
  perform pg_advisory_xact_lock(hashtextextended('nina_modo_teste', 0));
  if exists (select 1 from public.numeros_teste nt where nt.chave = public.numero_chave(v_num)) then
    raise exception using message = 'ja_incluido', errcode = 'P0001';
  end if;
  if (select count(*) from public.numeros_teste) >= 50 then
    raise exception using message = 'limite_numeros', errcode = 'P0001';
  end if;

  perform public.modo_teste_fechar();
  insert into public.numeros_teste (numero, nome, criado_por)
  values (v_num, v_nome, v_eu)
  returning id into v_id;

  insert into public.auditoria (ator_membro_id, acao, alvo, ultimos4, detalhe)
  values (v_eu, 'modo_teste_alterado', v_id::text, right(v_num, 4),
          jsonb_build_object('acao', 'incluiu'));
  return v_id;
end;
$$;
revoke execute on function public.numero_teste_incluir(text, text) from public, anon;
grant execute on function public.numero_teste_incluir(text, text) to authenticated, service_role;

-- O "Incluir no teste" da conversa: o contato entra pelo telefone dele, se tiver um válido (o
-- identificador 'telefone' mais novo, ou contatos.telefone); senão, pelo próprio contato (quem só
-- tem BSUID ou @lid). Sem nome, o do contato (até 60). Antes de incluir, a modo_teste_fechar.
-- Devolve o id da linha.
create or replace function public.numero_teste_incluir_contato(p_contato uuid, p_nome text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu   uuid;
  v_nome text := nullif(btrim(coalesce(p_nome, '')), '');
  v_tel  text;
  v_id   uuid;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();
  if v_nome is not null and char_length(v_nome) > 60 then
    raise exception using message = 'nome_invalido', errcode = 'P0001';
  end if;
  if not exists (select 1 from public.contatos ct where ct.id = p_contato) then
    raise exception using message = 'contato_nao_encontrado', errcode = 'P0001';
  end if;

  select x.n into v_tel
    from (select public.numero_teste_normalizar('+' || ci.valor) as n, 1 as o, ci.criado_em as em
            from public.contato_identificadores ci
           where ci.contato_id = p_contato and ci.tipo = 'telefone'
          union all
          select public.numero_teste_normalizar('+' || ct.telefone), 2, ct.criado_em
            from public.contatos ct
           where ct.id = p_contato and ct.telefone is not null) x
   where x.n ~ '^[1-9][0-9]{7,14}$'
   order by x.o, x.em desc
   limit 1;
  if v_nome is null then
    select nullif(left(btrim(coalesce(nullif(btrim(ct.nome), ''), ct.nome_whatsapp, '')), 60), '')
      into v_nome
      from public.contatos ct where ct.id = p_contato;
  end if;

  -- a trava exclusiva do modo teste (uma troca por vez; quem produz ou decide espera)
  perform pg_advisory_xact_lock(hashtextextended('nina_modo_teste', 0));
  if public.numero_teste_do_contato(p_contato) is not null
     or (v_tel is not null
         and exists (select 1 from public.numeros_teste nt where nt.chave = public.numero_chave(v_tel))) then
    raise exception using message = 'ja_incluido', errcode = 'P0001';
  end if;
  if (select count(*) from public.numeros_teste) >= 50 then
    raise exception using message = 'limite_numeros', errcode = 'P0001';
  end if;

  perform public.modo_teste_fechar();
  insert into public.numeros_teste (numero, contato_id, nome, criado_por)
  values (v_tel, case when v_tel is null then p_contato end, v_nome, v_eu)
  returning id into v_id;

  insert into public.auditoria (ator_membro_id, acao, alvo, ultimos4, detalhe)
  values (v_eu, 'modo_teste_alterado', v_id::text, right(v_tel, 4),
          jsonb_build_object('acao', 'incluiu', 'pelo', case when v_tel is null then 'contato'
                                                             else 'numero' end));
  return v_id;
end;
$$;
revoke execute on function public.numero_teste_incluir_contato(uuid, text) from public, anon;
grant execute on function public.numero_teste_incluir_contato(uuid, text) to authenticated, service_role;

-- Tira uma linha da lista (o cartão da Configuração). Depois, a modo_teste_fechar: com o modo
-- ligado, nada pendente de quem ficou fora sai.
create or replace function public.numero_teste_remover(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu  uuid;
  v_num text;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();
  -- a trava exclusiva do modo teste: espera quem produz ou decide uma saída automática (a
  -- compartilhada, no 4º envio) e segura os de depois até o fim desta transação
  perform pg_advisory_xact_lock(hashtextextended('nina_modo_teste', 0));
  delete from public.numeros_teste nt where nt.id = p_id returning nt.numero into v_num;
  if not found then
    raise exception using message = 'nao_encontrado', errcode = 'P0001';
  end if;
  insert into public.auditoria (ator_membro_id, acao, alvo, ultimos4, detalhe)
  values (v_eu, 'modo_teste_alterado', p_id::text, right(v_num, 4),
          jsonb_build_object('acao', 'removeu'));
  perform public.modo_teste_fechar();
end;
$$;
revoke execute on function public.numero_teste_remover(uuid) from public, anon;
grant execute on function public.numero_teste_remover(uuid) to authenticated, service_role;

-- O "Tirar do teste" da conversa: tira todas as linhas que incluem o contato (a do contato e a de
-- cada telefone dele: quem tem dois números na lista sai de vez). Depois, a modo_teste_fechar.
-- Devolve quantas linhas tirou.
create or replace function public.numero_teste_remover_contato(p_contato uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu uuid;
  v_n  integer;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();
  -- a trava exclusiva do modo teste: espera quem produz ou decide uma saída automática (a
  -- compartilhada, no 4º envio) e segura os de depois até o fim desta transação
  perform pg_advisory_xact_lock(hashtextextended('nina_modo_teste', 0));
  with fora as (
    delete from public.numeros_teste nt
     where nt.contato_id = p_contato
        or nt.chave in (select public.numero_chave(ci.valor)
                          from public.contato_identificadores ci
                         where ci.contato_id = p_contato and ci.tipo = 'telefone'
                        union all
                        select public.numero_chave(ct.telefone)
                          from public.contatos ct
                         where ct.id = p_contato)
    returning nt.id, nt.numero
  ), aud as (
    insert into public.auditoria (ator_membro_id, acao, alvo, ultimos4, detalhe)
    select v_eu, 'modo_teste_alterado', f.id::text, right(f.numero, 4),
           jsonb_build_object('acao', 'removeu')
      from fora f
    returning 1
  )
  select count(*) into v_n from fora;
  if v_n = 0 then
    raise exception using message = 'nao_incluido', errcode = 'P0001';
  end if;
  perform public.modo_teste_fechar();
  return v_n;
end;
$$;
revoke execute on function public.numero_teste_remover_contato(uuid) from public, anon;
grant execute on function public.numero_teste_remover_contato(uuid) to authenticated, service_role;
