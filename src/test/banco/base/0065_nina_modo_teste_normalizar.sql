-- nina_modo_teste_normalizar (3b do modo teste, 28/11/2026; docs/spec-modo-teste.md, seção 4).
-- Conserta a numero_teste_normalizar do nina_modo_teste_funcoes (base 0064). No caminho até o
-- agente do Lovable, os escapes de Unicode dos três colchetes de caracteres dela viraram os
-- próprios caracteres, e no terceiro (os espaços que o \s do JS aceita) os espaços Unicode viraram
-- espaços comuns: o texto aplicado (md5 do corpo 4e797b4d47e0fb7665f825763e47aae7) perdeu U+00A0,
-- U+1680, U+2000 a U+200A, U+2028, U+2029, U+202F e U+205F (o U+3000 ficou). Um número digitado
-- com um desses espaços (o espaço que não quebra, comum ao colar de outro app) o normalizarNumero
-- do app aceita e a função recusa: a tela mostra o número como válido e o banco responde
-- numero_invalido.
-- Esta versão faz o que o 3º envio pretendia, com o código só em ASCII (à prova de transporte):
-- cada caractere especial sai de chr(<código>), concatenado, sem escape nenhum. Os mesmos
-- caracteres do normalizarNumero (src/features/servidor/numero-whatsapp.ts):
-- - as marcas invisíveis saem: U+200E e U+200F (chr 8206 e 8207), U+202A a U+202E (8234 a 8238),
--   U+2066 a U+2069 (8294 a 8297) e o BOM U+FEFF (65279);
-- - os traços viram hífen: U+2010 a U+2015 (8208 a 8213) e o sinal de menos U+2212 (8722);
-- - os espaços do \s do JS viram espaço: U+00A0 (160), U+1680 (5760), U+2000 a U+200A (8192 a
--   8202), U+2028 (8232), U+2029 (8233), U+202F (8239), U+205F (8287) e U+3000 (12288);
-- - os brancos ASCII (espaço, tab 9, quebra de linha 10, tab vertical 11, form feed 12, retorno 13)
--   saem das pontas e contam como espaço no meio.
-- O resto da regra não muda: com "+", 8 a 15 dígitos; sem "+", tira os zeros da frente, 10 ou 11
-- dígitos ganham o 55 e 12 ou 13 começando com 55 ficam; com o 55, só número brasileiro válido.
-- Nulo = inválido. Mesma assinatura, mesmos atributos (sql, immutable, search_path vazio, sem
-- security definer) e o mesmo GRANT explícito (authenticated e service_role; a tela chama pela
-- numero_teste_incluir, e o servidor pode chamar direto).
-- Depende de: nina_modo_teste_funcoes (a função com o texto aplicado). Ordem: depois do 3º envio,
-- antes ou depois do nina_modo_teste_regras (as 5 partes não chamam esta função nem conferem o
-- texto dela). Nada é semeado, sem tempo real, sem gatilho em auth.users: a preparar_copia() não
-- muda. Não muda tabela nenhuma: numeros_teste.numero já guarda só dígitos (a chave gerada usa a
-- numero_chave, que não chama esta). Pode rodar duas vezes. Sem BEGIN/COMMIT.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select md5(p.prosrc) as h, public.numero_teste_normalizar('11' || chr(160) || '98765-4321') as nbsp
--   from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.numero_teste_normalizar(text)')
-- Antes: 4e797b4d47e0fb7665f825763e47aae7 e nbsp nulo. Depois: o h_envio da trava abaixo e
-- nbsp 5511987654321.

-- ---------------------------------------------------------------------
-- Trava: sem a numero_teste_normalizar (o nina_modo_teste_funcoes), para
-- (falta_nina_modo_teste_funcoes). Com outro texto que não o aplicado pelo 3º envio (h_partida) nem
-- o deste envio (h_envio), ou com outros atributos de execução, para
-- (funcao_mudou_antes_do_modo_teste): outra entrega a mudou, e este envio desfaria a mudança.
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if to_regprocedure('public.numero_teste_normalizar(text)') is null then
    raise exception using message = 'falta_nina_modo_teste_funcoes',
      hint = 'Aplique antes o nina_modo_teste_enums, o nina_modo_teste_tabelas e o nina_modo_teste_funcoes, nessa ordem.';
  end if;
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('numero_teste_normalizar(text)', '4e797b4d47e0fb7665f825763e47aae7', 'c77a3454c2c53d8de4f87829db896476', 'f i f u f 100 0 search_path=""')
    ) e(nome, h_partida, h_envio, atributos)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where md5(p.prosrc) not in (e.h_partida, e.h_envio)
      or concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
                   p.procost, p.prorows, array_to_string(p.proconfig, ','))
         is distinct from e.atributos;
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_do_modo_teste',
      hint = 'Com outro texto ou outros atributos que os do 3o envio do modo teste e os deste: ' || v_mudou
             || '. Monte este envio de novo a partir do texto e dos atributos em vigor (CLAUDE.md, item 12) e troque os hashes da lista.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- numero_teste_normalizar (texto da base 0064, consertado): os três colchetes de caracteres
-- montados com chr(), na consulta k; os brancos ASCII também (sem barra invertida no código).
-- O resto, a mesma regra, passo a passo: w tira as marcas, troca os traços e os espaços e apara
-- as pontas; x guarda os dígitos sem os zeros da frente; y aplica a regra do "+" e a do 55.
-- ---------------------------------------------------------------------
create or replace function public.numero_teste_normalizar(p_texto text)
returns text
language sql
immutable
set search_path = ''
as $$
  with k as (
    select '[' || chr(8206) || chr(8207) || chr(8234) || '-' || chr(8238)
               || chr(8294) || '-' || chr(8297) || chr(65279) || ']' as invisiveis,
           '[' || chr(8208) || '-' || chr(8213) || chr(8722) || ']' as tracos,
           '[' || chr(160) || chr(5760) || chr(8192) || '-' || chr(8202)
               || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || ']' as espacos,
           ' ' || chr(9) || chr(10) || chr(11) || chr(12) || chr(13) as brancos,
           '^[0-9 ' || chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || '().-]+$' as digitavel
  ), w as (
    select btrim(
             regexp_replace(
               regexp_replace(
                 regexp_replace(coalesce(p_texto, ''), k.invisiveis, '', 'g'),
                 k.tracos, '-', 'g'),
               k.espacos, ' ', 'g'),
             k.brancos) as t,
           k.digitavel
      from k
  ), x as (
    select w.t, w.digitavel,
           regexp_replace(regexp_replace(w.t, '[^0-9]', '', 'g'), '^0+', '') as z
      from w
  ), y as (
    select case
             when x.t = '' then null
             when left(x.t, 1) = '+' then
               case when substr(x.t, 2) ~ x.digitavel
                         and length(regexp_replace(x.t, '[^0-9]', '', 'g')) between 8 and 15
                    then regexp_replace(x.t, '[^0-9]', '', 'g') end
             when x.t ~ x.digitavel then
               case when length(x.z) in (10, 11) then '55' || x.z
                    when length(x.z) in (12, 13) and x.z like '55%' then x.z end
           end as d
      from x
  )
  select case
           when y.d is null then null
           when y.d ~ '^55' and y.d !~ '^55[1-9]{2}([2-9][0-9]{7}|9[0-9]{8})$' then null
           else y.d
         end
    from y;
$$;
revoke execute on function public.numero_teste_normalizar(text) from public, anon;
grant execute on function public.numero_teste_normalizar(text) to authenticated, service_role;