// A situação da Ciranda e os dados das sugestões, a partir do que a casca já lê (spec,
// seção 5). A situação usa a mesma função do Dashboard (situacaoDoBanco, estaParada, soAtrasada):
// o atendente não lê a chave, e a IA parada vem da inferência pelas conversas paradas.
import { useEffect, useState } from "react";

import { diaLocal } from "../comum/tempo";
import { estaParada, situacaoDoBanco, soAtrasada } from "../dashboard/dados/montar";
import { inicioDoDia, somarDias } from "../dashboard/dados/periodo";
import type { AgoraBanco } from "../dados/dashboard";
import type { ClienteSupabase } from "../dados/colunas";
import type { ConfiguracaoDados, PendenciasMotor, VersaoContextoBanco } from "../dados/tipos";
import type { ChaveIA, Conexao, Conversa, PapelMembro } from "../exemplo/tipos";
import {
  ORDEM_CAMPOS,
  type CampoContexto,
  type MotivoParada,
  type SituacaoPainel,
} from "./sugestoes";

/**
 * A foto de agora mínima para a situacaoDoBanco: a espera (o motivo e desde quando) e a última
 * resposta da Ciranda, que separa a conversa parada pela chave de agora da que parou antes de a IA voltar.
 */
function agoraDaEspera(aguardando: readonly Conversa[], ultimaDaNinaEm: string | null): AgoraBanco {
  return {
    aguardando: {
      total: aguardando.length,
      maisAntigaDesde: null,
      itens: aguardando.map((c) => ({
        conversaId: c.id,
        contatoId: c.contato_id,
        nome: null,
        nomeWhatsapp: null,
        telefone: null,
        motivo: c.motivo_humano,
        aguardandoDesde: c.aguardando_humano_desde,
      })),
    },
    naoLidas: { conversas: 0, mensagens: 0 },
    comQuem: { nina: 0, membros: [], celular: 0 },
    ninaAtiva: { conversas: 0, digitando: null },
    kanban: [],
    esfriando: 0,
    porEtapa: [],
    ultimaRecebidaEm: null,
    ultimaDaNinaEm,
  };
}

export function situacaoDaCasca(x: {
  papel: PapelMembro;
  aguardando: readonly Conversa[];
  conexao: Conexao | null | undefined;
  chaves: readonly ChaveIA[];
  configuracao: ConfiguracaoDados | undefined;
  motor: PendenciasMotor | undefined;
  /** A última resposta da Ciranda: undefined = não se sabe (aí o atendente não infere a IA parada). */
  ultimaDaNinaEm: string | null | undefined;
  agoraMs: number;
}): SituacaoPainel | null {
  // sem a conexão nem a configuração lidas, não afirma nada
  if (x.conexao === undefined || !x.configuracao) return null;
  const admin = x.papel === "admin";
  // sem a última resposta da Ciranda, a inferência do atendente diria "parada" por conversa antiga
  const espera = !admin && x.ultimaDaNinaEm === undefined ? [] : x.aguardando;
  const sit = situacaoDoBanco({
    agora: agoraDaEspera(espera, x.ultimaDaNinaEm ?? null),
    conexao: x.conexao,
    chaves: x.chaves,
    admin,
    configuracao: x.configuracao,
    configuracaoConhecida: x.configuracao,
    motor: x.motor,
    agoraMs: x.agoraMs,
  });
  if (estaParada(sit)) {
    let motivo: MotivoParada = "problema_ia";
    let desde: number | null = null;
    if (sit.motorParado?.onboarding) motivo = "onboarding_aberto";
    else if (sit.whatsCaiu) {
      motivo = "whatsapp_caiu";
      desde = sit.whatsCaiu.caiuEm;
    } else if (sit.ia) {
      motivo = admin
        ? (
            {
              sem_credito: "sem_credito",
              invalida: "chave_invalida",
              removida: "sem_chave",
            } as const
          )[sit.ia.motivo]
        : "problema_ia";
      desde = sit.ia.parouEm;
    }
    return { estado: "parada", motivo, desde };
  }
  if (soAtrasada(sit))
    return { estado: "atrasada", motivo: null, desde: sit.motorParado?.desde ?? null };
  return { estado: "atendendo", motivo: null, desde: null };
}

/** O 1º campo vazio do Contexto atual (o preço primeiro); nulo sem versão ou com todos preenchidos. */
export function campoVazioDo(
  contexto: VersaoContextoBanco | null | undefined,
): CampoContexto | null {
  if (!contexto) return null;
  return ORDEM_CAMPOS.find((c) => !(contexto[c] ?? "").trim()) ?? null;
}

const PENDENTES = ["pendente", "em_rodada", "saindo"] as const;

export interface RetornosHoje {
  total: number;
  proximo: number | null;
}

/** Os retornos e lembretes pendentes que vencem hoje (São Paulo): quantos e o próximo. */
export async function lerRetornosHoje(
  cliente: ClienteSupabase,
  agoraMs: number,
): Promise<RetornosHoje> {
  const hoje = diaLocal(agoraMs);
  const { data, error } = await cliente
    .from("retornos")
    .select("vence_em")
    .in("status", [...PENDENTES])
    .gte("vence_em", new Date(inicioDoDia(hoje)).toISOString())
    .lt("vence_em", new Date(inicioDoDia(somarDias(hoje, 1))).toISOString())
    .order("vence_em", { ascending: true })
    .limit(500);
  if (error) throw error;
  const lista = (data ?? []).map((l) => Date.parse(l.vence_em)).filter(Number.isFinite);
  const futuros = lista.filter((t) => t >= agoraMs);
  return { total: lista.length, proximo: futuros[0] ?? null };
}

/** A última resposta da Ciranda (a mais recente de todas as conversas), pelo login da pessoa. */
export async function lerUltimaDaNina(cliente: ClienteSupabase): Promise<string | null> {
  const { data, error } = await cliente
    .from("conversas")
    .select("ultima_da_nina_em")
    .not("ultima_da_nina_em", "is", null)
    .order("ultima_da_nina_em", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as { ultima_da_nina_em: string | null } | null)?.ultima_da_nina_em ?? null;
}

export interface LeiturasDoPainel {
  retornosHoje: RetornosHoje | null;
  /** undefined = não se sabe (o exemplo, ou a leitura falhou). */
  ultimaDaNinaEm: string | null | undefined;
}

/**
 * O que as sugestões leem além da casca: os retornos de hoje e a última resposta da Ciranda. Só no banco
 * e a cada vez que o painel abre (leituras pequenas, pelo login da pessoa: RLS de membro). No exemplo,
 * nada.
 */
export function useLeiturasDoPainel(
  cliente: ClienteSupabase | null,
  ligado: boolean,
): LeiturasDoPainel {
  const [lido, setLido] = useState<LeiturasDoPainel>({
    retornosHoje: null,
    ultimaDaNinaEm: undefined,
  });
  useEffect(() => {
    if (!cliente || !ligado) return;
    let vivo = true;
    const agora = Date.now();
    void Promise.allSettled([lerRetornosHoje(cliente, agora), lerUltimaDaNina(cliente)]).then(
      ([r, u]) => {
        if (!vivo) return;
        setLido({
          retornosHoje: r.status === "fulfilled" ? r.value : null,
          ultimaDaNinaEm: u.status === "fulfilled" ? u.value : undefined,
        });
      },
    );
    return () => {
      vivo = false;
    };
  }, [cliente, ligado]);
  return lido;
}
