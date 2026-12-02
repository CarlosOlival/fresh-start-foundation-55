// Funções de servidor da plataforma (spec de ligar as telas ao banco, 2.4, primeiro bloco).
// Uso no navegador:
//   await garantirBucketMidias({ data: {} })            → { ok: true }                    (membro)
//   await garantirBucketContexto({ data: {} })          → { ok: true }                    (admin)
//   await pedirEnvio({ data: {} })                      → { ok: true, enviados, falhas, devolvidos, incertos } (membro)
//   await marcarLidaNoWhatsApp({ data: { conversaId } }) → { ok: true, marcada }          (membro)
//   await apagarContato({ data: { contatoId } })        → { ok: true }                    (admin)
//   await acordarMotorPelaTela({ data: {} })            → { ok: true, toque }             (membro)
//   await transcreverRespostaOnboarding({ data: formularioDaResposta({ audio, duracaoMs }) })
//                                                       → { ok: true, texto }             (admin)
// Falha: { ok: false, erro: "sem_acesso" | "nao_encontrado" | "falha", mensagem? (só o código) }.
// A lógica fica em servidor.server.ts, que entra por import() dentro do handler para não ir ao
// navegador (ele carrega o supabaseAdmin e o código da mensageria).
// O toque no motor (acordarMotorPelaTela e o fim do pedirEnvio) vai para a edge desta cópia, pelo
// ref do .env (mensageria/motor-site.server.ts): nada do pedido (nem a URL, nem o cabeçalho Origin)
// vira endereço do motor (spec, §3).
//
// A camada de dados recebe estas funções pela prop `servidor` do <ProvedorDados fonte="banco">:
//   <ProvedorDados fonte="banco" servidor={servidorDaPlataforma}>
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { ServidorDados } from "./ProvedorDados";
import type {
  EntradaApagarContato,
  EntradaDescreverDocumento,
  EntradaMarcarLida,
  EntradaTranscreverResposta,
} from "./servidor.server";

export type {
  DocumentoDescrito,
  EntradaApagarContato,
  EntradaDescreverDocumento,
  EntradaMarcarLida,
  ResultadoAcordarMotor,
  ResultadoApagarContato,
  ResultadoDescreverDocumento,
  ResultadoGarantirBucket,
  ResultadoMarcarLida,
  ResultadoPedirEnvio,
  ResultadoTranscreverResposta,
} from "./servidor.server";

// ---------- leitura das entradas (erro genérico, sem nenhum valor da entrada) ----------

function objeto(entrada: unknown): Record<string, unknown> {
  if (entrada === null || typeof entrada !== "object" || Array.isArray(entrada)) {
    throw new Error("Pedido inválido.");
  }
  return entrada as Record<string, unknown>;
}

/** Ações sem entrada: aceita só nada ou um objeto vazio. */
export function lerEntradaVazia(entrada: unknown): Record<string, never> {
  if (entrada === undefined || entrada === null) return {};
  if (Object.keys(objeto(entrada)).length > 0) throw new Error("Pedido inválido.");
  return {};
}

/** Só a forma; o uuid é conferido na lógica, que responde nao_encontrado (como o 22P02). */
function lerId(e: Record<string, unknown>, campo: string): string {
  const v = e[campo];
  if (typeof v !== "string" || v.length > 100) throw new Error(`Pedido inválido: ${campo}.`);
  return v.trim();
}

export function lerEntradaMarcarLida(entrada: unknown): EntradaMarcarLida {
  return { conversaId: lerId(objeto(entrada), "conversaId") };
}

export function lerEntradaApagarContato(entrada: unknown): EntradaApagarContato {
  return { contatoId: lerId(objeto(entrada), "contatoId") };
}

export function lerEntradaDescreverDocumento(entrada: unknown): EntradaDescreverDocumento {
  const e = objeto(entrada);
  const nome = e["nome"];
  if (typeof nome !== "string" || nome.length > 300) throw new Error("Pedido inválido: nome.");
  const miniatura = e["miniatura"];
  if (
    miniatura !== undefined &&
    miniatura !== null &&
    (typeof miniatura !== "string" || miniatura.length > 60_000)
  ) {
    throw new Error("Pedido inválido: miniatura.");
  }
  return {
    documentoId: lerId(e, "documentoId"),
    nome,
    ...(typeof miniatura === "string" ? { miniatura } : {}),
  };
}

/** A resposta falada do onboarding, como o navegador manda: o áudio e quanto ele durou. */
export type AudioResposta = { audio: Blob; duracaoMs: number };

/** A extensão do arquivo pelo tipo (só para o nome do arquivo no formulário: vale o tipo). */
function extensaoDoAudio(mime: string): string {
  const base = (mime.split(";")[0] ?? "").trim().toLowerCase();
  if (base === "audio/mp4" || base === "audio/x-m4a") return "m4a";
  return base.split("/")[1]?.replace(/[^a-z0-9]/g, "") || "audio";
}

/**
 * O formulário (multipart) da resposta falada: o áudio vai em binário, sem base64 nem JSON. O filtro
 * de `src/start.ts` recusa o pedido grande antes de o formulário ser lido; o limite (1 MiB, 2 min,
 * em `resposta-falada.ts`) é conferido de novo na lógica.
 */
export function formularioDaResposta({ audio, duracaoMs }: AudioResposta): FormData {
  const form = new FormData();
  form.append("audio", audio, `resposta.${extensaoDoAudio(audio.type)}`);
  form.append("duracaoMs", String(Math.max(0, Math.round(duracaoMs))));
  return form;
}

/** O formulário da resposta falada: um arquivo de áudio e a duração em milissegundos. */
export function lerEntradaTranscreverResposta(entrada: unknown): EntradaTranscreverResposta {
  if (typeof FormData === "undefined" || !(entrada instanceof FormData)) {
    throw new Error("Pedido inválido.");
  }
  const audio = entrada.get("audio");
  if (typeof Blob === "undefined" || !(audio instanceof Blob)) {
    throw new Error("Pedido inválido: audio.");
  }
  const bruto = entrada.get("duracaoMs");
  const duracaoMs = typeof bruto === "string" && /^\d{1,9}$/.test(bruto) ? Number(bruto) : NaN;
  if (!Number.isFinite(duracaoMs)) throw new Error("Pedido inválido: duracaoMs.");
  const mime = audio.type;
  if (mime.length > 100) throw new Error("Pedido inválido: audio.");
  return { audio, mime, duracaoMs };
}

// ---------- funções ----------

export const garantirBucketMidias = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { garantirBucketMidiasLogica } = await import("./servidor.server");
    return garantirBucketMidiasLogica({ supabase: context.supabase, userId: context.userId });
  });

export const garantirBucketContexto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { garantirBucketContextoLogica } = await import("./servidor.server");
    return garantirBucketContextoLogica({ supabase: context.supabase, userId: context.userId });
  });

/** Registra o documento recém-guardado: o modelo da Ciranda o descreve (spec). */
export const descreverDocumentoContexto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaDescreverDocumento) => lerEntradaDescreverDocumento(entrada))
  .handler(async ({ context, data }) => {
    const { descreverDocumentoContextoLogica } = await import("./servidor.server");
    return descreverDocumentoContextoLogica(
      { supabase: context.supabase, userId: context.userId },
      data,
    );
  });

/**
 * A resposta falada da conversa do onboarding: o texto volta para a caixa, sem enviar (só admin). O
 * custo da transcrição vai para a chave do cliente, como transcrição sem conversa.
 */
export const transcreverRespostaOnboarding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: FormData) => lerEntradaTranscreverResposta(entrada))
  .handler(async ({ context, data }) => {
    const { transcreverRespostaOnboardingLogica } = await import("./servidor.server");
    return transcreverRespostaOnboardingLogica(
      { supabase: context.supabase, userId: context.userId },
      data,
    );
  });

export const pedirEnvio = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { pedirEnvioLogica } = await import("./servidor.server");
    return pedirEnvioLogica({ supabase: context.supabase, userId: context.userId });
  });

export const acordarMotorPelaTela = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { acordarMotorPelaTelaLogica } = await import("./servidor.server");
    return acordarMotorPelaTelaLogica({ supabase: context.supabase, userId: context.userId });
  });

export const marcarLidaNoWhatsApp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaMarcarLida) => lerEntradaMarcarLida(entrada))
  .handler(async ({ data, context }) => {
    const { marcarLidaNoWhatsAppLogica } = await import("./servidor.server");
    return marcarLidaNoWhatsAppLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const apagarContato = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaApagarContato) => lerEntradaApagarContato(entrada))
  .handler(async ({ data, context }) => {
    const { apagarContatoLogica } = await import("./servidor.server");
    return apagarContatoLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

// ---------- ligação com a camada de dados ----------

/**
 * As 5 funções no formato que o <ProvedorDados fonte="banco" servidor={...}> recebe (o ponto de
 * injeção da F1, `ServidorDados`): o envio (envio.ts) usa pedirEnvio e garantirBucketMidias; as
 * ações marcarLida e apagarContato usam marcarLidaNoWhatsApp e apagarContato; o conserto da tela e
 * as ações que criam trabalho usam acordarMotor.
 */
export const servidorDaPlataforma: ServidorDados = {
  pedirEnvio: () => pedirEnvio({ data: {} }),
  acordarMotor: () => acordarMotorPelaTela({ data: {} }),
  garantirBucketMidias: () => garantirBucketMidias({ data: {} }),
  marcarLidaNoWhatsApp: (conversaId) => marcarLidaNoWhatsApp({ data: { conversaId } }),
  apagarContato: (contatoId) => apagarContato({ data: { contatoId } }),
};
