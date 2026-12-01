// A ficha presa do Chat (900 a 1279 px, a Gaveta `ancorada` do TelaChat): o que ela cobre.

/**
 * O elemento está por baixo da ficha presa? Ele encosta na ficha e, no meio do encontro dos dois, o
 * que fica por cima é a ficha. Uma janela que abre por cima dela (a do Ligar, revisão do Sol no
 * PR #30) encosta, mas não está coberta. Sem `elementFromPoint` (o jsdom), basta encostar.
 */
export function cobertoPelaFicha(alvo: HTMLElement, ficha: HTMLElement): boolean {
  const a = alvo.getBoundingClientRect();
  const f = ficha.getBoundingClientRect();
  const esquerda = Math.max(a.left, f.left);
  const direita = Math.min(a.right, f.right);
  const cima = Math.max(a.top, f.top);
  const baixo = Math.min(a.bottom, f.bottom);
  if (direita <= esquerda || baixo <= cima) return false;
  if (typeof document.elementFromPoint !== "function") return true;
  const topo = document.elementFromPoint((esquerda + direita) / 2, (cima + baixo) / 2);
  // fora da tela não há quem esteja por cima: vale o encontro
  return !topo || ficha.contains(topo);
}
