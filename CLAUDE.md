# Ciranda

## Depois do remix

<!-- nina: depois do remix, passo a passo (início) -->
**Para quem remixou: o passo a passo.** A sua Ciranda já tem as funções `nina-whatsapp`, `nina-worker` e `nina-ligacoes` no Supabase da própria cópia: o remix as publica sozinho. Não peça instalação nem deploy no chat do Lovable. A preparação da cópia e o endereço do motor são automáticos.

1. Abra a prévia no editor, espere a preparação e crie a primeira conta, que vira admin.
2. Faça o onboarding na prévia: WhatsApp, chave de IA, escuta e voz (se quiser) e Contexto. As conexões e as chaves não vêm do modelo. A Zernio, a Z-API e a Evolution configuram o webhook sozinhas. Na Meta, copie da Ciranda o endereço HTTPS e o Verify token, cole no Webhook do app da Meta, assine o campo messages e publique o app da Meta.
3. Conclua e teste com outro celular. A Ciranda responde mesmo com a prévia fechada. Se usar as Ligações (com os requisitos da Meta e da ElevenLabs), ative e teste na prévia.
4. Só no fim, publique, para entregar o endereço à equipe. Configure um domínio, se quiser, e em More → Users → Settings → Advanced, a Site URL e a Redirect URL `https://<endereço publicado>/convite`. Convide a equipe pelo endereço publicado. Publicar não pede salvar o WhatsApp de novo nem reativar as ligações.

Na conversa que o Lovable abre depois do remix, só explique estes passos. Se algo falhar, investigue a conexão ou a chave; não recomende publicar.
<!-- nina: depois do remix, passo a passo (fim) -->
