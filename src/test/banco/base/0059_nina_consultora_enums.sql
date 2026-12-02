-- nina_consultora_enums (envio 1 de 3 da Ciranda consultora, 27/11/2026; docs/spec-consultora.md,
-- seção 9). O tipo de custo novo da IA: chamada_tipo ganha 'consultora', a conversa do painel
-- "Fale com a Ciranda" na plataforma, paga com a chave do cérebro do cliente. Ele fica fora do custo
-- por conversa do Dashboard e dentro do total (o nina_consultora_funcoes recria a dashboard_custo).
-- Sozinho de propósito: o valor novo só pode ser usado depois que a transação que o criou termina
-- (CLAUDE.md, item 12).
-- Depende de: a estrutura inicial (base 0000, o tipo chamada_tipo). Ordem: o 1º dos 3, antes do
-- nina_consultora_tabela e do nina_consultora_funcoes, cada um numa mensagem ao agente do Lovable.
-- Com o código de hoje no ar, nada muda: ninguém grava o tipo novo até a fase B (o código da
-- consultora). O types.ts ganha o valor no enum chamada_tipo; nenhum código lista os valores.
-- Nada é semeado, sem tempo real, sem gatilho em auth.users e sem cron: a preparar_copia() não
-- muda, e o remix leva o valor com a estrutura. Só acrescenta. Pode rodar duas vezes. Sem
-- BEGIN/COMMIT.
-- Antes e depois de aplicar, conferir em produção, por SELECT puro (uma instrução):
--   select string_agg(e.enumlabel, ', ' order by e.enumsortorder) as valores
--   from pg_catalog.pg_enum e where e.enumtypid = to_regtype('public.chamada_tipo')
-- Antes: resposta, transcricao, onboarding, fala. Depois: resposta, transcricao, onboarding, fala,
-- consultora.

alter type public.chamada_tipo add value if not exists 'consultora';