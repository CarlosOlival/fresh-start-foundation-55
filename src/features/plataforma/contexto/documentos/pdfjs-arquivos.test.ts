// @vitest-environment node
// Os arquivos de apoio do pdf.js que o app serve (public/pdfjs; pdfjs.ts, arquivosDoPdfJs, e o CSS
// do visor, visor-pdf.ts): os decodificadores em wasm do PDF escaneado, as fontes padrão e as
// imagens do CSS do visor. São cópias do pacote pdfjs-dist na versão instalada. Ao atualizar o
// pdfjs-dist, copie de novo:
//   cp node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm public/pdfjs/wasm/
//   cp node_modules/pdfjs-dist/standard_fonts/* public/pdfjs/standard_fonts/
//   cp node_modules/pdfjs-dist/legacy/web/images/* public/pdfjs/images/
//   (e a versão nova em public/pdfjs/VERSAO)
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const pacote = join(process.cwd(), "node_modules/pdfjs-dist");
const publico = join(process.cwd(), "public/pdfjs");

describe("os arquivos de apoio do pdf.js em public/pdfjs", () => {
  it("são da versão instalada do pdfjs-dist", () => {
    const versao = JSON.parse(readFileSync(join(pacote, "package.json"), "utf8")).version;
    expect(readFileSync(join(publico, "VERSAO"), "utf8").trim()).toBe(versao);
  });

  it("são cópias exatas dos do pacote, com os 3 decodificadores, as fontes e as imagens", () => {
    const pastas = { wasm: "wasm", standard_fonts: "standard_fonts", images: "legacy/web/images" };
    for (const [pasta, noPacote] of Object.entries(pastas)) {
      for (const nome of readdirSync(join(publico, pasta))) {
        const igual = readFileSync(join(publico, pasta, nome)).equals(
          readFileSync(join(pacote, noPacote, nome)),
        );
        expect(igual, `${pasta}/${nome}`).toBe(true);
      }
    }
    expect(readdirSync(join(publico, "wasm"))).toEqual(
      expect.arrayContaining(["jbig2.wasm", "openjpeg.wasm", "qcms_bg.wasm"]),
    );
    expect(readdirSync(join(publico, "standard_fonts")).length).toBe(
      readdirSync(join(pacote, "standard_fonts")).length,
    );
    expect(readdirSync(join(publico, "images")).length).toBe(
      readdirSync(join(pacote, "legacy/web/images")).length,
    );
  });
});
