// As linhas de custo da Ciranda consultora, para a consultora_registrar (spec, seção 6).
// Montadas com o que mensageria/ia/custo.server.ts já exporta, sem mudar esse arquivo, que entra nos
// pacotes da edge: a registrarCusto de lá grava sempre o tipo 'resposta'. Aqui o tipo, a rodada, a
// conversa e o carimbo nem vão: a função do banco os põe. O preço é o do modelo que respondeu cada
// passo (o modelo barato, ou o do cérebro depois da recusa).
import type { LanguageModelUsage, ProviderMetadata } from "ai";

import {
  carregarPrecos,
  custoDoOpenRouter,
  custoDoProvedor,
  custoPorTabela,
  limparUsoBruto,
  normalizarUso,
  type LinhaPreco,
} from "@/features/mensageria/ia/custo.server";
import type { ChaveIA } from "@/features/mensageria/nucleo/conexoes.server";
import type { Json } from "@/integrations/supabase/types";

/** O uso de uma chamada ao modelo, guardado no instante em que o provedor responde (consultora.server.ts). */
export interface PassoDaConsultora {
  usage: LanguageModelUsage;
  providerMetadata: ProviderMetadata | undefined;
  response: { id?: string | undefined; headers?: Record<string, string> | undefined };
}

/** Um passo do modelo, com o modelo que o respondeu. */
export interface PassoUsado {
  modelo: string;
  passo: PassoDaConsultora;
}

function idDoPedido(passo: PassoDaConsultora): string | null {
  const h = passo.response.headers ?? {};
  return h["request-id"] ?? h["x-request-id"] ?? (passo.response.id || null);
}

/** As chamadas no formato que a consultora_registrar recebe (até 8; o servidor faz no máximo 8 passos). */
export async function linhasDeCusto(
  provedor: ChaveIA["provedor"],
  passos: readonly PassoUsado[],
): Promise<Json[]> {
  const precos = new Map<string, LinhaPreco[]>();
  const linhas: Json[] = [];
  for (const [i, { modelo, passo }] of passos.slice(0, 8).entries()) {
    const uso = normalizarUso(passo.usage);
    let custo;
    if (provedor === "openrouter") {
      custo = custoDoProvedor(custoDoOpenRouter(passo));
    } else {
      if (!precos.has(modelo)) precos.set(modelo, await carregarPrecos(provedor, modelo));
      custo = custoPorTabela(precos.get(modelo) ?? [], uso, passo.usage.raw);
    }
    linhas.push({
      provedor,
      modelo,
      passo: i + 1,
      tokens_entrada: uso.entrada,
      tokens_cache_leitura: uso.cacheLeitura,
      tokens_cache_escrita: uso.cacheEscrita,
      tokens_saida: uso.saida,
      tokens_raciocinio: uso.raciocinio,
      custo_usd: custo.custo_usd,
      custo_origem: custo.custo_origem,
      preco_id: custo.preco_id,
      request_id: idDoPedido(passo),
      uso_bruto: limparUsoBruto(passo.usage.raw ?? null),
    });
  }
  return linhas;
}
