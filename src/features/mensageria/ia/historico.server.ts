// Histórico que a Ciranda lê: as últimas 30 mensagens da conversa, sem as canceladas e sem as
// apagadas, em ordem de momento. Lead = user; Ciranda e equipe = assistant (equipe marcada com
// "[equipe]"). Raciocínio de rodadas antigas nunca entra: o histórico sai só das mensagens.
// O texto do lead passa por neutralizar (não abre bloco do sistema nem finge "[equipe]").
import type { ModelMessage } from "ai";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

import {
  ehMensagemDeLigacao,
  ehRegistroDeLigacao,
  lerRegistroDeLigacao,
  PREFIXO_LIGACAO,
  textoConcluida,
  textoEmAndamento,
  textoNaoCompletada,
  type FalaGravada,
} from "../ligacoes/registro";
import { baixarArquivo } from "../nucleo/midia.server";
import { neutralizar } from "./instrucoes";

type Mensagem = Database["public"]["Tables"]["mensagens"]["Row"];

/** O que a linha de `ligacoes` acrescenta à mensagem do tipo "ligacao" (o resumo e as falas). */
export type LigacaoDoHistorico = {
  resumo: string | null;
  transcricao: FalaGravada[];
  /** A ligação desta rodada (a rodada depois da ligação): as falas vão até MAX_TRANSCRICAO_LIGACAO. */
  daRodada?: boolean;
  /**
   * A ligação foi feita pela empresa (spec): o registro fica gravado como o
   * da entrada, mas não é fala do lead; o marcador diz quem ligou (Opus, PR #24).
   */
  saida?: boolean;
};

/** O começo do registro da ligação feita pela empresa (no lugar de "[ligação]"). */
export const PREFIXO_LIGACAO_SAIDA = "[ligação feita pela empresa]";

export type MensagemHistorico = Partial<Pick<Mensagem, "rodada_id">> & {
  /** Só na mensagem do tipo "ligacao": a linha de `ligacoes` dela (spec, L16). */
  ligacao?: LigacaoDoHistorico | null;
} & Pick<
    Mensagem,
    | "id"
    | "direcao"
    | "origem"
    | "tipo"
    | "texto"
    | "transcricao"
    | "midia_caminho"
    | "midia_mime"
    | "midia_nome"
    | "midia_status"
  >;

export const LIMITE_HISTORICO = 30;
const COLUNAS =
  "id, direcao, origem, tipo, texto, transcricao, " +
  "midia_caminho, midia_mime, midia_nome, midia_status, rodada_id, momento, criado_em";
/** Tipos de imagem que os três provedores aceitam em base64. */
const IMAGENS_ACEITAS = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
/** Acima disso a imagem vira marcador (limite de imagem da Anthropic em base64). */
const MAX_BYTES_IMAGEM = 5 * 1024 * 1024;
/**
 * Imagens que vão inteiras ao provedor: as desta rodada e, sem elas, as 2 mais recentes do
 * lead. As outras entram como "[imagem] <legenda>": baixar todas a cada rodada pesaria na
 * memória do Worker (3 rodadas em paralelo) e no tempo.
 */
export const MAX_IMAGENS_ANTIGAS = 2;
/** Teto da soma dos bytes das imagens mandadas numa rodada. */
export const MAX_BYTES_IMAGENS_RODADA = 8 * 1024 * 1024;

type LinhaHistorico = MensagemHistorico & Pick<Mensagem, "momento" | "criado_em">;

/** A rodada cujo histórico é montado. */
export type RodadaDoHistorico = {
  id: string;
  /** rodadas.criado_em, no relógio do banco: as rodadas da conversa que nasceram depois são a seguinte */
  criado_em: string;
  /**
   * A rodada pura (de retorno ou de lembrete, sem entrada). Ela não liga as soltas: para ela, entram
   * também as soltas que já estavam no banco quando ela nasceu (criado_em até o dela).
   */
  pura?: boolean;
};

/**
 * As rodadas da conversa que nasceram depois desta. Com esta rodando, só nasce depois dela a
 * administrativa (já concluída e sem entrada: o pedido de permissão e o aviso de ligação); uma com
 * entradas quer dizer que esta já foi cancelada ou dada como presa, e as entradas são da seguinte.
 */
async function rodadasSeguintes(conversaId: string, rodada: RodadaDoHistorico): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from("rodadas")
    .select("id")
    .eq("conversa_id", conversaId)
    .gt("criado_em", rodada.criado_em)
    .neq("id", rodada.id);
  if (error) throw new Error("banco_historico");
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}

/**
 * Quais mensagens entram no histórico da rodada: o vínculo (rodada_id), e não o momento. Entram as
 * saídas todas e as entradas ligadas a esta rodada ou a uma anterior (as pendentes desta vêm também
 * de entradasPendentes, com o espaço reservado). O pegar_rodadas liga à rodada nova todas as soltas
 * que já estavam no banco: a solta chegou depois do começo desta e é da rodada seguinte, mesmo com o
 * momento de antes (o webhook atrasado). Na rodada pura, que não liga nada, entram também as soltas
 * de antes dela (pelo criado_em, o relógio do banco): a resposta ao pedido de permissão (que não arma
 * a Ciranda) e as do tempo com a equipe que ela já respondeu.
 */
function filtroDoVinculo(rodada: RodadaDoHistorico, seguintes: string[]): string {
  const ligadas = seguintes.length
    ? `and(rodada_id.not.is.null,rodada_id.not.in.(${seguintes.join(",")}))`
    : "rodada_id.not.is.null";
  const termos = ["direcao.neq.entrada", ligadas];
  // aspas: o horário tem ":" e "."
  if (rodada.pura) termos.push(`and(rodada_id.is.null,criado_em.lte."${rodada.criado_em}")`);
  return termos.join(",");
}

/**
 * As entradas desta rodada que esperam resposta: as que vêm, na ordem do banco (o momento e, no
 * empate, o criado_em), depois da última saída de fora da Ciranda (a equipe, pelo app ou pelo celular),
 * até LIMITE_HISTORICO (as mais novas), sem as canceladas e sem as apagadas. O espaço delas no
 * histórico é reservado antes do limite (carregarHistorico). O corte vem antes da reserva, na mesma
 * leitura (as entradas desta rodada e as saídas da equipe, da mais nova para a mais velha, até a
 * primeira saída): a conversa devolvida à Ciranda traz para a rodada nova todas as entradas do tempo
 * com a equipe, e as que a equipe já respondeu são histórico. Reservadas, elas ocupavam as vagas,
 * tiravam do prompt a resposta da equipe e iam todas para o fim, como se fossem a fala nova
 * (6ª reconferência do Sol 6.2, achado 1). É o mesmo corte de entradasDaRodadaPorUltimo.
 */
async function entradasPendentes(conversaId: string, rodadaId: string): Promise<LinhaHistorico[]> {
  const { data, error } = await supabaseAdmin
    .from("mensagens")
    .select(COLUNAS)
    .eq("conversa_id", conversaId)
    // aspas: o id vem do banco
    .or(`and(direcao.eq.entrada,rodada_id.eq."${rodadaId}"),and(direcao.eq.saida,origem.neq.nina)`)
    .not("status", "in", "(cancelada,falhou)")
    .is("apagada_em", null)
    .order("momento", { ascending: false })
    .order("criado_em", { ascending: false })
    .limit(LIMITE_HISTORICO);
  if (error) throw new Error("banco_historico");
  const linhas = (data ?? []) as unknown as LinhaHistorico[];
  const corte = linhas.findIndex((m) => m.direcao !== "entrada");
  return (corte < 0 ? linhas : linhas.slice(0, corte)).reverse();
}

/**
 * O instante do timestamptz em microssegundos: o banco guarda 6 casas, e o Date.parse lê 3 (duas
 * mensagens no mesmo milissegundo empatavam fora da ordem do banco).
 */
function microssegundos(instante: string | null | undefined): number {
  const texto = String(instante ?? "");
  const ms = Date.parse(texto);
  if (Number.isNaN(ms)) return Number.NaN;
  const fracao = /\d{2}:\d{2}:\d{2}\.(\d+)/.exec(texto)?.[1] ?? "";
  return Math.floor(ms / 1000) * 1_000_000 + Number(fracao.padEnd(6, "0").slice(0, 6));
}

/**
 * A ordem do banco, do mais velho para o mais novo: o momento e, no empate, o criado_em (o mesmo
 * `order` das leituras). A junção das leituras pelo momento só punha, no empate, a fala que a equipe
 * já respondeu depois da resposta da equipe, e ela ia para o fim como fala nova (6ª reconferência do
 * Sol 6.2, achado 1). Estável no empate dos dois. Pura.
 */
export function naOrdemDoBanco(
  a: Pick<LinhaHistorico, "momento" | "criado_em">,
  b: Pick<LinhaHistorico, "momento" | "criado_em">,
): number {
  return (
    microssegundos(a.momento) - microssegundos(b.momento) ||
    microssegundos(a.criado_em) - microssegundos(b.criado_em) ||
    0
  );
}

/**
 * Últimas mensagens da conversa. Com a rodada, as entradas desta rodada que esperam resposta (as
 * que vêm depois da última saída da equipe) sempre entram, com o espaço reservado antes do limite
 * (entradasPendentes), e o resto das LIMITE_HISTORICO vem do histórico, pelo vínculo à rodada
 * (filtroDoVinculo): as saídas e as entradas ligadas a esta rodada (as que a equipe já respondeu) ou
 * a uma anterior, juntadas na ordem do banco (naOrdemDoBanco). As soltas (chegaram depois do começo
 * desta rodada e vão para a seguinte) e as ligadas a uma rodada que nasceu depois desta ficam de
 * fora, para não serem respondidas duas vezes. O filtro roda no banco, antes do limite: uma rajada
 * de mensagens novas não encurta o histórico. Na conversa comum (o lote, o áudio, a imagem, o
 * retorno, o lembrete e a ligação), o histórico é o mesmo da main (historico-da-main.ts).
 * Sem a reserva, o limite pelo momento tirava a fala desta rodada: a entregue atrasada (o webhook
 * atrasado) tem o momento de antes das mensagens de uma rodada anterior, e 30 delas a empurravam
 * para fora; o prompt terminava com "[sem mensagem nova do lead]" (6ª revisão do Sol 6.2, achado 1).
 * O corte pelo momento (a última entrada desta rodada, ou o começo da rodada pura) deixava entrar a
 * mensagem que o lead mandou antes desse momento e cujo webhook só chegou com a rodada rodando: a
 * fala das 10h03, entre a fala das 10h00 e o aceite das 10h05 desta rodada, entrava no prompt e
 * continuava solta para a rodada seguinte (5ª revisão do Sol 6.2, achado 1).
 * A retomada (a rodada que só leu a resposta ao pedido de permissão para ligar) responde a fala do
 * lead que ficou sem resposta, ligada a uma rodada anterior (`falaPendente`, escolhida no banco). A
 * fala pendente sempre entra, mesmo fora das últimas LIMITE_HISTORICO (a pergunta entregue atrasada
 * tem o momento de antes das mensagens que a seguiram), e vai para o fim, antes das entradas desta
 * rodada: ela é a fala a responder, e a resposta ao pedido é o contexto (spec,
 * seção 3).
 */
export async function carregarHistorico(
  conversaId: string,
  rodada?: RodadaDoHistorico | null,
  falaPendente?: { id: string } | null,
): Promise<MensagemHistorico[]> {
  const retomada = rodada && falaPendente ? falaPendente.id : null;
  const pendentes = rodada ? await entradasPendentes(conversaId, rodada.id) : [];
  const resto = LIMITE_HISTORICO - pendentes.length;
  let linhas: LinhaHistorico[] = pendentes;
  if (resto > 0) {
    // falhou: a bolha nunca chegou ao lead (a entrada nunca tem esse status)
    let consulta = supabaseAdmin
      .from("mensagens")
      .select(COLUNAS)
      .eq("conversa_id", conversaId)
      .not("status", "in", "(cancelada,falhou)")
      .is("apagada_em", null);
    if (rodada) {
      consulta = consulta.or(filtroDoVinculo(rodada, await rodadasSeguintes(conversaId, rodada)));
    }
    // as pendentes também passam no filtro: lê as vagas delas a mais e as tira daqui
    const { data, error } = await consulta
      .order("momento", { ascending: false })
      .order("criado_em", { ascending: false })
      .limit(resto + pendentes.length);
    if (error) throw new Error("banco_historico");
    const reservadas = new Set(pendentes.map((m) => m.id));
    const anteriores = ((data ?? []) as unknown as LinhaHistorico[])
      .filter((m) => !reservadas.has(m.id))
      .slice(0, resto)
      .reverse();
    linhas = [...anteriores, ...pendentes].sort(naOrdemDoBanco);
  }
  if (rodada) linhas = await comRegistrosDaRodada(linhas, rodada.id);
  if (retomada) linhas = await comFalaPendente(linhas, retomada);
  const comFalas = await comLigacoes(
    rodada ? entradasDaRodadaPorUltimo(linhas, rodada.id, retomada) : linhas,
  );
  return comFalas.map((m) =>
    m.ligacao && rodada && m.rodada_id === rodada.id
      ? { ...m, ligacao: { ...m.ligacao, daRodada: true } }
      : m,
  );
}

/**
 * O registro de ligação e a resposta ao pedido de permissão para ligar desta rodada sempre entram,
 * mesmo fora das últimas LIMITE_HISTORICO, uma vez só (a rodada com mais de LIMITE_HISTORICO
 * entradas pendentes, ou a que a equipe já respondeu: as mais velhas ficam fora da reserva de
 * entradasPendentes). O momento do registro é o começo da ligação, e o lead que escreve muito
 * durante ela o empurrava para fora (a rodada depois da ligação ficava sem o combinado). A resposta
 * que chega atrasada tem o momento de quando o lead tocou no botão: na retomada, ela é o contexto da
 * fala pendente, e sumia do prompt (5ª revisão do Sol 6.2, achado 2). Entram na ordem do banco; o
 * lugar delas no fim é o de entradasDaRodadaPorUltimo.
 */
async function comRegistrosDaRodada(
  linhas: LinhaHistorico[],
  rodadaId: string,
): Promise<LinhaHistorico[]> {
  const { data, error } = await supabaseAdmin
    .from("mensagens")
    .select(COLUNAS)
    .eq("rodada_id", rodadaId)
    .eq("direcao", "entrada")
    .in("tipo", ["ligacao", "permissao_ligacao"])
    .is("apagada_em", null);
  if (error) throw new Error("banco_historico");
  const ja = new Set(linhas.map((m) => m.id));
  const faltam = ((data ?? []) as unknown as LinhaHistorico[]).filter((m) => !ja.has(m.id));
  if (faltam.length === 0) return linhas;
  return [...linhas, ...faltam].sort(naOrdemDoBanco);
}

/**
 * A fala pendente da retomada sempre entra, mesmo fora das últimas LIMITE_HISTORICO, uma vez só:
 * o lugar dela é o fim (entradasDaRodadaPorUltimo). Ela foi escolhida no banco com os mesmos filtros
 * (não apagada, não cancelada); se sumiu entre as duas leituras, o histórico segue sem ela.
 */
async function comFalaPendente(
  linhas: LinhaHistorico[],
  falaId: string,
): Promise<LinhaHistorico[]> {
  if (linhas.some((m) => m.id === falaId)) return linhas;
  const { data, error } = await supabaseAdmin
    .from("mensagens")
    .select(COLUNAS)
    .eq("id", falaId)
    .not("status", "in", "(cancelada,falhou)")
    .is("apagada_em", null)
    .limit(1);
  if (error) throw new Error("banco_historico");
  const fala = ((data ?? []) as unknown as LinhaHistorico[])[0];
  if (!fala) return linhas;
  return [...linhas, fala].sort(naOrdemDoBanco);
}

/**
 * As entradas desta rodada vão para o fim do histórico, na ordem delas. A que chega enquanto a
 * rodada anterior roda tem o momento anterior à resposta daquela rodada: pela ordem do momento, o
 * histórico terminava na Ciranda, ganhava o "[sem mensagem nova do lead]", e a Ciranda escrevia ao lead
 * que não havia mensagem nova (na Ciranda vitrine, 29 mensagens em 21 conversas, 13 a 15/11/2026).
 * Nada desta rodada foi respondido ainda: o que a Ciranda mandou depois delas responde a outra coisa.
 * Na retomada, a fala pendente (de uma rodada anterior, `falaPendenteId`) vai junto, mesmo antes do
 * corte (o banco já conferiu que nenhuma saída veio depois dela), e antes das entradas desta rodada,
 * qualquer que seja o momento: ela é a fala a responder, e a resposta ao pedido de permissão, o
 * contexto. Pela ordem do momento, a resposta que chegou atrasada (com o momento de antes da fala)
 * ficava antes dela (5ª revisão do Sol 6.2, achado 2). Com uma saída da equipe no meio, o corte
 * deixava a resposta no lugar dela, antes da fala (6ª revisão, achado 3): na retomada, a resposta
 * ao pedido desta rodada vai para o fim mesmo antes do corte; as outras entradas seguem o corte.
 * Puro.
 */
export function entradasDaRodadaPorUltimo<
  T extends Pick<MensagemHistorico, "id" | "direcao" | "rodada_id" | "origem"> &
    Partial<Pick<MensagemHistorico, "tipo">>,
>(linhas: T[], rodadaId: string, falaPendenteId?: string | null): T[] {
  // só as que vêm depois da última resposta de fora da Ciranda (a equipe, pelo app ou pelo celular):
  // as anteriores a ela a equipe já respondeu (a conversa devolvida à Ciranda traz para a rodada nova
  // todas as entradas soltas do tempo com a equipe) e ficam no lugar delas
  let corte = -1;
  linhas.forEach((m, i) => {
    if (m.direcao === "saida" && m.origem !== "nina") corte = i;
  });
  // na retomada, a resposta ao pedido desta rodada vai depois da fala pendente mesmo antes do corte:
  // ela é o contexto da fala, e a equipe não a respondeu (6ª revisão do Sol 6.2, achado 3)
  const vaiParaOFim = (m: T, i: number) =>
    i > corte || (Boolean(falaPendenteId) && m.tipo === "permissao_ligacao");
  const ficam: T[] = [];
  const pendente: T[] = [];
  const daRodada: T[] = [];
  linhas.forEach((m, i) => {
    if (falaPendenteId && m.id === falaPendenteId) pendente.push(m);
    else if (m.direcao === "entrada" && m.rodada_id === rodadaId && vaiParaOFim(m, i)) {
      daRodada.push(m);
    } else ficam.push(m);
  });
  return [...ficam, ...pendente, ...daRodada];
}

/**
 * As mensagens do tipo "ligacao" ganham o resumo e as falas da linha de `ligacoes` (L16): a Ciranda de
 * texto continua sabendo o que foi dito na ligação (D3). Uma ida ao banco, só quando há ligação.
 */
async function comLigacoes<T extends MensagemHistorico>(linhas: T[]): Promise<T[]> {
  const ids = linhas.filter(ehMensagemDeLigacao).map((m) => m.id);
  if (ids.length === 0) return linhas;
  const { data, error } = await supabaseAdmin
    .from("ligacoes")
    .select("mensagem_id, resumo, transcricao, direcao")
    .in("mensagem_id", ids);
  if (error) throw new Error("banco_historico");
  const porMensagem = new Map(
    (
      (data ?? []) as {
        mensagem_id: string | null;
        resumo: string | null;
        transcricao: unknown;
        direcao?: string | null;
      }[]
    )
      .filter((l) => l.mensagem_id)
      .map((l) => [
        l.mensagem_id!,
        {
          resumo: l.resumo,
          transcricao: Array.isArray(l.transcricao) ? (l.transcricao as FalaGravada[]) : [],
          ...(l.direcao === "saida" ? { saida: true } : {}),
        },
      ]),
  );
  return linhas.map((m) =>
    ehMensagemDeLigacao(m) ? { ...m, ligacao: porMensagem.get(m.id) ?? null } : m,
  );
}

type Parte = { type: "text"; text: string } | { type: "file"; data: Uint8Array; mediaType: string };

function textoDe(m: MensagemHistorico): string {
  return (m.texto ?? "").trim();
}

type Limpeza = (texto: string) => string;
const igual: Limpeza = (t) => t;

/** Teto da transcrição de uma ligação no histórico (spec, 2.7). */
export const MAX_TRANSCRICAO_HISTORICO = 4_000;
/**
 * As falas de uma ligação no histórico: uma ligação de 10 a 30 min passa de 4 mil letras, e a
 * rodada depois da ligação precisa do que ficou combinado (cortado com o começo e o fim).
 */
export const MAX_TRANSCRICAO_LIGACAO = 12_000;

/**
 * O registro de uma ligação (spec, 2.7): a linha "[ligação] …" (montada aqui,
 * nunca o texto cru), o resumo e, havendo, "Transcrição:" com a transcrição cortada. O resumo e a
 * transcrição saem da fala do lead: passam por `limpar`.
 */
function marcadorDaLigacao(m: MensagemHistorico, limpar: Limpeza): string {
  const lido = lerRegistroDeLigacao(m.texto);
  const cabeca = !lido
    ? PREFIXO_LIGACAO
    : lido.fase === "andamento"
      ? textoEmAndamento()
      : lido.fase === "falhou"
        ? textoNaoCompletada()
        : textoConcluida(lido.segundos ?? 0);
  const partes = [cabeca];
  const resumo = limpar((lido?.resumo ?? "").trim());
  if (resumo) partes.push(resumo);
  const transcricao = (m.transcricao ?? "").trim().slice(0, MAX_TRANSCRICAO_HISTORICO);
  if (transcricao) partes.push(`Transcrição:\n${limpar(transcricao)}`);
  return partes.join("\n");
}

/**
 * A ligação da tela de Ligações (L16): "[ligação]" com o rótulo da mensagem ("2 min 54 s", "em
 * andamento", "não completada"), o resumo e as falas da linha de `ligacoes`, cortadas.
 */
function marcadorDaLigacaoNova(m: MensagemHistorico, limpar: Limpeza): string {
  const rotulo = textoDe(m)
    .replace(/^Ligação\s*·?\s*/, "")
    .trim();
  const prefixo = m.ligacao?.saida ? PREFIXO_LIGACAO_SAIDA : PREFIXO_LIGACAO;
  const partes = [rotulo ? `${prefixo} ${rotulo}` : prefixo];
  const resumo = limpar((m.ligacao?.resumo ?? "").trim());
  if (resumo) partes.push(resumo);
  const falas = cortarComecoEFim(
    (m.ligacao?.transcricao ?? [])
      .filter((f) => f && typeof f.texto === "string" && f.texto.trim())
      .map((f) => `${f.papel === "nina" ? "Ciranda" : "Lead"}: ${f.texto.trim()}`)
      .join("\n"),
    // a ligação desta rodada com as falas longas; as outras, no teto de sempre (custo de cada rodada)
    m.ligacao?.daRodada ? MAX_TRANSCRICAO_LIGACAO : MAX_TRANSCRICAO_HISTORICO,
  );
  if (falas) partes.push(`Transcrição:\n${limpar(falas)}`);
  return partes.join("\n");
}

/**
 * O texto longo cortado com o começo e o fim: numa ligação longa, o que foi combinado costuma estar
 * no fim (a rodada depois da ligação manda o que a voz combinou). Puro.
 */
export function cortarComecoEFim(texto: string, max: number): string {
  if (texto.length <= max) return texto;
  const marca = "\n[…]\n";
  const comeco = Math.floor((max - marca.length) * 0.4);
  const fim = max - marca.length - comeco;
  return `${texto.slice(0, comeco)}${marca}${texto.slice(texto.length - fim)}`;
}

/** Nome de arquivo do lead dentro do marcador: sem colchetes nem quebra de linha. */
function nomeSeguro(nome: string): string {
  return neutralizar(nome.replace(/\s+/g, " "))
    .replace(/\[/g, "［")
    .replace(/\]/g, "］")
    .slice(0, 120);
}

/**
 * Texto que representa a mensagem (sem a imagem). Com `limpar`, o texto, a transcrição e o
 * nome do arquivo (o que veio do lead) passam por ela; os marcadores, não.
 */
export function marcadorDe(m: MensagemHistorico, limpar: Limpeza = igual): string {
  const texto = limpar(textoDe(m));
  const legenda = texto ? ` ${texto}` : "";
  switch (m.tipo) {
    case "texto":
      return texto;
    case "audio": {
      const t = limpar((m.transcricao ?? "").trim());
      return t ? `[áudio] ${t}` : "[áudio sem transcrição]";
    }
    case "imagem":
      return `[imagem]${legenda}`;
    case "documento": {
      const nome = (m.midia_nome ?? "").trim();
      const exibido = limpar === igual ? nome : nomeSeguro(nome);
      return `[documento: ${exibido || "sem nome"}]${legenda}`;
    }
    case "video":
      return `[vídeo]${legenda}`;
    case "figurinha":
      return "[figurinha]";
    case "permissao_ligacao":
      // o pedido de permissão para ligar e a resposta do lead (o chat mostra os dois)
      return m.direcao === "saida"
        ? `[a empresa pediu permissão para ligar]${legenda}`
        : `[resposta ao pedido para ligar]${legenda}`;
    default:
      if (ehMensagemDeLigacao(m)) return marcadorDaLigacaoNova(m, limpar);
      return ehRegistroDeLigacao(m) ? marcadorDaLigacao(m, limpar) : "[mensagem não suportada]";
  }
}

type Orcamento = { bytes: number };

function imagemCopiada(m: MensagemHistorico): boolean {
  return m.tipo === "imagem" && m.midia_status === "copiada" && Boolean(m.midia_caminho);
}

/** Ids das imagens que podem ir inteiras: as da rodada; sem elas, as 2 mais recentes. */
export function imagensParaMandar(mensagens: MensagemHistorico[], rodadaId?: string): Set<string> {
  const doLead = mensagens.filter((m) => m.direcao === "entrada" && imagemCopiada(m));
  const daRodada = rodadaId ? doLead.filter((m) => m.rodada_id === rodadaId) : [];
  const escolhidas = daRodada.length > 0 ? daRodada : doLead.slice(-MAX_IMAGENS_ANTIGAS);
  return new Set(escolhidas.map((m) => m.id));
}

async function partesDoLead(
  m: MensagemHistorico,
  mandar: Set<string>,
  orcamento: Orcamento,
): Promise<Parte[]> {
  if (imagemCopiada(m) && m.midia_caminho && mandar.has(m.id)) {
    try {
      const arquivo = await baixarArquivo(m.midia_caminho);
      const mime = (m.midia_mime || arquivo.mime || "").split(";")[0]?.trim().toLowerCase() ?? "";
      const tamanho = arquivo.bytes.byteLength;
      if (
        IMAGENS_ACEITAS.has(mime) &&
        tamanho <= MAX_BYTES_IMAGEM &&
        orcamento.bytes + tamanho <= MAX_BYTES_IMAGENS_RODADA
      ) {
        orcamento.bytes += tamanho;
        const partes: Parte[] = [{ type: "file", data: arquivo.bytes, mediaType: mime }];
        const legenda = neutralizar(textoDe(m));
        if (legenda) partes.push({ type: "text", text: legenda });
        return partes;
      }
    } catch {
      // sem a imagem, a Ciranda vê o marcador
    }
  }
  const texto = marcadorDe(m, neutralizar);
  return texto ? [{ type: "text", text: texto }] : [];
}

function textoDaEquipe(m: MensagemHistorico): string {
  // o áudio da Ciranda (a voz dela) entra como o texto falado, sem "[áudio]": o marcador descreve
  // o que o lead mandou (spec, P6). O áudio da equipe continua com o marcador.
  if (m.origem === "nina" && m.tipo === "audio") return (m.transcricao ?? "").trim();
  const texto = marcadorDe(m);
  if (!texto) return "";
  // o pedido de permissão para ligar é gravado com origem "nina", mas quem pede é a equipe
  return m.origem === "nina" && m.tipo !== "permissao_ligacao" ? texto : `[equipe] ${texto}`;
}

/**
 * O fim do histórico da rodada pura de retorno: o aviso do sistema no lugar do "[sem mensagem nova
 * do lead]", que o modelo repetia ao lead como bastidor. O lead não finge este marcador: o "[" do
 * começo de linha do texto dele vira "［" (instrucoes.ts, neutralizar).
 */
export const MARCADOR_RETORNO = "[o lead não escreveu de novo: chegou a hora do retorno combinado]";
/** O mesmo, na rodada pura de lembrete. */
export const MARCADOR_LEMBRETE =
  "[o lead não respondeu à sua última mensagem: chegou a hora do lembrete]";

export type OpcoesHistorico = {
  /** Rodada atual: as imagens dela vão inteiras ao provedor; as outras, como marcador. */
  rodadaId?: string;
  /**
   * Linha "Agora:" e bloco <dados_do_contato>, que entram como 1ª parte da última mensagem do
   * lado do lead.
   */
  dadosContato?: string;
  /**
   * O aviso que fecha o histórico da rodada pura (MARCADOR_RETORNO, MARCADOR_LEMBRETE). Sem ele,
   * o histórico que termina na Ciranda fecha com "[sem mensagem nova do lead]", como sempre. Com ele,
   * o aviso entra sempre no fim, também quando o histórico já termina no lead (as instruções da
   * rodada dizem que o histórico termina com o aviso do sistema).
   */
  marcadorSemMensagem?: string;
};

/**
 * Monta as mensagens do modelo. Mensagens seguidas do mesmo lado viram uma só (com várias
 * partes). A conversa sempre começa e termina com o lead, para nenhum provedor tratar a última
 * fala da Ciranda como começo de resposta. Os dados do contato vão no fim (e não nas instruções
 * nem no começo), para o começo do pedido ficar igual entre rodadas e aproveitar o cache.
 */
export async function montarHistorico(
  mensagens: MensagemHistorico[],
  opcoes: OpcoesHistorico = {},
): Promise<ModelMessage[]> {
  const blocos: { papel: "user" | "assistant"; partes: Parte[] }[] = [];
  const mandar = imagensParaMandar(mensagens, opcoes.rodadaId);
  const orcamento: Orcamento = { bytes: 0 };
  for (const m of mensagens) {
    const papel = m.direcao === "entrada" ? "user" : "assistant";
    const partes: Parte[] =
      papel === "user"
        ? await partesDoLead(m, mandar, orcamento)
        : (() => {
            const t = textoDaEquipe(m);
            return t ? [{ type: "text" as const, text: t }] : [];
          })();
    if (partes.length === 0) continue;
    const ultimo = blocos.at(-1);
    if (ultimo && ultimo.papel === papel) ultimo.partes.push(...partes);
    else blocos.push({ papel, partes });
  }

  if (blocos[0]?.papel !== "user") {
    blocos.unshift({ papel: "user", partes: [{ type: "text", text: "[início da conversa]" }] });
  }
  const aviso = opcoes.marcadorSemMensagem;
  if (blocos.at(-1)?.papel !== "user") {
    blocos.push({
      papel: "user",
      partes: [{ type: "text", text: aviso ?? "[sem mensagem nova do lead]" }],
    });
  } else if (aviso) {
    blocos.at(-1)?.partes.push({ type: "text", text: aviso });
  }
  if (opcoes.dadosContato) {
    blocos.at(-1)?.partes.unshift({ type: "text", text: opcoes.dadosContato });
  }

  return blocos.map((b): ModelMessage => {
    if (b.papel === "user") return { role: "user", content: b.partes };
    const textos = b.partes.filter((p): p is { type: "text"; text: string } => p.type === "text");
    return { role: "assistant", content: textos };
  });
}
