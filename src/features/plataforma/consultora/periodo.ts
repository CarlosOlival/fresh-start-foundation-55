// Os períodos das ferramentas da Ciranda consultora (spec, seção 3): as janelas de
// São Paulo pela mesma regra do Dashboard (dashboard/dados/periodo.ts), com uma exceção: o "mês
// passado" compara com o mês-calendário anterior a ele, pelo nome do mês. Puro.
import { diaLocal } from "../comum/tempo";
import {
  inicioDoDia,
  janelasDoPeriodo,
  montarPeriodo,
  primeiroDoMes,
  somarDias,
  type Janela,
} from "../dashboard/dados/periodo";
import type { Periodo } from "../dashboard/dados/tipos";

export const PERIODOS = ["hoje", "ontem", "7_dias", "30_dias", "este_mes", "mes_passado"] as const;
export type IdPeriodoConsultora = (typeof PERIODOS)[number];

export interface RotulosDoPeriodo {
  /** O rótulo do período ("hoje", "últimos 7 dias"): a expansão o usa para desambiguar. */
  rotulo: string;
  /**
   * O período sem algarismo, para o modelo escrever na frase ("na última semana"): o servidor
   * reprova resposta com número solto.
   */
  naFrase: string;
  /** Com o que a variação compara, sem algarismo ("a semana anterior"). */
  anteriorNaFrase: string;
  /** A variação no texto: "a mais que ontem até esta hora" e "igual a ontem até esta hora". */
  que: string;
  igual: string;
}

export interface JanelaConsultora extends RotulosDoPeriodo {
  atual: Janela;
  anterior: Janela;
}

const ROTULO: Record<IdPeriodoConsultora, RotulosDoPeriodo> = {
  hoje: {
    rotulo: "hoje",
    naFrase: "hoje",
    anteriorNaFrase: "ontem até esta hora",
    que: "que ontem até esta hora",
    igual: "igual a ontem até esta hora",
  },
  ontem: {
    rotulo: "ontem",
    naFrase: "ontem",
    anteriorNaFrase: "anteontem",
    que: "que anteontem",
    igual: "igual a anteontem",
  },
  "7_dias": {
    rotulo: "últimos 7 dias",
    naFrase: "na última semana",
    anteriorNaFrase: "a semana anterior",
    que: "que nos 7 dias anteriores",
    igual: "igual aos 7 dias anteriores",
  },
  "30_dias": {
    rotulo: "últimos 30 dias",
    naFrase: "no último mês",
    anteriorNaFrase: "o mês anterior",
    que: "que nos 30 dias anteriores",
    igual: "igual aos 30 dias anteriores",
  },
  este_mes: {
    rotulo: "este mês",
    naFrase: "este mês",
    anteriorNaFrase: "o mesmo tanto de dias antes",
    que: "que no mesmo tanto de dias antes",
    igual: "igual ao mesmo tanto de dias antes",
  },
  // o anterior do mês passado é o mês-calendário de antes dele, pelo nome (janelaDaConsultora)
  mes_passado: {
    rotulo: "mês passado",
    naFrase: "no mês passado",
    anteriorNaFrase: "o mês anterior",
    que: "que no mês anterior",
    igual: "igual ao mês anterior",
  },
};

const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
] as const;

function periodoDe(id: IdPeriodoConsultora, agora: Date): Periodo | null {
  const hoje = diaLocal(agora);
  const r = (() => {
    switch (id) {
      case "hoje":
        return montarPeriodo("hoje", agora);
      case "7_dias":
        return montarPeriodo("7d", agora);
      case "30_dias":
        return montarPeriodo("30d", agora);
      case "ontem": {
        const ontem = somarDias(hoje, -1);
        return montarPeriodo("personalizado", agora, { inicio: ontem, fim: ontem });
      }
      case "este_mes":
        return montarPeriodo("personalizado", agora, { inicio: primeiroDoMes(hoje), fim: hoje });
      case "mes_passado": {
        const fim = somarDias(primeiroDoMes(hoje), -1);
        return montarPeriodo("personalizado", agora, { inicio: primeiroDoMes(fim), fim });
      }
    }
  })();
  return r.ok ? r.periodo : null;
}

/**
 * As janelas (de, até exclusivo) do período e do anterior. O anterior tem o mesmo tamanho, como no
 * Dashboard ("o mesmo tanto de dias antes" no "este mês"), menos no "mês passado": lá ele é o
 * mês-calendário de antes (São Paulo), e o rótulo diz o nome dele ("que em setembro").
 */
export function janelaDaConsultora(id: IdPeriodoConsultora, agora: Date): JanelaConsultora | null {
  const periodo = periodoDe(id, agora);
  if (!periodo) return null;
  const { atual, anterior } = janelasDoPeriodo(periodo, agora);
  if (id === "mes_passado") {
    const passado = periodo.inicio; // o 1º dia do mês passado
    const retrasado = primeiroDoMes(somarDias(passado, -1));
    const nome = MESES[Number(retrasado.slice(5, 7)) - 1]!;
    return {
      ...ROTULO[id],
      anteriorNaFrase: nome,
      que: `que em ${nome}`,
      igual: `igual a ${nome}`,
      atual,
      anterior: { de: inicioDoDia(retrasado), ate: inicioDoDia(passado) },
    };
  }
  return { ...ROTULO[id], atual, anterior };
}
