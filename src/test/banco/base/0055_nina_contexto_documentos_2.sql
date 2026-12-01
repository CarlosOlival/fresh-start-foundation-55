-- nina_contexto_documentos_2 (documentos no Contexto, docs/spec-contexto-documentos.md).
-- 2º de 2 envios. Depende do 1º (nina_contexto_documentos_1: a tabela contexto_documentos e a
-- coluna contexto_versoes.documentos); a trava abaixo para com erro claro sem ele.
-- Função nova: contexto_documento_registrar. Recriadas com a mesma assinatura, partindo do texto
-- mais recente: contexto_salvar (0017) e contexto_restaurar (0009). Pode rodar duas vezes.

-- ---------------------------------------------------------------------
-- Trava: sem o envio 1, este envio para aqui. O plpgsql só confere a tabela e a coluna quando a
-- função roda; sem a trava, o envio entraria sem erro e todo Salvar do Contexto quebraria.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.contexto_documentos') is null
     or not exists (select 1
                      from information_schema.columns
                     where table_schema = 'public' and table_name = 'contexto_versoes'
                       and column_name = 'documentos') then
    raise exception using message = 'falta_o_envio_1_documentos',
      hint = 'Aplique antes o nina_contexto_documentos_1 (a tabela contexto_documentos e a coluna contexto_versoes.documentos).';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- contexto_documento_registrar: grava o documento que o admin acabou de subir ao bucket
-- 'contexto' (o arquivo tem o nome p_id), com o texto lido no navegador. Ainda não entra em
-- versão nenhuma: quem põe na versão é o contexto_salvar (chave 'documentos'). O mesmo id de
-- novo (a tela tentou de novo) não grava nada e devolve o id. Devolve o id.
-- ---------------------------------------------------------------------
create or replace function public.contexto_documento_registrar(
  p_id uuid,
  p_nome text,
  p_mime text,
  p_tamanho integer,
  p_texto text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_letras constant int := 40000;
  c_max_bytes constant int := 10485760;
  v_eu uuid;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();

  if p_id is null or p_nome is null or p_mime is null or p_tamanho is null or p_texto is null
     or char_length(btrim(p_nome)) = 0 or char_length(btrim(p_texto)) = 0
     or p_mime not in ('application/pdf', 'text/plain', 'text/markdown')
     or p_tamanho < 1 or p_tamanho > c_max_bytes then
    raise exception using message = 'mudancas_invalidas', errcode = '22023';
  end if;
  if char_length(p_texto) > c_max_letras then
    raise exception using message = 'limite_documentos', errcode = 'P0001';
  end if;

  insert into public.contexto_documentos (id, nome, mime, tamanho, texto, criado_por)
  values (p_id, left(btrim(p_nome), 200), p_mime, p_tamanho, p_texto, v_eu)
  on conflict (id) do nothing;

  return p_id;
end;
$$;

revoke execute on function public.contexto_documento_registrar(uuid, text, text, integer, text) from public, anon;
grant execute on function public.contexto_documento_registrar(uuid, text, text, integer, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- contexto_salvar (texto da 0017). Acréscimo: a chave 'documentos', a lista de ids da versão
-- (na ordem em que entram no prompt). Conta como um campo na junção: dois admins mexendo nos
-- documentos ao mesmo tempo dão contexto_mudou. No máximo 5 documentos e 40.000 letras somadas
-- (limite_documentos); id repetido ou fora do formato dá mudancas_invalidas; id que não está em
-- contexto_documentos dá nao_encontrado.
-- O resto é igual: junção de campos, contexto_mudou, nada diferente devolve a atual.
-- Devolve {id, numero} da versão gravada.
-- ---------------------------------------------------------------------
create or replace function public.contexto_salvar(
  p_base bigint,
  p_mudancas jsonb,
  p_origem public.contexto_origem default 'edicao'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_campos constant text[] := array['empresa_oferta', 'cliente_ideal', 'preco', 'diferenciais',
                                    'objecoes', 'quando_passar_humano', 'tom_voz', 'horario'];
  c_limite constant int := 2000;
  c_max_itens constant int := 50;
  c_max_docs constant int := 5;
  c_max_letras_docs constant int := 40000;
  v_eu      uuid;
  v_origem  public.contexto_origem := coalesce(p_origem, 'edicao');
  v_atual   jsonb;
  v_base    jsonb;
  v_novo    jsonb;
  v_chave   text;
  v_valor   jsonb;
  v_item    jsonb;
  v_itens   jsonb;
  v_docs    jsonb;
  v_n       int;
  v_letras  bigint;
  v_id      bigint;
  v_numero  int;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();

  if v_origem = 'restauracao' then
    raise exception using message = 'mudancas_invalidas', errcode = '22023';
  end if;
  if p_mudancas is null or jsonb_typeof(p_mudancas) <> 'object' then
    raise exception using message = 'mudancas_invalidas', errcode = '22023';
  end if;

  -- Formato e tamanho de cada mudança.
  for v_chave, v_valor in select k.key, k.value from jsonb_each(p_mudancas) k loop
    if v_chave = 'itens' then
      if jsonb_typeof(v_valor) <> 'array' then
        raise exception using message = 'mudancas_invalidas', errcode = '22023';
      end if;
      if jsonb_array_length(v_valor) > c_max_itens then
        raise exception using message = 'limite_itens', errcode = 'P0001';
      end if;
      v_itens := '[]'::jsonb;
      for v_item in select e.value from jsonb_array_elements(v_valor) e loop
        if jsonb_typeof(v_item) <> 'object'
           or jsonb_typeof(v_item -> 'pergunta') is distinct from 'string'
           or jsonb_typeof(v_item -> 'resposta') is distinct from 'string' then
          raise exception using message = 'mudancas_invalidas', errcode = '22023';
        end if;
        if char_length(v_item ->> 'pergunta') > c_limite
           or char_length(v_item ->> 'resposta') > c_limite then
          raise exception using message = 'limite_tamanho', errcode = 'P0001';
        end if;
        v_itens := v_itens || jsonb_build_array(jsonb_build_object(
                     'pergunta', v_item ->> 'pergunta', 'resposta', v_item ->> 'resposta'));
      end loop;
    -- novo: os documentos da versão
    elsif v_chave = 'documentos' then
      if jsonb_typeof(v_valor) <> 'array' then
        raise exception using message = 'mudancas_invalidas', errcode = '22023';
      end if;
      if jsonb_array_length(v_valor) > c_max_docs then
        raise exception using message = 'limite_documentos', errcode = 'P0001';
      end if;
      v_docs := '[]'::jsonb;
      for v_item in select e.value from jsonb_array_elements(v_valor) e loop
        if jsonb_typeof(v_item) <> 'string'
           or (v_item #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          raise exception using message = 'mudancas_invalidas', errcode = '22023';
        end if;
        -- o mesmo texto que o to_jsonb da coluna uuid[] dá (minúsculas), para comparar
        v_docs := v_docs || jsonb_build_array(((v_item #>> '{}')::uuid)::text);
      end loop;
      if (select count(distinct e.value) from jsonb_array_elements(v_docs) e) <> jsonb_array_length(v_docs) then
        raise exception using message = 'mudancas_invalidas', errcode = '22023';
      end if;
      select count(*), coalesce(sum(char_length(d.texto)), 0) into v_n, v_letras
        from public.contexto_documentos d
       where d.id in (select (e.value #>> '{}')::uuid from jsonb_array_elements(v_docs) e);
      if v_n <> jsonb_array_length(v_docs) then
        raise exception using message = 'nao_encontrado', errcode = 'P0001';
      end if;
      if v_letras > c_max_letras_docs then
        raise exception using message = 'limite_documentos', errcode = 'P0001';
      end if;
    elsif v_chave = any (c_campos) then
      if jsonb_typeof(v_valor) <> 'string' then
        raise exception using message = 'mudancas_invalidas', errcode = '22023';
      end if;
      if char_length(v_valor #>> '{}') > c_limite then
        raise exception using message = 'limite_tamanho', errcode = 'P0001';
      end if;
    else
      raise exception using message = 'mudancas_invalidas', errcode = '22023';
    end if;
  end loop;

  -- Um admin por vez daqui até o insert.
  perform pg_advisory_xact_lock(hashtext('nina.contexto'));

  select to_jsonb(cv) into v_atual
    from public.contexto_versoes cv
   order by cv.id desc
   limit 1;

  if p_base is null then
    if v_atual is not null then
      raise exception using message = 'contexto_mudou', errcode = 'P0001';
    end if;
    v_base := '{}'::jsonb;
  else
    select to_jsonb(cv) into v_base from public.contexto_versoes cv where cv.id = p_base;
    if v_base is null then
      raise exception using message = 'nao_encontrado', errcode = 'P0001';
    end if;
  end if;

  -- Junta: parte da atual (ou do vazio) e põe por cima o que mudou.
  v_novo := jsonb_build_object('itens', coalesce(v_atual -> 'itens', '[]'::jsonb),
                               'documentos', coalesce(v_atual -> 'documentos', '[]'::jsonb));
  foreach v_chave in array c_campos loop
    v_novo := v_novo || jsonb_build_object(v_chave, coalesce(v_atual ->> v_chave, ''));
  end loop;

  for v_chave, v_valor in select k.key, k.value from jsonb_each(p_mudancas) k loop
    if v_chave = 'itens' then
      v_valor := v_itens;
    elsif v_chave = 'documentos' then
      v_valor := v_docs;
    end if;
    -- igual ao que a tela abriu: não é mudança
    if p_base is not null and v_valor = (v_base -> v_chave) then
      continue;
    end if;
    -- mudou também entre a base e a atual: outro admin mexeu no mesmo campo
    if p_base is not null and (v_base -> v_chave) is distinct from (v_atual -> v_chave) then
      raise exception using message = 'contexto_mudou', errcode = 'P0001';
    end if;
    v_novo := v_novo || jsonb_build_object(v_chave, v_valor);
  end loop;

  -- Nada diferente da atual: não grava versão nova.
  if v_atual is not null
     and v_novo = (select jsonb_object_agg(k.key, k.value)
                     from jsonb_each(v_atual) k
                    where k.key = any (c_campos) or k.key in ('itens', 'documentos')) then
    return jsonb_build_object('id', (v_atual ->> 'id')::bigint, 'numero', (v_atual ->> 'numero')::int);
  end if;

  insert into public.contexto_versoes (empresa_oferta, cliente_ideal, preco, diferenciais, objecoes,
                                       quando_passar_humano, tom_voz, horario, itens, documentos,
                                       origem, criado_por)
  values (v_novo ->> 'empresa_oferta', v_novo ->> 'cliente_ideal', v_novo ->> 'preco',
          v_novo ->> 'diferenciais', v_novo ->> 'objecoes', v_novo ->> 'quando_passar_humano',
          v_novo ->> 'tom_voz', v_novo ->> 'horario', v_novo -> 'itens',
          (select coalesce(array_agg((e.value #>> '{}')::uuid order by e.ordinality), '{}'::uuid[])
             from jsonb_array_elements(v_novo -> 'documentos') with ordinality e),
          v_origem, v_eu)
  returning id, numero into v_id, v_numero;

  return jsonb_build_object('id', v_id, 'numero', v_numero);
end;
$$;

revoke execute on function public.contexto_salvar(bigint, jsonb, public.contexto_origem) from public, anon;
grant execute on function public.contexto_salvar(bigint, jsonb, public.contexto_origem) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- contexto_restaurar (texto da 0009). Acréscimo: a versão nova leva também os documentos da
-- restaurada. Restaurar a própria versão atual não grava nada e devolve a atual.
-- Devolve {id, numero} da versão gravada.
-- ---------------------------------------------------------------------
create or replace function public.contexto_restaurar(p_versao bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu      uuid;
  v_alvo    public.contexto_versoes%rowtype;
  v_atual   bigint;
  v_numero  int;
  v_id      bigint;
begin
  if not coalesce(public.eh_admin(), false) then
    raise exception using message = 'sem_acesso', errcode = 'P0001';
  end if;
  v_eu := public.membro_atual();

  perform pg_advisory_xact_lock(hashtext('nina.contexto'));

  select cv.* into v_alvo from public.contexto_versoes cv where cv.id = p_versao;
  if not found then
    raise exception using message = 'nao_encontrado', errcode = 'P0001';
  end if;

  select cv.id, cv.numero into v_atual, v_numero
    from public.contexto_versoes cv
   order by cv.id desc
   limit 1;
  if v_atual = p_versao then
    return jsonb_build_object('id', v_atual, 'numero', v_numero);
  end if;

  insert into public.contexto_versoes (empresa_oferta, cliente_ideal, preco, diferenciais, objecoes,
                                       quando_passar_humano, tom_voz, horario, itens, documentos,
                                       origem, criado_por, restaurada_de)
  values (v_alvo.empresa_oferta, v_alvo.cliente_ideal, v_alvo.preco, v_alvo.diferenciais,
          v_alvo.objecoes, v_alvo.quando_passar_humano, v_alvo.tom_voz, v_alvo.horario,
          v_alvo.itens, v_alvo.documentos, 'restauracao', v_eu, v_alvo.id)
  returning id, numero into v_id, v_numero;

  return jsonb_build_object('id', v_id, 'numero', v_numero);
end;
$$;

revoke execute on function public.contexto_restaurar(bigint) from public, anon;
grant execute on function public.contexto_restaurar(bigint) to authenticated, service_role;