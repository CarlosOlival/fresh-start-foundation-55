// As sugestões por regra do painel "Fale com a Ciranda" (spec, seção 5): sem IA, na
// ordem de prioridade, no máximo 4, com o recheio de perguntas prontas (com a consultora) ou dos
// atalhos (sem ela), e a situação pelas regras do Dashboard.
import { describe, expect, it } from "vitest";

import type { Conversa } from "../exemplo/tipos";
import { campoVazioDo, situacaoDaCasca } from "./situacao";
import { sugestoesDoPainel, type EntradaSugestoes } from "./sugestoes";

const AGORA = Date.parse("2026-11-27T15:00:00-03:00");
const min = (m: number) => AGORA - m * 60_000;

function entrada(e: Partial<EntradaSugestoes> = {}): EntradaSugestoes {
  return {
    papel: "admin",
    consultora: true,
    semChave: false,
    situacao: { estado: "atendendo", motivo: null, desde: null },
    aguardando: { total: 0, maisAntigaDesde: null },
    retornosHoje: null,
    campoVazio: null,
    respostas: { tom_voz: "Próximo e direto" },
    agoraMs: AGORA,
    ...e,
  };
}

const rotulos = (e: EntradaSugestoes) => sugestoesDoPainel(e).map((s) => s.rotulo);

describe("consultora: as sugestões por regra", () => {
  it("tudo em dia, com a consultora: as perguntas prontas (a de custo só para o admin), que vão para o campo", () => {
    expect(rotulos(entrada())).toEqual([
      "Como foi a semana?",
      "Teve algum problema hoje?",
      "Quanto a IA custou este mês?",
    ]);
    expect(rotulos(entrada({ papel: "atendente" }))).toEqual([
      "Como foi a semana?",
      "Teve algum problema hoje?",
    ]);
    expect(sugestoesDoPainel(entrada())[0]).toMatchObject({
      tipo: "pergunta",
      texto: "Como foi a semana?",
    });
  });

  it("sem a consultora: os atalhos de hoje, sem o 'Pause o atendimento'", () => {
    expect(rotulos(entrada({ consultora: false }))).toEqual([
      "Como estão meus leads hoje?",
      "Quero te ensinar algo novo sobre a empresa",
      "Revise como você está falando",
    ]);
  });

  it("a prioridade: parada, esperando, cérebro, atrasada, retornos, Contexto; no máximo 4", () => {
    const tudo = entrada({
      situacao: { estado: "parada", motivo: "whatsapp_caiu", desde: min(30) },
      aguardando: { total: 3, maisAntigaDesde: min(25) },
      semChave: true,
      retornosHoje: { total: 4, proximo: AGORA + 30 * 60_000 },
      campoVazio: "preco",
    });
    expect(rotulos(tudo)).toEqual([
      "Por que a Ciranda parou?",
      "3 conversas esperam você",
      "Configurar o cérebro",
      "Retornos de hoje",
    ]);
    const [parou, esperam, , retornos] = sugestoesDoPainel(tudo);
    expect(parou).toMatchObject({
      tipo: "resposta",
      area: "configuracao",
      botao: "Abrir a Configuração",
    });
    expect(parou!.tipo === "resposta" && parou!.texto).toBe(
      "O WhatsApp está desconectado desde 14:30. Reconecte no cartão WhatsApp da Configuração.",
    );
    expect(esperam).toMatchObject({
      texto: "São 3 conversas esperando alguém da equipe. A mais antiga espera há 25 min.",
      area: "chat",
    });
    expect(retornos).toMatchObject({
      texto: "Hoje a Ciranda tem 4 retornos marcados. O próximo é às 15:30.",
      area: "chat",
    });
  });

  it("o atendente: o motivo genérico da parada, sem Configuração, sem cérebro e sem Contexto", () => {
    const s = sugestoesDoPainel(
      entrada({
        papel: "atendente",
        situacao: { estado: "parada", motivo: "problema_ia", desde: null },
        semChave: true,
        campoVazio: "preco",
      }),
    );
    expect(s[0]).toMatchObject({
      rotulo: "Por que a Ciranda parou?",
      texto: "A Ciranda está com um problema técnico; o admin já pode ver.",
      area: "dashboard",
    });
    expect(s.some((x) => x.tipo === "resposta" && x.area === "configuracao")).toBe(false);
    expect(s.some((x) => /cérebro|Contexto/.test(x.rotulo))).toBe(false);
  });

  it("a atrasada, uma conversa só esperando e o campo vazio do Contexto", () => {
    const s = sugestoesDoPainel(
      entrada({
        consultora: false,
        situacao: { estado: "atrasada", motivo: null, desde: min(5) },
        aguardando: { total: 1, maisAntigaDesde: min(3) },
        campoVazio: "horario",
      }),
    );
    expect(s.map((x) => x.rotulo)).toEqual([
      "1 conversa espera você",
      "A Ciranda está atrasada?",
      "Falta o horário no Contexto",
      "Como estão meus leads hoje?",
    ]);
    expect(s[0]).toMatchObject({ texto: "É uma conversa esperando alguém da equipe, há 3 min." });
    expect(s[2]).toMatchObject({
      texto:
        "Sem o horário, a Ciranda responde com menos certeza e passa mais conversas para a equipe.",
      area: "contexto",
    });
  });
});

describe("consultora: a situação da casca (as regras do Dashboard)", () => {
  const conexao = {
    id: "cx",
    nome: "n",
    gateway: "zapi",
    status: "conectada",
    ativa: true,
    oficial: false,
    id_externo: "i",
    ultimo_erro: null,
    criado_em: "",
    atualizado_em: "",
  } as const;
  const configuracao = {
    id: 1,
    espera_lote_s: 8,
    espera_lote_max_s: 60,
    onboarding_concluido_em: "2026-11-01T00:00:00Z",
    atualizado_em: "",
    worker_visto_em: "",
  } as never;
  const paradaPorCredito = [
    {
      id: "cv",
      contato_id: "ct",
      motivo_humano: "sem_credito",
      aguardando_humano_desde: new Date(min(10)).toISOString(),
    },
  ] as unknown as Conversa[];
  const base = {
    aguardando: paradaPorCredito,
    conexao,
    chaves: [],
    configuracao,
    motor: undefined,
    agoraMs: AGORA,
  };

  it("o atendente infere a IA parada pela conversa parada depois da última resposta da Ciranda", () => {
    expect(
      situacaoDaCasca({
        ...base,
        papel: "atendente",
        ultimaDaNinaEm: new Date(min(60)).toISOString(),
      }),
    ).toMatchObject({
      estado: "parada",
      motivo: "problema_ia",
    });
    // a Ciranda respondeu depois: a conversa parada é antiga
    expect(
      situacaoDaCasca({
        ...base,
        papel: "atendente",
        ultimaDaNinaEm: new Date(min(1)).toISOString(),
      }),
    ).toMatchObject({ estado: "atendendo" });
    // sem saber a última resposta, não afirma a parada
    expect(
      situacaoDaCasca({ ...base, papel: "atendente", ultimaDaNinaEm: undefined }),
    ).toMatchObject({ estado: "atendendo" });
  });

  it("o admin lê a chave; sem conexão nem configuração lidas, não afirma nada", () => {
    const chave = {
      id: "k",
      finalidade: "resposta",
      provedor: "anthropic",
      modelo: "m",
      status: "sem_credito",
      ultimos4: "x",
      ultimo_erro: null,
      validada_em: null,
      atualizada_em: new Date(min(20)).toISOString(),
      atualizada_por: null,
    } as never;
    expect(
      situacaoDaCasca({ ...base, papel: "admin", chaves: [chave], ultimaDaNinaEm: null }),
    ).toMatchObject({ estado: "parada", motivo: "sem_credito" });
    expect(
      situacaoDaCasca({ ...base, papel: "admin", conexao: undefined, ultimaDaNinaEm: null }),
    ).toBeNull();
    expect(
      situacaoDaCasca({ ...base, papel: "admin", conexao: null, ultimaDaNinaEm: null }),
    ).toMatchObject({ estado: "parada", motivo: "whatsapp_caiu" });
  });

  it("o campo vazio do Contexto: o preço primeiro; sem versão, nada", () => {
    expect(campoVazioDo(null)).toBeNull();
    expect(campoVazioDo({ preco: "", horario: "" } as never)).toBe("preco");
    expect(campoVazioDo({ preco: "R$ 10", horario: " " } as never)).toBe("horario");
  });
});
