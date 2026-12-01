// Os limites da resposta falada do onboarding (o microfone da conversa), comuns ao gravador do
// navegador (conversa/ditado.ts), ao filtro dos pedidos (src/start.ts) e ao servidor
// (servidor.server.ts). Sem dependência de servidor: o navegador também importa este arquivo.
//
// A duração real não é conferida (não há parser de áudio aqui), e não precisa: só o admin usa, com
// a chave e o dinheiro dele; o navegador para a gravação aos 2 min; e o tamanho, que o servidor
// confere, é o teto real do custo (a gravação tem taxa fixa).

/** A taxa pedida ao MediaRecorder: fala com clareza para a transcrição (no Chrome 158, ~30 kbps reais). */
export const TAXA_AUDIO_RESPOSTA_BPS = 32_000;
/** A gravação para sozinha aos 2 min no navegador. */
export const MAX_DURACAO_RESPOSTA_MS = 120_000;
/**
 * O maior áudio aceito. 32 kbps × 120 s = 3.840.000 bits = 480 kB; 1 MiB (1.048.576 bytes) dá mais
 * de 2× de folga para o contêiner, a taxa que oscila e um navegador que grave a até ~64 kbps.
 */
export const MAX_BYTES_AUDIO_RESPOSTA = 1024 * 1024;
/** O formulário leva também a duração, o nome do arquivo e as linhas de fronteira: centenas de bytes. */
export const MARGEM_FORMULARIO_BYTES = 16 * 1024;

function ascii(bytes: Uint8Array, inicio: number, texto: string): boolean {
  if (bytes.length < inicio + texto.length) return false;
  for (let i = 0; i < texto.length; i++)
    if (bytes[inicio + i] !== texto.charCodeAt(i)) return false;
  return true;
}

/**
 * Os formatos (os nomes do formatoDoMime da mensageria) que os primeiros bytes do arquivo indicam:
 * WebM/Matroska (1A 45 DF A3), MP4 ("ftyp" no byte 4), OGG ("OggS"), WAV ("RIFF" … "WAVE"), FLAC
 * ("fLaC"), MP3 com etiqueta ("ID3") e o quadro de áudio que começa com FFEx/FFFx (MP3 ou AAC).
 * Lista vazia: não é áudio conhecido.
 */
export function formatosPelosBytes(bytes: Uint8Array): string[] {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  )
    return ["webm"];
  if (ascii(bytes, 4, "ftyp")) return ["m4a"];
  if (ascii(bytes, 0, "OggS")) return ["ogg"];
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WAVE")) return ["wav"];
  if (ascii(bytes, 0, "fLaC")) return ["flac"];
  if (ascii(bytes, 0, "ID3")) return ["mp3", "aac"];
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) return ["mp3", "aac"];
  return [];
}

const TIPOS_DE_FORMULARIO = ["multipart/form-data", "application/x-www-form-urlencoded"];

/** O pedido, como o filtro o lê (o Request do servidor serve). */
export type PedidoFormulario = { method: string; headers: Headers };

function payloadDoJwt(token: string): Record<string, unknown> | null {
  const partes = token.split(".");
  if (partes.length !== 3 || !partes[1]) return null;
  try {
    const base64 = partes[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4))) as unknown;
    return json && typeof json === "object" && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * O filtro de uma função de servidor que recebe formulário (hoje, só a resposta falada): o TanStack lê
 * o formulário inteiro antes do requireSupabaseAuth e da lógica. Aqui, antes de ler o corpo, recusa
 * o pedido sem Content-Length (411), maior que o teto do áudio mais a margem do formulário (413) ou
 * sem sessão (401: sem o token Bearer, ou com um token que não é JWT, sem `sub` ou vencido). A
 * assinatura do token continua conferida no requireSupabaseAuth. null = segue. Uma função nova que
 * receba formulário maior precisa rever este teto.
 */
export function recusaDoFormulario(
  pedido: PedidoFormulario,
  agoraMs = Date.now(),
): Response | null {
  if (pedido.method.toUpperCase() !== "POST") return null;
  const tipo = (pedido.headers.get("content-type") ?? "").toLowerCase();
  if (!TIPOS_DE_FORMULARIO.some((t) => tipo.includes(t))) return null;

  const tamanho = pedido.headers.get("content-length");
  if (tamanho === null || !/^\d{1,12}$/.test(tamanho.trim())) {
    return new Response("Pedido sem tamanho.", { status: 411 });
  }
  if (Number(tamanho) > MAX_BYTES_AUDIO_RESPOSTA + MARGEM_FORMULARIO_BYTES) {
    return new Response("Pedido grande demais.", { status: 413 });
  }

  const autorizacao = pedido.headers.get("authorization") ?? "";
  const token = autorizacao.startsWith("Bearer ") ? autorizacao.slice(7).trim() : "";
  const payload = token ? payloadDoJwt(token) : null;
  const exp = typeof payload?.["exp"] === "number" ? payload["exp"] : null;
  const valido =
    !!payload &&
    typeof payload["sub"] === "string" &&
    payload["sub"] !== "" &&
    // 60 s de tolerância para o relógio
    (exp === null || exp * 1000 > agoraMs - 60_000);
  if (!valido) return new Response("Sem sessão.", { status: 401 });
  return null;
}
