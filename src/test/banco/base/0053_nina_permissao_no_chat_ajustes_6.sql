-- nina_permissao_no_chat_ajustes_6 (parte 6 de 6 do 3º envio da permissão no chat, PR #28): a
-- resposta e o rearme. Recria a devolver_para_nina (o pedido e a resposta não contam como a última
-- saída e a última entrada); cria a ligacao_permissao_responder_destino (a resposta casa só com o
-- pedido que tem o wamid citado; cada resposta é uma mensagem do chat, e o pedido segue a decisão
-- mais recente; não arma a Ciranda, não mexe na janela de 24 h nem no "Precisam de você", conta como
-- não lida e apaga o lembrete pendente); recria a ligacao_permissao_responder (a resposta é a da
-- responder_destino, sem o wamid da resposta) e a concluir_envio (no eco duplicado, o rearme não
-- corta na rodada administrativa, e a resposta ao pedido não arma).
-- É a v13 do 3º envio (nina_permissao_no_chat_ajustes, 23/11/2026, aprovada pelo Sol 6.2) em 6
-- partes, cada uma numa mensagem ao agente do Lovable. Os blocos das funções (o comentário, o corpo,
-- o revoke e o grant), o das colunas e o do gatilho são os da v13, byte a byte; só o cabeçalho e a
-- trava são da repartição. O porquê: o comentário de cada função, o docs/spec-ligacao-saida.md
-- (seção 3) e o docs/spec-retornos.md (seção 5).
-- Depende de: nina_permissao_no_chat_ajustes_5 (e das anteriores). Ordem: a 6ª e última; depois
-- dela o banco tem a v13 inteira, e o merge do PR #28 espera só o types.ts regenerado.
-- Com a main (265062e) no ar: a main não chama as 2 da resposta, e a devolver_para_nina dá o mesmo
-- de antes (a main não grava o pedido nem a resposta). A concluir_envio também, salvo a diferença
-- de propósito da v13 (v6): a rodada administrativa do aviso de ligação não completada não faz mais
-- a fala solta parecer lida no rearme do eco duplicado.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select x.nome, x.h, x.a, x.estado from (select e.nome, md5(p.prosrc) as h,
--   concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
--   p.procost, p.prorows, array_to_string(p.proconfig, ',')) as a, case when p.oid is null then
--   'ausente' when md5(p.prosrc) = e.hp then 'partida' when md5(p.prosrc) = e.he then 'envio'
--   else 'outro' end as estado from (values
--   ('devolver_para_nina', '9e28854fd0de22c7469a61efc2807318', '78a60056dc100091ec77b48e5ee89ed8'),
--   ('ligacao_permissao_responder_destino', null, '20ccc29aa058e9cac89072d995b80438'),
--   ('ligacao_permissao_responder', 'abeb0948e01552981aa762e41a82199d', 'bc7e12f5d82164cbd447c3e4a944efcb'),
--   ('concluir_envio', '9b36e733ae0979a150cb9545da59611a', '48e7bcaadc921202151d56d1b062ee75'))
--   e(nome, hp, he) left join (pg_catalog.pg_proc p join pg_catalog.pg_namespace n
--   on n.oid = p.pronamespace and n.nspname = 'public') on p.proname = e.nome
--   union all select 'respostas com mensagem', count(*)::text, null, null
--   from public.ligacao_permissoes lp where lp.resposta_mensagem_id is not null
--   ) x order by 1
-- Antes: as 3 recriadas 'partida', a nova 'ausente', 0 respostas com mensagem; depois: as 4
-- 'envio'. Na coluna a, 't v f u f 100 0 search_path=""' nas 4 (a nova, só depois).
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
  c_parte   constant integer := 6;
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
-- devolver_para_nina (texto da base 0006). Acréscimos marcados "novo (permissão no chat)": o pedido
-- não conta como a última saída, nem a resposta como a última entrada.
-- ---------------------------------------------------------------------
create or replace function public.devolver_para_nina(p_conversa uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_membro uuid := public.membro_atual();
  v_ult_entrada timestamptz;
  v_ult_saida   timestamptz;
  v_janela      boolean;
  v_modo        public.conversa_modo;
begin
  select (not exists (select 1 from public.conexoes cx where cx.ativa and cx.oficial))
         or (c.ultima_do_lead_em is not null and c.ultima_do_lead_em + interval '24 hours' > now()),
         c.modo
    into v_janela, v_modo
  from public.conversas c where c.id = p_conversa for update;
  if not found then
    raise exception using message = 'conversa_nao_encontrada', errcode = 'P0001';
  end if;

  select max(m.criado_em) filter (where m.direcao = 'entrada'),
         max(m.criado_em) filter (where m.direcao = 'saida' and m.status not in ('cancelada', 'falhou'))
    into v_ult_entrada, v_ult_saida
  from public.mensagens m
  where m.conversa_id = p_conversa
    -- novo (permissão no chat): o pedido de permissão para ligar e a resposta do lead não contam
    and m.tipo <> 'permissao_ligacao';

  update public.conversas c
     set modo = 'nina',
         motivo_humano = null,
         aguardando_humano_desde = null,
         responsavel_id = null,
         devolvida_em = now(),
         responder_apos = case when v_ult_entrada is not null
                                    and (v_ult_saida is null or v_ult_entrada > v_ult_saida)
                                    and v_janela
                               then now() else null end
   where c.id = p_conversa;

  -- novo
  if v_modo = 'humano' then
    insert into public.conversa_eventos (conversa_id, tipo, membro_id)
    values (p_conversa, 'devolveu', v_membro);
  end if;
end;
$$;
revoke execute on function public.devolver_para_nina(uuid) from public, anon;
grant execute on function public.devolver_para_nina(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- ligacao_permissao_responder_destino (nova, v8): a resposta da ligacao_permissao_responder (o texto
-- dela da v7, a partir da base 0041), com o wamid da própria resposta. Só o servidor a chama
-- (service_role).
-- v10 (8ª reconferência do Sol 6.2):
-- - achado 2: cada resposta é uma mensagem do chat, pelo wamid dela (p_resposta_wamid, o id da
--   mensagem da Meta): o lead pode aceitar o pedido que recusou, e o contrário. A repetição da
--   mesma resposta não muda nada. O estado do pedido (a resposta, permanente, a validade e o
--   resposta_mensagem_id) é o da decisão mais recente, pelo momento: a resposta antiga que chega
--   depois entra no chat e não volta o estado. Sem o wamid da resposta (a função de antes), uma
--   mensagem por pedido, e o estado também segue a mais recente;
-- - achado 3: a ordem das travas, a mesma das outras funções do pedido: a conversa e o pedido (a
--   v9 travava o pedido antes da conversa). O pedido é achado antes, sem travar, e relido depois.
-- v11 (9ª reconferência do Sol 6.2): a resposta casa só com o pedido que tem o wamid citado (o
-- context.id da Meta), nunca pelo número de quem respondeu. Da v8 à v10, sem pedido com o wamid,
-- ela casava com a reserva sem o wamid do mesmo número, e esse vínculo não se confere: a resposta
-- a um pedido que a main mandou e não gravou ia para a única reserva sem confirmar do número (de
-- outro pedido), e a confirmação verdadeira dessa reserva voltava nula; e a Meta pode mudar o 9º
-- dígito do número brasileiro: a resposta não casava com a reserva do mesmo lead ou, com duas
-- reservas do lead em formatos diferentes, ia para a conversa da outra, apagava o lembrete dela e
-- impedia a confirmação dela. Agora, sem pedido com o wamid citado, devolve 0: o webhook deixa o
-- evento pendente, e a confirmação que gravar o wamid (na hora ou em segundo plano) o faz casar na
-- reaplicação; se ela nunca chega, a resposta não aparece no chat (o botão Ligar consulta a Meta).
-- Saem o parâmetro do número (o p_telefone da v8; o wamid da resposta passa a ser o 8º), a janela
-- de 37 dias, a contagem de candidatas e a trava do destino (pg_advisory_xact_lock pela conexão e
-- pelo número), que só servia para a resposta ler as reservas do número depois da confirmação:
-- agora ela lê uma linha só, pela chave única (a conexão e o wamid), e a trava da conversa e a do
-- pedido bastam. A resposta que chega com a confirmação ainda aberta não vê o wamid e fica
-- pendente, sem esperar. E o resposta_mensagem_id só aponta para o cartão da decisão em vigor.
-- v12 (10ª reconferência do Sol 6.2): a resposta pendente dependia das 5 tentativas do evento, e a
-- confirmação lenta chegava depois delas. Agora a ligacao_permissao_confirmar devolve o evento à
-- fila quando grava o wamid, e esta função, sem pedido com o wamid citado, pega a trava do wamid
-- (compartilhada; a confirmação a pega exclusiva antes de gravá-lo, até o commit) e relê o pedido:
-- a resposta que chega com a confirmação gravando espera o commit e casa na hora, e não volta 0
-- depois da devolução à fila (o evento dela não seria devolvido). A trava só é pega quando a 1ª
-- leitura não acha o pedido, antes de qualquer outra. A confirmação pega a dela depois da conversa
-- e do pedido, mas as duas nunca esperam uma pela outra em ciclo: a resposta só trava a conversa
-- quando acha o pedido com o wamid, e isso só acontece depois do commit da confirmação que o gravou.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_permissao_responder_destino(
  p_conexao uuid,
  p_pedido_wamid text,
  p_resposta text,
  p_permanente boolean,
  p_expira_em timestamptz,
  p_momento timestamptz,
  p_texto text,
  p_resposta_wamid text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_wamid   text := nullif(btrim(coalesce(p_pedido_wamid, '')), '');
  v_texto   text := nullif(btrim(coalesce(p_texto, '')), '');
  -- novo (permissão no chat, v10): o wamid da própria resposta (vazio = sem ele, a função de antes)
  v_resp    text := nullif(btrim(coalesce(p_resposta_wamid, '')), '');
  v_p       public.ligacao_permissoes%rowtype;
  v_armado  timestamptz;
  v_lead_em timestamptz;
  v_espera  timestamptz;
  v_msg     uuid;
  -- novo (permissão no chat, v10): o pedido achado antes das travas (o id e a conversa), a chave da
  -- mensagem da resposta, se ela é nova e se ela é a decisão em vigor
  v_id      uuid;
  v_conv    uuid;
  v_chave   text;
  v_nova    boolean;
  v_vigor   boolean;
begin
  if p_conexao is null or v_wamid is null or p_momento is null or v_texto is null
     or p_resposta not in ('aceitou', 'recusou')
     -- novo (permissão no chat, v8): o id provisório da reserva não é o wamid de pedido nenhum
     or v_wamid like 'reserva:%'
     -- novo (permissão no chat, v10): nem o da resposta
     or v_resp like 'reserva:%' then
    raise exception using message = 'resposta_invalida', errcode = 'P0001';
  end if;

  -- o pedido que tem o wamid citado, achado sem travar a linha (novo, permissão no chat, v10): a
  -- conversa dele é travada antes, e ele é relido depois. Novo (permissão no chat, v11): só ele. A
  -- reserva ainda sem o wamid (o id provisório 'reserva:<uuid>') não casa com resposta nenhuma: só
  -- a ligacao_permissao_confirmar grava o wamid nela, com o que a Meta devolveu ao envio dela. Sem
  -- pedido com o wamid, a resposta fica pendente (0), e o webhook a reaplica
  select p.id, p.conversa_id into v_id, v_conv from public.ligacao_permissoes p
   where p.conexao_id = p_conexao and p.id_gateway = v_wamid;
  -- novo (permissão no chat, v12; 10ª reconferência do Sol 6.2): sem pedido com o wamid, a trava
  -- do wamid (compartilhada) e a releitura. A ligacao_permissao_confirmar pega a mesma trava,
  -- exclusiva, antes de gravar o wamid e de devolver à fila os eventos da resposta, e só a solta no
  -- commit: a confirmação que está gravando este wamid termina antes, e esta leitura (um comando
  -- novo, que enxerga o que ela gravou) acha o pedido. Sem confirmação em andamento, a trava é livre
  -- e a resposta fica pendente, como na v11; a confirmação que vier depois vê o evento dela, que o
  -- webhook gravou antes de chamar esta função, e o devolve à fila
  if v_id is null then
    perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended(
      'nina_permissao_pedido:' || p_conexao::text || ':' || v_wamid, 0));
    select p.id, p.conversa_id into v_id, v_conv from public.ligacao_permissoes p
     where p.conexao_id = p_conexao and p.id_gateway = v_wamid;
  end if;
  if v_id is null then
    return 0;
  end if;

  -- novo (permissão no chat, v10): a conversa antes do pedido, a ordem da
  -- ligacao_permissao_registrar_destino (que trava a conversa antes de gravar a reserva), da
  -- ligacao_permissao_confirmar e do gatilho de inserção das mensagens. O pedido é relido depois
  -- das travas (o wamid de um pedido não muda depois de gravado: isto é só a conferência)
  perform 1 from public.conversas c where c.id = v_conv for update;
  select p.* into v_p from public.ligacao_permissoes p where p.id = v_id for update;
  if v_p.id is null or v_p.id_gateway is distinct from v_wamid then
    return 0;
  end if;

  -- novo (permissão no chat, v10; 8ª reconferência do Sol 6.2, achado 2): a mensagem da resposta é
  -- achada pelo wamid dela, e não pelo pedido: cada resposta nova (outro wamid) é uma mensagem nova
  -- no chat. O id_externo continua começando por 'permissao:' (não é id da Meta: o "lido" e o
  -- Responder o deixam de fora). Sem o wamid da resposta (a função de antes), a chave é a do
  -- pedido, como na v9: uma mensagem por pedido
  v_chave := 'permissao:' || coalesce(v_resp, v_wamid);
  v_nova := not exists (select 1 from public.mensagens m
                         where m.conexao_id = p_conexao and m.id_externo = v_chave);
  -- a mesma resposta de novo (a repetição do webhook, ou a reaplicação do evento): nada muda, nem o
  -- estado do pedido (a v9 regravava o estado e voltava a decisão de antes)
  if not v_nova and v_resp is not null then
    return 1;
  end if;

  -- o estado do pedido é o da decisão mais recente, pelo momento da resposta: a resposta antiga que
  -- chega depois (o webhook atrasado) entra no chat, mas não volta o estado. No empate (o mesmo
  -- segundo), a que chega depois; sem o wamid da resposta, o empate é a repetição e não muda nada
  v_vigor := v_p.respondido_em is null or p_momento > v_p.respondido_em
             or (p_momento = v_p.respondido_em and v_resp is not null);
  if v_vigor then
    update public.ligacao_permissoes p
       set resposta = p_resposta,
           permanente = case when p_resposta = 'aceitou' then p_permanente else null end,
           expira_em = p_expira_em,
           respondido_em = p_momento
     where p.id = v_p.id;
  end if;

  -- sem o wamid da resposta, a mensagem do lead é uma por pedido (a resposta repetida da Meta só
  -- atualiza o pedido)
  if not v_nova then
    return 1;
  end if;

  -- o de antes: a resposta ao pedido não arma a Ciranda de texto, não abre a janela de 24 h (não
  -- está confirmado que a Meta a abre) e não põe a conversa em "Precisam de você"
  -- (novo (permissão no chat): o ultima_do_lead_em e o aguardando_humano_desde, além do responder_apos).
  -- v10: a conversa já está travada; vale para cada resposta
  select c.responder_apos, c.ultima_do_lead_em, c.aguardando_humano_desde
    into v_armado, v_lead_em, v_espera
    from public.conversas c
   where c.id = v_p.conversa_id
   for update;

  insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status,
                                id_externo, momento)
  values (v_p.conversa_id, p_conexao, 'entrada', 'lead', 'permissao_ligacao', v_texto, 'recebida',
          v_chave, p_momento)
  on conflict do nothing
  returning id into v_msg;

  if v_msg is not null then
    update public.conversas c
       set responder_apos = v_armado,
           ultima_do_lead_em = v_lead_em,
           aguardando_humano_desde = v_espera
     where c.id = v_p.conversa_id;
    -- novo (permissão no chat, v10): a mensagem da decisão em vigor (a resposta antiga que chega
    -- depois não a troca). Novo (permissão no chat, v11; 9ª reconferência do Sol 6.2): só quando o
    -- cartão é a decisão em vigor. A v10 preenchia também o ponteiro vazio, e o pedido respondido
    -- pela main (que grava a resposta sem cartão) ficava 'aceitou' apontando para a recusa mais
    -- antiga que chegasse depois do merge. Sem o cartão da decisão em vigor, o ponteiro fica vazio
    if v_vigor then
      update public.ligacao_permissoes p set resposta_mensagem_id = v_msg where p.id = v_p.id;
    end if;
    -- novo (permissão no chat): a resposta acaba o silêncio que o lembrete automático
    -- cobraria (as regras dos retornos já a tratam assim: a entrada solta do lead segura e
    -- apaga o lembrete). Apagado agora, o cartão do perfil não mostra um lembrete que não vai
    -- sair. A conversa já está travada (a ordem dos retornos: a conversa, depois o retorno).
    delete from public.retornos rt
     where rt.conversa_id = v_p.conversa_id and rt.tipo = 'lembrete' and rt.status = 'pendente';
  end if;
  return 1;
end;
$$;
revoke execute on function public.ligacao_permissao_responder_destino(uuid, text, text, boolean, timestamptz, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.ligacao_permissao_responder_destino(uuid, text, text, boolean, timestamptz, timestamptz, text, text) to service_role;

-- ---------------------------------------------------------------------
-- ligacao_permissao_responder (texto da base 0041; a v7 acrescentou a janela de 24 h, o "Precisam
-- de você" e o lembrete pendente, que agora estão na ligacao_permissao_responder_destino).
-- Acréscimo marcado "novo (permissão no chat, v8)": a resposta é a da
-- ligacao_permissao_responder_destino, sem o wamid da resposta (a mensagem do lead é uma por
-- pedido, como antes). Mesma assinatura e grants. v11: a ligacao_permissao_responder_destino
-- perdeu o parâmetro do número, e a chamada passa um nulo a menos.
-- ---------------------------------------------------------------------
create or replace function public.ligacao_permissao_responder(
  p_conexao uuid,
  p_pedido_wamid text,
  p_resposta text,
  p_permanente boolean,
  p_expira_em timestamptz,
  p_momento timestamptz,
  p_texto text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- novo (permissão no chat, v8): a mesma resposta, sem o wamid da resposta (v11: o pedido só pelo
  -- wamid citado, como na base 0041)
  return public.ligacao_permissao_responder_destino(p_conexao, p_pedido_wamid, p_resposta,
                                                    p_permanente, p_expira_em, p_momento,
                                                    p_texto, null);
end;
$$;
revoke execute on function public.ligacao_permissao_responder(uuid, text, text, boolean, timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.ligacao_permissao_responder(uuid, text, text, boolean, timestamptz, timestamptz, text) to service_role;

-- ---------------------------------------------------------------------
-- concluir_envio (texto da base 0006). Acréscimos marcados "novo (permissão no chat, v6)", só no
-- caminho do eco duplicado (a cópia humano_celular do nosso próprio envio, num gateway com eco): o
-- rearme não corta na rodada administrativa, e a resposta ao pedido de permissão não arma. O aviso
-- da ligação não completada sai pela conexão ativa, que pode ser de gateway com eco: a rodada
-- administrativa dele, mais nova que a fala solta do lead, fazia a fala parecer lida, e a conversa
-- ficava sem o armado que o gatilho da duplicata limpou. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.concluir_envio(p_msg uuid, p_id_externo text, p_id_gateway text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m   public.mensagens;
  v_id  text := nullif(btrim(coalesce(p_id_externo, '')), '');
  v_gw  text := nullif(btrim(coalesce(p_id_gateway, '')), '');
  v_dup public.mensagens;
  v_rod public.rodadas;
  v_volta int := 0;
begin
  select * into v_m from public.mensagens m where m.id = p_msg for update;
  if not found then
    raise exception using message = 'mensagem_nao_encontrada', errcode = 'P0001';
  end if;

  loop
    v_volta := v_volta + 1;

    if v_id is not null and v_id is distinct from v_m.id_externo then
      select * into v_dup
      from public.mensagens d
      where d.conexao_id = v_m.conexao_id and d.id_externo = v_id and d.id <> p_msg
      for update;

      if found then
        if v_dup.conversa_id = v_m.conversa_id
           and v_dup.origem = 'humano_celular'
           and v_dup.criado_em > now() - interval '60 seconds' then
          delete from public.mensagens d where d.id = v_dup.id;
          -- novo: o evento "celular" da duplicata não aconteceu
          delete from public.conversa_eventos e
           where e.conversa_id = v_m.conversa_id
             and e.tipo = 'celular'
             and e.criado_em = v_dup.criado_em;

          if v_m.origem = 'nina'
             and not exists (select 1 from public.mensagens h
                             where h.conversa_id = v_m.conversa_id
                               and h.origem in ('humano_tela', 'humano_celular')
                               and h.criado_em >= v_m.criado_em) then
            update public.conversas c
               set modo = 'nina',
                   motivo_humano = null
             where c.id = v_m.conversa_id
               and c.modo = 'humano'
               and c.motivo_humano = 'humano_celular'
               and c.responsavel_id is null;
            if found then
              -- So o que o insert da duplicata desfez: o gatilho dela grava
              -- status_em / terminada_em = now() da transacao em que ela entrou,
              -- que e o criado_em dela. Cancelado por outro motivo fica.
              update public.mensagens n
                 set status = 'na_fila', status_em = now()
               where n.conversa_id = v_m.conversa_id
                 and n.origem = 'nina' and n.status = 'cancelada'
                 and n.status_em = v_dup.criado_em;

              select * into v_rod
              from public.rodadas r
              where r.conversa_id = v_m.conversa_id
                and r.status = 'cancelada'
                and r.terminada_em = v_dup.criado_em
              order by r.iniciada_em desc
              limit 1
              for update;

              if found then
                if exists (select 1 from public.mensagens s
                           where s.rodada_id = v_rod.id and s.direcao = 'saida')
                   or coalesce(v_rod.ferramentas, '[]'::jsonb) <> '[]'::jsonb
                   or coalesce(v_rod.passos, 0) > 0 then
                  -- o worker ja concluiu a rodada cancelada (gravou respostas,
                  -- ferramentas ou passos): as respostas dela, gravadas como
                  -- canceladas so por causa da duplicata, voltam. Conclusao sem
                  -- nada disso nao se distingue: volta a rodar e, se ninguem a
                  -- concluir, expira em 5 min como falha passageira.
                  update public.mensagens s
                     set status = 'na_fila', status_em = now()
                   where s.rodada_id = v_rod.id and s.direcao = 'saida'
                     and s.origem = 'nina' and s.status = 'cancelada';
                  update public.rodadas r set status = 'concluida' where r.id = v_rod.id;
                elsif not exists (select 1 from public.rodadas o
                                  where o.conversa_id = v_m.conversa_id and o.status = 'rodando') then
                  -- o worker ainda esta com ela: volta a rodar
                  update public.rodadas r
                     set status = 'rodando', terminada_em = null
                   where r.id = v_rod.id;
                else
                  v_rod := null;
                end if;

                if v_rod.id is not null then
                  -- religa as entradas que ela lia (o pegar_rodadas liga todas as
                  -- soltas de antes do inicio dela)
                  update public.mensagens e
                     set rodada_id = v_rod.id
                   where e.conversa_id = v_m.conversa_id and e.direcao = 'entrada'
                     and e.rodada_id is null and e.criado_em <= v_rod.iniciada_em;
                end if;
              end if;

              -- Re-arma se sobrou entrada sem leitura depois da ultima rodada que
              -- concluiu ou esta rodando (o gatilho da duplicata limpou o armado).
              update public.conversas c
                 set responder_apos = coalesce(c.responder_apos, now())
               where c.id = v_m.conversa_id
                 and exists (select 1 from public.mensagens e
                             where e.conversa_id = c.id and e.direcao = 'entrada'
                               and e.rodada_id is null
                               -- novo (permissão no chat, v6): a resposta ao pedido de
                               -- permissão para ligar não arma a Ciranda (o gatilho de
                               -- inserção e o devolver_para_nina também não a contam)
                               and e.tipo <> 'permissao_ligacao'
                               and e.criado_em > coalesce(
                                     (select max(r.iniciada_em) from public.rodadas r
                                      where r.conversa_id = c.id
                                        and r.status in ('concluida', 'rodando')
                                        -- novo (permissão no chat, v6): sem a rodada
                                        -- administrativa (a que o banco cria já concluída
                                        -- só para carregar a mensagem de origem 'nina':
                                        -- sem passos, sem retorno, sem entrada e com a
                                        -- saída; o pedido de permissão, base 0041, e o
                                        -- aviso de ligação, base 0028). Ela não leu nada:
                                        -- a fala solta de antes dela continua sem leitura
                                        and not (r.status = 'concluida' and r.passos = 0
                                                 and r.retorno_id is null
                                                 and not exists (select 1 from public.mensagens e0
                                                                  where e0.rodada_id = r.id
                                                                    and e0.direcao = 'entrada')
                                                 and exists (select 1 from public.mensagens s0
                                                              where s0.rodada_id = r.id
                                                                and s0.direcao = 'saida'))),
                                     '-infinity'::timestamptz));
            end if;
          end if;
        else
          v_id := null;
        end if;
      end if;
    end if;

    begin
      update public.mensagens m
         set status = case when m.status in ('na_fila', 'enviando')
                             or (m.status = 'falhou' and m.erro = 'sem_resposta_do_envio')
                           then 'enviada'::public.mensagem_status else m.status end,
             status_em = case when m.status in ('na_fila', 'enviando')
                                or (m.status = 'falhou' and m.erro = 'sem_resposta_do_envio')
                              then now() else m.status_em end,
             erro = case when m.status in ('na_fila', 'enviando')
                           or (m.status = 'falhou' and m.erro = 'sem_resposta_do_envio')
                         then null else m.erro end,
             id_externo = coalesce(v_id, m.id_externo),
             id_gateway = coalesce(v_gw, m.id_gateway),
             momento = case when m.status in ('na_fila', 'enviando')
                              or (m.status = 'falhou' and m.erro = 'sem_resposta_do_envio')
                            then now() else m.momento end
       where m.id = p_msg;
      return;
    exception when unique_violation then
      -- um eco entrou com esse id entre a conferencia e o update: confere de novo
      if v_volta >= 2 then
        v_id := null;
      end if;
    end;
  end loop;
end;
$$;

revoke execute on function public.concluir_envio(uuid, text, text) from public, anon, authenticated;
grant execute on function public.concluir_envio(uuid, text, text) to service_role;
