-- nina_modo_teste_enums (envio 1 de 4 do modo teste, 27/11/2026; docs/spec-modo-teste.md).
-- Com o modo teste ligado, a Ciranda só atende os números de teste. Este envio só acrescenta os dois
-- valores novos de enum, sozinhos: um valor novo só pode ser usado depois que a transação que o
-- criou termina.
-- - rodada_status 'suprimida': a rodada que o modo teste não deixou rodar. Ela já nasce terminada,
--   sem IA e sem saída, e só guarda as entradas do lead que chegaram sem direito a resposta: elas
--   viram histórico (a Ciranda as lê na próxima rodada) e nunca mais armam a conversa sozinhas.
-- - auditoria_acao 'modo_teste_alterado': ligar e desligar o modo, incluir e tirar um número.
-- Depende de: base 0058 (nina_edge_motor) e das anteriores. Ordem: 1º envio do modo teste, antes do
-- nina_modo_teste_tabelas. Nada muda no comportamento: nenhuma função usa os valores ainda. Nada é
-- semeado, sem tempo real, sem gatilho em auth.users: a preparar_copia() não muda. Pode rodar duas
-- vezes. Sem BEGIN/COMMIT.
alter type public.rodada_status add value if not exists 'suprimida';
alter type public.auditoria_acao add value if not exists 'modo_teste_alterado';