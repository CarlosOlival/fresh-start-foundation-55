// @vitest-environment node
import { describe, expect, it } from "vitest";

import { apagarCopiaDaConta, gravarCopiaBruta, lerCopiaBruta } from "@/features/onboarding/copia";
import {
  ESTADO_INICIAL,
  abrirProgresso,
  gravarEstadoOnboarding,
  lerCopiaDoNavegador,
  limparEstadoOnboarding,
  lerEstadoOnboarding,
} from "@/features/onboarding/estado";

// No servidor (a renderização do TanStack Start) não há window: a cópia do onboarding não é lida nem
// gravada, nada lança, e o módulo, que é compartilhado entre as requisições, não guarda estado.
describe("a cópia do onboarding sem navegador (SSR)", () => {
  it("abrir, gravar, ler e limpar não lançam e não guardam nada", () => {
    expect(typeof window).toBe("undefined");
    expect(abrirProgresso("u1")).toEqual({ estado: ESTADO_INICIAL, temAba: false });
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "conversa" });
    expect(lerEstadoOnboarding()).toBe(ESTADO_INICIAL);
    expect(lerCopiaDoNavegador("u1")).toBeNull();
    gravarCopiaBruta("u1", "{}");
    expect(lerCopiaBruta("u1")).toBeNull();
    apagarCopiaDaConta("u1");
    limparEstadoOnboarding();
  });
});
