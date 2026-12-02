// O tempo da consulta a um documento do Contexto (spec, "O tempo da
// consulta"): as reservas que responder.server.ts usa no prazo da consulta e, somadas, o que o
// ciclo exige antes de pegar uma rodada que pode consultar (nucleo/ciclo.server.ts,
// FOLGA_RODADA_DOCUMENTOS_MS). Fica num arquivo sem dependências para o ciclo ler os mesmos números
// sem carregar a IA.
import { RESERVA_FALA_MS } from "./fala";

/** Folga antes do fim do prazo do worker, para gravar o custo e o fim da rodada. */
export const FOLGA_PRAZO_IA_MS = 3_000;
/**
 * A consulta a um documento: o mínimo de tempo para começar (sem ele, a rodada falha como
 * passageira antes de pagar a consulta), a reserva para a Ciranda responder depois e a folga antes do
 * fim do passo. A consulta levou de 2 a 6 s na medição de 26/11/2026 e de 3 a 6 s no teste real
 * de 27/11/2026 (WhatsApp, GPT-6 Luna, PDF de 19 mil tokens).
 */
export const MIN_TEMPO_CONSULTA_MS = 10_000;
export const RESERVA_DEPOIS_DA_CONSULTA_MS = 8_000;
export const FOLGA_PASSO_CONSULTA_MS = 2_000;
/** A espera pela gravação do custo da consulta, descontada antes do prazo da consulta. */
export const TETO_CUSTO_CONSULTA_MS = 2_000;

/**
 * Quanto do prazo do worker tem de sobrar quando a consulta começa, no pior caso: no modo fala, a
 * IA já cedeu RESERVA_FALA_MS (tempoDaIA). Com menos, a consulta dá sem_tempo e a rodada falha
 * como passageira.
 */
export const PRAZO_PARA_CONSULTAR_MS =
  FOLGA_PRAZO_IA_MS +
  RESERVA_FALA_MS +
  RESERVA_DEPOIS_DA_CONSULTA_MS +
  TETO_CUSTO_CONSULTA_MS +
  MIN_TEMPO_CONSULTA_MS;

/**
 * Da pegada da rodada até a consulta começar: montar a conversa e o 1º passo da IA, que pede a
 * consulta. No teste real de 27/11/2026 foram de 1,7 a 2,7 s (GPT-6 Luna); a folga cobre modelo
 * mais lento.
 */
export const PREPARO_ATE_CONSULTA_MS = 6_000;
