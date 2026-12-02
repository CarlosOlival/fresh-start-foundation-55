// As regras dos documentos do Contexto (spec, versão 2): os limites, o
// tipo pelo nome do arquivo, a estimativa de tokens e as frases da tela. Puro: nada aqui lê arquivo
// nem banco. Os limites são os mesmos do banco (contexto_documentos e contexto_salvar, base 0056).

/** No máximo 10 documentos por versão. */
export const MAX_DOCUMENTOS = 10;

/** No máximo 10 MB por arquivo (o mesmo teto do bucket 'contexto'). */
export const MAX_BYTES_DOCUMENTO = 10 * 1024 * 1024;

/** No máximo 300 mil tokens por documento (o servidor confere com a contagem do modelo). */
export const MAX_TOKENS_DOCUMENTO = 300_000;

/**
 * O piso da estimativa de tokens antes de subir: letras ÷ 4,5, sem contar as páginas. O custo de
 * cada página muda muito entre provedores (na medição de 26/11/2026, a OpenAI contou cerca de 1 mil
 * tokens por página de PDF; a Anthropic soma até 1.568 de imagem). Por isso a tela só recusa o que
 * passa de qualquer jeito, e quem decide é a contagem real da descrição, no servidor.
 */
export function estimarTokens(letras: number): number {
  return Math.ceil(letras / 4.5);
}

/** Os 3 tipos aceitos (o check de contexto_documentos.mime). */
export type MimeDocumento = "application/pdf" | "text/plain" | "text/markdown";

/** O que o `accept` do seletor de arquivos mostra. */
export const ACEITA = ".pdf,.md,.markdown,.txt,application/pdf,text/plain,text/markdown";

/** Por que o documento não entrou, antes de subir (a tela escreve com `textoDaFalha`). */
export type FalhaDocumento =
  /** Nem PDF, nem Markdown, nem TXT. */
  | "formato"
  /** Mais de 10 MB. */
  | "grande"
  /** Arquivo vazio, ou só com espaços. */
  | "vazio"
  /** PDF com senha. */
  | "senha"
  /** PDF quebrado, ou que o leitor não abriu. */
  | "ilegivel"
  /** Passa dos 300 mil tokens já pela estimativa. */
  | "tokens"
  /** Já há 10 documentos na versão. */
  | "quantos";

/** O tipo pelo nome (o navegador costuma mandar o .md sem tipo); null = não aceito. */
export function mimeDoNome(nome: string): MimeDocumento | null {
  // a extensão depois do último ponto, que não pode ser o 1º caractere ("pdf" e ".pdf" não valem)
  const ponto = nome.lastIndexOf(".");
  if (ponto <= 0) return null;
  const ext = nome.slice(ponto + 1).toLowerCase();
  if (ext === "pdf") return "application/pdf";
  if (ext === "md" || ext === "markdown") return "text/markdown";
  if (ext === "txt") return "text/plain";
  return null;
}

/** "PDF", "Markdown" ou "Texto". */
export function rotuloDoTipo(mime: string): string {
  if (mime === "application/pdf") return "PDF";
  if (mime === "text/markdown") return "Markdown";
  return "Texto";
}

/** "12 mil tokens", "850 tokens" (arredonda para baixo). */
export function tokensTexto(n: number): string {
  if (n < 1000) return `${n} ${n === 1 ? "token" : "tokens"}`;
  return `${Math.floor(n / 1000).toLocaleString("pt-BR")} mil tokens`;
}

/** "3 de 10 documentos". */
export function usoTexto(documentos: number): string {
  return `${documentos} de ${MAX_DOCUMENTOS} documentos`;
}

/** A frase da recusa antes de subir, para o aviso da gaveta. */
export function textoDaFalha(falha: FalhaDocumento, nome: string): string {
  switch (falha) {
    case "formato":
      return `${nome} não é PDF, Markdown nem TXT. Salve como PDF e suba de novo.`;
    case "grande":
      return `${nome} passa de 10 MB. Suba uma versão menor.`;
    case "vazio":
      return `${nome} está vazio.`;
    case "senha":
      return `${nome} tem senha. Tire a senha e suba de novo.`;
    case "ilegivel":
      return `Não deu para ler ${nome}. Confira se o arquivo abre no computador e suba de novo.`;
    case "tokens":
      return `${nome} passa de ${(MAX_TOKENS_DOCUMENTO / 1000).toLocaleString("pt-BR")} mil tokens, o máximo por documento. Divida o documento e suba as partes.`;
    case "quantos":
      return `O Contexto já tem ${MAX_DOCUMENTOS} documentos. Remova um para subir outro.`;
  }
}

/**
 * A recusa do servidor ao registrar o documento (descreverDocumentoContexto, que chama o modelo da
 * Ciranda): o código vem em `detalhe`.
 */
export function textoDaRecusaDoServidor(codigo: string | undefined, nome: string): string {
  switch (codigo) {
    case "sem_ia":
      return "A Ciranda ainda não tem uma IA configurada. Configure a IA na Configuração e suba de novo.";
    case "chave_invalida":
      return "O provedor recusou a chave de IA da Ciranda. Confira a chave na Configuração e suba de novo.";
    case "sem_credito":
      return "A conta de IA da Ciranda está sem crédito. Recarregue e suba de novo.";
    case "grande":
      return `${nome} passa do tamanho que a IA da Ciranda aceita (até ${(MAX_TOKENS_DOCUMENTO / 1000).toLocaleString("pt-BR")} mil tokens). Divida o documento e suba as partes.`;
    case "modelo_recusou":
      return `A IA da Ciranda não conseguiu ler ${nome}. Confira se o arquivo abre no computador, ou escolha na Configuração um modelo que leia PDF.`;
    case "demorou":
      return `A IA demorou demais para ler ${nome}. Tente de novo.`;
    default:
      return "Não deu para guardar o arquivo agora. Tente de novo.";
  }
}

/** Cabe mais um documento na versão? (o mesmo limite do contexto_salvar) */
export function cabeNaVersao(quantos: number): FalhaDocumento | null {
  return quantos >= MAX_DOCUMENTOS ? "quantos" : null;
}
