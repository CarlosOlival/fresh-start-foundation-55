// As regras de teclado das caixas de várias linhas (o compositor do Chat e a conversa do onboarding):
// quando o Enter envia e quando ele só quebra a linha.
import { useEffect, useState, type KeyboardEvent } from "react";

/**
 * O Enter que envia: sem Shift (Shift+Enter quebra a linha) e fora da composição de acentos (IME).
 * No Safari, o Enter que confirma um acento ou uma sugestão chega com isComposing falso e keyCode 229.
 */
export function enterEnvia(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
  if (e.key !== "Enter" || e.shiftKey) return false;
  return !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229;
}

/** Tela de toque (celular, tablet): o teclado da tela tem a tecla de quebrar linha e não tem Shift. */
export const CONSULTA_TOQUE = "(hover: none) and (pointer: coarse)";

export function telaDeToque(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.(CONSULTA_TOQUE).matches;
}

/** A mesma consulta, acompanhando a troca. Começa falsa: o servidor não sabe a tela (sem erro de hidratação). */
export function useTelaDeToque(): boolean {
  const [toque, setToque] = useState(false);
  useEffect(() => {
    const mq = typeof window !== "undefined" ? window.matchMedia?.(CONSULTA_TOQUE) : undefined;
    if (!mq) return;
    const ler = () => setToque(mq.matches);
    ler();
    mq.addEventListener?.("change", ler);
    return () => mq.removeEventListener?.("change", ler);
  }, []);
  return toque;
}
