-- nina_permissao_no_chat_ajustes_5 (parte 5 de 6 do 3º envio da permissão no chat, PR #28): o
-- pedido. Cria a ligacao_permissao_registrar_destino (grava o pedido e o telefone; o servidor
-- reserva o pedido antes do envio à Meta, com o id provisório 'reserva:<uuid>') e a
-- ligacao_permissao_confirmar (confirma a reserva com o wamid ou a marca 'falhou'; devolve à fila
-- do worker a resposta e o status do pedido que chegaram antes dela e força o toque), e recria a
-- ligacao_permissao_registrar (a gravação é a da registrar_destino, sem o telefone).
-- É a v13 do 3º envio (nina_permissao_no_chat_ajustes, 23/11/2026, aprovada pelo Sol 6.2) em 6
-- partes, cada uma numa mensagem ao agente do Lovable. Os blocos das funções (o comentário, o corpo,
-- o revoke e o grant), o das colunas e o do gatilho são os da v13, byte a byte; só o cabeçalho e a
-- trava são da repartição. O porquê: o comentário de cada função, o docs/spec-ligacao-saida.md
-- (seção 3) e o docs/spec-retornos.md (seção 5).
-- Depende de: nina_permissao_no_chat_ajustes_4 (e das anteriores). Ordem: a 5ª das 6.
-- Com a main (265062e) no ar: a main não chama nenhuma das 3 (ela grava a ligacao_permissoes
-- direto); só o código do PR #28 chama.
-- Se parar depois desta: a registrar_destino entra antes da registrar, que a chama, e usa a coluna
-- telefone da parte 1; o relógio da parte 4 acorda o worker pelo evento que a confirmação devolve.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select x.nome, x.h, x.a, x.estado from (select e.nome, md5(p.prosrc) as h,
--   concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
--   p.procost, p.prorows, array_to_string(p.proconfig, ',')) as a, case when p.oid is null then
--   'ausente' when md5(p.prosrc) = e.hp then 'partida' when md5(p.prosrc) = e.he then 'envio'
--   else 'outro' end as estado from (values
--   ('ligacao_permissao_registrar_destino', null, '6e407bf7b47bc46bc95289ae09082a8a'),
--   ('ligacao_permissao_registrar', '5ab0532f7cd39862dffbb0ff41217d4d', '9a1015ad6ba6a07d6b620d602e5a3c6c'),
--   ('ligacao_permissao_confirmar', null, '34ed43eb072154704bc81325b47e231d'))
--   e(nome, hp, he) left join (pg_catalog.pg_proc p join pg_catalog.pg_namespace n
--   on n.oid = p.pronamespace and n.nspname = 'public') on p.proname = e.nome
--   union all select 'respostas com mensagem', count(*)::text, null, null
--   from public.ligacao_permissoes lp where lp.resposta_mensagem_id is not null
--   ) x order by 1
-- Antes: a ligacao_permissao_registrar 'partida', as 2 novas 'ausente', 0 respostas com mensagem;
-- depois: as 3 'envio'. Na coluna a, 't v f u f 100 0 search_path=""' nas 3 (as novas, só depois).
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
  c_parte   constant integer := 5;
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
-- ligacao_permissao_registrar_destino (nova, v4): a gravação da ligacao_permissao_registrar (o texto
-- dela da v3, a partir da base 0041), com o telefone para onde o pedido foi. O pedido gravado sem
-- telefone (pela função de antes, ou antes deste envio) não diz para que número foi: o servidor não
-- espera o lead por ele e consulta a Meta. v9 (7ª reconferência do Sol 6.2, achado 1): na reserva
-- ('reserva:<uuid>'), o uuid é o id do pedido, o identificador estável dela. v10 (8ª reconferência
-- do Sol 6.2, achado 3): trava a conversa antes de gravar o pedido. Duas reservas ao mesmo tempo na
-- mesma conversa pegavam as duas a trava KEY SHARE da conversa pela chave estrangeira (o pedido e a
-- rodada) e depois esperavam uma pela outra para o FOR UPDATE do gatilho de inserção da mensagem: o
-- deadlock (40P01) derrubava uma, antes do envio à Meta. v11 (9ª reconferência do Sol 6.2): só os
-- comentários (a resposta não confirma mais a reserva, e a trava do destino saiu); o telefone
-- continua gravado, para o painel saber que o pedido é do número atual do contato, e não serve
-- mais para casar a resposta. Só o servidor a chama (service_role).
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
-- ligacao_permissao_registrar (texto da base 0041; a v3 acrescentou a gravação que perde a corrida
-- pelo mesmo wamid sem erro). Acréscimo marcado "novo (permissão no chat, v4)": a gravação é a da
-- ligacao_permissao_registrar_destino, sem o telefone. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_permissao_registrar(
  p_conversa uuid,
  p_conexao uuid,
  p_wamid text,
  p_membro uuid,
  p_texto text,
  p_momento timestamptz)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- novo (permissão no chat, v4): o mesmo pedido, sem dizer para que número foi
  return public.ligacao_permissao_registrar_destino(p_conversa, p_conexao, p_wamid, p_membro,
                                                    p_texto, p_momento, null);
end;
$$;
revoke execute on function public.ligacao_permissao_registrar(uuid, uuid, text, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.ligacao_permissao_registrar(uuid, uuid, text, uuid, text, timestamptz) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_permissao_confirmar (nova, v8): registrar antes de enviar. O servidor grava o pedido (a
-- linha de ligacao_permissoes e a mensagem do chat) antes de chamar a Meta, pela
-- ligacao_permissao_registrar_destino, com o id provisório 'reserva:<uuid>' no lugar do wamid: com o
-- banco fora, nada sai. Depois da Meta, esta função confirma a reserva:
-- - com o wamid: a linha e a mensagem passam a ter o wamid (os status da Meta e a resposta do lead
--   casam por ele). A mensagem já nasce 'enviada', como a do pedido gravado depois do envio: um
--   estado 'enviando' poria a mensagem na fila do worker (pegar_envios), que a mandaria de novo como
--   texto depois de 2 min, e seguraria as outras saídas da conversa;
-- - sem o wamid (nulo): nada saiu (a Meta recusou o pedido, ou o servidor desistiu antes de
--   enviar). A mensagem fica 'falhou' (o gatilho mensagens_envio_falhou deixa o pedido de fora) e
--   a reserva não casa com resposta nenhuma; o painel volta a poder pedir, pela Meta.
-- Idempotente: a repetição devolve o id do pedido. Devolve o id da própria reserva quando ela ficou
-- confirmada (ou, sem o wamid, marcada 'falhou'), e nulo quando não: a reserva que não existe, a
-- que já tem outro wamid e o wamid que já é de outro pedido (esta reserva fica como está). Só o
-- servidor a chama (service_role).
-- v9 (7ª reconferência do Sol 6.2, achados 1 e 2): a reserva é achada pelo id (o uuid do
-- 'reserva:<uuid>', o identificador estável), e não pelo id_gateway, e é relida depois das travas.
-- A v8 devolvia o id do pedido que tinha o wamid, que podia ser outra reserva, e o servidor o tomava
-- por confirmado. v10 (8ª reconferência do Sol 6.2, achado 3): a ordem das travas das funções do
-- pedido: a conversa e o pedido (a v9 travava o pedido sem a conversa, e a mudança de status da
-- mensagem pode travar a conversa depois, pelo gatilho mensagens_apos_atualizar). v11 (9ª
-- reconferência do Sol 6.2): sem a trava do destino (pg_advisory_xact_lock pela conexão e pelo
-- número), que a resposta pelo número pedia; a resposta só casa pelo wamid, e esta confirmação é a
-- única que tira a reserva do id provisório. A reserva ainda provisória nunca tem resposta, e a
-- falha (sem o wamid) só confere que ela continua provisória.
-- v12 (10ª reconferência do Sol 6.2): a resposta que chega antes desta confirmação fica pendente
-- em eventos_webhook, e o worker a reaplica até 5 vezes (pegar_eventos_pendentes e falhar_evento,
-- base 0020); a confirmação lenta (a da requisição, a de segundo plano e a latência de cada uma)
-- chegava depois delas, e o evento esgotado não era mais pego: a resposta se perdia. Agora, na
-- mesma transação em que grava o wamid, ela devolve à fila os eventos dessa resposta:
-- - quais: os não processados desta conexão, recebidos desde a reserva (a resposta só existe
--   depois do envio à Meta, que vem depois da reserva; o índice dos pendentes, pelo recebido_em, os
--   acha), cujo corpo da Meta traz uma resposta de permissão (interactive.call_permission_reply)
--   que cita este wamid (context.id). Pendentes ou esgotados. A mensagem comum que cita o pedido, a
--   resposta a outro pedido e o evento já processado ficam como estão;
-- - como: as tentativas voltam a 0 e a trava (pego_em) fica vencida agora (now() menos os 2 min
--   dela): a pegar_eventos_pendentes o pega na próxima passada, e a motor_pendencias o mostra
--   vencido agora (o "pronto" dela é o maior entre a chegada mais 30 s e a trava mais 2 min), o que
--   conta para a chamada em curso do worker passar o bastão. A reaplicação não duplica nada: a resposta é
--   achada pelo wamid dela (uma mensagem por resposta);
-- - o toque: com algum evento devolvido, acorda o worker (acordar_motor, que sai depois do commit
--   pelo pg_net). Protegido: a falha do toque não desfaz a confirmação (o evento continua pronto, e
--   a próxima chamada o pega);
-- - uma vez por pedido: só na troca do id provisório pelo wamid. A repetição e a falha (sem o wamid)
--   não devolvem nada, e o evento cujo pedido nunca é confirmado continua com as 5 tentativas e
--   para nelas, até a limpeza de 30 dias.
-- E a trava do wamid (pg_advisory_xact_lock pela conexão e pelo wamid), pega antes de gravá-lo e
-- solta no commit. A ligacao_permissao_responder_destino sem pedido pega a mesma trava
-- (compartilhada) e relê o pedido: a resposta que chega depois da leitura dos eventos (o evento
-- dela ainda não estava gravado) espera o commit e casa na hora, em vez de voltar 0 com um evento
-- que esta confirmação não devolveu. A ordem: a conversa, o pedido, a trava do wamid, os eventos e,
-- por último, a linha do motor. A resposta pega a trava do wamid antes da conversa, mas só trava a
-- conversa quando acha o pedido com o wamid, e isso só acontece depois do commit desta confirmação:
-- as duas nunca esperam uma pela outra em ciclo.
-- v13 (11ª reconferência do Sol 6.2):
-- - o status também volta (achado 2): o 'sent', o 'delivered', o 'read' e o 'failed' do pedido
--   (entry[].changes[].value.statuses[], com o id = o wamid) que chegam antes desta confirmação não
--   acham a mensagem, ainda com o id provisório (atualizar_status devolve 0), e esgotam as 5
--   tentativas do mesmo jeito. O 'failed' perdido deixava o cartão 'enviada', e o painel
--   (saida.server.ts, pedidoFalhou) esperava o lead por até 24 h por um pedido que não chegou.
--   Agora eles voltam à fila com a regra dos de resposta (a conexão, desde a reserva, não
--   processados, uma vez por pedido) e são aplicados na ordem em que chegaram (a
--   pegar_eventos_pendentes pega pela ordem do id; a atualizar_status só anda para a frente, e o
--   'failed' só vale sobre a 'enviada');
-- - o toque forçado (achado 1): acordar_motor(true), que só espera 10 s desde o último toque e não
--   olha o worker_visto_em. A v12 chamava acordar_motor(false), que dá 'recente' com o worker
--   visto há menos de 40 s pelo now(), o começo desta transação. O worker só lê os eventos na 1ª
--   passada de cada chamada (ciclo.server.ts), e a chamada em curso só pede outra se a última
--   leitura das pendências dela (worker_visto_em + 41,5 s, rota do worker) já vê o evento
--   devolvido: a confirmação que esperou uma trava e fez o commit depois dessa leitura deixava o
--   evento sem ninguém. A hora real (clock_timestamp) no lugar do now() encolheria a janela, mas
--   não a fecha (a decisão continuaria dependendo da última leitura de uma chamada que já não lê
--   eventos) e pediria recriar o acordar_motor (base 0020: o toque do webhook, das telas e dos
--   relógios) ou copiar a regra dele aqui. Forçar custa, com o worker rodando, uma chamada a mais,
--   que o pg_net despacha depois da atual, só quando algum evento volta (uma vez por pedido). O
--   'recente' dos 10 s é um toque que acabou de sair: a chamada dele faz a última leitura das
--   pendências no worker_visto_em dela mais 41,5 s, pelo menos 31,5 s depois do começo desta
--   transação, que não espera nada depois do toque; ela vê o evento devolvido e pede a próxima. A
--   falha do toque, o toque que não chega e a confirmação que esperou travas por mais que isso
--   ficam com o relógio (relogio_retornos, v13), que acorda o worker a cada minuto enquanto houver
--   evento pronto.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_permissao_confirmar(
  p_conexao uuid,
  p_reserva text,
  p_wamid text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_reserva text := nullif(btrim(coalesce(p_reserva, '')), '');
  v_wamid   text := nullif(btrim(coalesce(p_wamid, '')), '');
  -- novo (permissão no chat, v9): o id da reserva e a linha relida
  v_id      uuid;
  v_p       public.ligacao_permissoes%rowtype;
  -- novo (permissão no chat, v10): a conversa da reserva (não muda depois de gravada)
  v_conv    uuid;
  -- novo (permissão no chat, v12): quantos eventos da resposta voltaram à fila
  v_eventos integer;
begin
  if p_conexao is null or v_reserva is null
     -- novo (permissão no chat, v9): o id provisório é 'reserva:' || o id do pedido
     or v_reserva !~ '^reserva:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_wamid like 'reserva:%' then
    raise exception using message = 'confirmacao_invalida', errcode = 'P0001';
  end if;
  v_id := substr(v_reserva, 9)::uuid;

  -- a conversa da reserva, sem travar a linha
  select p.conversa_id into v_conv from public.ligacao_permissoes p
   where p.id = v_id and p.conexao_id = p_conexao;
  if not found then
    -- a reserva não ficou gravada (o banco caiu antes dela)
    return null;
  end if;
  -- novo (permissão no chat, v10; 8ª reconferência do Sol 6.2, achado 3): a conversa antes do
  -- pedido, a ordem da ligacao_permissao_registrar_destino e da ligacao_permissao_responder_destino
  perform 1 from public.conversas c where c.id = v_conv for update;
  -- relida depois das travas: a confirmação repetida que gravou o wamid enquanto esta esperava
  select p.* into v_p from public.ligacao_permissoes p where p.id = v_id for update;

  if v_wamid is null then
    -- nada saiu: a mensagem fica 'falhou' (só a que ainda está como gravada, uma vez só). A reserva
    -- já confirmada com um wamid não falha: devolve nulo
    if v_p.id_gateway is distinct from v_reserva then
      return null;
    end if;
    update public.mensagens m
       set status = 'falhou', erro = 'pedido_nao_enviado', status_em = now()
     where m.id = v_p.mensagem_id and m.status = 'enviada';
    return v_p.id;
  end if;

  -- já confirmada com este wamid (a repetição)
  if v_p.id_gateway = v_wamid then
    return v_p.id;
  end if;
  -- já confirmada com outro wamid: não é esta confirmação
  if v_p.id_gateway is distinct from v_reserva then
    return null;
  end if;
  -- novo (permissão no chat, v12; 10ª reconferência do Sol 6.2): a trava do wamid, exclusiva, até
  -- o commit. A resposta sem pedido com este wamid pega a mesma (compartilhada) e relê o pedido: a
  -- que chega daqui até o commit espera e casa; a que chegou antes já deixou o evento gravado, e a
  -- devolução à fila (abaixo) o vê
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'nina_permissao_pedido:' || p_conexao::text || ':' || v_wamid, 0));
  -- o wamid já é de outro pedido: esta reserva fica como está
  if exists (select 1 from public.ligacao_permissoes p
              where p.conexao_id = p_conexao and p.id_gateway = v_wamid) then
    return null;
  end if;

  update public.ligacao_permissoes p set id_gateway = v_wamid where p.id = v_p.id;
  update public.mensagens m set id_gateway = v_wamid where m.id = v_p.mensagem_id;

  -- novo (permissão no chat, v12; 10ª reconferência do Sol 6.2): a resposta que chegou antes desta
  -- confirmação ficou pendente no webhook (pendente ou já com as 5 tentativas gastas). Volta à fila
  -- do worker: as tentativas a 0 e a trava vencida agora (pronta na hora, e vencida agora na
  -- motor_pendencias). Só os eventos não processados desta conexão, recebidos desde a reserva, com
  -- uma resposta de permissão que cita este wamid (o corpo da Meta: entry[].changes[].value.
  -- messages[], com o context.id e o interactive.type). Novo (permissão no chat, v13; 11ª
  -- reconferência do Sol 6.2): ou um status deste wamid (entry[].changes[].value.statuses[], com o
  -- id), que também não achava a mensagem com o id provisório: o 'failed' esgotado deixava o
  -- cartão 'enviada'
  update public.eventos_webhook e
     set tentativas = 0,
         pego_em = now() - interval '2 minutes'
   where e.conexao_id = p_conexao
     and e.processado_em is null
     and e.recebido_em >= v_p.criado_em
     and (e.payload @> jsonb_build_object('entry', jsonb_build_array(jsonb_build_object(
            'changes', jsonb_build_array(jsonb_build_object(
              'value', jsonb_build_object('messages', jsonb_build_array(jsonb_build_object(
                'context', jsonb_build_object('id', v_wamid),
                'interactive', jsonb_build_object('type', 'call_permission_reply')))))))))
          or e.payload @> jsonb_build_object('entry', jsonb_build_array(jsonb_build_object(
            'changes', jsonb_build_array(jsonb_build_object(
              'value', jsonb_build_object('statuses', jsonb_build_array(jsonb_build_object(
                'id', v_wamid)))))))));
  get diagnostics v_eventos = row_count;
  -- com algum evento devolvido, o worker acorda (o pedido sai pelo pg_net depois do commit). A
  -- falha do toque não desfaz a confirmação: o evento continua pronto para a próxima chamada.
  -- Novo (permissão no chat, v13; 11ª reconferência do Sol 6.2): o toque forçado (p_renovar: só
  -- espera 10 s desde o último toque, sem olhar o worker_visto_em). Com p_renovar falso, o worker
  -- visto há menos de 40 s pelo now() (o começo desta transação) dava 'recente', e a chamada dele,
  -- que só lê os eventos na 1ª passada, podia já ter feito a última leitura das pendências
  if v_eventos > 0 then
    begin
      perform public.acordar_motor(true);
    exception when others then
      raise warning 'permissao_toque_falhou: %', sqlerrm;
    end;
  end if;
  return v_p.id;
end;
$$;
revoke execute on function public.ligacao_permissao_confirmar(uuid, text, text) from public, anon, authenticated;
grant execute on function public.ligacao_permissao_confirmar(uuid, text, text) to service_role;
