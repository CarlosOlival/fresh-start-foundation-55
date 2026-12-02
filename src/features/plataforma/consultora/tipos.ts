// Os tipos que a tela e o servidor da Ciranda consultora trocam (spec, seções 6 e 8).
// Sem nada do servidor: a tela importa daqui.
import type { BotaoTela } from "./telas";
import type { TrocaHistorico } from "./instrucoes";

export type { BotaoTela } from "./telas";
export type { TrocaHistorico } from "./instrucoes";

export interface EntradaPerguntar {
  pergunta: string;
  /** As últimas trocas de texto livre do painel (só na memória da aba). */
  historico: TrocaHistorico[];
  /** A geração da conversa na tela: a resposta volta com ela, e a de geração velha é descartada. */
  geracao: number;
}

export type ErroConsultora =
  | "sem_acesso"
  | "pergunta_invalida"
  | "sem_ia"
  | "chave_fora_de_uso"
  | "sem_credito"
  | "teto"
  | "ocupada"
  | "demorou"
  | "ia_indisponivel"
  | "falha";

export type ResultadoPerguntar =
  | {
      ok: true;
      texto: string;
      telas: BotaoTela[];
      /** false = a resposta foi trocada pela frase segura (a conferência das referências reprovou). */
      conferida: boolean;
      /** Quantas perguntas ainda dá para fazer hoje (nulo sem a informação). */
      restantes: number | null;
      geracao: number;
    }
  | {
      ok: false;
      erro: ErroConsultora;
      geracao: number;
      /** No teto: quando o dia vira (ISO). */
      voltaEm?: string | null;
      restantes?: number | null;
    };

/** "indisponivel" é o do atendente: ele não lê se falta a chave ou se ela foi recusada (seção 3). */
export type MotivoIndisponivel = "sem_ia" | "chave_fora_de_uso" | "indisponivel" | "teto";

export type ResultadoEstado =
  | { ok: true; disponivel: boolean; motivo: MotivoIndisponivel | null; restantes: number | null }
  | { ok: false; erro: "sem_acesso" | "falha" };

/** As funções de servidor da consultora, como a casca as recebe (testes e a bancada passam falsas). */
export interface ServidorConsultora {
  perguntar: (entrada: EntradaPerguntar) => Promise<ResultadoPerguntar>;
  estado: () => Promise<ResultadoEstado>;
}
