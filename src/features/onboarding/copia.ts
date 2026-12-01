/**
 * A cópia do progresso do onboarding no navegador (localStorage), uma por conta: a chave leva o id do
 * usuário da sessão (`nina:onboarding:copia:v2:<id>`). Quem lê e grava é o estado do onboarding
 * (estado.ts), sempre com a conta da página; uma conta nunca lê nem apaga a cópia de outra. Aqui só se
 * guarda o texto: o que entra já passou pela lista branca do estado (nunca chave nem segredo).
 *
 * Sem `window` (o servidor) ou com o localStorage bloqueado (modo privado, cota cheia), nada é lido nem
 * gravado, e nada lança: vale só o estado da aba.
 */
export const PREFIXO_COPIA_NAVEGADOR = "nina:onboarding:copia:v2:";

/** A chave da cópia da conta `conta` no localStorage. */
export function chaveDaCopia(conta: string): string {
  return PREFIXO_COPIA_NAVEGADOR + conta;
}

function navegador(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** O texto da cópia da conta; null sem conta, sem cópia ou sem localStorage. */
export function lerCopiaBruta(conta: string | null | undefined): string | null {
  if (!conta) return null;
  try {
    return navegador()?.getItem(chaveDaCopia(conta)) ?? null;
  } catch {
    return null;
  }
}

/** Grava a cópia da conta. Melhor esforço. */
export function gravarCopiaBruta(conta: string, bruto: string): void {
  try {
    navegador()?.setItem(chaveDaCopia(conta), bruto);
  } catch {
    // sem localStorage: vale só a aba
  }
}

/**
 * Apaga a cópia da conta (o Sair, o concluir, e o onboarding que o banco diz concluído), e só a dela.
 * Sem conta, nada sai. Melhor esforço.
 */
export function apagarCopiaDaConta(conta: string | null | undefined): void {
  if (!conta) return;
  try {
    navegador()?.removeItem(chaveDaCopia(conta));
  } catch {
    // nada a apagar
  }
}
