-- nina_contexto_documentos_3 (documentos no Contexto, versão 2: docs/spec-contexto-documentos.md).
-- 3º envio. Depende do 1º e do 2º (nina_contexto_documentos_1 e _2); a trava abaixo para com
-- erro claro sem eles.
-- A versão 2 não guarda mais o texto do documento: guarda a descrição que o modelo da Ciranda
-- escreve no upload e os tokens do documento. O registro passa a ser só do servidor (service_role),
-- que confere o arquivo e chama o modelo; a função de registro do 2º envio sai.
-- Muda o que já existia (coluna e função apagadas, colunas obrigatórias sem default): a tabela
-- precisa estar vazia (a trava confere), e nada publicado usa a versão 1.
-- contexto_salvar é recriada a partir do texto do 2º envio: até 10 documentos e sem a soma de
-- letras. contexto_restaurar não muda. Pode rodar duas vezes.

-- ---------------------------------------------------------------------
-- Trava: sem os envios 1 e 2, ou com documento gravado no formato da versão 1, para aqui.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.contexto_documentos') is null
     or not exists (select 1
                      from information_schema.columns
                     where table_schema = 'public' and table_name = 'contexto_versoes'
                       and column_name = 'documentos') then
    raise exception using message = 'falta_o_envio_1_documentos',
      hint = 'Aplique antes o nina_contexto_documentos_1 e o _2.';
  end if;
  -- a coluna texto ainda existe e há linha: apagar a coluna perderia o texto
  if exists (select 1
               from information_schema.columns
              where table_schema = 'public' and table_name = 'contexto_documentos'
                and column_name = 'texto')
     and exists (select 1 from public.contexto_documentos) then
    raise exception using message = 'contexto_documentos_nao_vazia',
      hint = 'A versão 2 não guarda o texto: a tabela precisa estar vazia para trocar as colunas.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- contexto_documentos: sai o texto; entram a descrição (até 300 letras) e os tokens (até 300 mil).
-- Gravada só pelo servidor (service_role); membro lê; ninguém muda nem apaga (os grants do 1º
-- envio continuam).
-- ---------------------------------------------------------------------
alter table public.contexto_documentos drop column if exists texto;
alter table public.contexto_documentos
  add column if not exists descricao text not null
    check (char_length(descricao) between 1 and 300);
alter table public.contexto_documentos
  add column if not exists tokens integer not null
    check (tokens between 1 and 300000);

comment on table public.contexto_documentos is
  'Documentos do Contexto (spec-contexto-documentos, versão 2). O id é o nome do arquivo no bucket contexto. Gravada só pelo servidor; imutável.';

-- ---------------------------------------------------------------------
-- A função de registro do 2º envio sai: o registro é do servidor.
-- ---------------------------------------------------------------------
drop function if exists public.contexto_documento_registrar(uuid, text, text, integer, text);

-- ---------------------------------------------------------------------
-- contexto_salvar (texto do 2º envio). Mudança: até 10 documentos por versão (limite_documentos)
-- e sem a soma de letras (cada consulta manda um documento só). O resto é igual: id repetido ou
-- fora do formato dá mudancas_invalidas; id que não está em contexto_documentos dá
-- nao_encontrado; dois admins mexendo nos documentos ao mesmo tempo dão contexto_mudou.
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
  c_max_docs constant int := 10;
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
      select count(*) into v_n
        from public.contexto_documentos d
       where d.id in (select (e.value #>> '{}')::uuid from jsonb_array_elements(v_docs) e);
      if v_n <> jsonb_array_length(v_docs) then
        raise exception using message = 'nao_encontrado', errcode = 'P0001';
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