// O que o painel do botão "Ligar" diz em cada estado (spec, seção 6). Lógica
// pura: o componente (BotaoLigar.tsx) só desenha o que sai daqui.
//
// A regra é da Meta: a empresa só liga para quem autorizou, e a Meta limita os pedidos. Dentro de 24 h
// da última mensagem do lead, o pedido sai como mensagem, com o texto que a equipe pode ajustar para
// este lead; fora delas, sai pelo modelo aprovado pela Meta, com o texto dele, sem edição (decisão de
// 24/11/2026, opção A).

import {
  MAX_TEXTO_PEDIDO,
  TEXTO_PEDIDO_PADRAO,
  porQueOModeloNaoSai,
} from "@/features/mensageria/ligacoes/pedido-permissao";
import {
  MAX_OBJETIVO_LIGACAO,
  type AgenteIndisponivel,
  type AgenteParaLigar,
  type EstadoPermissaoDeLigar,
} from "@/features/mensageria/ligacoes/tipos";

import { dataCurta, horaCurta } from "../comum/tempo";

/** O texto padrão do produto, que o lead recebe no pedido sem o padrão do admin. */
export const TEXTO_PEDIDO_LEAD = TEXTO_PEDIDO_PADRAO;

export { MAX_TEXTO_PEDIDO };

/** O pedido fora das 24 h: o modelo aprovado, sem edição (opção A). */
export const TEXTO_MODELO_APROVADO =
  "Texto aprovado pela Meta: não muda aqui. Um admin edita o padrão em Ligações → Ajustes, e ele passa de novo pela análise da Meta.";
/**
 * O custo do pedido fora das 24 h, em uma linha. "Pode": na janela gratuita de uma conversa que começou
 * por um anúncio (FEP), a Meta não cobra nem o modelo (Pricing, "Free entry point window";
 * reconferência do Sol, PR #40, item 5).
 */
export const TEXTO_CUSTO_MODELO = "A Meta pode cobrar por este pedido.";

/** O que o painel oferece: ligar, pedir a permissão ou nada (só a explicação). */
export type AcaoPainel = "ligar" | "pedir" | null;

export interface TextoPainel {
  /** O estado de relance, no alto da janela ("Pode ligar", "Aguardando o lead autorizar"). */
  titulo: string;
  texto: string;
  /** A mensagem que o lead recebe, mostrada como um balão, sem edição (o pedido pelo modelo). */
  citacao: string | null;
  /**
   * O texto inicial do pedido que a equipe pode ajustar para este lead (o pedido como mensagem,
   * dentro das 24 h). null = não se edita.
   */
  editavel?: string | null;
  /** A linha do custo (o pedido pelo modelo, que a Meta cobra). */
  custo?: string | null;
  /** Uma linha menor, abaixo do texto (a permissão que vale, o pedido enviado). */
  detalhe: string | null;
  acao: AcaoPainel;
  /** O rótulo do botão da ação. */
  botao: string | null;
  /** O tom do estado: liberado, esperando ou travado. */
  tom: "ok" | "espera" | "atencao";
}

/** "18/11, às 14:00" (hoje: "hoje, às 14:00"). */
export function quando(iso: string, agora: Date = new Date()): string {
  const hoje = dataCurta(agora.toISOString()) === dataCurta(iso);
  return `${hoje ? "hoje" : dataCurta(iso)}, às ${horaCurta(iso)}`;
}

/** O que a ligação faz, dito antes de ligar. */
const O_QUE_ACONTECE =
  "O agente liga pelo WhatsApp. Depois, a Ciranda manda por mensagem o que ficou combinado.";

const SEM_ACAO = { citacao: null, acao: null, botao: null } as const;

/**
 * O que o painel diz em cada estado da permissão. O `nome` do lead fica no título da janela
 * ("Ligar para {nome}"); aqui, o estado de relance e a regra da Meta em uma ou duas frases.
 */
export function textoDoPainel(
  e: EstadoPermissaoDeLigar,
  _nome: string,
  agora: Date = new Date(),
): TextoPainel {
  const deNovo = e.pedirDeNovoEm
    ? `Dá para pedir de novo ${quando(e.pedirDeNovoEm, agora)}.`
    : null;
  if (e.podeLigar) {
    const detalhe =
      e.permissao === "permanente"
        ? "O lead permitiu ligações sem prazo."
        : e.expiraEm
          ? `O lead permitiu ligações até ${quando(e.expiraEm, agora)}.`
          : "O lead permitiu ligações.";
    return {
      titulo: "Pode ligar",
      texto: O_QUE_ACONTECE,
      citacao: null,
      detalhe,
      acao: "ligar",
      botao: "Ligar agora",
      tom: "ok",
    };
  }
  switch (e.motivo) {
    case "pedir": {
      const quando =
        e.pedido?.resposta === "recusou"
          ? "Da última vez, o lead não permitiu."
          : "Quando o lead permitir, o Ligar agora fica liberado aqui.";
      // fora das 24 h: o modelo aprovado pela Meta, com o texto dele, sem edição (opção A)
      if (e.pedidoPor === "modelo") {
        return {
          titulo: "Falta a permissão do lead",
          texto:
            "O lead não escreve há mais de 24 h. Fora desse prazo, a Ciranda manda o modelo aprovado pela Meta:",
          citacao: e.textoPedido ?? null,
          editavel: null,
          detalhe: TEXTO_MODELO_APROVADO,
          custo: TEXTO_CUSTO_MODELO,
          acao: "pedir",
          botao: "Pedir permissão",
          tom: "atencao",
        };
      }
      // dentro das 24 h: a mensagem, com o texto que a equipe ajusta para este lead
      return {
        titulo: "Falta a permissão do lead",
        texto:
          "A Meta só deixa a empresa ligar para quem autorizou. A Ciranda manda o pedido abaixo, que você pode ajustar só para este lead.",
        citacao: null,
        editavel: e.textoPedido ?? TEXTO_PEDIDO_LEAD,
        detalhe: quando,
        acao: "pedir",
        botao: "Pedir permissão",
        tom: "atencao",
      };
    }
    case "aguardando_lead":
      // a reserva do pedido ainda sem a confirmação da Meta: não dá para dizer "enviado" (o prazo
      // pode ter esgotado com o pedido saindo ou não; 7ª reconferência do Sol 6.2, achado 4)
      if (e.pedido?.semConfirmar) {
        return {
          titulo: "Enviando o pedido… (não confirmado)",
          texto:
            "A Meta ainda não confirmou o envio, e o pedido pode não ter chegado ao lead. Se ele responder, esta janela se atualiza sozinha.",
          detalhe: `Pedido registrado ${quando(e.pedido.pedidoEm, agora)}.`,
          ...SEM_ACAO,
          tom: "espera",
        };
      }
      return {
        titulo: "Aguardando o lead autorizar",
        // "enviado", não "chegou": o servidor só sabe que mandou (a entrega é da Meta)
        texto:
          "O pedido foi enviado pelo WhatsApp. Esta janela se atualiza sozinha quando o lead responder.",
        detalhe: e.pedido ? `Pedido enviado ${quando(e.pedido.pedidoEm, agora)}.` : null,
        ...SEM_ACAO,
        tom: "espera",
      };
    case "recusou":
      return {
        titulo: "O lead não permitiu ligações",
        texto: "A Meta só deixa pedir de novo depois de um tempo. Até lá, siga pela conversa.",
        detalhe: deNovo,
        ...SEM_ACAO,
        tom: "atencao",
      };
    case "fora_da_janela":
      // fora das 24 h, sem o modelo aprovado: por quê (sem o ID da conta, sem modelo, em análise,
      // recusado...); sem o estado do modelo, a regra das 24 h
      if (e.modeloPedido) {
        return {
          titulo: "O pedido fora das 24 h não está pronto",
          texto: `O lead não escreve há mais de 24 h. Fora desse prazo, o pedido só sai pelo modelo aprovado pela Meta, e ${porQueOModeloNaoSai(e.modeloPedido.estado, e.modeloPedido.motivo)}`,
          detalhe: "Se o lead escrever, dá para pedir na hora, como mensagem.",
          ...SEM_ACAO,
          tom: e.modeloPedido.estado === "em_analise" ? "espera" : "atencao",
        };
      }
      return {
        titulo: "Espere o lead escrever",
        texto:
          "A Meta só deixa pedir permissão até 24 h depois da última mensagem do lead. Quando ele escrever de novo, o pedido fica liberado.",
        detalhe: null,
        ...SEM_ACAO,
        tom: "atencao",
      };
    case "limite_de_pedidos":
      return {
        titulo: "Limite de pedidos da Meta",
        texto: "A Meta deixa pedir no máximo 1 vez por dia e 2 vezes por semana para o mesmo lead.",
        detalhe: deNovo,
        ...SEM_ACAO,
        tom: "atencao",
      };
    case "meta_nao_deixa":
      // o lead tem a permissão: quem trava é um limite da Meta para ligar, e pedir de novo não
      // adianta (revisão do Sol, PR #30)
      return {
        titulo: "A Meta não deixa ligar agora",
        texto:
          "O lead já deu a permissão, mas um limite da Meta trava as ligações para ele por enquanto. Não precisa pedir de novo.",
        detalhe: e.ligarDeNovoEm
          ? `Dá para ligar de novo ${quando(e.ligarDeNovoEm, agora)}.`
          : "Tente de novo mais tarde.",
        ...SEM_ACAO,
        tom: "atencao",
      };
    case "ligacao_em_andamento":
      return {
        titulo: "Já há uma ligação em andamento",
        texto: "Quando ela terminar, o resumo aparece na conversa.",
        detalhe: null,
        ...SEM_ACAO,
        tom: "espera",
      };
    case "sem_telefone":
      return {
        titulo: "Este contato não tem telefone",
        texto: "A Ciranda só liga para contatos com o número do WhatsApp.",
        detalhe: null,
        ...SEM_ACAO,
        tom: "atencao",
      };
    case "sem_ligacoes":
      return {
        titulo: "As ligações estão desligadas",
        texto: "Um admin ativa as ligações na área Ligações.",
        detalhe: null,
        ...SEM_ACAO,
        tom: "atencao",
      };
    default:
      return {
        titulo: "Não dá para ligar agora",
        texto: "Tente de novo em alguns minutos.",
        detalhe: null,
        ...SEM_ACAO,
        tom: "atencao",
      };
  }
}

/** O texto do pedido para este lead como o servidor conta: aparado. */
export function tamanhoTextoPedido(texto: string): number {
  return texto.trim().length;
}

/** O texto do pedido para este lead que não sai: vazio ou acima de 1.024 caracteres. */
export function erroTextoPedido(texto: string): string | null {
  const n = tamanhoTextoPedido(texto);
  if (n === 0) return "Escreva o texto do pedido.";
  if (n > MAX_TEXTO_PEDIDO)
    return `O texto tem ${n.toLocaleString("pt-BR")} caracteres; o limite da Meta é ${MAX_TEXTO_PEDIDO.toLocaleString("pt-BR")}. Encurte para pedir.`;
  return null;
}

/**
 * Depois desta falha, o painel ainda oferece a ação? Não depois de `tempo_esgotado`: a ElevenLabs não
 * confirmou a ligação a tempo, e ela pode ter saído. A ligação aparece na conversa se tiver saído.
 */
export function podeRepetir(f: { erro: string } | null): boolean {
  return f?.erro !== "tempo_esgotado";
}

/** A falha de uma ação do painel: a frase pronta do servidor, ou uma genérica. */
export function textoFalhaSaida(f: { erro: string; mensagem: string | null }): string {
  if (f.mensagem) return f.mensagem;
  if (f.erro === "sem_acesso") return "Você não tem acesso a esta conversa.";
  return "Não deu para falar com o servidor agora. Tente de novo.";
}

// ---------------------------------------------------------------------------
// Como ligar (spec, A2 e A3): com um agente, ou eu mesmo, pelo meu WhatsApp
// ---------------------------------------------------------------------------

/** Por que um agente não liga agora, como a janela escreve abaixo do nome dele. */
export const TEXTO_INDISPONIVEL: Record<AgenteIndisponivel, string> = {
  nao_sincronizado: "Ainda não está pronto para ligar.",
};

/** O agente cuja última atualização falhou: liga, com a configuração anterior (só um aviso). */
export const TEXTO_DESATUALIZADO = "A última atualização falhou. Ele liga com a versão anterior.";

/** O agente marcado sumiu da lista ou deixou de estar pronto: a janela não troca sozinha. */
export const TEXTO_ESCOLHIDO_SAIU = "O agente escolhido não está mais disponível. Escolha outro.";

/**
 * O agente marcado na primeira abertura da janela (sem nada marcado): o primeiro Ativo pronto; sem
 * nenhum, o Receptivo pronto (o que atende antes dos outros). Nulo quando nenhum está pronto.
 */
export function agentePadrao(agentes: readonly AgenteParaLigar[]): string | null {
  // os prontos sem aviso antes dos desatualizados (Opus, PR #26); a ordem da lista fica
  const prontos = agentes
    .filter((a) => a.indisponivel === null)
    .sort((x, y) => Number(x.desatualizado) - Number(y.desatualizado));
  const ativo = prontos.find((a) => a.uso === "ligar");
  if (ativo) return ativo.id;
  const receptivo =
    prontos.find((a) => a.uso === "receber" && a.atende) ??
    prontos.find((a) => a.uso === "receber");
  return receptivo?.id ?? null;
}

/**
 * O agente marcado, como a janela usa. Nunca troca sozinha para outro (revisão do PR #26): se o
 * marcado sumiu da lista ou ficou indisponível numa releitura, `agente` é nulo (o "Ligar agora" fica
 * desabilitado) e `saiu` pede para escolher outro. O padrão (agentePadrao) só entra na primeira
 * abertura, por quem chama.
 */
export function agenteEscolhido(
  agentes: readonly AgenteParaLigar[],
  marcado: string | null,
): { agente: AgenteParaLigar | null; saiu: boolean } {
  if (!marcado) return { agente: null, saiu: false };
  const a = agentes.find((x) => x.id === marcado);
  if (!a || a.indisponivel !== null) return { agente: null, saiu: true };
  return { agente: a, saiu: false };
}

/**
 * O "Eu mesmo, pelo meu WhatsApp": `https://wa.me/<só os dígitos do telefone do lead>`. Nulo sem
 * telefone (o contato só com o BSUID) ou com um que não é internacional (E.164: de 8 a 15 dígitos,
 * sem começar por 0; Sol, PR #26): a opção fica desabilitada.
 */
export function linkWhatsApp(telefone: string | null | undefined): string | null {
  const digitos = (telefone ?? "").replace(/\D/g, "");
  return /^[1-9]\d{7,14}$/.test(digitos) ? `https://wa.me/${digitos}` : null;
}

export { MAX_OBJETIVO_LIGACAO };

/**
 * O tamanho do objetivo como o servidor conta: aparado (os espaços e as quebras de linha das pontas
 * não contam). É o que o contador mostra.
 */
export function tamanhoObjetivo(texto: string): number {
  return texto.trim().length;
}

/** O objetivo passou do limite (aparado, como no servidor): o Ligar fica desabilitado. */
export function objetivoPassou(texto: string): boolean {
  return tamanhoObjetivo(texto) > MAX_OBJETIVO_LIGACAO;
}

/** O objetivo que vai no pedido: aparado; vazio = sem objetivo. */
export function objetivoDoPedido(texto: string): string | undefined {
  const t = texto.trim();
  return t ? t : undefined;
}

/** O aviso depois de ligar: cita o agente. */
export function textoLigando(agente: string, lead: string): string {
  return `${agente} está ligando para ${lead}. A ligação aparece na conversa.`;
}
