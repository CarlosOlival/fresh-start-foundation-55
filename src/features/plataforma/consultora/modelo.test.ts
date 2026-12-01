import { APICallError } from "ai";
import { describe, expect, it } from "vitest";

import {
  ehRecusaDoModelo,
  escolherModelo,
  FOLGA_RACIOCINIO,
  limiteDeSaida,
  MAX_SAIDA,
  opcoesDaConsultora,
} from "./modelo";

function erroHttp(statusCode: number, message: string, responseBody?: string) {
  return new APICallError({
    message,
    url: "https://provedor.exemplo/v1",
    requestBodyValues: {},
    statusCode,
    ...(responseBody ? { responseBody } : {}),
  });
}

describe("consultora: a escolha do modelo", () => {
  it("o mais barato do mesmo provedor do cérebro", () => {
    expect(escolherModelo("anthropic", "claude-opus-5-5")).toEqual({
      modelo: "claude-haiku-5-5",
      doCerebro: false,
    });
    expect(escolherModelo("openai", "gpt-6.1-sol")).toEqual({
      modelo: "gpt-6-luna",
      doCerebro: false,
    });
    // OpenRouter: empate de preço com o GPT-6 Luna; fica o recomendado
    expect(escolherModelo("openrouter", "google/gemini-3.8-flash")).toEqual({
      modelo: "anthropic/claude-haiku-5.5",
      doCerebro: false,
    });
  });

  it("o do cérebro quando ele já é o mais barato (ou empata)", () => {
    expect(escolherModelo("anthropic", "claude-haiku-5-5")).toEqual({
      modelo: "claude-haiku-5-5",
      doCerebro: true,
    });
    expect(escolherModelo("openrouter", "openai/gpt-6-luna")).toEqual({
      modelo: "openai/gpt-6-luna",
      doCerebro: true,
    });
  });

  it("modelo fora da lista: o mais barato da lista; provedor sem lista: o do cérebro", () => {
    expect(escolherModelo("openrouter", "meta/llama-qualquer").modelo).toBe(
      "anthropic/claude-haiku-5.5",
    );
    expect(escolherModelo("groq", "whisper-large")).toEqual({
      modelo: "whisper-large",
      doCerebro: true,
    });
  });

  it("o limite de saída: o texto, mais a folga do raciocínio onde ele conta (ensaio de 30/11/2026)", () => {
    expect(MAX_SAIDA).toBe(500);
    expect(limiteDeSaida("anthropic")).toBe(MAX_SAIDA);
    expect(limiteDeSaida("openai")).toBe(MAX_SAIDA + FOLGA_RACIOCINIO);
    expect(limiteDeSaida("openrouter")).toBe(MAX_SAIDA + FOLGA_RACIOCINIO);
  });

  it("na OpenAI, o raciocínio no low, com as opções do cérebro; nos outros, só as do cérebro", () => {
    expect(opcoesDaConsultora("openai", { openai: { store: false } })).toEqual({
      openai: { store: false, reasoningEffort: "low", reasoningSummary: null },
    });
    const anthropic = { anthropic: { cacheControl: { type: "ephemeral" } } };
    expect(opcoesDaConsultora("anthropic", anthropic)).toBe(anthropic);
    expect(opcoesDaConsultora("openrouter", {})).toEqual({});
  });

  it("a recusa do modelo: 404, ou 400 que fala do modelo; a chave e o crédito não contam", () => {
    expect(ehRecusaDoModelo(erroHttp(404, "Not Found"))).toBe(true);
    expect(
      ehRecusaDoModelo(
        erroHttp(400, "Bad Request", '{"error":{"message":"model: claude-haiku-5-5 not allowed"}}'),
      ),
    ).toBe(true);
    expect(ehRecusaDoModelo(erroHttp(400, "max_tokens too large"))).toBe(false);
    expect(ehRecusaDoModelo(erroHttp(401, "invalid x-api-key"))).toBe(false);
    expect(ehRecusaDoModelo(erroHttp(402, "Payment required: model credits"))).toBe(false);
    expect(ehRecusaDoModelo(new Error("rede"))).toBe(false);
  });
});
