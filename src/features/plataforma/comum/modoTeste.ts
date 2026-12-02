// O modo teste na tela (spec, seção 5): os tipos, os textos e a chave do número.
// Puro: a tela, a camada de dados (dados/modoTeste.ts) e o exemplo (exemplo/modoTeste.ts) leem daqui.
// Com o modo ligado, a Ciranda só atende os contatos da lista (até 50 linhas); a equipe manda para
// qualquer um. Ao desligar, o que chegou durante o teste não é respondido: a Ciranda responde a próxima
// mensagem da pessoa.

/** Uma linha da lista: um número (só dígitos, com o código do país) ou um contato (só BSUID ou @lid). */
export interface LinhaTeste {
  id: string;
  /** Só dígitos, com o código do país. Nulo na linha por contato. */
  numero: string | null;
  /** O nome dado na inclusão (até 60 letras). */
  nome: string | null;
  /** A linha por contato ("Incluir no teste" a partir da conversa). */
  contato_id: string | null;
  /** O nome do contato da linha por contato (o salvo ou o do WhatsApp), para a lista mostrar. */
  contatoNome: string | null;
  criado_em: string;
}

/** O interruptor e a lista. */
export interface EstadoModoTeste {
  ligado: boolean;
  /** Desde quando está ligado (ISO). Nulo desligado. */
  desde: string | null;
  numeros: LinhaTeste[];
}

/** O que a conversa mostra (a modo_teste_da_conversa do banco). */
export interface ModoTesteDaConversa {
  ligado: boolean;
  /** O contato está na lista (pelo número ou pelo contato). */
  incluido: boolean;
  /** A Ciranda pode responder: o modo desligado, ou o contato na lista. */
  atende: boolean;
}

/** As recusas das ações (os P0001 das funções do modo teste), mais as da camada. */
export type ErroModoTeste =
  | "numero_invalido"
  | "ja_incluido"
  | "limite_numeros"
  | "nome_invalido"
  | "nao_incluido"
  | "nao_encontrado"
  | "modo_teste_incompleto"
  | "sem_acesso"
  | "falha";

/** O resultado de toda ação do modo teste. Nunca lança. */
export type ResultadoModoTeste =
  { ok: true } | { ok: false; erro: ErroModoTeste; detalhe?: string };

/** As ações (as funções do admin do 3º envio). */
export type OperacaoModoTeste =
  | { tipo: "definir"; ligado: boolean }
  | { tipo: "incluir"; numero: string; nome: string | null }
  | { tipo: "incluirContato"; contatoId: string; nome?: string | null }
  | { tipo: "remover"; id: string }
  | { tipo: "removerContato"; contatoId: string };

/** No máximo 50 linhas na lista (o check da numero_teste_incluir). */
export const LIMITE_NUMEROS_TESTE = 50;
/** O nome dado a uma linha: até 60 letras. */
export const LIMITE_NOME_TESTE = 60;

/** Os códigos que as funções levantam (P0001) e o erro de cada um. */
const CODIGOS: Readonly<Record<string, ErroModoTeste>> = {
  numero_invalido: "numero_invalido",
  ja_incluido: "ja_incluido",
  limite_numeros: "limite_numeros",
  nome_invalido: "nome_invalido",
  nao_incluido: "nao_incluido",
  nao_encontrado: "nao_encontrado",
  contato_nao_encontrado: "nao_encontrado",
  conversa_nao_encontrada: "nao_encontrado",
  modo_teste_incompleto: "modo_teste_incompleto",
  sem_acesso: "sem_acesso",
};

/** A recusa do banco (o erro do supabase-js) como erro do modo teste. */
export function erroDoModoTeste(e: unknown): { erro: ErroModoTeste; detalhe?: string } {
  const o = (e && typeof e === "object" ? e : {}) as { code?: unknown; message?: unknown };
  const msg = typeof o.message === "string" ? o.message : "";
  const conhecido = CODIGOS[msg];
  if (conhecido) return { erro: conhecido };
  if (o.code === "42501") return { erro: "sem_acesso" };
  return { erro: "falha", ...(msg ? { detalhe: msg } : {}) };
}

/** O texto de cada recusa, para a tela. */
export function textoErroModoTeste(erro: ErroModoTeste): string {
  switch (erro) {
    case "numero_invalido":
      return "Este número não parece um WhatsApp. Use o DDD (e o código do país, se não for do Brasil).";
    case "ja_incluido":
      return "Este número já está na lista.";
    case "limite_numeros":
      return `A lista já tem ${LIMITE_NUMEROS_TESTE} números. Tire um para incluir outro.`;
    case "nome_invalido":
      return `O nome pode ter até ${LIMITE_NOME_TESTE} letras.`;
    case "nao_incluido":
      return "Este contato não está na lista.";
    case "nao_encontrado":
      return "Não achamos este número ou contato. Ele pode ter sido tirado em outra aba.";
    case "modo_teste_incompleto":
      return "O modo teste ainda não está pronto neste banco. Fale com o suporte.";
    case "sem_acesso":
      return "Só o admin muda o modo teste.";
    case "falha":
      return "Não deu para salvar agora. Verifique a internet e tente de novo.";
  }
}

/** "1 número", "3 números", "nenhum número". */
export function quantosNumeros(n: number): string {
  if (n <= 0) return "nenhum número";
  return n === 1 ? "1 número" : `${n} números`;
}

/** O texto do indicador da casca: "Modo teste · 2 números" (com a lista vazia, "a Ciranda pausada"). */
export function textoIndicador(n: number): string {
  return n === 0 ? "Modo teste · Ciranda pausada" : `Modo teste · ${quantosNumeros(n)}`;
}

/** O nome acessível do indicador (o que ele faz). */
export function ariaIndicador(n: number, leva: boolean): string {
  const quem =
    n === 0
      ? "a lista está vazia, e a Ciranda não responde ninguém"
      : `a Ciranda só responde ${quantosNumeros(n)} da lista`;
  return `Modo teste ligado: ${quem}.${leva ? " Abrir o modo teste na Configuração." : ""}`;
}

/**
 * A chave do número (a numero_chave do banco): no número brasileiro válido, 55 + DDD + os 8 últimos
 * dígitos (com e sem o 9º dígito é o mesmo número); fora disso, o próprio número, só dígitos.
 * Nulo sem dígito nenhum.
 */
export function chaveDoNumero(numero: string | null | undefined): string | null {
  const d = (numero ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (/^55[1-9]{2}([2-9]\d{7}|9\d{8})$/.test(d)) return `55${d.slice(2, 4)}${d.slice(-8)}`;
  return d;
}
