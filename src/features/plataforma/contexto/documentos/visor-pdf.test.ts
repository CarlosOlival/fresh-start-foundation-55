import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// O visor de PDF (visor-pdf.ts) com um pdf.js falso: o que a Ciranda faz em volta do PDFViewer. O
// pdf.js de verdade foi conferido no Chromium em 26/11/2026 (spec,
// "Ver o documento"); aqui ficam as regressões da 2ª revisão do Sol: a falha de montar as páginas,
// o aviso da 1ª página, o ajuste à largura que acompanha o contêiner e a ordem do desmonte.

const falso = vi.hoisted(() => {
  const estado = {
    viewers: [] as FalsoViewer[],
    ordem: [] as string[],
    destruirTarefa: null as null | (() => void),
  };
  class FalsoEventBus {
    ouvintes = new Map<string, ((e: unknown) => void)[]>();
    on(nome: string, f: (e: unknown) => void) {
      this.ouvintes.set(nome, [...(this.ouvintes.get(nome) ?? []), f]);
    }
    dispatch(nome: string, e: unknown) {
      for (const f of this.ouvintes.get(nome) ?? []) f(e);
    }
  }
  class FalsoViewer {
    opcoes: Record<string, unknown>;
    escala = "";
    ajustes = 0;
    pagesCount = 3;
    pagesPromise: Promise<void> | null = null;
    rejeitarPaginas: (e: unknown) => void = () => {};
    l10n = { destroy: vi.fn() };
    constructor(opcoes: Record<string, unknown>) {
      this.opcoes = opcoes;
      estado.viewers.push(this);
    }
    get currentScaleValue() {
      return this.escala;
    }
    set currentScaleValue(v: string) {
      this.escala = v;
      if (v === "page-width") this.ajustes++;
    }
    setDocument(doc: unknown) {
      estado.ordem.push(doc ? "viewer.setDocument(doc)" : "viewer.setDocument(null)");
      if (doc)
        this.pagesPromise = new Promise((_, rejeitar) => {
          this.rejeitarPaginas = rejeitar;
        });
    }
    increaseScale() {
      this.escala = "1.25";
    }
    decreaseScale() {
      this.escala = "0.8";
    }
    cleanup() {}
  }
  const lib = {
    AnnotationEditorType: { DISABLE: -1 },
    AnnotationMode: { ENABLE: 1 },
    getDocument: vi.fn(() => ({
      promise: Promise.resolve({ numPages: 3 }),
      destroy: () => {
        estado.ordem.push("tarefa.destroy");
        return new Promise<void>((r) => {
          estado.destruirTarefa = r;
        });
      },
    })),
  };
  return { estado, FalsoEventBus, FalsoViewer, lib };
});

vi.mock("./pdfjs", () => ({
  carregarPdfJs: async () => falso.lib,
  arquivosDoPdfJs: () => ({
    wasmUrl: "/pdfjs/wasm/",
    standardFontDataUrl: "/pdfjs/standard_fonts/",
  }),
  imagensDoPdfJs: () => "/pdfjs/images/",
}));
vi.mock("pdfjs-dist/legacy/web/pdf_viewer.mjs", () => ({
  EventBus: falso.FalsoEventBus,
  LinkTarget: { BLANK: 2 },
  PDFLinkService: class {
    setViewer() {}
    setDocument() {}
  },
  PDFViewer: falso.FalsoViewer,
}));

import { montarVisorPdf, reajustarNaLargura } from "./visor-pdf";

/** O ResizeObserver falso: o teste diz quando o tamanho mudou. */
let observadores: { cb: () => void; ligado: boolean }[] = [];
class FalsoResizeObserver {
  registro: { cb: () => void; ligado: boolean };
  constructor(cb: () => void) {
    this.registro = { cb, ligado: false };
    observadores.push(this.registro);
  }
  observe() {
    this.registro.ligado = true;
  }
  disconnect() {
    this.registro.ligado = false;
  }
}
function mudouTamanho() {
  for (const o of observadores) if (o.ligado) o.cb();
}

function contêinerCom(largura: { valor: number }) {
  const c = document.createElement("div");
  Object.defineProperty(c, "clientWidth", { get: () => largura.valor });
  return c;
}

async function montar(extra: { largura?: { valor: number } } = {}) {
  const fim = new AbortController();
  const container = contêinerCom(extra.largura ?? { valor: 800 });
  const avisos = { pronto: 0, erro: 0, paginas: [] as [number, number][] };
  const controle = await montarVisorPdf({
    container,
    bytes: new Uint8Array([1]),
    sinal: fim.signal,
    aoMudarPagina: (a, t) => avisos.paginas.push([a, t]),
    aoPronto: () => avisos.pronto++,
    aoErro: () => avisos.erro++,
  });
  const viewer = falso.estado.viewers.at(-1)!;
  const bus = viewer.opcoes["eventBus"] as InstanceType<typeof falso.FalsoEventBus>;
  return { fim, container, avisos, controle, viewer, bus };
}

const microtarefas = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  falso.estado.viewers = [];
  falso.estado.ordem = [];
  observadores = [];
  vi.stubGlobal("ResizeObserver", FalsoResizeObserver);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("montarVisorPdf", () => {
  it("a falha de montar as páginas, que o pdf.js não desenha, vira o aviso de erro", async () => {
    const { avisos, viewer } = await montar();
    viewer.rejeitarPaginas(new Error("Invalid page request."));
    await microtarefas();
    expect(avisos.erro).toBe(1);
    expect(avisos.pronto).toBe(0);
  });

  it("depois de fechar, a falha de montar as páginas não avisa nada", async () => {
    const { avisos, viewer, fim } = await montar();
    fim.abort();
    viewer.rejeitarPaginas(new Error("Transport destroyed"));
    await microtarefas();
    expect(avisos.erro).toBe(0);
  });

  it("avisa pronto uma vez, na 1ª página desenhada; a página que falha avisa o erro", async () => {
    const { avisos, bus } = await montar();
    expect(avisos.paginas).toEqual([[1, 3]]);
    bus.dispatch("pagerendered", { pageNumber: 1 });
    bus.dispatch("pagerendered", { pageNumber: 2 });
    expect(avisos.pronto).toBe(1);
    bus.dispatch("pagerendered", { pageNumber: 3, error: new Error("canvas") });
    expect(avisos.erro).toBe(1);
  });

  it("só a 1ª página desenhada inteira conta como pronto: o esticar por CSS e o recorte de detalhe, não", async () => {
    const { avisos, bus } = await montar();
    bus.dispatch("pagerendered", { pageNumber: 1, cssTransform: true, isDetailView: false });
    bus.dispatch("pagerendered", { pageNumber: 1, cssTransform: false, isDetailView: true });
    expect(avisos.pronto).toBe(0);
    bus.dispatch("pagerendered", { pageNumber: 1, cssTransform: false, isDetailView: false });
    expect(avisos.pronto).toBe(1);
  });

  it("abre ajustado à largura e reajusta quando o contêiner muda de largura", async () => {
    const largura = { valor: 800 };
    const { viewer, bus } = await montar({ largura });
    bus.dispatch("pagesinit", {});
    expect(viewer.ajustes).toBe(1);
    largura.valor = 400; // girou o celular
    mudouTamanho();
    expect(viewer.ajustes).toBe(2);
    mudouTamanho(); // só a altura mudou
    expect(viewer.ajustes).toBe(2);
  });

  it("com o zoom escolhido no +, a largura nova não desfaz o zoom; Ajustar volta a acompanhar", async () => {
    const largura = { valor: 800 };
    const { viewer, bus, controle } = await montar({ largura });
    bus.dispatch("pagesinit", {});
    controle.mais();
    largura.valor = 600;
    mudouTamanho();
    expect(viewer.escala).toBe("1.25");
    controle.ajustar();
    largura.valor = 700;
    mudouTamanho();
    expect(viewer.ajustes).toBe(3);
  });

  it("fechar desliga o observador e tira o documento antes de zerar o visor", async () => {
    const { fim, container } = await montar();
    expect(container.querySelectorAll(".pdfViewer")).toHaveLength(1);
    fim.abort();
    expect(observadores.every((o) => !o.ligado)).toBe(true);
    // o visor só é zerado depois que o worker fecha
    expect(falso.estado.ordem).toEqual(["viewer.setDocument(doc)", "tarefa.destroy"]);
    falso.estado.destruirTarefa!();
    await microtarefas();
    expect(falso.estado.ordem.at(-1)).toBe("viewer.setDocument(null)");
    expect(container.querySelectorAll(".pdfViewer")).toHaveLength(0);
  });

  it("cada abertura tem o seu elemento de páginas: o desmonte atrasado da anterior não apaga a nova", async () => {
    const largura = { valor: 800 };
    const primeira = await montar({ largura });
    const container = primeira.container;
    primeira.fim.abort();
    const fim = new AbortController();
    await montarVisorPdf({
      container,
      bytes: new Uint8Array([1]),
      sinal: fim.signal,
      aoMudarPagina: () => {},
      aoPronto: () => {},
      aoErro: () => {},
    });
    const nova = container.querySelector(".pdfViewer");
    expect(nova).not.toBeNull();
    falso.estado.destruirTarefa!(); // o worker da 1ª abertura fecha só agora, com a 2ª já na tela
    await microtarefas();
    expect(container.querySelector(".pdfViewer")).toBe(nova);
    fim.abort();
  });
});

describe("reajustarNaLargura", () => {
  it("ignora a área escondida (largura 0)", () => {
    const largura = { valor: 800 };
    const viewer = { currentScaleValue: "page-width" };
    const atribuicoes: string[] = [];
    const espiao = new Proxy(viewer, {
      set(alvo, chave, valor) {
        atribuicoes.push(String(valor));
        return Reflect.set(alvo, chave, valor);
      },
    });
    reajustarNaLargura(contêinerCom(largura), espiao, new AbortController().signal);
    largura.valor = 0;
    mudouTamanho();
    expect(atribuicoes).toEqual([]);
  });
});
