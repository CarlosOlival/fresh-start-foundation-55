import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import { movimentoReduzido } from "@/components/nina/VooNina";
import type { Classes } from "@/components/subido/cx";
import { IC } from "@/features/onboarding/lista/dados";

import { Ic } from "../configuracao/pecas";
import { l } from "./estilos";
import estilos from "./LimiteMeta.module.css";
import {
  BLOCO_LIMITE,
  CLIPES_LIMITE,
  limiteBaixoLegivel,
  tituloLimite,
  type CasoLimite,
  type ClipeLimite,
  type PassoLimite,
} from "./verificacao";

const s = estilos as Classes<
  | "bloco"
  | "resumo"
  | "enquanto"
  | "pergunta"
  | "perguntaH"
  | "opcoes"
  | "opcao"
  | "naoSabe"
  | "antes"
  | "trilho"
  | "caso"
  | "play"
  | "passos"
  | "passo"
  | "passoNum"
  | "passoCorpo"
  | "passoTitulo"
  | "passoTexto"
  | "acoes"
  | "link"
  | "fechamento"
  | "dica"
  | "seta"
  | "janelaVeu"
  | "janela"
  | "janelaCab"
  | "janelaTitulo"
  | "janelaFechar"
  | "janelaVideo"
>;

/** Os ícones (lucide external-link, play e x). */
const IC_EXTERNO = "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6";
const IC_PLAY = "m6 3 14 9-14 9z";
const IC_FECHAR = "M18 6 6 18M6 6l12 12";
const IC_LAMPADA =
  "M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4";

const CASOS: readonly CasoLimite[] = ["nao_verificada", "verificada"];
/** A saída da janela do clipe (o mesmo tempo das keyframes de saída do CSS). */
const SAIDA_MS = 160;

const FOCAVEIS = 'button:not([disabled]), video[controls], [href], [tabindex]:not([tabindex="-1"])';

/**
 * O clipe grande, numa janela por cima da gaveta (portal no body): o título curto do passo no alto e
 * o vídeo na largura da janela, para a tela da Meta ficar legível. Toca sozinho, sem som e em loop;
 * com movimento reduzido, espera o play. As teclas não sobem para a Gaveta (no React elas subiriam
 * pelo portal): o Esc fecha só a janela e o Tab fica nela.
 */
function JanelaClipe({
  clipe,
  titulo,
  aoFechar,
}: {
  clipe: ClipeLimite;
  titulo: string;
  aoFechar: () => void;
}) {
  const idTitulo = useId();
  const caixa = useRef<HTMLDivElement>(null);
  const fechar = useRef<HTMLButtonElement>(null);
  const c = CLIPES_LIMITE[clipe];
  const parado = movimentoReduzido();
  // a saída anima (o véu some e a janela encolhe) e só então desmonta; com movimento reduzido, na hora.
  // O fim da animação desmonta; o tempo-limite garante a saída onde ela não dispara (jsdom, aba oculta).
  const [saindo, setSaindo] = useState(false);
  const fechou = useRef(false);
  const concluir = () => {
    if (fechou.current) return;
    fechou.current = true;
    aoFechar();
  };
  const sair = () => {
    if (parado) return concluir();
    setSaindo(true);
    window.setTimeout(concluir, SAIDA_MS + 80);
  };
  useEffect(() => {
    fechar.current?.focus();
  }, []);
  const tecla = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      sair();
      return;
    }
    if (e.key !== "Tab" || !caixa.current) return;
    const itens = Array.from(caixa.current.querySelectorAll<HTMLElement>(FOCAVEIS));
    if (!itens.length) return;
    const primeiro = itens[0]!;
    const ultimo = itens[itens.length - 1]!;
    if (e.shiftKey && document.activeElement === primeiro) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault();
      primeiro.focus();
    }
  };
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className={s.janelaVeu}
      data-identidade="subido"
      data-saindo={saindo || undefined}
      onClick={(e) => {
        e.stopPropagation();
        sair();
      }}
      onAnimationEnd={(e) => {
        if (saindo && e.target === e.currentTarget) concluir();
      }}
    >
      <div
        ref={caixa}
        className={s.janela}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        onKeyDown={tecla}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={s.janelaCab}>
          <p id={idTitulo} className={s.janelaTitulo}>
            {titulo}
          </p>
          <button
            ref={fechar}
            type="button"
            className={s.janelaFechar}
            aria-label="Fechar o vídeo"
            onClick={sair}
          >
            <Ic d={IC_FECHAR} tamanho="p" />
          </button>
        </div>
        <video
          className={s.janelaVideo}
          src={c.video}
          poster={c.cartaz}
          muted
          loop
          playsInline
          autoPlay={!parado}
          controls
          preload="auto"
          aria-label={c.descricao}
        />
      </div>
    </div>,
    document.body,
  );
}

/**
 * As ações de um passo, em texto (sem pílula): o atalho para a tela da Meta e o "Ver onde clicar",
 * que abre o clipe grande. `tituloClipe` é o título da janela ("Passo 1 · Inicie a verificação").
 */
function Acoes({ passo, tituloClipe }: { passo: PassoLimite; tituloClipe: string }) {
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  if (!passo.link && !passo.clipe) return null;
  const clipe = passo.clipe as ClipeLimite | undefined;
  return (
    <>
      <span className={s.acoes}>
        {passo.link ? (
          <a className={s.link} href={passo.link.href} target="_blank" rel="noopener noreferrer">
            {passo.link.rotulo}
            <Ic d={IC_EXTERNO} tamanho="p" />
            <span className={l.lgSr}> (abre em outra aba)</span>
          </a>
        ) : null}
        {clipe ? (
          <button
            ref={botao}
            type="button"
            className={s.link}
            aria-haspopup="dialog"
            onClick={() => setAberto(true)}
          >
            <Ic d={IC_PLAY} tamanho="p" className={s.play} />
            Ver onde clicar
          </button>
        ) : null}
      </span>
      {clipe && aberto ? (
        <JanelaClipe
          clipe={clipe}
          titulo={tituloClipe}
          aoFechar={() => {
            setAberto(false);
            botao.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}

/**
 * O limite da Meta que falta (o cliente comum, com 250), no alto da gaveta, sem caixa própria: o
 * limite de hoje contra o que a Meta exige, a pergunta do caso e os passos dele. A empresa
 * verificada e parada em 250 é um caso previsto pela Meta, por isso o bloco pergunta antes de
 * mostrar os passos (verificacao.ts).
 */
export function BlocoLimite({ valor }: { valor: string | undefined }) {
  const [caso, setCaso] = useState<CasoLimite | null>(null);
  const id = useId();
  const hoje = limiteBaixoLegivel(valor);
  const escolhido = caso ? BLOCO_LIMITE.casos[caso] : null;
  return (
    <section className={s.bloco} data-bloco="limite" aria-label={BLOCO_LIMITE.titulo}>
      <div>
        <p className={s.resumo}>
          {hoje ? (
            <>
              {BLOCO_LIMITE.exige} {BLOCO_LIMITE.hoje} <strong>{hoje}</strong>.
              <span className={l.lgSr}> {tituloLimite(valor)}.</span>
            </>
          ) : (
            `${tituloLimite(valor)}. ${BLOCO_LIMITE.exige}`
          )}
        </p>
        <p className={s.enquanto}>
          <Ic d={IC.ok} tamanho="p" />
          {BLOCO_LIMITE.enquanto}
        </p>
      </div>

      <fieldset className={s.pergunta}>
        <legend className={s.perguntaH}>{BLOCO_LIMITE.pergunta}</legend>
        <div className={s.opcoes} data-caso={caso ?? undefined}>
          <span className={s.trilho} aria-hidden="true" />
          {CASOS.map((k) => (
            <label key={k} className={s.opcao} data-marcada={caso === k || undefined}>
              <input
                type="radio"
                name={`${id}-caso`}
                value={k}
                checked={caso === k}
                onChange={() => setCaso(k)}
              />
              <span>{BLOCO_LIMITE.casos[k].opcao}</span>
            </label>
          ))}
        </div>
        <p className={s.naoSabe}>
          <span>{BLOCO_LIMITE.naoSabe.texto}</span>
          <Acoes passo={BLOCO_LIMITE.naoSabe} tituloClipe={BLOCO_LIMITE.naoSabe.titulo} />
        </p>
      </fieldset>

      {escolhido ? (
        // a chave pelo caso remonta o bloco: a entrada (e o escalonamento dos passos) toca de novo
        <div key={caso} className={s.caso} data-caso={caso}>
          <p className={s.antes}>{escolhido.intro}</p>
          <ol className={s.passos} role="list" aria-label="Passos para liberar">
            {escolhido.passos.map((p: PassoLimite, i) => (
              <li key={p.titulo} className={s.passo} style={{ "--i": i } as React.CSSProperties}>
                <span className={s.passoNum} aria-hidden="true">
                  {i + 1}
                </span>
                <div className={s.passoCorpo}>
                  <p className={s.passoTitulo}>{p.titulo}</p>
                  <p className={s.passoTexto}>{p.texto}</p>
                  <Acoes passo={p} tituloClipe={`Passo ${i + 1} · ${p.titulo}`} />
                </div>
              </li>
            ))}
          </ol>
          <p className={s.fechamento}>{BLOCO_LIMITE.fechamento}</p>
        </div>
      ) : null}

      <details className={s.dica}>
        <summary>
          <Ic d={IC_LAMPADA} tamanho="p" />
          {BLOCO_LIMITE.dica.resumo}
          <Ic d={IC.chevronDireita} tamanho="p" className={s.seta} />
        </summary>
        <p>{BLOCO_LIMITE.dica.texto}</p>
      </details>
    </section>
  );
}
