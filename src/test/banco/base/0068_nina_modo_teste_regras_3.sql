-- nina_modo_teste_regras_3 (parte 3 de 5 do 4º envio do modo teste, 27/11/2026: as ligações e o pedido de permissão).
-- A trava do modo teste no banco (docs/spec-modo-teste.md, seções 2 e 3): com o modo ligado, a Ciranda
-- não manda nada automático a quem está fora da lista. A trava consultiva do modo teste (a chave
-- hashtextextended('nina_modo_teste', 0)): a troca de estado (as funções do admin e a
-- modo_teste_fechar, do nina_modo_teste_funcoes) pega a exclusiva; quem produz uma bolha da Ciranda na
-- fila, decide uma saída automática ou trava linhas que a troca também trava pega a compartilhada
-- como primeira instrução, antes de qualquer linha, e só depois lê o modo e a lista.
-- O 4º envio vai em 5 partes, cada uma numa mensagem ao agente do Lovable, em ordem: 1. a fila e as
-- rodadas; 2. os retornos e o Devolver; 3. as ligações e o pedido de permissão; 4. os produtores da
-- fila e a equipe; 5. a entrada do webhook e os gatilhos. Recria 22 funções, a partir do texto mais
-- recente de cada uma na base, com a mesma assinatura, os mesmos atributos e os mesmos grants (os
-- acréscimos marcados "novo (modo teste)"), e cria 2 gatilhos. Com o modo desligado (o padrão, nas
-- cópias e em quem já usa), tudo faz o mesmo de antes. O modo só liga com a parte 5
-- (modo_teste_definir recusa com 'modo_teste_incompleto' sem o gatilho mensagens_sem_resposta):
-- parar no meio não muda nada.
-- Depende de: nina_modo_teste_funcoes. Vai depois da revisão final do código da fase B e antes de
-- publicar a tela que liga o modo, junto com o deploy da nina-worker e da nina-ligacoes.
-- Nenhuma tabela nem coluna muda, nada é semeado, sem tempo real, sem gatilho em auth.users: a
-- preparar_copia() não muda. Só acrescenta (as recriadas mantêm a assinatura). Pode rodar duas
-- vezes. Sem BEGIN/COMMIT.
-- Esta parte: ligacao_iniciar de 8 argumentos e ligacao_iniciar_saida de 4 (base 0039;
-- compartilhada): recusam 'fora_do_teste'; ligacao_permissao_registrar_destino (base 0052;
-- compartilhada): recusa a reserva; ligacao_avisar_falha (base 0050), ligacao_encerrar (base 0035) e
-- ligacao_rearmar_depois (base 0033): só a compartilhada.
-- Depende de: nina_modo_teste_regras_2 (e das anteriores). Ordem: a 3ª das 5.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado from (values
--   ('ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean)', 'a806d7fa12f46059f907365f1399ea40', 'aab5436e1ddb2f47988d432a33e77b53'),
--   ('ligacao_iniciar_saida(uuid, uuid, timestamptz, text)', '26d6fe1cc71355e56cfa024258a0ec3a', '985820ac80e0c1b9c958ada03f92f104'),
--   ('ligacao_permissao_registrar_destino(uuid, uuid, text, uuid, text, timestamptz, text)', '6e407bf7b47bc46bc95289ae09082a8a', '051de99ef81533237dae95814921efe2'),
--   ('ligacao_avisar_falha(uuid, text)', '919d4c4323201820d557ffc62fdebcd1', 'f6d5cf30b57d9bfd5f175af81de6bcda'),
--   ('ligacao_encerrar(text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer)', '32ddb003efbaacd157ac8b153d64f691', 'c8e3fea872db9071360544d8f49771d1'),
--   ('ligacao_rearmar_depois(uuid)', '4750a40dd64ca9f06a9de387538817da', '5ac465e435fd58a7b8f9d8151452f559'))
--   e(nome, hp, he) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   order by 1
-- Antes: as 6 'partida'. Depois: as 6 'envio'. Se o agente do Lovable reformatar um
-- corpo, sai 'outro': comparar o arquivo de drizzle/ com este e só seguir se a diferença for de
-- forma.

-- ---------------------------------------------------------------------
-- Trava: a mesma nas 5 partes, salvo o c_parte. Sem o nina_modo_teste_funcoes, para
-- (falta_nina_modo_teste_funcoes). Sem uma parte anterior (uma função dela ainda com o texto de
-- partida), para (falta_parte_anterior_do_modo_teste). Com uma das 22 recriadas mudada por outra
-- entrega (a de parte anterior sem o texto deste envio; a desta ou de uma seguinte sem o de partida
-- nem o deste envio; ou com outros atributos de execução), para (funcao_mudou_antes_do_modo_teste).
-- Com um dos 2 gatilhos com outra definição, para (gatilho_mudou_antes_do_modo_teste).
-- ---------------------------------------------------------------------
do $$
declare
  c_parte constant integer := 3;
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
  -- as 22 recriadas: a parte, a assinatura, o md5 do corpo de partida (h_partida, o da base citada no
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
-- ligacao_iniciar, a de 8 argumentos, o início da ligação de entrada (texto da base 0039).
-- Acréscimo marcado "novo (modo teste)": com o modo ligado, quem liga fora do teste é recusado com
-- o motivo próprio 'fora_do_teste', pelos identificadores do início (também antes de existir
-- contato: nina_atende_ids), sem gravar contato, conversa, mensagem nem ligação. A ligação que já
-- foi gravada (a repetição do mesmo início) segue: a que está em curso vai até o fim. O pós-chamada
-- (a de 7 argumentos, base 0035) não muda: o servidor já ignora o pós-chamada da ligação que o
-- início recusou. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_iniciar(
  p_conexao uuid,
  p_ids jsonb,
  p_nome_whatsapp text,
  p_id_externo text,
  p_agente uuid,
  p_direcao public.ligacao_direcao,
  p_momento timestamptz,
  p_conferir_conta boolean)
returns table (ligacao_id uuid, conversa_id uuid, permitida boolean, motivo text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ext     text := nullif(btrim(coalesce(p_id_externo, '')), '');
  v_lig     public.ligacoes%rowtype;
  v_limite  integer;
  v_contato uuid;
  v_qtd     integer;
  v_msg     uuid;
  v_conv    uuid;
  v_simult  integer;
  v_dia     integer;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if v_ext is null or p_momento is null or p_conexao is null then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  if p_direcao is distinct from 'entrada'::public.ligacao_direcao then
    raise exception using message = 'direcao_nao_suportada', errcode = 'P0001';
  end if;

  select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
  if found then
    return query select v_lig.id, v_lig.conversa_id, true, null::text;
    return;
  end if;

  -- novo (modo teste): ligado, quem liga fora do teste não é atendido (nada é gravado)
  if not public.nina_atende_ids(p_ids) then
    return query select null::uuid, null::uuid, false, 'fora_do_teste'::text;
    return;
  end if;

  -- o limite por contato, só para quem já é contato (sem criar ninguém)
  select ci.contato_id into v_contato
    from public.contato_identificadores ci
    join jsonb_array_elements(coalesce(p_ids, '[]'::jsonb)) e
      on ci.tipo::text = e ->> 'tipo' and ci.valor = e ->> 'valor'
   limit 1;
  if v_contato is not null then
    -- uma ligação por vez por contato até o fim desta transação: duas que chegam juntas não
    -- passam as duas pelo limite
    perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_contato:' || v_contato::text, 0));
    -- outra chamada gravou esta mesma ligação enquanto esperava a trava
    select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
    if found then
      return query select v_lig.id, v_lig.conversa_id, true, null::text;
      return;
    end if;
    select cf.ligacoes_por_contato into v_limite from public.configuracao cf where cf.id = 1;
    -- só as que foram atendidas e as que estão em curso contam: quem só teve falhas pode tentar
    -- de novo. As duas direções contam (a ligação de saída soma no mesmo limite)
    select count(*) into v_qtd
      from public.ligacoes l
      join public.conversas c on c.id = l.conversa_id
     where c.contato_id = v_contato
       and l.status <> 'nao_completada'
       and l.iniciada_em > p_momento - interval '24 hours';
    if v_qtd >= coalesce(v_limite, 10) then
      return query select null::uuid, null::uuid, false, 'limite_por_contato'::text;
      return;
    end if;
  end if;

  -- os limites da conta, nas duas direções e de todos os agentes (cada agente na ElevenLabs só conta
  -- as dele): só no início da ligação (o pós-chamada que grava uma ligação que já aconteceu não é
  -- recusado). A mesma trava da saída, depois da do contato (Sol, PR #26)
  if coalesce(p_conferir_conta, false) then
    perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_conta', 0));
    select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
    if found then
      return query select v_lig.id, v_lig.conversa_id, true, null::text;
      return;
    end if;
    select cf.ligacoes_simultaneas, cf.ligacoes_por_dia into v_simult, v_dia
      from public.configuracao cf where cf.id = 1;
    select count(*) into v_qtd
      from public.ligacoes l
     where l.status = 'em_andamento'
       and l.iniciada_em > now() - interval '32 minutes';
    if v_simult is not null and v_qtd >= v_simult then
      return query select null::uuid, null::uuid, false, 'limite_simultaneas'::text;
      return;
    end if;
    select count(*) into v_qtd
      from public.ligacoes l
     where l.status <> 'nao_completada'
       and l.iniciada_em >= ((p_momento at time zone 'America/Sao_Paulo')::date)::timestamp
                            at time zone 'America/Sao_Paulo';
    if v_dia is not null and v_qtd >= v_dia then
      return query select null::uuid, null::uuid, false, 'limite_por_dia'::text;
      return;
    end if;
  end if;

  select r.mensagem_id, r.conversa_id into v_msg, v_conv
    from public.registrar_entrada(
      p_conexao, coalesce(p_ids, '[]'::jsonb), coalesce(p_nome_whatsapp, ''),
      jsonb_build_object(
        'id_externo', 'ligacao:' || v_ext,
        'tipo', 'ligacao',
        'texto', public.rotulo_da_ligacao('em_andamento', null),
        'momento', p_momento)) r;
  if v_conv is null then
    raise exception using message = 'conversa_nao_criada', errcode = 'P0001';
  end if;

  insert into public.ligacoes (conversa_id, mensagem_id, conexao_id, agente_id, direcao, id_externo, iniciada_em)
  values (v_conv, v_msg, p_conexao, p_agente, p_direcao, v_ext, p_momento)
  on conflict (id_externo) do nothing
  returning * into v_lig;
  if v_lig.id is null then
    -- outra chamada gravou a mesma agora há pouco
    select l.* into v_lig from public.ligacoes l where l.id_externo = v_ext;
  end if;

  return query select v_lig.id, v_lig.conversa_id, true, null::text;
end;
$$;
revoke execute on function public.ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_iniciar_saida, a de 4 argumentos, a reserva da ligação de saída (o Ligar e o "ligar com
-- um agente"; texto da base 0039). Acréscimo marcado "novo (modo teste)": com o modo ligado, a
-- conversa de quem está fora do teste é recusada com o motivo 'fora_do_teste', antes de qualquer
-- trava e sem gravar nada. A de 3 argumentos (base 0036), que o código de hoje não chama, não
-- muda. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_iniciar_saida(
  p_conversa uuid,
  p_agente uuid,
  p_momento timestamptz,
  p_objetivo text)
returns table (ligacao_id uuid, id_externo text, permitida boolean, motivo text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_conv    public.conversas%rowtype;
  v_conexao uuid;
  v_limite  integer;
  v_qtd     integer;
  v_lig     uuid := gen_random_uuid();
  v_ext     text;
  v_msg     uuid;
  v_obj     text := nullif(btrim(coalesce(p_objetivo, '')), '');
  v_simult  integer;
  v_dia     integer;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if p_conversa is null or p_momento is null then
    raise exception using message = 'ligacao_invalida', errcode = 'P0001';
  end if;
  if v_obj is not null and char_length(v_obj) > 500 then
    raise exception using message = 'objetivo_invalido', errcode = 'P0001';
  end if;

  -- a conexão ativa da Meta com as ligações ativas, travada para leitura até o fim desta transação:
  -- uma desativação (ou outra ativação) que grava na conexão espera, e a que já gravou é vista
  select cx.id into v_conexao
    from public.conexoes cx
   where cx.ativa and cx.gateway = 'meta'
   limit 1
     for share;
  if v_conexao is null then
    return query select null::uuid, null::text, false, 'sem_conexao'::text;
    return;
  end if;
  if not exists (select 1 from public.conexoes cx
                  where cx.id = v_conexao
                    and cx.parametros -> 'ligacoes' ->> 'situacao' = 'ativa') then
    return query select null::uuid, null::text, false, 'sem_ligacoes'::text;
    return;
  end if;

  select c.* into v_conv from public.conversas c where c.id = p_conversa;
  if not found then
    return query select null::uuid, null::text, false, 'conversa_nao_encontrada'::text;
    return;
  end if;

  -- novo (modo teste): ligado, a Ciranda não liga para quem está fora do teste (nada é gravado)
  if not public.nina_atende(p_conversa) then
    return query select null::uuid, null::text, false, 'fora_do_teste'::text;
    return;
  end if;

  -- o agente escolhido, travado para leitura até o fim desta transação, e com o agente na
  -- ElevenLabs: o apagar (ligacao_agente_soltar) espera esta reserva, ou já soltou o agente e ela
  -- recusa (Sol, PR #26). Nulo = a primeira versão das ligações, sem linha
  if p_agente is not null then
    perform 1 from public.ligacao_agentes a
     where a.id = p_agente and a.id_externo is not null
       for share;
    if not found then
      return query select null::uuid, null::text, false, 'agente_indisponivel'::text;
      return;
    end if;
  end if;

  -- uma ligação por vez por contato até o fim desta transação (a mesma trava da entrada)
  perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_contato:' || v_conv.contato_id::text, 0));

  if exists (select 1 from public.ligacoes l
              where l.conversa_id = p_conversa and l.status = 'em_andamento'
                and public.ligacao_teto(l.iniciada_em, l.agente_id) > now()) then
    return query select null::uuid, null::text, false, 'ligacao_em_andamento'::text;
    return;
  end if;

  -- os limites da conta valem para todos os agentes juntos (cada agente na ElevenLabs só conta as
  -- dele): uma saída registrada por vez na conta, até o fim desta transação
  perform pg_advisory_xact_lock(hashtextextended('nina_ligacao_conta', 0));
  select cf.ligacoes_simultaneas, cf.ligacoes_por_dia into v_simult, v_dia
    from public.configuracao cf where cf.id = 1;
  -- em andamento dentro do teto mais longo (30 min + 2): a duração do agente é editável, e a que
  -- ficou na ElevenLabs pode ser maior que a gravada aqui (Sol, PR #26)
  select count(*) into v_qtd
    from public.ligacoes l
   where l.status = 'em_andamento'
     and l.iniciada_em > now() - interval '32 minutes';
  if v_simult is not null and v_qtd >= v_simult then
    return query select null::uuid, null::text, false, 'limite_simultaneas'::text;
    return;
  end if;
  select count(*) into v_qtd
    from public.ligacoes l
   where l.status <> 'nao_completada'
     and l.iniciada_em >= ((p_momento at time zone 'America/Sao_Paulo')::date)::timestamp
                          at time zone 'America/Sao_Paulo';
  if v_dia is not null and v_qtd >= v_dia then
    return query select null::uuid, null::text, false, 'limite_por_dia'::text;
    return;
  end if;

  select cf.ligacoes_por_contato into v_limite from public.configuracao cf where cf.id = 1;
  select count(*) into v_qtd
    from public.ligacoes l
    join public.conversas c on c.id = l.conversa_id
   where c.contato_id = v_conv.contato_id
     and l.status <> 'nao_completada'
     and l.iniciada_em > p_momento - interval '24 hours';
  if v_qtd >= coalesce(v_limite, 10) then
    return query select null::uuid, null::text, false, 'limite_por_contato'::text;
    return;
  end if;

  -- a conversa como estava, travada (o gatilho da mensagem trava a mesma linha)
  select c.* into v_conv from public.conversas c where c.id = p_conversa for update;

  v_ext := 'saida-' || v_lig::text;
  insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status,
                                id_externo, momento)
  values (p_conversa, v_conexao, 'entrada', 'lead', 'ligacao',
          public.rotulo_da_ligacao('em_andamento', null), 'recebida',
          'ligacao:' || v_ext, p_momento)
  returning id into v_msg;

  -- a ligação feita pela empresa não é fala do lead: só a mensagem e a espera da Ciranda ficam
  update public.conversas c
     set nao_lidas = v_conv.nao_lidas,
         ultima_do_lead_em = v_conv.ultima_do_lead_em,
         aguardando_humano_desde = v_conv.aguardando_humano_desde
   where c.id = p_conversa;

  insert into public.ligacoes (id, conversa_id, mensagem_id, conexao_id, agente_id, direcao,
                               id_externo, iniciada_em, objetivo)
  values (v_lig, p_conversa, v_msg, v_conexao, p_agente, 'saida', v_ext, p_momento, v_obj);

  return query select v_lig, v_ext, true, null::text;
end;
$$;
revoke execute on function public.ligacao_iniciar_saida(uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.ligacao_iniciar_saida(uuid, uuid, timestamptz, text) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_permissao_registrar_destino (texto da base 0052). Acréscimo marcado "novo (modo teste)":
-- com o modo ligado, a reserva nova do pedido de permissão para ligar ('reserva:<uuid>', gravada
-- antes do envio à Meta) para quem está fora do teste é recusada com o erro 'fora_do_teste', sem
-- gravar nada: o pedido não sai. A gravação de um pedido que já saiu (com o wamid) e a repetição de
-- uma reserva que já existe não mudam. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_permissao_registrar_destino(
  p_conversa uuid,
  p_conexao uuid,
  p_wamid text,
  p_membro uuid,
  p_texto text,
  p_momento timestamptz,
  p_telefone text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_wamid text := nullif(btrim(coalesce(p_wamid, '')), '');
  v_texto text := nullif(btrim(coalesce(p_texto, '')), '');
  -- o número só com dígitos (o check ligacao_permissoes_telefone); vazio vale como sem telefone
  v_tel   text := nullif(regexp_replace(coalesce(p_telefone, ''), '[^0-9]', '', 'g'), '');
  v_id    uuid;
  v_msg   uuid;
  v_rod   uuid;
  -- novo (permissão no chat, v9): o id do pedido reservado (o uuid do 'reserva:<uuid>')
  v_reserva uuid;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if p_conversa is null or p_conexao is null or v_wamid is null or v_texto is null
     or p_momento is null then
    raise exception using message = 'pedido_invalido', errcode = 'P0001';
  end if;
  -- novo (permissão no chat, v10; 8ª reconferência do Sol 6.2, achado 3): a conversa travada antes
  -- do pedido, como o gatilho de inserção da mensagem a trava (FOR UPDATE). A 2ª gravação na mesma
  -- conversa espera aqui, sem nenhuma trava, a 1ª terminar. A ordem é a das outras funções do
  -- pedido (a confirmação e a resposta): a conversa, depois o pedido
  perform 1 from public.conversas c where c.id = p_conversa for update;
  -- novo (permissão no chat, v9): o identificador estável da reserva. O uuid do id provisório
  -- 'reserva:<uuid>' é o id do pedido (a linha de ligacao_permissoes), que não muda quando o
  -- id_gateway vira o wamid: a confirmação acha a própria reserva por ele, também na repetição,
  -- depois de já ter gravado o wamid (a v8 a procurava pelo id_gateway e, sem achar, devolvia o
  -- pedido que tinha o wamid, de outra reserva). Só o uuid em minúsculas, no formato canônico: o
  -- id_gateway da reserva é sempre 'reserva:' || id
  if v_wamid like 'reserva:%' then
    if substr(v_wamid, 9) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception using message = 'pedido_invalido', errcode = 'P0001';
    end if;
    v_reserva := substr(v_wamid, 9)::uuid;
    -- novo (modo teste): ligado, a reserva nova para quem está fora do teste é recusada antes de
    -- gravar (o servidor não chama a Meta). A reserva que já existe (a repetição) segue
    if not exists (select 1 from public.ligacao_permissoes p where p.id = v_reserva)
       and not public.nina_atende(p_conversa) then
      raise exception using message = 'fora_do_teste', errcode = 'P0001';
    end if;
    -- a reserva repetida (ou já confirmada, com o wamid no id_gateway) não grava outra: o conflito
    -- pode ser o do id
    insert into public.ligacao_permissoes (id, conversa_id, conexao_id, id_gateway, pedido_por,
                                           pedido_em, telefone)
    values (v_reserva, p_conversa, p_conexao, v_wamid, p_membro, p_momento, v_tel)
    on conflict do nothing;
    select p.id, p.mensagem_id into v_id, v_msg from public.ligacao_permissoes p
     where p.id = v_reserva and p.conexao_id = p_conexao and p.conversa_id = p_conversa
     for update;
    if v_id is null then
      -- o uuid já é de um pedido de outra conversa ou de outra conexão
      raise exception using message = 'pedido_invalido', errcode = 'P0001';
    end if;
    if v_msg is not null then
      return v_id;
    end if;
  else
    -- duas gravações do mesmo wamid ao mesmo tempo passavam as duas pela leitura antes do 1º
    -- insert, e a segunda caía no índice único (ligacao_permissoes_id_gateway). O insert não falha
    -- no conflito (a segunda espera a primeira terminar) e o pedido é lido depois, travado: a
    -- segunda vê a mensagem que a primeira gravou e devolve o mesmo id (o telefone fica o da
    -- primeira).
    insert into public.ligacao_permissoes (conversa_id, conexao_id, id_gateway, pedido_por,
                                           pedido_em, telefone)
    values (p_conversa, p_conexao, v_wamid, p_membro, p_momento, v_tel)
    on conflict (conexao_id, id_gateway) where id_gateway is not null do nothing;

    select p.id, p.mensagem_id into v_id, v_msg from public.ligacao_permissoes p
     where p.conexao_id = p_conexao and p.id_gateway = v_wamid
     for update;
    if v_msg is not null then
      return v_id;
    end if;
  end if;

  -- a mensagem do pedido: de saída e já enviada (o gatilho não a põe na fila nem confere a janela);
  -- origem 'nina' não muda o modo da conversa; o status da Meta casa pelo id_gateway. A mensagem da
  -- Ciranda exige rodada (mensagens_nina_rodada): uma rodada já concluída, sem passos, como a do aviso
  -- de ligação não completada (base 0028). É uma rodada administrativa (sem passos, sem retorno e sem
  -- entrada do lead): a tentativa da pegar_rodadas e da pegar_rodadas_com_retornos, a pilha andando
  -- da relogio_retornos e o pedido de texto do áudio (no servidor) não a contam
  insert into public.rodadas (conversa_id, status, contexto_versao_id, provedor, modelo,
                              passos, tentativa, passou_humano, iniciada_em, terminada_em)
  values (p_conversa, 'concluida', (select max(cv.id) from public.contexto_versoes cv), null, null,
          0, 1, false, now(), now())
  returning id into v_rod;
  insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status,
                                id_gateway, autor_membro_id, rodada_id, momento)
  values (p_conversa, p_conexao, 'saida', 'nina', 'permissao_ligacao', v_texto, 'enviada',
          v_wamid, p_membro, v_rod, p_momento)
  returning id into v_msg;
  update public.ligacao_permissoes p set mensagem_id = v_msg where p.id = v_id;
  return v_id;
end;
$$;
revoke execute on function public.ligacao_permissao_registrar_destino(uuid, uuid, text, uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.ligacao_permissao_registrar_destino(uuid, uuid, text, uuid, text, timestamptz, text) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_avisar_falha (texto da base 0050), produtora: põe o aviso da ligação que não completou na
-- fila. Acréscimo marcado "novo (modo teste)": a trava compartilhada no começo. Mesma assinatura e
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
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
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
-- ligacao_encerrar (texto da base 0035), o fim da ligação (pós-chamada). Acréscimo marcado "novo (modo
-- teste)": a trava compartilhada do modo teste como primeira instrução, antes da conversa e do
-- registro da ligação (a troca de estado trava o registro solto antes da conversa). Mesma
-- assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_encerrar(
  p_id_externo text,
  p_status public.ligacao_status,
  p_encerrada_em timestamptz,
  p_duracao_s integer,
  p_motivo_fim text,
  p_resumo text,
  p_transcricao jsonb,
  p_custo_creditos integer)
returns table (ligacao_id uuid, conversa_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_lig    public.ligacoes%rowtype;
  v_rotulo text;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if p_status is null or p_status = 'em_andamento' then
    raise exception using message = 'status_invalido', errcode = 'P0001';
  end if;

  select l.* into v_lig from public.ligacoes l
   where l.id_externo = nullif(btrim(coalesce(p_id_externo, '')), '')
   for update;
  if not found then
    return;
  end if;

  if not (v_lig.status = 'concluida' and p_status <> 'concluida') then
    update public.ligacoes l
       set status = p_status,
           encerrada_em = coalesce(p_encerrada_em, l.encerrada_em, now()),
           duracao_s = coalesce(p_duracao_s, l.duracao_s),
           motivo_fim = coalesce(left(nullif(btrim(coalesce(p_motivo_fim, '')), ''), 300), l.motivo_fim),
           resumo = coalesce(left(nullif(btrim(coalesce(p_resumo, '')), ''), 4000), l.resumo),
           transcricao = case
             when jsonb_typeof(p_transcricao) = 'array' and jsonb_array_length(p_transcricao) > 0 then p_transcricao
             else l.transcricao end,
           custo_creditos = coalesce(p_custo_creditos, l.custo_creditos)
     where l.id = v_lig.id
     returning * into v_lig;

    -- a ligação feita pela empresa e atendida abre a janela de 24 h da Meta, como uma fala do
    -- lead; a não atendida não abre (o ligacao_iniciar_saida desfez a marca da entrada)
    if v_lig.direcao = 'saida' and v_lig.status = 'concluida' then
      update public.conversas c
         set ultima_do_lead_em = greatest(c.ultima_do_lead_em, v_lig.iniciada_em)
       where c.id = v_lig.conversa_id;
    end if;

    v_rotulo := public.rotulo_da_ligacao(v_lig.status, v_lig.duracao_s);
    if v_lig.mensagem_id is not null then
      update public.mensagens m set texto = v_rotulo
       where m.id = v_lig.mensagem_id and m.texto is distinct from v_rotulo;
      update public.conversas c set ultima_mensagem_preview = v_rotulo
       where c.id = v_lig.conversa_id and c.ultima_mensagem_id = v_lig.mensagem_id
         and c.ultima_mensagem_preview is distinct from v_rotulo;
    end if;
  end if;

  return query select v_lig.id, v_lig.conversa_id;
end;
$$;
revoke execute on function public.ligacao_encerrar(text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.ligacao_encerrar(text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_rearmar_depois (texto da base 0033). Acréscimo marcado "novo (modo teste)": a trava
-- compartilhada do modo teste como primeira instrução: a conversa e o registro na ordem da troca de
-- estado, e a conversa rearmada no meio de uma troca é vista por ela. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_rearmar_depois(p_ligacao uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l   public.ligacoes;
  v_c   public.conversas;
  v_rod uuid;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  select * into v_l from public.ligacoes l where l.id = p_ligacao;
  if not found or v_l.status <> 'concluida' or v_l.passou_equipe
     or v_l.conversa_id is null or v_l.mensagem_id is null then
    return false;
  end if;

  -- trava a conversa: o pegar_rodadas e esta função não se cruzam
  select * into v_c from public.conversas c where c.id = v_l.conversa_id for update;
  if not found or v_c.modo <> 'nina' then
    return false;
  end if;

  select m.rodada_id into v_rod from public.mensagens m where m.id = v_l.mensagem_id;
  if v_rod is not null then
    -- só a rodada concluída vazia (a D7 da ligação ainda em andamento) solta o registro
    if not exists (select 1 from public.rodadas r
                    where r.id = v_rod and r.status = 'concluida' and r.passos = 0)
       or exists (select 1 from public.mensagens s
                   where s.rodada_id = v_rod and s.direcao = 'saida') then
      return false;
    end if;
    update public.mensagens m set rodada_id = null where m.id = v_l.mensagem_id;
  end if;

  update public.conversas c
     set responder_apos = least(coalesce(c.responder_apos, now()), now())
   where c.id = v_c.id;
  return true;
end;
$$;

revoke execute on function public.ligacao_rearmar_depois(uuid) from public, anon, authenticated;
grant execute on function public.ligacao_rearmar_depois(uuid) to service_role;