-- nina_modo_teste_regras_4 (parte 4 de 5 do 4º envio do modo teste, 27/11/2026: os produtores da fila e a equipe).
-- A trava do modo teste no banco (docs/spec-modo-teste.md, seções 2 e 3): com o modo ligado, a Ciranda
-- não manda nada automático a quem está fora da lista. A trava consultiva do modo teste (a chave
-- hashtextextended('nina_modo_teste', 0)): a troca de estado (as funções do admin e a
-- modo_teste_fechar, do nina_modo_teste_funcoes) pega a exclusiva; quem produz uma bolha da Ciranda na
-- fila, decide uma saída automática ou trava linhas que a troca também trava pega a compartilhada
-- como primeira instrução, antes de qualquer linha, e só depois lê o modo e a lista.
-- O 4º envio vai em 5 partes, cada uma numa mensagem ao agente do Lovable, em ordem: 1. a fila e as
-- rodadas; 2. os retornos e o Devolver; 3. as ligações e o pedido de permissão; 4. os produtores da
-- fila e a equipe; 5. a entrada do webhook e os gatilhos. Recria 23 funções, a partir do texto mais
-- recente de cada uma na base, com a mesma assinatura, os mesmos atributos e os mesmos grants (os
-- acréscimos marcados "novo (modo teste)"), e cria 2 gatilhos. As partes 1 a 3, já aplicadas, dizem
-- 22 e não listam a 23ª, a tg_mensagens_envio_falhou, que entrou na parte 4 depois delas (S3 da
-- revisão da fase B): a trava delas não a confere, e elas continuam podendo rodar de novo. Com o
-- modo desligado (o padrão, nas cópias e em quem já usa), tudo faz o mesmo de antes. O modo só
-- liga com a parte 5 (modo_teste_definir recusa com 'modo_teste_incompleto' sem o gatilho
-- mensagens_sem_resposta): parar no meio não muda nada.
-- Depende de: nina_modo_teste_funcoes. Vai depois da revisão final do código da fase B e antes de
-- publicar a tela que liga o modo, junto com o deploy da nina-worker e da nina-ligacoes.
-- Nenhuma tabela nem coluna muda, nada é semeado, sem tempo real, sem gatilho em auth.users: a
-- preparar_copia() não muda. Só acrescenta (as recriadas mantêm a assinatura). Pode rodar duas
-- vezes. Sem BEGIN/COMMIT.
-- Esta parte: concluir_envio (base 0053) e falhar_envio (base 0002), produtoras da fila;
-- assumir_conversa e registrar_saida_celular (base 0006) e desativar_membro (base 0009): só a
-- compartilhada (travam a conversa antes da rodada e das bolhas, a ordem inversa da troca); e a
-- tg_mensagens_envio_falhou (base 0018), a passagem para a equipe da bolha que falha: não passa
-- quem está fora do teste.
-- Depende de: nina_modo_teste_regras_3 (e das anteriores). Ordem: a 4ª das 5.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select e.nome, case when p.oid is null then 'ausente' when md5(p.prosrc) = e.hp then 'partida'
--   when md5(p.prosrc) = e.he then 'envio' else 'outro' end as estado from (values
--   ('concluir_envio(uuid, text, text)', '48e7bcaadc921202151d56d1b062ee75', 'a38ec17accca078d4a4cef598c25bfbf'),
--   ('falhar_envio(uuid, text, boolean)', 'd15e86b5b91897077cbb56f25b9a2f36', '3798e277092f7419dadc0d19aebd98ce'),
--   ('tg_mensagens_envio_falhou()', '1bcb5757597d8934f79d5f914d89ca66', '77de095ca896efa01c274e06916d28b9'),
--   ('assumir_conversa(uuid)', '5873891286c56e0146b904ee4f6ad4cd', 'e16face92cc327d287aa050f941ae90a'),
--   ('registrar_saida_celular(uuid, jsonb, jsonb)', 'a934e18585883a991e430ea66074f575', 'f5b5122ab23b2d8ead1c75a183b871ab'),
--   ('desativar_membro(uuid)', '6f98007a403a1b5f9350be80ba325a0d', '173c2fa0ccba38aac15cbe62935884b9'))
--   e(nome, hp, he) left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
--   order by 1
-- Antes: as 6 'partida'. Depois: as 6 'envio'. Se o agente do Lovable reformatar um
-- corpo, sai 'outro': comparar o arquivo de drizzle/ com este e só seguir se a diferença for de
-- forma.

-- ---------------------------------------------------------------------
-- Trava: a mesma nas 5 partes, salvo o c_parte. Sem o nina_modo_teste_funcoes, para
-- (falta_nina_modo_teste_funcoes). Sem uma parte anterior (uma função dela ainda com o texto de
-- partida), para (falta_parte_anterior_do_modo_teste). Com uma das 23 recriadas mudada por outra
-- entrega (a de parte anterior sem o texto deste envio; a desta ou de uma seguinte sem o de partida
-- nem o deste envio; ou com outros atributos de execução), para (funcao_mudou_antes_do_modo_teste).
-- Com um dos 2 gatilhos com outra definição, para (gatilho_mudou_antes_do_modo_teste).
-- ---------------------------------------------------------------------
do $$
declare
  c_parte constant integer := 4;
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
  -- as 23 recriadas: a parte, a assinatura, o md5 do corpo de partida (h_partida, o da base citada no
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
      (4, 'tg_mensagens_envio_falhou()', '1bcb5757597d8934f79d5f914d89ca66', '77de095ca896efa01c274e06916d28b9', 't v f u f 100 0 search_path=""'),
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
-- concluir_envio (texto da base 0053), produtora: no eco duplicado, devolve à fila as bolhas da Ciranda
-- que a duplicata cancelou. Acréscimo marcado "novo (modo teste)": a trava compartilhada no começo.
-- Mesma assinatura e grants.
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
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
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

-- ---------------------------------------------------------------------
-- falhar_envio (texto da base 0002), produtora: a falha passageira devolve a bolha à fila. Acréscimo
-- marcado "novo (modo teste)": a trava compartilhada no começo. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.falhar_envio(p_msg uuid, p_erro text, p_definitivo boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.mensagens;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  select * into v_m from public.mensagens m where m.id = p_msg for update;
  if not found then
    raise exception using message = 'mensagem_nao_encontrada', errcode = 'P0001';
  end if;
  if v_m.status not in ('na_fila', 'enviando') then
    return;
  end if;

  if coalesce(p_definitivo, false) or coalesce(v_m.tentativas, 0) >= 3 then
    update public.mensagens m
       set status = 'falhou', erro = p_erro, status_em = now()
     where m.id = p_msg;
  else
    update public.mensagens m
       set status = 'na_fila', erro = p_erro, status_em = now(),
           enviar_apos = now() + interval '30 seconds'
     where m.id = p_msg;
  end if;
end;
$$;

revoke execute on function public.falhar_envio(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.falhar_envio(uuid, text, boolean) to service_role;

-- ---------------------------------------------------------------------
-- tg_mensagens_envio_falhou (texto da base 0018; o gatilho mensagens_envio_falhou, da base 0048,
-- não muda): a passagem automática para a equipe quando uma bolha da Ciranda fica em 'falhou'.
-- Acréscimo marcado "novo (modo teste)" (S3 da revisão da fase B): com o modo ligado e o contato
-- fora da lista, a conversa não passa para a equipe. É a bolha reservada antes de o modo ligar (já
-- 'enviando': a troca de estado só cancela as que estão na fila) que falha depois, por qualquer
-- caminho que grava 'falhou': falhar_envio (acima), pegar_envios (sem_resposta_do_envio e
-- conexao_inativa, parte 1) e atualizar_status (falha_no_gateway, parte 5). Os três pegam a trava
-- compartilhada como primeira instrução: o modo e a lista lidos aqui não mudam até o fim da
-- transação. A bolha fica 'falhou' (ela não saiu: o chat mostra a falha), a conversa continua com a
-- Ciranda, que não atende quem está fora, e nenhum evento 'passou' é gravado. Com o modo desligado, ou
-- com o contato na lista, o mesmo de antes. Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.tg_mensagens_envio_falhou()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_modo public.conversa_modo;
begin
  -- novo (modo teste): com o modo ligado, quem esta fora da lista nao passa para a equipe sozinho
  -- (a bolha da Ciranda reservada antes de o modo ligar, que falha depois). Quem grava 'falhou' ja
  -- segura a trava compartilhada do modo teste: o modo e a lista nao mudam ate o fim da transacao.
  -- A bolha fica 'falhou' (ela nao saiu), e a conversa fica como esta
  if not public.nina_atende(new.conversa_id) then
    return null;
  end if;

  select c.modo into v_modo from public.conversas c where c.id = new.conversa_id for update;

  if v_modo is distinct from 'nina' then
    return null;
  end if;

  update public.conversas c
     set modo = 'humano',
         aguardando_humano_desde = now(),
         motivo_humano = 'envio_falhou',
         responder_apos = null
   where c.id = new.conversa_id;

  -- a Ciranda para nela: as outras bolhas dela na fila não saem
  update public.mensagens m
     set status = 'cancelada', status_em = now()
   where m.id in (select f.id
                    from public.mensagens f
                   where f.conversa_id = new.conversa_id
                     and f.origem = 'nina' and f.status = 'na_fila'
                     for update skip locked);

  -- a Ciranda para nela: a rodada que ainda roda nessa conversa é cancelada e solta as entradas
  with canceladas as (
    update public.rodadas r
       set status = 'cancelada', terminada_em = now()
     where r.id in (select k.id
                      from public.rodadas k
                     where k.conversa_id = new.conversa_id
                       and k.status = 'rodando' and not k.passou_humano
                       for update skip locked)
    returning r.id
  )
  update public.mensagens m
     set rodada_id = null
   where m.id in (select e.id
                    from public.mensagens e
                    join canceladas k on k.id = e.rodada_id
                   where e.direcao = 'entrada'
                     for update of e skip locked);

  if new.rodada_id is not null then
    update public.rodadas r set foi_para_equipe = true where r.id = new.rodada_id;
  end if;

  insert into public.conversa_eventos (conversa_id, tipo, motivo)
  values (new.conversa_id, 'passou', 'envio_falhou');

  return null;
end;
$$;

revoke execute on function public.tg_mensagens_envio_falhou() from public, anon, authenticated, service_role;
grant execute on function public.tg_mensagens_envio_falhou() to postgres;

-- ---------------------------------------------------------------------
-- assumir_conversa (texto da base 0006). Acréscimo marcado "novo (modo teste)": a trava
-- compartilhada do modo teste como primeira instrução, antes da conversa, das bolhas e da rodada
-- (S14: a troca de estado trava a rodada antes da conversa). Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.assumir_conversa(p_conversa uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_membro uuid := public.membro_atual();
  v_antes public.conversas;
  v_de text;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  -- novo: espera o desativar_membro que estiver rodando (for update no membro) e
  -- confere de novo que a pessoa continua ativa. Sem isso, quem é desativado
  -- enquanto clica em Assumir fica com a conversa (decisão 4). Ordem das travas
  -- igual à do desativar_membro: membro, depois conversa.
  perform 1 from public.membros mb where mb.id = v_membro and mb.ativo for share;
  if not found then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;

  -- novo: o estado de antes (travado), para o evento
  select * into v_antes from public.conversas c where c.id = p_conversa for update;
  if not found then
    raise exception using message = 'conversa_nao_encontrada', errcode = 'P0001';
  end if;

  update public.conversas c
     set modo = 'humano',
         responsavel_id = v_membro,
         aguardando_humano_desde = null,
         motivo_humano = case when c.modo = 'nina' then 'humano_tela'::public.motivo_humano
                              else c.motivo_humano end,
         responder_apos = null
   where c.id = p_conversa;
  if not found then
    raise exception using message = 'conversa_nao_encontrada', errcode = 'P0001';
  end if;

  update public.mensagens m
     set status = 'cancelada', status_em = now()
   where m.conversa_id = p_conversa and m.origem = 'nina' and m.status = 'na_fila';

  with canceladas as (
    update public.rodadas r
       set status = 'cancelada', terminada_em = now()
     where r.conversa_id = p_conversa and r.status = 'rodando' and not r.passou_humano
    returning r.id
  )
  update public.mensagens m
     set rodada_id = null
    from canceladas k
   where m.rodada_id = k.id and m.direcao = 'entrada';

  -- novo
  if v_antes.modo = 'nina' or v_antes.responsavel_id is distinct from v_membro then
    v_de := case when v_antes.modo = 'nina' then 'nina'
                 when v_antes.responsavel_id is not null then 'outro'
                 when v_antes.aguardando_humano_desde is null then 'celular'
                 else 'espera' end;
    insert into public.conversa_eventos (conversa_id, tipo, membro_id, de, de_membro_id, por_envio)
    values (p_conversa, 'assumiu', v_membro, v_de,
            case when v_de = 'outro' then v_antes.responsavel_id end, false);
  end if;
end;
$$;

revoke execute on function public.assumir_conversa(uuid) from public, anon;
grant execute on function public.assumir_conversa(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- registrar_saida_celular (texto da base 0006), a mensagem que a equipe manda pelo celular. Acréscimo
-- marcado "novo (modo teste)": a trava compartilhada do modo teste como primeira instrução: a
-- mensagem humana passa a conversa para a equipe e cancela as bolhas e a rodada da Ciranda (conversa,
-- depois bolhas e rodada: a ordem inversa da troca de estado). Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.registrar_saida_celular(p_conexao uuid, p_ids jsonb, p_msg jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id_ext  text := nullif(btrim(coalesce(p_msg ->> 'id_externo', '')), '');
  v_gw      text := nullif(btrim(coalesce(p_msg ->> 'id_gateway', '')), '');
  v_ref     text := nullif(btrim(coalesce(p_msg ->> 'midia_ref_externa', '')), '');
  v_texto   text := public.texto_normalizado(p_msg ->> 'texto');
  v_tipo    public.mensagem_tipo := public.tipo_de_mensagem(p_msg ->> 'tipo');
  v_cita    text := nullif(btrim(coalesce(p_msg ->> 'responde_a_id_externo', '')), '');
  v_resp    uuid;
  v_momento timestamptz;
  v_contato uuid;
  v_conv    uuid;
  v_msg     uuid;
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if v_id_ext is null or nullif(p_msg ->> 'tipo', '') is null or nullif(p_msg ->> 'momento', '') is null then
    raise exception using message = 'mensagem_invalida', errcode = 'P0001';
  end if;
  v_momento := (p_msg ->> 'momento')::timestamptz;

  select m.id into v_msg
  from public.mensagens m
  where m.conexao_id = p_conexao and m.id_externo = v_id_ext;
  if v_msg is not null then
    return v_msg;
  end if;

  -- conhecida pelo id do gateway (o envio devolveu so esse id)
  if v_gw is not null then
    select m.id into v_msg
    from public.mensagens m
    where m.conexao_id = p_conexao and m.direcao = 'saida' and m.id_gateway = v_gw
    order by m.criado_em desc, m.id
    limit 1
    for update;
    if v_msg is not null then
      update public.mensagens m
         set id_externo = v_id_ext
       where m.id = v_msg and m.id_externo is null;
      return v_msg;
    end if;
  end if;

  v_contato := public.contato_por_ids(p_conexao, p_ids, null);
  v_conv := public.conversa_do_contato(v_contato, p_conexao);

  -- eco do nosso envio
  select m.id into v_msg
  from public.mensagens m
  where m.conversa_id = v_conv
    and m.direcao = 'saida'
    and m.origem in ('nina', 'humano_tela')
    and m.status in ('enviando', 'enviada')
    and m.id_externo is null
    and public.texto_normalizado(m.texto) is not distinct from v_texto
    and (v_texto is not null
         or (m.tipo = v_tipo
             and (nullif(p_msg ->> 'midia_nome', '') is null or m.midia_nome = p_msg ->> 'midia_nome')
             and (nullif(p_msg ->> 'midia_mime', '') is null or m.midia_mime = p_msg ->> 'midia_mime')))
    and coalesce(m.status_em, m.criado_em) > now() - interval '60 seconds'
  order by m.criado_em, m.ordem nulls last, m.id
  limit 1
  for update;

  if v_msg is not null then
    update public.mensagens m
       set id_externo = v_id_ext,
           id_gateway = coalesce(m.id_gateway, nullif(p_msg ->> 'id_gateway', ''))
     where m.id = v_msg;
    return v_msg;
  end if;

  -- novo: a citação, pela mesma conexão
  if v_cita is not null then
    select m.id into v_resp
    from public.mensagens m
    where m.conexao_id = p_conexao and m.id_externo = v_cita;
  end if;

  insert into public.mensagens (
    conversa_id, conexao_id, direcao, origem, tipo, texto, status, status_em,
    midia_ref_externa, midia_mime, midia_nome, midia_tamanho, midia_status,
    id_externo, id_gateway, momento, evento_id, responde_a_id)
  values (
    v_conv, p_conexao, 'saida', 'humano_celular', v_tipo,
    p_msg ->> 'texto', 'enviada', v_momento,
    v_ref, p_msg ->> 'midia_mime', p_msg ->> 'midia_nome',
    (nullif(p_msg ->> 'midia_tamanho', ''))::bigint,
    case when v_ref is not null then 'pendente'::public.midia_status end,
    v_id_ext, v_gw, v_momento,
    (nullif(p_msg ->> 'evento_id', ''))::bigint,
    v_resp)
  on conflict (conexao_id, id_externo) where id_externo is not null do nothing
  returning id into v_msg;

  if v_msg is null then
    select m.id into v_msg
    from public.mensagens m
    where m.conexao_id = p_conexao and m.id_externo = v_id_ext;
  end if;
  return v_msg;
end;
$$;

revoke execute on function public.registrar_saida_celular(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.registrar_saida_celular(uuid, jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- desativar_membro (texto da base 0009). Acréscimo marcado "novo (modo teste)": a trava
-- compartilhada do modo teste como primeira instrução: ela solta as conversas do membro (várias
-- linhas de conversa, numa ordem que a troca de estado não segue). Mesma assinatura e grants.
-- ---------------------------------------------------------------------
create or replace function public.desativar_membro(p_membro uuid)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu     uuid;
  v_alvo   public.membros%rowtype;
  v_ids    uuid[];
begin
  -- novo (modo teste): a trava compartilhada do modo teste, antes de qualquer linha (a troca de
  -- estado, com a exclusiva, espera esta transação terminar, e esta espera a troca)
  perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();
  if p_membro = v_eu then
    raise exception using message = 'proprio_membro', errcode = 'P0001';
  end if;

  select m.* into v_alvo from public.membros m where m.id = p_membro for update;
  if not found then
    raise exception using message = 'nao_encontrado', errcode = 'P0001';
  end if;

  if v_alvo.ativo then
    update public.membros m set ativo = false where m.id = p_membro;
  end if;

  with devolvidas as (
    update public.conversas c
       set responsavel_id = null,
           aguardando_humano_desde = now()
     where c.responsavel_id = p_membro
    returning c.id
  ), eventos as (
    insert into public.conversa_eventos (conversa_id, tipo, de, de_membro_id)
    select d.id, 'voltou_para_fila', 'outro', p_membro from devolvidas d
    returning conversa_id
  )
  select coalesce(array_agg(e.conversa_id order by e.conversa_id), '{}'::uuid[])
    into v_ids
    from eventos e;

  if v_alvo.ativo or cardinality(v_ids) > 0 then
    insert into public.auditoria (ator_membro_id, acao, alvo, detalhe)
    values (v_eu, 'membro_desativado', p_membro::text,
            jsonb_build_object('nome', v_alvo.nome, 'conversas_devolvidas', cardinality(v_ids)));
  end if;

  return v_ids;
end;
$$;

revoke execute on function public.desativar_membro(uuid) from public, anon;
grant execute on function public.desativar_membro(uuid) to authenticated, service_role;