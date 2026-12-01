// A gravação de áudio pelo microfone (MediaRecorder), comum ao compositor do Chat e à resposta falada
// da conversa do onboarding: se o navegador grava, em que formato e como soltar o microfone.

/**
 * Os formatos da gravação, na ordem de preferência: o OGG com Opus (o do áudio do WhatsApp, que o
 * Firefox grava), o MP4 com AAC (o Chrome recente e o Safari) e, por último, o WebM com Opus. A API
 * oficial da Meta não aceita WebM, por isso ele fica só para o navegador que não grava os outros
 * (spec da ligação, 2.6). Sem nenhum, vale o padrão do navegador.
 */
export const FORMATOS_AUDIO: readonly string[] = [
  "audio/ogg;codecs=opus",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/webm",
];

/** O primeiro formato de `FORMATOS_AUDIO` que o navegador grava ("" = o padrão dele). */
export function escolherFormatoAudio(): string {
  const MR = (globalThis as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
  if (!MR || typeof MR.isTypeSupported !== "function") return "";
  for (const f of FORMATOS_AUDIO) {
    try {
      if (MR.isTypeSupported(f)) return f;
    } catch {
      /* o navegador que recusa a pergunta fica com o padrão */
    }
  }
  return "";
}

/** Se o navegador grava áudio (MediaRecorder e acesso ao microfone). */
export function podeGravarAudio(): boolean {
  return (
    typeof (globalThis as { MediaRecorder?: unknown }).MediaRecorder === "function" &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

/** Solta o microfone: para todas as faixas do stream (a luz de "gravando" do navegador apaga). */
export function pararFaixas(stream: MediaStream | null | undefined): void {
  try {
    for (const faixa of stream?.getTracks() ?? []) faixa.stop();
  } catch {
    /* faixa já parada */
  }
}
