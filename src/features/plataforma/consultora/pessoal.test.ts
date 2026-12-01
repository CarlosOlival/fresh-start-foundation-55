import { describe, expect, it } from "vitest";

import { filtrarPessoal } from "./pessoal";

describe("consultora: o filtro de dado pessoal do Contexto", () => {
  it.each([
    ["Fale com ana.souza+vendas@empresa.com.br", "Fale com [e-mail]"],
    ["WhatsApp (11) 98765-4321", "WhatsApp [telefone]"],
    ["Ligue 11 98765-4321 ou +55 11 3333-4444", "Ligue [telefone] ou [telefone]"],
    ["+5511987654321", "[telefone]"],
    ["Fixo 3333.4444", "Fixo [telefone]"],
    ["Celular 11987654321", "Celular [telefone]"],
    ["CPF 123.456.789-09 do dono", "CPF [CPF] do dono"],
    ["CPF 12345678909", "CPF [CPF]"],
  ])("%s", (entrada, saida) => {
    expect(filtrarPessoal(entrada)).toBe(saida);
  });

  it("não mexe no que é da empresa: preço, horário, CNPJ, CEP e endereço", () => {
    const texto =
      "De R$ 1.500,00 a R$ 40.000. Seg a sex, 8h às 18h. CNPJ 12.345.678/0001-90. " +
      "Rua das Flores, 120, CEP 01310-100. Plano Pro 2026.";
    expect(filtrarPessoal(texto)).toBe(texto);
  });

  it("junta tudo num texto só", () => {
    expect(
      filtrarPessoal(
        "Preço: R$ 3 mil. Dúvidas: joao@loja.com, (21) 99999-0000. CNPJ 12345678/0001-90.",
      ),
    ).toBe("Preço: R$ 3 mil. Dúvidas: [e-mail], [telefone]. CNPJ 12345678/0001-90.");
  });
});
