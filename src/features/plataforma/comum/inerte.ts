// O fundo de um diálogo modal que fica no lugar (sem portal), como a folha do Ligar no celular: o
// `aria-modal` sozinho não tira o resto da página do Tab nem da árvore acessível do Chromium (2ª
// revisão do Sol, PR #30). Isto faz o que o <dialog> aberto com showModal() faz com o fundo. Quem
// chama é a pilha dos modais (pilhaModal.ts), para o topo dela: com dois modais abertos, só vale o
// inert do de cima, e fechar devolve o do de baixo.

/**
 * Deixa `inert` tudo o que fica fora de `manter`: os irmãos de cada elemento mantido e de cada
 * ancestral dele, até o `body`. Os mantidos e os ancestrais deles não mudam. Devolve quem desfaz, que
 * só tira o `inert` que pôs: o que já era inert antes (a lista do Chat atrás da conversa cheia, no
 * celular) continua como estava.
 */
export function inertarFora(manter: readonly (Element | null | undefined)[]): () => void {
  const preservar = new Set<Element>();
  for (const el of manter) {
    if (!el?.isConnected) continue;
    for (let n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) {
      preservar.add(n);
    }
  }
  const postos: Element[] = [];
  for (const n of preservar) {
    const pai = n === document.body ? null : n.parentElement;
    if (!pai) continue;
    for (const irmao of Array.from(pai.children)) {
      if (preservar.has(irmao) || irmao.hasAttribute("inert")) continue;
      irmao.setAttribute("inert", "");
      postos.push(irmao);
    }
  }
  return () => {
    for (const el of postos) el.removeAttribute("inert");
  };
}
