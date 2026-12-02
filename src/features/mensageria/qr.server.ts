// Lógica das funções de servidor do QR code (qr.functions.ts), só para o admin (membroAdmin). Pede
// o QR da Z-API ou da Evolution com os campos colados na tela (onboarding e troca de WhatsApp) ou
// com os dados guardados da conexão ativa (conserto do número caído). Nada aqui grava no banco:
// quem grava continua sendo salvarConexao ou conferirConexao. A exceção é o salvar da Evolution
// retomada em outra aba do onboarding, que só chama o salvarConexaoLogica. Spec:
// spec.
import { baseEvolution, nomeInstancia, validarConexaoLogica } from "@/features/servidor/conexao";
import type { OpcoesValidacao } from "@/features/servidor/http";
import {
  desconectarCelularLogica,
  ehGatewayQr,
  pedirQrLogica,
  type EntradaDesconectarCelular,
  type EntradaQr,
  type PedidoQr,
  type ResultadoDesconectarCelular,
  type ResultadoQr,
} from "@/features/servidor/qr-conexao";

import {
  membroAdmin,
  salvarConexaoLogica,
  type ContextoUsuario,
  type OpcoesSalvarConexao,
  type ResultadoSalvarConexao,
  type SemAcesso,
} from "./configuracao.server";
import { camposGuardados, type ErroLeitura } from "./configuracao/acoes.server";
import { conexaoAtiva } from "./nucleo/conexoes.server";
import { tokenDaInstanciaEvolution } from "./nucleo/token-evolution.server";
import type { ConexaoServidor } from "./nucleo/tipos";

const SEM_ACESSO: SemAcesso = { ok: false, erro: "sem_acesso" };

export type EntradaPedirQrGuardada = { pedir: PedidoQr };

export type ResultadoPedirQr = ResultadoQr | SemAcesso;
export type ResultadoPedirQrGuardada =
  ResultadoQr | SemAcesso | { ok: false; erro: "sem_conexao" | "nao_e_qr" | ErroLeitura };

/** O QR com os campos colados na tela. */
export async function pedirQrConexaoLogica(
  ctx: ContextoUsuario,
  entrada: EntradaQr,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoPedirQr> {
  if (!(await membroAdmin(ctx))) return SEM_ACESSO;
  return pedirQrLogica(entrada, opcoes);
}

/** O QR com os dados guardados da conexão ativa (sem colar nada). */
export async function pedirQrGuardadaLogica(
  ctx: ContextoUsuario,
  entrada: EntradaPedirQrGuardada,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoPedirQrGuardada> {
  if (!(await membroAdmin(ctx))) return SEM_ACESSO;
  let c: ConexaoServidor | null;
  try {
    c = await conexaoAtiva();
  } catch (falhou) {
    const msg = falhou instanceof Error ? falhou.message : "";
    return {
      ok: false,
      erro: msg === "cifra_indisponivel" || msg === "cifra_invalida" ? msg : "erro_ao_ler",
    };
  }
  if (!c) return { ok: false, erro: "sem_conexao" };
  if (!ehGatewayQr(c.gateway)) return { ok: false, erro: "nao_e_qr" };
  return pedirQrLogica(
    { gateway: c.gateway, campos: camposGuardados(c), pedir: entrada.pedir },
    opcoes,
  );
}

export type ResultadoDesconectarCelularConexao = ResultadoDesconectarCelular | SemAcesso;

/**
 * "Desconectar e ler de novo" (onboarding e troca, spec-qr-whatsapp seção 8): tira o celular da
 * instância com os campos colados na tela, sem apagar a instância. Nada é gravado no banco.
 */
export async function desconectarCelularConexaoLogica(
  ctx: ContextoUsuario,
  entrada: EntradaDesconectarCelular,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoDesconectarCelularConexao> {
  if (!(await membroAdmin(ctx))) return SEM_ACESSO;
  return desconectarCelularLogica(entrada, opcoes);
}

// ---------- a Evolution retomada em outra aba do onboarding (spec-qr-whatsapp, seção 9) ----------
//
// Só a aba que colou a chave tem a chave. Outra aba, ou a mesma depois de recarregar, tem só o que
// não é segredo: o endereço do servidor, o nome da instância e o número, guardados no navegador. Com
// eles, o servidor refaz o token próprio da instância (token-evolution.server, o mesmo do "Conectar"
// que criou a instância), pede o QR, confere a situação e salva. Não há desconectar por aqui: a aba
// retomada nunca tira o celular da instância. O token nunca volta ao navegador, e a chave colada
// nunca é pedida aqui. Só a instância que a Ciranda criou aceita o token: a que já existia recusa, e a
// tela pede a chave (MENSAGEM_SEM_CHAVE_AQUI).

/** O que a aba retomada sabe da Evolution: nada de segredo. */
export type DadosEvolutionRetomada = { serverUrl: string; instanceName: string };
export type EntradaPedirQrRetomada = DadosEvolutionRetomada & { pedir: PedidoQr };
export type EntradaSalvarRetomada = DadosEvolutionRetomada & { numero: string };

/** O token da instância não abriu: ela não foi criada pela Ciranda (ou o servidor quer a chave global). */
export const MENSAGEM_SEM_CHAVE_AQUI =
  "Para ver o QR code nesta tela, cole a chave de API de novo. Esta instância não foi criada pela Ciranda, então só a chave dela, ou a chave global do servidor, abre a instância.";

const SEM_CIFRA = { ok: false, erro: "cifra_indisponivel" } as const;

type FalhaRetomada = { ok: false; erro: string; campo?: string; mensagem?: string };

/**
 * Os campos da Evolution com o token da instância no lugar da chave. A URL vazia ou que não serve
 * (a mesma regra de sempre: só https, sem rede interna) volta com a frase da validação, sem chamar
 * nada. Sem a variável da cifra, cifra_indisponivel.
 */
async function camposRetomada(
  d: DadosEvolutionRetomada,
): Promise<{ ok: true; campos: Record<string, string> } | FalhaRetomada> {
  const base = baseEvolution(d.serverUrl);
  const nome = nomeInstancia(d.instanceName);
  if (!base) {
    // sem chave, a validação para na URL e só devolve a frase dela, sem chamar nada
    const r = await validarConexaoLogica({ gateway: "evolution", campos: { serverUrl: d.serverUrl } });
    return r.ok ? SEM_CIFRA : { ok: false, erro: r.erro, ...(r.campo ? { campo: r.campo } : {}), mensagem: r.mensagem };
  }
  let token: string;
  try {
    token = await tokenDaInstanciaEvolution(base.base, nome);
  } catch {
    return SEM_CIFRA;
  }
  return { ok: true, campos: { serverUrl: d.serverUrl, instanceName: nome, apiKey: token } };
}

/** A chave recusada (401/403, ou a criação que pede a chave global) vira o pedido da chave. */
function semChaveAqui<R extends { ok: boolean }>(
  r: R,
): R | { ok: false; erro: "credencial_invalida"; campo: "apiKey"; mensagem: string } {
  if (!r.ok && (r as { erro?: unknown }).erro === "credencial_invalida") {
    return { ok: false, erro: "credencial_invalida", campo: "apiKey", mensagem: MENSAGEM_SEM_CHAVE_AQUI };
  }
  return r;
}

export type ResultadoPedirQrRetomada = ResultadoQr | SemAcesso | { ok: false; erro: "cifra_indisponivel" };

/** O QR (ou só a situação) da Evolution, com o token que o servidor refaz. Não grava nada. */
export async function pedirQrRetomadaLogica(
  ctx: ContextoUsuario,
  entrada: EntradaPedirQrRetomada,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoPedirQrRetomada> {
  if (!(await membroAdmin(ctx))) return SEM_ACESSO;
  const c = await camposRetomada(entrada);
  if (!c.ok) return c as ResultadoPedirQrRetomada;
  return semChaveAqui(await pedirQrLogica({ gateway: "evolution", campos: c.campos, pedir: entrada.pedir }, opcoes));
}

/**
 * O celular leu o QR na aba retomada: salva a conexão como o "Conectar" salvaria, com o token da
 * instância no lugar da chave colada (o mesmo que o salvar guardaria numa instância da Ciranda). As
 * recusas são as do salvarConexao (numero_diferente, instancia_desconectada…).
 */
export async function salvarRetomadaLogica(
  ctx: ContextoUsuario,
  entrada: EntradaSalvarRetomada,
  opcoes?: OpcoesSalvarConexao,
): Promise<ResultadoSalvarConexao> {
  if (!(await membroAdmin(ctx))) return SEM_ACESSO;
  const c = await camposRetomada(entrada);
  if (!c.ok) return c as ResultadoSalvarConexao;
  const r = await salvarConexaoLogica(
    ctx,
    { gateway: "evolution", campos: { numero: entrada.numero, ...c.campos } },
    opcoes,
  );
  return semChaveAqui(r) as ResultadoSalvarConexao;
}
