import {
  CHAVE_DONO_ONBOARDING,
  assumirDono,
  lerDonoDaAba,
  limparEstadoDaAba,
} from "@/features/onboarding/estado";
import { esquecerTour } from "@/features/plataforma/tour";

/**
 * Dono do progresso guardado na aba. O estado do onboarding e o marcador do tour ficam no
 * sessionStorage sem dizer de qual conta são; esta chave ao lado (na mesma aba) guarda o id da conta
 * que os criou. A cópia do estado no navegador (localStorage) é uma por conta, e só a própria conta a
 * lê (features/onboarding/estado.ts). Ao entrar, só apaga quando quem entrou é outra conta (ou quando
 * não se sabe de quem são): quem volta a /entrar com a mesma conta (sessão que expirou, sem ter clicado
 * em Sair) continua de onde parou, e a aba nova da mesma conta continua da cópia dela.
 */
export { CHAVE_DONO_ONBOARDING };

export function lerDonoOnboarding(): string | null {
  return lerDonoDaAba();
}

/**
 * Chamado logo depois de entrar (e ao abrir o onboarding, com o usuário da sessão). Com o mesmo dono,
 * mantém o progresso. Com outro dono, ou sem dono gravado, apaga o estado do onboarding da aba e o
 * marcador do tour e grava o novo dono. Sem id (resposta inesperada do Supabase), apaga a aba e não
 * grava dono. A cópia de cada conta no navegador fica: outra conta nunca a lê.
 */
export function assumirProgresso(idUsuario: string | null | undefined): void {
  const id = typeof idUsuario === "string" && idUsuario ? idUsuario : null;
  if (assumirDono(id)) esquecerTour();
}

/** Conta nova: o progresso da aba começa do zero e passa a ser dela. */
export function comecarProgresso(idUsuario: string | null | undefined): void {
  limparEstadoDaAba();
  esquecerTour();
  assumirDono(typeof idUsuario === "string" && idUsuario ? idUsuario : null);
}
