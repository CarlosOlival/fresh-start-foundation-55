// O pedido de permissão para ligar e a resposta do lead nas telas (a mensagem do tipo
// "permissao_ligacao"; spec, seção 3). Puro.
// - O pedido é gravado como saída de origem "nina", para não tirar a conversa de ninguém, mas quem
//   pede é a equipe (o membro fica em autor_membro_id): a tela mostra "Equipe" (ou o membro), e
//   não a Ciranda.
// - A resposta é uma entrada do lead; o estado sai do texto que o servidor grava ("Permitiu…",
//   "Recusou…"). Outro texto, ou nenhum, fica neutro.

import { respostaDaPermissao } from "@/features/mensageria/ligacoes/registro";

// o envio do pedido reservado antes da Meta ("enviando" e "nao_confirmado"; v8 do 3º envio)
export { envioDoPedidoDePermissao } from "@/features/mensageria/ligacoes/registro";
import type { Enums } from "@/integrations/supabase/types";

type Origem = Enums<"mensagem_origem">;

/** O estado do cartão: o pedido da empresa, a resposta do lead, ou a resposta sem texto conhecido. */
export type EstadoPermissao = "pedido" | "aceitou" | "recusou" | "resposta";

export function estadoDaPermissao(m: { origem: string; texto: string | null }): EstadoPermissao {
  if (m.origem !== "lead") return "pedido";
  return respostaDaPermissao(m.texto) ?? "resposta";
}

/** O título do cartão e da prévia da lista. */
export function tituloDaPermissao(m: { origem: string; texto: string | null }): string {
  if (m.origem !== "lead") return "Pedido para ligar";
  return m.texto?.trim() || "Resposta ao pedido para ligar";
}

/**
 * A origem que a tela mostra: a do banco, menos no pedido de permissão para ligar, que é da equipe
 * (pela tela), mesmo gravado como da Ciranda.
 */
export function origemVisivel(m: { origem: Origem; tipo: string }): Origem {
  return m.tipo === "permissao_ligacao" && m.origem === "nina" ? "humano_tela" : m.origem;
}
