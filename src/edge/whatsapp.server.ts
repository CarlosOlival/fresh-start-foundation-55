// A função nina-whatsapp do Supabase da cópia (spec, §2): o webhook dos quatro
// gateways, em /nina-whatsapp/<gateway>/<conexão> (GET: o desafio da Meta; POST: os eventos). O
// handler é o mesmo da rota do site (nucleo/webhook.server.ts, processarWebhook), com o Request
// original (o corpo, a query ?t= e os cabeçalhos da assinatura chegam como vieram) e o ambiente da
// edge, que decide só o toque do motor. Aqui, só o caminho e o método: gateway fora da lista, id
// fora do formato, segmento a mais ou a menos dão 404, sem ir ao banco; outro método, 405.
import { FUNCAO_WHATSAPP } from "@/features/mensageria/nucleo/endereco-edge";
import { GATEWAYS_MENSAGERIA, type GatewayId } from "@/features/mensageria/nucleo/tipos";
import { processarWebhook } from "@/features/mensageria/nucleo/webhook.server";

import {
  ambienteDaEdge,
  atender,
  ehIdDeConexao,
  ehVersao,
  respostaDaVersao,
  segmentosDaFuncao,
  semAmbiente,
} from "./comum.server";

/** As respostas de recusa, no formato das do handler (texto puro). */
function texto(status: number, corpo: string): Response {
  return new Response(corpo, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}
const naoEncontrado = () => texto(404, "nao_encontrado");
const naoPermitido = () => texto(405, "metodo_nao_permitido");

function ehGateway(v: string | undefined): v is GatewayId {
  return (GATEWAYS_MENSAGERIA as readonly (string | undefined)[]).includes(v);
}

export function tratar(request: Request): Promise<Response> {
  return atender(FUNCAO_WHATSAPP, async () => {
    const segmentos = segmentosDaFuncao(request.url, FUNCAO_WHATSAPP);
    if (segmentos === null) return naoEncontrado();
    if (ehVersao(segmentos)) {
      return request.method === "GET" ? respostaDaVersao(FUNCAO_WHATSAPP) : naoPermitido();
    }
    const [gateway, conexao] = segmentos;
    if (segmentos.length !== 2 || !ehGateway(gateway) || !ehIdDeConexao(conexao)) {
      return naoEncontrado();
    }
    if (request.method !== "GET" && request.method !== "POST") return naoPermitido();
    const ambiente = ambienteDaEdge();
    if (!ambiente) return semAmbiente();
    return processarWebhook(request, gateway, conexao, ambiente);
  });
}
