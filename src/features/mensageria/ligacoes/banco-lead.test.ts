// O lead da ligação (lerLeadDaLigacao): as últimas mensagens que vão no nina_lead da voz.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { banco, limparBanco } from "../ia/__testes__/dubles";

vi.mock("@/integrations/supabase/client.server", async () => ({
  supabaseAdmin: (await import("../ia/__testes__/dubles")).supabaseFalso,
}));

const { lerLeadDaLigacao } = await import("./banco.server");

function msg(id: string, minuto: number, extra: Record<string, unknown> = {}) {
  const em = new Date(Date.UTC(2026, 10, 23, 13, minuto)).toISOString();
  return {
    id,
    conversa_id: "c1",
    id_externo: `wamid.${id}`,
    direcao: "entrada",
    origem: "lead",
    tipo: "texto",
    texto: id,
    transcricao: null,
    midia_caminho: null,
    midia_mime: null,
    midia_nome: null,
    midia_status: null,
    status: "recebida",
    apagada_em: null,
    momento: em,
    criado_em: em,
    ...extra,
  };
}

beforeEach(() => {
  limparBanco({
    conversas: [{ id: "c1", contato_id: "k1" }],
    contatos: [{ id: "k1", nome: "Ana", nome_whatsapp: null, resumo_nina: null, etapa_id: null }],
    etapas: [],
    mensagens: [],
    ligacoes: [],
  });
});

describe("lerLeadDaLigacao", () => {
  // 5ª revisão do Sol 6.2, achado 3: o pedido é gravado com origem "nina" (para o gatilho de
  // inserção não tirar a conversa de ninguém), mas quem pede é a equipe
  it("o pedido de permissão para ligar sai como da Equipe; a resposta, do Lead; a Ciranda continua Ciranda", async () => {
    banco.tabelas["mensagens"] = [
      msg("Quanto custa?", 0),
      msg("O plano custa R$ 1.000.", 1, { direcao: "saida", origem: "nina", status: "enviada" }),
      msg("pedido", 2, {
        direcao: "saida",
        origem: "nina",
        tipo: "permissao_ligacao",
        texto: "Podemos te ligar por aqui, pelo WhatsApp?",
        status: "enviada",
      }),
      msg("aceite", 3, {
        tipo: "permissao_ligacao",
        texto: "Permitiu ligações pelo WhatsApp",
        id_externo: "permissao:wamid.pedido",
      }),
    ];
    const linhas = (await lerLeadDaLigacao("c1")).texto.split("\n");
    // o textoDoLead neutraliza o "[" do começo do texto de cada fala ("［")
    expect(linhas.slice(-4)).toEqual([
      "Lead: Quanto custa?",
      "Ciranda: O plano custa R$ 1.000.",
      "Equipe: ［a empresa pediu permissão para ligar] Podemos te ligar por aqui, pelo WhatsApp?",
      "Lead: ［resposta ao pedido para ligar] Permitiu ligações pelo WhatsApp",
    ]);
  });
});
