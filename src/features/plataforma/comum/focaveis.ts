// O que recebe foco dentro de um diálogo modal, na ordem do Tab: a Gaveta e a folha do Ligar no
// celular prendem o Tab com esta lista.

const FOCAVEIS =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** Os focáveis de `raiz`, na ordem do documento, sem os inertes, escondidos ou fora da árvore acessível. */
export function focaveisDe(raiz: HTMLElement): HTMLElement[] {
  return Array.from(raiz.querySelectorAll<HTMLElement>(FOCAVEIS)).filter(
    (el) =>
      !el.closest("[inert]") &&
      !el.hasAttribute("hidden") &&
      el.getAttribute("aria-hidden") !== "true",
  );
}
