-- nina_contexto_documentos_1 (documentos no Contexto, docs/spec-contexto-documentos.md).
-- 1º de 2 envios. Não depende de outro envio novo. O 2º (nina_contexto_documentos_2) recria
-- contexto_salvar e contexto_restaurar para gravar a lista de documentos da versão.
-- Só acrescenta: a tabela dos documentos, a coluna da versão e as regras do bucket privado
-- 'contexto'. O bucket não vem de migration: o servidor do app cria na primeira vez que precisar
-- (como o 'midias', migration 0003). Pode rodar duas vezes.

-- ---------------------------------------------------------------------
-- contexto_documentos: um documento que o admin subiu. Imutável: o texto lido no navegador
-- fica aqui uma vez só, e as versões do Contexto guardam só os ids (contexto_versoes.documentos).
-- O id é também o nome do arquivo no bucket 'contexto' (sem pasta e sem extensão).
-- Gravado só pela função contexto_documento_registrar (envio 2).
-- ---------------------------------------------------------------------
create table if not exists public.contexto_documentos (
  id uuid primary key,
  nome text not null check (char_length(nome) between 1 and 200),
  mime text not null check (mime in ('application/pdf', 'text/plain', 'text/markdown')),
  tamanho integer not null check (tamanho between 1 and 10485760),
  texto text not null check (char_length(texto) between 1 and 40000),
  criado_por uuid references public.membros (id) on delete set null,
  criado_em timestamptz not null default now()
);

revoke all on table public.contexto_documentos from anon, authenticated;
grant all on table public.contexto_documentos to service_role;
-- imutável também para o servidor, como a versão do Contexto
revoke update, delete, truncate on table public.contexto_documentos from service_role;
grant select on table public.contexto_documentos to authenticated;

alter table public.contexto_documentos enable row level security;

drop policy if exists contexto_documentos_membro_le on public.contexto_documentos;
create policy contexto_documentos_membro_le on public.contexto_documentos
  for select to authenticated
  using ((select public.eh_membro()));

-- ---------------------------------------------------------------------
-- contexto_versoes.documentos: os documentos da versão, na ordem em que entram no prompt.
-- Restaurar uma versão traz os documentos dela (contexto_restaurar, envio 2).
-- ---------------------------------------------------------------------
alter table public.contexto_versoes
  add column if not exists documentos uuid[] not null default '{}';

-- ---------------------------------------------------------------------
-- Storage: bucket privado 'contexto' ({documento_id}, sem pasta).
-- Todo membro lê (o atendente também baixa o que a Ciranda sabe); só o admin grava.
-- Sem regra de apagar nem de trocar: o arquivo fica para as versões antigas.
-- ---------------------------------------------------------------------
drop policy if exists contexto_membro_le on storage.objects;
create policy contexto_membro_le on storage.objects
  for select to authenticated
  using (bucket_id = 'contexto' and (select public.eh_membro()));

drop policy if exists contexto_admin_grava on storage.objects;
create policy contexto_admin_grava on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'contexto'
    and (select public.eh_admin())
    -- exatamente {documento_id}: sem pasta, só o uuid
    and coalesce(array_length(storage.foldername(name), 1), 0) = 0
    and name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );