import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { cx, type Classes } from "@/components/subido/cx";

import { IndicadorModoTesteCheia } from "../IndicadorModoTeste";
import { focaveisDe } from "./focaveis";
import estilos from "./Gaveta.module.css";
import { devolverFoco, entrarNaPilha, noTopo, type CamadaModal } from "./pilhaModal";

const s = estilos as Classes<"gvRaiz" | "gvVeu" | "gvPainel" | "gvAncorada" | "gvFechar">;

/** Dentro de uma gaveta modal (com véu): o FecharGaveta traz o indicador do modo teste. */
const GavetaModal = createContext(false);

type Props = {
  aberta: boolean;
  /** Esc, clique no véu e o botão de fechar do conteúdo chamam este. Quem usa troca `aberta`. */
  aoFechar: () => void;
  /** Só a direita nesta rodada. */
  lado?: "direita" | undefined;
  /** Largura no computador: número em px ou valor CSS. Padrão `min(440px, 100% - 24px)`. No celular, a tela toda. */
  largura?: number | string | undefined;
  /** Nome acessível do diálogo ("Ficha de Marina Werneck"). */
  rotulo: string;
  /**
   * Presa a um bloco da página, sem véu e sem prender o foco (a ficha do Chat entre 900 e 1279 px,
   * "para nunca cobrir o bastão"). Fica no lugar onde é renderizada, sem portal: quem usa dá
   * `position: relative` ao bloco e o topo em `--gv-topo` (padrão 0). O foco entra ao abrir, o Esc
   * (com o foco dentro) e o botão de fechar fecham, e o foco volta para quem abriu se estava dentro.
   * A página continua rolando e clicável. Sem esta prop, a gaveta modal de sempre.
   */
  ancorada?: boolean | undefined;
  children: ReactNode;
  className?: string | undefined;
};

/**
 * A gaveta lateral: a folha da ficha do Chat no celular e a gaveta do lead no Kanban (modais); a ficha
 * do Chat de 900 a 1279 px usa a variante `ancorada`.
 *
 * - Sem `ancorada`, é um diálogo modal: o foco entra nela ao abrir (no elemento com `data-autofocus`, se houver; se
 *   não, no próprio painel), fica preso dentro pelo Tab e volta para quem a abriu ao fechar.
 * - Esc fecha, a menos que algo dentro já tenha tratado a tecla (um menu aberto chama
 *   `preventDefault`). O clique no véu também fecha.
 * - No computador, desliza da direita com a largura pedida; abaixo de 900 px, ocupa a tela cheia.
 * - Vai para o `body` por portal, para nenhum `transform` de ancestral prender o `position: fixed`.
 * - Entra na pilha dos modais (pilhaModal.ts), com a folha do Ligar: a rolagem do body trava enquanto
 *   houver um modal aberto e volta quando o último fecha, em qualquer ordem; só o modal de cima trata o
 *   Esc e o Tab; e, quando o de cima fecha, o foco volta para a gaveta. A gaveta não deixa a página
 *   inert (os avisos e as regiões aria-live seguem falando com ela aberta).
 * - Com `ancorada`, é outra coisa: um painel preso ao bloco de quem usa, sem véu, sem portal e sem
 *   prender o foco (ver a prop).
 *
 * O conteúdo traz o próprio cabeçalho com o botão de fechar (pode usar `FecharGaveta`).
 */
export function Gaveta({ aberta, aoFechar, lado = "direita", largura, rotulo, ancorada = false, children, className }: Props) {
  // O portal só existe no navegador: no servidor (e no primeiro render da hidratação) não há `document`.
  const [montado, setMontado] = useState(false);
  useEffect(() => setMontado(true), []);

  const painel = useRef<HTMLDivElement>(null);
  const raiz = useRef<HTMLDivElement>(null);
  // A camada da gaveta modal na pilha: a raiz do portal (o véu e o painel); o foco entra no elemento
  // com `data-autofocus`, se houver, ou no próprio painel.
  const [camada] = useState<CamadaModal>(() => ({
    elementos: () => [raiz.current],
    focar: () => {
      const el = painel.current;
      (el?.querySelector<HTMLElement>("[data-autofocus]") ?? el)?.focus({ preventScroll: true });
    },
  }));
  // O `aoFechar` mais recente, para o ouvinte do documento não precisar ser religado a cada render.
  const fechar = useRef(aoFechar);
  useEffect(() => {
    fechar.current = aoFechar;
  });

  const visivel = aberta && montado;

  // Foco: entra ao abrir e volta para quem abriu ao fechar (ou ao desmontar aberta). A modal entra na
  // pilha, que trava a rolagem do body e leva o foco para dentro; ao sair, se houver outro modal por
  // cima de quem abriu (a folha do Ligar), o foco fica nele, e não atrás dele.
  useEffect(() => {
    if (!visivel) return;
    const anterior = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const el = painel.current;
    if (!ancorada) {
      const sair = entrarNaPilha(camada);
      return () => {
        sair();
        devolverFoco(anterior);
      };
    }
    camada.focar();
    return () => {
      if (!anterior || !anterior.isConnected) return;
      // Ancorada, a pessoa pode ter seguido para outro lugar da página (o campo da conversa, o bastão):
      // o foco só volta se estava dentro do painel (que já saiu da tela, e o foco caiu no body).
      const ativo = document.activeElement;
      if (ativo && ativo !== document.body && !(el && el.contains(ativo))) return;
      anterior.focus({ preventScroll: true });
    };
  }, [visivel, ancorada, camada]);

  // Foco fora do painel (o elemento focado ficou desabilitado ou sumiu e o foco caiu no body): o Esc
  // ainda fecha e o Tab traz o foco de volta para dentro. Com o foco dentro, quem cuida é o `tecla`.
  // Ancorada, o foco fora do painel é da página: nada a fazer. Com outro modal por cima (a folha do
  // Ligar), as teclas são dele.
  useEffect(() => {
    if (!visivel || ancorada) return;
    const ouvir = (ev: globalThis.KeyboardEvent) => {
      const el = painel.current;
      if (!el || (ev.key !== "Escape" && ev.key !== "Tab") || !noTopo(camada)) return;
      const alvo = ev.target instanceof Node ? ev.target : null;
      if (alvo && el.contains(alvo)) return;
      // Outro diálogo ou menu aberto por cima cuida das próprias teclas.
      if (alvo instanceof Element && alvo.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
      if (ev.key === "Escape") {
        if (ev.defaultPrevented) return;
        ev.preventDefault();
        fechar.current();
        return;
      }
      ev.preventDefault();
      const lista = focaveisDe(el);
      const destino = (ev.shiftKey ? lista[lista.length - 1] : lista[0]) ?? el;
      destino.focus();
    };
    document.addEventListener("keydown", ouvir);
    return () => document.removeEventListener("keydown", ouvir);
  }, [visivel, ancorada, camada]);

  if (!visivel) return null;

  const tecla = (ev: KeyboardEvent<HTMLDivElement>) => {
    // Com outro modal por cima, as teclas são dele (a gaveta de baixo fica inert e não tem o foco).
    if (!ancorada && !noTopo(camada)) return;
    if (ev.key === "Escape") {
      if (ev.defaultPrevented) return;
      ev.preventDefault();
      ev.stopPropagation();
      aoFechar();
      return;
    }
    // Ancorada, o Tab segue a ordem da página (sai da ficha para o resto do Chat).
    if (ev.key !== "Tab" || ancorada) return;
    const raiz = ev.currentTarget;
    const lista = focaveisDe(raiz);
    if (!lista.length) {
      ev.preventDefault();
      raiz.focus();
      return;
    }
    const primeiro = lista[0]!;
    const ultimo = lista[lista.length - 1]!;
    const ativo = document.activeElement;
    if (ev.shiftKey && (ativo === primeiro || ativo === raiz || !raiz.contains(ativo))) {
      ev.preventDefault();
      ultimo.focus();
    } else if (!ev.shiftKey && (ativo === ultimo || !raiz.contains(ativo))) {
      ev.preventDefault();
      primeiro.focus();
    }
  };

  const estilo =
    largura === undefined
      ? undefined
      : ({ "--gv-largura": typeof largura === "number" ? `${largura}px` : largura } as CSSProperties);

  // Ancorada: só o painel, no lugar (sem portal, sem véu e sem aria-modal). Fica dentro do Chat,
  // que já leva a identidade e os tokens.
  if (ancorada) {
    return (
      <div
        ref={painel}
        role="dialog"
        aria-label={rotulo}
        tabIndex={-1}
        data-lado={lado}
        data-ancorada=""
        className={cx(s.gvPainel, s.gvAncorada, className)}
        style={estilo}
        onKeyDown={tecla}
      >
        {children}
      </div>
    );
  }

  return createPortal(
    <div ref={raiz} className={s.gvRaiz} data-identidade="subido">
      <div className={s.gvVeu} aria-hidden="true" data-testid="gaveta-veu" onClick={() => aoFechar()} />
      <div
        ref={painel}
        role="dialog"
        aria-modal="true"
        aria-label={rotulo}
        tabIndex={-1}
        data-lado={lado}
        className={cx(s.gvPainel, className)}
        style={estilo}
        onKeyDown={tecla}
      >
        <GavetaModal.Provider value={true}>{children}</GavetaModal.Provider>
      </div>
    </div>,
    document.body,
  );
}

/**
 * O botão de fechar no padrão da gaveta (44 px, X), para o cabeçalho do conteúdo. Na gaveta modal,
 * antes dele, o indicador do modo teste (S5 da revisão da fase B): no celular ela é a tela cheia e
 * cobre o topo, e no computador o véu desfoca o menu. A ancorada não cobre nada: sem ele.
 */
export function FecharGaveta({
  aoFechar,
  rotulo = "Fechar",
  className,
}: {
  aoFechar: () => void;
  rotulo?: string | undefined;
  className?: string | undefined;
}) {
  const modal = useContext(GavetaModal);
  return (
    <>
      {modal ? <IndicadorModoTesteCheia ate="sempre" /> : null}
      <button type="button" className={cx(s.gvFechar, className)} aria-label={rotulo} onClick={aoFechar}>
        <X size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </>
  );
}
