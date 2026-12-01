// Webhook dos gateways de WhatsApp (spec da mensageria, premissa "Webhook"). GET responde ao
// desafio da Meta; POST recebe os eventos. A lógica fica no servidor e é carregada aqui dentro; é a
// mesma da função nina-whatsapp da edge (src/edge/whatsapp.server.ts). Desde a ativação da edge
// (spec, §3), esta rota só atende os webhooks que já a usam, e o toque do motor
// vai para a edge (ambienteDoSite), sem a origem do pedido. Sem o ref: 500, sem fallback.
import { createFileRoute } from "@tanstack/react-router";

async function tratar(request: Request, params: { gateway: string; conexao: string }) {
  const [{ processarWebhook }, { ambienteDoSite, semAmbienteDoSite }] = await Promise.all([
    import("@/features/mensageria/nucleo/webhook.server"),
    import("@/features/mensageria/motor-site.server"),
  ]);
  const ambiente = ambienteDoSite();
  if (!ambiente) return semAmbienteDoSite();
  return processarWebhook(request, params.gateway, params.conexao, ambiente);
}

export const Route = createFileRoute("/api/public/whatsapp/$gateway/$conexao")({
  server: {
    handlers: {
      GET: ({ request, params }) => tratar(request, params),
      POST: ({ request, params }) => tratar(request, params),
    },
  },
});
