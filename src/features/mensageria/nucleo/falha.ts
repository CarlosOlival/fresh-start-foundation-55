// A falha de uma rodada no banco (o falhar_rodada, base 0045): a definitiva passa a conversa para a
// equipe, e a passageira também, a partir da 3ª tentativa. Puro: o worker (ciclo e responder) lê
// daqui quando precisa saber se a falha vai escalar (o modo teste, spec, seção 7).

/** A tentativa a partir da qual a falha passageira também vai para a equipe (o falhar_rodada). */
export const TENTATIVAS_DA_RODADA = 3;

/** A falha passa a conversa para a equipe: a definitiva, e a passageira da última tentativa. */
export function falhaVaiParaEquipe(passageiro: boolean, tentativa: number | null | undefined): boolean {
  return !passageiro || (tentativa ?? 1) >= TENTATIVAS_DA_RODADA;
}
