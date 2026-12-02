import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createRef, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BALAO_MINIMO,
  Ensinar,
  modoEnsinar,
  PAINEL_MINIMO,
  PAINEL_PISO,
  painelNaVista,
  type ModoEnsinar,
} from "@/features/plataforma/contexto/Ensinar";
import { s as sEns } from "@/features/plataforma/contexto/ensinar-estilos";
import { reiniciarContexto } from "@/features/plataforma/contexto/loja";
import { Mapa, type PropsMapa } from "@/features/plataforma/contexto/Mapa";
import { ProvedorPapel } from "@/features/plataforma/papel";

import { regrasCss } from "./css";

// O lugar do "Ensinar algo novo" (o balão cortado na prévia baixa do Lovable): o balão fica acima da
// peça só onde cabe; sem lugar, o mesmo conteúdo vira painel no alto do mapa; no celular, a folha. Em
// qualquer modo, só o apoio (ou a conversa) rola, e a caixa de escrever fica inteira, sem subir por
// cima do apoio. O jsdom não aplica CSS nem mede: as medidas são simuladas, o CSS se confere pela
// estrutura (regrasCss) e a geometria de verdade na bancada do navegador.

const CONTEXTO = path.resolve(__dirname, "../features/plataforma/contexto");
const css = (arquivo: string) => regrasCss(readFileSync(path.join(CONTEXTO, arquivo), "utf-8"));

/** A única regra com este seletor, fora de @media (ou dentro do contexto pedido). */
function regra(regras: ReturnType<typeof regrasCss>, seletor: string, contexto: string[] = []) {
  const achadas = regras.filter((r) => r.seletor === seletor && r.contexto.join("|") === contexto.join("|"));
  expect(achadas, seletor).toHaveLength(1);
  return achadas[0]!.corpo;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  reiniciarContexto();
});

beforeEach(() => {
  reiniciarContexto();
});

/* ---------- a decisão ---------- */

describe("modoEnsinar: balão, painel ou folha", () => {
  it("no celular é sempre a folha, com ou sem medida", () => {
    expect(modoEnsinar(true, null)).toBe("folha");
    expect(modoEnsinar(true, { largura: 384, altura: 900 })).toBe("folha");
  });

  it("sem medida (servidor, antes do layout, teste sem layout) fica o balão, como sempre foi", () => {
    expect(modoEnsinar(false, null)).toBe("balao");
    expect(modoEnsinar(false, { largura: 0, altura: 0 })).toBe("balao");
  });

  it("o balão só onde cabe: 320 px de largura e 207 px de altura, no mínimo", () => {
    expect(BALAO_MINIMO).toEqual({ largura: 320, altura: 207 });
    expect(modoEnsinar(false, { largura: 320, altura: 207 })).toBe("balao");
    expect(modoEnsinar(false, { largura: 319, altura: 400 })).toBe("painel");
    expect(modoEnsinar(false, { largura: 384, altura: 206 })).toBe("painel");
  });

  it("as vagas medidas na bancada: telas altas ficam com o balão; a prévia baixa e o notebook baixo, com o painel", () => {
    const vagas: [string, number, number, ModoEnsinar][] = [
      ["1920x1080", 384, 320, "balao"],
      ["1440x900", 384, 232, "balao"],
      ["1536x864", 384, 215, "balao"],
      ["1280x800", 384, 198, "painel"],
      ["1280x700", 384, 172, "painel"],
      ["1000x700 (a prévia do Lovable)", 273, 153, "painel"],
      ["960x700", 233, 148, "painel"],
      ["900x700", 173, 148, "painel"],
      ["1000x1000", 273, 268, "painel"],
    ];
    for (const [tela, largura, altura, modo] of vagas) expect([tela, modoEnsinar(false, { largura, altura })]).toEqual([tela, modo]);
  });

  it("a altura mínima é o resto do balão no CSS (o 100cqh da caixa) mais a caixa com 2 linhas", () => {
    const entrada = regra(css("Ensinar.module.css"), ".entrada");
    const reserva = entrada.match(/max-height: min\(7\.5rem, 100cqh - ([\d.]+)rem\);/);
    expect(reserva, entrada).not.toBeNull();
    const padding = entrada.match(/padding: (\d+)px \d+px;/)!;
    const linha = Number(entrada.match(/line-height: ([\d.]+);/)![1]) * 16;
    const duasLinhas = 2 * Number(padding[1]) + 2 * linha;
    expect(BALAO_MINIMO.altura).toBe(Math.ceil(Number(reserva![1]) * 16 + duasLinhas));
  });
});

/* ---------- o mapa mede a vaga ---------- */

function ret(left: number, top: number, width: number, height: number): DOMRect {
  const r = { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height };
  return { ...r, toJSON: () => r } as DOMRect;
}

/** A vaga (o lugar do balão) com este tamanho; o resto sem tamanho (sem curvas, que aqui não importam). */
function vagaDe(largura: number, altura: number) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return this.hasAttribute("data-vaga") ? ret(0, 0, largura, altura) : ret(0, 0, 0, 0);
  });
}

function montarMapa(extra: Partial<PropsMapa>) {
  const recebeu: ModoEnsinar[] = [];
  const props: PropsMapa = {
    fase: "pronto",
    pilhaRef: createRef<HTMLDivElement>(),
    aoAbrir: vi.fn(),
    aoAbrirEnsinar: vi.fn(),
    ensinarAberto: true,
    estreita: false,
    balao: (modo: ModoEnsinar) => {
      recebeu.push(modo);
      return <div data-testid="balao">balão</div>;
    },
    ...extra,
  };
  const r = render(
    <ProvedorPapel inicial="admin">
      <Mapa {...props} />
    </ProvedorPapel>,
  );
  const lugar = () => r.container.querySelector<HTMLElement>('[data-testid="balao"]')?.parentElement ?? null;
  return { ...r, recebeu, lugar };
}

describe("o mapa mede a vaga do balão e diz o modo", () => {
  it("vaga de 273 x 153 (a prévia de 1000 x 700): painel, e o balão recebe o modo", () => {
    vagaDe(273, 153);
    const { lugar, recebeu, container } = montarMapa({});
    expect(container.querySelector("[data-vaga]")).toHaveAttribute("aria-hidden", "true");
    expect(lugar()).toHaveAttribute("data-modo", "painel");
    expect(recebeu.at(-1)).toBe("painel");
  });

  it("vaga de 384 x 232 (1440 x 900): o balão, acima da peça", () => {
    vagaDe(384, 232);
    const { lugar, recebeu } = montarMapa({});
    expect(lugar()).toHaveAttribute("data-modo", "balao");
    expect(recebeu.at(-1)).toBe("balao");
  });

  it("no celular: a folha, sem vaga medida", () => {
    vagaDe(384, 900);
    const { lugar, container } = montarMapa({ estreita: true });
    expect(container.querySelector("[data-vaga]")).toBeNull();
    expect(lugar()).toHaveAttribute("data-modo", "folha");
  });

  it("sem o balão aberto, não há vaga nem lugar", () => {
    vagaDe(273, 153);
    const { container } = montarMapa({ ensinarAberto: false, balao: null });
    expect(container.querySelector("[data-vaga]")).toBeNull();
    expect(container.querySelector("[data-modo]")).toBeNull();
  });

  it("o balão é só a função que recebe o modo: um nó pronto não saberia tirar a ponta no painel", () => {
    // o tsc acusa este @ts-expect-error se um nó voltar a ser aceito
    // @ts-expect-error um nó não é mais um balão
    const no: PropsMapa["balao"] = <div data-testid="balao">balão</div>;
    expect(typeof no).toBe("object");
  });
});

/* ---------- o painel só na parte visível do mapa ---------- */

describe("painelNaVista: o painel cabe na parte do mapa que aparece", () => {
  it("sem medida (mapa sem altura), o CSS decide (o mapa todo)", () => {
    expect(painelNaVista({ topo: 0, fundo: 0 }, { topo: 0, fundo: 768 })).toBeNull();
  });

  it("a prévia baixa (900 x 500): o mapa de 409 px passa do fundo; o painel para 12 px antes dele", () => {
    expect(painelNaVista({ topo: 301, fundo: 710 }, { topo: 0, fundo: 500 })).toEqual({ topo: 0, altura: 187 });
  });

  it("o mapa inteiro à vista (1440 x 900): o painel pode ter a altura do mapa", () => {
    expect(painelNaVista({ topo: 192, fundo: 820 }, { topo: 0, fundo: 900 })).toEqual({ topo: 0, altura: 628 });
    expect(painelNaVista({ topo: 301, fundo: 710 }, { topo: 0, fundo: 700 })).toEqual({ topo: 0, altura: 387 });
  });

  it("a tela rolou e o alto do mapa sumiu: o painel desce até a parte visível", () => {
    expect(painelNaVista({ topo: -100, fundo: 309 }, { topo: 0, fundo: 500 })).toEqual({ topo: 112, altura: 297 });
  });

  it("espaço menor que o painel mínimo: o painel nunca passa do que aparece (a caixa vem à vista pela rolagem)", () => {
    expect(PAINEL_MINIMO).toBe(184);
    // abrir em 900 x 700 e reduzir a prévia para 900 x 400 e 900 x 340: sobram 87 e 27 px do mapa
    expect(painelNaVista({ topo: 301, fundo: 710 }, { topo: 0, fundo: 400 })).toEqual({ topo: 0, altura: 87 });
    expect(painelNaVista({ topo: 301, fundo: 710 }, { topo: 0, fundo: 340 })).toEqual({ topo: 0, altura: 27 });
    expect(painelNaVista({ topo: 420, fundo: 829 }, { topo: 0, fundo: 500 })).toEqual({ topo: 0, altura: 68 });
    // o mapa todo abaixo da parte visível: altura zero, nunca negativa
    expect(painelNaVista({ topo: 600, fundo: 1009 }, { topo: 0, fundo: 500 })).toEqual({ topo: 0, altura: 0 });
  });
});

describe("o mapa põe o painel na parte visível e tira a peça coberta do Tab", () => {
  /** O mapa de 581 x 409 a 301 px do alto, dentro de um <main> de 500 px; a vaga com o tamanho dado. */
  function naPrevia(largura: number, altura: number) {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.hasAttribute("data-vaga")) return ret(0, 0, largura, altura);
      if (this.id === "ctx-mapa") return ret(0, 301, 581, 409);
      if (this.tagName === "MAIN") return ret(0, 0, 900, 500);
      return ret(0, 0, 0, 0);
    });
  }

  function montarNaMain(extra: Partial<PropsMapa>) {
    const props: PropsMapa = {
      fase: "pronto",
      pilhaRef: createRef<HTMLDivElement>(),
      aoAbrir: vi.fn(),
      aoAbrirEnsinar: vi.fn(),
      ensinarAberto: true,
      estreita: false,
      balao: () => <div data-testid="balao">balão</div>,
      ...extra,
    };
    return render(
      <ProvedorPapel inicial="admin">
        <main>
          <Mapa {...props} />
        </main>
      </ProvedorPapel>,
    );
  }

  const lugar = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="balao"]')!.parentElement!;
  const peca = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-acao="peca"]')!;

  it("no painel, a altura vai só até o fundo da área que rola (500 - 301 - 12 = 187 px)", () => {
    naPrevia(173, 148);
    const { container } = montarNaMain({});
    expect(lugar(container)).toHaveAttribute("data-modo", "painel");
    expect(lugar(container).style.getPropertyValue("--ens-alto")).toBe("187px");
    expect(lugar(container).style.getPropertyValue("--ens-topo")).toBe("0px");
  });

  it("a rolagem e a janela medem de novo: o painel nunca passa do que aparece", async () => {
    // o alto do mapa, que a "rolagem" e a "janela" mudam
    let topoMapa = 301;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.hasAttribute("data-vaga")) return ret(0, 0, 173, 148);
      if (this.id === "ctx-mapa") return ret(0, topoMapa, 581, 409);
      if (this.tagName === "MAIN") return ret(0, 0, 900, 500);
      return ret(0, 0, 0, 0);
    });
    const { container } = montarNaMain({});
    const alto = () => lugar(container).style.getPropertyValue("--ens-alto");
    const quadro = () => act(() => new Promise<void>((ok) => setTimeout(ok, 40)));
    expect(alto()).toBe("187px");
    const main = container.querySelector("main")!;
    // rolou para cima: sobram 87 px do mapa
    topoMapa = 401;
    fireEvent.scroll(main);
    await quadro();
    expect(alto()).toBe("87px");
    // rolou para baixo: sobram 287 px
    topoMapa = 201;
    fireEvent.scroll(main);
    await quadro();
    expect(alto()).toBe("287px");
    // a janela mudou com o mapa lá embaixo
    topoMapa = 451;
    fireEvent(window, new Event("resize"));
    await quadro();
    expect(alto()).toBe("37px");
  });

  it("a área que rola também é observada: quando ela cresce depois do resize, o painel cresce junto", async () => {
    const avisos: { alvo: Element; avisar: () => void }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly avisar: () => void) {}
        observe(alvo: Element) {
          avisos.push({ alvo, avisar: this.avisar });
        }
        disconnect() {}
        unobserve() {}
      },
    );
    let fundoMain = 340;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.hasAttribute("data-vaga")) return ret(0, 0, 173, 148);
      if (this.id === "ctx-mapa") return ret(0, 301, 581, 409);
      if (this.tagName === "MAIN") return ret(0, 0, 900, fundoMain);
      return ret(0, 0, 0, 0);
    });
    const { container } = montarNaMain({});
    expect(lugar(container).style.getPropertyValue("--ens-alto")).toBe("27px");
    // a janela voltou a 700 px, mas o <main> só cresce depois: o aviso dele mede de novo
    fundoMain = 700;
    const doMain = avisos.find((a) => a.alvo === container.querySelector("main"));
    expect(doMain).toBeDefined();
    doMain!.avisar();
    await act(() => new Promise<void>((ok) => setTimeout(ok, 40)));
    expect(lugar(container).style.getPropertyValue("--ens-alto")).toBe("387px");
  });

  it("ao abrir com menos que o painel mínimo à vista (900 x 400), a área rola só o que falta", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.hasAttribute("data-vaga")) return ret(0, 0, 173, 148);
      if (this.id === "ctx-mapa") return ret(0, 301, 581, 409);
      if (this.tagName === "MAIN") return ret(0, 0, 900, 400);
      return ret(0, 0, 0, 0);
    });
    const rolagens: number[] = [];
    Object.defineProperty(Element.prototype, "scrollBy", {
      configurable: true,
      writable: true,
      value: (_x: number, y: number) => rolagens.push(y),
    });
    try {
      const { container } = montarNaMain({});
      // sobram 87 px (400 - 301 - 12): rola 184 - 87 = 97
      expect(lugar(container).style.getPropertyValue("--ens-alto")).toBe("87px");
      expect(rolagens).toEqual([97]);
    } finally {
      delete (Element.prototype as { scrollBy?: unknown }).scrollBy;
    }
  });

  it("ao abrir com o painel mínimo à vista, nada rola", () => {
    naPrevia(173, 148);
    const rolagens: number[] = [];
    Object.defineProperty(Element.prototype, "scrollBy", {
      configurable: true,
      writable: true,
      value: (_x: number, y: number) => rolagens.push(y),
    });
    try {
      montarNaMain({});
      expect(rolagens).toEqual([]);
    } finally {
      delete (Element.prototype as { scrollBy?: unknown }).scrollBy;
    }
  });

  it("com o foco no X, reduzir para 900 x 400 e 900 x 340 rola o main só o que falta para o piso (cabeçalho e caixa)", async () => {
    let fundoMain = 700;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.hasAttribute("data-vaga")) return ret(0, 0, 173, 148);
      if (this.id === "ctx-mapa") return ret(0, 301, 581, 409);
      if (this.tagName === "MAIN") return ret(0, 0, 900, fundoMain);
      return ret(0, 0, 0, 0);
    });
    const rolagens: number[] = [];
    Object.defineProperty(Element.prototype, "scrollBy", {
      configurable: true,
      writable: true,
      value: (_x: number, y: number) => rolagens.push(y),
    });
    try {
      const { container } = montarNaMain({
        balao: (modo: ModoEnsinar) => (
          <Ensinar aberto pensarMs={0} ponta={modo === "balao"} aoFechar={vi.fn()} aoDescobrir={vi.fn()} aoAbrirAlvo={vi.fn()} />
        ),
      });
      const quadro = () => act(() => new Promise<void>((ok) => setTimeout(ok, 40)));
      await quadro();
      act(() => document.getElementById("ens-fechar")!.focus());
      expect(document.activeElement?.id).toBe("ens-fechar");
      expect(rolagens).toEqual([]);
      // 400 - 301 - 12 = 87 px à vista: rola 146 - 87 = 59, sem depender do foco
      fundoMain = 400;
      fireEvent(window, new Event("resize"));
      await quadro();
      expect(container.querySelector<HTMLElement>("[data-modo]")!.style.getPropertyValue("--ens-alto")).toBe("87px");
      expect(rolagens).toEqual([59]);
      // 340 - 301 - 12 = 27 px à vista: rola 119
      fundoMain = 340;
      fireEvent(window, new Event("resize"));
      await quadro();
      expect(rolagens).toEqual([59, 119]);
      expect(document.activeElement?.id).toBe("ens-fechar");
      expect(PAINEL_PISO).toBe(146);
    } finally {
      delete (Element.prototype as { scrollBy?: unknown }).scrollBy;
    }
  });

  it("no balão, nada disso: a vaga já fica acima da peça", () => {
    naPrevia(384, 232);
    const { container } = montarNaMain({});
    expect(lugar(container)).toHaveAttribute("data-modo", "balao");
    expect(lugar(container).style.getPropertyValue("--ens-alto")).toBe("");
  });

  it("no painel, a peça que ele cobre sai do Tab; no balão e fechado, ela volta", () => {
    naPrevia(173, 148);
    const { container, rerender } = montarNaMain({});
    expect(peca(container)).toHaveAttribute("tabindex", "-1");
    rerender(
      <ProvedorPapel inicial="admin">
        <main>
          <Mapa fase="pronto" pilhaRef={createRef()} aoAbrir={vi.fn()} aoAbrirEnsinar={vi.fn()} ensinarAberto={false} estreita={false} />
        </main>
      </ProvedorPapel>,
    );
    expect(peca(container)).not.toHaveAttribute("tabindex");
  });

  it("no balão, a peça continua no Tab", () => {
    naPrevia(384, 232);
    const { container } = montarNaMain({});
    expect(peca(container)).not.toHaveAttribute("tabindex");
  });

  it("no painel, os discos também saem do Tab (numa tela baixa, o painel os cobre inteiros); no balão, ficam", () => {
    const discos = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>("[data-camada]")].filter((d) => d.tagName === "BUTTON");
    naPrevia(173, 148);
    const painel = montarNaMain({});
    expect(discos(painel.container)).toHaveLength(3);
    for (const d of discos(painel.container)) expect(d).toHaveAttribute("tabindex", "-1");
    painel.unmount();
    vi.restoreAllMocks();
    naPrevia(384, 232);
    const balao = montarNaMain({});
    for (const d of discos(balao.container)) expect(d).not.toHaveAttribute("tabindex");
  });
});

/* ---------- o miolo do Ensinar ---------- */

function ComEnsinar({ ponta, modal }: { ponta?: boolean; modal?: boolean }) {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <button type="button" id="ctx-ensinar-btn" onClick={() => setAberto(true)}>
        Ensinar algo novo
      </button>
      <Ensinar
        aberto={aberto}
        pensarMs={0}
        ponta={ponta}
        modal={modal}
        aoFechar={() => setAberto(false)}
        aoDescobrir={vi.fn()}
        aoAbrirAlvo={vi.fn()}
      />
    </>
  );
}

function abrirEnsinar(filhos: ReactNode = <ComEnsinar />) {
  vi.useFakeTimers();
  const r = render(<ProvedorPapel inicial="admin">{filhos}</ProvedorPapel>);
  const abridor = document.getElementById("ctx-ensinar-btn")!;
  act(() => abridor.focus());
  fireEvent.click(abridor);
  act(() => {
    vi.advanceTimersByTime(10);
  });
  vi.useRealTimers();
  const ens = document.getElementById("ctx-ens")!;
  const rolo = ens.querySelector<HTMLElement>(`.${sEns.rolo}`)!;
  return { ...r, abridor, ens, rolo };
}

describe("o miolo: só o apoio (ou a conversa) rola; a caixa fica inteira", () => {
  it("o apoio fica no rolo; a caixa vem depois dele, fora, e o foco entra nela", () => {
    const { ens, rolo } = abrirEnsinar();
    const caixa = document.getElementById("ens-in")!.parentElement!;
    expect(rolo.textContent).toContain("Conte algo solto sobre a empresa");
    expect(rolo.contains(caixa)).toBe(false);
    expect(caixa.previousElementSibling).toBe(rolo);
    expect(caixa.querySelector('button[aria-label="Mandar para a Ciranda"]')).not.toBeNull();
    // o cabeçalho também fica fora do rolo
    expect(rolo.contains(ens.querySelector("#ctx-ens-tit"))).toBe(false);
    expect(document.activeElement).toBe(document.getElementById("ens-in"));
  });

  it("depois de mandar, a conversa vai para o rolo e a caixa sai", () => {
    const { rolo } = abrirEnsinar();
    const caixa = document.getElementById("ens-in") as HTMLTextAreaElement;
    fireEvent.change(caixa, { target: { value: "atendemos sábado das 9h" } });
    fireEvent.keyDown(caixa, { key: "Enter" });
    expect(document.getElementById("ens-in")).toBeNull();
    expect(rolo.textContent).toContain("atendemos sábado das 9h");
    expect(rolo.querySelector("#ens-abrir")).not.toBeNull();
  });

  it("Esc devolve o foco ao botão que abriu", () => {
    const { abridor } = abrirEnsinar();
    fireEvent.keyDown(document.getElementById("ens-in")!, { key: "Escape" });
    expect(document.getElementById("ctx-ens")).toBeNull();
    expect(document.activeElement).toBe(abridor);
  });

  it("ao fechar (Esc ou X), quem abriu volta à vista: o piso do painel pode ter rolado a área", () => {
    const chamadas: Element[] = [];
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: function (this: Element) {
        chamadas.push(this);
      },
    });
    try {
      const { abridor } = abrirEnsinar();
      chamadas.length = 0;
      fireEvent.keyDown(document.getElementById("ens-in")!, { key: "Escape" });
      expect(chamadas).toEqual([abridor]);
      fireEvent.click(abridor);
      chamadas.length = 0;
      fireEvent.click(document.getElementById("ens-fechar")!);
      expect(chamadas).toEqual([abridor]);
      expect(document.activeElement).toBe(abridor);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("sem ponta (painel e folha), a classe semPonta tira a ponta", () => {
    const { ens } = abrirEnsinar(<ComEnsinar ponta={false} />);
    expect(ens.classList.contains(sEns.semPonta)).toBe(true);
  });
});

describe("a folha do celular prende o Tab, como a folha da seção (Secao.tsx)", () => {
  it("modal: diálogo modal; do último focável o Tab volta ao X e, do X, o Shift+Tab vai ao último", () => {
    const { ens } = abrirEnsinar(<ComEnsinar ponta={false} modal />);
    expect(ens).toHaveAttribute("role", "dialog");
    expect(ens).toHaveAttribute("aria-modal", "true");
    const caixa = document.getElementById("ens-in")!;
    const fechar = document.getElementById("ens-fechar")!;
    // com texto, o enviar liga e passa a ser o último
    fireEvent.change(caixa, { target: { value: "Abrimos aos sábados" } });
    const enviar = ens.querySelector<HTMLElement>('button[aria-label="Mandar para a Ciranda"]')!;
    act(() => enviar.focus());
    expect(fireEvent.keyDown(enviar, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(fechar);
    expect(fireEvent.keyDown(fechar, { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(enviar);
    // no meio da folha, o Tab é do navegador: nada a prender
    act(() => caixa.focus());
    expect(fireEvent.keyDown(caixa, { key: "Tab" })).toBe(true);
  });

  it("sem modal (o balão e o painel do computador), não é modal e o Tab segue a página", () => {
    const { ens } = abrirEnsinar(<ComEnsinar ponta={false} />);
    expect(ens).toHaveAttribute("aria-modal", "false");
    const fechar = document.getElementById("ens-fechar")!;
    act(() => fechar.focus());
    expect(fireEvent.keyDown(fechar, { key: "Tab", shiftKey: true })).toBe(true);
    expect(document.activeElement).toBe(fechar);
  });
});

describe("o rolo entra no Tab só quando rola sem nada focável dentro", () => {
  /** Um ResizeObserver que avisa na hora, e o rolo com esta altura de conteúdo e de vista. */
  function rolando(conteudo: number, vista: number) {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(_avisar: () => void) {}
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
      return this.classList.contains(sEns.rolo) ? conteudo : 0;
    });
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
      return this.classList.contains(sEns.rolo) ? vista : 0;
    });
  }

  it("o apoio cortado: o rolo recebe o foco pelo Tab", () => {
    rolando(46, 20);
    const { rolo } = abrirEnsinar();
    expect(rolo).toHaveAttribute("tabindex", "0");
  });

  it("o apoio inteiro: o rolo não vira uma parada a mais", () => {
    rolando(46, 46);
    const { rolo } = abrirEnsinar();
    expect(rolo).not.toHaveAttribute("tabindex");
  });

  it("os chips cortados: eles já recebem o foco, então o rolo não", () => {
    rolando(309, 143);
    const { rolo } = abrirEnsinar();
    const caixa = document.getElementById("ens-in") as HTMLTextAreaElement;
    fireEvent.change(caixa, { target: { value: "Gostamos muito de café" } });
    fireEvent.keyDown(caixa, { key: "Enter" });
    expect(rolo.querySelector("#ens-op-0")).not.toBeNull();
    expect(rolo).not.toHaveAttribute("tabindex");
  });
});

/* ---------- o CSS ---------- */

describe("o CSS do lugar e do miolo", () => {
  it("Ensinar: a caixa nunca encolhe, o rolo é quem rola, e a caixa cresce só até o que sobra no contêiner", () => {
    const r = css("Ensinar.module.css");
    expect(regra(r, ".caixa")).toContain("flex: none;");
    const rolo = regra(r, ".rolo");
    for (const d of ["flex: 0 1 auto;", "min-height: 0;", "overflow-y: auto;"]) expect(rolo).toContain(d);
    expect(regra(r, ".entrada")).toContain("max-height: min(7.5rem, 100cqh - 8.75rem);");
    // a caixa presa no pé do miolo (se ele rolar, o campo e o enviar ficam à vista); nenhuma outra
    // regra posiciona a caixa ou a entrada
    expect(regra(r, ".caixa")).toContain("position: sticky; bottom: 0;");
    expect(
      r.filter((x) => /\.(caixa|entrada)\b/.test(x.seletor) && /position:/.test(x.corpo)).map((x) => x.seletor),
    ).toEqual([".caixa"]);
  });

  it("Mapa: a vaga e o balão têm a mesma conta, entre as colunas e sem largura mínima", () => {
    const r = css("Mapa.module.css");
    const comum = regra(r, ".vaga, .balao");
    expect(comum).toContain("top: 0;");
    expect(comum).toContain("bottom: calc(50% + var(--d) * 0.136 + var(--lh) / 2 + 20px);");
    expect(comum).toContain("width: min(24rem, calc(100% - 2 * var(--col) - 24px));");
    expect(regra(r, ".vaga")).toContain("visibility: hidden;");
    // o balão é o contêiner do 100cqh, e fora do balão os cliques passam para o mapa
    const balao = regra(r, ".balao");
    expect(balao).toContain("container-type: size;");
    expect(balao).toContain("pointer-events: none;");
    expect(regra(r, ".balao > *")).toContain("pointer-events: auto;");
    expect(r.filter((x) => /\.(vaga|balao)\b/.test(x.seletor) && /min-width|max-height/.test(x.corpo))).toEqual([]);
  });

  it("Mapa: o painel fica no alto da parte visível do mapa; a folha do celular tem altura definida", () => {
    const r = css("Mapa.module.css");
    const painel = regra(r, '.balao[data-modo="painel"]');
    expect(painel).toContain("top: var(--ens-topo, 0px);");
    expect(painel).toContain("bottom: auto;");
    expect(painel).toContain("height: var(--ens-alto, 100%);");
    expect(painel).toContain("justify-content: flex-start;");
    const folha = regra(r, ".mapa[data-estreita] .balao");
    expect(folha).toContain("position: fixed;");
    expect(folha).toContain("top: 80px;");
    expect(folha).toContain("bottom: 100px;");
  });

  it("quem abre o ensinar (o botão do topo e a peça) para abaixo da barra presa quando volta à vista", () => {
    const margem = "scroll-margin-top: calc(var(--sb-topo) + 16px);";
    expect(regra(css("TelaContexto.module.css"), ".btnEns")).toContain(margem);
    expect(regra(css("Pilha.module.css"), ".pecaAlvo")).toContain(margem);
  });
});
