// Rotas que a ElevenLabs chama durante uma ligação pelo WhatsApp (spec, 2.2):
// início, a ferramenta "passar para a equipe" e o pós-chamada. Só POST. A lógica fica no
// servidor e é carregada aqui dentro; é a mesma da função nina-ligacoes da edge
// (src/edge/ligacoes.server.ts). Desde a ativação da edge (spec, §5), esta
// rota só atende as ligações ativadas antes, que ainda a usam, e o toque do motor vai para a edge
// (ambienteDoSite), sem a origem do pedido. Sem o ref: 500, sem fallback.
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/ligacoes/$conexao/$acao")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const [{ processarLigacao }, { ambienteDoSite, semAmbienteDoSite }] = await Promise.all([
          import("@/features/mensageria/ligacoes/rotas.server"),
          import("@/features/mensageria/motor-site.server"),
        ]);
        const ambiente = ambienteDoSite();
        if (!ambiente) return semAmbienteDoSite();
        return processarLigacao(request, params.conexao, params.acao, { ambiente });
      },
    },
  },
});
