// A verificação antes de ativar as ligações (spec, seção 21), do lado da tela: o
// que cada item quer dizer, o que fazer quando falta e em que fase o cartão está. Lógica pura: o
// cartão (Ativacao.tsx) e a lista (Elegibilidade.tsx) só desenham o que sai daqui.
//
// O cliente comum conecta um número novo, que nasce com limite de 250 na Meta, e a Meta só liga as
// chamadas com 2.000 ou mais. Por isso o cartão nunca trata isso como erro: é uma fase do cartão
// ("bloqueada pela Meta"), com o porquê e o caminho para liberar.

import {
  DONO_ITEM_ELEGIBILIDADE,
  ITENS_ELEGIBILIDADE,
  requisitosCumpridos,
  type DonoItemElegibilidade,
  type EstadoItemElegibilidade,
  type EstadoLigacoes,
  type IdItemElegibilidade,
  type ItemElegibilidade,
  type RequisitosLigacoes,
} from "@/features/mensageria/ligacoes/tipos";

import { dataCurta } from "../comum/tempo";

/** Os itens que a tela confere sozinha, sem perguntar à Meta (os requisitos de sempre). */
const REQUISITO_DO_ITEM: Partial<Record<IdItemElegibilidade, keyof RequisitosLigacoes>> = {
  conexao_meta: "conexaoMeta",
  chave_voz: "chaveVoz",
  voz: "vozEscolhida",
};

export interface TextoItem {
  /** O nome do item, em toda situação. */
  rotulo: string;
  /** A regra, dita antes de conferir (o porquê do item). */
  regra: string;
  /** O que fazer quando falta. */
  falta: string;
}

export const TEXTOS_ITEM: Readonly<Record<IdItemElegibilidade, TextoItem>> = {
  conexao_meta: {
    rotulo: "WhatsApp oficial da Meta conectado",
    regra: "As ligações só funcionam na conexão oficial da Meta.",
    falta:
      "Conecte o número pela Meta no cartão WhatsApp da Configuração. As conexões por Z-API, Evolution ou Zernio não recebem ligações.",
  },
  chave_voz: {
    rotulo: "Chave da ElevenLabs",
    regra: "É a ElevenLabs que dá a voz da Ciranda na ligação.",
    falta: "Cadastre a chave da ElevenLabs no cartão Voz da Configuração.",
  },
  voz: {
    rotulo: "Voz escolhida",
    regra: "A voz que atende as ligações.",
    falta: "Escolha a voz da Ciranda no cartão Voz da Configuração.",
  },
  meta_token: {
    rotulo: "Acesso da Ciranda à Meta",
    regra: "O token da conexão com a Meta precisa estar valendo.",
    falta:
      "A Meta não aceitou o token da conexão. Conecte o WhatsApp pela Meta de novo, com um token novo, e verifique de novo.",
  },
  meta_limite: {
    rotulo: "Limite de 2.000 conversas por dia",
    regra:
      "A Meta só libera ligações para empresas que podem iniciar conversa com 2.000 pessoas por dia.",
    // o caso comum tem o bloco próprio (BLOCO_LIMITE); esta frase vale quando o tier não veio
    falta:
      "A Meta só libera ligações para empresas com limite de 2.000 conversas por dia, e a sua ainda não chegou lá.",
  },
  meta_numero: {
    rotulo: "Número liberado na Meta",
    regra: "O número não pode estar bloqueado na Meta.",
    falta:
      "A Meta bloqueou este número. Veja o motivo na saúde da conta, no Gerenciador do WhatsApp: forma de pagamento, verificação da empresa, nome de exibição ou política. Resolva e verifique de novo.",
  },
  meta_sip_livre: {
    rotulo: "Número livre para ligações",
    regra: "O número não pode estar recebendo ligações por outro sistema.",
    falta:
      "Este número já manda as ligações para outro sistema. Desligue as ligações dele no Gerenciador do WhatsApp (o número → Ligações) e verifique de novo.",
  },
  chave_agentes: {
    rotulo: "Chave da ElevenLabs pode criar o agente de voz",
    regra: "A chave precisa de escrita em ElevenLabs Agents e Webhooks.",
    falta:
      "A chave da ElevenLabs não pode criar o agente de voz. Crie uma chave com escrita em ElevenLabs Agents e Webhooks e troque no cartão Voz.",
  },
};

/** O número pausado pela Meta por qualidade (138014): a pausa acaba sozinha. */
export const TEXTO_NUMERO_PAUSADO =
  "A Meta pausou as ligações deste número por causa da qualidade das conversas. Essa regra é da Meta: veja o motivo no Gerenciador do WhatsApp e verifique de novo quando a pausa terminar.";

/**
 * O que fazer com o item que falta. O `erro` do item manda quando vem (o mesmo código da falha do
 * ativar); sem ele, vale o texto do id.
 */
export function textoFalta(item: Pick<ItemElegibilidade, "id" | "erro">): string {
  if (item.id === "meta_numero" && item.erro === "meta_pausada") return TEXTO_NUMERO_PAUSADO;
  return TEXTOS_ITEM[item.id].falta;
}

/** O item que não deu para conferir agora (rede, tempo, provedor fora). */
export const TEXTO_FALHOU = "Não deu para conferir agora. Verifique de novo em alguns minutos.";

/**
 * A Central de Segurança do Meta Business: a verificação da empresa e o "Confirmar identidade". O
 * endereço é o das páginas de ajuda da Meta (business/help 322526208728282 e 1095661473946872).
 */
export const LINK_CENTRAL_SEGURANCA =
  "https://business.facebook.com/latest/settings/security_center";

/**
 * O painel Limites de mensagens do Gerenciador do WhatsApp (Ferramentas da conta → Limites de
 * mensagens): o limite de hoje e o que a Meta pede para subir. A doc da Meta não dá um endereço para
 * ele; este é o do próprio painel, e abre sem ids na última empresa usada (conferido em 23/11/2026).
 */
export const LINK_LIMITES_MENSAGENS =
  "https://business.facebook.com/latest/whatsapp_manager/messaging_limits";

/**
 * Os clipes da Meta (public/ligacoes-meta/), gravados em 23/11/2026 na tela real, sem som, com o
 * nome da empresa trocado por "Sua empresa" (gravador fora do repositório; ver a spec, seção 21):
 * - empresa: o nome da empresa aberta na Meta (no alto) e a troca: o quadrado da empresa no canto
 *   esquerdo, a lista com as empresas da conta e a escolha da certa;
 * - iniciar: a Central de Segurança, marcada na barra lateral, o Iniciar verificação e a janela de
 *   abertura do assistente (numa empresa ainda não verificada);
 * - pais: Começar, o país Brasil e o tipo da empresa;
 * - dados: CNPJ, nome, endereço, telefone e site, parando antes do Avançar;
 * - limites: do menu do Gerenciador do WhatsApp até Limites de mensagens (o 250 e o que a Meta pede).
 */
export type ClipeLimite = "empresa" | "iniciar" | "pais" | "dados" | "limites";

export const CLIPES_LIMITE: Readonly<
  Record<ClipeLimite, { video: string; cartaz: string; descricao: string }>
> = {
  empresa: {
    video: "/ligacoes-meta/empresa.mp4",
    cartaz: "/ligacoes-meta/empresa.jpg",
    descricao:
      "Na Central de Segurança da Meta, o cursor mostra o nome da empresa aberta, no alto. Depois clica no quadrado da empresa, no canto esquerdo, abre a lista com as empresas da conta e escolhe a certa; o nome no alto muda para ela.",
  },
  iniciar: {
    video: "/ligacoes-meta/verificacao-iniciar.mp4",
    cartaz: "/ligacoes-meta/verificacao-iniciar.jpg",
    descricao:
      "Nas Configurações da Meta, a Central de Segurança marcada na barra lateral. No quadro Verificação da empresa, o clique em Iniciar verificação abre a janela que mostra o que a Meta vai pedir: os dados da empresa, a confirmação da conexão e, se precisar, documentos.",
  },
  pais: {
    video: "/ligacoes-meta/verificacao-pais.mp4",
    cartaz: "/ligacoes-meta/verificacao-pais.jpg",
    descricao:
      "No assistente da Meta, o clique em Começar, a escolha do país Brasil e do tipo Empresa privada, e o Avançar até a tela dos dados da empresa.",
  },
  dados: {
    video: "/ligacoes-meta/verificacao-dados.mp4",
    cartaz: "/ligacoes-meta/verificacao-dados.jpg",
    descricao:
      "No assistente da Meta, o preenchimento do CNPJ e do nome, depois do endereço, da cidade, do estado e do CEP, e por fim do telefone e do site, com dados de exemplo.",
  },
  limites: {
    video: "/ligacoes-meta/limites.mp4",
    cartaz: "/ligacoes-meta/limites.jpg",
    descricao:
      "No Gerenciador do WhatsApp, o clique em Limites de mensagens, no menu Ferramentas da conta. O painel mostra o limite atual, 250, e o que a Meta pede para subir: verificar a empresa ou começar conversas de alta qualidade.",
  },
};

/** Um passo do bloco do limite, com o atalho para a tela da Meta e o clipe dela, quando ajudam. */
export interface PassoLimite {
  /** O título curto do passo (em negrito, e no alto da janela do clipe). */
  titulo: string;
  texto: string;
  link?: { rotulo: string; href: string };
  clipe?: ClipeLimite;
}

/** O caso do cliente no bloco do limite: a empresa ainda sem verificação, ou verificada e parada. */
export type CasoLimite = "nao_verificada" | "verificada";

const ATALHO_CENTRAL = { rotulo: "Abrir a Central de Segurança", href: LINK_CENTRAL_SEGURANCA };

/**
 * O primeiro passo dos dois casos: a empresa certa. Os links abrem a última empresa usada na Meta, e
 * o clique na empresa errada é o erro mais caro (pedido do Alexandre em 23/11/2026: "o passo 0").
 */
const PASSO_EMPRESA: PassoLimite = {
  titulo: "Confira a empresa na Meta",
  texto:
    "Os links abrem a última empresa que você usou na Meta. Veja o nome no alto da tela: tem de ser a empresa do número da Ciranda. Se não for, clique no quadrado da empresa, no canto esquerdo, e escolha a certa na lista.",
  clipe: "empresa",
};

/**
 * O bloco do limite que falta (o cliente comum). Conferido na doc da Meta em 23/11/2026
 * (messaging-limits, de 21/05/2026, e calling, de 26/06/2026), e revisto contra as páginas:
 * - o limite é do portfólio empresarial na Meta ("empresa", para o cliente) e vale para todos os
 *   números dele; o portfólio novo começa em 250, e número novo num portfólio com 2.000 já nasce
 *   com 2.000;
 * - para chegar a 2.000, um de três caminhos: verificar a empresa, a verificação pelo parceiro, ou
 *   2.000 mensagens de modelo entregues fora da janela de 24 h a números diferentes em 30 dias, com
 *   modelos de alta qualidade. Depois de qualquer um, a Meta analisa a qualidade e pode adiar ou
 *   negar a subida (alertas INCREASED_CAPABILITIES_ELIGIBILITY_DEFERRED: pouco sinal, identidade
 *   recusada ou qualidade baixa; _NEED_MORE_INFO: confirmar a identidade). Empresa verificada e
 *   parada em 250 é um caso previsto, por isso o bloco pergunta o caso;
 * - a verificação é feita no computador, por quem tem controle total da empresa, com os dados do
 *   CNPJ, e a Meta confirma por código (e-mail, telefone, SMS ou WhatsApp) ou pelo domínio; responde
 *   de 10 minutos a 14 dias úteis.
 * O desenho saiu do conselho de 23/11/2026 (Opus, Sol e Gemini): o recado uma vez só, no topo; cada
 * passo com título curto; os avisos antes dos passos; o resto recolhido.
 */
export const BLOCO_LIMITE = {
  /** O nome da região (o leitor de tela ouve; o título da gaveta já diz o bloqueio). */
  titulo: "Como liberar as ligações",
  exige: "Para liberar as ligações, a Meta exige um limite de 2.000 conversas por dia.",
  hoje: "Seu limite hoje:",
  enquanto: "Enquanto isso, a Ciranda atende por texto e áudio.",
  pergunta: "A sua empresa já é verificada na Meta?",
  naoSabe: {
    titulo: "Onde ver se a empresa é verificada",
    texto: "Não sabe?",
    link: { rotulo: "Ver na Central de Segurança", href: LINK_CENTRAL_SEGURANCA },
    clipe: "iniciar",
  } satisfies PassoLimite,
  casos: {
    nao_verificada: {
      opcao: "Ainda não",
      intro: "Use o computador, com uma conta de administrador da empresa na Meta.",
      passos: [
        PASSO_EMPRESA,
        {
          titulo: "Inicie a verificação",
          texto: "Na Central de Segurança, clique em Iniciar verificação.",
          link: ATALHO_CENTRAL,
          clipe: "iniciar",
        },
        {
          titulo: "Escolha o país e o tipo",
          texto:
            "Clique em Começar e escolha Brasil. O tipo é Empresa privada para LTDA, ou Empresa individual para MEI.",
          clipe: "pais",
        },
        {
          titulo: "Preencha os dados do CNPJ",
          texto:
            "CNPJ, nome, endereço, telefone e site, como estão no CNPJ. O telefone precisa receber um código.",
          clipe: "dados",
        },
        {
          titulo: "Confirme e aguarde",
          texto:
            "A Meta confirma que você não é um robô, procura a empresa e manda um código (ou pede documentos). A resposta leva de 10 minutos a 14 dias úteis.",
        },
      ],
    },
    verificada: {
      opcao: "Sim",
      intro: "Mesmo verificada, a Meta pode segurar o limite até avaliar as suas mensagens.",
      passos: [
        PASSO_EMPRESA,
        {
          titulo: "Veja o que a Meta pede",
          texto: "Em Limites de mensagens, no Gerenciador do WhatsApp.",
          link: { rotulo: "Abrir Limites de mensagens", href: LINK_LIMITES_MENSAGENS },
          clipe: "limites",
        },
        {
          titulo: "Pediu a sua identidade?",
          texto: "Confirme na Central de Segurança, em Confirmar identidade.",
          link: ATALHO_CENTRAL,
        },
        {
          titulo: "Pediu mais conversas?",
          texto:
            "Comece conversas com mensagens de modelo, para clientes que aceitaram receber: 2.000 pessoas em 30 dias. A Meta cobra cada mensagem.",
        },
      ],
    },
  } satisfies Record<CasoLimite, { opcao: string; intro: string; passos: readonly PassoLimite[] }>,
  /** Depois dos passos, fora da lista: não é uma tarefa na Meta. */
  fechamento: "Quando o limite chegar a 2.000, clique em Verificar de novo.",
  dica: {
    resumo: "Já tem outra empresa na Meta com limite de 2.000?",
    texto:
      "O limite é da empresa, não do número. Se outra empresa sua na Meta (a dos anúncios, por exemplo) já tem 2.000, use um número cadastrado nela: ele já entra com esse limite.",
  },
  /** A lista de verificação recolhida, quando o limite é a única coisa que falta. */
  demais: (n: number) => `Os outros ${n} requisitos estão certos`,
} as const;

/** Os tiers que a Meta recusa para ligações (o limite de hoje que o título pode citar). */
const TIERS_BAIXOS = ["TIER_50", "TIER_250", "TIER_1K"];

/** O limite de hoje em português, só quando o tier lido é baixo (o que explica o bloqueio). */
export function limiteBaixoLegivel(valor: string | undefined): string | null {
  const baixo = !!valor && TIERS_BAIXOS.includes(valor.trim().toUpperCase());
  return baixo ? limiteLegivel(valor) : null;
}

/**
 * O título do bloco do limite: com um tier baixo lido, diz o limite de hoje. Com outro tier (a
 * Meta recusou com 138015 mesmo lendo 2K, por exemplo), não cita número: o tier lido não explica.
 */
export function tituloLimite(valor: string | undefined): string {
  const n = limiteBaixoLegivel(valor);
  return n
    ? `O seu limite na Meta hoje é de ${n} conversas por dia`
    : "A sua empresa ainda não tem o limite que a Meta exige";
}

/**
 * O tier da Meta em português: "TIER_250" → "250", "TIER_2K" → "2.000", "TIER_UNLIMITED" → null
 * (sem número: quem chama diz "sem limite"). Fora do formato, null.
 */
export function limiteLegivel(tier: string): string | null {
  const m = /^TIER_(\d+)(K?)$/.exec(tier.trim().toUpperCase());
  if (!m) return null;
  const n = Number(m[1]) * (m[2] ? 1000 : 1);
  return n.toLocaleString("pt-BR");
}

/** A linha de um item cumprido que tem valor a mostrar (o limite de hoje). */
export function detalheOk(item: Pick<ItemElegibilidade, "id" | "valor">): string | null {
  if (item.id !== "meta_limite" || !item.valor) return null;
  if (item.valor.trim().toUpperCase() === "TIER_UNLIMITED") return "Sem limite de conversas.";
  const n = limiteLegivel(item.valor);
  return n ? `O seu limite: ${n} conversas por dia.` : null;
}

export const NOME_GRUPO: Readonly<Record<DonoItemElegibilidade, string>> = {
  nina: "Na Ciranda",
  meta: "Regras da Meta",
  elevenlabs: "Na ElevenLabs",
};
export const ORDEM_GRUPOS: readonly DonoItemElegibilidade[] = ["nina", "meta", "elevenlabs"];

/**
 * Os 8 itens, na ordem da tela, com o estado de agora:
 * - os da Ciranda saem dos requisitos do estado (lidos a cada abertura: valem mesmo sem verificação);
 * - os da Meta saem da última verificação enquanto a conexão da Meta está ativa, e o da
 *   ElevenLabs, enquanto há chave da voz: a verificação velha não vale para o que saiu. Sem ela,
 *   ficam "nao_conferido".
 */
export function itensDoCartao(
  estado: Pick<EstadoLigacoes, "requisitos" | "elegibilidade">,
): ItemElegibilidade[] {
  const gravados = new Map((estado.elegibilidade?.itens ?? []).map((i) => [i.id, i]));
  return ITENS_ELEGIBILIDADE.map((id) => {
    const dono = DONO_ITEM_ELEGIBILIDADE[id];
    const req = REQUISITO_DO_ITEM[id];
    if (req) return { id, dono, estado: estado.requisitos[req] ? "ok" : "falta" };
    const vale = dono === "meta" ? estado.requisitos.conexaoMeta : estado.requisitos.chaveVoz;
    const g = gravados.get(id);
    if (!vale || !g) return { id, dono, estado: "nao_conferido" as EstadoItemElegibilidade };
    return {
      id,
      dono,
      estado: g.estado,
      ...(g.valor ? { valor: g.valor } : {}),
      ...(g.erro ? { erro: g.erro } : {}),
    };
  });
}

/**
 * A fase do cartão antes de ativar:
 * - bloqueada_meta: uma regra da Meta faltou na última verificação. Vem antes do "configurar":
 *   liberar na Meta leva dias, e o cliente precisa saber disso primeiro;
 * - configurar: falta um requisito da Ciranda. Com a conexão da Meta, já dá para verificar o número;
 * - verificar: tudo certo na Ciranda e nenhuma verificação (ou uma que não chegou a conferir);
 * - ajustar: só a chave da ElevenLabs faltou;
 * - sem_conferir: nada faltou, mas algo não deu para conferir (rede, tempo);
 * - liberada: a última verificação passou (e a ativação não seguiu, ou foi desativada depois).
 */
export type FaseCartao =
  "configurar" | "verificar" | "bloqueada_meta" | "ajustar" | "sem_conferir" | "liberada";

export function faseDoCartao(
  estado: Pick<EstadoLigacoes, "requisitos" | "elegibilidade">,
): FaseCartao {
  const itens = itensDoCartao(estado);
  if (itens.some((i) => i.dono === "meta" && i.estado === "falta")) return "bloqueada_meta";
  if (!requisitosCumpridos(estado.requisitos)) return "configurar";
  if (!estado.elegibilidade) return "verificar";
  if (estado.elegibilidade.elegivel) return "liberada";
  // o "ajustar" diz que o número pode: só com as regras da Meta todas cumpridas
  if (itens.some((i) => i.estado === "falhou")) return "sem_conferir";
  if (itens.some((i) => i.estado === "falta")) return "ajustar";
  return "verificar";
}

export interface TextoFase {
  /** O título da gaveta (e do cartão, sem `tituloCartao`). */
  titulo: string;
  /** O título do cartão, quando difere do da gaveta. */
  tituloCartao?: string;
  /** A linha do cartão, quando não depende do que veio. */
  resumo: string;
  /** A pílula do cabeçalho. */
  linha: string;
  tom?: "ok" | "atencao";
  /** A frase debaixo do título. */
  apoio: string;
  botao: string;
}

export const TEXTO_FASE: Readonly<Record<FaseCartao, TextoFase>> = {
  configurar: {
    titulo: "Falta configurar a Ciranda",
    resumo: "",
    linha: "Falta configurar",
    apoio:
      "Resolva o que falta na Ciranda. Você já pode verificar se a Meta libera ligações no seu número: a verificação não muda nada.",
    botao: "Verificar meu número",
  },
  verificar: {
    titulo: "Veja se o seu número pode usar ligações",
    tituloCartao: "A Ciranda pode atender ligações pelo WhatsApp",
    resumo:
      "Ao ativar, a Ciranda confere se o seu número cumpre as regras da Meta. Leva alguns segundos.",
    linha: "Desligadas",
    apoio:
      "A verificação confere a Ciranda, a ElevenLabs e as regras da Meta para o seu número, sem mudar nada. Se estiver tudo certo, a Ciranda já ativa as ligações.",
    botao: "Ativar ligações",
  },
  bloqueada_meta: {
    titulo: "Falta a Meta liberar as ligações",
    resumo: "",
    linha: "Bloqueado pela Meta",
    tom: "atencao",
    apoio: "Essa regra é da Meta, não da Ciranda. Veja abaixo o que falta e como liberar.",
    botao: "Verificar de novo",
  },
  ajustar: {
    titulo: "Falta um ajuste na ElevenLabs",
    resumo: "",
    linha: "Falta um ajuste",
    tom: "atencao",
    apoio: "O seu número pode usar ligações. Falta só a chave da ElevenLabs.",
    botao: "Verificar de novo",
  },
  sem_conferir: {
    titulo: "Não deu para conferir agora",
    resumo: "A Meta ou a ElevenLabs não responderam a tempo. Nada foi mudado.",
    linha: "Sem conferir",
    tom: "atencao",
    apoio:
      "A Meta ou a ElevenLabs não responderam a tempo. Nada foi mudado. Verifique de novo em alguns minutos.",
    botao: "Verificar de novo",
  },
  liberada: {
    titulo: "O seu número pode usar ligações",
    tituloCartao: "A Ciranda pode atender ligações pelo WhatsApp",
    resumo: "",
    linha: "Liberado",
    tom: "ok",
    apoio: "A última verificação passou. Ative para a Ciranda começar a atender as ligações.",
    botao: "Ativar ligações",
  },
};

/** O cartão sem a conexão oficial da Meta: não há número para verificar. */
export const TITULO_SEM_META = "As ligações precisam do WhatsApp oficial da Meta";
export const RESUMO_SEM_META =
  "Conecte o número pela Meta na Configuração. As conexões por Z-API, Evolution ou Zernio não recebem ligações.";

/** O título do cartão: sem a conexão da Meta, ele diz isso, não "falta configurar". */
export function tituloDaFase(fase: FaseCartao, estado: Pick<EstadoLigacoes, "requisitos">): string {
  if (!podeVerificar(estado)) return TITULO_SEM_META;
  return TEXTO_FASE[fase].tituloCartao ?? TEXTO_FASE[fase].titulo;
}

/** O rótulo do botão principal do cartão e da gaveta. */
export function botaoDaFase(
  fase: FaseCartao,
  estado: Pick<EstadoLigacoes, "elegibilidade">,
): string {
  if (fase === "configurar")
    return estado.elegibilidade ? "Verificar de novo" : "Verificar meu número";
  return TEXTO_FASE[fase].botao;
}

/** O começo do que falta, para o resumo de uma linha do cartão ("A Meta bloqueou este número."). */
function primeiraFrase(texto: string): string {
  const i = texto.indexOf(". ");
  return i < 0 ? texto : texto.slice(0, i + 1);
}

/**
 * A linha do cartão: o essencial da fase, sem a lista (ela fica na gaveta, que abre ao ativar ou em
 * "Ver como liberar").
 */
export function resumoDaFase(
  fase: FaseCartao,
  estado: Pick<EstadoLigacoes, "requisitos" | "elegibilidade">,
  itens: readonly ItemElegibilidade[],
): string {
  if (!podeVerificar(estado)) return RESUMO_SEM_META;
  const falta = itens.filter((i) => i.estado === "falta");
  if (fase === "bloqueada_meta") {
    const meta = falta.find((i) => i.dono === "meta")!;
    if (meta.id === "meta_limite") {
      const n = limiteBaixoLegivel(meta.valor);
      return n
        ? `A Meta exige limite de 2.000 conversas por dia, e o seu está em ${n}. Isso se resolve na Meta.`
        : "A Meta exige limite de 2.000 conversas por dia, e o seu ainda não chegou lá. Isso se resolve na Meta.";
    }
    return primeiraFrase(textoFalta(meta));
  }
  if (fase === "configurar") {
    const nomes = falta
      .filter((i) => i.dono === "nina")
      .map((i) => TEXTOS_ITEM[i.id].rotulo.toLowerCase());
    const metaOk = itens.filter((i) => i.dono === "meta").every((i) => i.estado === "ok");
    return `Falta na Ciranda: ${nomes.join(", ")}.${metaOk ? " A Meta já libera ligações no seu número." : ""}`;
  }
  if (fase === "ajustar") return primeiraFrase(textoFalta(falta[0]!));
  if (fase === "liberada" && estado.elegibilidade)
    return `O seu número pode usar ligações (conferido em ${dataCurta(estado.elegibilidade.conferidaEm, true)}).`;
  return TEXTO_FASE[fase].resumo;
}

/** A frase do "configurar" quando a Meta já liberou o número (a verificação passou na Meta). */
export const APOIO_CONFIGURAR_META_OK =
  "A Meta libera ligações no seu número. Falta só configurar a Ciranda.";

/** A dica debaixo do botão desligado: sem a conexão da Meta, não há número para verificar. */
export const DICA_SEM_META = "Conecte o WhatsApp oficial da Meta para verificar.";

/** Só a conexão da Meta é preciso para verificar: o resto a lista mostra. */
export function podeVerificar(estado: Pick<EstadoLigacoes, "requisitos">): boolean {
  return estado.requisitos.conexaoMeta;
}

/** A frase debaixo do título: no "configurar", diz se a Meta já liberou. */
export function apoioDaFase(
  fase: FaseCartao,
  itens: readonly Pick<ItemElegibilidade, "dono" | "estado">[],
): string {
  const metaOk = itens.filter((i) => i.dono === "meta").every((i) => i.estado === "ok");
  return fase === "configurar" && metaOk ? APOIO_CONFIGURAR_META_OK : TEXTO_FASE[fase].apoio;
}

/** Os passos que a tela mostra enquanto o servidor verifica e ativa (uma chamada só: andam no relógio). */
export const PASSOS_ATIVACAO: readonly string[] = [
  "Conferindo o seu número na Meta",
  "Conferindo a chave da ElevenLabs",
  "Criando o agente de voz",
  "Ligando as chamadas na Meta",
];
