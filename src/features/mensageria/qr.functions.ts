// Funções de servidor do QR code da Z-API e da Evolution (só admin). Uso no navegador:
//   await pedirQrConexao({ data: { gateway, campos, pedir } })   (campos colados na tela)
//   await pedirQrConexaoGuardada({ data: { pedir } })             (dados da conexão ativa)
//     → { ok: true, conectado: true, rotulo }
//     | { ok: true, conectado: false, qr, passkey }   (qr: data:image/...;base64, ou null)
// pedir "situacao" só confere; "qr", sem conexão, pede também a imagem.
// Falha: { ok: false, erro, mensagem?, campo? }; sem admin, { ok: false, erro: "sem_acesso" }.
//   await desconectarCelular({ data: { gateway, campos } })      (tira o celular da instância)
//     → { ok: true } | { ok: false, erro, mensagem, campo? }
// A Evolution retomada em outra aba do onboarding (só o que não é segredo; o servidor refaz o token
// da instância; não há desconectar por aqui):
//   await pedirQrEvolutionRetomada({ data: { serverUrl, instanceName, pedir } })   (como o pedirQrConexao)
//   await salvarEvolutionRetomada({ data: { serverUrl, instanceName, numero } })   (como o salvarConexao)
// Só o salvarEvolutionRetomada grava (como o salvarConexao), e nenhuma credencial volta. A lógica
// fica em qr.server.ts, que entra por import() dentro do handler para não ir ao navegador. Spec:
// spec.
import { createServerFn } from "@tanstack/react-start";

import { lerEntradaConexao } from "@/features/servidor/conexao";
import {
  ehGatewayQr,
  lerEntradaQr,
  type EntradaDesconectarCelular,
  type EntradaQr,
} from "@/features/servidor/qr-conexao";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type {
  EntradaPedirQrGuardada,
  EntradaPedirQrRetomada,
  EntradaSalvarRetomada,
} from "./qr.server";

export type {
  EntradaDesconectarCelular,
  EntradaQr,
  GatewayQr,
  PedidoQr,
  ResultadoDesconectarCelular,
  ResultadoQr,
} from "@/features/servidor/qr-conexao";
export type {
  DadosEvolutionRetomada,
  EntradaPedirQrGuardada,
  EntradaPedirQrRetomada,
  EntradaSalvarRetomada,
  ResultadoDesconectarCelularConexao,
  ResultadoPedirQr,
  ResultadoPedirQrGuardada,
  ResultadoPedirQrRetomada,
} from "./qr.server";

/** Aceita só { pedir: "qr" | "situacao" }. Erro genérico, sem nenhum valor da entrada. */
export function lerEntradaPedirQrGuardada(entrada: unknown): EntradaPedirQrGuardada {
  if (entrada === null || typeof entrada !== "object" || Array.isArray(entrada)) {
    throw new Error("Pedido inválido.");
  }
  const e = entrada as Record<string, unknown>;
  const pedido = e["pedir"];
  if (Object.keys(e).length !== 1 || (pedido !== "qr" && pedido !== "situacao")) {
    throw new Error("Pedido inválido: pedir.");
  }
  return { pedir: pedido };
}

/**
 * Aceita só { gateway: "zapi" | "evolution", campos } (os mesmos limites de lerEntradaConexao).
 * Erro genérico, sem nenhum valor da entrada.
 */
export function lerEntradaDesconectarCelular(entrada: unknown): EntradaDesconectarCelular {
  if (entrada === null || typeof entrada !== "object" || Array.isArray(entrada)) {
    throw new Error("Pedido inválido.");
  }
  const e = entrada as Record<string, unknown>;
  const gateway = e["gateway"];
  if (Object.keys(e).some((k) => k !== "gateway" && k !== "campos"))
    throw new Error("Pedido inválido.");
  if (typeof gateway !== "string" || !ehGatewayQr(gateway))
    throw new Error("Pedido inválido: gateway.");
  const { campos } = lerEntradaConexao({ gateway, campos: e["campos"] });
  return { gateway, campos };
}

export const desconectarCelular = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaDesconectarCelular) => lerEntradaDesconectarCelular(entrada))
  .handler(async ({ data, context }) => {
    const { desconectarCelularConexaoLogica } = await import("./qr.server");
    return desconectarCelularConexaoLogica(
      { supabase: context.supabase, userId: context.userId },
      data,
    );
  });

export const pedirQrConexao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaQr) => lerEntradaQr(entrada))
  .handler(async ({ data, context }) => {
    const { pedirQrConexaoLogica } = await import("./qr.server");
    return pedirQrConexaoLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const pedirQrConexaoGuardada = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaPedirQrGuardada) => lerEntradaPedirQrGuardada(entrada))
  .handler(async ({ data, context }) => {
    const { pedirQrGuardadaLogica } = await import("./qr.server");
    return pedirQrGuardadaLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

// ---------- a Evolution retomada em outra aba do onboarding (spec-qr-whatsapp, seção 9) ----------

/** Os limites de cada texto da retomada (o endereço, como em lerEntradaConexao). */
const LIMITES_RETOMADA = { serverUrl: 2000, instanceName: 100, numero: 40 } as const;

/** A entrada como objeto com só as chaves `aceitas`. Erro genérico, sem nenhum valor da entrada. */
function lerRetomada(entrada: unknown, aceitas: readonly string[]): Record<string, unknown> {
  if (entrada === null || typeof entrada !== "object" || Array.isArray(entrada)) {
    throw new Error("Pedido inválido.");
  }
  const e = entrada as Record<string, unknown>;
  if (Object.keys(e).some((k) => !aceitas.includes(k))) throw new Error("Pedido inválido.");
  return e;
}

/** Um texto dentro do limite; ausente vale vazio (o servidor confere o endereço e o nome depois). */
function textoRetomada(e: Record<string, unknown>, nome: keyof typeof LIMITES_RETOMADA): string {
  const v = e[nome];
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" || v.length > LIMITES_RETOMADA[nome]) throw new Error(`Pedido inválido: ${nome}.`);
  return v;
}

/** Aceita só { serverUrl, instanceName, pedir: "qr" | "situacao" }: nunca a chave. */
export function lerEntradaPedirQrRetomada(entrada: unknown): EntradaPedirQrRetomada {
  const e = lerRetomada(entrada, ["serverUrl", "instanceName", "pedir"]);
  const pedido = e["pedir"];
  if (pedido !== "qr" && pedido !== "situacao") throw new Error("Pedido inválido: pedir.");
  return { serverUrl: textoRetomada(e, "serverUrl"), instanceName: textoRetomada(e, "instanceName"), pedir: pedido };
}

/** Aceita só { serverUrl, instanceName, numero }: nunca a chave. */
export function lerEntradaSalvarRetomada(entrada: unknown): EntradaSalvarRetomada {
  const e = lerRetomada(entrada, ["serverUrl", "instanceName", "numero"]);
  return {
    serverUrl: textoRetomada(e, "serverUrl"),
    instanceName: textoRetomada(e, "instanceName"),
    numero: textoRetomada(e, "numero"),
  };
}

export const pedirQrEvolutionRetomada = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaPedirQrRetomada) => lerEntradaPedirQrRetomada(entrada))
  .handler(async ({ data, context }) => {
    const { pedirQrRetomadaLogica } = await import("./qr.server");
    return pedirQrRetomadaLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const salvarEvolutionRetomada = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaSalvarRetomada) => lerEntradaSalvarRetomada(entrada))
  .handler(async ({ data, context }) => {
    const { salvarRetomadaLogica } = await import("./qr.server");
    const resultado = await salvarRetomadaLogica({ supabase: context.supabase, userId: context.userId }, data);
    // como o salvarConexao: conexão ativa pede um toque no motor pela edge, sem mudar a resposta
    if (resultado.ok) {
      try {
        const { tocarMotorDoSite } = await import("./motor-site.server");
        await tocarMotorDoSite();
      } catch {
        // o motor acorda na próxima mensagem
      }
    }
    return resultado;
  });
