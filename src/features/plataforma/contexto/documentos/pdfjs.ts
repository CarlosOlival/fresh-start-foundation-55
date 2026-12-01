// O pdf.js do navegador (pdfjs-dist, build legacy), carregado uma vez só e só quando precisa: na
// subida (o texto para a estimativa e a miniatura da 1ª página) e no visor
// (spec e spec). Nunca no servidor: no
// pacote dele (import.meta.env.SSR), o ramo do pdf.js sai inteiro.

export type PdfJsLib = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let carregando: Promise<PdfJsLib> | null = null;

async function carregar(): Promise<PdfJsLib> {
  const [pdfjs, worker] = await Promise.all([
    // o build "legacy", com os polyfills: o moderno usa Promise.try e Map.getOrInsertComputed, que o
    // Safari 18 e os Chrome até a 144 não têm (1ª revisão do conselho)
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

/** O pdf.js, com o worker servido pelo próprio app. A falha de carga não fica guardada. */
export const carregarPdfJs: () => Promise<PdfJsLib> = import.meta.env.SSR
  ? () => Promise.reject(new Error("so_no_navegador"))
  : () =>
      (carregando ??= carregar().catch((e: unknown) => {
        carregando = null;
        throw e;
      }));

/**
 * Os arquivos de apoio do pdf.js, servidos pelo próprio app (public/pdfjs: cópia do pacote na versão
 * instalada; o teste pdfjs-arquivos.test.ts confere que continuam iguais). São os decodificadores em
 * wasm das imagens de PDF escaneado (JPEG 2000, JBIG2 e o perfil de cor) e as fontes padrão não
 * embutidas. Só são buscados quando um PDF precisa deles. Ficam de fora os substitutos em JavaScript
 * dos decodificadores, o motor de scripts de PDF e os CMaps de texto asiático (2ª revisão do Sol: nada
 * de código vindo de CDN de fora).
 */
export function arquivosDoPdfJs(): { wasmUrl: string; standardFontDataUrl: string } {
  // absolutos: o worker resolve caminho relativo a partir do próprio endereço
  return {
    wasmUrl: new URL("/pdfjs/wasm/", location.origin).href,
    standardFontDataUrl: new URL("/pdfjs/standard_fonts/", location.origin).href,
  };
}

/** A pasta das imagens do CSS do visor e dos ícones de anotação do pdf.js (public/pdfjs/images). */
export function imagensDoPdfJs(): string {
  return new URL("/pdfjs/images/", location.origin).href;
}
