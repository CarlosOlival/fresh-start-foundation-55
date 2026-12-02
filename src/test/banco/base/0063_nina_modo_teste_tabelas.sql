-- nina_modo_teste_tabelas (envio 2 de 4 do modo teste, 27/11/2026; docs/spec-modo-teste.md).
-- A estrutura do modo teste. Inerte: nenhuma função a usa ainda, o modo nasce desligado e a lista
-- nasce vazia.
-- - configuracao.modo_teste (boolean, nasce desligado) e modo_teste_desde (quando foi ligado; nulo
--   com o modo desligado). A cópia cria a linha única com o padrão (preparar_copia, base 0047): o
--   modo nasce desligado nela também.
-- - numero_chave(p_numero): a chave de um número de WhatsApp (só dígitos, com o código do país). No
--   número brasileiro válido (55, DDD de 1 a 9 nos dois dígitos e 8 dígitos começando de 2 a 9 ou 9
--   começando com 9), a chave é 55 + DDD + os 8 últimos dígitos: casa com e sem o 9 a mais do
--   celular. Fora disso (internacional, ou com 55 mas inválido), a chave é o próprio número: casa
--   exato. Imutável (é a coluna gerada da lista).
-- - numeros_teste: a lista de teste, até 50 linhas (o limite fica na função que inclui, do
--   nina_modo_teste_funcoes). Cada linha é um número (numero, só dígitos com o código do país, e a
--   chave gerada) ou um contato (contato_id, para quem só tem BSUID ou @lid: o "Incluir no teste"
--   da conversa). Uma chave e um contato não se repetem. O membro lê; ninguém grava pela tela (só
--   as funções do nina_modo_teste_funcoes, security definer, que conferem o admin).
-- - retornos_nao_enviado_motivo: o check ganha 'fora_do_teste' (o retorno ou o lembrete que a Ciranda
--   não mandou porque, na hora, o contato estava fora do teste). Os 6 motivos de antes continuam.
-- Depende de: nina_modo_teste_enums e da base até a 0058 (nina_edge_motor). Ordem: 2º envio do
-- modo teste, depois do nina_modo_teste_enums e antes do nina_modo_teste_funcoes. O types.ts muda
-- com ele (as duas colunas de configuracao, a tabela numeros_teste e a função numero_chave).
-- Só acrescenta: duas colunas com padrão, uma tabela nova, uma função nova; o check dos retornos é
-- trocado por um que aceita tudo o que o de antes aceitava e mais um valor (drop + add no mesmo
-- envio; nenhuma linha que existe deixa de passar). Nada é semeado, sem tempo real, sem gatilho em
-- auth.users: a preparar_copia() não muda. Pode rodar duas vezes. Sem BEGIN/COMMIT.

-- ---------------------------------------------------------------------
-- Trava: sem o nina_modo_teste_enums ou sem a base até a 0058, este envio para aqui. Também para
-- se a numero_chave já existir com outro texto (funcao_mudou_antes_do_modo_teste).
-- ---------------------------------------------------------------------
do $$
declare
  v_mudou text;
begin
  if not exists (select 1 from pg_catalog.pg_enum e
                   join pg_catalog.pg_type t on t.oid = e.enumtypid
                   join pg_catalog.pg_namespace n on n.oid = t.typnamespace
                  where n.nspname = 'public' and t.typname = 'rodada_status'
                    and e.enumlabel = 'suprimida')
     or not exists (select 1 from pg_catalog.pg_enum e
                      join pg_catalog.pg_type t on t.oid = e.enumtypid
                      join pg_catalog.pg_namespace n on n.oid = t.typnamespace
                     where n.nspname = 'public' and t.typname = 'auditoria_acao'
                       and e.enumlabel = 'modo_teste_alterado') then
    raise exception using message = 'falta_nina_modo_teste_enums',
      hint = 'Aplique antes o nina_modo_teste_enums.';
  end if;
  if to_regclass('public.retornos') is null
     or to_regclass('public.ligacao_permissoes') is null
     or not exists (select 1 from pg_catalog.pg_attribute a
                     where a.attrelid = to_regclass('public.motor')
                       and a.attname = 'url_edge' and a.attnum > 0 and not a.attisdropped) then
    raise exception using message = 'falta_a_base_0058',
      hint = 'Este banco precisa das migrations até a base 0058 (nina_edge_motor): os retornos, o pedido de permissão para ligar e o motor na edge.';
  end if;
  -- a função nova que já existe com outro texto (outra entrega a mudou): a coluna gerada da lista
  -- depende dela, e reaplicar este envio desfaria a mudança
  select string_agg(e.nome, ', ' order by e.nome) into v_mudou
    from (values
      ('numero_chave(text)', null, '311fc6117eca074ae79143a82e02ce67')
    ) e(nome, h_partida, h_envio)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
   where md5(p.prosrc) is distinct from e.h_envio;
  if v_mudou is not null then
    raise exception using message = 'funcao_mudou_antes_do_modo_teste',
      hint = 'Já existe com outro texto: ' || v_mudou
             || '. Refaça este envio a partir do texto em vigor (CLAUDE.md, item 12) e troque os hashes da lista.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- O interruptor (linha única de configuracao). Nasce desligado; ligado, guarda desde quando.
-- ---------------------------------------------------------------------
alter table public.configuracao
  add column if not exists modo_teste boolean not null default false,
  add column if not exists modo_teste_desde timestamptz;
alter table public.configuracao drop constraint if exists configuracao_modo_teste_desde;
alter table public.configuracao
  add constraint configuracao_modo_teste_desde check (modo_teste = (modo_teste_desde is not null));
comment on column public.configuracao.modo_teste is
  'Modo teste: ligado, a Ciranda só atende os contatos da lista numeros_teste (docs/spec-modo-teste.md). Gravado só pela modo_teste_definir.';

-- ---------------------------------------------------------------------
-- A chave do número. Só dígitos; brasileiro válido = 55 + DDD + 8 últimos dígitos; o resto, exato.
-- ---------------------------------------------------------------------
create or replace function public.numero_chave(p_numero text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when x.d ~ '^55[1-9]{2}([2-9][0-9]{7}|9[0-9]{8})$'
             then '55' || substr(x.d, 3, 2) || right(x.d, 8)
           else x.d
         end
    from (select nullif(regexp_replace(coalesce(p_numero, ''), '[^0-9]', '', 'g'), '') as d) x;
$$;
revoke execute on function public.numero_chave(text) from public, anon;
grant execute on function public.numero_chave(text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- A lista de teste. Um número (numero e a chave gerada) ou um contato (contato_id: quem só tem
-- BSUID ou @lid). O contato apagado leva a linha dele.
-- ---------------------------------------------------------------------
create table if not exists public.numeros_teste (
  id uuid primary key default gen_random_uuid(),
  numero text,
  chave text generated always as (public.numero_chave(numero)) stored,
  nome text,
  contato_id uuid references public.contatos (id) on delete cascade,
  criado_por uuid references public.membros (id) on delete set null,
  criado_em timestamptz not null default now(),
  constraint numeros_teste_alvo check (numero is not null or contato_id is not null),
  constraint numeros_teste_numero check (
    numero is null
    or (numero ~ '^[1-9][0-9]{7,14}$'
        and (numero !~ '^55' or numero ~ '^55[1-9]{2}([2-9][0-9]{7}|9[0-9]{8})$'))),
  constraint numeros_teste_nome check (nome is null or char_length(btrim(nome)) between 1 and 60)
);
create unique index if not exists numeros_teste_chave on public.numeros_teste (chave)
  where chave is not null;
create unique index if not exists numeros_teste_contato on public.numeros_teste (contato_id)
  where contato_id is not null;

revoke all on table public.numeros_teste from anon, authenticated;
grant all on table public.numeros_teste to service_role;
grant select on table public.numeros_teste to authenticated;
alter table public.numeros_teste enable row level security;
drop policy if exists numeros_teste_membro_le on public.numeros_teste;
create policy numeros_teste_membro_le on public.numeros_teste
  for select to authenticated using ((select public.eh_membro()));

-- ---------------------------------------------------------------------
-- O motivo novo do retorno e do lembrete não enviados: fora do teste (os 6 de antes continuam).
-- ---------------------------------------------------------------------
alter table public.retornos drop constraint if exists retornos_nao_enviado_motivo;
alter table public.retornos
  add constraint retornos_nao_enviado_motivo check (nao_enviado_motivo is null or nao_enviado_motivo in
    ('com_equipe', 'fora_24h', 'desconectado', 'passou_do_prazo', 'envio_recusado', 'nina_falhou',
     'fora_do_teste'));
