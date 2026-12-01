// @vitest-environment node
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";

import { lerDocumento, textoDoPdf, type PdfJs } from "./ler";

// A leitura de um PDF de verdade (spec), pela mesma textoDoPdf e pelo
// mesmo build "legacy" do pdfjs-dist que o app usa no navegador.

/** Um PDF mínimo, com uma linha de texto por item de `linhas` (Helvetica, uma página). */
function pdfCom(linhas: readonly string[]): ArrayBuffer {
  const texto = linhas.map((l, i) => `${i === 0 ? "72 720 Td" : "0 -20 Td"} (${l}) Tj`).join(" ");
  const conteudo = `BT /F1 14 Tf ${texto} ET`;
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let saida = "%PDF-1.4\n";
  const posicoes: number[] = [];
  objetos.forEach((o, i) => {
    posicoes.push(saida.length);
    saida += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = saida.length;
  saida += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  saida += posicoes.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("");
  saida += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(saida).buffer as ArrayBuffer;
}

const leitor = pdfjs as unknown as PdfJs;

describe("PDF de verdade (pdfjs-dist)", () => {
  it("lê as linhas, na ordem", async () => {
    const texto = await textoDoPdf(
      leitor,
      pdfCom(["Tabela de precos: plano A R$ 100", "Plano B: R$ 200"]),
    );
    expect(texto.trim()).toBe("Tabela de precos: plano A R$ 100\nPlano B: R$ 200");
  });

  it("lerDocumento: o PDF entra com o piso dos tokens, inclusive o quase sem texto; o quebrado é ilegível", async () => {
    const lerPdf = (bytes: ArrayBuffer) => textoDoPdf(leitor, bytes);
    const comTexto = new File([pdfCom(["Plano A: R$ 200"])], "curto.pdf");
    expect(await lerDocumento(comTexto, lerPdf)).toMatchObject({
      ok: true,
      mime: "application/pdf",
    });
    // só número (como um escaneado com a numeração): entra, o modelo lê a imagem da página
    const soNumero = new File([pdfCom(["12"])], "scan.pdf");
    expect(await lerDocumento(soNumero, lerPdf)).toMatchObject({ ok: true });
    const quebrado = new File(["%PDF-1.4 isto não é um PDF"], "quebrado.pdf");
    expect(await lerDocumento(quebrado, lerPdf)).toEqual({ ok: false, falha: "ilegivel" });
  });
});
