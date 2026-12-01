import type { KeyboardEvent } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { CONSULTA_TOQUE, enterEnvia, telaDeToque } from "./teclado";

// só o que o enterEnvia lê do evento de tecla do React
const tecla = (
  key: string,
  extra: { shiftKey?: boolean; isComposing?: boolean; keyCode?: number } = {},
) =>
  ({
    key,
    shiftKey: !!extra.shiftKey,
    nativeEvent: {
      isComposing: !!extra.isComposing,
      keyCode: extra.keyCode ?? (key === "Enter" ? 13 : 0),
    },
  }) as unknown as KeyboardEvent<HTMLTextAreaElement>;

describe("enterEnvia", () => {
  it("Enter sozinho envia", () => {
    expect(enterEnvia(tecla("Enter"))).toBe(true);
  });

  it("Shift+Enter quebra a linha", () => {
    expect(enterEnvia(tecla("Enter", { shiftKey: true }))).toBe(false);
  });

  it("o Enter que confirma um acento (isComposing) não envia", () => {
    expect(enterEnvia(tecla("Enter", { isComposing: true }))).toBe(false);
  });

  it("o Enter da composição no Safari (keyCode 229, isComposing falso) não envia", () => {
    expect(enterEnvia(tecla("Enter", { keyCode: 229 }))).toBe(false);
  });

  it("outra tecla não envia", () => {
    expect(enterEnvia(tecla("a"))).toBe(false);
  });
});

describe("telaDeToque", () => {
  const original = window.matchMedia;
  afterEach(() => {
    window.matchMedia = original;
  });

  it("segue a consulta de toque (sem hover e com ponteiro grosso)", () => {
    expect(telaDeToque()).toBe(false);
    window.matchMedia = ((q: string) => ({
      matches: q === CONSULTA_TOQUE,
      media: q,
    })) as unknown as typeof window.matchMedia;
    expect(telaDeToque()).toBe(true);
  });
});
