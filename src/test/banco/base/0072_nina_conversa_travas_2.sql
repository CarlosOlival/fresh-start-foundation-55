-- nina_conversa_travas_2 (30/11/2026, parte 2 de 2: a conversa antes da rodada).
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
-- Esta parte recria 4 funções: concluir_rodada (base 0045), falhar_rodada (base 0045), nina_passar_para_humano (base 0006), pegar_rodadas (base 0066).
-- A volta atrás pesada dos retornos (src/test/banco/nina_retornos_desfazer.sql) conhece o texto
-- novo da concluir_rodada e da falhar_rodada e as troca pelo texto de antes dos retornos.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado from (values
--   ('concluir_rodada(uuid, jsonb, jsonb, int)', 'c528fd90c8ab33787672a7632cc54fe9', '786d5f0b3edc6f06e6179cdcfd70a377'),
--   ('falhar_rodada(uuid, public.motivo_humano, boolean)', '1c3d6a2fd5326dd6a154c51d1cbca400', 'afc0a1bafed8e870d993f7ccbcf3a70a'),
--   ('nina_passar_para_humano(uuid)', 'd096c898e9342a1e424eeabf7edc3e54', '24eb82fb5e1332119e354f5217aeea1c'),
--   ('pegar_rodadas(integer)', '3b81330aed3fa01eddffbd699fee799b', 'aaccf7c723ed359a8dd41bebba2f66b2'))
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
      ('concluir_rodada(uuid, jsonb, jsonb, int)', 'c528fd90c8ab33787672a7632cc54fe9', '786d5f0b3edc6f06e6179cdcfd70a377', 't v f u f 100 0 search_path=""'),
      ('falhar_rodada(uuid, public.motivo_humano, boolean)', '1c3d6a2fd5326dd6a154c51d1cbca400', 'afc0a1bafed8e870d993f7ccbcf3a70a', 't v f u f 100 0 search_path=""'),
      ('nina_passar_para_humano(uuid)', 'd096c898e9342a1e424eeabf7edc3e54', '24eb82fb5e1332119e354f5217aeea1c', 't v f u f 100 0 search_path=""'),
      ('pegar_rodadas(integer)', '3b81330aed3fa01eddffbd699fee799b', 'aaccf7c723ed359a8dd41bebba2f66b2', 't v f u f 100 1000 search_path=""')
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
-- concluir_rodada (base 0045): a trava compartilhada e a conversa antes da rodada.
-- ---------------------------------------------------------------------
create or replace function public.concluir_rodada(
  p_rodada uuid, p_respostas jsonb, p_ferramentas jsonb, p_passos int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r       public.rodadas;
  v_c       public.conversas;
  v_status  public.mensagem_status;
  v_conexao uuid;
  -- novo (retornos)
  v_lead      boolean := false;
  v_descartar boolean := false;
  v_n         integer := 0;
  v_erro      text;
begin
  -- novo (travas da conversa): a trava compartilhada do modo teste e a conversa antes da rodada,
  -- na ordem de quem escreve na conversa (a mensagem da equipe e o Assumir travam a conversa e
  -- depois cancelam a rodada). Na ordem de antes (a rodada e depois a conversa), as duas ao mesmo
  -- tempo davam deadlock. A troca do modo teste trava a rodada antes da conversa, mas segura a
  -- exclusiva: com a compartilhada aqui, ela e esta funcao nunca rodam juntas.
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  perform 1 from public.conversas c
   where c.id = (select r.conversa_id from public.rodadas r where r.id = p_rodada)
     for update;
  select * into v_r from public.rodadas r where r.id = p_rodada for update;
  if not found or v_r.status not in ('rodando', 'cancelada') then
    raise exception using message = 'rodada_nao_rodando', errcode = 'P0001';
  end if;

  select * into v_c from public.conversas c where c.id = v_r.conversa_id for update;

  if v_r.status = 'rodando'
     and (v_c.modo = 'nina' or coalesce(v_r.passou_humano, false))
     and not exists (select 1 from public.mensagens h
                     where h.conversa_id = v_c.id
                       and h.origem in ('humano_tela', 'humano_celular')
                       and h.criado_em >= v_r.iniciada_em) then
    v_status := 'na_fila';
  else
    v_status := 'cancelada';
  end if;

  select cx.id into v_conexao from public.conexoes cx where cx.ativa limit 1;
  v_conexao := coalesce(v_conexao, v_c.conexao_id);

  -- novo (retornos): a rodada que leva um retorno ou um lembrete. v_lead = mista (leu entrada do
  -- lead). Descarte: a pura em que o lead escreveu durante a rodada (a conversa ficou armada) e,
  -- só na de lembrete, a entrada solta do lead desde a âncora do lembrete (a resposta ao pedido de
  -- permissão, que não arma a conversa; a âncora é a da retornos_prontos).
  if v_r.retorno_id is not null then
    v_lead := exists (select 1 from public.mensagens e
                       where e.rodada_id = p_rodada and e.direcao = 'entrada');
    v_descartar := v_status = 'na_fila' and not v_lead
      and (v_c.responder_apos is not null
           or exists (select 1 from public.retornos rt
                       where rt.id = v_r.retorno_id and rt.tipo = 'lembrete'
                         and exists (select 1 from public.mensagens e
                                      where e.conversa_id = v_c.id and e.direcao = 'entrada'
                                        and e.rodada_id is null
                                        and e.criado_em >= coalesce(
                                              (select ro.iniciada_em from public.rodadas ro
                                                where ro.id = rt.rodada_origem_id),
                                              rt.marcado_em))));
  end if;

  -- novo (retornos): o insert de hoje, sem mudar uma letra, dentro de um bloco. Na rodada comum e
  -- na mista, o erro do gatilho do insert sobe igual (o mesmo código e a mesma mensagem).
  begin
    with itens as (
      select e.ord,
             case when e.val ->> 'tipo' = 'audio' then 'audio' else 'texto' end as tipo,
             e.val ->> 'texto' as texto,
             btrim(coalesce(e.val ->> 'transcricao', '')) as transcricao,
             case when (e.val ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  then (e.val ->> 'id')::uuid end as id,
             e.val ->> 'midia_caminho' as caminho,
             e.val ->> 'midia_mime' as mime,
             -- CASE aninhado: só converte depois de saber que é número (a ordem de um AND não é garantida)
             case when jsonb_typeof(e.val -> 'midia_tamanho') = 'number' then
               case when (e.val ->> 'midia_tamanho')::numeric between 1 and 104857600
                    then round((e.val ->> 'midia_tamanho')::numeric)::bigint end
             end as tamanho,
             case when jsonb_typeof(e.val -> 'midia_duracao_s') = 'number' then
               case when (e.val ->> 'midia_duracao_s')::numeric between 0 and 86400
                    then round((e.val ->> 'midia_duracao_s')::numeric)::integer end
             end as duracao
      from jsonb_array_elements(case when jsonb_typeof(p_respostas) = 'array' then p_respostas else '[]'::jsonb end)
           with ordinality as e(val, ord)
      where jsonb_typeof(e.val) = 'object'
    ), validos as (
      select i.*, row_number() over (order by i.ord) as n
      from itens i
      where (i.tipo = 'texto' and btrim(coalesce(i.texto, '')) <> '')
         or (i.tipo = 'audio'
             and i.id is not null
             and i.caminho = v_c.id::text || '/' || i.id::text
             and i.transcricao <> ''
             and coalesce(i.mime, '') ~* '^audio/[a-z0-9.+-]+(;.*)?$')
    )
    insert into public.mensagens (id, conversa_id, conexao_id, direcao, origem, tipo, texto,
                                  transcricao, midia_caminho, midia_mime, midia_tamanho,
                                  midia_duracao_s, midia_status, status, ordem, enviar_apos,
                                  rodada_id, momento)
    select case when x.tipo = 'audio' then x.id else gen_random_uuid() end,
           v_c.id, v_conexao, 'saida', 'nina', x.tipo::public.mensagem_tipo,
           case when x.tipo = 'texto' then x.texto end,
           case when x.tipo = 'audio' then x.transcricao end,
           case when x.tipo = 'audio' then x.caminho end,
           case when x.tipo = 'audio' then x.mime end,
           case when x.tipo = 'audio' then x.tamanho end,
           case when x.tipo = 'audio' then x.duracao end,
           case when x.tipo = 'audio' then 'copiada'::public.midia_status end,
           v_status, x.n, now() + (x.n - 1)::int * interval '2 seconds', p_rodada, now()
    from validos x
    where not v_descartar                                          -- novo (retornos)
    order by x.n;
    get diagnostics v_n = row_count;                               -- novo (retornos)
  exception when sqlstate 'P0001' then
    -- novo (retornos): só a rodada pura segura os dois erros do gatilho do insert; o resto sobe
    if v_r.retorno_id is null or v_lead
       or sqlerrm not in ('sem_conexao_ativa', 'janela_fechada') then
      raise;
    end if;
    v_erro := sqlerrm;
    v_n := 0;
  end;

  update public.rodadas r
     set status = case when r.status = 'cancelada' then r.status
                       else 'concluida'::public.rodada_status end,
         ferramentas = coalesce(p_ferramentas, r.ferramentas),
         passos = coalesce(p_passos, r.passos),
         terminada_em = coalesce(r.terminada_em, now())
   where r.id = p_rodada;

  -- novo (retornos): fecha o retorno ou o lembrete que a rodada levou (na pura, sem proteção, de
  -- propósito; na mista, protegida: a resposta ao lead nunca cai por ela)
  if v_r.retorno_id is not null then
    if v_lead then
      begin
        perform public.retorno_ao_concluir(
          p_rodada => p_rodada, p_status => v_status, p_bolhas => v_n, p_descartou => v_descartar,
          p_erro => v_erro, p_ferramentas => p_ferramentas, p_passos => p_passos, p_mista => v_lead);
      exception when others then
        raise warning 'retorno_ao_concluir_falhou: %', sqlerrm;
      end;
    else
      perform public.retorno_ao_concluir(
        p_rodada => p_rodada, p_status => v_status, p_bolhas => v_n, p_descartou => v_descartar,
        p_erro => v_erro, p_ferramentas => p_ferramentas, p_passos => p_passos, p_mista => v_lead);
    end if;
  end if;

  -- novo (retornos): por último, o lembrete (arma ou apaga), em toda rodada e protegido
  begin
    perform public.lembrete_ao_concluir(
      p_rodada => p_rodada, p_status => v_status, p_bolhas => v_n, p_ferramentas => p_ferramentas);
  exception when others then
    raise warning 'lembrete_ao_concluir_falhou: %', sqlerrm;
  end;
end;
$$;
revoke execute on function public.concluir_rodada(uuid, jsonb, jsonb, int) from public, anon, authenticated;
grant execute on function public.concluir_rodada(uuid, jsonb, jsonb, int) to service_role;

-- ---------------------------------------------------------------------
-- falhar_rodada (base 0045): a trava compartilhada e a conversa antes da rodada.
-- ---------------------------------------------------------------------
create or replace function public.falhar_rodada(
  p_rodada uuid, p_motivo public.motivo_humano, p_passageiro boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.rodadas;
  v_modo public.conversa_modo;
  -- novo (retornos)
  v_entradas integer := 0;
  v_lembrete boolean := false;
begin
  -- novo (travas da conversa): a trava compartilhada do modo teste e a conversa antes da rodada,
  -- na ordem de quem escreve na conversa (a mensagem da equipe e o Assumir travam a conversa e
  -- depois cancelam a rodada). Na ordem de antes (a rodada e depois a conversa), as duas ao mesmo
  -- tempo davam deadlock. A troca do modo teste trava a rodada antes da conversa, mas segura a
  -- exclusiva: com a compartilhada aqui, ela e esta funcao nunca rodam juntas.
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  perform 1 from public.conversas c
   where c.id = (select r.conversa_id from public.rodadas r where r.id = p_rodada)
     for update;
  if exists (select 1 from public.rodadas r where r.id = p_rodada and r.status = 'cancelada') then
    return;
  end if;
  v_r := public.rodada_rodando(p_rodada);

  update public.rodadas r
     set status = 'falhou', motivo = p_motivo, terminada_em = now()
   where r.id = p_rodada;

  update public.mensagens m
     set rodada_id = null
   where m.rodada_id = p_rodada and m.direcao = 'entrada';
  -- novo (retornos): quantas entradas do lead a rodada lia (0 = rodada pura de retorno ou lembrete)
  get diagnostics v_entradas = row_count;

  select c.modo into v_modo from public.conversas c where c.id = v_r.conversa_id for update;

  -- novo (retornos): o retorno ou o lembrete que a rodada levava
  if v_r.retorno_id is not null then
    v_lembrete := exists (select 1 from public.retornos rt
                           where rt.id = v_r.retorno_id and rt.tipo = 'lembrete');
    begin
      perform public.retorno_ao_falhar(
        p_rodada => p_rodada, p_passageiro => coalesce(p_passageiro, false),
        p_tentativa => v_r.tentativa, p_modo => v_modo);
    exception when others then
      raise warning 'retorno_ao_falhar_falhou: %', sqlerrm;
    end;
  end if;

  -- se a conversa ja saiu do modo nina (humano assumiu), nao mexe nela
  if v_modo is distinct from 'nina' then
    return;
  end if;

  -- novo (retornos): a rodada de lembrete nunca leva a conversa à equipe nem a arma
  if v_lembrete then
    return;
  end if;

  if coalesce(p_passageiro, false) and coalesce(v_r.tentativa, 1) < 3 then
    -- novo (retornos): a rodada pura de retorno não arma a conversa (a faixa 1 tenta de novo)
    if v_r.retorno_id is null or v_entradas > 0 then
      update public.conversas c
         set responder_apos = now() + interval '30 seconds'
       where c.id = v_r.conversa_id;
    end if;
  else
    update public.conversas c
       set modo = 'humano',
           aguardando_humano_desde = now(),
           motivo_humano = p_motivo,
           responder_apos = null
     where c.id = v_r.conversa_id;
    -- novo
    update public.rodadas r set foi_para_equipe = true where r.id = p_rodada;
    insert into public.conversa_eventos (conversa_id, tipo, motivo)
    values (v_r.conversa_id, 'passou', p_motivo);
  end if;
end;
$$;
revoke execute on function public.falhar_rodada(uuid, public.motivo_humano, boolean) from public, anon, authenticated;
grant execute on function public.falhar_rodada(uuid, public.motivo_humano, boolean) to service_role;

-- ---------------------------------------------------------------------
-- nina_passar_para_humano (base 0006): a trava compartilhada e a conversa antes da rodada.
-- ---------------------------------------------------------------------
create or replace function public.nina_passar_para_humano(p_rodada uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.rodadas; -- novo (travas da conversa): lida depois da trava da conversa
begin
  -- novo (travas da conversa): a trava compartilhada do modo teste e a conversa antes da rodada,
  -- na ordem de quem escreve na conversa (a mensagem da equipe e o Assumir travam a conversa e
  -- depois cancelam a rodada). Na ordem de antes (a rodada e depois a conversa), as duas ao mesmo
  -- tempo davam deadlock. A troca do modo teste trava a rodada antes da conversa, mas segura a
  -- exclusiva: com a compartilhada aqui, ela e esta funcao nunca rodam juntas.
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  perform 1 from public.conversas c
   where c.id = (select r.conversa_id from public.rodadas r where r.id = p_rodada)
     for update;
  v_r := public.rodada_rodando(p_rodada);
  update public.rodadas r set passou_humano = true where r.id = p_rodada;

  update public.conversas c
     set modo = 'humano',
         motivo_humano = 'nina_passou',
         aguardando_humano_desde = coalesce(c.aguardando_humano_desde, now()),
         responder_apos = null
   where c.id = v_r.conversa_id and c.modo = 'nina';

  -- novo
  if found then
    update public.rodadas r set foi_para_equipe = true where r.id = p_rodada;
    insert into public.conversa_eventos (conversa_id, tipo, motivo)
    values (v_r.conversa_id, 'passou', 'nina_passou');
  end if;
end;
$$;
revoke execute on function public.nina_passar_para_humano(uuid) from public, anon, authenticated;
grant execute on function public.nina_passar_para_humano(uuid) to service_role;

-- ---------------------------------------------------------------------
-- pegar_rodadas (base 0066): a limpeza das presas pega a conversa com skip locked antes da falhar_rodada.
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
    -- novo (travas da conversa): a falhar_rodada trava a conversa antes da rodada; aqui a rodada
    -- presa ja esta travada, entao a conversa vem com skip locked: ocupada (o worker terminando
    -- esta rodada, a equipe escrevendo), a presa fica para a passada seguinte, sem esperar
    perform 1 from public.conversas c
     where c.id = (select r.conversa_id from public.rodadas r where r.id = v_velha)
       for update skip locked;
    if found then
      perform public.falhar_rodada(v_velha, 'erro_provedor', true);
    end if;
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
