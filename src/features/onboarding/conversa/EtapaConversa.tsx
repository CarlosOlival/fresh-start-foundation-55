import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { ArrowRight, ArrowUp, Info, Mic, Pencil, Square } from "lucide-react";

import { AreaTexto, Aviso, Botao, Chip, Giro } from "@/components/subido";
import { type Classes } from "@/components/subido/cx";
import { NinaSimbolo } from "@/components/nina/NinaSimbolo";
import { medirNina, movimentoReduzido, rolarAteEMedir, useVooNina } from "@/components/nina/VooNina";

import {
  transcreveAudio,
  useDadosOnboarding,
  type RespostasGravadas,
} from "@/features/plataforma/dados/onboarding";
import { podeGravarAudio } from "@/lib/audio";
import { enterEnvia, telaDeToque, useTelaDeToque } from "@/lib/teclado";
import type { Erro } from "@/features/plataforma/dados/tipos";

import type { PropsEtapa } from "../Onboarding";
import { cortarLetras } from "@/features/plataforma/dados/tipos";

import { LIMITE_RESPOSTA_CONTEXTO, lerEstadoOnboarding, useOnboarding, type Respostas } from "../estado";
import { useNinaNoPalco } from "../palco";
import { ROTEIRO, TOTAL_PERGUNTAS, type CampoContexto } from "../roteiro";
import {
  contarPreenchidas,
  falasDepoisDaResposta,
  proximaPendente,
  retomarConversa,
  type Fala,
  type Mensagem,
} from "./historico";
import {
  juntarDitado,
  minutosSegundos,
  textoErroDitado,
  useDitado,
  type FimDitado,
} from "./ditado";
import { focarDepois, useTemporizadores } from "./temporizadores";
import {
  aplicarSugestao,
  emUmaLinha,
  inicioDaEdicao,
  inicioDaSelecao,
  normalizarResposta,
  paragrafos,
  sugestaoAtiva,
  type EdicaoCaixa,
} from "./texto";
import estilos from "./Conversa.module.css";

const s = estilos as Classes<
  | "pagina"
  | "sr"
  | "grade"
  | "painel"
  | "cab"
  | "avatar"
  | "id"
  | "estado"
  | "contador"
  | "rolo"
  | "lista"
  | "msg"
  | "bolha"
  | "texto"
  | "resumo"
  | "resumoCab"
  | "resumoLista"
  | "resumoLinha"
  | "resumoBotao"
  | "resumoRotulo"
  | "resumoValor"
  | "resumoIcone"
  | "editor"
  | "editorAcoes"
  | "pontos"
  | "base"
  | "montar"
  | "modoTeste"
  | "modoTesteCaixa"
  | "modoTesteTexto"
  | "modoTesteTitulo"
  | "modoTesteDica"
  | "ajuda"
  | "compositor"
  | "entrada"
  | "enviar"
  | "dica"
  | "sugestoes"
  | "sugestoesCab"
  | "chips"
  | "avisoSugestao"
  | "microfone"
  | "ditado"
  | "ditadoPonto"
  | "ditadoTexto"
  | "ditadoTempo"
  | "ditadoDica"
  | "saber"
  | "saberTopo"
  | "saberConta"
  | "barra"
  | "saberUltimo"
  | "meta"
  | "saberUltimoValor"
  | "saberLista"
  | "saberLinha"
  | "passo"
  | "saberRotulo"
  | "saberValor"
  | "saberVazio"
>;

export const ID_AVATAR_CHAT = "chat-avatar";
export const ID_PAINEL_CHAT = "chat-painel";
export const ID_ENTRADA_CHAT = "chat-entrada";
export const ID_DICA_CHAT = "chat-entrada-dica";
export const ID_SUGESTOES_CHAT = "chat-sugestoes";
export const ID_BOTAO_MONTAR = "btn-montar";
/** O "Começar em modo teste" do fim da conversa (spec, seção 12). */
export const ID_MODO_TESTE = "t4-modo-teste";
const ID_MODO_TESTE_TITULO = "t4-modo-teste-titulo";
const ID_MODO_TESTE_DICA = "t4-modo-teste-dica";
export const ROTULO_MODO_TESTE = "Começar em modo teste";
export const DICA_MODO_TESTE =
  "A Ciranda não responde ninguém até você incluir os números de teste na Configuração.";
export const ID_MICROFONE_CHAT = "chat-microfone";

/** Tempos do F: mira 60 ms, voo até o avatar 860 ms, abertura do chat 660 ms, recolhimento 520 ms. */
export const TEMPOS_CONVERSA = { mira: 60, voo: 860, abre: 660, fecha: 520 } as const;

/** espera: o símbolo voa até o avatar · abrindo: o chat abre dele · fechando: recolhe antes do preparo. */
type FaseChat = "espera" | "abrindo" | "aberto" | "fechando";

const ERRO_VAZIO = "Escreva uma resposta. A Ciranda precisa dela para atender.";

/** A sugestão não entra quando, junto com o texto da pessoa, passaria do limite da resposta. */
export const AVISO_SUGESTAO_NAO_CABE =
  "A sugestão não cabe: com ela, a resposta passaria de 2.000 letras.";

/** O texto falado chegou depois que a pessoa passou para outra pergunta: ele não entra na caixa. */
export const AVISO_DITADO_OUTRA_PERGUNTA =
  "A resposta falada era da pergunta anterior e não entrou na caixa. Grave de novo, se quiser.";
/** O texto falado não coube inteiro na caixa: entrou o começo, até a última palavra que cabe. */
export const AVISO_DITADO_CORTADO =
  "O áudio não coube inteiro: a resposta tem até 2.000 letras. Entrou só o começo; confira antes de enviar.";
/** A caixa já está no limite: nada do texto falado entra. */
export const AVISO_DITADO_NAO_CABE =
  "O texto do áudio não cabe: a resposta já está no limite de 2.000 letras.";

/**
 * O mesmo limite de `estado.ts` (LIMITE_RESPOSTA) e do banco (contexto_salvar, 2.000 letras por
 * campo, decisão 11): o campo não aceita mais do que o banco guarda.
 */
export const LIMITE_RESPOSTA_CHAT = LIMITE_RESPOSTA_CONTEXTO;

/**
 * No computador, Enter envia e Shift+Enter quebra a linha. No toque, o Enter do teclado da tela quebra
 * a linha (lá não há Shift) e quem envia é o botão. O Enter da composição de acentos nunca envia.
 */
function enterEnviaAqui(ev: KeyboardEvent<HTMLTextAreaElement>): boolean {
  return enterEnvia(ev) && !telaDeToque();
}

/** O navegador cresce a caixa sozinho (field-sizing: content); sem isso, a altura vem do scrollHeight. */
function cresceSozinho(): boolean {
  return typeof CSS !== "undefined" && !!CSS.supports?.("field-sizing", "content");
}

/** O texto de cada recusa do contexto_salvar no "Pode montar". */
export function textoErroMontar(erro: Erro): string {
  switch (erro) {
    case "limite_tamanho":
      return "Uma das respostas passou de 2.000 letras. Encurte e tente de novo.";
    case "contexto_mudou":
      return "Outra pessoa da equipe mudou o Contexto agora há pouco. Recarregue a página para ver o que mudou e monte de novo.";
    case "sem_acesso":
    case "nao_encontrado":
      return "Sua conta não pode montar o Contexto. Só o admin da empresa faz esta etapa.";
    default:
      return "Não conseguimos guardar agora. Confira a sua internet e tente de novo.";
  }
}

/** A linha do resumo (botão) e a caixa de texto que entra no lugar dela ao clicar (decisão 3b). */
export const idLinhaResumo = (campo: CampoContexto) => `resumo-${campo}`;
export const idEditorResumo = (campo: CampoContexto) => `resumo-${campo}-editor`;

/** Posição do avatar dentro do painel: o centro do círculo que abre e fecha o chat. */
function origemNoPainel(): string | null {
  const a = medirNina(ID_AVATAR_CHAT);
  const painel = typeof document !== "undefined" ? document.getElementById(ID_PAINEL_CHAT) : null;
  if (!a || !painel) return null;
  const r = painel.getBoundingClientRect();
  return `${Math.round(a.x - r.left)}px ${Math.round(a.y - r.top)}px`;
}

export function EtapaConversa({ avancar }: PropsEtapa) {
  const voo = useVooNina();
  const vooRef = useRef(voo);
  vooRef.current = voo;
  const { estado, responder: gravar, definirRascunho, definirRespostas, confirmarContexto, definirModoTeste } =
    useOnboarding();
  const dados = useDadosOnboarding();
  const respostas = estado.conversa.respostas;
  // "Pode montar" grava o Contexto no banco antes de a Ciranda partir (contexto_salvar, origem onboarding)
  const [gravando, setGravando] = useState(false);
  const [erroMontar, setErroMontar] = useState<string | null>(null);
  const t = useTemporizadores();
  useNinaNoPalco(true);

  const [chat, setChat] = useState<FaseChat>(() => (voo.ativo ? "espera" : "aberto"));
  const [origem, setOrigem] = useState("40px 36px");
  const [msgs, setMsgs] = useState<Mensagem[]>([]);
  const [q, setQ] = useState(0);
  const [falando, setFalando] = useState(false);
  const [digitando, setDigitando] = useState(false);
  const [fim, setFim] = useState(false);
  const [ultimo, setUltimo] = useState<CampoContexto | null>(null);
  const [rascunho, setRascunho] = useState("");
  // a caixa passou de uma linha: a pílula vira cartão e o botão fica embaixo
  const [variasLinhas, setVariasLinhas] = useState(false);
  const campo = useRef<HTMLTextAreaElement>(null);
  const toque = useTelaDeToque();
  // cada clique numa sugestão pede o foco na caixa, com o cursor no fim (mesmo se o texto não mudou)
  const [pedidoCursor, setPedidoCursor] = useState(0);
  const [avisoSugestao, setAvisoSugestao] = useState<string | null>(null);
  // O texto que o próprio chip pôs na caixa. Só ele é trocado ou tirado por outro clique: o mesmo
  // texto digitado ou colado pela pessoa é dela. Sai ao enviar e assim que uma edição da pessoa
  // alcança a linha dele (digitar, colar, recortar, apagar, desfazer); editar só depois dela, no
  // complemento, mantém o chip.
  const [inserida, setInserida] = useState<string | null>(null);
  // a seleção logo antes de cada edição (beforeinput): colar o mesmo texto por cima não muda o
  // começo, mas é a pessoa reescrevendo a linha da sugestão
  const edicao = useRef<EdicaoCaixa | null>(null);
  // Composição de acentos (IME) em andamento: o botão não envia. No Chromium, com o mousedown do
  // botão cancelado, o clique chega antes do compositionend, com o texto ainda por confirmar.
  const compondo = useRef(false);
  // edição no chat: a linha do resumo que virou caixa de texto, o texto dela e o erro (campo vazio)
  const [editando, setEditando] = useState<CampoContexto | null>(null);
  const [textoEdicao, setTextoEdicao] = useState("");
  const [erroEdicao, setErroEdicao] = useState<string | null>(null);
  const seq = useRef(0);

  // falar do F: cada fala espera um pouco, mostra "digitando" pelo tamanho do texto e entra.
  const falar = useCallback(
    (lista: Fala[], aoTerminar: () => void) => {
      const k = movimentoReduzido() ? 0.35 : 1;
      setFalando(true);
      let tempo = 0;
      lista.forEach((item, i) => {
        const tamanho = typeof item === "string" ? item.length : 140;
        tempo += Math.round((i === 0 ? 420 : 260) * k);
        t.depois(() => setDigitando(true), tempo);
        tempo += Math.round(Math.min(1500, 420 + tamanho * 13) * k);
        t.depois(() => {
          seq.current += 1;
          const m: Mensagem =
            typeof item === "string"
              ? { id: seq.current, de: "nina", texto: item }
              : { id: seq.current, de: "resumo", texto: "" };
          setDigitando(false);
          setMsgs((atual) => [...atual, m]);
        }, tempo);
      });
      t.depois(() => {
        setFalando(false);
        aoTerminar();
      }, tempo + 40);
    },
    [t],
  );

  // O rascunho da caixa vai para o estado (a aba e a cópia do navegador) só depois de a conversa
  // retomar: antes disso a caixa ainda está vazia e apagaria o rascunho guardado.
  const retomou = useRef(false);

  // entrarConversa do F: retoma das respostas gravadas (ou abre com a INTRO) e a Ciranda segue falando.
  // O texto que ficou na caixa sem enviar volta para ela, se ainda for da pergunta da vez.
  const entrarConversa = useCallback(() => {
    const { respostas: gravadas, rascunho: guardado } = lerEstadoOnboarding().conversa;
    const r = retomarConversa(gravadas);
    seq.current = r.mensagens.length;
    setMsgs(r.mensagens);
    setQ(r.q);
    setFim(r.fim);
    setUltimo(r.ultimo);
    if (guardado && !r.fim && ROTEIRO[r.q]?.campo === guardado.campo) setRascunho(guardado.texto);
    retomou.current = true;
    if (r.falar.length) falar(r.falar, () => {});
  }, [falar]);

  // cada mudança na caixa fica guardada como rascunho da pergunta da vez (o envio o tira)
  useEffect(() => {
    if (!retomou.current || fim) return;
    const pergunta = ROTEIRO[q];
    if (pergunta) definirRascunho(pergunta.campo, rascunho);
  }, [rascunho, q, fim, definirRascunho]);

  // voarParaChat do F: o símbolo em trânsito pousa no avatar e o chat abre a partir dele.
  useEffect(() => {
    if (!vooRef.current.ativo) {
      entrarConversa();
      if (movimentoReduzido()) focarDepois(t, ID_ENTRADA_CHAT);
      return;
    }
    const rodada = t.geracao();
    t.depois(() => {
      void (async () => {
        // mede só depois de trazer o avatar para a vista e a rolagem parar (decisão 5b)
        const alvo = await rolarAteEMedir(ID_AVATAR_CHAT);
        if (t.geracao() !== rodada) return;
        if (!alvo) {
          vooRef.current.soltar();
          setChat("aberto");
          entrarConversa();
          return;
        }
        const o = origemNoPainel();
        if (o) setOrigem(o);
        await vooRef.current.voar(alvo, { duracaoMs: TEMPOS_CONVERSA.voo, estado: "acordada" });
        if (t.geracao() !== rodada) return;
        vooRef.current.soltar();
        setChat("abrindo");
        t.depois(() => {
          setChat("aberto");
          entrarConversa();
          focarDepois(t, ID_ENTRADA_CHAT);
        }, TEMPOS_CONVERSA.abre);
      })();
    }, TEMPOS_CONVERSA.mira);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const podeResponder = !falando && !fim && q < TOTAL_PERGUNTAS && chat === "aberto";

  // A caixa cresce com o texto até 5 linhas e depois rola por dentro (o CSS: field-sizing e
  // max-height). Onde não há field-sizing, a altura sai do scrollHeight. Tudo antes de pintar: sem piscar.
  useLayoutEffect(() => {
    const el = campo.current;
    if (!el) return;
    const medir = () => {
      if (!cresceSozinho()) {
        el.style.height = "auto";
        el.style.height = el.scrollHeight ? `${el.scrollHeight}px` : "";
      }
      const umaLinha = parseFloat(getComputedStyle(el).minHeight) || 0;
      setVariasLinhas(umaLinha > 0 && el.scrollHeight > umaLinha + 1);
    };
    medir();
    // a largura muda (janela, celular girado) e o texto quebra em outro ponto
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, [rascunho, fim]);

  useEffect(() => {
    const el = campo.current;
    if (!el) return;
    // A decisão sai no próprio beforeinput: ele dispara mesmo quando o valor final fica igual (colar
    // por cima o mesmo texto), e aí não há onChange.
    const antes = (ev: Event) => {
      const tipo = (ev as InputEvent).inputType ?? "";
      const atual = { inicio: el.selectionStart, fim: el.selectionEnd, tipo };
      edicao.current = atual;
      const inicio = inicioDaSelecao(atual);
      setInserida((chip) => (chip && inicio < chip.length ? null : chip));
    };
    // Soltar um texto arrastado: o ponto de entrada vem do mouse, não da seleção. Por garantia, o
    // texto do chip passa a ser da pessoa (o pior caso é o chip desmarcado, nunca apagar).
    const soltar = () => setInserida(null);
    el.addEventListener("beforeinput", antes);
    el.addEventListener("drop", soltar);
    return () => {
      el.removeEventListener("beforeinput", antes);
      el.removeEventListener("drop", soltar);
    };
  }, [fim]);

  // depois do clique numa sugestão (e da altura nova): foco na caixa, cursor e rolagem no fim do texto
  useLayoutEffect(() => {
    const el = campo.current;
    if (!pedidoCursor || !el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollTop = el.scrollHeight;
  }, [pedidoCursor]);

  // As sugestões (só no tom e no horário) aparecem para a pergunta da vez, quando dá para responder.
  // O clique põe o texto na caixa e não envia: a pessoa completa e envia.
  const sugestoes = podeResponder ? ROTEIRO[q]?.sugestoes : undefined;
  // A sugestão ativa (troca, desmarcar e aria-pressed): a que o chip inseriu, desta pergunta, e
  // que ainda abre a caixa com o texto exato, mesmo com o complemento da pessoa embaixo.
  const daPergunta = !!inserida && !!sugestoes?.some((x) => x.texto === inserida);
  const ativa = daPergunta ? sugestaoAtiva(rascunho, [inserida!]) : null;
  const escolherSugestao = (texto: string) => {
    if (!sugestoes) return;
    const novo = aplicarSugestao(rascunho, texto, ativa ? [ativa] : []);
    // nunca corta o que a pessoa escreveu: se não cabe junto, a caixa fica como está, com o aviso
    if (Array.from(novo).length > LIMITE_RESPOSTA_CHAT) {
      setAvisoSugestao(AVISO_SUGESTAO_NAO_CABE);
      return;
    }
    setAvisoSugestao(null);
    setRascunho(novo);
    // clicar na ativa a desmarca; qualquer outro clique deixa a nova como a inserida pelo chip
    setInserida(ativa === texto ? null : texto);
    setPedidoCursor((n) => n + 1);
  };

  // ---------- a resposta falada (o microfone da caixa) ----------
  // O microfone só aparece com uma chave que transcreve (a da escuta ou a da voz, ou o cérebro da
  // OpenAI ou da OpenRouter) e num navegador que grava. O navegador se confere depois de montar: o
  // servidor não o conhece, e a 1ª pintura fica igual nos dois (sem erro de hidratação).
  const [navegadorGrava, setNavegadorGrava] = useState(false);
  useEffect(() => setNavegadorGrava(podeGravarAudio()), []);
  const comMicrofone =
    navegadorGrava && !!dados.transcreverResposta && transcreveAudio(dados.gravado.dados);
  // o aviso do microfone (erro, ou o texto que não entrou) e o que o leitor de tela ouve a cada fase
  const [avisoMic, setAvisoMic] = useState<{ tom: "erro" | "info"; texto: string } | null>(null);
  const [anuncioMic, setAnuncioMic] = useState("");
  // o resultado chega depois de uma espera: ele lê a caixa, a pergunta e a sugestão de agora
  const rascunhoRef = useRef(rascunho);
  rascunhoRef.current = rascunho;
  const qRef = useRef(q);
  qRef.current = q;
  const ativaRef = useRef(ativa);
  ativaRef.current = ativa;

  const aoTerminarDitado = (fim: FimDitado) => {
    setAnuncioMic("");
    // só a pergunta que iniciou a gravação recebe o texto: se a pessoa já passou dela, nada entra
    if (fim.chave !== qRef.current) {
      setAvisoMic({ tom: "info", texto: AVISO_DITADO_OUTRA_PERGUNTA });
      return;
    }
    if (!fim.ok) {
      setAvisoMic({ tom: "erro", texto: textoErroDitado(fim.erro) });
      // sem chave (ou sem acesso), o caminho é escrever: o foco vai para a caixa
      if (fim.erro === "sem_chave" || fim.erro === "chave_recusada" || fim.erro === "sem_acesso") {
        focarDepois(t, ID_ENTRADA_CHAT);
      }
      return;
    }
    const atual = rascunhoRef.current;
    const j = juntarDitado(atual, fim.texto, LIMITE_RESPOSTA_CHAT, {
      // a caixa só com a sugestão do chip: o texto falado entra embaixo, como complemento, e o chip fica
      novaLinha: !!ativaRef.current && atual.replace(/\r\n?/g, "\n").trimEnd() === ativaRef.current,
    });
    if (j.situacao === "nao_coube") {
      setAvisoMic({ tom: "info", texto: AVISO_DITADO_NAO_CABE });
      return;
    }
    rascunhoRef.current = j.texto;
    setRascunho(j.texto);
    setAvisoSugestao(null);
    setAvisoMic(j.situacao === "cortado" ? { tom: "info", texto: AVISO_DITADO_CORTADO } : null);
    if (j.situacao === "inteiro")
      setAnuncioMic("O texto do áudio entrou no fim da caixa. Confira e envie.");
    // foco na caixa, com o cursor no fim do texto (sem enviar)
    setPedidoCursor((n) => n + 1);
  };

  const ditado = useDitado({
    chave: q,
    transcrever: dados.transcreverResposta,
    aoTerminar: aoTerminarDitado,
  });
  const gravandoMic = ditado.fase === "pedindo" || ditado.fase === "gravando";

  useEffect(() => {
    if (ditado.fase === "pedindo") setAnuncioMic("Pedindo o microfone.");
    else if (ditado.fase === "gravando")
      setAnuncioMic("Gravando. Para terminar, aperte Responder falando de novo. Esc cancela.");
    else if (ditado.fase === "transcrevendo") setAnuncioMic("Transcrevendo o áudio.");
  }, [ditado.fase]);

  /** Cancelar (o botão ou o Esc): solta o microfone e descarta o áudio. */
  const cancelarDitado = () => {
    const antes = typeof document !== "undefined" ? document.activeElement : null;
    ditado.cancelar();
    setAnuncioMic("Gravação cancelada.");
    // o foco que estava no Cancelar (que some) volta para o microfone
    if (antes !== campo.current && antes?.id !== ID_MICROFONE_CHAT) {
      focarDepois(t, comMicrofone ? ID_MICROFONE_CHAT : ID_ENTRADA_CHAT);
    }
  };
  const cancelarDitadoRef = useRef(cancelarDitado);
  cancelarDitadoRef.current = cancelarDitado;

  // Esc cancela em qualquer fase, com o foco onde estiver (na caixa, no microfone, no Cancelar)
  const ditadoAtivo = ditado.fase !== "parado";
  useEffect(() => {
    if (!ditadoAtivo) return;
    const tecla = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.isComposing || ev.defaultPrevented) return;
      ev.preventDefault();
      cancelarDitadoRef.current();
    };
    document.addEventListener("keydown", tecla);
    return () => document.removeEventListener("keydown", tecla);
  }, [ditadoAtivo]);

  /** O botão do microfone: começa; gravando, para e transcreve; pedindo, desiste. */
  // Só grava quando dá para responder (como o enviar): com a Ciranda falando, no resumo depois da
  // última resposta ou no fim, a caixa some ou não aceita resposta, e o microfone não pode ficar ligado.
  const micParado = ditado.fase === "parado" && !podeResponder;
  const cancelarSemResposta = ditado.cancelar;
  useEffect(() => {
    if (!podeResponder && ditadoAtivo) cancelarSemResposta();
  }, [podeResponder, ditadoAtivo, cancelarSemResposta]);

  const tocarMicrofone = () => {
    if (ditado.fase === "parado") {
      if (!podeResponder) return;
      setAvisoMic(null);
      ditado.iniciar();
    } else if (ditado.fase === "pedindo") cancelarDitado();
    else if (ditado.fase === "gravando") ditado.parar();
    // transcrevendo: o botão fica ocupado (o Cancelar desiste)
  };

  const responder = (texto: string) => {
    // só CRLF e as pontas: as quebras que a pessoa pôs chegam ao Contexto (e ao prompt da Ciranda)
    const tx = cortarLetras(normalizarResposta(texto), LIMITE_RESPOSTA_CHAT);
    const pergunta = ROTEIRO[q];
    if (!tx || !podeResponder || !pergunta) return;
    seq.current += 1;
    const minha: Mensagem = { id: seq.current, de: "eu", texto: tx };
    setMsgs((atual) => [...atual, minha]);
    gravar(pergunta.campo, tx);
    const novas: Respostas = { ...lerEstadoOnboarding().conversa.respostas, [pergunta.campo]: tx };
    const proxima = proximaPendente(novas);
    setRascunho("");
    setAvisoSugestao(null);
    setAvisoMic(null);
    setInserida(null);
    setUltimo(pergunta.campo);
    setQ(proxima);
    const terminou = proxima >= TOTAL_PERGUNTAS;
    falar(
      falasDepoisDaResposta(q, tx, novas),
      terminou
        ? () => {
            setFim(true);
            focarDepois(t, ID_BOTAO_MONTAR);
          }
        : () => {},
    );
  };

  const teclaChat = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
    if (enterEnviaAqui(ev)) {
      ev.preventDefault();
      responder(rascunho);
    }
  };

  // 3b: clicar numa linha do resumo troca a linha por uma caixa de texto, no próprio chat
  const abrirEdicao = (campo: CampoContexto, erro: string | null = null) => {
    if (!fim || chat !== "aberto") return;
    setEditando(campo);
    setTextoEdicao(lerEstadoOnboarding().conversa.respostas[campo] ?? "");
    setErroEdicao(erro);
    focarDepois(t, idEditorResumo(campo), true);
  };

  const fecharEdicao = (campo: CampoContexto) => {
    setEditando(null);
    setErroEdicao(null);
    focarDepois(t, idLinhaResumo(campo));
  };

  const salvarEdicao = () => {
    if (!editando) return;
    const valor = cortarLetras(normalizarResposta(textoEdicao), LIMITE_RESPOSTA_CHAT);
    if (!valor) {
      // campo vazio não salva: a caixa continua aberta, com o erro
      setErroEdicao(ERRO_VAZIO);
      return;
    }
    gravar(editando, valor);
    setUltimo(editando);
    fecharEdicao(editando);
  };

  // a mesma regra do Enter da caixa da conversa: no toque, o Enter quebra a linha e quem salva é o botão
  const teclaEdicao = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!editando) return;
    if (enterEnviaAqui(ev)) {
      ev.preventDefault();
      salvarEdicao();
    } else if (ev.key === "Escape" && !ev.nativeEvent.isComposing) {
      ev.preventDefault();
      fecharEdicao(editando);
    }
  };

  // montar do F: confirma o Contexto, o chat se recolhe no avatar e a Ciranda parte, carregando, para o preparo.
  const saindo = useRef(false);
  const montar = async () => {
    if (!fim || chat === "fechando" || saindo.current) return;
    let atuais = lerEstadoOnboarding().conversa.respostas;
    if (editando) {
      // uma linha ainda aberta em edição vale como Salvar: o texto digitado não se perde
      const valor = cortarLetras(normalizarResposta(textoEdicao), LIMITE_RESPOSTA_CHAT);
      if (!valor) {
        setErroEdicao(ERRO_VAZIO);
        focarDepois(t, idEditorResumo(editando), true);
        return;
      }
      gravar(editando, valor);
      setUltimo(editando);
      atuais = { ...atuais, [editando]: valor };
    }
    const vazios = ROTEIRO.filter((p) => !atuais[p.campo]?.trim()).map((p) => p.campo);
    if (vazios.length) {
      // não deveria acontecer (vazio não salva), mas, se faltar algo, a linha abre no chat com o erro
      abrirEdicao(vazios[0]!, ERRO_VAZIO);
      return;
    }
    saindo.current = true;
    setEditando(null);
    setErroEdicao(null);
    setErroMontar(null);
    const limpas = {} as RespostasGravadas;
    for (const p of ROTEIRO) limpas[p.campo] = normalizarResposta(atuais[p.campo]!);
    definirRespostas(limpas satisfies Respostas);
    // grava antes de seguir: sem o Contexto no banco, a Ciranda não teria o que usar
    setGravando(true);
    const r = await dados.salvarContexto(limpas);
    setGravando(false);
    if (!r.ok) {
      saindo.current = false;
      setErroMontar(textoErroMontar(r.erro));
      focarDepois(t, ID_BOTAO_MONTAR);
      return;
    }
    confirmarContexto();
    t.limpar();
    if (movimentoReduzido()) {
      avancar();
      return;
    }
    const rodada = t.geracao();
    // traz o avatar para a vista e espera a rolagem parar antes de medir (decisão 5b)
    await rolarAteEMedir(ID_AVATAR_CHAT);
    if (t.geracao() !== rodada) return;
    const o = origemNoPainel();
    if (o) setOrigem(o);
    setChat("fechando");
    t.depois(() => {
      // mede de novo na hora de pousar: se algo rolou durante o recolhimento, o ponto não fica velho
      const avatar = medirNina(ID_AVATAR_CHAT);
      if (avatar) vooRef.current.pousar(avatar, "carregando");
      avancar();
    }, TEMPOS_CONVERSA.fecha);
  };

  /* ---------- valores da tela (renderVals do F) ---------- */

  const ultimaMsg = msgs.length ? msgs[msgs.length - 1]!.de : null;
  const preenchidas = contarPreenchidas(respostas);
  const ultimoValor = ultimo ? respostas[ultimo] : "";
  const ultimaPergunta = ultimo ? ROTEIRO.find((p) => p.campo === ultimo) : undefined;
  // Como no WhatsApp: as mensagens seguidas do mesmo autor formam um grupo, e só o primeiro
  // balão do grupo tem a pontinha (data-turno). O resumo conta como fala da Ciranda.
  let anterior: Mensagem["de"] | null = null;
  const mensagens = msgs.map((m) => {
    const daNina = m.de !== "eu";
    const novoTurno = anterior === null || (anterior === "eu") !== (m.de === "eu");
    anterior = m.de;
    return { ...m, daNina, novoTurno };
  });

  return (
    <section className={s.pagina} data-identidade="subido" data-etapa="conversa" aria-labelledby="t4-titulo">
      <h1 id="t4-titulo" className={s.sr} tabIndex={-1}>
        Conversa com a Ciranda
      </h1>
      <div className={s.grade}>
        {/* O painel vem antes do chat no DOM: no celular ele fica em cima, e a ordem do Tab segue a
            da tela. No largo, o CSS o põe à direita. */}
        <aside
          className={s.saber}
          aria-labelledby="saber-titulo"
          data-oculto={chat !== "aberto" || undefined}
        >
          {/* Só leitura (decisão 3c): a edição é no chat, nas linhas do resumo. No fim, o painel
              não ganha campos nem botões, então não cresce. */}
          <div className={s.saberTopo}>
            <h2 id="saber-titulo">O que eu já sei</h2>
            <span className={s.saberConta}>
              {preenchidas} de {TOTAL_PERGUNTAS}
            </span>
          </div>
          <div className={s.barra} aria-hidden="true">
            <span style={{ transform: `scaleX(${(preenchidas / TOTAL_PERGUNTAS).toFixed(4)})` }} />
          </div>
          <div className={s.saberUltimo}>
            <span className={s.meta}>
              {ultimoValor && ultimaPergunta ? `Acabei de aprender · ${ultimaPergunta.rotulo}` : "Ainda não aprendi nada"}
            </span>
            {/* no painel, a resposta de várias linhas vira uma frase corrida (o resumo guarda os parágrafos) */}
            <span className={s.saberUltimoValor}>
              {ultimoValor ? emUmaLinha(ultimoValor) : "O que você responder aparece aqui."}
            </span>
          </div>
          <ol id="saber-lista" className={s.saberLista}>
            {ROTEIRO.map((p, i) => {
              const valor = respostas[p.campo] ?? "";
              const cheia = !!valor.trim();
              const atual = !cheia && i === q && !falando && !fim;
              const situacao = cheia ? "cheia" : atual ? "atual" : "vazia";
              return (
                <li
                  key={p.campo}
                  className={s.saberLinha}
                  data-situacao={situacao}
                  data-nova={(cheia && p.campo === ultimo) || undefined}
                >
                  <span className={s.passo} aria-hidden="true">
                    <span>{i + 1}</span>
                    <svg viewBox="0 0 24 24">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  </span>
                  <span className={s.saberRotulo}>{p.rotulo}</span>
                  {cheia ? (
                    // a key troca com o valor: a linha pisca de novo quando uma edição no chat a muda
                    <span key={valor} className={s.saberValor}>
                      {emUmaLinha(valor)}
                    </span>
                  ) : (
                    <span className={s.saberVazio}>{atual ? "Perguntando agora…" : "Ainda não sei"}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </aside>

        <div
          id={ID_PAINEL_CHAT}
          className={s.painel}
          data-chat={chat}
          style={{ "--o": origem } as CSSProperties}
        >
          <header className={s.cab} data-fim={fim || undefined}>
            <span id={ID_AVATAR_CHAT} className={s.avatar} data-oculto={chat === "espera" || undefined} aria-hidden="true">
              <NinaSimbolo decorativo tamanho={40} estado={digitando ? "fala" : "acordada"} digitando={digitando} />
            </span>
            <div className={s.id}>
              <h2>Ciranda</h2>
              <p className={s.estado} data-ativo={digitando || undefined}>
                {digitando ? "digitando…" : fim ? "pronta para montar" : "online"}
              </p>
            </div>
            <span className={s.contador}>
              {q >= TOTAL_PERGUNTAS ? "Conversa completa" : `Pergunta ${q + 1} de ${TOTAL_PERGUNTAS}`}
            </span>
          </header>

          {/* A conversa rola por dentro: com o foco nela, o teclado rola o histórico (sem isso, quem
              não usa mouse não alcança as mensagens de cima quando não há botão no meio). */}
          <div className={s.rolo} tabIndex={0} role="region" aria-label="Histórico da conversa">
            <div className={s.lista} role="log" aria-live="polite" aria-label="Conversa com a Ciranda">
              {mensagens.map((m) => (
                <div key={m.id} className={s.msg} data-de={m.de} data-turno={m.novoTurno || undefined}>
                  {m.de === "resumo" ? (
                    <div className={s.bolha} data-resumo="">
                      <div className={s.resumo}>
                        <p className={s.resumoCab}>Meu jeito de trabalhar</p>
                        <ul className={s.resumoLista}>
                          {ROTEIRO.map((p) => {
                            // o resumo guarda os parágrafos da resposta, sem as linhas vazias repetidas
                            const resposta = respostas[p.campo];
                            const valor = resposta ? paragrafos(resposta) : "Ainda não sei";
                            if (editando === p.campo) {
                              return (
                                <li key={p.campo} className={s.resumoLinha} data-editando="">
                                  <div className={s.editor}>
                                    <AreaTexto
                                      id={idEditorResumo(p.campo)}
                                      rotulo={p.rotulo}
                                      linhas={2}
                                      value={textoEdicao}
                                      erro={erroEdicao ?? undefined}
                                      onChange={(ev) => {
                                        setTextoEdicao(cortarLetras(ev.target.value, LIMITE_RESPOSTA_CHAT));
                                        if (erroEdicao && ev.target.value.trim()) setErroEdicao(null);
                                      }}
                                      onKeyDown={teclaEdicao}
                                    />
                                    <div className={s.editorAcoes}>
                                      <Botao variante="discreto" onClick={() => fecharEdicao(p.campo)}>
                                        Cancelar
                                      </Botao>
                                      <Botao onClick={salvarEdicao}>Salvar</Botao>
                                    </div>
                                  </div>
                                </li>
                              );
                            }
                            return (
                              <li key={p.campo} className={s.resumoLinha}>
                                <button
                                  type="button"
                                  id={idLinhaResumo(p.campo)}
                                  className={s.resumoBotao}
                                  disabled={!fim || chat !== "aberto"}
                                  onClick={() => abrirEdicao(p.campo)}
                                >
                                  <span className={s.sr}>Alterar </span>
                                  <span className={s.resumoRotulo}>{p.rotulo}</span>
                                  <span className={s.resumoValor}>{valor}</span>
                                  <Pencil className={s.resumoIcone} size={14} strokeWidth={2} aria-hidden="true" />
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    </div>
                  ) : (
                    <p className={`${s.bolha} ${s.texto}`}>
                      <span className={s.sr}>{m.daNina ? "Ciranda: " : "Você: "}</span>
                      {m.texto}
                    </p>
                  )}
                </div>
              ))}
              {digitando && (
                <div
                  className={s.msg}
                  data-de="nina"
                  data-turno={ultimaMsg === null || ultimaMsg === "eu" || undefined}
                >
                  <div className={s.bolha} data-digitando="">
                    <span className={s.pontos} aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span className={s.sr}>A Ciranda está digitando</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className={s.base}>
            {/* o que o leitor de tela ouve a cada fase do microfone (o erro vem no Aviso, que é alert);
                só com o microfone na tela, montada antes da 1ª gravação */}
            {!fim && (comMicrofone || ditadoAtivo) ? (
              <p role="status" className={s.sr}>
                {anuncioMic}
              </p>
            ) : null}
            {fim ? (
              <div className={s.montar}>
                {erroMontar ? (
                  <Aviso tom="erro" titulo="Não deu para montar" compacto>
                    {erroMontar}
                  </Aviso>
                ) : null}
                {/* o "Começar em modo teste" (spec, seção 12): desmarcado por padrão;
                    marcado, o fim do onboarding liga o modo teste antes de concluir. A linha toda
                    marca (o rótulo); o nome é só o título, e a dica é a descrição */}
                <label className={s.modoTeste} htmlFor={ID_MODO_TESTE}>
                  <input
                    id={ID_MODO_TESTE}
                    className={s.modoTesteCaixa}
                    type="checkbox"
                    checked={estado.modoTeste}
                    disabled={chat === "fechando" || gravando}
                    aria-labelledby={ID_MODO_TESTE_TITULO}
                    aria-describedby={ID_MODO_TESTE_DICA}
                    onChange={(ev) => definirModoTeste(ev.target.checked)}
                  />
                  <span className={s.modoTesteTexto}>
                    <span id={ID_MODO_TESTE_TITULO} className={s.modoTesteTitulo}>
                      {ROTULO_MODO_TESTE}
                    </span>
                    <span id={ID_MODO_TESTE_DICA} className={s.modoTesteDica}>
                      {DICA_MODO_TESTE}
                    </span>
                  </span>
                </label>
                <Botao
                  id={ID_BOTAO_MONTAR}
                  tamanho="grande"
                  largo
                  onClick={() => void montar()}
                  disabled={chat === "fechando"}
                  carregando={gravando}
                  iconeDepois={<ArrowRight size={18} strokeWidth={2} />}
                >
                  {gravando ? "Guardando…" : erroMontar ? "Tentar de novo" : "Pode montar"}
                </Botao>
                <p className={s.ajuda}>Dá para ajustar qualquer resposta depois, em Contexto.</p>
              </div>
            ) : (
              <>
                {sugestoes?.length ? (
                  <div className={s.sugestoes}>
                    {/* O aviso de que a sugestão não cabe entra no lugar da linha de explicação, que
                        continua para o leitor de tela (é o rótulo do grupo): a altura não muda, e no
                        celular a caixa não é espremida para fora do painel. */}
                    <div>
                      <p
                        id={ID_SUGESTOES_CHAT}
                        className={avisoSugestao ? s.sr : s.sugestoesCab}
                      >
                        Sugestões de instrução para a Ciranda — dá para editar antes de enviar.
                      </p>
                      {/* região viva sempre na tela (vazia sem aviso): o leitor de tela anuncia quando muda */}
                      <p role="status" className={s.avisoSugestao}>
                        {avisoSugestao ? (
                          <>
                            <Info size={14} strokeWidth={2} aria-hidden="true" />
                            {avisoSugestao}
                          </>
                        ) : null}
                      </p>
                    </div>
                    {/* O clique (ou toque) não tira o foco da caixa, como no botão de enviar: o teclado
                        do celular não fecha e reabre. Pelo teclado, o foco volta para a caixa. */}
                    <div
                      role="group"
                      aria-labelledby={ID_SUGESTOES_CHAT}
                      className={s.chips}
                      onMouseDown={(ev) => {
                        if ((ev.target as HTMLElement).closest("button")) ev.preventDefault();
                      }}
                    >
                      {sugestoes.map((x) => (
                        <Chip
                          key={x.rotulo}
                          rotulo={x.rotulo}
                          selecionado={ativa === x.texto}
                          aoClicar={() => escolherSugestao(x.texto)}
                        />
                      ))}
                    </div>
                  </div>
                ) : null}
                {ditadoAtivo ? (
                  <div className={s.ditado} data-fase={ditado.fase}>
                    {ditado.fase === "gravando" ? (
                      <span className={s.ditadoPonto} aria-hidden="true" />
                    ) : (
                      <Giro tamanho={16} />
                    )}
                    <span className={s.ditadoTexto}>
                      {ditado.fase === "pedindo" ? (
                        "Liberando o microfone…"
                      ) : ditado.fase === "gravando" ? (
                        <>
                          Gravando{" "}
                          <span className={s.ditadoTempo}>{minutosSegundos(ditado.segundos)}</span>
                        </>
                      ) : (
                        "Transcrevendo o áudio…"
                      )}
                    </span>
                    {/* a dica do teclado só no computador; o leitor de tela já ouviu no anúncio */}
                    {ditado.fase === "gravando" && !toque ? (
                      <span className={s.ditadoDica} aria-hidden="true">
                        Aperte o microfone para terminar · Esc cancela
                      </span>
                    ) : null}
                    <Botao
                      variante="discreto"
                      tamanho="compacto"
                      aria-keyshortcuts="Escape"
                      onClick={cancelarDitado}
                    >
                      Cancelar
                    </Botao>
                  </div>
                ) : avisoMic ? (
                  <Aviso tom={avisoMic.tom} compacto aoFechar={() => setAvisoMic(null)}>
                    {avisoMic.texto}
                  </Aviso>
                ) : null}
                <div className={s.compositor} data-varias-linhas={variasLinhas || undefined}>
                  <label htmlFor={ID_ENTRADA_CHAT} className={s.sr}>
                    Sua resposta para a Ciranda
                  </label>
                  {/* Várias linhas, como em qualquer chat: o texto quebra sozinho e a caixa cresce, e o
                      começo de uma resposta longa continua à vista. */}
                  <textarea
                    ref={campo}
                    id={ID_ENTRADA_CHAT}
                    className={s.entrada}
                    rows={1}
                    value={rascunho}
                    onChange={(ev) => {
                      const valor = ev.target.value;
                      // a edição alcançou a linha da sugestão (ou o começo deixou de ser ela): o
                      // texto passa a ser da pessoa
                      if (
                        inserida &&
                        (inicioDaEdicao(rascunho, valor, edicao.current) < inserida.length ||
                          sugestaoAtiva(valor, [inserida]) !== inserida)
                      ) {
                        setInserida(null);
                      }
                      edicao.current = null;
                      setRascunho(valor);
                      setAvisoSugestao(null);
                    }}
                    onKeyDown={teclaChat}
                    onCompositionStart={() => (compondo.current = true)}
                    onCompositionEnd={() => (compondo.current = false)}
                    placeholder={falando ? "A Ciranda está escrevendo…" : "Escreva sua resposta"}
                    maxLength={LIMITE_RESPOSTA_CHAT}
                    autoComplete="off"
                    aria-describedby={toque ? undefined : ID_DICA_CHAT}
                  />
                  {comMicrofone || ditadoAtivo ? (
                    <button
                      type="button"
                      id={ID_MICROFONE_CHAT}
                      className={s.microfone}
                      aria-label="Responder falando"
                      aria-pressed={gravandoMic}
                      // transcrevendo, o botão fica ocupado, mas com o foco (disabled o jogaria fora)
                      aria-busy={ditado.fase === "transcrevendo" || undefined}
                      aria-disabled={ditado.fase === "transcrevendo" || micParado || undefined}
                      onClick={tocarMicrofone}
                    >
                      {ditado.fase === "transcrevendo" ? (
                        <Giro tamanho={18} />
                      ) : gravandoMic ? (
                        <Square size={16} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                      ) : (
                        <Mic size={20} strokeWidth={2} aria-hidden="true" />
                      )}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={s.enviar}
                    aria-label="Enviar resposta"
                    disabled={!podeResponder || !rascunho.trim()}
                    // O clique ou toque não tira o foco do campo (o teclado do celular continua aberto)...
                    onMouseDown={(ev) => ev.preventDefault()}
                    onClick={() => {
                      if (compondo.current) return;
                      responder(rascunho);
                      // ...e quem chegou ao botão pelo Tab volta ao campo: o botão fica desabilitado.
                      document.getElementById(ID_ENTRADA_CHAT)?.focus({ preventScroll: true });
                    }}
                  >
                    <ArrowUp size={20} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
                {/* a dica do teclado só no computador: no toque, o Enter quebra a linha e o botão envia */}
                {!toque && (
                  <p id={ID_DICA_CHAT} className={s.dica}>
                    Enter envia · Shift + Enter quebra a linha
                  </p>
                )}
              </>
            )}
          </div>
        </div>

      </div>
    </section>
  );
}
