// O texto das respostas de várias linhas: o que se normaliza ao enviar e como ele aparece no painel
// "O que eu já sei" e no resumo. A resposta gravada guarda as quebras que a pessoa pôs: elas chegam
// ao prompt da Ciranda.

/** Ao enviar: só CRLF (ou CR) vira LF e saem os espaços das pontas. As quebras de dentro ficam. */
export function normalizarResposta(texto: string): string {
  return texto.replace(/\r\n?/g, "\n").trim();
}

/**
 * Para o painel, que mostra cada resposta em até 2 linhas: as linhas não vazias, cada uma sem os
 * espaços das pontas, juntas com " · ". O que a pessoa digitou fica como está (marcador de lista,
 * pontuação): a lista "Prazo\nPreço" vira "Prazo · Preço", e não "Prazo Preço".
 */
export function emUmaLinha(texto: string): string {
  return normalizarResposta(texto)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" · ");
}

/** Para o resumo: os parágrafos ficam, mas várias linhas vazias seguidas viram uma só. */
export function paragrafos(texto: string): string {
  return normalizarResposta(texto)
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

/**
 * A sugestão ativa: a que está no começo da caixa, com o texto exato, seguida do fim ou de uma quebra
 * de linha (espaço no fim da linha não conta). Só ela conta como sugestão; uma sugestão citada no
 * meio, ou já editada, é texto da pessoa. É ela que marca o chip (aria-pressed).
 */
// depois da sugestão: só espaço até o fim da caixa ou até a quebra de linha
const FIM_DA_LINHA = /^[ \t]*(\n|$)/;

export function sugestaoAtiva(texto: string, sugestoes: readonly string[]): string | null {
  const t = texto.replace(/\r\n?/g, "\n");
  // a mais longa primeiro: uma sugestão que começa com outra não é confundida com ela
  const ordem = [...sugestoes].sort((a, b) => b.length - a.length);
  return ordem.find((s) => t.startsWith(s) && FIM_DA_LINHA.test(t.slice(s.length))) ?? null;
}

/**
 * O clique numa sugestão (só no tom e no horário). Caixa vazia: entra a sugestão. Clicar na ativa
 * desmarca: sai só ela, e o resto fica (o chip é de alternância). Com outra sugestão ativa (no
 * começo, exata), só ela é trocada e o resto fica. Sem sugestão ativa, tudo o que está na caixa é da pessoa: a sugestão
 * entra em cima e o texto fica, inteiro, na linha de baixo. Nunca se procura sugestão no meio.
 */
export function aplicarSugestao(atual: string, nova: string, sugestoes: readonly string[]): string {
  const texto = atual.replace(/\r\n?/g, "\n");
  if (!texto.trim()) return nova;
  const ativa = sugestaoAtiva(texto, sugestoes);
  if (ativa === nova) return texto.slice(nova.length).replace(FIM_DA_LINHA, "");
  if (ativa) return nova + texto.slice(ativa.length);
  return `${nova}\n${texto}`;
}

/** A seleção da caixa logo antes de uma edição (no beforeinput) e o tipo dela (inputType). */
export type EdicaoCaixa = { inicio: number; fim: number; tipo: string };

/**
 * Onde uma edição vai mexer, pela seleção de antes dela: o começo da seleção; sem seleção, o cursor,
 * e apagar para trás começa um caractere antes.
 */
export function inicioDaSelecao(edicao: EdicaoCaixa): number {
  const paraTras = edicao.inicio === edicao.fim && /Backward/.test(edicao.tipo);
  // apagar para trás com o cursor no começo não mexe em nada: o chip continua do chip
  if (paraTras && edicao.inicio <= 0) return Infinity;
  return paraTras ? edicao.inicio - 1 : edicao.inicio;
}

/**
 * Onde a edição começou a mexer no texto: o primeiro caractere que mudou entre o valor antigo e o
 * novo ou, se houver, o começo da seleção de antes da edição (inicioDaSelecao), o que vier antes.
 * Com seleção, vale o começo dela mesmo que o valor não mude (colar por cima o mesmo texto mexe no
 * começo). Sem seleção e sem mudança, Infinity.
 */
export function inicioDaEdicao(antigo: string, novo: string, edicao?: EdicaoCaixa | null): number {
  let i = 0;
  while (i < antigo.length && i < novo.length && antigo[i] === novo[i]) i += 1;
  const doValor = antigo === novo ? Infinity : i;
  return edicao ? Math.min(doValor, inicioDaSelecao(edicao)) : doValor;
}
