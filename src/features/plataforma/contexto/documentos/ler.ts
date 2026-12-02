import {
  estimarTokens,
  MAX_BYTES_DOCUMENTO,
  MAX_TOKENS_DOCUMENTO,
  mimeDoNome,
  type FalhaDocumento,
  type MimeDocumento,
} from "./regras";
import { carregarPdfJs } from "./pdfjs";

// A conferência do documento no navegador, antes de subir (spec,
// versão 2): o tipo, o tamanho, a senha do PDF e o piso da estimativa de tokens. TXT e Markdown
// pelo File.text(); PDF pelo pdfjs-dist, que só carrega quando alguém escolhe um PDF (import
// dinâmico: fora do pacote inicial e do servidor). O texto não sobe: quem lê o documento é o modelo
// da Ciranda, com o arquivo inteiro (as imagens do PDF inclusive).

export type DocumentoLido =
  { ok: true; mime: MimeDocumento; tokens: number } | { ok: false; falha: FalhaDocumento };

/** Lê o texto de um PDF, página por página. Lança com `name` = "PasswordException" no PDF com senha. */
export type LerPdf = (bytes: ArrayBuffer) => Promise<string>;

/**
 * O leitor de verdade: o pdf.js do navegador (pdfjs.ts), com o worker servido pelo próprio app. No
 * pacote do servidor (import.meta.env.SSR), o leitor só recusa.
 */
export const lerTextoDoPdf: LerPdf = import.meta.env.SSR
  ? () => Promise.reject(new Error("so_no_navegador"))
  : async (bytes) => textoDoPdf(await carregarPdfJs(), bytes);

/** O que textoDoPdf usa do pdfjs-dist (o do navegador, ou o legacy nos testes). */
export type PdfJs = Pick<typeof import("pdfjs-dist/legacy/build/pdf.mjs"), "getDocument">;

/** O texto do PDF, página por página: as linhas pelo hasEOL e uma linha em branco entre as páginas. */
export async function textoDoPdf(pdfjs: PdfJs, bytes: ArrayBuffer): Promise<string> {
  const tarefa = pdfjs.getDocument({ data: new Uint8Array(bytes) });
  try {
    const doc = await tarefa.promise;
    const paginas: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pagina = await doc.getPage(n);
      const conteudo = await pagina.getTextContent();
      let texto = "";
      for (const item of conteudo.items) {
        if (!("str" in item)) continue;
        texto += item.str + (item.hasEOL ? "\n" : "");
      }
      paginas.push(texto);
    }
    return paginas.join("\n\n");
  } finally {
    // o destroy relança a falha de quando o worker não carregou: o motivo já voltou pelo catch de cima
    void tarefa.destroy().catch(() => {});
  }
}

/** Confere o arquivo que o admin escolheu. Nunca lança: a falha volta com o motivo. */
export async function lerDocumento(
  arquivo: File,
  lerPdf: LerPdf = lerTextoDoPdf,
): Promise<DocumentoLido> {
  const mime = mimeDoNome(arquivo.name);
  if (!mime) return { ok: false, falha: "formato" };
  if (arquivo.size > MAX_BYTES_DOCUMENTO) return { ok: false, falha: "grande" };
  if (arquivo.size === 0) return { ok: false, falha: "vazio" };
  let texto: string;
  try {
    texto =
      mime === "application/pdf" ? await lerPdf(await arquivo.arrayBuffer()) : await arquivo.text();
  } catch (e) {
    const nome = e && typeof e === "object" && "name" in e ? String(e.name) : "";
    return { ok: false, falha: nome === "PasswordException" ? "senha" : "ilegivel" };
  }
  // TXT ou Markdown só com espaços está vazio; o PDF sem texto (escaneado) segue: o modelo lê a imagem
  if (mime !== "application/pdf" && !texto.trim()) return { ok: false, falha: "vazio" };
  const tokens = estimarTokens(texto.length);
  if (tokens > MAX_TOKENS_DOCUMENTO) return { ok: false, falha: "tokens" };
  return { ok: true, mime, tokens };
}
