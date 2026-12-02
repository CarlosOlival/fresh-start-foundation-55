-- nina_modo_teste_regras_2 (parte 2 de 5 do 4º envio do modo teste, 27/11/2026: os retornos e o Devolver).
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
-- Esta parte: retornos_varrer (base 0043; compartilhada): o passo M; devolver_para_nina (base 0053;
-- compartilhada): a última entrada suprimida não rearma; nina_marcar_retorno e nina_cancelar_retorno
-- (base 0044): só a compartilhada (S14).
-- Depende de: nina_modo_teste_regras_1 (e das anteriores). Ordem: a 2ª das 5.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado from (values
--   ('retornos_varrer(integer)', '6e388e8d6cf2e243dfcc7db8e28ea263', '75d7480179cb9fe543a7a5d2f365009b'),
--   ('devolver_para_nina(uuid)', '78a60056dc100091ec77b48e5ee89ed8', 'fb851bdb62cd3e1277cec87832fa0986'),
--   ('nina_marcar_retorno(uuid, date, time, text)', '11beed4cfe99d84eb46e6238950a55db', '9938e9fd4b9f8e1c77b4037b96efa07d'),
--   ('nina_cancelar_retorno(uuid, text)', '8b25c8f23a597c9017ab4ac21640bc53', 'a15726421d145c63b3b9b81632bd4768'))
--   e(nome, hp, he) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   order by 1
-- Antes: as 4 'partida'. Depois: as 4 'envio'. Se o agente do Lovable reformatar um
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
  c_parte constant integer := 2;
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
-- retornos_varrer (texto da base 0043). Acréscimo marcado "novo (modo teste)": o passo M, logo
-- depois do A (com a equipe na hora): com o modo ligado, o retorno e o lembrete pendentes e
-- vencidos de quem está fora do teste viram não enviados, fora do teste (retornos_fora_do_teste),
-- na hora, e não 3 h depois como "passou do prazo". Num bloco protegido: um defeito nele não
-- segura os outros passos. Com o modo desligado, o mesmo de antes. Mesma assinatura (com o
-- default) e grants. E a trava compartilhada do modo teste como primeira instrução (S15): a troca de
-- estado espera a varredura que está devolvendo um retorno a pendente, e vê o resultado dela.
-- ---------------------------------------------------------------------
create or replace function public.retornos_varrer(p_max integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max     integer := greatest(coalesce(p_max, 0), 0);
  v_total   integer := 0;
  v_desde   timestamptz := public.whatsapp_conectado_desde();
  v_oficial boolean := exists (select 1 from public.conexoes cx where cx.ativa and cx.oficial);
  v_ligado  boolean;
  v_item    record;
  v_rd      public.rodadas;
  v_depois  public.retorno_status;
  v_bolha   boolean;
  v_fixa    boolean;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if v_max = 0 then
    return 0;
  end if;
  select cf.lembrete_ligado into v_ligado from public.configuracao cf where cf.id = 1;
  v_ligado := coalesce(v_ligado, false);

  -- A. Com a equipe na hora (D1)
  for v_item in
    select rt.id
      from public.retornos rt
      join public.conversas c on c.id = rt.conversa_id
     where rt.tipo = 'retorno' and rt.status = 'pendente' and rt.vence_em <= now()
       and c.modo <> 'nina'
       -- a janela do eco duplicado (base 0006, concluir_envio: 60 s): a cópia da própria mensagem
       -- da Ciranda, vinda do celular, ainda pode devolver a conversa; espera
       and not (c.motivo_humano is not distinct from 'humano_celular' and c.responsavel_id is null
                and exists (select 1 from public.mensagens h
                             where h.conversa_id = c.id and h.origem = 'humano_celular'
                               and h.criado_em > now() - interval '60 seconds'))
     order by rt.vence_em
     limit v_max
       for update of c, rt skip locked
  loop
    begin
      update public.retornos rt
         set status = 'nao_enviado', nao_enviado_motivo = 'com_equipe', resolvido_em = now()
       where rt.id = v_item.id;
      v_total := v_total + 1;
    exception when others then
      raise warning 'retornos_varrer_item_falhou: A %: %', v_item.id, sqlerrm;
    end;
  end loop;

  -- novo (modo teste): M. Fora do teste na hora (o retorno e o lembrete; com o modo desligado, nada)
  begin
    v_total := v_total + public.retornos_fora_do_teste(v_max);
  exception when others then
    raise warning 'retornos_varrer_item_falhou: M: %', sqlerrm;
  end;

  -- B. Janela oficial fechada
  if v_oficial then
    for v_item in
      select rt.id
        from public.retornos rt
        join public.conversas c on c.id = rt.conversa_id
       where rt.tipo = 'retorno' and rt.status = 'pendente' and rt.vence_em <= now()
         and (c.ultima_do_lead_em is null or c.ultima_do_lead_em + interval '24 hours' <= now())
       order by rt.vence_em
       limit v_max
         for update of c, rt skip locked
    loop
      begin
        update public.retornos rt
           set status = 'nao_enviado', nao_enviado_motivo = 'fora_24h', resolvido_em = now()
         where rt.id = v_item.id;
        v_total := v_total + 1;
      exception when others then
        raise warning 'retornos_varrer_item_falhou: B %: %', v_item.id, sqlerrm;
      end;
    end loop;
  end if;

  -- C. Prazo do retorno
  for v_item in
    select rt.id
      from public.retornos rt
      join public.conversas c on c.id = rt.conversa_id
     where rt.tipo = 'retorno' and rt.status = 'pendente'
       and rt.vence_em <= now() and rt.expira_em <= now()
     order by rt.vence_em
     limit v_max
       for update of c, rt skip locked
  loop
    begin
      update public.retornos rt
         set status = 'nao_enviado',
             nao_enviado_motivo = case when v_desde is null or v_desde > rt.vence_em
                                       then 'desconectado' else 'passou_do_prazo' end,
             resolvido_em = now()
       where rt.id = v_item.id;
      v_total := v_total + 1;
    exception when others then
      raise warning 'retornos_varrer_item_falhou: C %: %', v_item.id, sqlerrm;
    end;
  end loop;

  -- D. Lembrete que perdeu o sentido: apagado (a pergunta cancelada também, sem esperar a hora)
  for v_item in
    select rt.id
      from public.retornos rt
      join public.conversas c on c.id = rt.conversa_id
     where rt.tipo = 'lembrete' and rt.status = 'pendente'
       and (not v_ligado
            or coalesce(c.devolvida_em, '-infinity'::timestamptz) > rt.marcado_em
            or (rt.rodada_origem_id is not null
                and not exists (select 1 from public.mensagens m
                                 where m.rodada_id = rt.rodada_origem_id
                                   and m.direcao = 'saida' and m.origem = 'nina'
                                   and m.status not in ('cancelada', 'falhou')
                                   and m.apagada_em is null)
                -- a janela do eco duplicado (base 0006, concluir_envio: 60 s): a pergunta cancelada
                -- há menos de 2 min ainda pode voltar à fila; enquanto isso, a retornos_prontos já
                -- segura o lembrete
                and not exists (select 1 from public.mensagens m
                                 where m.rodada_id = rt.rodada_origem_id
                                   and m.direcao = 'saida' and m.origem = 'nina'
                                   and m.status = 'cancelada'
                                   and m.status_em > now() - interval '2 minutes'))
            or (rt.vence_em <= now() + interval '5 minutes'
                and ((c.modo <> 'nina'
                      -- a janela do eco duplicado (como no passo A): espera
                      and not (c.motivo_humano is not distinct from 'humano_celular' and c.responsavel_id is null
                               and exists (select 1 from public.mensagens h
                                            where h.conversa_id = c.id and h.origem = 'humano_celular'
                                              and h.criado_em > now() - interval '60 seconds')))
                     or c.ultima_do_lead_em > rt.marcado_em
                     -- a mesma entrada solta que a retornos_prontos olha (a resposta ao pedido de
                     -- permissão, que não arma a conversa, com o horário da Meta de antes de armar)
                     or exists (select 1 from public.mensagens m
                                 where m.conversa_id = rt.conversa_id and m.direcao = 'entrada'
                                   and m.rodada_id is null
                                   and m.criado_em >= coalesce(
                                         (select ro.iniciada_em from public.rodadas ro
                                           where ro.id = rt.rodada_origem_id),
                                         rt.marcado_em))
                     or not exists (select 1 from public.contatos ct
                                      join public.etapas e on e.id = ct.etapa_id
                                     where ct.id = c.contato_id and e.tipo = 'aberta')
                     or exists (select 1 from public.retornos o
                                 where o.conversa_id = rt.conversa_id and o.tipo = 'retorno'
                                   and o.status in ('pendente', 'em_rodada')))))
     order by rt.vence_em
     limit v_max
       for update of c, rt skip locked
  loop
    begin
      delete from public.retornos rt where rt.id = v_item.id;
      v_total := v_total + 1;
    exception when others then
      raise warning 'retornos_varrer_item_falhou: D %: %', v_item.id, sqlerrm;
    end;
  end loop;

  -- E. Lembrete expirado, em silêncio
  for v_item in
    select rt.id
      from public.retornos rt
      join public.conversas c on c.id = rt.conversa_id
     where rt.tipo = 'lembrete' and rt.status = 'pendente'
       and rt.vence_em <= now() and rt.expira_em <= now()
     order by rt.vence_em
     limit v_max
       for update of c, rt skip locked
  loop
    begin
      update public.retornos rt
         set status = 'nao_enviado',
             nao_enviado_motivo = case when v_desde is null or v_desde > rt.vence_em
                                       then 'desconectado' else 'passou_do_prazo' end,
             resolvido_em = now()
       where rt.id = v_item.id;
      v_total := v_total + 1;
    exception when others then
      raise warning 'retornos_varrer_item_falhou: E %: %', v_item.id, sqlerrm;
    end;
  end loop;

  -- E. Lembrete vencido com a janela oficial fechada, em silêncio
  if v_oficial then
    for v_item in
      select rt.id
        from public.retornos rt
        join public.conversas c on c.id = rt.conversa_id
       where rt.tipo = 'lembrete' and rt.status = 'pendente' and rt.vence_em <= now()
         and (c.ultima_do_lead_em is null or c.ultima_do_lead_em + interval '24 hours' <= now())
       order by rt.vence_em
       limit v_max
         for update of c, rt skip locked
    loop
      begin
        update public.retornos rt
           set status = 'nao_enviado', nao_enviado_motivo = 'fora_24h', resolvido_em = now()
         where rt.id = v_item.id;
        v_total := v_total + 1;
      exception when others then
        raise warning 'retornos_varrer_item_falhou: E %: %', v_item.id, sqlerrm;
      end;
    end loop;
  end if;

  -- F. Órfãos
  for v_item in
    select rt.id, rt.tipo, rt.vence_em, rt.rodada_id, c.modo,
           -- a janela do eco duplicado (como no passo A)
           (c.motivo_humano is not distinct from 'humano_celular' and c.responsavel_id is null
            and exists (select 1 from public.mensagens h
                         where h.conversa_id = c.id and h.origem = 'humano_celular'
                           and h.criado_em > now() - interval '60 seconds')) as eco
      from public.retornos rt
      join public.conversas c on c.id = rt.conversa_id
     where rt.status = 'em_rodada'
       and not exists (select 1 from public.rodadas rd
                        where rd.id = rt.rodada_id and rd.status = 'rodando')
     order by rt.vence_em
     limit v_max
       for update of c, rt skip locked
  loop
    begin
      select * into v_rd from public.rodadas rd where rd.id = v_item.rodada_id;
      -- a rodada concluída sem IA (passos = 0) com bolha: a bolha fixa do áudio, que nunca é o
      -- retorno (a regra do caso 5 da retorno_ao_concluir): o retorno não segue pelas bolhas e,
      -- fechado, sai da rodada (a bolha fixa que sai não o reabre)
      v_bolha := exists (select 1 from public.mensagens m
                          where m.rodada_id = v_item.rodada_id and m.direcao = 'saida'
                            and m.origem = 'nina');
      v_fixa := v_bolha and coalesce(v_rd.passos, 0) = 0;
      if v_bolha and not v_fixa then
        update public.retornos rt set status = 'saindo' where rt.id = v_item.id;
        perform public.retorno_pelas_bolhas(v_item.id);
      elsif v_item.modo is distinct from 'nina' then
        if v_item.tipo = 'retorno' and (now() < v_item.vence_em or v_item.eco) then
          -- levado junto antes da hora, ou a conversa na janela do eco duplicado: volta, e quem
          -- decide é a varredura A (que espera a janela) ou a faixa 1 (fechado no prazo, sai da
          -- rodada da bolha fixa)
          perform public.retorno_volta(v_item.id, now(), v_item.rodada_id);
          if v_fixa then
            update public.retornos rt set rodada_id = null
             where rt.id = v_item.id and rt.status = 'nao_enviado';
          end if;
        else
          -- mantém o rodada_id: se a rodada reviver, o gatilho das bolhas recalcula (a da bolha
          -- fixa, não)
          update public.retornos rt
             set status = 'nao_enviado', nao_enviado_motivo = 'com_equipe', resolvido_em = now(),
                 rodada_id = case when v_fixa then null else rt.rodada_id end
           where rt.id = v_item.id;
        end if;
      else
        if v_rd.status = 'cancelada' then
          -- a mesma regra da retorno_ao_concluir (caso 1) para a rodada cancelada: o desfecho não
          -- depende de quem chega primeiro, a varredura ou o fim da rodada
          if v_item.tipo = 'retorno' and (now() < v_item.vence_em or v_item.eco) then
            perform public.retorno_volta(v_item.id, now(), v_item.rodada_id);
            if v_fixa then
              update public.retornos rt set rodada_id = null
               where rt.id = v_item.id and rt.status = 'nao_enviado';
            end if;
          else
            update public.retornos rt
               set status = 'nao_enviado', nao_enviado_motivo = 'com_equipe', resolvido_em = now(),
                   rodada_id = case when v_fixa then null else rt.rodada_id end
             where rt.id = v_item.id;
          end if;
        elsif v_rd.status = 'concluida' and coalesce(v_rd.passos, 0) > 0
           and (v_item.tipo = 'lembrete' or not public.rodada_tem_fala_do_lead(v_item.rodada_id)) then
          update public.retornos rt

             set status = 'dispensado', resolvido_em = now()
           where rt.id = v_item.id;
        elsif v_item.tipo = 'retorno' then
          -- a bolha fixa: volta em 30 s, como no caso 5 (e, fechado perto do prazo, sai da rodada)
          perform public.retorno_volta(v_item.id,
                                       case when v_fixa then now() + interval '30 seconds' else now() end,
                                       v_item.rodada_id);
          if v_fixa then
            update public.retornos rt set rodada_id = null
             where rt.id = v_item.id and rt.status = 'nao_enviado';
          end if;
        else
          update public.retornos rt
             set status = 'nao_enviado', nao_enviado_motivo = 'nina_falhou', resolvido_em = now(),
                 rodada_id = case when v_fixa then null else rt.rodada_id end
           where rt.id = v_item.id;
        end if;
      end if;
      v_total := v_total + 1;
    exception when others then
      raise warning 'retornos_varrer_item_falhou: F %: %', v_item.id, sqlerrm;
    end;
  end loop;

  -- G. Saindo
  for v_item in
    select rt.id, rt.expira_em, rt.rodada_id
      from public.retornos rt
      join public.conversas c on c.id = rt.conversa_id
     where rt.status = 'saindo'
     order by rt.vence_em
     limit v_max
       for update of c, rt skip locked
  loop
    begin
      perform public.retorno_pelas_bolhas(v_item.id);
      select rt.status into v_depois from public.retornos rt where rt.id = v_item.id;
      if v_depois is distinct from 'saindo' then
        v_total := v_total + 1;
      elsif v_item.expira_em <= now() and v_desde is null
            and not exists (select 1 from public.mensagens m
                             where m.rodada_id = v_item.rodada_id
                               and m.direcao = 'saida' and m.origem = 'nina'
                               and m.status = 'enviando'
                               and coalesce(m.status_em, m.criado_em) > now() - interval '2 minutes')
            and not exists (select 1 from public.mensagens m
                             where m.rodada_id = v_item.rodada_id
                               and m.direcao = 'saida' and m.origem = 'nina'
                               and m.status in ('enviada', 'entregue', 'lida')) then
        -- o gatilho das bolhas o reabre se a bolha sair depois. Com uma bolha em envio há menos de
        -- 2 min, espera a passada seguinte: se o envio terminasse enquanto esta varredura segura o
        -- retorno, o gatilho adiado não o reabriria. A 'enviando' mais velha que isso a
        -- pegar_envios já trata como presa (o mesmo corte de 2 min). A bolha que saiu depois do
        -- recálculo acima (com o gatilho dela adiado por esta trava) também segura: a passada
        -- seguinte recalcula pelas bolhas e grava enviado.
        update public.retornos rt
           set status = 'nao_enviado', nao_enviado_motivo = 'desconectado', resolvido_em = now()
         where rt.id = v_item.id;
        v_total := v_total + 1;
      end if;
    exception when others then
      raise warning 'retornos_varrer_item_falhou: G %: %', v_item.id, sqlerrm;
    end;
  end loop;

  return v_total;
end;
$$;
revoke execute on function public.retornos_varrer(integer) from public, anon, authenticated, service_role;
grant execute on function public.retornos_varrer(integer) to postgres;

-- ---------------------------------------------------------------------
-- devolver_para_nina (texto da base 0053). Acréscimos marcados "novo (modo teste)": a última entrada
-- é achada como antes, entre todas; se ela chegou sem direito a resposta (ligada a uma rodada
-- 'suprimida'), devolver não rearma a conversa, nem depois de desligar o modo (uma entrada mais
-- antiga, de uma rodada que terminou sem saída, não passa a contar no lugar dela). E a trava
-- compartilhada do modo teste como primeira instrução (ela trava a conversa). Mesma assinatura e
-- grants.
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
  -- novo (modo teste)
  v_suprimida   boolean;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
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

  -- novo (modo teste): a última entrada chegou sem direito a resposta (a rodada 'suprimida')
  v_suprimida := exists (select 1 from public.mensagens m
                           join public.rodadas r on r.id = m.rodada_id
                          where m.conversa_id = p_conversa and m.direcao = 'entrada'
                            and m.tipo <> 'permissao_ligacao'
                            and m.criado_em = v_ult_entrada
                            and r.status = 'suprimida');

  update public.conversas c
     set modo = 'nina',
         motivo_humano = null,
         aguardando_humano_desde = null,
         responsavel_id = null,
         devolvida_em = now(),
         responder_apos = case when v_ult_entrada is not null
                                    and (v_ult_saida is null or v_ult_entrada > v_ult_saida)
                                    and v_janela
                                    -- novo (modo teste)
                                    and not v_suprimida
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
-- nina_marcar_retorno (texto da base 0044). Acréscimo marcado "novo (modo teste)": a trava
-- compartilhada do modo teste como primeira instrução, antes da conversa e da rodada (S14: a troca de
-- estado trava a rodada antes da conversa). A volta atrás pesada dos retornos
-- (src/test/banco/nina_retornos_desfazer.sql) conhece este texto. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.nina_marcar_retorno(
  p_rodada uuid, p_data date, p_hora time, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r        public.rodadas;
  v_c        public.conversas;
  v_motivo   text;
  v_quando   timestamptz;
  v_limite   timestamptz;
  v_igual    uuid;
  v_ant      uuid;
  v_ant_em   timestamptz;
  v_novo     uuid;
  v_conv     uuid;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  -- a conversa antes da rodada (a ordem do Assumir); o conversa_id de uma rodada nunca muda
  select rd.conversa_id into v_conv from public.rodadas rd where rd.id = p_rodada;
  select * into v_c from public.conversas c where c.id = v_conv for update;
  v_r := public.rodada_rodando(p_rodada);

  if not public.rodada_tem_fala_do_lead(p_rodada) then
    raise exception using message = 'rodada_sem_lead', errcode = 'P0001';
  end if;

  -- os retornos desligados: sem o relógio da versão 1 (nina_retornos_relogio) ou sem o gatilho das
  -- bolhas (nina_retornos_rodada), o retorno marcado não sairia
  if not public.retornos_ligados() then
    raise exception using message = 'retornos_desligados', errcode = 'P0001';
  end if;

  if p_data is null or p_hora is null then
    raise exception using message = 'data_invalida', errcode = 'P0001';
  end if;
  v_motivo := btrim(coalesce(p_motivo, ''));
  if char_length(v_motivo) not between 1 and 300 then
    raise exception using message = 'motivo_invalido', errcode = 'P0001';
  end if;

  v_quando := public.retorno_instante(p_data, p_hora);

  -- a mesma hora: nada muda (antes das recusas de prazo: o levado vencido há pouco também é igual;
  -- o pendente com o prazo vencido, que a varredura C fecha, não). O levado antes da hora não é
  -- igual: a mesma hora grava um pendente novo (o lead adiou; o levado sai pelas bolhas)
  select rt.id into v_igual
    from public.retornos rt
   where rt.conversa_id = v_c.id and rt.tipo = 'retorno' and rt.vence_em = v_quando
     and ((rt.status = 'pendente' and rt.expira_em > now())
          or (rt.status = 'em_rodada' and rt.rodada_id = p_rodada and rt.vence_em <= now()))
   order by (rt.status = 'pendente') desc
   limit 1;
  if v_igual is not null then
    return jsonb_build_object('ok', true, 'retorno_id', v_igual, 'vence_em', v_quando,
                              'substituido_vence_em', null::timestamptz, 'igual', true);
  end if;

  if v_quando <= now() then
    return jsonb_build_object('ok', false, 'erro', 'no_passado', 'limite', null::timestamptz);
  end if;
  if v_quando > now() + interval '30 days' then
    return jsonb_build_object('ok', false, 'erro', 'longe_demais',
                              'limite', now() + interval '30 days');
  end if;
  if exists (select 1 from public.conexoes cx where cx.ativa and cx.oficial) then
    v_limite := v_c.ultima_do_lead_em + interval '23 hours 50 minutes';
    if v_limite is null or v_quando > v_limite then
      return jsonb_build_object('ok', false, 'erro', 'fora_das_24h', 'limite', v_limite);
    end if;
  end if;

  -- substitui só o pendente (o levado por esta rodada sai pelas bolhas dela)
  update public.retornos rt
     set status = 'cancelado', fechado_por_rodada = p_rodada, resolvido_em = now()
   where rt.conversa_id = v_c.id and rt.tipo = 'retorno' and rt.status = 'pendente'
  returning rt.id, rt.vence_em into v_ant, v_ant_em;

  -- marcar cancela o lembrete pendente
  delete from public.retornos rt
   where rt.conversa_id = v_c.id and rt.tipo = 'lembrete' and rt.status = 'pendente';

  insert into public.retornos (conversa_id, tipo, status, vence_em, expira_em, motivo, marcado_em,
                               rodada_origem_id, substitui_id)
  values (v_c.id, 'retorno', 'pendente', v_quando, v_quando + interval '3 hours', v_motivo, now(),
          p_rodada, v_ant)
  returning id into v_novo;

  return jsonb_build_object('ok', true, 'retorno_id', v_novo, 'vence_em', v_quando,
                            'substituido_vence_em', v_ant_em, 'igual', false);
end;
$$;
revoke execute on function public.nina_marcar_retorno(uuid, date, time, text) from public, anon, authenticated;
grant execute on function public.nina_marcar_retorno(uuid, date, time, text) to service_role;

-- ---------------------------------------------------------------------
-- nina_cancelar_retorno (texto da base 0044). Acréscimo marcado "novo (modo teste)": a trava
-- compartilhada do modo teste como primeira instrução, antes da conversa e da rodada (S14). Mesma
-- assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.nina_cancelar_retorno(p_rodada uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r     public.rodadas;
  v_id    uuid;
  v_vence timestamptz;
  v_conv  uuid;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  -- a conversa antes da rodada (a ordem do Assumir); o conversa_id de uma rodada nunca muda
  select rd.conversa_id into v_conv from public.rodadas rd where rd.id = p_rodada;
  perform 1 from public.conversas c where c.id = v_conv for update;
  v_r := public.rodada_rodando(p_rodada);

  if not public.rodada_tem_fala_do_lead(p_rodada) then
    raise exception using message = 'rodada_sem_lead', errcode = 'P0001';
  end if;

  with fecha as (
    update public.retornos rt
       set status = 'cancelado',
           fechado_por_rodada = p_rodada,
           resolvido_em = now(),
           nota_fim = nullif(left(btrim(coalesce(p_motivo, '')), 300), '')
     where rt.conversa_id = v_r.conversa_id and rt.tipo = 'retorno'
       and ((rt.status = 'em_rodada' and rt.rodada_id = p_rodada)
            or (rt.status = 'pendente'
                -- na mista, o pendente que esta rodada marcou fica (o exists lê o estado de antes
                -- deste update: ainda vê o levado em_rodada)
                and not (rt.rodada_origem_id is not distinct from p_rodada
                         and exists (select 1 from public.retornos lv
                                      where lv.conversa_id = v_r.conversa_id and lv.tipo = 'retorno'
                                        and lv.status = 'em_rodada' and lv.rodada_id = p_rodada))))
    returning rt.id, rt.vence_em, rt.rodada_id
  )
  select f.id, f.vence_em into v_id, v_vence
    from fecha f
   order by (f.rodada_id is null) desc, f.vence_em
   limit 1;

  if v_id is null then
    return jsonb_build_object('ok', false, 'erro', 'sem_retorno');
  end if;
  return jsonb_build_object('ok', true, 'retorno_id', v_id, 'vence_em', v_vence);
end;
$$;
revoke execute on function public.nina_cancelar_retorno(uuid, text) from public, anon, authenticated;
grant execute on function public.nina_cancelar_retorno(uuid, text) to service_role;