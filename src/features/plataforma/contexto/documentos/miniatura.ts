import { arquivosDoPdfJs, carregarPdfJs } from "./pdfjs";

// A miniatura da 1ª página do PDF, desenhada no navegador na hora de subir
// (spec, "Ver o documento"): um JPEG pequeno em data URL, que o servidor
// guarda em contexto_documentos.miniatura. Assim, abrir a gaveta não baixa nenhum PDF. Opcional: se
// falhar, o documento sobe sem miniatura, e a lista mostra o ícone do tipo.

/** A largura da miniatura em pixels (o dobro do que a lista mostra, para telas de alta densidade). */
export const LARGURA_MINIATURA = 120;
/** A altura máxima: a página muito comprida encolhe para caber, sem distorcer. */
export const ALTURA_MINIATURA = 160;
/** O teto da data URL (o mesmo do check de contexto_documentos.miniatura, base 0057). */
export const MAX_MINIATURA = 60_000;

/** A 1ª página em JPEG (data URL), ou null se não der (PDF quebrado, sem canvas, grande demais). */
export async function miniaturaDoPdf(arquivo: Blob): Promise<string | null> {
  try {
    const bytes = await arquivo.arrayBuffer();
    const pdfjs = await carregarPdfJs();
    const tarefa = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      ...arquivosDoPdfJs(),
    });
    try {
      const doc = await tarefa.promise;
      const pagina = await doc.getPage(1);
      const base = pagina.getViewport({ scale: 1 });
      const viewport = pagina.getViewport({
        scale: Math.min(LARGURA_MINIATURA / base.width, ALTURA_MINIATURA / base.height),
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      // o JPEG não tem transparência: o fundo da página é branco
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pagina.render({ canvas, canvasContext: ctx, viewport }).promise;
      const url = canvas.toDataURL("image/jpeg", 0.8);
      return url.startsWith("data:image/jpeg;base64,") && url.length <= MAX_MINIATURA ? url : null;
    } finally {
      void tarefa.destroy().catch(() => {});
    }
  } catch {
    return null;
  }
}
