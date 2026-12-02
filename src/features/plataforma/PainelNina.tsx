import { useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowRight, ArrowUp, ChevronLeft, Minus, X } from "lucide-react";

import { Botao } from "@/components/subido";
import { cx, type Classes } from "@/components/subido/cx";
import { NinaSimbolo } from "@/components/nina/NinaSimbolo";

import type { AreaId } from "./areas";
import { IndicadorModoTesteCheia } from "./IndicadorModoTeste";
import type { SugestaoPainel } from "./consultora/sugestoes";
import { MAX_PERGUNTA } from "./consultora/instrucoes";
import estilos from "./PainelNina.module.css";

const s = estilos as Classes<
  | "np"
  | "abrindo"
  | "fechando"
  | "dentro"
  | "cab"
  | "cabTexto"
  | "voltar"
  | "min"
  | "fechar"
  | "botaoIcone"
  | "rolo"
  | "lista"
  | "boas"
  | "olho"
  | "saudacao"
  | "corpo2"
  | "msg"
  | "turno"
  | "eu"
  | "ninaMsg"
  | "autor"
  | "texto"
  | "acao"
  | "pontos"
  | "base"
  | "chips"
  | "chip"
  | "sr"
  | "compositor"
  | "entrada"
  | "enviar"
  | "restantes"
  | "aviso"
>;

export type FasePainel = "fechado" | "abrindo" | "aberto" | "fechando";

/** Um botão de tela de uma resposta da Ciranda ("Abrir o Dashboard"). */
export interface AcaoPainel {
  area: AreaId;
  botao: string;
}

export interface MensagemPainel {
  id: number;
  de: "eu" | "nina";
  texto: string;
  /** Os botões que abrem as telas (no máximo 2). */
  acoes?: AcaoPainel[];
}

/** A conversa por texto livre (a Ciranda consultora, spec, seção 8). */
export interface ConsultoraPainel {
  /** O campo de texto aparece: há chave e vaga no dia. */
  disponivel: boolean;
  /** Quantas perguntas ainda dá para fazer hoje (a linha só aparece com 10 ou menos). */
  restantes: number | null;
  /** Uma linha discreta quando não dá para conversar por texto (o atendente sem a IA). */
  aviso: string | null;
}

export const ID_PAINEL = "nina-painel";
export const ID_CAMPO = "np-campo";
export const idAtalho = (i: number) => `np-atalho-${i}`;
/** O botão "Abrir o …" da resposta da Ciranda: o foco vai para o 1º quando a resposta de um atalho chega. */
export const idAcao = (idMensagem: number, i = 0) => (i === 0 ? `np-acao-${idMensagem}` : `np-acao-${idMensagem}-${i}`);

/** A linha das perguntas restantes, só a partir de 10 (decisão 17). */
export const LIMITE_RESTANTES = 10;

export function textoRestantes(n: number | null): string | null {
  if (n === null || n > LIMITE_RESTANTES || n < 0) return null;
  if (n === 0) return "Por hoje acabaram as perguntas.";
  return n === 1 ? "Hoje ainda dá para fazer 1 pergunta." : `Hoje ainda dá para fazer ${n} perguntas.`;
}

interface Props {
  fase: Exclude<FasePainel, "fechado">;
  /** No celular o painel cobre a tela: vira modal de verdade (Tab preso dentro). */
  telaCheia: boolean;
  mensagens: readonly MensagemPainel[];
  digitando: boolean;
  falando: boolean;
  sugestoes: readonly SugestaoPainel[];
  consultora: ConsultoraPainel;
  primeiroNome: string;
  empresa: string | null;
  aoSugestao: (sugestao: Extract<SugestaoPainel, { tipo: "resposta" }>) => void;
  aoPerguntar: (texto: string) => void;
  aoAbrirArea: (area: AreaId) => void;
  aoMinimizar: () => void;
  aoFechar: () => void;
}

/** Enter envia; Shift+Enter quebra a linha; o Enter que confirma um acento (IME) não envia. */
function ehEnviar(ev: KeyboardEvent<HTMLTextAreaElement>): boolean {
  return ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing && ev.nativeEvent.keyCode !== 229;
}

/**
 * "Fale com a Ciranda": a mesma linguagem do chat do onboarding (E4). As sugestões por regra respondem
 * sem IA; com a consultora, o campo de texto manda a pergunta livre (spec, seção 8).
 */
export function PainelNina({
  fase,
  telaCheia,
  mensagens,
  digitando,
  falando,
  sugestoes,
  consultora,
  primeiroNome,
  empresa,
  aoSugestao,
  aoPerguntar,
  aoAbrirArea,
  aoMinimizar,
  aoFechar,
}: Props) {
  const [rascunho, setRascunho] = useState("");

  const tecla = (ev: KeyboardEvent<HTMLElement>) => {
    if (ev.key === "Escape" && !ev.defaultPrevented) {
      ev.preventDefault();
      aoMinimizar();
      return;
    }
    if (ev.key !== "Tab" || !telaCheia) return;
    const painel = ev.currentTarget;
    const focaveis = Array.from(
      painel.querySelectorAll<HTMLElement>("button, [href], textarea, [tabindex='0']"),
    ).filter((el) => !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0);
    if (!focaveis.length) return;
    const primeiro = focaveis[0]!;
    const ultimo = focaveis[focaveis.length - 1]!;
    if (ev.shiftKey && (document.activeElement === primeiro || document.activeElement === painel)) {
      ev.preventDefault();
      ultimo.focus();
    } else if (!ev.shiftKey && document.activeElement === ultimo) {
      ev.preventDefault();
      primeiro.focus();
    }
  };

  const enviar = () => {
    const texto = rascunho.trim();
    if (!texto || falando || !consultora.disponivel) return;
    setRascunho("");
    aoPerguntar(texto.slice(0, MAX_PERGUNTA));
  };
  const aoSubmeter = (ev: FormEvent) => {
    ev.preventDefault();
    enviar();
  };

  const olho = empresa ? `${empresa} · sua vendedora no WhatsApp` : "Sua vendedora no WhatsApp";
  const saudacao = primeiroNome ? `Oi, ${primeiroNome}. Em que posso te ajudar?` : "Oi. Em que posso te ajudar?";
  const convite = consultora.disponivel
    ? "Pergunte sobre o atendimento, ou escolha uma das opções abaixo."
    : "Escolha uma das opções abaixo e eu te levo para a área certa da plataforma.";
  const ultimo = mensagens.length ? mensagens[mensagens.length - 1]!.de : null;
  const restantes = consultora.disponivel ? textoRestantes(consultora.restantes) : null;

  let anterior: MensagemPainel["de"] | null = null;
  const itens = mensagens.map((m) => {
    const novoTurno = anterior === null || anterior !== m.de;
    anterior = m.de;
    return { m, novoTurno };
  });

  return (
    <section
      id={ID_PAINEL}
      className={cx(s.np, fase === "abrindo" && s.abrindo, fase === "fechando" && s.fechando)}
      role="dialog"
      aria-modal={telaCheia || undefined}
      aria-labelledby="np-titulo"
      tabIndex={-1}
      onKeyDown={tecla}
    >
      <div className={s.dentro}>
        <header className={s.cab}>
          <button type="button" className={cx(s.botaoIcone, s.voltar)} onClick={aoMinimizar} aria-label="Voltar para a plataforma">
            <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <NinaSimbolo decorativo tamanho={40} estado={digitando ? "fala" : "acordada"} digitando={digitando} />
          <div className={s.cabTexto}>
            <h2 id="np-titulo">Fale com a Ciranda</h2>
            <p>{digitando ? "digitando…" : consultora.disponivel ? "Online" : "Online · atalhos para as áreas"}</p>
            {/* no celular o painel é a tela cheia e cobre o topo: o indicador do modo teste (S5) */}
            <IndicadorModoTesteCheia />
          </div>
          <button type="button" className={cx(s.botaoIcone, s.min)} onClick={aoMinimizar} aria-label="Minimizar a conversa (Esc)">
            <Minus size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button type="button" className={cx(s.botaoIcone, s.fechar)} onClick={aoFechar} aria-label="Fechar o chat">
            <X size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>
        <div className={s.rolo}>
          <div className={s.lista} role="log" aria-live="polite" aria-label="Conversa com a Ciranda">
            <div className={s.boas}>
              <p className={s.olho}>{olho}</p>
              <h3 className={s.saudacao}>{saudacao}</h3>
              <p className={s.corpo2}>{convite}</p>
            </div>
            {itens.map(({ m, novoTurno }) => (
              <div key={m.id} className={cx(s.msg, m.de === "eu" ? s.eu : s.ninaMsg, novoTurno && s.turno)}>
                {m.de === "nina" && novoTurno ? (
                  <p className={s.autor}>
                    <NinaSimbolo decorativo tamanho={20} />
                    <span>Ciranda</span>
                  </p>
                ) : null}
                <p className={s.texto}>
                  <span className={s.sr}>{m.de === "eu" ? "Você: " : "Ciranda: "}</span>
                  {m.texto}
                </p>
                {m.acoes?.length ? (
                  <div className={s.acao}>
                    {m.acoes.map((a, i) => (
                      <Botao
                        key={a.area}
                        variante="contorno"
                        iconeDepois={<ArrowRight size={16} strokeWidth={2} />}
                        id={idAcao(m.id, i)}
                        onClick={() => aoAbrirArea(a.area)}
                      >
                        {a.botao}
                      </Botao>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
            {digitando ? (
              <div className={cx(s.msg, s.ninaMsg, (ultimo === null || ultimo === "eu") && s.turno)}>
                <span className={s.pontos} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className={s.sr}>A Ciranda está digitando</span>
              </div>
            ) : null}
          </div>
        </div>
        <div className={s.base}>
          {!falando ? (
            <div className={s.chips} role="group" aria-label="Sugestões">
              {sugestoes.map((sug, i) => (
                <button
                  key={sug.id}
                  id={idAtalho(i)}
                  type="button"
                  className={s.chip}
                  onClick={() => {
                    if (sug.tipo === "pergunta") {
                      // a pergunta pronta vai para o campo, sem enviar: a pessoa completa e manda
                      setRascunho(sug.texto);
                      document.getElementById(ID_CAMPO)?.focus({ preventScroll: true });
                      return;
                    }
                    // as sugestões saem da tela enquanto a Ciranda responde: o foco espera no painel, e não no
                    // body, até ir para o botão "Abrir o …" da resposta
                    document.getElementById(ID_PAINEL)?.focus({ preventScroll: true });
                    aoSugestao(sug);
                  }}
                >
                  {sug.rotulo}
                </button>
              ))}
            </div>
          ) : null}
          {!consultora.disponivel && consultora.aviso ? <p className={s.aviso}>{consultora.aviso}</p> : null}
          {restantes ? (
            <p className={s.restantes} role="status">
              {restantes}
            </p>
          ) : null}
          {consultora.disponivel ? (
            <form className={s.compositor} onSubmit={aoSubmeter} data-varias-linhas={rascunho.includes("\n") || undefined}>
              <label htmlFor={ID_CAMPO} className={s.sr}>
                Pergunte sobre o atendimento. Enter envia; Shift e Enter quebram a linha.
              </label>
              <textarea
                id={ID_CAMPO}
                className={s.entrada}
                rows={1}
                maxLength={MAX_PERGUNTA}
                placeholder="Pergunte sobre o atendimento"
                value={rascunho}
                onChange={(ev) => setRascunho(ev.target.value)}
                onKeyDown={(ev) => {
                  if (!ehEnviar(ev)) return;
                  ev.preventDefault();
                  enviar();
                }}
              />
              <button type="submit" className={s.enviar} disabled={falando || !rascunho.trim()} aria-label="Enviar a pergunta">
                <ArrowUp size={20} strokeWidth={2} aria-hidden="true" />
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </section>
  );
}
