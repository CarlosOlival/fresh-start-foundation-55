// As regras de um arquivo CSS com o contexto delas (os @media em volta), para os testes que conferem
// que uma regra está no lugar certo. O jsdom não aplica media queries nem mede o layout: estes testes
// só garantem a estrutura do CSS; a geometria se confere no navegador.

export interface RegraCss {
  /** O seletor, com os espaços normalizados (".lgrPainel"). */
  seletor: string;
  /** Os blocos em volta, de fora para dentro (["@media (max-width: 599px)"]). */
  contexto: string[];
  /** As declarações, com os espaços normalizados ("flex: 1 1 100%;"). */
  corpo: string;
}

const normalizar = (t: string) => t.trim().replace(/\s+/g, " ");

/** Todas as regras do CSS, na ordem do arquivo (sem os blocos @, que viram contexto). */
export function regrasCss(css: string): RegraCss[] {
  const texto = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const regras: RegraCss[] = [];
  const pilha: { cabeca: string; abre: number }[] = [];
  let inicio = 0;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === "{") {
      pilha.push({ cabeca: normalizar(texto.slice(inicio, i)), abre: i });
      inicio = i + 1;
    } else if (c === "}") {
      const bloco = pilha.pop();
      if (bloco && !bloco.cabeca.startsWith("@")) {
        regras.push({
          seletor: bloco.cabeca,
          contexto: pilha.map((p) => p.cabeca),
          corpo: normalizar(texto.slice(bloco.abre + 1, i)),
        });
      }
      inicio = i + 1;
    } else if (c === ";") {
      inicio = i + 1;
    }
  }
  return regras;
}
