// A função nina-worker do Supabase da cópia (spec, §2, "Worker"): o worker da
// mensageria, em POST /nina-worker, chamado pelo toque do motor (acordar_motor, com a url_edge da
// base 0058) ou por um Job do Lovable. O handler é o mesmo da rota do site
// (nucleo/worker.server.ts, processarWorker), com o relógio desta 1ª linha e o ambiente da edge:
// a chave do motor (ou o Bearer), o laço de 45 s, o bastão e a renovação, e a resposta só no fim.
// Aqui, só o caminho e o método: segmento a mais dá 404; outro método, 405.
import { FUNCAO_WORKER } from "@/features/mensageria/nucleo/endereco-edge";
import { processarWorker } from "@/features/mensageria/nucleo/worker.server";

import {
  ambienteDaEdge,
  atender,
  ehVersao,
  respostaDaVersao,
  segmentosDaFuncao,
  semAmbiente,
} from "./comum.server";

function texto(status: number, corpo: string): Response {
  return new Response(corpo, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}
const naoEncontrado = () => texto(404, "nao_encontrado");
const naoPermitido = () => texto(405, "metodo_nao_permitido");

export function tratar(request: Request): Promise<Response> {
  // o orçamento do laço conta daqui, antes de qualquer conferência (como a 1ª linha da rota)
  const inicioEm = Date.now();
  return atender(FUNCAO_WORKER, async () => {
    const segmentos = segmentosDaFuncao(request.url, FUNCAO_WORKER);
    if (segmentos === null) return naoEncontrado();
    if (ehVersao(segmentos)) {
      return request.method === "GET" ? respostaDaVersao(FUNCAO_WORKER) : naoPermitido();
    }
    if (segmentos.length !== 0) return naoEncontrado();
    if (request.method !== "POST") return naoPermitido();
    const ambiente = ambienteDaEdge();
    if (!ambiente) return semAmbiente();
    return processarWorker(request, ambiente, inicioEm);
  });
}
