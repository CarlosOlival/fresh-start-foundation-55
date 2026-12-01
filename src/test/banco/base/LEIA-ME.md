# A base do banco

A história inteira do banco em SQL, aplicada na ordem dos nomes para montar o banco local dos testes (`../montar.ts`).

- Os arquivos `0000` a `0021` são as migrations do projeto original (Fresh Start), sem mudança.
- O remix do Lovable copia a estrutura do banco, mas apaga os arquivos de `drizzle/migrations/`. Esta pasta é código comum e vai junto na cópia.
- Toda migration que o agente do Lovable gravar em `drizzle/migrations/` é copiada para cá, sem mudar o texto, com o próximo número. O teste `../base.test.ts` falha enquanto faltar a cópia.
- Não edite um arquivo que já está aqui: é o registro do que foi aplicado.
- A `0050_nina_permissao_no_chat_ajustes_3.sql` difere da parte 3 aprovada numa linha só, a 82 (o `h_partida` da `marcar_lida` na lista da trava, truncado para `'91dde95e8ab2a20d3c2a1d4954909'`): o agente do Lovable errou o literal ao redigitar o texto na migration de 24/11/2026, e é isso que rodou no banco. A trava passou igual, porque a `marcar_lida` já estava atualizada pela 0048, e o bloco da trava não deixa nada no banco.
