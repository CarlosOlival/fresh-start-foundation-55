-- nina_contexto_documentos_4 (documentos no Contexto: a miniatura da 1ª página;
-- docs/spec-contexto-documentos.md, seção "Ver o documento").
-- 4º envio. Depende do 3º (nina_contexto_documentos_3: as colunas descricao e tokens); a trava
-- abaixo para com erro claro sem ele.
-- Só acrescenta: a coluna miniatura, uma imagem pequena da 1ª página do PDF (data URL em JPEG, PNG ou WebP, até 60 mil letras), desenhada no navegador na hora de subir. É opcional: Markdown, TXT e os documentos que já existiam ficam sem, e a tela mostra o ícone do tipo. Gravada pelo servidor, como o resto da linha; todo membro lê (as regras do 1º envio continuam).
-- Pode rodar duas vezes.

do $$
begin
  if not exists (select 1
                   from information_schema.columns
                  where table_schema = 'public' and table_name = 'contexto_documentos'
                    and column_name = 'descricao') then
    raise exception using message = 'falta_o_envio_3_documentos',
      hint = 'Aplique antes o nina_contexto_documentos_3 (as colunas descricao e tokens).';
  end if;
end;
$$;

alter table public.contexto_documentos
  add column if not exists miniatura text
    check (
      miniatura is null
      or (char_length(miniatura) <= 60000
          and miniatura ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$')
    );
