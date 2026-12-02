// O visor de PDF dos documentos do Contexto (spec, "Ver o documento";
// spec): o PDFViewer do próprio pdf.js, que só desenha as páginas
// visíveis, deixa o texto selecionável e limita o canvas no celular. Este módulo só carrega quando
// alguém abre um PDF (VisorDocumento.tsx, só no navegador).
// O CSS do pdf.js entra como texto (?raw) e vai para um <style> na 1ª abertura, com as regras de
// :root trocadas por .nina-pdf (a área do visor): assim as variáveis e o color-scheme dele não vão
// para a raiz da Ciranda. Só isso fica restrito à área: as outras regras continuam globais, presas às
// classes do pdf.js (.pdfViewer, .page, .textLayer, .annotationLayer, .dialog, .spread...), que a
// Ciranda não usa (os módulos de CSS dela têm nomes próprios). A área segue o tema da Ciranda
// (color-scheme herdado), não o do sistema, e as imagens do CSS vêm de public/pdfjs/images. Pelo
// build, o processador de CSS recusa o url() relativo dentro de variável que o arquivo tem (os
// ícones da barra de mensagens, que o visor da Ciranda não usa).
import cssDoPdfJs from "pdfjs-dist/legacy/web/pdf_viewer.css?raw";

import { arquivosDoPdfJs, carregarPdfJs, imagensDoPdfJs } from "./pdfjs";

/** A classe da área do visor: as variáveis e o color-scheme do CSS do pdf.js valem só dentro dela. */
export const CLASSE_AREA_PDF = "nina-pdf";
const ID_ESTILO = "nina-pdfjs-visor";

function aplicarEstilo(): void {
  if (document.getElementById(ID_ESTILO)) return;
  const estilo = document.createElement("style");
  estilo.id = ID_ESTILO;
  // no <style>, um url() relativo valeria a partir da página (/contexto/images/...), não do pacote
  estilo.textContent =
    cssDoPdfJs
      .replaceAll(":root", `.${CLASSE_AREA_PDF}`)
      .replace(/url\((["']?)images\//g, "url($1/pdfjs/images/") +
    // o pdf.js pede "light dark", que segue o sistema: com a Ciranda clara e o sistema escuro, a barra de
    // rolagem e as cores do pdf.js sairiam escuras
    `\n.${CLASSE_AREA_PDF} { color-scheme: inherit; }\n`;
  document.head.append(estilo);
}

export interface ControleVisorPdf {
  mais(): void;
  menos(): void;
  /** Volta a ajustar a página à largura do visor. */
  ajustar(): void;
  destruir(): void;
}

function abortado(): DOMException {
  return new DOMException("O visor fechou.", "AbortError");
}

/** O ajuste do zoom que acompanha a largura do visor ("Ajustar à largura"). */
const AJUSTE_LARGURA = "page-width";

/**
 * Enquanto o zoom for "ajustar à largura", refaz o ajuste quando a largura do `container` muda
 * (girar o celular, mudar a janela): o PDFViewer só observa a altura. Com zoom escolhido no + ou no
 * −, a página fica como está. Largura 0 (área escondida) não conta. Para com o `sinal`.
 */
export function reajustarNaLargura(
  container: HTMLElement,
  viewer: { currentScaleValue: string },
  sinal: AbortSignal,
): void {
  if (typeof ResizeObserver === "undefined" || sinal.aborted) return;
  let largura = container.clientWidth;
  const observador = new ResizeObserver(() => {
    const nova = container.clientWidth;
    if (nova === largura || nova === 0) return;
    largura = nova;
    if (viewer.currentScaleValue === AJUSTE_LARGURA) viewer.currentScaleValue = AJUSTE_LARGURA;
  });
  observador.observe(container);
  sinal.addEventListener("abort", () => observador.disconnect(), { once: true });
}

/**
 * Monta o visor em `container` (que precisa de `position: absolute` e rolagem: exigência do
 * PDFViewer) e abre o PDF. As páginas vão num elemento novo, só desta abertura, que substitui o que
 * houver no `container`.
 * - `aoMudarPagina` recebe a página visível e o total.
 * - `aoPronto` avisa, uma vez, que a 1ª página foi desenhada (até lá, a tela mostra o carregando).
 * - `aoErro` avisa a falha depois de aberto: a de desenhar uma página ou a de montar as páginas.
 * - `sinal` cancela tudo, inclusive no meio da abertura: o visor desmonta (os observadores e
 *   ouvintes do PDFViewer, a localização e o worker), e nada mais é avisado.
 */
export async function montarVisorPdf(p: {
  container: HTMLDivElement;
  bytes: Uint8Array;
  sinal: AbortSignal;
  aoMudarPagina: (pagina: number, total: number) => void;
  aoPronto: () => void;
  aoErro: () => void;
}): Promise<ControleVisorPdf> {
  if (p.sinal.aborted) throw abortado();
  // o pdf_viewer.mjs lê a biblioteca de globalThis.pdfjsLib, que o pdf.mjs define ao carregar: ele
  // entra depois do pdf.js, nunca junto (spec)
  const pdfjs = await carregarPdfJs();
  const { EventBus, LinkTarget, PDFLinkService, PDFViewer } =
    await import("pdfjs-dist/legacy/web/pdf_viewer.mjs");
  if (p.sinal.aborted) throw abortado();
  aplicarEstilo();

  // o elemento das páginas é desta abertura: o desmonte termina depois que o worker fecha e zera o
  // elemento dele, e uma abertura nova no mesmo container (o Tentar de novo) não pode perder as suas
  const visor = document.createElement("div");
  visor.className = "pdfViewer";
  p.container.replaceChildren(visor);

  const fim = new AbortController();
  const eventBus = new EventBus();
  // link de fora abre em outra aba, sem levar a Ciranda junto
  const linkService = new PDFLinkService({
    eventBus,
    externalLinkTarget: LinkTarget.BLANK,
    externalLinkRel: "noopener noreferrer nofollow",
  });
  const viewer = new PDFViewer({
    container: p.container,
    viewer: visor,
    eventBus,
    linkService,
    // o PDFViewer 6.5 aceita abortSignal (desliga o ResizeObserver e os ouvintes de rolagem ao
    // abortar), mas os tipos publicados ainda não o declaram
    abortSignal: fim.signal,
    // só ver: sem editor de anotações e sem campos de formulário editáveis
    annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE,
    annotationMode: pdfjs.AnnotationMode.ENABLE,
    // os ícones das anotações que o PDF já traz (nota, comentário, clipe), de public/pdfjs/images
    imageResourcesPath: imagensDoPdfJs(),
  } as ConstructorParameters<typeof PDFViewer>[0]);
  linkService.setViewer(viewer);
  let pronto = false;
  eventBus.on("pagesinit", () => {
    viewer.currentScaleValue = AJUSTE_LARGURA;
  });
  eventBus.on("pagechanging", (e: { pageNumber: number }) => {
    p.aoMudarPagina(e.pageNumber, viewer.pagesCount);
  });
  eventBus.on(
    "pagerendered",
    (e: { error?: unknown; cssTransform?: boolean; isDetailView?: boolean }) => {
      if (fim.signal.aborted) return;
      if (e.error) p.aoErro();
      // pronto é a 1ª página desenhada inteira: o pdf.js também avisa pagerendered quando só estica
      // a imagem velha por CSS (zoom ou largura mudando no meio do desenho) e quando desenha o
      // recorte de detalhe de uma página grande (3ª revisão do Sol)
      else if (!pronto && !e.cssTransform && !e.isDetailView) {
        pronto = true;
        p.aoPronto();
      }
    },
  );
  reajustarNaLargura(p.container, viewer, fim.signal);

  const tarefa = pdfjs.getDocument({ data: p.bytes, ...arquivosDoPdfJs() });
  let destruido = false;
  const destruir = () => {
    if (destruido) return;
    destruido = true;
    fim.abort();
    // o documento sai antes do visor: fechado logo depois de abrir, o PDFViewer ainda espera a 1ª
    // página, e essa espera falha com "Transport destroyed". Com o documento ainda no visor, a falha
    // cai no tratamento do próprio pdf.js; com o visor já zerado, ela virava uma rejeição sem dono
    // (teste no Chromium de verdade, 26/11/2026)
    void tarefa
      .destroy()
      .catch(() => {})
      .finally(() => {
        viewer.setDocument(null as never);
        linkService.setDocument(null);
        viewer.cleanup();
        (viewer.l10n as { destroy?: () => void } | undefined)?.destroy?.();
        visor.remove();
      });
  };
  p.sinal.addEventListener("abort", destruir, { once: true });
  try {
    const doc = await tarefa.promise;
    if (p.sinal.aborted) throw abortado();
    viewer.setDocument(doc);
    // a montagem das páginas continua depois daqui (a 1ª página, as permissões); se ela falhar, o
    // pdf.js não desenha nada e só rejeita esta promessa: sem este aviso, o visor ficava em branco
    void viewer.pagesPromise?.catch(() => {
      if (!fim.signal.aborted) p.aoErro();
    });
    linkService.setDocument(doc, null);
    p.aoMudarPagina(1, doc.numPages);
  } catch (e) {
    destruir();
    throw e;
  }
  return {
    mais: () => viewer.increaseScale(),
    menos: () => viewer.decreaseScale(),
    ajustar: () => {
      viewer.currentScaleValue = AJUSTE_LARGURA;
    },
    destruir,
  };
}
