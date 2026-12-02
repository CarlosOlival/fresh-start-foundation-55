// Os dados de banco falsos dos testes da Ciranda consultora: as respostas das funções do Dashboard e das
// tabelas que as ferramentas leem, com nomes, telefones e textos de lead de propósito (o redutor não
// pode deixar nada disso sair). Nada vai à rede nem ao banco.
import { criarClienteFalso, type Consulta, type Resposta } from "../../dados/testes/clienteFalso";

export const AGORA = new Date("2026-11-27T15:00:00-03:00");
const atras = (min: number) => new Date(AGORA.getTime() - min * 60_000).toISOString();

export const NOME_LEAD = "Joana Lead Secreta";
export const TELEFONE_LEAD = "5511987650000";
export const NOME_MEMBRO = "Marina Atendente";
export const MOTIVO_RETORNO = "ver o orçamento do apartamento da Joana";

export function periodoJson(fator = 1) {
  return {
    conversas: 20 * fator,
    leadsNovos: 12 * fator,
    recebidas: 140 * fator,
    enviadas: 160 * fator,
    enviadasPorOrigem: { nina: 150 * fator, humano_tela: 8 * fator, humano_celular: 2 * fator },
    primeiraRespostaS: 25,
    respostaNinaS: 18,
    respostaNinaP90S: 60,
    conversasAutonomas: 15 * fator,
    autonomiaPct: 75,
    passados: {
      ninaPassou: 3,
      falha: 2,
      porMotivo: { nina_passou: 3, sem_credito: 1, chave_invalida: 1 },
    },
    series: { conversas: [], recebidas: [], enviadas: [], respostaNinaS: [], custoUsd: null },
  };
}

export const FUNIL_JSON = {
  leadsNovos: 12,
  ganhos: 2,
  cicloMedianoDias: 3.5,
  etapas: [
    {
      etapaId: "e1",
      nome: "Novo",
      ordem: 1,
      tipo: "aberta",
      chegaram: 12,
      avancaram: 8,
      aindaEstao: 3,
      abandonaram: { total: 1, perdido: 1, semResposta: 0 },
      tempoMedianoH: 2,
    },
    {
      etapaId: "e2",
      nome: "Qualificado",
      ordem: 2,
      tipo: "aberta",
      chegaram: 8,
      avancaram: 2,
      aindaEstao: 5,
      abandonaram: { total: 1, perdido: 0, semResposta: 1 },
      tempoMedianoH: 30,
    },
    {
      etapaId: "e3",
      nome: "Ganho",
      ordem: 3,
      tipo: "ganho",
      chegaram: 2,
      avancaram: 0,
      aindaEstao: 2,
      abandonaram: { total: 0, perdido: 0, semResposta: 0 },
      tempoMedianoH: null,
    },
  ],
};

export const PROBLEMAS_JSON = [
  {
    id: "falha_ia:1",
    tipo: "falha_ia",
    quando: atras(120),
    fim: atras(90),
    durMin: 30,
    motivo: "sem_credito",
    quantidade: 4,
    conversasAfetadas: 3,
  },
  {
    id: "falha_ia:2",
    tipo: "falha_ia",
    quando: atras(300),
    fim: atras(300),
    durMin: 0,
    motivo: "audio_sem_transcricao",
    quantidade: 2,
    conversasAfetadas: 2,
  },
  {
    id: "envio:3",
    tipo: "envio",
    quando: atras(400),
    fim: atras(380),
    durMin: 20,
    motivo: null,
    quantidade: 5,
    conversasAfetadas: 0,
  },
  {
    id: "midia:4",
    tipo: "midia",
    quando: atras(500),
    fim: atras(500),
    durMin: 0,
    motivo: null,
    quantidade: 1,
    conversasAfetadas: 0,
  },
  {
    id: "conexao:5",
    tipo: "conexao",
    quando: atras(600),
    fim: atras(580),
    durMin: 20,
    motivo: null,
    quantidade: 1,
    conversasAfetadas: 0,
  },
];

export const AGORA_JSON = {
  aguardando: {
    total: 2,
    maisAntigaDesde: atras(25),
    itens: [
      {
        conversaId: "cv1",
        contatoId: "ct1",
        nome: NOME_LEAD,
        nomeWhatsapp: "Jo",
        telefone: TELEFONE_LEAD,
        motivo: "sem_credito",
        aguardandoDesde: atras(25),
      },
      {
        conversaId: "cv2",
        contatoId: "ct2",
        nome: "Outro Lead",
        nomeWhatsapp: null,
        telefone: "5511900000002",
        motivo: "nina_passou",
        aguardandoDesde: atras(10),
      },
    ],
  },
  naoLidas: { conversas: 3, mensagens: 7 },
  comQuem: { nina: 12, membros: [{ membroId: "m2", nome: NOME_MEMBRO, n: 4 }], celular: 1 },
  ninaAtiva: {
    conversas: 5,
    digitando: { contatoId: "ct1", nome: NOME_LEAD, nomeWhatsapp: null, telefone: TELEFONE_LEAD },
  },
  kanban: [
    { etapaId: "e1", nome: "Novo", tipo: "aberta", n: 6 },
    { etapaId: "e2", nome: "Qualificado", tipo: "aberta", n: 4 },
  ],
  esfriando: 2,
  porEtapa: [
    {
      etapaId: "e1",
      paradosMais7d: 1,
      leads: [
        {
          contatoId: "ct1",
          conversaId: "cv1",
          nome: NOME_LEAD,
          nomeWhatsapp: null,
          telefone: TELEFONE_LEAD,
          etapaDesde: atras(60),
        },
      ],
    },
    { etapaId: "e2", paradosMais7d: 0, leads: [] },
  ],
  ultimaRecebidaEm: atras(5),
  ultimaDaNinaEm: atras(40),
};

export const CUSTO_JSON = {
  total: 1.2345,
  porTipo: { resposta: 0.9, transcricao: 0.1, onboarding: 0.05, fala: 0.1, consultora: 0.0845 },
  semPreco: 1,
  porModelo: [
    { provedor: "anthropic", modelo: "claude-haiku-5-5", usd: 1 },
    { provedor: "openai", modelo: "gpt-transcribe", usd: 0.1 },
  ],
  conversasComNina: 10,
  porConversaUsd: 0.09,
  foraDaCoorteUsd: 0,
};

export const CONTEXTO_LINHA = {
  id: 7,
  numero: 4,
  empresa_oferta:
    "Loja de móveis planejados. Fale com o dono pelo joao@loja.com ou (11) 98765-4321.",
  cliente_ideal: "Famílias reformando",
  preco: "De R$ 3 mil a R$ 40 mil",
  diferenciais: "Projeto em 3D",
  objecoes: "",
  quando_passar_humano: "Quando pedir visita",
  tom_voz: "Próximo e direto",
  horario: "",
  itens: [],
  documentos: ["d1", "d2"],
  origem: "edicao",
  criado_por: null,
  criado_em: atras(60 * 24),
  restaurada_de: null,
};

// AGORA é 15:00 de São Paulo: atras(60 * 20) é ontem às 19:00, e atras(60 * 14) é hoje à 01:00
export const RETORNOS_LINHAS = [
  {
    tipo: "retorno",
    status: "pendente",
    vence_em: atras(-30),
    enviado_em: null,
    resolvido_em: null,
    nao_enviado_motivo: null,
    motivo: MOTIVO_RETORNO,
  },
  {
    tipo: "retorno",
    status: "enviado",
    vence_em: atras(120),
    enviado_em: atras(118),
    resolvido_em: atras(118),
    nao_enviado_motivo: null,
    motivo: "outro",
  },
  {
    tipo: "lembrete",
    status: "pendente",
    vence_em: atras(-90),
    enviado_em: null,
    resolvido_em: null,
    nao_enviado_motivo: null,
    motivo: null,
  },
  {
    tipo: "retorno",
    status: "nao_enviado",
    vence_em: atras(200),
    enviado_em: null,
    resolvido_em: atras(190),
    nao_enviado_motivo: "fora_24h",
    motivo: "outro",
  },
  // venceu ontem e saiu hoje de madrugada: é um envio de hoje (pela data do envio)
  {
    tipo: "retorno",
    status: "enviado",
    vence_em: atras(60 * 20),
    enviado_em: atras(60 * 14),
    resolvido_em: atras(60 * 14),
    nao_enviado_motivo: null,
    motivo: "outro",
  },
  // venceu ontem e fechou hoje sem sair (a equipe estava na conversa)
  {
    tipo: "lembrete",
    status: "nao_enviado",
    vence_em: atras(60 * 20),
    enviado_em: null,
    resolvido_em: atras(60 * 14),
    nao_enviado_motivo: "equipe_na_conversa",
    motivo: null,
  },
  // venceu e saiu ontem: fica fora de hoje
  {
    tipo: "retorno",
    status: "enviado",
    vence_em: atras(60 * 22),
    enviado_em: atras(60 * 21),
    resolvido_em: atras(60 * 21),
    nao_enviado_motivo: null,
    motivo: "outro",
  },
];

/** Os filtros de uma consulta (eq, in, gte, gt, lte, lt) aplicados às linhas, como o banco faria. */
export function filtrarLinhas<T extends Record<string, unknown>>(linhas: T[], c: Consulta): T[] {
  const comparar = (a: unknown, b: unknown) => {
    if (a === null || a === undefined) return null;
    const [x, y] = [Date.parse(String(a)), Date.parse(String(b))];
    if (!Number.isNaN(x) && !Number.isNaN(y) && /T/.test(String(a))) return x - y;
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  };
  return linhas.filter((l) =>
    c.passos.every(([op, col, v]) => {
      const valor = l[col as string];
      const d = comparar(valor, v);
      switch (op) {
        case "eq":
          return valor === v;
        case "in":
          return (v as unknown[]).includes(valor);
        case "gte":
          return d !== null && d >= 0;
        case "gt":
          return d !== null && d > 0;
        case "lte":
          return d !== null && d <= 0;
        case "lt":
          return d !== null && d < 0;
        default:
          return true;
      }
    }),
  );
}

export const CHAVE_LINHA = {
  id: "k1",
  finalidade: "resposta",
  provedor: "anthropic",
  modelo: "claude-opus-5-5",
  status: "ativa",
  ultimos4: "TSTE",
  ultimo_erro: null,
  validada_em: atras(60),
  atualizada_em: atras(60),
  atualizada_por: null,
};

export interface OpcoesBancoFalso {
  papel?: "admin" | "atendente";
  membro?: { id: string; papel: "admin" | "atendente" } | null;
  /** Uma rpc que falha (o nome) e com que mensagem. */
  falhar?: Record<string, string>;
  /** As rpcs que nunca respondem (para o prazo da pergunta). */
  travar?: string[];
  /** O `dashboard_periodo` das duas janelas (a atual e a anterior), no lugar do padrão. */
  periodo?: { atual: unknown; anterior: unknown };
  rpc?: Record<string, unknown>;
}

/** O cliente do usuário (o login da pessoa), com os dados acima. */
export function clienteDoUsuario(opcoes: OpcoesBancoFalso = {}) {
  const papel = opcoes.papel ?? "admin";
  const membro = opcoes.membro === undefined ? { id: "m1", papel } : opcoes.membro;
  return criarClienteFalso({
    uid: "u1",
    rpc: (nome, args): Resposta | Promise<Resposta> | undefined => {
      if (opcoes.falhar?.[nome]) return { data: null, error: { message: opcoes.falhar[nome] } };
      if (opcoes.travar?.includes(nome)) return new Promise<Resposta>(() => {});
      if (opcoes.rpc && nome in opcoes.rpc) return { data: opcoes.rpc[nome], error: null };
      switch (nome) {
        case "dashboard_periodo": {
          // a janela anterior é lida como estava no fim dela (o estado_em é o fim)
          const anterior = args["p_estado_em"] === args["p_ate"];
          if (opcoes.periodo)
            return { data: anterior ? opcoes.periodo.anterior : opcoes.periodo.atual, error: null };
          // o padrão: a anterior com metade dos números
          return { data: periodoJson(anterior ? 0.5 : 1), error: null };
        }
        case "dashboard_funil":
          return { data: FUNIL_JSON, error: null };
        case "dashboard_problemas":
          return { data: PROBLEMAS_JSON, error: null };
        case "dashboard_agora":
          return { data: AGORA_JSON, error: null };
        case "dashboard_custo":
          return papel === "admin"
            ? { data: CUSTO_JSON, error: null }
            : { data: null, error: { message: "sem_acesso" } };
        case "motor_pendencias_com_retornos":
          return {
            data: [{ proximo_em: null, vencido_desde: null, atrasado_desde: null }],
            error: null,
          };
        default:
          return undefined;
      }
    },
    consulta: (c: Consulta): Resposta | undefined => {
      switch (c.tabela) {
        case "membros":
          return { data: membro, error: null };
        case "conexoes":
          return {
            data: {
              id: "cx1",
              nome: "+55 11 90000-0000",
              gateway: "zapi",
              status: "conectada",
              ativa: true,
              oficial: false,
              id_externo: "i",
              ultimo_erro: null,
              criado_em: atras(9999),
              atualizado_em: atras(9999),
            },
            error: null,
          };
        case "configuracao":
          return {
            data: {
              id: 1,
              espera_lote_s: 8,
              espera_lote_max_s: 60,
              onboarding_concluido_em: atras(9999),
              atualizado_em: atras(1),
              worker_visto_em: atras(1),
            },
            error: null,
          };
        case "ia_chaves":
          return papel === "admin"
            ? { data: [CHAVE_LINHA], error: null }
            : { data: [], error: null };
        case "retornos":
          return { data: filtrarLinhas(RETORNOS_LINHAS, c), error: null };
        case "contexto_versoes":
          return { data: CONTEXTO_LINHA, error: null };
        default:
          return undefined;
      }
    },
  });
}
