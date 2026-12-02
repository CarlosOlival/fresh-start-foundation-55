// O que o Dashboard esconde de cada papel, em funções puras: a tela e a Ciranda consultora usam as
// mesmas (spec, seção 3).
import { MOTIVO_CURTO } from "../../comum/LinhaConversa";

/**
 * O motivo curto que o atendente pode ler: ele não vê chave nem crédito (seções 3 e 19.6), então os
 * dois motivos da chave viram "Problema na IA". As outras falhas ("Mensagem não entregue", "Erro no
 * provedor") ele lê como no Chat. O admin lê o do Chat.
 */
export function rotuloMotivo(motivoCurto: string, admin: boolean): string {
  if (admin) return motivoCurto;
  return motivoCurto === MOTIVO_CURTO.sem_credito || motivoCurto === MOTIVO_CURTO.chave_invalida ? "Problema na IA" : motivoCurto;
}
