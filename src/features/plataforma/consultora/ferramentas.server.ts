// As ferramentas da Ciranda consultora (spec, seção 3): só leitura, com o cliente do
// usuário (o login da pessoa: RLS e a conferência de papel das funções do banco), nunca o
// supabaseAdmin. Cada uma reduz o resultado a métricas (valor já formatado e rótulo), aplica a
// neutralização por papel do Dashboard e devolve ao modelo um JSON dentro de <dados>, com o id curto
// da chamada (c1, c2…), que a referência usa. O servidor guarda o que cada chamada devolveu, para
// expandir as referências (referencias.ts). O orçamento é por pergunta: até 6 chamadas e 6.000
// letras somando os resultados; depois dele, a chamada nem lê o banco.
import type { SupabaseClient } from "@supabase/supabase-js";
import { tool, type ToolSet } from "ai";
import { z } from "zod";

import { neutralizar } from "@/features/mensageria/ia/instrucoes";
import type { Database } from "@/integrations/supabase/types";

import { MOTIVO_CURTO } from "../comum/LinhaConversa";
import { dataCurta, diaLocal, horaCurta } from "../comum/tempo";
import { inicioDoDia, somarDias } from "../dashboard/dados/periodo";
import {
  dinheiro,
  duracaoCurta,
  numero,
  numeroUmaCasa,
  porcentagem,
} from "../dashboard/dados/formatar";
import {
  MOTIVOS_DE_CHAVE,
  estaParada,
  incidenteDoBanco,
  situacaoDoBanco,
  soAtrasada,
  tendencia,
  textoProblema,
  type Situacao,
} from "../dashboard/dados/montar";
import { rotuloMotivo } from "../dashboard/dados/papel";
import {
  COLUNAS_CHAVE_IA,
  COLUNAS_CONEXAO,
  COLUNAS_CONFIGURACAO,
  COLUNAS_CONTEXTO,
} from "../dados/colunas";
import {
  lerAgoraBanco,
  lerCustoBanco,
  lerFunilBanco,
  lerPeriodoBanco,
  lerProblemasBanco,
  type PeriodoBanco,
} from "../dados/dashboard";
import { lerPendencias } from "../dados/motor";
import type { ConfiguracaoDados, VersaoContextoBanco } from "../dados/tipos";
import type { ChaveIA, Conexao, MotivoHumano, PapelMembro } from "../exemplo/tipos";
import { defDaMetrica, type NomeFerramenta } from "./catalogo";
import {
  janelaDaConsultora,
  PERIODOS,
  type IdPeriodoConsultora,
  type JanelaConsultora,
} from "./periodo";
import { filtrarPessoal } from "./pessoal";
import type { ChamadaRegistrada, MetricaChamada } from "./referencias";

type Cliente = SupabaseClient<Database>;

/** Até quantas chamadas de ferramenta numa pergunta (um passo pode chamar várias). */
export const MAX_CHAMADAS = 6;
/** O orçamento de letras somando os resultados de todas as ferramentas da pergunta. */
export const ORCAMENTO_LETRAS = 6000;
/** O tamanho máximo de um resultado. */
export const MAX_RESULTADO = 2000;
/** O texto de cada campo do Contexto que vai ao modelo. */
export const MAX_TEXTO_CONTEXTO = 300;

/** O que a pergunta já chamou: as chamadas (para as referências) e o orçamento. */
export interface RegistroPergunta {
  chamadas: Map<string, ChamadaRegistrada>;
  /** As ferramentas usadas, na ordem (as telas de origem dos botões). */
  usadas: NomeFerramenta[];
  letras: number;
  quantas: number;
  /** O orçamento acabou: o próximo passo é a resposta, sem ferramentas. */
  esgotado: boolean;
}

export function novoRegistro(): RegistroPergunta {
  return { chamadas: new Map(), usadas: [], letras: 0, quantas: 0, esgotado: false };
}

export interface ContextoFerramentas {
  cliente: Cliente;
  papel: PapelMembro;
  agora: Date;
}

/** O que uma leitura entrega: as métricas, os textos e os dados sem número para o modelo. */
interface Leitura {
  /** O rótulo do período, para a expansão desambiguar ("últimos 7 dias"). */
  periodo: string | null;
  /** O período sem algarismo, que vai ao modelo para ele escrever na frase ("na última semana"). */
  naFrase?: string;
  metricas: Record<string, MetricaChamada>;
  textos?: Record<string, string>;
  dados?: Record<string, unknown>;
}

class SemAcesso extends Error {}

// ---------------------------------------------------------------------------
// ajudantes
// ---------------------------------------------------------------------------

const iso = (ms: number) => new Date(ms).toISOString();

async function rpc(c: Cliente, nome: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const { data, error } = await (
    c.rpc as (
      n: string,
      a: Record<string, unknown>,
    ) => PromiseLike<{
      data: unknown;
      error: { message?: string } | null;
    }>
  )(nome, args);
  if (error) throw /sem_acesso/.test(error.message ?? "") ? new SemAcesso() : new Error("leitura");
  return data;
}

async function linha<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T | null> {
  const { data, error } = await q;
  if (error) throw new Error("leitura");
  return (data ?? null) as T | null;
}

/** Uma contagem com o rótulo no singular ou no plural. */
const cont = (n: number, um: string, varios: string): MetricaChamada => ({
  valor: numero(n),
  rotulo: n === 1 ? um : varios,
});

/** Um texto de dado (nome de etapa, título): uma linha, neutralizado e cortado. */
const textoDado = (t: string, max = 80) => {
  const limpo = neutralizar(t.replace(/\s+/g, " ").trim());
  return limpo.length > max ? `${limpo.slice(0, max)}…` : limpo;
};

const quando = (ms: number, agora: Date) =>
  diaLocal(ms) === diaLocal(agora) ? horaCurta(ms) : `${dataCurta(ms)} às ${horaCurta(ms)}`;

function janela(periodo: IdPeriodoConsultora, agora: Date): JanelaConsultora {
  const j = janelaDaConsultora(periodo, agora);
  if (!j) throw new Error("periodo");
  return j;
}

/**
 * A variação de uma contagem ou de um tempo, em texto natural: "20% a mais que ontem até esta hora",
 * "0,3% a menos que nos 7 dias anteriores", "igual a ontem até esta hora" (nula sem base para
 * comparar). A conta e o arredondamento são os do Dashboard (`tendencia` e `variacao`): 1 casa, e
 * "igual" só quando ele mostraria "0%".
 */
export function variacaoDe(
  atual: number | null,
  anterior: number | null,
  j: Pick<JanelaConsultora, "que" | "igual">,
): MetricaChamada | null {
  const pct = tendencia(atual, anterior, "subir_bom").variacaoPct;
  if (pct === null) return null;
  if (Math.abs(pct) < 0.05) return { valor: "igual", rotulo: j.igual.replace(/^igual /, "") };
  return { valor: porcentagem(Math.abs(pct)), rotulo: `a ${pct > 0 ? "mais" : "menos"} ${j.que}` };
}

/** A variação de uma porcentagem, em pontos: "5 pontos a mais que ontem até esta hora". */
export function variacaoEmPontos(
  atual: number | null,
  anterior: number | null,
  j: Pick<JanelaConsultora, "que" | "igual">,
): MetricaChamada | null {
  if (atual === null || anterior === null) return null;
  const pp = Math.round((atual - anterior) * 10) / 10;
  if (pp === 0) return { valor: "igual", rotulo: j.igual.replace(/^igual /, "") };
  const abs = Math.abs(pp);
  return {
    valor: `${numeroUmaCasa(abs).replace(/,0$/, "")} ${abs < 2 ? "ponto" : "pontos"}`,
    rotulo: `a ${pp > 0 ? "mais" : "menos"} ${j.que}`,
  };
}

// ---------------------------------------------------------------------------
// as leituras
// ---------------------------------------------------------------------------

/** O motivo que o papel pode ver (o atendente não vê a chave: os dois viram problema_ia). */
function motivoDoPapel(m: MotivoHumano, admin: boolean): string {
  return !admin && MOTIVOS_DE_CHAVE.includes(m) ? "problema_ia" : m;
}

async function lerResumo(cx: ContextoFerramentas, id: IdPeriodoConsultora): Promise<Leitura> {
  const j = janela(id, cx.agora);
  const [a, b] = (await Promise.all([
    rpc(cx.cliente, "dashboard_periodo", {
      p_de: iso(j.atual.de),
      p_ate: iso(j.atual.ate),
      p_estado_em: iso(cx.agora.getTime()),
    }),
    rpc(cx.cliente, "dashboard_periodo", {
      p_de: iso(j.anterior.de),
      p_ate: iso(j.anterior.ate),
      p_estado_em: iso(j.anterior.ate),
    }),
  ]).then((r) => r.map(lerPeriodoBanco))) as [PeriodoBanco, PeriodoBanco];
  const admin = cx.papel === "admin";
  const m: Record<string, MetricaChamada> = {
    conversas: cont(a.conversas, "conversa", "conversas"),
    leads_novos: cont(a.leadsNovos, "lead novo", "leads novos"),
    recebidas: cont(a.recebidas, "mensagem recebida", "mensagens recebidas"),
    enviadas: cont(a.enviadas, "mensagem enviada", "mensagens enviadas"),
    enviadas_nina: cont(
      a.enviadasPorOrigem.nina,
      "mensagem enviada pela Ciranda",
      "mensagens enviadas pela Ciranda",
    ),
    enviadas_tela: cont(
      a.enviadasPorOrigem.humano_tela,
      "mensagem enviada pela equipe na tela",
      "mensagens enviadas pela equipe na tela",
    ),
    enviadas_celular: cont(
      a.enviadasPorOrigem.humano_celular,
      "mensagem enviada pelo celular da empresa",
      "mensagens enviadas pelo celular da empresa",
    ),
    conversas_autonomas: cont(
      a.conversasAutonomas,
      "conversa só com a Ciranda",
      "conversas só com a Ciranda",
    ),
    passados: cont(
      a.passados.ninaPassou + a.passados.falha,
      "conversa passada à equipe",
      "conversas passadas à equipe",
    ),
    passados_decisao: cont(
      a.passados.ninaPassou,
      "conversa que a Ciranda passou à equipe por decisão",
      "conversas que a Ciranda passou à equipe por decisão",
    ),
    passados_falha: cont(
      a.passados.falha,
      "conversa passada à equipe por falha",
      "conversas passadas à equipe por falha",
    ),
  };
  const porMotivo = new Map<string, number>();
  for (const [motivo, n] of Object.entries(a.passados.porMotivo) as [
    MotivoHumano,
    number | undefined,
  ][]) {
    if (!n) continue;
    const chave = motivoDoPapel(motivo, admin);
    porMotivo.set(chave, (porMotivo.get(chave) ?? 0) + n);
  }
  // as variações de cada número contra o período anterior (seção 3 da spec): as contagens, as
  // mensagens por origem, as conversas autônomas, as passagens (e por motivo) e os tempos (com o p90)
  const motivoAnterior = new Map<string, number>();
  for (const [motivo, n] of Object.entries(b.passados.porMotivo) as [
    MotivoHumano,
    number | undefined,
  ][]) {
    if (!n) continue;
    const chave = motivoDoPapel(motivo, admin);
    motivoAnterior.set(chave, (motivoAnterior.get(chave) ?? 0) + n);
  }
  // os motivos de agora e os que só o período anterior teve (agora zero: "100% a menos")
  const motivos = [
    ...porMotivo.keys(),
    ...[...motivoAnterior.keys()].filter((k) => !porMotivo.has(k)),
  ];
  for (const chave of motivos) {
    const nome =
      chave === "problema_ia"
        ? "Problema na IA"
        : rotuloMotivo(MOTIVO_CURTO[chave as MotivoHumano], admin);
    m[`passados_motivo.${chave}`] = cont(
      porMotivo.get(chave) ?? 0,
      `conversa passada à equipe por «${nome}»`,
      `conversas passadas à equipe por «${nome}»`,
    );
  }
  if (a.primeiraRespostaS !== null)
    m["primeira_resposta"] = {
      valor: duracaoCurta(a.primeiraRespostaS),
      rotulo: "até a primeira resposta (mediana)",
    };
  if (a.respostaNinaS !== null)
    m["resposta_nina"] = {
      valor: duracaoCurta(a.respostaNinaS),
      rotulo: "de resposta da Ciranda (mediana)",
    };
  if (a.respostaNinaP90S !== null)
    m["resposta_nina_p90"] = {
      valor: duracaoCurta(a.respostaNinaP90S),
      rotulo: "de resposta da Ciranda (nove em cada dez respondidas até aí)",
    };
  if (a.autonomiaPct !== null)
    m["autonomia"] = {
      valor: porcentagem(a.autonomiaPct),
      rotulo: "das conversas sem ninguém da equipe (autonomia)",
    };
  const varia: [string, number | null, number | null][] = [
    ["conversas", a.conversas, b.conversas],
    ["leads_novos", a.leadsNovos, b.leadsNovos],
    ["recebidas", a.recebidas, b.recebidas],
    ["enviadas", a.enviadas, b.enviadas],
    ["enviadas_nina", a.enviadasPorOrigem.nina, b.enviadasPorOrigem.nina],
    ["enviadas_tela", a.enviadasPorOrigem.humano_tela, b.enviadasPorOrigem.humano_tela],
    ["enviadas_celular", a.enviadasPorOrigem.humano_celular, b.enviadasPorOrigem.humano_celular],
    ["conversas_autonomas", a.conversasAutonomas, b.conversasAutonomas],
    [
      "passados",
      a.passados.ninaPassou + a.passados.falha,
      b.passados.ninaPassou + b.passados.falha,
    ],
    ["passados_decisao", a.passados.ninaPassou, b.passados.ninaPassou],
    ["passados_falha", a.passados.falha, b.passados.falha],
    ...motivos.map((k): [string, number | null, number | null] => [
      `passados_motivo.${k}`,
      porMotivo.get(k) ?? 0,
      motivoAnterior.get(k) ?? 0,
    ]),
    ["primeira_resposta", a.primeiraRespostaS, b.primeiraRespostaS],
    ["resposta_nina", a.respostaNinaS, b.respostaNinaS],
    ["resposta_nina_p90", a.respostaNinaP90S, b.respostaNinaP90S],
  ];
  for (const [chave, x, y] of varia) {
    const v = variacaoDe(x, y, j);
    if (v) m[`${chave}_variacao`] = v;
  }
  const autonomia = variacaoEmPontos(a.autonomiaPct, b.autonomiaPct, j);
  if (autonomia) m["autonomia_variacao"] = autonomia;
  return {
    periodo: j.rotulo,
    naFrase: j.naFrase,
    metricas: m,
    dados: { comparado_com: j.anteriorNaFrase },
  };
}

async function lerFunil(cx: ContextoFerramentas, id: IdPeriodoConsultora): Promise<Leitura> {
  const j = janela(id, cx.agora);
  const f = lerFunilBanco(
    await rpc(cx.cliente, "dashboard_funil", {
      p_de: iso(j.atual.de),
      p_ate: iso(j.atual.ate),
      p_estado_em: iso(cx.agora.getTime()),
    }),
  );
  const perdidos = f.etapas.reduce((s, e) => s + e.abandonaram.perdido, 0);
  const m: Record<string, MetricaChamada> = {
    leads_novos: cont(f.leadsNovos, "lead novo", "leads novos"),
    ganhos: cont(f.ganhos, "venda (ganho)", "vendas (ganhos)"),
    perdidos: cont(perdidos, "lead perdido", "leads perdidos"),
    etapas: cont(f.etapas.length, "etapa no funil", "etapas no funil"),
  };
  if (f.cicloMedianoDias !== null)
    m["ciclo_mediano"] = {
      valor: `${numeroUmaCasa(f.cicloMedianoDias)} dias`,
      rotulo: "até a venda (mediana)",
    };
  const nomes: { n: number; nome: string }[] = [];
  f.etapas.forEach((e, i) => {
    const n = i + 1;
    const nome = textoDado(e.nome, 40);
    nomes.push({ n, nome });
    const k = `etapa_${n}`;
    m[`${k}.chegaram`] = cont(
      e.chegaram,
      `lead chegou à etapa «${nome}»`,
      `leads chegaram à etapa «${nome}»`,
    );
    m[`${k}.avancaram`] = cont(
      e.avancaram,
      `lead avançou da etapa «${nome}»`,
      `leads avançaram da etapa «${nome}»`,
    );
    m[`${k}.ainda_estao`] = cont(
      e.aindaEstao,
      `lead ainda está na etapa «${nome}»`,
      `leads ainda estão na etapa «${nome}»`,
    );
    m[`${k}.abandonaram`] = cont(
      e.abandonaram.total,
      `lead saiu na etapa «${nome}»`,
      `leads saíram na etapa «${nome}»`,
    );
    m[`${k}.perdido`] = cont(
      e.abandonaram.perdido,
      `lead perdido na etapa «${nome}»`,
      `leads perdidos na etapa «${nome}»`,
    );
    m[`${k}.sem_resposta`] = cont(
      e.abandonaram.semResposta,
      `lead sem resposta na etapa «${nome}»`,
      `leads sem resposta na etapa «${nome}»`,
    );
    if (e.tempoMedianoH !== null)
      m[`${k}.tempo_mediano`] = {
        valor: duracaoCurta(e.tempoMedianoH * 3600),
        rotulo: `na etapa «${nome}» (mediana)`,
      };
  });
  return { periodo: j.rotulo, naFrase: j.naFrase, metricas: m, dados: { etapas: nomes } };
}

/** A chave da quantidade de um problema, pelo tipo (o substantivo do catálogo). */
function chaveDaQuantidade(tipo: string, motivo: MotivoHumano | null): [string, string, string] {
  if (tipo === "falha_ia") {
    return motivo === "audio_sem_transcricao"
      ? ["audios", "áudio sem transcrição", "áudios sem transcrição"]
      : ["falhas", "falha da IA", "falhas da IA"];
  }
  if (tipo === "envio") return ["mensagens", "mensagem não entregue", "mensagens não entregues"];
  if (tipo === "midia") return ["midias", "mídia não copiada", "mídias não copiadas"];
  return ["quedas", "queda da conexão", "quedas da conexão"];
}

async function lerProblemas(cx: ContextoFerramentas, id: IdPeriodoConsultora): Promise<Leitura> {
  const j = janela(id, cx.agora);
  const lista = lerProblemasBanco(
    await rpc(cx.cliente, "dashboard_problemas", {
      p_de: iso(j.atual.de),
      p_ate: iso(j.atual.ate),
    }),
  );
  const admin = cx.papel === "admin";
  const m: Record<string, MetricaChamada> = {
    problemas: cont(lista.length, "problema", "problemas"),
  };
  const itens: { n: number; tipo: string; motivo: string | null; titulo: string }[] = [];
  lista.slice(0, 5).forEach((p, i) => {
    const n = i + 1;
    const k = `item_${n}`;
    const [chave, um, varios] = chaveDaQuantidade(p.tipo, p.motivo);
    m[`${k}.${chave}`] = cont(p.quantidade, um, varios);
    m[`${k}.conversas_afetadas`] = cont(
      p.conversasAfetadas,
      "conversa afetada",
      "conversas afetadas",
    );
    if (p.durMin > 0)
      m[`${k}.duracao`] = { valor: duracaoCurta(p.durMin * 60), rotulo: "de duração" };
    const t = Date.parse(p.quando);
    if (Number.isFinite(t)) m[`${k}.quando`] = { valor: quando(t, cx.agora), rotulo: "" };
    // o título é o do Dashboard, com a mesma neutralização por papel (textoProblema)
    const { titulo } = textoProblema(incidenteDoBanco(p), admin);
    itens.push({
      n,
      tipo: p.tipo,
      motivo: p.motivo ? motivoDoPapel(p.motivo, admin) : null,
      titulo: textoDado(titulo, 120),
    });
  });
  return { periodo: j.rotulo, naFrase: j.naFrase, metricas: m, dados: { itens } };
}

async function lerAgora(cx: ContextoFerramentas): Promise<Leitura> {
  const a = lerAgoraBanco(await rpc(cx.cliente, "dashboard_agora"));
  const agoraMs = cx.agora.getTime();
  const m: Record<string, MetricaChamada> = {
    aguardando: cont(
      a.aguardando.total,
      "conversa esperando alguém da equipe",
      "conversas esperando alguém da equipe",
    ),
    nao_lidas_conversas: cont(
      a.naoLidas.conversas,
      "conversa com mensagem não lida",
      "conversas com mensagem não lida",
    ),
    nao_lidas_mensagens: cont(a.naoLidas.mensagens, "mensagem não lida", "mensagens não lidas"),
    com_nina: cont(a.comQuem.nina, "conversa com a Ciranda", "conversas com a Ciranda"),
    com_equipe: cont(
      a.comQuem.membros.reduce((s, x) => s + x.n, 0),
      "conversa com alguém da equipe",
      "conversas com alguém da equipe",
    ),
    no_celular: cont(
      a.comQuem.celular,
      "conversa no celular da empresa",
      "conversas no celular da empresa",
    ),
    nina_ativa: cont(
      a.ninaAtiva.conversas,
      "conversa ativa com a Ciranda",
      "conversas ativas com a Ciranda",
    ),
    esfriando: cont(
      a.esfriando,
      "conversa esfriando (sem resposta do lead há um dia)",
      "conversas esfriando (sem resposta do lead há um dia)",
    ),
    etapas: cont(a.kanban.length, "etapa no quadro", "etapas no quadro"),
  };
  const desde = a.aguardando.maisAntigaDesde ? Date.parse(a.aguardando.maisAntigaDesde) : NaN;
  if (Number.isFinite(desde))
    m["aguardando_mais_antiga"] = {
      valor: duracaoCurta((agoraMs - desde) / 1000),
      rotulo: "de espera da conversa mais antiga",
    };
  const nomes: { n: number; nome: string }[] = [];
  a.kanban.forEach((e, i) => {
    const n = i + 1;
    const nome = textoDado(e.nome, 40);
    nomes.push({ n, nome });
    m[`etapa_${n}.leads`] = cont(e.n, `lead na etapa «${nome}»`, `leads na etapa «${nome}»`);
    const parados = a.porEtapa.find((p) => p.etapaId === e.etapaId)?.paradosMais7d;
    if (parados !== undefined)
      m[`etapa_${n}.parados_7d`] = cont(
        parados,
        `lead parado há mais de uma semana na etapa «${nome}»`,
        `leads parados há mais de uma semana na etapa «${nome}»`,
      );
  });
  return { periodo: "agora", metricas: m, dados: { etapas: nomes } };
}

async function lerSituacao(cx: ContextoFerramentas): Promise<Leitura> {
  const admin = cx.papel === "admin";
  const c = cx.cliente;
  const [agoraBanco, conexao, configuracao, pendencias, chaves] = await Promise.all([
    rpc(c, "dashboard_agora").then(lerAgoraBanco),
    linha<Conexao>(c.from("conexoes").select(COLUNAS_CONEXAO).eq("ativa", true).maybeSingle()),
    linha<ConfiguracaoDados>(
      c.from("configuracao").select(COLUNAS_CONFIGURACAO).eq("id", 1).maybeSingle(),
    ),
    rpc(c, "motor_pendencias_com_retornos").then(lerPendencias),
    admin
      ? linha<ChaveIA[]>(c.from("ia_chaves").select(COLUNAS_CHAVE_IA).neq("status", "removida"))
      : Promise.resolve([] as ChaveIA[]),
  ]);
  const agoraMs = cx.agora.getTime();
  const sit: Situacao = situacaoDoBanco({
    agora: agoraBanco,
    conexao,
    chaves: chaves ?? [],
    admin,
    configuracao,
    configuracaoConhecida: configuracao,
    motor: pendencias,
    agoraMs,
  });
  const estado = estaParada(sit) ? "parada" : soAtrasada(sit) ? "atrasada" : "atendendo";
  const motivos: string[] = [];
  let desde: number | null = null;
  if (sit.motorParado?.onboarding) motivos.push("onboarding_aberto");
  if (sit.whatsCaiu) {
    motivos.push("whatsapp_caiu");
    desde = sit.whatsCaiu.caiuEm;
  }
  if (sit.ia) {
    motivos.push(
      admin
        ? { sem_credito: "sem_credito", invalida: "chave_invalida", removida: "sem_chave" }[
            sit.ia.motivo
          ]
        : "problema_ia",
    );
    desde = desde ?? sit.ia.parouEm;
  }
  if (sit.motorParado && !sit.motorParado.onboarding) {
    motivos.push("motor_atrasado");
    desde = desde ?? sit.motorParado.desde;
  }
  const m: Record<string, MetricaChamada> = {};
  if (desde !== null) m["desde"] = { valor: quando(desde, cx.agora), rotulo: "" };
  if (estado === "atrasada" && sit.motorParado?.desde) {
    m["atrasada_ha"] = {
      valor: duracaoCurta((agoraMs - sit.motorParado.desde) / 1000),
      rotulo: "de atraso",
    };
  }
  const explicacao =
    estado === "atendendo"
      ? "A Ciranda está atendendo normalmente."
      : estado === "atrasada"
        ? "A Ciranda segue respondendo, com atraso."
        : admin
          ? "A Ciranda parou: veja o motivo na Configuração."
          : "A Ciranda está com um problema técnico; o admin já pode ver.";
  return { periodo: null, metricas: m, dados: { estado, motivos, explicacao } };
}

const PENDENTES = ["pendente", "em_rodada", "saindo"] as const;
const STATUS_PENDENTE = new Set<string>(PENDENTES);

async function lerRetornosHoje(cx: ContextoFerramentas): Promise<Leitura> {
  const hoje = diaLocal(cx.agora);
  const de = iso(inicioDoDia(hoje));
  const ate = iso(inicioDoDia(somarDias(hoje, 1)));
  type LinhaRetorno = {
    tipo: string;
    status: string;
    vence_em: string;
    nao_enviado_motivo: string | null;
  };
  const colunas = "tipo, status, vence_em, nao_enviado_motivo";
  const ler = (q: PromiseLike<{ data: unknown; error: unknown }>) =>
    linha<LinhaRetorno[]>(q).then((x) => x ?? []);
  // cada evento pela data dele (seção 3): os pendentes que vencem hoje, os enviados hoje (enviado_em) e
  // os que fecharam hoje sem sair (resolvido_em)
  const [pendentes, enviados, naoEnviados] = await Promise.all([
    ler(
      cx.cliente
        .from("retornos")
        .select(colunas)
        .in("status", [...PENDENTES])
        .gte("vence_em", de)
        .lt("vence_em", ate)
        .order("vence_em", { ascending: true })
        .limit(1000),
    ),
    ler(
      cx.cliente
        .from("retornos")
        .select(colunas)
        .eq("status", "enviado")
        .gte("enviado_em", de)
        .lt("enviado_em", ate)
        .limit(1000),
    ),
    ler(
      cx.cliente
        .from("retornos")
        .select(colunas)
        .eq("status", "nao_enviado")
        .gte("resolvido_em", de)
        .lt("resolvido_em", ate)
        .limit(1000),
    ),
  ]);
  const linhas = [...pendentes, ...enviados, ...naoEnviados];
  const conta = (tipo: string, f: (s: string) => boolean) =>
    linhas.filter((l) => l.tipo === tipo && f(l.status)).length;
  const m: Record<string, MetricaChamada> = {
    retornos_pendentes: cont(
      conta("retorno", (s) => STATUS_PENDENTE.has(s)),
      "retorno marcado pendente",
      "retornos marcados pendentes",
    ),
    retornos_enviados: cont(
      conta("retorno", (s) => s === "enviado"),
      "retorno enviado",
      "retornos enviados",
    ),
    lembretes_pendentes: cont(
      conta("lembrete", (s) => STATUS_PENDENTE.has(s)),
      "lembrete pendente",
      "lembretes pendentes",
    ),
    lembretes_enviados: cont(
      conta("lembrete", (s) => s === "enviado"),
      "lembrete enviado",
      "lembretes enviados",
    ),
  };
  const porMotivo = new Map<string, number>();
  for (const l of linhas) {
    if (l.status === "nao_enviado" && l.nao_enviado_motivo)
      porMotivo.set(l.nao_enviado_motivo, (porMotivo.get(l.nao_enviado_motivo) ?? 0) + 1);
  }
  for (const [motivo, n] of porMotivo) {
    m[`nao_enviados.${motivo}`] = cont(
      n,
      `retorno não enviado (${motivo.replace(/_/g, " ")})`,
      `retornos não enviados (${motivo.replace(/_/g, " ")})`,
    );
  }
  pendentes
    .filter((l) => Date.parse(l.vence_em) >= cx.agora.getTime())
    .slice(0, 5)
    .forEach((l, i) => {
      m[`proximo_${i + 1}`] = {
        valor: horaCurta(Date.parse(l.vence_em)),
        rotulo: l.tipo === "retorno" ? "(retorno)" : "(lembrete)",
      };
    });
  return { periodo: "hoje", metricas: m };
}

const CAMPOS = [
  "empresa_oferta",
  "cliente_ideal",
  "preco",
  "diferenciais",
  "objecoes",
  "quando_passar_humano",
  "tom_voz",
  "horario",
] as const;

async function lerContexto(cx: ContextoFerramentas): Promise<Leitura> {
  const v = await linha<VersaoContextoBanco & { documentos?: unknown }>(
    cx.cliente
      .from("contexto_versoes")
      .select(COLUNAS_CONTEXTO)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
  );
  const m: Record<string, MetricaChamada> = {};
  const textos: Record<string, string> = {};
  const vazios: string[] = [];
  for (const campo of CAMPOS) {
    const bruto = (v?.[campo] ?? "").trim();
    if (!bruto) {
      vazios.push(campo);
      continue;
    }
    const t = neutralizar(filtrarPessoal(bruto));
    textos[campo] = t.length > MAX_TEXTO_CONTEXTO ? `${t.slice(0, MAX_TEXTO_CONTEXTO)}…` : t;
    m[`${campo}_tamanho`] = cont(bruto.length, "letra", "letras");
  }
  m["campos_preenchidos"] = cont(
    CAMPOS.length - vazios.length,
    "campo preenchido",
    "campos preenchidos",
  );
  m["campos_vazios"] = cont(vazios.length, "campo vazio", "campos vazios");
  if (v?.numero)
    m["versao"] = { valor: numero(v.numero), rotulo: "(o número da versão do Contexto)" };
  const docs = Array.isArray(v?.documentos) ? v.documentos.length : 0;
  m["documentos"] = cont(docs, "documento no Contexto", "documentos no Contexto");
  if (v?.criado_em)
    m["atualizado_em"] = {
      valor: dataCurta(Date.parse(v.criado_em)),
      rotulo: "(quando a versão foi salva)",
    };
  return { periodo: null, metricas: m, textos, dados: { campos_vazios: vazios } };
}

async function lerCusto(cx: ContextoFerramentas, id: IdPeriodoConsultora): Promise<Leitura> {
  if (cx.papel !== "admin") throw new SemAcesso();
  const j = janela(id, cx.agora);
  const c = lerCustoBanco(
    await rpc(cx.cliente, "dashboard_custo", { p_de: iso(j.atual.de), p_ate: iso(j.atual.ate) }),
  );
  const m: Record<string, MetricaChamada> = {
    total: { valor: dinheiro(c.total), rotulo: "de custo da IA (total)" },
    "tipo.resposta": { valor: dinheiro(c.porTipo.resposta), rotulo: "nas respostas aos leads" },
    "tipo.transcricao": {
      valor: dinheiro(c.porTipo.transcricao),
      rotulo: "nas transcrições de áudio",
    },
    "tipo.onboarding": { valor: dinheiro(c.porTipo.onboarding), rotulo: "no onboarding" },
    "tipo.fala": { valor: dinheiro(c.porTipo.fala), rotulo: "na voz da Ciranda" },
    "tipo.consultora": {
      valor: dinheiro(c.porTipo.consultora),
      rotulo: "nas perguntas a mim (a consultora)",
    },
    sem_preco: cont(
      c.semPreco,
      "chamada sem preço (fora da conta)",
      "chamadas sem preço (fora da conta)",
    ),
    modelos: cont(c.porModelo.length, "modelo com gasto", "modelos com gasto"),
    conversas_com_nina: cont(
      c.conversasComNina,
      "conversa respondida pela Ciranda",
      "conversas respondidas pela Ciranda",
    ),
  };
  if (c.porConversaUsd !== null)
    m["por_conversa"] = {
      valor: dinheiro(c.porConversaUsd),
      rotulo: "por conversa respondida pela Ciranda",
    };
  c.porModelo.slice(0, 3).forEach((x, i) => {
    m[`modelo_${i + 1}.usd`] = {
      valor: dinheiro(x.usd),
      rotulo: `no modelo ${textoDado(x.modelo, 60)}`,
    };
  });
  return { periodo: j.rotulo, naFrase: j.naFrase, metricas: m };
}

// ---------------------------------------------------------------------------
// o resultado, o corte e o orçamento
// ---------------------------------------------------------------------------

const RE_INDICE = /^(?:etapa|item|modelo|proximo)_([0-9]+)/;

/** Corta o resultado no limite: tira os itens de índice mais alto (e marca `cortado`). */
function cortar(
  obj: Record<string, unknown>,
  metricas: Record<string, MetricaChamada>,
  limite: number,
): string {
  let json = JSON.stringify(obj);
  while (json.length > limite) {
    const indices = Object.keys(metricas)
      .map((k) => Number(RE_INDICE.exec(k)?.[1] ?? NaN))
      .filter(Number.isFinite);
    if (!indices.length) break;
    const maior = Math.max(...indices);
    const valores = obj["metricas"] as Record<string, string>;
    for (const k of Object.keys(metricas)) {
      if (Number(RE_INDICE.exec(k)?.[1]) !== maior) continue;
      delete metricas[k];
      delete valores[k];
    }
    for (const lista of ["etapas", "itens"]) {
      const v = obj[lista];
      if (Array.isArray(v)) obj[lista] = v.filter((x: { n?: number }) => x.n !== maior);
    }
    obj["cortado"] = true;
    json = JSON.stringify(obj);
  }
  const textos = obj["textos"] as Record<string, string> | undefined;
  if (json.length > limite && textos) {
    for (const k of Object.keys(textos)) textos[k] = `${textos[k]!.slice(0, 100)}…`;
    obj["cortado"] = true;
    json = JSON.stringify(obj);
  }
  return json;
}

/** Tira do registro as métricas fora do catálogo (a defesa: o teste do catálogo as pega antes). */
function noCatalogo(ferramenta: NomeFerramenta, metricas: Record<string, MetricaChamada>) {
  for (const k of Object.keys(metricas)) if (!defDaMetrica(ferramenta, k)) delete metricas[k];
}

/**
 * A promessa até o prazo da pergunta: com o sinal abortado, desiste (nem a ferramenta nem o provedor
 * seguram a pergunta). A promessa recebida já está em andamento: ela sempre ganha tratamento, em todos
 * os caminhos. Largada no prazo, a rejeição dela vai para o log com código e nunca vira um
 * `unhandledRejection` (que derrubaria o processo do Node).
 */
export function ateOPrazo<T>(
  p: Promise<T>,
  sinal: AbortSignal | undefined,
  codigo = "promessa",
): Promise<T> {
  let largada = false;
  p.catch(() => {
    if (largada) console.warn(`[consultora] ${codigo}_falhou_depois_do_prazo`);
  });
  if (!sinal) return p;
  if (sinal.aborted) {
    largada = true;
    return Promise.reject(new Error("prazo"));
  }
  return new Promise<T>((ok, erro) => {
    const parar = () => {
      largada = true;
      erro(new Error("prazo"));
    };
    sinal.addEventListener("abort", parar, { once: true });
    p.then(ok, erro).finally(() => sinal.removeEventListener("abort", parar));
  });
}

async function executar(
  nome: NomeFerramenta,
  registro: RegistroPergunta,
  ler: () => Promise<Leitura>,
  sinal?: AbortSignal,
): Promise<string> {
  const id = `c${registro.quantas + 1}`;
  registro.quantas += 1;
  const embrulhar = (obj: Record<string, unknown>) =>
    `<dados fonte="${nome}">${JSON.stringify(obj)}</dados>`;
  if (registro.quantas > MAX_CHAMADAS || registro.letras >= ORCAMENTO_LETRAS) {
    registro.esgotado = true;
    return embrulhar({ chamada: id, erro: "orcamento" });
  }
  // o prazo já acabou (o AI SDK ainda pode chamar a ferramenta com uma resposta tardia do provedor):
  // a leitura nem começa
  if (sinal?.aborted) return embrulhar({ chamada: id, erro: "falhou" });
  if (!registro.usadas.includes(nome)) registro.usadas.push(nome);
  let leitura: Leitura;
  try {
    leitura = await ateOPrazo(ler(), sinal, "leitura");
  } catch (e) {
    return embrulhar({ chamada: id, erro: e instanceof SemAcesso ? "sem_acesso" : "falhou" });
  }
  const metricas = { ...leitura.metricas };
  noCatalogo(nome, metricas);
  // ao modelo vai só o valor de cada métrica (a chave já diz o que é); o rótulo fica no registro,
  // para a expansão. O período vai sem algarismo, para o modelo o escrever na frase.
  const naFrase = leitura.naFrase ?? leitura.periodo;
  const obj: Record<string, unknown> = {
    chamada: id,
    ...(naFrase ? { periodo: naFrase } : {}),
    metricas: Object.fromEntries(Object.entries(metricas).map(([k, v]) => [k, v.valor])),
    ...(leitura.textos && Object.keys(leitura.textos).length
      ? { textos: { ...leitura.textos } }
      : {}),
    ...(leitura.dados ?? {}),
  };
  const limite = Math.min(MAX_RESULTADO, ORCAMENTO_LETRAS - registro.letras);
  const json = cortar(obj, metricas, limite);
  // nem cortado coube no que sobra do orçamento: não entrega nada, e o próximo passo é a resposta
  if (json.length > limite) {
    registro.esgotado = true;
    return embrulhar({ chamada: id, erro: "orcamento" });
  }
  registro.letras += json.length;
  if (registro.letras >= ORCAMENTO_LETRAS || registro.quantas >= MAX_CHAMADAS)
    registro.esgotado = true;
  registro.chamadas.set(id, {
    id,
    ferramenta: nome,
    periodo: leitura.periodo,
    metricas,
    textos: (obj["textos"] as Record<string, string> | undefined) ?? {},
  });
  return `<dados fonte="${nome}">${json}</dados>`;
}

const PERIODO = z
  .enum(PERIODOS)
  .describe(
    "O período: hoje, ontem, 7_dias, 30_dias, este_mes ou mes_passado (no horário de Brasília).",
  );

/** As ferramentas do papel (o atendente não tem a de custo). */
export function criarFerramentas(cx: ContextoFerramentas, registro: RegistroPergunta): ToolSet {
  const ferramentas: ToolSet = {
    resumo_periodo: tool({
      description:
        "Os números do atendimento num período: conversas, leads novos, mensagens, tempo de resposta, autonomia, conversas passadas à equipe, e a variação contra o período anterior.",
      inputSchema: z.object({ periodo: PERIODO }),
      execute: ({ periodo }, o) =>
        executar("resumo_periodo", registro, () => lerResumo(cx, periodo), o?.abortSignal),
    }),
    funil: tool({
      description:
        "O funil dos leads que chegaram no período, por etapa: quantos chegaram, avançaram, ainda estão e saíram; as vendas.",
      inputSchema: z.object({ periodo: PERIODO }),
      execute: ({ periodo }, o) =>
        executar("funil", registro, () => lerFunil(cx, periodo), o?.abortSignal),
    }),
    problemas: tool({
      description:
        "Os problemas do período: falhas da IA, mensagens não entregues, mídias não copiadas e quedas do WhatsApp.",
      inputSchema: z.object({ periodo: PERIODO }),
      execute: ({ periodo }, o) =>
        executar("problemas", registro, () => lerProblemas(cx, periodo), o?.abortSignal),
    }),
    agora: tool({
      description:
        "A foto de agora: conversas esperando alguém da equipe, não lidas, com quem está cada conversa e os leads por etapa do quadro.",
      inputSchema: z.object({}),
      execute: (_e, o) => executar("agora", registro, () => lerAgora(cx), o?.abortSignal),
    }),
    situacao: tool({
      description: "Se a Ciranda está atendendo, atrasada ou parada agora, e o motivo.",
      inputSchema: z.object({}),
      execute: (_e, o) => executar("situacao", registro, () => lerSituacao(cx), o?.abortSignal),
    }),
    retornos_hoje: tool({
      description:
        "Os retornos e lembretes que a Ciranda tem para hoje: quantos, os próximos horários, os enviados e os não enviados.",
      inputSchema: z.object({}),
      execute: (_e, o) =>
        executar("retornos_hoje", registro, () => lerRetornosHoje(cx), o?.abortSignal),
    }),
    contexto: tool({
      description:
        "O Contexto (o que a Ciranda sabe da empresa): os campos preenchidos e vazios, o texto de cada campo e os documentos.",
      inputSchema: z.object({}),
      execute: (_e, o) => executar("contexto", registro, () => lerContexto(cx), o?.abortSignal),
    }),
  };
  if (cx.papel === "admin") {
    ferramentas["custo"] = tool({
      description:
        "O custo da IA no período (só o admin): total, por tipo, por conversa e por modelo, em dólar.",
      inputSchema: z.object({ periodo: PERIODO }),
      execute: ({ periodo }, o) =>
        executar("custo", registro, () => lerCusto(cx, periodo), o?.abortSignal),
    });
  }
  return ferramentas;
}
