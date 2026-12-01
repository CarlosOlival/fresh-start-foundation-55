import type { Respostas } from "@/features/onboarding/estado";

// Auxiliares de texto do F (curto, minusc) e o que a plataforma e o preparo derivam das respostas
// do onboarding. Nada aqui inventa dado: sem resposta, devolve vazio e a tela não mostra.

/** Corta em `n` caracteres com reticências, como o `curto` do F. */
export function curto(texto: string | null | undefined, n: number): string {
  const s = String(texto ?? "")
    .trim()
    .replace(/\s+/g, " ");
  return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
}

/** Primeira letra minúscula, como o `minusc` do F. */
export function minusc(texto: string | null | undefined): string {
  const s = String(texto ?? "").trim();
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

/** Tira a pontuação e os espaços do fim ("Próximo e direto." vira "Próximo e direto"). */
export function semPontoFinal(texto: string): string {
  return texto.replace(/[.!?…\s]+$/, "");
}

const LIMITE_NOME_EMPRESA = 40;

/**
 * A apresentação no começo da resposta não é parte do nome. Dois jeitos, numa lista fechada:
 * - o verbo de apresentação seguido de artigo ("Somos a", "Nós somos o", "Sou a", "A gente é a",
 *   "Aqui é a", "Nossa empresa é a"): saem os dois. Sem o artigo, fica tudo ("Somos Educação" pode
 *   ser a marca). O "é" pede o acento, para não confundir com a conjunção ("Aqui e Agora Produções");
 * - a nomeação ("Nossa empresa se chama", "Se chama", "Chama-se", "Me chamo", "O nome é"): sai só a
 *   expressão, e o artigo fica, porque é do nome ("se chama O Boticário").
 */
const APRESENTACAO_COM_ARTIGO =
  /^(?:(?:n[oó]s\s+)?somos|(?:eu\s+)?sou|a\s+gente\s+é|aqui\s+é|(?:a|nossa|minha)\s+empresa\s+é)\s+(?:a|o|as|os|um|uma)(?:\s+|$)/iu;
const NOMEACAO =
  /^(?:(?:a|nossa|minha)\s+empresa\s+se\s+chama|(?:ela\s+)?se\s+chama|chama-se|me\s+chamo|o\s+nome\s+(?:dela\s+)?é)\s+/iu;

/**
 * O nome da empresa, tirado da 1ª resposta do roteiro ("como se chama a sua empresa e o que vocês
 * vendem?"): o trecho antes do primeiro ponto, vírgula, dois-pontos ou travessão, sem a apresentação
 * do começo ("Somos a Padaria Pão Quente" vira "Padaria Pão Quente"). Se a resposta não tiver um
 * trecho curto assim (mais de 40 caracteres), devolve null e a tela não mostra empresa.
 */
export function nomeDaEmpresa(respostas: Respostas): string | null {
  const bruto = (respostas.empresa_oferta ?? "").trim();
  if (!bruto) return null;
  const primeiro = bruto.split(/[.,;:!?](?:\s|$)|\s[-–—]\s|\n/)[0] ?? "";
  // uma regra só por resposta: a segunda poderia comer parte da marca ("Somos a Me Chamo Maria")
  const trecho = primeiro.trim();
  const semApresentacao = APRESENTACAO_COM_ARTIGO.test(trecho)
    ? trecho.replace(APRESENTACAO_COM_ARTIGO, "")
    : trecho.replace(NOMEACAO, "");
  const nome = semPontoFinal(semApresentacao.trim());
  if (!nome || nome.length > LIMITE_NOME_EMPRESA) return null;
  return nome;
}

/** "Davi Souza" → "Davi". Vazio quando não há nome. */
export function primeiroNome(nome: string): string {
  const limpo = nome.trim();
  return limpo ? (limpo.split(/\s+/)[0] ?? "") : "";
}

/** Iniciais como no F: duas primeiras palavras; sem nome, "VC" (de "Você"). */
export function iniciaisDe(nome: string): string {
  const limpo = nome.trim();
  if (!limpo) return "VC";
  return limpo
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");
}
