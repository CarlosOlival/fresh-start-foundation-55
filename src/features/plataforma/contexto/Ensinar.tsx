import { ArrowUp, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ChangeEvent, type KeyboardEvent, type RefObject } from "react";

import { NinaSimbolo } from "@/components/nina/NinaSimbolo";
import { movimentoReduzido } from "@/components/nina/VooNina";
import { Botao, BotaoIcone, cx } from "@/components/subido";

import { usePapel } from "../papel";
import { prenderTab } from "./Editor";
import { s } from "./ensinar-estilos";
import { useContexto } from "./loja";
import { TEXTO_TETO_ITENS, versaoAtual } from "./regras";
import { CAMPOS, GRUPOS, infoCampo, type Alvo, type ChaveCampo, type ErroContexto } from "./tipos";

// O balão "Ensinar algo novo" do Contexto 6 (.ctx-ens): o admin conta algo solto, a Ciranda descobre o
// campo pelas palavras (regras.rotear) e põe o texto no rascunho dele. A tela que monta posiciona o
// balão (sobre a peça, no mapa) pelo className e pelo style; aqui fica só o miolo e a ponta.
//
// O miolo tem três partes: o cabeçalho, o rolo (o apoio ou a conversa, que rola se faltar altura) e a
// caixa de escrever, que nunca encolhe. A caixa cresce com o texto só até o que sobra no contêiner que
// a tela dá ao balão (100cqh, no Ensinar.module.css), deixando o cabeçalho e duas linhas do apoio.

/**
 * Onde o "Ensinar" aparece: o balão acima da peça (com a ponta), o painel no alto do mapa (no
 * computador, quando o balão não cabe) ou a folha fixa sobre a barra de baixo (celular).
 */
export type ModoEnsinar = "balao" | "painel" | "folha";

/** O lugar do balão no mapa: da borda de cima do mapa até a peça, entre as colunas (em px). */
export interface VagaEnsinar {
  largura: number;
  altura: number;
}

/**
 * O menor lugar em que o balão cabe. Largura: o exemplo da caixa inteiro e o apoio em até 3 linhas.
 * Altura: o resto do balão (as margens, o cabeçalho, os vãos, a borda da caixa e 2 linhas do apoio:
 * 8,75rem = 140 px, o mesmo do Ensinar.module.css) mais a caixa com 2 linhas de texto (66,8 px).
 */
export const BALAO_MINIMO: Readonly<VagaEnsinar> = { largura: 320, altura: 207 };

/**
 * Balão, painel ou folha. Sem medida (no servidor, antes do layout ou num teste sem layout), fica o
 * balão, como sempre foi; a vaga não muda com o modo, então a escolha não oscila.
 */
export function modoEnsinar(estreita: boolean, vaga: VagaEnsinar | null): ModoEnsinar {
  if (estreita) return "folha";
  if (!vaga || (vaga.largura <= 0 && vaga.altura <= 0)) return "balao";
  return vaga.largura >= BALAO_MINIMO.largura && vaga.altura >= BALAO_MINIMO.altura ? "balao" : "painel";
}

/**
 * O painel da abertura: o cabeçalho, 2 linhas do apoio e a caixa com 1 linha (os 8,75rem do resto do
 * balão mais os 44 px da caixa vazia). Ao abrir com menos à vista, a área que rola anda só o que falta.
 * Também segura o topo do painel dentro do mapa.
 */
export const PAINEL_MINIMO = 184;

/**
 * O piso do painel aberto: o cabeçalho e a caixa inteiros, sem o apoio (as margens 26, o cabeçalho 44,
 * os vãos 20 e a caixa vazia 56). Com a janela, o mapa ou a rolagem, se a parte visível ficar menor, a
 * área que rola anda só o que falta: o campo e o enviar ficam à vista qualquer que seja o foco.
 */
export const PAINEL_PISO = 146;

/** A folga do painel até a borda da parte visível (embaixo, e em cima se o mapa começa fora dela). */
const PAINEL_FOLGA = 12;

/** Uma faixa vertical na janela, em px: o mapa ou a parte da tela que aparece na área que rola. */
export interface Faixa {
  topo: number;
  fundo: number;
}

/**
 * Onde fica o painel, em px a partir do alto do mapa: só na parte do mapa que aparece na área que
 * rola, porque o mapa tem altura mínima e pode passar do fundo da tela (a prévia baixa). A altura
 * nunca passa dessa parte (pode ser 0; o Mapa rola a área até o PAINEL_PISO). Sem medida (mapa sem
 * altura), null: o painel ocupa o mapa todo pelo CSS.
 */
export function painelNaVista(mapa: Faixa, vista: Faixa): { topo: number; altura: number } | null {
  const alturaMapa = mapa.fundo - mapa.topo;
  if (alturaMapa <= 0) return null;
  // o mapa começa acima da parte visível (a tela rolou): o painel desce até ela, sem sair do mapa
  const escondido = Math.max(0, vista.topo - mapa.topo);
  const topo = Math.round(Math.min(escondido > 0 ? escondido + PAINEL_FOLGA : 0, Math.max(0, alturaMapa - PAINEL_MINIMO)));
  const fundoVisivel = Math.min(alturaMapa, vista.fundo - mapa.topo - PAINEL_FOLGA);
  const altura = Math.round(Math.max(0, Math.min(alturaMapa - topo, fundoVisivel - topo)));
  return { topo, altura };
}

export interface PropsEnsinar {
  aberto: boolean;
  aoFechar(): void;
  /** O campo (ou o item novo) que recebeu o texto: a tela usa para o raio pela curva e o foco. */
  aoDescobrir(alvo: Alvo): void;
  /** O "Abrir <Campo>" do resultado leva à seção daquele alvo. */
  aoAbrirAlvo(alvo: Alvo): void;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  /** A ponta do balão, virada para a peça (no celular, a tela tira). */
  ponta?: boolean | undefined;
  /**
   * A folha do celular: diálogo modal, com o Tab preso dentro, como a folha da seção (Secao.tsx). O
   * mapa rola por baixo dela, e o Tab que saísse pararia em discos e linhas cobertos pela folha.
   */
  modal?: boolean | undefined;
  /** O tempo do "Lendo e procurando o campo certo…" (padrão 950 ms; 0 com movimento reduzido). */
  pensarMs?: number | undefined;
  /** O id de quem recebe o foco ao fechar; sem ele, volta para quem estava focado ao abrir. */
  devolverFocoPara?: string | undefined;
}

type Fase = "livre" | "pensando" | "feito" | "pergunta" | "escolher" | "ocupado" | "teto";

/** A pergunta livre nova ainda não salva: o "Ensinar" não a troca por outra (erro "ocupado" da loja). */
const TEXTO_OCUPADO = "Você já tem uma pergunta nova sem salvar. Abra, salve ou descarte antes.";

/**
 * Foca um elemento por id, se existir, sem a rolagem do foco (que pode pular a página no meio da
 * entrada do balão); depois só o traz à vista, o mínimo, se o rolo ou a página o deixaram cortado.
 */
function focarId(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

/** O que já recebe o foco pelo Tab dentro do rolo (e, focado, o traz à vista). */
const FOCAVEIS = "a[href], button, input, select, textarea";

/**
 * O rolo só entra na ordem do Tab quando rola de verdade e não tem nada focável dentro (o apoio
 * cortado): assim ele se lê pelas setas do teclado, e sem corte, ou com botões, ele não vira uma parada
 * a mais. `chave` muda quando muda o que está dentro.
 */
function useRola(chave: string): [RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [rola, setRola] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ler = () => setRola(el.scrollHeight > el.clientHeight + 1 && !el.querySelector(FOCAVEIS));
    ler();
    // o rolo encolhe quando a caixa cresce; o conteúdo muda de altura quando a largura muda
    const ro = new ResizeObserver(ler);
    ro.observe(el);
    for (const filho of Array.from(el.children)) ro.observe(filho);
    return () => ro.disconnect();
  }, [chave]);
  return [ref, rola];
}

export function Ensinar(props: PropsEnsinar) {
  const { papel } = usePapel();
  // só o admin ensina; o atendente nunca vê o balão
  if (!props.aberto || papel !== "admin") return null;
  return <Balao {...props} />;
}

function Balao({ aoFechar, aoDescobrir, aoAbrirAlvo, className, style, ponta = true, modal = false, pensarMs, devolverFocoPara }: PropsEnsinar) {
  const { estado, acoes } = useContexto();
  const [texto, setTexto] = useState("");
  const [fase, setFase] = useState<Fase>("livre");
  const [msg, setMsg] = useState("");
  const [destino, setDestino] = useState<ChaveCampo | null>(null);
  const [aviso, setAviso] = useState("");
  // o que o leitor de tela ouve: uma região viva que já existe desde a abertura do balão
  const [falado, setFalado] = useState("");
  // quem abriu o balão (o botão do cabeçalho ou a peça): recebe o foco de volta ao fechar
  const [quemAbriu] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vendo = estado.vendo;
  const atual = versaoAtual(estado).numero;
  const [roloRef, rola] = useRola(`${vendo ?? "atual"}|${fase}|${aviso ? 1 : 0}`);

  // ao abrir, o foco vai para a caixa (ou para o X, numa versão antiga)
  const primeiroFoco = useRef(vendo === null ? "ens-in" : "ens-fechar");
  useEffect(() => {
    const t = setTimeout(() => focarId(primeiroFoco.current), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const fechar = () => {
    const alvo = devolverFocoPara ? document.getElementById(devolverFocoPara) : quemAbriu;
    if (alvo?.isConnected) {
      alvo.focus({ preventScroll: true });
      // o piso do painel pode ter rolado a área: quem abriu volta à vista, abaixo da barra presa do
      // topo (o scroll-margin-top dele conta a barra)
      alvo.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    aoFechar();
  };

  const tecla = (ev: KeyboardEvent<HTMLElement>) => {
    // na folha do celular, do último focável o Tab volta ao 1º (e o contrário)
    if (modal && ev.key === "Tab") {
      prenderTab(ev, ev.currentTarget);
      return;
    }
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    fechar();
  };

  /** O texto foi para um campo ou virou pergunta livre nova: mostra o resultado e avisa a tela. */
  const concluir = (alvo: ChaveCampo | "livre") => {
    if (alvo === "livre") {
      setDestino(null);
      setFase("pergunta");
      setFalado("Virou uma pergunta livre nova. Escreva a resposta e salve.");
      aoDescobrir("livre-novo");
    } else {
      setDestino(alvo);
      setFase("feito");
      setFalado(`Coloquei em ${infoCampo(alvo).rotulo}. Falta salvar.`);
      aoDescobrir(alvo);
    }
    setTimeout(() => focarId("ens-abrir"), 0);
  };

  const recusado = (erro: ErroContexto) => {
    // já são 50 perguntas livres: a frase não vira a 51ª, e o balão diz por quê
    if (erro === "limite_itens") {
      setDestino(null);
      setFase("teto");
      setFalado(TEXTO_TETO_ITENS);
      setTimeout(() => focarId("ens-outra"), 0);
      return;
    }
    if (erro === "ocupado") {
      setDestino(null);
      setFase("ocupado");
      setFalado(TEXTO_OCUPADO);
      setTimeout(() => focarId("ens-abrir"), 0);
      return;
    }
    const t = erro === "versao_antiga" ? "Volte para a versão atual para ensinar algo novo." : "Não deu para guardar isso agora.";
    setFase("livre");
    setAviso(t);
    setFalado(t);
  };

  const descobrir = (t: string) => {
    timer.current = null;
    const r = acoes.ensinar(t);
    if (!r.ok) return recusado(r.erro);
    if (r.alvo === null) {
      setFase("escolher");
      setFalado("Não tenho certeza de onde isso entra. Em qual campo eu guardo?");
      setTimeout(() => focarId("ens-op-0"), 0);
      return;
    }
    concluir(r.alvo);
  };

  const enviar = () => {
    const t = texto.trim();
    if (!t || fase === "pensando") return;
    setMsg(t);
    setTexto("");
    setAviso("");
    const espera = pensarMs ?? (movimentoReduzido() ? 0 : 950);
    if (espera <= 0) {
      descobrir(t);
      return;
    }
    setFase("pensando");
    setFalado("Lendo e procurando o campo certo…");
    timer.current = setTimeout(() => descobrir(t), espera);
  };

  const escolher = (dest: ChaveCampo | "livre") => {
    const r = acoes.ensinarEm(dest, msg);
    if (!r.ok) return recusado(r.erro);
    concluir(dest);
  };

  const outra = () => {
    // do teto, a frase que não coube volta para a caixa: quem apagar uma pergunta não a escreve de novo
    if (fase === "teto") setTexto(msg);
    setFase("livre");
    setMsg("");
    setDestino(null);
    setFalado("");
    setTimeout(() => focarId("ens-in"), 0);
  };

  const mudar = (ev: ChangeEvent<HTMLTextAreaElement>) => {
    setTexto(ev.target.value);
    // a caixa cresce com o texto, até o máximo do CSS
    const el = ev.target;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  const teclaCaixa = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing) {
      ev.preventDefault();
      enviar();
    }
  };

  const rotulo = destino ? infoCampo(destino).rotulo : "";
  const grupo = destino ? (GRUPOS.find((g) => g.id === infoCampo(destino).grupo)?.nome ?? "") : "";

  return (
    <section
      id="ctx-ens"
      className={cx(s.ens, !ponta && s.semPonta, className)}
      style={style}
      role="dialog"
      aria-modal={modal ? "true" : "false"}
      aria-labelledby="ctx-ens-tit"
      data-fase={fase}
      onKeyDown={tecla}
    >
      <div className={s.miolo}>
        <header className={s.cab}>
          <h2 id="ctx-ens-tit" className={s.titulo}>
            {vendo === null ? "Ensinar algo novo" : "Versão antiga"}
          </h2>
          <BotaoIcone id="ens-fechar" rotulo="Fechar (Esc)" variante="suave" semDica icone={<X size={20} />} onClick={fechar} />
        </header>

        {/* o que rola se faltar altura: o apoio ou a conversa; a caixa fica fora, sempre inteira */}
        <div ref={roloRef} className={s.rolo} tabIndex={rola ? 0 : undefined}>
          {vendo !== null ? (
            <>
              <p className={s.apoio}>
                Você está vendo a versão {vendo}, só leitura. A Ciranda continua atendendo com a versão {atual}. Para ensinar algo
                novo, volte para a atual.
              </p>
              <div className={s.acoes}>
                <Botao variante="contorno" onClick={() => acoes.voltarParaAtual()}>
                  Voltar para a atual
                </Botao>
              </div>
            </>
          ) : (
            <>
              {fase === "livre" && (
                <p className={s.apoio}>Conte algo solto sobre a empresa. Eu descubro em qual campo entra e levo até lá.</p>
              )}

              {fase !== "livre" && msg && (
                <p className={s.eu}>
                  <span className={s.sr}>Você: </span>
                  {msg}
                </p>
              )}

              {fase === "pensando" && (
                <p className={s.ninaDiz}>
                  <NinaSimbolo estado="fala" digitando tamanho={20} decorativo />
                  <span>Lendo e procurando o campo certo…</span>
                </p>
              )}

              {fase === "feito" && destino && (
                <>
                  <p className={s.ninaDiz}>
                    <NinaSimbolo tamanho={20} decorativo />
                    <span>
                      Coloquei em {rotulo}. Falta salvar.
                      <span className={s.ninaMais}> Fica em {grupo}, marcado como não salvo, até você conferir.</span>
                    </span>
                  </p>
                  <div className={s.acoes}>
                    <Botao id="ens-abrir" onClick={() => aoAbrirAlvo(destino)}>
                      Abrir {rotulo}
                    </Botao>
                    <Botao variante="discreto" onClick={outra}>
                      Ensinar outra coisa
                    </Botao>
                  </div>
                </>
              )}

              {(fase === "pergunta" || fase === "ocupado") && (
                <>
                  <p className={s.ninaDiz}>
                    <NinaSimbolo tamanho={20} decorativo />
                    <span>{fase === "ocupado" ? TEXTO_OCUPADO : "Virou uma pergunta livre nova. Escreva a resposta e salve."}</span>
                  </p>
                  <div className={s.acoes}>
                    <Botao id="ens-abrir" onClick={() => aoAbrirAlvo("livre-novo")}>
                      Abrir a pergunta nova
                    </Botao>
                    <Botao variante="discreto" onClick={outra}>
                      Ensinar outra coisa
                    </Botao>
                  </div>
                </>
              )}

              {fase === "teto" && (
                <>
                  <p className={s.ninaDiz}>
                    <NinaSimbolo tamanho={20} decorativo />
                    <span>{TEXTO_TETO_ITENS}</span>
                  </p>
                  <div className={s.acoes}>
                    <Botao id="ens-outra" variante="discreto" onClick={outra}>
                      Ensinar outra coisa
                    </Botao>
                  </div>
                </>
              )}

              {fase === "escolher" && (
                <>
                  <p className={s.ninaDiz}>
                    <NinaSimbolo tamanho={20} decorativo />
                    <span>Não tenho certeza de onde isso entra. Em qual campo eu guardo?</span>
                  </p>
                  <div className={s.chips} role="group" aria-label="Escolher o campo">
                    {CAMPOS.map((c, k) => (
                      <button key={c.chave} type="button" id={`ens-op-${k}`} className={s.chip} data-opcao={c.chave} onClick={() => escolher(c.chave)}>
                        {c.rotulo}
                      </button>
                    ))}
                    <button type="button" id={`ens-op-${CAMPOS.length}`} className={s.chip} data-opcao="livre" onClick={() => escolher("livre")}>
                      Pergunta livre
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {vendo === null && fase === "livre" && (
          <>
            <div className={s.caixa}>
              <label htmlFor="ens-in" className={s.sr}>
                O que a Ciranda precisa saber
              </label>
              <textarea
                id="ens-in"
                className={s.entrada}
                rows={1}
                value={texto}
                onChange={mudar}
                onKeyDown={teclaCaixa}
                placeholder="Ex.: Abrimos aos sábados"
              />
              <button type="button" className={s.enviar} aria-label="Mandar para a Ciranda" disabled={!texto.trim()} onClick={enviar}>
                <ArrowUp size={20} aria-hidden="true" />
              </button>
            </div>
            {aviso && <p className={s.aviso}>{aviso}</p>}
          </>
        )}
      </div>
      <p className={s.sr} aria-live="polite">
        {falado}
      </p>
    </section>
  );
}
