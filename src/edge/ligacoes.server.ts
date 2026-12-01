// A função nina-ligacoes do Supabase da cópia (spec, §2): os callbacks que a
// ElevenLabs chama durante uma ligação, em POST /nina-ligacoes/<conexão>/<ação> (início, equipe e
// pós-chamada). O handler é o mesmo da rota do site (ligacoes/rotas.server.ts, processarLigacao),
// com o Request original (o Bearer, a assinatura e o corpo chegam como vieram) e o ambiente da
// edge, que decide só o toque do motor. Aqui, só o caminho e o método: ação fora da lista, id fora
// do formato, segmento a mais ou a menos dão 404, sem ir ao banco; outro método, 405.
import { FUNCAO_LIGACOES } from "@/features/mensageria/nucleo/endereco-edge";
import { processarLigacao } from "@/features/mensageria/ligacoes/rotas.server";
import { ACOES_LIGACAO } from "@/features/mensageria/ligacoes/tipos";

import {
  ambienteDaEdge,
  atender,
  ehIdDeConexao,
  ehVersao,
  respostaDaVersao,
  segmentosDaFuncao,
  semAmbiente,
} from "./comum.server";

/** As respostas de recusa, no formato das do handler (JSON, sem cache). */
function json(status: number, corpo: unknown): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
const naoEncontrado = () => json(404, { erro: "nao_encontrado" });
const naoPermitido = () => json(405, { erro: "metodo_nao_permitido" });

export function tratar(request: Request): Promise<Response> {
  return atender(FUNCAO_LIGACOES, async () => {
    const segmentos = segmentosDaFuncao(request.url, FUNCAO_LIGACOES);
    if (segmentos === null) return naoEncontrado();
    if (ehVersao(segmentos)) {
      return request.method === "GET" ? respostaDaVersao(FUNCAO_LIGACOES) : naoPermitido();
    }
    const [conexao, acao] = segmentos;
    if (
      segmentos.length !== 2 ||
      !ehIdDeConexao(conexao) ||
      !(ACOES_LIGACAO as readonly (string | undefined)[]).includes(acao)
    ) {
      return naoEncontrado();
    }
    if (request.method !== "POST") return naoPermitido();
    const ambiente = ambienteDaEdge();
    if (!ambiente) return semAmbiente();
    return processarLigacao(request, conexao, acao!, { ambiente });
  });
}
