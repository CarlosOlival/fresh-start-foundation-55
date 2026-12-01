// As bolhas vão ao lead como o modelo escreveu, só aparadas. O separador de frases grudadas saiu do
// envio na 5ª conferência do Sol (25/11/2026): ele mudava código, cupom, domínio e nome de produto.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

const { bolhasDaFerramenta, bolhasDoTexto } = await import("./responder.server");

const INTACTAS = [
  "Use o cupom oferta.Hoje no carrinho.",
  "Use o site loja.Se para consultar o pedido.",
  "O kit.Pro vem com o manual.PDF.",
  "Conheça o Help!Desk e o Bem!Estar.",
  "Abra o relatorio.Hoje e o recibo.Confirma.",
  "Fonte: https://www.cxtrends.com.br/ e www.Site.com.br",
  "Dá R$ 1.042 no total.",
  "total de R$ 450 antes de qualquer desconto.Se tiver condição",
];

const chamada = (bolhas: string[]) => [
  { passo: 0, ferramenta: "responder", entrada: { bolhas }, resultado: { ok: true } },
];

describe("bolhas como o modelo escreveu", () => {
  it("da ferramenta responder: só aparadas, sem mudar o texto", () => {
    for (const bolha of INTACTAS) {
      expect(bolhasDaFerramenta(chamada([bolha]) as never)).toEqual([bolha]);
    }
    expect(bolhasDaFerramenta(chamada(["Anotei.Fica pronto amanhã.", "  Valeu!  "]) as never)).toEqual([
      "Anotei.Fica pronto amanhã.",
      "Valeu!",
    ]);
  });

  it("do texto final: os parágrafos viram bolhas, sem mudar o texto", () => {
    for (const bolha of INTACTAS) expect(bolhasDoTexto(bolha)).toEqual([bolha]);
    expect(bolhasDoTexto("Oi.Tudo bem?\n\nPode mandar.")).toEqual(["Oi.Tudo bem?", "Pode mandar."]);
  });
});
