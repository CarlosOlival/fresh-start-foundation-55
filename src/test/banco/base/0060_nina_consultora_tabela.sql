-- nina_consultora_tabela (envio 2 de 3 da Ciranda consultora, 27/11/2026; docs/spec-consultora.md,
-- seções 6 e 9). A tabela consultora_perguntas: cada pergunta livre à consultora reserva uma vaga
-- no teto diário da instalação ANTES de o servidor chamar o provedor de IA, e o servidor registra
-- depois o resultado e o uso. Guarda só contagens e carimbos: nenhum texto da pergunta nem da
-- resposta (a conversa fica só na memória da aba) e nenhum dado de lead.
-- - membro_id: quem perguntou (nulo se o membro for apagado; a pergunta continua contando no dia).
-- - dia: o dia em São Paulo da reserva; o teto conta por ele.
-- - status: 'reservada' (no ar) até o registro, que a fecha como 'respondida' ou 'falhou'.
-- - prazo_em: até quando a pergunta reservada ocupa a vaga do membro (uma pergunta no ar por
--   membro); depois dele, o membro pode perguntar de novo, e a reservada continua contando no dia.
-- - passos, tokens_entrada e tokens_saida: o uso somado das chamadas registradas (o custo em
--   dinheiro fica em ia_chamadas, tipo 'consultora').
-- Gravada e lida só pelas funções do nina_consultora_funcoes (security definer): RLS ligado, sem
-- policy, e nenhum privilégio para anon, authenticated nem service_role (como a tabela motor).
-- Depende de: nina_consultora_enums (a trava confere). Ordem: o 2º dos 3, antes do
-- nina_consultora_funcoes. Com o código de hoje no ar, nada muda: ninguém lê nem grava a tabela.
-- O types.ts ganha a tabela. Nada é semeado, sem tempo real, sem gatilho em auth.users e sem cron:
-- a preparar_copia() não muda; o remix leva a tabela vazia, que é o começo certo da cópia. Só
-- acrescenta. Pode rodar duas vezes. Sem BEGIN/COMMIT.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução; não lê a
-- tabela):
--   select c.relname, c.relrowsecurity, (select count(*) from pg_catalog.pg_policy p
--   where p.polrelid = c.oid) as policies, (select count(*) from pg_catalog.pg_attribute a
--   where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as colunas,
--   has_table_privilege('authenticated', c.oid, 'select') as authenticated_le,
--   has_table_privilege('service_role', c.oid, 'select') as servidor_le from pg_catalog.pg_class c
--   where c.oid = to_regclass('public.consultora_perguntas')
-- Antes: nenhuma linha. Depois: consultora_perguntas, true, 0, 10, false, false.

-- ---------------------------------------------------------------------
-- Trava: sem o nina_consultora_enums (o valor 'consultora' em chamada_tipo) ou sem a tabela
-- membros, este envio para aqui sem mudar nada.
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_catalog.pg_enum e
                  where e.enumtypid = to_regtype('public.chamada_tipo')
                    and e.enumlabel = 'consultora') then
    raise exception using message = 'falta_nina_consultora_enums',
      hint = 'Aplique antes o nina_consultora_enums: alter type public.chamada_tipo add value if not exists ''consultora''.';
  end if;
  if to_regclass('public.membros') is null then
    raise exception using message = 'falta_a_estrutura_inicial',
      hint = 'Este banco precisa da tabela public.membros (base 0000).';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- consultora_perguntas
-- ---------------------------------------------------------------------
create table if not exists public.consultora_perguntas (
  id uuid primary key default gen_random_uuid(),
  membro_id uuid references public.membros (id) on delete set null,
  dia date not null,
  status text not null default 'reservada',
  reservada_em timestamptz not null default now(),
  prazo_em timestamptz not null,
  registrada_em timestamptz,
  passos smallint,
  tokens_entrada integer,
  tokens_saida integer,
  constraint consultora_perguntas_status check (status in ('reservada', 'respondida', 'falhou')),
  constraint consultora_perguntas_registro check ((status = 'reservada') = (registrada_em is null)),
  constraint consultora_perguntas_uso check (
    (status = 'reservada' and passos is null and tokens_entrada is null and tokens_saida is null)
    or (status <> 'reservada'
        and passos is not null and tokens_entrada is not null and tokens_saida is not null
        and passos between 0 and 8 and tokens_entrada >= 0 and tokens_saida >= 0)),
  constraint consultora_perguntas_prazo check (prazo_em > reservada_em)
);

-- o teto conta as perguntas do dia; a pergunta no ar é procurada por membro
create index if not exists consultora_perguntas_dia on public.consultora_perguntas (dia);
create index if not exists consultora_perguntas_no_ar on public.consultora_perguntas (membro_id)
  where status = 'reservada';

-- só as funções da consultora (security definer) leem e gravam: nem o servidor faz SELECT
alter table public.consultora_perguntas enable row level security;
revoke all on table public.consultora_perguntas from public, anon, authenticated, service_role;
-- GRANT explícito (regra do agente do Lovable para toda tabela nova): só para o postgres, o dono
-- das funções security definer que leem e gravam a tabela. Nenhum papel do app ganha acesso.
grant select, insert, update, delete on table public.consultora_perguntas to postgres;