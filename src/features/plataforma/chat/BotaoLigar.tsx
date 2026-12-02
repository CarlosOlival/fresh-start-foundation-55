import {
  CircleAlert,
  CircleDashed,
  Clock,
  ExternalLink,
  Headset,
  Phone,
  PhoneCall,
  ShieldQuestion,
  Smartphone,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as EventoTecla,
} from "react";

import { AncoraBotao, AreaTexto, Botao, Giro } from "@/components/subido";
import type { Classes } from "@/components/subido/cx";

import { focaveisDe } from "../comum/focaveis";
import {
  devolverFoco,
  entrarNaPilha,
  noTopo,
  pilhaVazia,
  type CamadaModal,
} from "../comum/pilhaModal";
import { useAgentesParaLigar, useLigarSaida } from "../dados/ligarSaida";
import { SeloUso } from "../ligacoes/pecas";
import estilos from "./BotaoLigar.module.css";
import {
  MAX_OBJETIVO_LIGACAO,
  MAX_TEXTO_PEDIDO,
  TEXTO_DESATUALIZADO,
  TEXTO_ESCOLHIDO_SAIU,
  TEXTO_INDISPONIVEL,
  agenteEscolhido,
  agentePadrao,
  erroTextoPedido,
  linkWhatsApp,
  objetivoDoPedido,
  objetivoPassou,
  podeRepetir,
  tamanhoObjetivo,
  textoDoPainel,
  tamanhoTextoPedido,
  textoFalhaSaida,
  textoLigando,
} from "./ligar";

const s = estilos as Classes<
  | "lgrRaiz"
  | "lgrBotao"
  | "lgrBotaoTexto"
  | "lgrVeu"
  | "lgrPainel"
  | "lgrTopo"
  | "lgrAlca"
  | "lgrTopoLinha"
  | "lgrH"
  | "lgrFechar"
  | "lgrModo"
  | "lgrSeg"
  | "lgrSr"
  | "lgrNota"
  | "lgrCorpo"
  | "lgrEstado"
  | "lgrEstadoIcone"
  | "lgrEstadoTexto"
  | "lgrEstadoH"
  | "lgrTexto"
  | "lgrDetalhe"
  | "lgrCitacao"
  | "lgrGrupo"
  | "lgrLegenda"
  | "lgrOpcoes"
  | "lgrOpcao"
  | "lgrOpcaoTexto"
  | "lgrOpcaoNome"
  | "lgrOpcaoLinha"
  | "lgrOpcaoMotivo"
  | "lgrDica"
  | "lgrConta"
  | "lgrFalha"
  | "lgrPe"
  | "lgrPeAcoes"
  | "lgrLendo"
  | "lgrEu"
  | "lgrEuLista"
  | "lgrPedido"
>;

interface Props {
  conversaId: string;
  /** O nome do lead ("Ligar para Juliana"). */
  nome: string;
  /** O telefone do lead (só dígitos, como no banco); nulo quando o contato só tem o BSUID. */
  telefone: string | null;
  /** O toast da tela. */
  aoAvisar: (texto: string) => void;
  /**
   * O modo teste ligado e o contato fora da lista (spec, seção 5): nem a ligação
   * nem o pedido de permissão saem. O botão fica desabilitado, com o aviso; o clique só avisa.
   */
  foraDoTeste?: boolean | undefined;
}

/** O aviso do Ligar para quem está fora do modo teste (o mesmo texto do servidor). */
export const AVISO_LIGAR_FORA_DO_TESTE = "Modo teste: este contato não está na lista. Inclua-o no teste para ligar.";

type Modo = "agente" | "eu";

/** Abaixo disto a janela é a folha do celular, com o véu (BotaoLigar.module.css): aí ela é modal. */
const FOLHA = "(max-width: 599px)";

function consultaFolha(): MediaQueryList | null {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(FOLHA)
      : null;
  } catch {
    return null;
  }
}

function assinarFolha(avisar: () => void): () => void {
  const mq = consultaFolha();
  if (!mq) return () => {};
  if (typeof mq.addEventListener === "function") mq.addEventListener("change", avisar);
  else mq.addListener(avisar);
  return () => {
    if (typeof mq.removeEventListener === "function") mq.removeEventListener("change", avisar);
    else mq.removeListener(avisar);
  };
}

/** A janela é a folha do celular? Fora do navegador, não. */
function useFolha(): boolean {
  return useSyncExternalStore(
    assinarFolha,
    () => !!consultaFolha()?.matches,
    () => false,
  );
}

/**
 * O botão "Ligar" da conversa (spec, seção 6, e spec).
 * Só aparece com as ligações ativas, para todo membro (ligar não tira a conversa de ninguém). A
 * janela abre ao clicar: no computador, presa ao botão; no celular, uma folha que sobe de baixo.
 * - No alto, o título ("Ligar para {nome}"), o Fechar e o "Como ligar" em dois segmentos.
 * - Com um agente: primeiro o estado da permissão, de relance (pode ligar, falta pedir, aguardando o
 *   lead, ou por que não dá agora), depois a lista de `agentesParaLigar` (os Ativos primeiro; o
 *   indisponível desabilitado, com o motivo; o desatualizado com um aviso) e o objetivo opcional (até
 *   500 caracteres, aparado). A ação (Ligar agora ou Pedir permissão) fica no pé, sempre à vista.
 *   A permissão e os agentes só são lidos com a janela aberta; aguardando o lead, relê a cada 10 s.
 * - Pelo meu WhatsApp: o link `wa.me` do telefone do lead, numa aba nova. Não passa pela Ciranda nem
 *   pelo servidor; sem o telefone, a opção fica desabilitada.
 * Ligar fecha a janela e avisa com o nome do agente. Esc, o Fechar e o clique fora fecham.
 * O foco (revisão do Sol, PR #30): no celular a folha é modal, como a Gaveta (o Tab fica dentro dela,
 * a página por trás não rola e fica inert, fora do Tab e da árvore acessível). As duas dividem a pilha
 * dos modais (comum/pilhaModal.ts): com a Ficha aberta por baixo, a folha fica no topo, e fechá-la
 * devolve o foco e o Esc à Ficha, com a rolagem travada até o último modal fechar. O foco que estava na
 * janela e caiu no body porque o botão que o tinha sumiu (o do pedido depois de pedir, a ação depois de
 * uma falha, o "Consultar de novo" ao reler) vai para o estado (o que já seguiu para outro lugar, como
 * o Fechar, fica lá); ao fechar por qualquer caminho, o foco que estava na janela volta para o botão Ligar.
 * A permissão é do número do lead: se o telefone muda com a janela aberta, a lida não vale mais (a
 * ação some até a releitura), e a resposta de uma ação que saiu antes da troca é descartada, mesmo que
 * o telefone tenha voltado ao de antes (a geração do useLigarSaida).
 * Depois de uma ação que falhou, o estado lido é de antes dela (o `desatualizado` do useLigarSaida): a
 * janela mostra "Conferindo…" no lugar dele e não oferece ação até a releitura certa, com o alerta da
 * ação no pé. Se a releitura também falha, o alerta fica, e o estado oferece "Consultar de novo".
 * O agente padrão só é marcado na primeira abertura (na conversa), sem nada marcado. Depois, a janela
 * nunca troca o agente sozinha: se o marcado sumir ou ficar indisponível ao reler, o "Ligar agora"
 * fica desabilitado e a janela pede para escolher outro. A recusa `agente_indisponivel` relê a lista.
 * O pedido de permissão (spec, seção 6; decisão de 24/11/2026): dentro das 24 h,
 * a "Mensagem do pedido" parte do texto padrão e se ajusta só para este lead (até 1.024 caracteres,
 * aparado; o "Voltar ao texto padrão" desfaz). Fora delas, a janela mostra o texto do modelo aprovado
 * pela Meta, sem edição, com o custo (opção A). O texto ajustado fica até o pedido sair, a janela
 * fechar ou a conversa mudar; a falha do pedido não o apaga. O "Pedir" leva a via que a janela mostrou
 * (se a janela de 24 h mudou no meio, o servidor recusa e a janela relê).
 */
export function BotaoLigar({ conversaId, nome, telefone, aoAvisar, foraDoTeste = false }: Props) {
  const [aberto, setAberto] = useState(false);
  const [modo, setModo] = useState<Modo>("agente");
  // undefined = o padrão ainda não foi marcado; null = nada marcado
  const [marcado, setMarcado] = useState<string | null | undefined>(undefined);
  const [objetivo, setObjetivo] = useState("");
  // o texto do pedido ajustado para este lead (null = o que o servidor mandou)
  const [textoLead, setTextoLead] = useState<string | null>(null);
  const controle = useLigarSaida(conversaId, aberto, telefone);
  // a janela e a conversa de agora, para a resposta que chega depois de fechar ou trocar (Sol, PR #26)
  const atual = useRef({ aberto, conversaId });
  atual.current = { aberto, conversaId };
  const lista = useAgentesParaLigar(aberto);
  const { estado, agindo, falha, desatualizado } = controle;
  const raiz = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const primeiroFoco = useRef<HTMLInputElement>(null);
  const painel = useRef<HTMLDivElement>(null);
  const veu = useRef<HTMLDivElement>(null);
  const caixaEstado = useRef<HTMLElement>(null);
  // o foco está (ou estava, antes de cair no body) dentro da janela; sai quando ele vai para fora dela
  const focoNaJanela = useRef(false);
  const folha = useFolha();
  const modal = aberto && folha;
  // A folha na pilha dos modais: ficam de fora do inert a folha e o véu (tocar nele fecha); o foco
  // entra no "Como ligar".
  const [camada] = useState<CamadaModal>(() => ({
    inertarFundo: true,
    elementos: () => [painel.current, veu.current],
    focar: () => {
      const el = painel.current;
      if (el) (primeiroFoco.current ?? focaveisDe(el)[0] ?? el).focus({ preventScroll: true });
    },
  }));
  const base = useId();
  const idPainel = `${base}-painel`;
  const idTitulo = `${base}-titulo`;

  // o contato saiu do teste (ou o modo ligou) com a janela aberta: ela fecha
  useEffect(() => {
    if (foraDoTeste) setAberto(false);
  }, [foraDoTeste]);

  // trocar de conversa fecha a janela e começa do zero (o objetivo é de uma conversa só)
  useEffect(() => {
    setAberto(false);
    setModo("agente");
    setMarcado(undefined);
    setObjetivo("");
    setTextoLead(null);
  }, [conversaId]);

  // o texto ajustado é de um pedido só: some ao fechar a janela e quando o pedido sai
  const motivoAgora = estadoMotivo(controle.estado);
  useEffect(() => {
    if (!aberto || motivoAgora === "aguardando_lead") setTextoLead(null);
  }, [aberto, motivoAgora]);

  // ao abrir, o foco vai para o "Como ligar"
  useEffect(() => {
    if (aberto) primeiroFoco.current?.focus({ preventScroll: true });
  }, [aberto]);

  // A folha do celular é modal: entra na pilha dos modais (comum/pilhaModal.ts), que trava a rolagem
  // do body (uma trava para todos os modais, que só sai quando o último fecha), deixa o fundo inert e
  // leva o foco para dentro, mesmo que ele estivesse num modal de baixo (a Ficha aberta antes, com a
  // tela que estreitou). O aria-modal sozinho deixava o "Voltar para a lista de conversas" na árvore
  // acessível e no Tab (2ª revisão do Sol). O botão Ligar fica atrás do véu, inert com o resto. Fora
  // do celular a janela não entra na pilha e nada fica inert: a ficha presa (900 a 1279 px) segue
  // usável ao lado.
  // É um efeito comum, e vem antes do que devolve o foco ao botão: ao fechar por qualquer caminho, ao
  // virar computador e ao desmontar, sai da pilha (o inert sai, e o foco vai para o modal de baixo,
  // se houver) antes de o foco voltar. De layout, não: o foco que a pilha move durante as mutações do
  // commit o React devolve a quem o tinha antes do commit (a janela do computador, que segue aberta
  // por baixo da Ficha quando a tela alarga).
  useEffect(() => {
    if (!modal) return;
    return entrarNaPilha(camada);
  }, [modal, camada]);

  // Ao fechar por qualquer caminho (Ligar agora, o véu, o Esc, o Fechar, o Abrir o WhatsApp), o foco
  // que estava na janela (e caiu no body com ela) volta para o botão Ligar; o que já seguiu para outro
  // lugar da página fica lá. Com outro modal aberto por cima do botão (a Ficha do lead, no celular), o
  // foco fica nesse modal (devolverFoco).
  useEffect(() => {
    if (!aberto) return;
    const el = painel.current;
    const ligar = botao.current;
    return () => {
      const ativo = document.activeElement;
      if (!ativo || ativo === document.body || (el && el.contains(ativo))) devolverFoco(ligar);
    };
  }, [aberto]);

  // Esc e o clique fora fecham. O Esc leva o foco ao botão Ligar, mesmo que ele já estivesse fora da
  // janela do computador (devolverFoco: com outro modal por cima do botão, o foco fica nele). Na folha do celular, o Tab com o
  // foco fora dela (no body, depois de um botão que sumiu) volta para dentro. Com outro modal por cima
  // (a Ficha aberta sobre a janela do computador), as teclas são dele.
  useEffect(() => {
    if (!aberto) return;
    const tecla = (ev: KeyboardEvent) => {
      if (modal ? !noTopo(camada) : !pilhaVazia()) return;
      if (ev.key === "Tab" && modal) {
        const el = painel.current;
        const alvo = ev.target instanceof Node ? ev.target : null;
        if (!el || (alvo && el.contains(alvo))) return;
        ev.preventDefault();
        const lista = focaveisDe(el);
        (ev.shiftKey ? lista[lista.length - 1] : lista[0])?.focus();
        return;
      }
      if (ev.key !== "Escape" || ev.defaultPrevented) return;
      ev.preventDefault();
      setAberto(false);
      devolverFoco(botao.current);
    };
    const fora = (ev: PointerEvent) => {
      if (raiz.current && !raiz.current.contains(ev.target as Node)) setAberto(false);
    };
    document.addEventListener("keydown", tecla);
    document.addEventListener("pointerdown", fora);
    return () => {
      document.removeEventListener("keydown", tecla);
      document.removeEventListener("pointerdown", fora);
    };
  }, [aberto, modal, camada]);

  // Na folha do celular, o Tab fica dentro dela: do último volta ao primeiro (e o contrário).
  const prenderTab = (ev: EventoTecla<HTMLDivElement>) => {
    if (ev.key !== "Tab" || !modal || !noTopo(camada)) return;
    const lista = focaveisDe(ev.currentTarget);
    const primeiro = lista[0];
    const ultimo = lista[lista.length - 1];
    if (!primeiro || !ultimo) return;
    const ativo = document.activeElement;
    if (ev.shiftKey && ativo === primeiro) {
      ev.preventDefault();
      ultimo.focus();
    } else if (!ev.shiftKey && ativo === ultimo) {
      ev.preventDefault();
      primeiro.focus();
    }
  };

  const wa = linkWhatsApp(telefone);
  // o "Pelo meu WhatsApp" só existe com o telefone: se ele sumir com a janela aberta (o contato
  // perdeu o número), a janela volta para o agente, com o segmento, o corpo e o pé coerentes
  const modoVisto: Modo = modo === "eu" && wa ? "eu" : "agente";
  const agentes = lista.agentes ?? [];
  // o padrão, uma vez só: na primeira lista lida com a janela aberta (o ajuste no render do React)
  if (marcado === undefined && aberto && lista.agentes && !lista.lendo)
    setMarcado(agentePadrao(lista.agentes));
  const { agente, saiu } = agenteEscolhido(agentes, marcado ?? null);
  const algumPronto = agentes.some((a) => a.indisponivel === null);
  const passou = objetivoPassou(objetivo);
  const tamanho = tamanhoObjetivo(objetivo);

  const ligar = async () => {
    if (!agente || passou) return;
    const daConversa = conversaId;
    const r = await controle.ligar({ agenteId: agente.id, objetivo: objetivoDoPedido(objetivo) });
    // fechada (ou outra conversa) enquanto ligava: nada a reler numa lista que já foi limpa
    const mesmaJanela = atual.current.aberto && atual.current.conversaId === daConversa;
    if (r.ok) {
      setAberto(false);
      setObjetivo("");
      aoAvisar(textoLigando(agente.nome, nome));
    } else if (r.erro === "agente_indisponivel" && mesmaJanela) {
      // o agente deixou de estar pronto: a lista nova mostra por quê (e não troca sozinha)
      lista.ler();
    }
    // a resposta de antes de uma troca de conversa ou de telefone (RESPOSTA_DE_OUTRO_NUMERO): nada
    // aqui; a janela relê a permissão
  };

  // o Fechar, o véu e o Abrir o WhatsApp: fecha e devolve o foco ao botão Ligar (com a folha no topo, o
  // botão está inert atrás dela, e quem devolve é o efeito, depois de a folha sair da pilha)
  const fechar = () => {
    setAberto(false);
    devolverFoco(botao.current);
  };

  // Depois de uma ação que falhou, o estado lido é de antes dela: a janela não o mostra nem oferece
  // ação até a releitura certa, como na troca de telefone (revisão do Sol no 71244e3, PR #30).
  const t = estado && !desatualizado ? textoDoPainel(estado, nome) : null;
  const conferindo = agindo === "lendo" && (!estado || desatualizado);
  // a releitura do estado desatualizado falhou: o alerta da ação fica no pé, e o estado oferece reler
  const consultarDeNovo = desatualizado && !conferindo;
  // a primeira leitura falhou (sem estado nenhum): o alerta é o da leitura, no lugar do estado
  const tentarDeNovo = !t && !!falha && !conferindo && !desatualizado;
  // a ligação pode ter saído (a ElevenLabs não confirmou a tempo): sem convite para tentar já
  const acaoLiberada = podeRepetir(falha);
  const ocupado = agindo !== null && agindo !== "lendo";
  const IconeEstado = !t
    ? Phone
    : t.acao === "pedir"
      ? ShieldQuestion
      : t.tom === "ok"
        ? PhoneCall
        : t.tom === "espera"
          ? Clock
          : TriangleAlert;
  const mostraLigar = acaoLiberada && t?.acao === "ligar";
  const mostraPedir = acaoLiberada && t?.acao === "pedir";
  // o pedido como mensagem (dentro das 24 h): o texto que vai, ajustável só para este lead
  const padraoDoPedido = mostraPedir && t?.editavel != null ? t.editavel : null;
  const textoDoPedido = textoLead ?? padraoDoPedido ?? "";
  const erroPedido = padraoDoPedido !== null ? erroTextoPedido(textoDoPedido) : null;
  const ajustado =
    padraoDoPedido !== null && textoLead !== null && textoLead.trim() !== padraoDoPedido.trim();
  // O pedido leva o texto que a janela mostrou (revisão do Sol, PR #40, achado 2): na mensagem, o que
  // vai ao lead, ajustado ou não (o admin pode mudar o padrão no meio); no modelo, o texto aprovado
  // que a janela mostrou, que o servidor confere com o da Meta antes de mandar
  const pedir = () => {
    if (erroPedido) return;
    const mostrado = padraoDoPedido !== null ? textoDoPedido : (t?.citacao ?? undefined);
    controle.pedir({
      ...(estado?.pedidoPor ? { via: estado.pedidoPor } : {}),
      ...(mostrado !== undefined ? { texto: mostrado } : {}),
    });
  };
  // a falha de uma ação fica no pé, junto do botão; a da leitura, no lugar do estado
  const falhaNoPe = !!falha && (!!t || desatualizado);
  const temPe = modoVisto === "eu" || mostraLigar || mostraPedir || falhaNoPe;

  // O foco que estava na janela e caiu no body porque o botão que o tinha sumiu ou travou vai para o
  // estado: o "Pedir permissão" depois de pedir (aguardando o lead), a ação depois de uma falha (o
  // estado fica desatualizado) e a que a releitura tira, o "Consultar de novo" e o "Tentar de novo" ao
  // reler. Só o que caiu no body: quem seguiu para outro lugar enquanto a ação ia (o Fechar, o
  // objetivo, fora da janela) fica onde está, e o Enter no Fechar continua fechando (2ª revisão do
  // Sol, PR #30). Roda quando os botões do estado e do pé mudam, não a cada leitura de 10 s.
  const botoesDoEstado = `${mostraLigar} ${mostraPedir} ${consultarDeNovo} ${tentarDeNovo}`;
  useEffect(() => {
    if (!aberto) {
      focoNaJanela.current = false;
      return;
    }
    if (!focoNaJanela.current) return;
    const ativo = document.activeElement;
    if (ativo && ativo !== document.body && ativo.isConnected) return;
    const caixa = caixaEstado.current;
    caixa?.focus({ preventScroll: true });
    // a folha rolada até o objetivo: o estado que recebe o foco aparece (conferência final do Sol)
    caixa?.scrollIntoView?.({ block: "nearest" });
  }, [aberto, botoesDoEstado]);

  return (
    <div ref={raiz} className={s.lgrRaiz}>
      <button
        ref={botao}
        type="button"
        className={s.lgrBotao}
        aria-expanded={foraDoTeste ? undefined : aberto}
        aria-controls={aberto ? idPainel : undefined}
        aria-label={foraDoTeste ? `Ligar para ${nome}. ${AVISO_LIGAR_FORA_DO_TESTE}` : `Ligar para ${nome}`}
        // aria-disabled, não disabled: o foco fica no botão e o clique explica por quê
        aria-disabled={foraDoTeste || undefined}
        title={foraDoTeste ? AVISO_LIGAR_FORA_DO_TESTE : undefined}
        data-aberto={aberto || undefined}
        onClick={() => {
          if (foraDoTeste) {
            aoAvisar(AVISO_LIGAR_FORA_DO_TESTE);
            return;
          }
          setAberto((a) => !a);
        }}
      >
        <Phone size={16} aria-hidden="true" />
        <span className={s.lgrBotaoTexto}>Ligar</span>
      </button>

      {aberto && (
        <>
          {/* o véu da folha (só no celular): tocar nele fecha e devolve o foco ao botão */}
          <div ref={veu} className={s.lgrVeu} aria-hidden="true" onClick={fechar} />
          <div
            ref={painel}
            id={idPainel}
            className={s.lgrPainel}
            role="dialog"
            aria-labelledby={idTitulo}
            aria-modal={modal || undefined}
            data-lgr-painel=""
            data-modo={modoVisto}
            aria-busy={agindo !== null || lista.lendo || undefined}
            onKeyDown={prenderTab}
            onFocus={() => {
              focoNaJanela.current = true;
            }}
            onBlur={(ev) => {
              // sem destino (o botão sumiu ou travou), o foco ainda conta como da janela
              const para = ev.relatedTarget;
              if (para instanceof Node && !ev.currentTarget.contains(para)) {
                focoNaJanela.current = false;
              }
            }}
          >
            <div className={s.lgrTopo}>
              <span className={s.lgrAlca} aria-hidden="true" />
              <div className={s.lgrTopoLinha}>
                <h2 id={idTitulo} className={s.lgrH}>
                  Ligar para {nome}
                </h2>
                <button type="button" className={s.lgrFechar} aria-label="Fechar" onClick={fechar}>
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <fieldset className={s.lgrModo} data-lgr-modo="">
                <legend className={s.lgrSr}>Como ligar</legend>
                <label className={s.lgrSeg}>
                  <input
                    ref={modoVisto === "agente" ? primeiroFoco : undefined}
                    type="radio"
                    name={`${base}-modo`}
                    value="agente"
                    checked={modoVisto === "agente"}
                    onChange={() => setModo("agente")}
                  />
                  <Headset size={16} aria-hidden="true" />
                  Com um agente
                </label>
                <label className={s.lgrSeg}>
                  <input
                    ref={modoVisto === "eu" ? primeiroFoco : undefined}
                    type="radio"
                    name={`${base}-modo`}
                    value="eu"
                    checked={modoVisto === "eu"}
                    disabled={!wa}
                    aria-describedby={wa ? undefined : `${base}-sem-tel`}
                    onChange={() => setModo("eu")}
                  />
                  <Smartphone size={16} aria-hidden="true" />
                  Pelo meu WhatsApp
                </label>
              </fieldset>
              {wa ? null : (
                <p className={s.lgrNota} id={`${base}-sem-tel`}>
                  Sem o telefone do lead
                </p>
              )}
            </div>

            <div className={s.lgrCorpo}>
              {modoVisto === "eu" && wa ? (
                <div className={s.lgrEu} data-lgr-eu="">
                  <p className={s.lgrTexto}>
                    O WhatsApp abre numa aba nova (no celular, no app), já com o número de {nome}.
                  </p>
                  <ul className={s.lgrEuLista}>
                    <li>O lead vê o seu número, não o da empresa.</li>
                    <li>A ligação não passa pela Ciranda e não fica na conversa.</li>
                  </ul>
                </div>
              ) : (
                <>
                  <section
                    ref={caixaEstado}
                    tabIndex={-1}
                    className={s.lgrEstado}
                    data-lgr-permissao=""
                    data-tom={
                      conferindo
                        ? "lendo"
                        : (t?.tom ?? (falha || desatualizado ? "atencao" : "lendo"))
                    }
                    data-desatualizado={desatualizado || undefined}
                    aria-labelledby={
                      t ? `${base}-estado` : consultarDeNovo ? `${base}-sem-conferir` : undefined
                    }
                    aria-live="polite"
                  >
                    {conferindo || (!t && !falha && !desatualizado) ? (
                      <div className={s.lgrLendo}>
                        <Giro tamanho={16} />
                        <span>Conferindo a permissão do lead…</span>
                      </div>
                    ) : consultarDeNovo ? (
                      <>
                        <span className={s.lgrEstadoIcone} aria-hidden="true">
                          <CircleAlert size={18} strokeWidth={2} />
                        </span>
                        <div className={s.lgrEstadoTexto}>
                          <p id={`${base}-sem-conferir`} className={s.lgrTexto}>
                            Não deu para conferir a permissão do lead agora.
                          </p>
                          <div>
                            <Botao variante="contorno" tamanho="compacto" onClick={controle.ler}>
                              Consultar de novo
                            </Botao>
                          </div>
                        </div>
                      </>
                    ) : t ? (
                      <>
                        <span className={s.lgrEstadoIcone} aria-hidden="true">
                          <IconeEstado size={18} strokeWidth={2} />
                        </span>
                        <div className={s.lgrEstadoTexto}>
                          <h3 id={`${base}-estado`} className={s.lgrEstadoH}>
                            {t.titulo}
                          </h3>
                          <p className={s.lgrTexto}>{t.texto}</p>
                          {t.citacao ? (
                            <blockquote className={s.lgrCitacao}>{t.citacao}</blockquote>
                          ) : null}
                          {t.detalhe ? <p className={s.lgrDetalhe}>{t.detalhe}</p> : null}
                          {t.custo ? (
                            <p className={s.lgrDetalhe} data-lgr-custo="">
                              {t.custo}
                            </p>
                          ) : null}
                        </div>
                      </>
                    ) : falha ? (
                      <>
                        <span className={s.lgrEstadoIcone} aria-hidden="true">
                          <CircleAlert size={18} strokeWidth={2} />
                        </span>
                        <div className={s.lgrEstadoTexto}>
                          <p className={s.lgrFalha} role="alert">
                            {textoFalhaSaida(falha)}
                          </p>
                          <div>
                            <Botao variante="contorno" tamanho="compacto" onClick={controle.ler}>
                              Tentar de novo
                            </Botao>
                          </div>
                        </div>
                      </>
                    ) : null}
                  </section>

                  {padraoDoPedido !== null ? (
                    <div className={s.lgrPedido} data-lgr-pedido="">
                      <AreaTexto
                        id={`${base}-pedido`}
                        rotulo="Mensagem do pedido"
                        linhas={3}
                        value={textoDoPedido}
                        disabled={ocupado}
                        erro={erroPedido ?? undefined}
                        dica={
                          <span className={s.lgrDica}>
                            <span>Muda só este pedido, para este lead.</span>
                            <span className={s.lgrConta}>
                              {tamanhoTextoPedido(textoDoPedido)}/{MAX_TEXTO_PEDIDO}
                            </span>
                          </span>
                        }
                        onChange={(ev) => setTextoLead(ev.target.value)}
                      />
                      {ajustado ? (
                        <div>
                          <Botao
                            variante="discreto"
                            tamanho="compacto"
                            disabled={ocupado}
                            onClick={() => setTextoLead(null)}
                          >
                            Voltar ao texto padrão
                          </Botao>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <fieldset className={s.lgrGrupo} data-lgr-agentes="">
                    <legend className={s.lgrLegenda}>Quem liga</legend>
                    {lista.agentes === null && lista.falha ? (
                      <>
                        <p className={s.lgrFalha} role="alert">
                          {textoFalhaSaida(lista.falha)}
                        </p>
                        <div>
                          <Botao variante="contorno" tamanho="compacto" onClick={lista.ler}>
                            Tentar de novo
                          </Botao>
                        </div>
                      </>
                    ) : lista.agentes === null ? (
                      <div className={s.lgrLendo}>
                        <Giro tamanho={16} />
                        <span>Carregando os agentes…</span>
                      </div>
                    ) : agentes.length === 0 ? (
                      <p className={s.lgrDetalhe}>
                        Nenhum agente de voz ainda. Um admin cria em Ligações → Agentes.
                      </p>
                    ) : (
                      <>
                        <div className={s.lgrOpcoes}>
                          {agentes.map((a) => {
                            const idMotivo = `${base}-motivo-${a.id}`;
                            const aviso = a.indisponivel !== null || a.desatualizado;
                            return (
                              <label
                                key={a.id}
                                className={s.lgrOpcao}
                                data-lgr-agente={a.id}
                                data-indisponivel={a.indisponivel ? "" : undefined}
                                data-desatualizado={a.desatualizado ? "" : undefined}
                              >
                                <input
                                  type="radio"
                                  name={`${base}-agente`}
                                  value={a.id}
                                  checked={marcado === a.id}
                                  disabled={a.indisponivel !== null || ocupado}
                                  aria-describedby={aviso ? idMotivo : undefined}
                                  onChange={() => {
                                    setMarcado(a.id);
                                    // a recusa do agente anterior não vale para o novo; as outras
                                    // falhas (a ligação que pode ter saído, a leitura) ficam (Opus, PR #26)
                                    if (controle.falha?.erro === "agente_indisponivel") {
                                      controle.limparFalha();
                                    }
                                  }}
                                />
                                <span className={s.lgrOpcaoTexto}>
                                  <span className={s.lgrOpcaoLinha}>
                                    <span className={s.lgrOpcaoNome}>{a.nome}</span>
                                    <SeloUso uso={a.uso} />
                                  </span>
                                  {a.indisponivel ? (
                                    <span
                                      className={s.lgrOpcaoMotivo}
                                      data-tom="indisponivel"
                                      id={idMotivo}
                                    >
                                      <CircleDashed size={14} aria-hidden="true" />
                                      {TEXTO_INDISPONIVEL[a.indisponivel]}
                                    </span>
                                  ) : a.desatualizado ? (
                                    <span
                                      className={s.lgrOpcaoMotivo}
                                      data-tom="atencao"
                                      id={idMotivo}
                                    >
                                      <TriangleAlert size={14} aria-hidden="true" />
                                      {TEXTO_DESATUALIZADO}
                                    </span>
                                  ) : null}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                        {saiu ? (
                          <p className={s.lgrFalha} role="status" data-lgr-saiu="">
                            {TEXTO_ESCOLHIDO_SAIU}
                          </p>
                        ) : !algumPronto ? (
                          <p className={s.lgrDetalhe}>
                            Nenhum agente está pronto para ligar agora. Um admin confere em Ligações
                            → Agentes.
                          </p>
                        ) : agente ? null : (
                          <p className={s.lgrDetalhe}>Escolha o agente que vai ligar.</p>
                        )}
                      </>
                    )}
                  </fieldset>

                  <AreaTexto
                    id={`${base}-objetivo`}
                    rotulo="Objetivo da ligação (opcional)"
                    linhas={2}
                    placeholder="Ex.: retomar o orçamento de ontem e combinar a visita"
                    value={objetivo}
                    disabled={ocupado}
                    erro={
                      passou
                        ? `O objetivo tem ${tamanho} caracteres; o limite é ${MAX_OBJETIVO_LIGACAO}. Encurte para ligar.`
                        : undefined
                    }
                    dica={
                      <span className={s.lgrDica}>
                        <span>O agente segue este objetivo junto das instruções dele.</span>
                        <span className={s.lgrConta}>
                          {tamanho}/{MAX_OBJETIVO_LIGACAO}
                        </span>
                      </span>
                    }
                    onChange={(ev) => setObjetivo(ev.target.value)}
                  />
                </>
              )}
            </div>

            {temPe ? (
              <div className={s.lgrPe}>
                {modoVisto === "eu" && wa ? (
                  <div className={s.lgrPeAcoes}>
                    <AncoraBotao
                      href={wa}
                      externo
                      iconeDepois={<ExternalLink size={16} aria-hidden="true" />}
                      onClick={fechar}
                    >
                      Abrir o WhatsApp
                    </AncoraBotao>
                  </div>
                ) : (
                  <>
                    {falhaNoPe && falha ? (
                      <p className={s.lgrFalha} role="alert">
                        <CircleAlert size={16} aria-hidden="true" />
                        {textoFalhaSaida(falha)}
                      </p>
                    ) : null}
                    {mostraLigar || mostraPedir ? (
                      <div className={s.lgrPeAcoes}>
                        {mostraLigar && (
                          <Botao
                            icone={<Phone size={16} aria-hidden="true" />}
                            carregando={agindo === "ligando"}
                            disabled={ocupado || !agente || passou}
                            onClick={() => void ligar()}
                          >
                            {agindo === "ligando" ? "Ligando…" : t?.botao}
                          </Botao>
                        )}
                        {mostraPedir && (
                          <Botao
                            carregando={agindo === "pedindo"}
                            disabled={ocupado || !!erroPedido}
                            onClick={pedir}
                          >
                            {agindo === "pedindo" ? "Enviando…" : t?.botao}
                          </Botao>
                        )}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

/** O motivo do estado lido (null sem estado), para o efeito que apaga o texto ajustado. */
function estadoMotivo(e: { motivo: string | null } | null): string | null {
  return e?.motivo ?? null;
}
