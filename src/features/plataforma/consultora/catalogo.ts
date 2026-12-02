// O catálogo das métricas da Ciranda consultora (spec, seção 3): cada métrica que
// uma ferramenta devolve, com o tipo dela e, nas contagens, o substantivo que ela conta (singular,
// plural e sinônimos). A lista de substantivos contáveis da conferência das referências (seção 7)
// sai daqui: a métrica nova que conta outra coisa já traz a palavra nova para a lista.
// Puro: sem banco, sem rede.

export type NomeFerramenta =
  | "resumo_periodo"
  | "funil"
  | "problemas"
  | "agora"
  | "situacao"
  | "retornos_hoje"
  | "contexto"
  | "custo";

export const FERRAMENTAS: readonly NomeFerramenta[] = [
  "resumo_periodo",
  "funil",
  "problemas",
  "agora",
  "situacao",
  "retornos_hoje",
  "contexto",
  "custo",
];

export type TipoMetrica = "contagem" | "dinheiro" | "tempo" | "porcentagem" | "horario" | "data";

export interface Palavra {
  singular: string;
  plural: string;
}

export interface Substantivo extends Palavra {
  /** Os outros nomes da mesma coisa (os que o Dashboard usa nas frases dele). */
  sinonimos?: readonly Palavra[];
}

export interface DefMetrica {
  /** A chave dentro da chamada; `<n>` é um número, `<motivo>`, `<tipo>` e `<campo>` são nomes. */
  padrao: string;
  tipo: TipoMetrica;
  /** Só nas contagens: o que a métrica conta. */
  substantivo?: Substantivo;
}

const p = (singular: string, plural: string): Palavra => ({ singular, plural });

const LEAD: Substantivo = {
  ...p("lead", "leads"),
  sinonimos: [p("contato", "contatos"), p("cliente", "clientes"), p("pessoa", "pessoas")],
};
const CONVERSA: Substantivo = p("conversa", "conversas");
const PASSADOS: Substantivo = { ...CONVERSA, sinonimos: [p("passagem", "passagens")] };
const MENSAGEM: Substantivo = p("mensagem", "mensagens");
const ENVIO: Substantivo = {
  ...MENSAGEM,
  sinonimos: [p("envio", "envios"), p("erro", "erros"), p("falha", "falhas")],
};

const contagem = (padrao: string, substantivo: Substantivo): DefMetrica => ({
  padrao,
  tipo: "contagem",
  substantivo,
});
const de = (tipo: Exclude<TipoMetrica, "contagem">, ...padroes: string[]): DefMetrica[] =>
  padroes.map((padrao) => ({ padrao, tipo }));

/** As métricas de cada ferramenta (as chaves que ela devolve). */
export const CATALOGO: Readonly<Record<NomeFerramenta, readonly DefMetrica[]>> = {
  resumo_periodo: [
    // as variações antes: "passados_motivo.<motivo>" também casaria com "…_variacao"
    ...de("porcentagem", "autonomia", "<campo>_variacao", "passados_motivo.<motivo>_variacao"),
    contagem("conversas", CONVERSA),
    contagem("conversas_autonomas", CONVERSA),
    contagem("passados", PASSADOS),
    contagem("passados_decisao", PASSADOS),
    contagem("passados_falha", PASSADOS),
    contagem("passados_motivo.<motivo>", PASSADOS),
    contagem("leads_novos", LEAD),
    contagem("recebidas", MENSAGEM),
    contagem("enviadas", MENSAGEM),
    contagem("enviadas_nina", MENSAGEM),
    contagem("enviadas_tela", MENSAGEM),
    contagem("enviadas_celular", MENSAGEM),
    ...de("tempo", "primeira_resposta", "resposta_nina", "resposta_nina_p90"),
  ],
  funil: [
    contagem("leads_novos", LEAD),
    contagem("etapa_<n>.chegaram", LEAD),
    contagem("etapa_<n>.avancaram", LEAD),
    contagem("etapa_<n>.ainda_estao", LEAD),
    contagem("etapa_<n>.abandonaram", LEAD),
    contagem("etapa_<n>.sem_resposta", LEAD),
    contagem("etapa_<n>.perdido", {
      ...LEAD,
      sinonimos: [...(LEAD.sinonimos ?? []), p("perdido", "perdidos"), p("perda", "perdas")],
    }),
    contagem("ganhos", { ...p("ganho", "ganhos"), sinonimos: [p("venda", "vendas")] }),
    contagem("perdidos", { ...p("perda", "perdas"), sinonimos: [p("perdido", "perdidos")] }),
    contagem("etapas", p("etapa", "etapas")),
    ...de("tempo", "ciclo_mediano", "etapa_<n>.tempo_mediano"),
  ],
  problemas: [
    contagem("problemas", p("problema", "problemas")),
    contagem("item_<n>.falhas", { ...p("falha", "falhas"), sinonimos: [p("erro", "erros")] }),
    contagem("item_<n>.audios", p("áudio", "áudios")),
    contagem("item_<n>.mensagens", ENVIO),
    contagem("item_<n>.midias", { ...p("mídia", "mídias"), sinonimos: [p("arquivo", "arquivos")] }),
    contagem("item_<n>.quedas", {
      ...p("queda", "quedas"),
      sinonimos: [p("desconexão", "desconexões")],
    }),
    contagem("item_<n>.conversas_afetadas", CONVERSA),
    ...de("tempo", "item_<n>.duracao"),
    ...de("horario", "item_<n>.quando"),
  ],
  agora: [
    contagem("aguardando", CONVERSA),
    contagem("nao_lidas_conversas", CONVERSA),
    contagem("com_nina", CONVERSA),
    contagem("com_equipe", CONVERSA),
    contagem("no_celular", CONVERSA),
    contagem("nina_ativa", CONVERSA),
    contagem("esfriando", CONVERSA),
    contagem("nao_lidas_mensagens", MENSAGEM),
    contagem("etapas", p("etapa", "etapas")),
    contagem("etapa_<n>.leads", LEAD),
    contagem("etapa_<n>.parados_7d", LEAD),
    ...de("tempo", "aguardando_mais_antiga"),
  ],
  situacao: [...de("horario", "desde"), ...de("tempo", "atrasada_ha")],
  retornos_hoje: [
    contagem("retornos_pendentes", p("retorno", "retornos")),
    contagem("retornos_enviados", p("retorno", "retornos")),
    contagem("nao_enviados.<motivo>", p("retorno", "retornos")),
    contagem("lembretes_pendentes", p("lembrete", "lembretes")),
    contagem("lembretes_enviados", p("lembrete", "lembretes")),
    ...de("horario", "proximo_<n>"),
  ],
  contexto: [
    contagem("campos_preenchidos", p("campo", "campos")),
    contagem("campos_vazios", p("campo", "campos")),
    contagem("<campo>_tamanho", {
      ...p("letra", "letras"),
      sinonimos: [p("caractere", "caracteres")],
    }),
    contagem("versao", p("versão", "versões")),
    contagem("documentos", {
      ...p("documento", "documentos"),
      sinonimos: [p("arquivo", "arquivos")],
    }),
    ...de("data", "atualizado_em"),
  ],
  custo: [
    ...de("dinheiro", "total", "tipo.<tipo>", "por_conversa", "modelo_<n>.usd"),
    contagem("sem_preco", p("chamada", "chamadas")),
    contagem("modelos", p("modelo", "modelos")),
    contagem("conversas_com_nina", CONVERSA),
  ],
};

/** As palavras do dinheiro (o custo é em US$; o real porque a pessoa fala em reais). */
export const PALAVRAS_DINHEIRO: readonly Palavra[] = [
  p("real", "reais"),
  p("dólar", "dólares"),
  p("centavo", "centavos"),
];

/** As unidades de tempo das métricas. */
export const PALAVRAS_TEMPO: readonly Palavra[] = [
  p("segundo", "segundos"),
  p("minuto", "minutos"),
  p("hora", "horas"),
  p("dia", "dias"),
  p("semana", "semanas"),
  p("mês", "meses"),
];

/**
 * O que a plataforma conta e nenhuma ferramenta da consultora entrega ainda (Ligações e Equipe): o
 * modelo não tem de onde tirar essas quantidades. Quando uma ferramenta contar uma delas, a palavra
 * vai para o catálogo.
 */
export const PALAVRAS_SEM_FERRAMENTA: readonly Palavra[] = [
  p("ligação", "ligações"),
  p("membro", "membros"),
  p("convite", "convites"),
];

const TROCAS: Record<string, string> = {
  "<n>": "[0-9]+",
  // com algarismo: "fora_24h" é um motivo de retorno não enviado
  "<motivo>": "[a-z0-9_]+",
  "<tipo>": "[a-z_]+",
  "<campo>": "[a-z0-9_]+",
};

function regexDoPadrao(padrao: string): RegExp {
  const partes = padrao.split(/(<[a-z]+>)/);
  const corpo = partes
    .map((parte) => TROCAS[parte] ?? parte.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("");
  return new RegExp(`^${corpo}$`);
}

const REGEX = new Map<string, RegExp>();

/** A definição da métrica `chave` da ferramenta; nula se a chave não está no catálogo. */
export function defDaMetrica(ferramenta: NomeFerramenta, chave: string): DefMetrica | null {
  for (const def of CATALOGO[ferramenta]) {
    let re = REGEX.get(def.padrao);
    if (!re) {
      re = regexDoPadrao(def.padrao);
      REGEX.set(def.padrao, re);
    }
    if (re.test(chave)) return def;
  }
  return null;
}

/** Minúsculas e sem acento (o "ç" vira "c"), para comparar palavras. */
export function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function palavrasDe(s: Substantivo | Palavra): string[] {
  const lista: Palavra[] = [s, ...((s as Substantivo).sinonimos ?? [])];
  return lista.flatMap((x) => [x.singular, x.plural]);
}

/** Os substantivos de todas as contagens do catálogo (normalizados). */
export function substantivosDoCatalogo(): Set<string> {
  const lista = new Set<string>();
  for (const defs of Object.values(CATALOGO)) {
    for (const def of defs) {
      if (def.substantivo) for (const w of palavrasDe(def.substantivo)) lista.add(normalizar(w));
    }
  }
  return lista;
}

/**
 * A lista fechada de substantivos contáveis da conferência: as contagens do catálogo, o dinheiro, o
 * tempo e o que a plataforma conta sem ferramenta. Normalizada (minúsculas, sem acento).
 */
export const SUBSTANTIVOS_CONTAVEIS: ReadonlySet<string> = new Set([
  ...substantivosDoCatalogo(),
  ...[...PALAVRAS_DINHEIRO, ...PALAVRAS_TEMPO, ...PALAVRAS_SEM_FERRAMENTA].flatMap((w) =>
    palavrasDe(w).map(normalizar),
  ),
]);
