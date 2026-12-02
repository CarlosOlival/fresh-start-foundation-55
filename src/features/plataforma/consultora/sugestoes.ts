// As sugestões rápidas do painel "Fale com a Ciranda" (spec, seção 5): por regra, sem
// IA e sem custo, com os dados que a casca já lê. Uma sugestão de regra responde na hora, com uma
// frase do código e o botão da tela; as perguntas prontas (só com a consultora) põem o texto no
// campo, sem enviar. Sem a consultora, o recheio são os atalhos de hoje (sem o "Pause o
// atendimento", que só diz que ainda não dá). Puro.
import type { Respostas } from "@/features/onboarding/estado";

import { areaVisivelPara, type AreaId } from "../areas";
import { ATALHOS_NINA } from "../atalhos";
import { horaCurta } from "../comum/tempo";
import { contagem, haQuanto } from "../dashboard/dados/formatar";
import type { PapelMembro } from "../exemplo/tipos";
import { botaoDaTela } from "./telas";

export const MAX_SUGESTOES = 4;

export type SugestaoPainel =
  | { id: string; rotulo: string; tipo: "resposta"; texto: string; area: AreaId; botao: string }
  | { id: string; rotulo: string; tipo: "pergunta"; texto: string };

export type MotivoParada =
  | "onboarding_aberto"
  | "whatsapp_caiu"
  | "chave_invalida"
  | "sem_credito"
  | "sem_chave"
  | "problema_ia";

/** A situação da Ciranda, pelas regras do Dashboard (estaParada, soAtrasada). */
export interface SituacaoPainel {
  estado: "atendendo" | "atrasada" | "parada";
  /** O 1º motivo da parada (nulo se não parou). */
  motivo: MotivoParada | null;
  /** Desde quando (ms) parou ou atrasou; nulo se não se sabe. */
  desde: number | null;
}

export type CampoContexto =
  | "empresa_oferta"
  | "cliente_ideal"
  | "preco"
  | "diferenciais"
  | "objecoes"
  | "quando_passar_humano"
  | "tom_voz"
  | "horario";

export interface EntradaSugestoes {
  papel: PapelMembro;
  /** A consultora atende agora (com chave e com vaga no dia). */
  consultora: boolean;
  /** O admin sem chave de resposta utilizável (a regra "Configurar o cérebro"). */
  semChave: boolean;
  situacao: SituacaoPainel | null;
  aguardando: { total: number; maisAntigaDesde: number | null };
  retornosHoje: { total: number; proximo: number | null } | null;
  /** O 1º campo vazio do Contexto (o preço primeiro); nulo se todos têm texto ou não se sabe. */
  campoVazio: CampoContexto | null;
  respostas: Respostas;
  agoraMs: number;
}

const NOME_CAMPO: Record<CampoContexto, string> = {
  empresa_oferta: "a empresa e a oferta",
  cliente_ideal: "o cliente ideal",
  preco: "o preço",
  diferenciais: "os diferenciais",
  objecoes: "as objeções",
  quando_passar_humano: "quando passar para a equipe",
  tom_voz: "o tom de voz",
  horario: "o horário",
};

/** A ordem de procura do campo vazio: o preço primeiro. */
export const ORDEM_CAMPOS: readonly CampoContexto[] = [
  "preco",
  "horario",
  "empresa_oferta",
  "cliente_ideal",
  "diferenciais",
  "objecoes",
  "quando_passar_humano",
  "tom_voz",
];

function resposta(id: string, rotulo: string, texto: string, area: AreaId): SugestaoPainel {
  return { id, rotulo, tipo: "resposta", texto, area, botao: botaoDaTela(area).botao };
}

function porQueParou(s: SituacaoPainel, papel: PapelMembro): SugestaoPainel {
  const admin = papel === "admin";
  const desde = s.desde !== null ? ` desde ${horaCurta(s.desde)}` : "";
  const r = (texto: string, area: AreaId) =>
    resposta("parada", "Por que a Ciranda parou?", texto, area);
  switch (s.motivo) {
    case "onboarding_aberto":
      return admin
        ? r(
            "A Ciranda ainda não atende porque o onboarding não foi concluído. Termine a configuração para ela começar.",
            "configuracao",
          )
        : r(
            "O admin ainda está configurando a Ciranda. Ela começa a atender quando ele terminar.",
            "dashboard",
          );
    case "whatsapp_caiu":
      return admin
        ? r(
            `O WhatsApp está desconectado${desde}. Reconecte no cartão WhatsApp da Configuração.`,
            "configuracao",
          )
        : r(
            `O WhatsApp está desconectado${desde}. O admin já pode ver na Configuração.`,
            "dashboard",
          );
    case "chave_invalida":
      return r(
        "A chave de IA foi recusada pelo provedor. Troque a chave no cartão Cérebro da Configuração.",
        "configuracao",
      );
    case "sem_credito":
      return r(
        "A chave de IA ficou sem crédito. Recarregue no provedor ou troque a chave no cartão Cérebro.",
        "configuracao",
      );
    case "sem_chave":
      return r(
        "A Ciranda está sem a chave de IA. Cadastre a chave no cartão Cérebro da Configuração.",
        "configuracao",
      );
    default:
      return r("A Ciranda está com um problema técnico; o admin já pode ver.", "dashboard");
  }
}

/** As sugestões do painel, na ordem de prioridade, no máximo 4. */
export function sugestoesDoPainel(e: EntradaSugestoes): SugestaoPainel[] {
  const admin = e.papel === "admin";
  const lista: SugestaoPainel[] = [];
  const s = e.situacao;
  // 1. a Ciranda parada
  if (s?.estado === "parada") lista.push(porQueParou(s, e.papel));
  // 2. as conversas esperando a equipe
  if (e.aguardando.total > 0) {
    const n = e.aguardando.total;
    const espera =
      e.aguardando.maisAntigaDesde !== null
        ? haQuanto((e.agoraMs - e.aguardando.maisAntigaDesde) / 1000)
        : null;
    const texto =
      n === 1
        ? `É uma conversa esperando alguém da equipe${espera ? `, ${espera}` : ""}.`
        : `São ${contagem(n, "conversa", "conversas")} esperando alguém da equipe.${espera ? ` A mais antiga espera ${espera}.` : ""}`;
    lista.push(
      resposta(
        "aguardando",
        n === 1 ? "1 conversa espera você" : `${n} conversas esperam você`,
        texto,
        "chat",
      ),
    );
  }
  // 3. o admin sem a chave do cérebro
  if (admin && e.semChave && s?.motivo !== "sem_chave") {
    lista.push(
      resposta(
        "cerebro",
        "Configurar o cérebro",
        "Para conversar comigo por texto, eu preciso da chave de IA. Ela fica na Configuração, no cartão Cérebro.",
        "configuracao",
      ),
    );
  }
  // 4. a Ciranda atrasada
  if (s?.estado === "atrasada") {
    const desde = s.desde !== null ? ` O trabalho dela espera desde ${horaCurta(s.desde)}.` : "";
    lista.push(
      resposta(
        "atrasada",
        "A Ciranda está atrasada?",
        `Sim, um pouco.${desde} Ela segue respondendo, com demora.`,
        "dashboard",
      ),
    );
  }
  // 5. os retornos de hoje
  if (e.retornosHoje && e.retornosHoje.total > 0) {
    const n = e.retornosHoje.total;
    const proximo =
      e.retornosHoje.proximo !== null
        ? ` O próximo é às ${horaCurta(e.retornosHoje.proximo)}.`
        : "";
    lista.push(
      resposta(
        "retornos",
        "Retornos de hoje",
        `Hoje a Ciranda tem ${contagem(n, "retorno marcado", "retornos marcados")}.${proximo}`,
        "chat",
      ),
    );
  }
  // 6. o campo vazio do Contexto (admin)
  if (admin && e.campoVazio) {
    const nome = NOME_CAMPO[e.campoVazio];
    const texto =
      e.campoVazio === "preco"
        ? "Sem o preço, a Ciranda não diz quanto custa e passa a conversa para a equipe."
        : `Sem ${nome}, a Ciranda responde com menos certeza e passa mais conversas para a equipe.`;
    lista.push(resposta("contexto", `Falta ${nome} no Contexto`, texto, "contexto"));
  }
  // o recheio
  if (e.consultora) {
    const prontas = [
      { id: "semana", texto: "Como foi a semana?" },
      { id: "problemas", texto: "Teve algum problema hoje?" },
      ...(admin ? [{ id: "custo", texto: "Quanto a IA custou este mês?" }] : []),
    ];
    for (const p of prontas)
      lista.push({ id: `pergunta-${p.id}`, rotulo: p.texto, tipo: "pergunta", texto: p.texto });
  } else {
    for (const [i, a] of ATALHOS_NINA.entries()) {
      if (a.area === "configuracao" || !areaVisivelPara(a.area, e.papel)) continue;
      lista.push({
        id: `atalho-${i}`,
        rotulo: a.pergunta,
        tipo: "resposta",
        texto: a.resposta(e.respostas),
        area: a.area,
        botao: a.botao,
      });
    }
  }
  return lista.slice(0, MAX_SUGESTOES);
}
