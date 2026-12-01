// O QR da Evolution que falta ler no onboarding, visível em qualquer aba deste navegador
// (spec-qr-whatsapp, seção 9). Quando o "Conectar" da Evolution cai no passo do QR, a etapa guarda
// aqui só o que não é segredo: a base do servidor, o nome da instância e o número, mais o dono (o id
// do membro logado), a tentativa e a hora. Outra aba (ou a mesma, recarregada) acha estes dados e
// mostra o QR pelas funções da retomada, que refazem o token da instância no servidor. A chave colada
// nunca entra aqui: a gravação e a leitura copiam só estes campos (lista branca).
//
// Fica no localStorage, e não no estado do onboarding: o estado mora no sessionStorage, que é de uma
// aba só. Vale por 30 minutos.
//
// - A tentativa nasce no "Conectar" com os dados do formulário e vale até o sucesso ou a volta ao
//   formulário: pedir o QR de novo, o "Tentar de novo" e o "Usar o …" mantêm o mesmo id.
// - Sai do navegador quando o salvar responde que deu certo, no "Corrigir os dados" (a volta ao
//   formulário) e no Sair. Nunca ao desmontar a tela: o StrictMode desmonta de mentira.
// - A aba que colou a chave só tira sozinha o celular de outro número se o registro da tentativa
//   dela ainda existe (existeQrPendente): se outra aba salvou, ele já saiu.
// - Outro aparelho (o computador, quando o número é do celular) não vê nada: lá, os dados são
//   colados de novo.
import { baseEvolution, nomeInstancia } from "@/features/servidor/conexao";

/** O que a outra aba sabe da Evolution que falta ler. Nada de segredo. */
export interface DadosQrPendente {
  /** só a base do servidor (baseEvolution): sem parâmetros nem fragmento */
  serverUrl: string;
  /** o nome efetivo ("nina" quando o campo ficou vazio) */
  instanceName: string;
  /** o número como a pessoa digitou */
  numero: string;
}

export interface QrPendente extends DadosQrPendente {
  /** o membro logado que guardou (o id dele): só ele retoma */
  dono: string;
  /** a tentativa: um id do "Conectar" até o fim (sucesso ou volta ao formulário) */
  tentativa: string;
  /** quando foi guardado (ms desde 1970) */
  desde: number;
}

export const CHAVE_QR_PENDENTE = "nina:qr-evolution:v1";
export const VALIDADE_QR_PENDENTE_MS = 30 * 60_000;

/** Folga para o relógio que andou para trás entre duas abas. */
const FOLGA_RELOGIO_MS = 60_000;
/** O dono e a tentativa: ids (uuid do banco, uuid do navegador), nunca texto livre. */
const ID = /^[A-Za-z0-9_-]{1,100}$/;

function armazem(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function textoAte(valor: unknown, max: number): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim();
  return limpo && limpo.length <= max ? limpo : null;
}

function idValido(valor: unknown): string | null {
  return typeof valor === "string" && ID.test(valor) ? valor : null;
}

/** Uma tentativa nova. Não é segredo: só distingue as tentativas. */
export function novaTentativa(): string {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
  } catch {
    // sem crypto: o id abaixo basta
  }
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Um QR pendente válido a partir de qualquer coisa (o que veio do localStorage), copiando só os
 * campos permitidos: a base https que a Evolution aceita (baseEvolution, sem parâmetros nem
 * fragmento), o nome, o número, o dono, a tentativa e a hora. Vencido, fora do formato ou com
 * qualquer campo faltando: null.
 */
export function sanearQrPendente(valor: unknown, agora = Date.now()): QrPendente | null {
  if (valor === null || typeof valor !== "object" || Array.isArray(valor)) return null;
  const v = valor as Record<string, unknown>;
  const bruto = textoAte(v["serverUrl"], 2000);
  const base = bruto ? baseEvolution(bruto) : null;
  const numero = textoAte(v["numero"], 40);
  const dono = idValido(v["dono"]);
  const tentativa = idValido(v["tentativa"]);
  const nomeBruto = v["instanceName"];
  const desde = v["desde"];
  if (!base || !numero || !dono || !tentativa) return null;
  if (nomeBruto !== undefined && (typeof nomeBruto !== "string" || nomeBruto.length > 100))
    return null;
  if (typeof desde !== "number" || !Number.isFinite(desde)) return null;
  if (desde > agora + FOLGA_RELOGIO_MS || agora - desde > VALIDADE_QR_PENDENTE_MS) return null;
  return {
    serverUrl: base.base,
    instanceName: nomeInstancia(nomeBruto as string | undefined),
    numero,
    dono,
    tentativa,
    desde,
  };
}

/** O registro cru (o JSON lido), sem conferir nada; undefined se não dá para ler. */
function lerBruto(a: Storage): unknown {
  try {
    const bruto = a.getItem(CHAVE_QR_PENDENTE);
    return bruto === null ? null : (JSON.parse(bruto) as unknown);
  } catch {
    return undefined;
  }
}

function remover(a: Storage): void {
  try {
    a.removeItem(CHAVE_QR_PENDENTE);
  } catch {
    // nada a apagar
  }
}

/** A tentativa do registro cru, se houver. */
function tentativaGuardada(a: Storage): string | null {
  const r = lerBruto(a);
  if (r === null || typeof r !== "object" || Array.isArray(r)) return null;
  return idValido((r as Record<string, unknown>)["tentativa"]);
}

/**
 * O QR pendente do membro `dono`, se houver e valer. O vencido, o estragado e o de outro membro saem
 * do armazém. Sem membro conhecido (`dono` vazio), nada é lido nem apagado.
 */
export function lerQrPendente(
  dono: string | null | undefined,
  agora = Date.now(),
): QrPendente | null {
  const a = armazem();
  if (!a || !dono) return null;
  const bruto = lerBruto(a);
  if (bruto === null) return null;
  const lido = sanearQrPendente(bruto, agora);
  if (!lido || lido.dono !== dono) {
    remover(a);
    return null;
  }
  return lido;
}

/**
 * Guarda o QR pendente (substitui o anterior). Só os campos de `QrPendente` entram, mesmo que venha
 * mais coisa no objeto. Sem localStorage (modo privado, bloqueado) ou com dados que não servem, nada
 * é guardado (false): só esta aba vê o QR.
 */
export function guardarQrPendente(r: Omit<QrPendente, "desde">, agora = Date.now()): boolean {
  const limpo = sanearQrPendente(
    {
      serverUrl: r.serverUrl,
      instanceName: r.instanceName,
      numero: r.numero,
      dono: r.dono,
      tentativa: r.tentativa,
      desde: agora,
    },
    agora,
  );
  const a = armazem();
  if (!limpo || !a) return false;
  try {
    a.setItem(CHAVE_QR_PENDENTE, JSON.stringify(limpo));
    return true;
  } catch {
    // cota cheia ou bloqueado
    return false;
  }
}

/**
 * O registro desta tentativa ainda está no navegador (vencido ou não)? Se outra aba salvou a conexão
 * ou voltou ao formulário, ele saiu. Sem armazém, false.
 */
export function existeQrPendente(tentativa: string): boolean {
  const a = armazem();
  return !!a && tentativaGuardada(a) === tentativa;
}

/** Apaga o QR pendente desta tentativa. O de outra tentativa (mais nova, de outra aba) fica. */
export function apagarQrPendente(tentativa: string): void {
  const a = armazem();
  if (a && tentativaGuardada(a) === tentativa) remover(a);
}

/** O Sair: apaga qualquer QR pendente, para a próxima conta deste navegador não herdar. */
export function esquecerQrPendente(): void {
  const a = armazem();
  if (a) remover(a);
}
