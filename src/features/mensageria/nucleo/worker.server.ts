// Worker da mensageria (spec da mensageria, premissa "Worker" e "Resultado da prova"; e
// spec, "A rota"): chamado pelo toque do motor (o banco, com net.http_post e
// o cabeçalho x-nina-motor) ou por um Job gerenciado do Lovable (o Bearer do LOVABLE_CRON_SECRET).
// O mesmo handler serve a rota do site (src/routes/api/public/cron/mensageria.ts) e a função
// nina-worker da edge (src/edge/worker.server.ts; spec, §2, "Worker").
// Quem chama não espera a resposta, mas o pedido segue rodando (o Lovable corta a rota entre 50 e
// 60 s). Por isso ele responde só depois de rodar: confere quem chamou e roda o laço de passadas
// com orçamento de 45 s (ORCAMENTO_LACO_MS, no ciclo), contado de `inicioEm`: a 1ª linha da rota
// ou da função, antes da autenticação e dos imports, como o corte do Lovable. Nunca responde antes
// para rodar o laço depois (o pg_net só despacha o toque seguinte quando este responde).
// - Com o cabeçalho x-nina-motor, a chave decide (errada = 401, sem recuar para o Bearer); sem ele,
//   o Bearer do Lovable (o atual ou o anterior).
// - A cada chamada autenticada, grava configuracao.worker_visto_em (o sinal que a Saúde lê) e
//   prepara a cópia do remix (prepararCopia; na edge, também o endereço da edge: garantirEdge), ao
//   mesmo tempo que o laço roda, sem esperá-los antes: a falha só vai para o log. Pedido recusado
//   não prepara nada. Na edge, eles seguem protegidos pelo waitUntil: com o bastão passado, a
//   resposta não os espera; sem ele, a espera vai no máximo até a reserva do fim (3 s antes do
//   limite duro).
// - Depois do laço, espera fechar a janela do "recente" (esperarJanelaDoToque: o webhook que chegou
//   no fim do laço ocioso levou "recente" e contou com esta chamada), lê as pendências e pede outro
//   toque quando ainda há trabalho perto (deveRenovarToque). Devolve { ...resumo, toque, presas }
//   (toque: o resultado do pedido, ou null quando não pediu).
// - Tudo depois do laço (a espera da janela, a leitura das pendências e o toque) termina até o
//   limite duro (inicioEm + 45 s + 5 s): a espera para 3 s antes dele (numa partida a frio, o
//   vistoEm vem segundos depois do inicioEm); com pouco tempo, a leitura das pendências é pulada e a
//   regra decide só pelo trabalho achado; o teto do toque é o que sobra, e com menos de 500 ms ele
//   não sai (toque: "sem_tempo" na resposta).
// - No trecho final do laço, com trabalho perto, a chamada passa o bastão (motor.passarBastao):
//   pede a sucessora e responde já, porque o pg_net só despacha o pedido seguinte quando este
//   responde (spec, "A parada do worker").
// - Os toques (o bastão, a renovação e o das ligações presas): no site, os de sempre, sem origem
//   (acordarMotor(null)); na edge, com o endereço da edge garantido antes (tocarMotor).
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { emSegundoPlano } from "@/lib/segundo-plano";

import type { ResultadoPresas } from "../ligacoes/presas.server";
import type { Ambiente } from "./ambiente";
import type { DestinoDoToque, OpcoesToque, ResultadoToque } from "./motor.server";
import { FOLGA_CORTE_MS } from "./prazo";

/**
 * O prazo da conferência das ligações presas, contado do início da chamada: ela corre junto com o
 * laço (até 5 consultas de 5 s à ElevenLabs) e nenhuma consulta começa sem caber nele.
 */
const PRAZO_PRESAS_MS = 30_000;

/** Teto da leitura das pendências depois do laço (o laço já gastou ~45 s dos 50). */
const TETO_PENDENCIAS_MS = 2_000;
/** Com menos que isto até o limite duro, a leitura das pendências é pulada. */
const MIN_PENDENCIAS_MS = 1_500;
/** O que a leitura das pendências deixa para o toque, dentro do que sobra. */
const RESERVA_DEPOIS_PENDENCIAS_MS = 1_000;
/** O que a espera da janela deixa até o limite duro: a leitura inteira (2 s) e 1 s para o toque. */
const RESERVA_DEPOIS_ESPERA_MS = TETO_PENDENCIAS_MS + RESERVA_DEPOIS_PENDENCIAS_MS;
/** Com menos que isto até o limite duro, o toque de renovação não sai. */
const MIN_TOQUE_MS = 500;

/**
 * O worker (POST). `inicioEm` é o Date.now() da 1ª linha de quem chama (a rota ou a função da
 * edge), lido antes de qualquer import; `ambiente` decide só os toques e o preparo (ambiente.ts).
 */
export async function processarWorker(
  request: Request,
  ambiente: Ambiente,
  inicioEm: number = Date.now(),
): Promise<Response> {
  const chave = request.headers.get("x-nina-motor");
  if (chave !== null) {
    const { conferirChaveDoMotor } = await import("./motor.server");
    if (!(await conferirChaveDoMotor(chave))) {
      return new Response("Unauthorized", { status: 401 });
    }
  } else {
    const negado = await authenticateCronRequest(request);
    if (negado) return negado;
  }

  const [{ rodarLaco, achouTrabalho, ORCAMENTO_LACO_MS }, { marcarWorkerVisto }, motor] =
    await Promise.all([
      import("./ciclo.server"),
      import("./banco.server"),
      import("./motor.server"),
    ]);
  // na edge, os toques desta chamada levam o ref (o endereço da edge garantido antes); no site, os
  // de sempre, sem origem
  const ref = ambiente.via === "edge" ? ambiente.ref : null;
  // o limite duro da chamada: o orçamento do laço mais a folga até o corte (50 s desde o início)
  const limite = inicioEm + ORCAMENTO_LACO_MS + FOLGA_CORTE_MS;
  const edge: DestinoDoToque | null = ref !== null ? { via: "edge", ref } : null;
  const acordar = (opcoes: OpcoesToque): Promise<ResultadoToque> =>
    edge ? motor.tocarMotor(edge, opcoes) : motor.acordarMotor(null, opcoes);
  // não espera antes do laço; marcarWorkerVisto, prepararCopia e garantirEdge nunca lançam (a
  // falha vai para o log)
  const vistoEm = Date.now();
  const visto = marcarWorkerVisto(new Date(vistoEm)).catch(() => false);
  const preparo: Promise<unknown> = (
    ref !== null ? motor.garantirEdge(ref) : motor.prepararCopia()
  ).catch(() => "falhou" as const);
  // na edge, o preparo e o registro seguem até o fim mesmo depois da resposta
  if (ref !== null) emSegundoPlano(preparo);
  // as ligações presas em "em andamento" (ligacoes/presas.server.ts): junto com o laço, com
  // prazo; nunca derrubam o worker
  const presas: Promise<ResultadoPresas> = import("../ligacoes/presas.server")
    .then((p) =>
      p.fecharLigacoesPresas({
        fimEm: inicioEm + PRAZO_PRESAS_MS,
        ...(edge ? { destino: edge } : {}),
      }),
    )
    .catch(() => "falhou" as const);
  // nos últimos ~22 s, pede a próxima chamada já se há trabalho perto (a parada do worker)
  const resumo = await rodarLaco({
    inicioEm,
    passarBastao: edge ? (fimEm: number) => motor.passarBastao(fimEm, edge) : motor.passarBastao,
  });
  // no site, o de sempre. Na edge, o preparo e o registro já estão protegidos (waitUntil): com o
  // bastão passado, a resposta não os espera (a sucessora só sai da fila do pg_net quando esta
  // responder); sem o bastão, a espera vai no máximo até a reserva do fim (a leitura das
  // pendências e o toque). O toque da edge sem o endereço registrado não sai: o próximo
  // acontecimento tenta de novo.
  const esperaPreparo =
    ref === null
      ? preparo
      : resumo.bastao
        ? null
        : motor.comTeto<unknown>(
            preparo,
            Math.max(0, limite - RESERVA_DEPOIS_ESPERA_MS - Date.now()),
            "falhou",
          );
  await Promise.all([visto, esperaPreparo]);
  // bastão passado: a sucessora está na fila do pg_net, que só a despacha quando esta
  // chamada responder. Responde já, sem a espera da janela, a leitura e a renovação.
  if (resumo.bastao) {
    // a sucessora confere as presas de novo: estas seguem depois da resposta, sem atrasá-la
    emSegundoPlano(presas);
    return Response.json({ ...resumo, toque: null, presas: "segundo_plano" });
  }
  const presasFeito = await presas;
  // o laço ocioso acaba em ~38 s; a janela do "recente" vai até vistoEm + 40 s, mas a espera
  // nunca passa do limite duro menos a leitura e o toque
  await motor.esperarJanelaDoToque(vistoEm, limite - RESERVA_DEPOIS_ESPERA_MS);

  const resta = limite - Date.now();
  const pendencias =
    resta < MIN_PENDENCIAS_MS
      ? null
      : await motor.comTeto(
          motor.pendenciasDoMotor(),
          Math.min(TETO_PENDENCIAS_MS, resta - RESERVA_DEPOIS_PENDENCIAS_MS),
          null,
        );
  let toque: ResultadoToque | "sem_tempo" | null = null;
  if (motor.deveRenovarToque(pendencias, achouTrabalho(resumo))) {
    const restaToque = limite - Date.now();
    // sem tempo para o toque, não pede: a resposta registra (o próximo acontecimento acorda)
    toque =
      restaToque < MIN_TOQUE_MS
        ? "sem_tempo"
        : await acordar({ renovar: true, tetoMs: Math.min(motor.TETO_TOQUE_MS, restaToque) });
  }
  return Response.json({ ...resumo, toque, presas: presasFeito });
}
