// O texto padrão e o modelo do pedido de permissão no banco (spec, seção 3,
// decisão de 24/11/2026): conexoes.parametros.ligacoesPermissao. Usa o supabaseAdmin (ignora RLS):
// só entra pela lógica do pedido (permissao-modelo.server.ts).
//
// O supabase-js não muda uma chave dentro do jsonb: a escrita lê a linha, junta e grava de volta,
// sem mexer nas outras chaves de parametros (phoneId, wabaId, ligacoes...). A trava é a versão da
// linha (o atualizado_em, que o gatilho conexoes_atualizado renova a cada update): a escrita só vale
// se ninguém gravou a linha depois da leitura; senão, relê e tenta de novo, até 3 vezes. Só grava
// com a conexão conectada (numa conexão caída, o atualizado_em é a hora da queda que o painel mostra)
// e ativa: a troca de número desativa a antiga e deixa o status "conectada" (5ª conferência do Sol,
// PR #40). Com `usada`, só com o WABA e o número da leitura de quem grava.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";

import {
  CHAVE_PERMISSAO,
  lerPermissaoGravada,
  linhaNaoAceita,
  type ConexaoUsada,
  type PermissaoGravada,
} from "../ligacoes/pedido-permissao";

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** O que a gravação devolve: o gravado (ou o de agora, sem mudança) e se gravou. */
export type GravacaoPermissao =
  | { ok: true; gravada: PermissaoGravada; mudou: boolean }
  /**
   * perdeu a trava em todas as tentativas, a conexão não está conectada, ou foi desativada ou mudou
   * de WABA ou de número (conexao_mudou)
   */
  | { ok: false; motivo: "perdeu" | "conexao_com_problema" | "conexao_mudou" | "sem_conexao" };

export type OpcoesGravacao = {
  /** O WABA e o número da leitura de quem grava: a gravação só vale com os mesmos. */
  usada?: ConexaoUsada | null;
  tentativas?: number;
};

/**
 * Grava em parametros.ligacoesPermissao o que `mudar` faz com o que está lá agora (null = nada a
 * gravar). Lança se o banco falhar.
 */
export async function gravarPermissaoPedido(
  conexaoId: string,
  mudar: (atual: PermissaoGravada) => PermissaoGravada | null,
  opcoes: OpcoesGravacao = {},
): Promise<GravacaoPermissao> {
  const tentativas = opcoes.tentativas ?? 3;
  for (let i = 0; i < tentativas; i++) {
    const { data, error } = await supabaseAdmin
      .from("conexoes")
      .select("parametros, atualizado_em, status, ativa, id_externo")
      .eq("id", conexaoId)
      .maybeSingle();
    if (error) throw new Error("banco_ler_conexao");
    if (!data) return { ok: false, motivo: "sem_conexao" };
    // o WABA e o número saem dos parametros lidos aqui: a versão da linha garante que são os de
    // quando o update grava
    const recusa = linhaNaoAceita(data, opcoes.usada ?? null);
    if (recusa) return { ok: false, motivo: recusa };
    const parametros = ehObjeto(data.parametros) ? data.parametros : {};
    const atual = lerPermissaoGravada(parametros);
    const novo = mudar(atual);
    if (!novo) return { ok: true, gravada: atual, mudou: false };
    const r = await supabaseAdmin
      .from("conexoes")
      .update({ parametros: { ...parametros, [CHAVE_PERMISSAO]: novo } as NonNullable<Json> })
      .eq("id", conexaoId)
      .eq("status", "conectada")
      .eq("ativa", true)
      .eq("atualizado_em", data.atualizado_em)
      .select("id");
    if (r.error) throw new Error("banco_gravar_permissao");
    if ((r.data ?? []).length === 1) return { ok: true, gravada: novo, mudou: true };
  }
  return { ok: false, motivo: "perdeu" };
}
