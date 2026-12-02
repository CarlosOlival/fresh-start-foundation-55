// O carregarHistorico da main, congelado para a comparação dos testes (historico.test.ts, "igual à
// main"): a conversa comum (o lote, o áudio, a imagem, o retorno, o lembrete e a ligação) tem de ler
// exatamente o que a main lê. Cópia sem mudança do código de src/features/mensageria/ia/
// historico.server.ts na main 88538dd (o arquivo mudou pela última vez na bc67cc3), do tipo
// LinhaHistorico até o comLigacoes; só o nome da função exportada muda (carregarHistoricoDaMain) e
// os imports. Não é código do app: nunca importe fora dos testes.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

import { ehMensagemDeLigacao, type FalaGravada } from "../../ligacoes/registro";
import { LIMITE_HISTORICO, type MensagemHistorico } from "../historico.server";

type Mensagem = Database["public"]["Tables"]["mensagens"]["Row"];

const COLUNAS =
  "id, direcao, origem, tipo, texto, transcricao, " +
  "midia_caminho, midia_mime, midia_nome, midia_status, rodada_id, momento";

type LinhaHistorico = MensagemHistorico & Pick<Mensagem, "momento">;

/** Momento da última entrada do lead que é desta rodada. null = a rodada não tem entrada. */
async function limiteDaRodada(conversaId: string, rodadaId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("mensagens")
    .select("momento")
    .eq("conversa_id", conversaId)
    .eq("rodada_id", rodadaId)
    .eq("direcao", "entrada")
    .neq("status", "cancelada")
    .is("apagada_em", null)
    .order("momento", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("banco_historico");
  return (data as { momento?: string } | null)?.momento ?? null;
}

/**
 * Últimas mensagens da conversa. Com a rodada, as entradas do lead que chegaram depois da
 * última entrada desta rodada (sem rodada_id: vão para a rodada seguinte) ficam de fora, para
 * não serem respondidas duas vezes. O filtro roda no banco, antes do limite: uma rajada de
 * mensagens novas não encurta o histórico.
 * A rodada pura (retorno ou lembrete) não tem entrada: sem o corte, a mensagem que o lead mandar
 * enquanto ela roda entraria no histórico e seria respondida duas vezes (aqui e na rodada que essa
 * mensagem abre). `corteSemEntrada` (o início da rodada) faz o papel da última entrada: as entradas
 * com momento depois dele ficam de fora. Só vale quando a rodada não tem entrada.
 */
export async function carregarHistoricoDaMain(
  conversaId: string,
  rodadaId?: string,
  corteSemEntrada?: string | null,
): Promise<MensagemHistorico[]> {
  const limite = rodadaId
    ? ((await limiteDaRodada(conversaId, rodadaId)) ?? corteSemEntrada ?? null)
    : null;
  // falhou: a bolha nunca chegou ao lead (a entrada nunca tem esse status)
  let consulta = supabaseAdmin
    .from("mensagens")
    .select(COLUNAS)
    .eq("conversa_id", conversaId)
    .not("status", "in", "(cancelada,falhou)")
    .is("apagada_em", null);
  if (rodadaId && limite) {
    // aspas: o momento tem ":" e "." e o id vem do banco
    consulta = consulta.or(
      `direcao.neq.entrada,rodada_id.eq."${rodadaId}",momento.lte."${limite}"`,
    );
  }
  const { data, error } = await consulta
    .order("momento", { ascending: false })
    .order("criado_em", { ascending: false })
    .limit(LIMITE_HISTORICO);
  if (error) throw new Error("banco_historico");
  let linhas = ((data ?? []) as unknown as LinhaHistorico[]).slice().reverse();
  if (rodadaId) linhas = await comRegistrosDaRodada(linhas, rodadaId);
  const comFalas = await comLigacoes(
    rodadaId ? entradasDaRodadaPorUltimo(linhas, rodadaId) : linhas,
  );
  return comFalas.map((m) =>
    m.ligacao && rodadaId && m.rodada_id === rodadaId
      ? { ...m, ligacao: { ...m.ligacao, daRodada: true } }
      : m,
  );
}

/**
 * O registro de ligação desta rodada sempre entra, mesmo fora das últimas LIMITE_HISTORICO: o
 * momento dele é o começo da ligação, e o lead que escreve muito durante ela o empurrava para fora
 * (a rodada depois da ligação ficava sem o combinado). Entra na ordem do momento.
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
    .eq("tipo", "ligacao")
    .is("apagada_em", null);
  if (error) throw new Error("banco_historico");
  const ja = new Set(linhas.map((m) => m.id));
  const faltam = ((data ?? []) as unknown as LinhaHistorico[]).filter((m) => !ja.has(m.id));
  if (faltam.length === 0) return linhas;
  const momento = (m: LinhaHistorico) => Date.parse(String(m.momento ?? ""));
  return [...linhas, ...faltam].sort((a, b) => momento(a) - momento(b));
}

/**
 * As entradas desta rodada vão para o fim do histórico, na ordem delas. A que chega enquanto a
 * rodada anterior roda tem o momento anterior à resposta daquela rodada: pela ordem do momento, o
 * histórico terminava na Ciranda, ganhava o "[sem mensagem nova do lead]", e a Ciranda escrevia ao lead
 * que não havia mensagem nova (na Ciranda vitrine, 29 mensagens em 21 conversas, 13 a 15/11/2026).
 * Nada desta rodada foi respondido ainda: o que a Ciranda mandou depois delas responde a outra coisa.
 * Puro.
 */
function entradasDaRodadaPorUltimo<
  T extends Pick<MensagemHistorico, "direcao" | "rodada_id" | "origem">,
>(linhas: T[], rodadaId: string): T[] {
  // só as que vêm depois da última resposta de fora da Ciranda (a equipe, pelo app ou pelo celular):
  // as anteriores a ela a equipe já respondeu (a conversa devolvida à Ciranda traz para a rodada nova
  // todas as entradas soltas do tempo com a equipe) e ficam no lugar delas
  let corte = -1;
  linhas.forEach((m, i) => {
    if (m.direcao === "saida" && m.origem !== "nina") corte = i;
  });
  const vai = new Set(
    linhas
      .map((m, i) => (i > corte && m.direcao === "entrada" && m.rodada_id === rodadaId ? i : -1))
      .filter((i) => i >= 0),
  );
  return [...linhas.filter((_, i) => !vai.has(i)), ...linhas.filter((_, i) => vai.has(i))];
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
