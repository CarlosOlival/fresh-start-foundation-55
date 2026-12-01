// Worker da mensageria no site: o toque antigo do motor (x-nina-motor) ou um Job do Lovable
// (Bearer). O handler é o mesmo da função nina-worker da edge: nucleo/worker.server.ts
// (processarWorker), que explica a autenticação, o laço de 45 s, o bastão e a renovação. Aqui, só o
// relógio da 1ª linha (antes do import, que numa partida a frio leva tempo) e o destino do motor:
// desde a ativação da edge (spec, §3), os toques desta chamada (o bastão, a
// renovação, as presas) e o preparo vão para a edge (ambienteDoSite). Sem o ref: 500, sem fallback.
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/cron/mensageria")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        // antes da autenticação e do import do ciclo, que numa partida a frio leva tempo
        const inicioEm = Date.now();
        const [{ processarWorker }, { ambienteDoSite, semAmbienteDoSite }] = await Promise.all([
          import("@/features/mensageria/nucleo/worker.server"),
          import("@/features/mensageria/motor-site.server"),
        ]);
        const ambiente = ambienteDoSite();
        if (!ambiente) return semAmbienteDoSite();
        return processarWorker(request, ambiente, inicioEm);
      },
    },
  },
});
