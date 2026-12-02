import { normalizarNumero } from "@/features/servidor/numero-whatsapp";

import {
  chaveDoNumero,
  LIMITE_NOME_TESTE,
  LIMITE_NUMEROS_TESTE,
  type EstadoModoTeste,
  type LinhaTeste,
  type OperacaoModoTeste,
  type ResultadoModoTeste,
} from "../comum/modoTeste";
import { ehAdmin } from "./regras";
import type { Contato, EstadoBase, Membro } from "./tipos";

// O modo teste no exemplo em memória (spec): a mesma regra das funções do banco
// (numero_teste_do_contato, nina_atende, numero_teste_incluir e as outras), sem banco. No exemplo o
// contato só tem `contatos.telefone` (não há contato_identificadores).

/** A linha que o exemplo guarda (o nome do contato é lido na hora). */
export type LinhaTesteExemplo = Omit<LinhaTeste, "contatoNome">;

/** O que o exemplo guarda do modo teste. Ausente = desligado e lista vazia (o padrão do banco). */
export interface ModoTesteExemplo {
  ligado: boolean;
  desde: string | null;
  numeros: LinhaTesteExemplo[];
}

const VAZIO: ModoTesteExemplo = { ligado: false, desde: null, numeros: [] };

function modoDe(estado: Pick<EstadoBase, "modoTeste">): ModoTesteExemplo {
  return estado.modoTeste ?? VAZIO;
}

/** O telefone do contato, só dígitos, como o banco guarda (o do exemplo pode vir formatado). */
function telefoneDe(c: Pick<Contato, "telefone">): string | null {
  const d = (c.telefone ?? "").replace(/\D/g, "");
  return d || null;
}

/** A linha da lista que inclui o contato (pelo contato_id ou pela chave do telefone dele). */
export function linhaDoContato(
  estado: Pick<EstadoBase, "modoTeste" | "contatos">,
  contatoId: string,
) {
  const { numeros } = modoDe(estado);
  const contato = estado.contatos.find((c) => c.id === contatoId);
  const chave = contato ? chaveDoNumero(telefoneDe(contato)) : null;
  return (
    numeros.find((n) => n.contato_id === contatoId) ??
    (chave
      ? numeros.find((n) => n.numero !== null && chaveDoNumero(n.numero) === chave)
      : undefined) ??
    null
  );
}

/** A Ciranda pode atender esta conversa (a nina_atende): o modo desligado, ou o contato na lista. */
export function ninaAtendeNoExemplo(
  estado: Pick<EstadoBase, "modoTeste" | "contatos" | "conversas">,
  conversaId: string,
): boolean {
  if (!modoDe(estado).ligado) return true;
  const cv = estado.conversas.find((c) => c.id === conversaId);
  return !!cv && linhaDoContato(estado, cv.contato_id) !== null;
}

/** Das conversas dadas, as de quem está fora do teste (a modo_teste_fora). Desligado, nenhuma. */
export function foraDoTesteNoExemplo(
  estado: Pick<EstadoBase, "modoTeste" | "contatos" | "conversas">,
  conversaIds: readonly string[],
): Set<string> {
  if (!modoDe(estado).ligado) return new Set();
  return new Set(conversaIds.filter((id) => !ninaAtendeNoExemplo(estado, id)));
}

/** O interruptor e a lista, com o nome do contato das linhas por contato. */
export function estadoModoTesteNoExemplo(
  estado: Pick<EstadoBase, "modoTeste" | "contatos">,
): EstadoModoTeste {
  const m = modoDe(estado);
  return {
    ligado: m.ligado,
    desde: m.desde,
    numeros: m.numeros.map((n) => {
      const c = n.contato_id ? estado.contatos.find((x) => x.id === n.contato_id) : undefined;
      return { ...n, contatoNome: c ? c.nome?.trim() || c.nome_whatsapp?.trim() || null : null };
    }),
  };
}

type Operado = { estado: EstadoBase; resultado: ResultadoModoTeste };

function recusa(
  estado: EstadoBase,
  erro: Extract<ResultadoModoTeste, { ok: false }>["erro"],
): Operado {
  return { estado, resultado: { ok: false, erro } };
}

function comModo(estado: EstadoBase, m: ModoTesteExemplo): Operado {
  return { estado: { ...estado, modoTeste: m }, resultado: { ok: true } };
}

/** O nome aparado, ou nulo; acima de 60 letras, undefined (nome_invalido). */
function nomeDe(nome: string | null | undefined): string | null | undefined {
  const t = (nome ?? "").trim();
  if (!t) return null;
  return Array.from(t).length > LIMITE_NOME_TESTE ? undefined : t;
}

/**
 * As ações do admin, com as recusas das funções do banco: sem_acesso (não é admin),
 * numero_invalido, nome_invalido, ja_incluido, limite_numeros, nao_encontrado e nao_incluido.
 */
export function operarModoTesteNoExemplo(
  estado: EstadoBase,
  op: OperacaoModoTeste,
  eu: Membro,
  agora: string,
  novoId: () => string,
): Operado {
  if (!ehAdmin(eu)) return recusa(estado, "sem_acesso");
  const m = modoDe(estado);
  switch (op.tipo) {
    case "definir":
      if (m.ligado === op.ligado) return { estado, resultado: { ok: true } };
      return comModo(estado, { ...m, ligado: op.ligado, desde: op.ligado ? agora : null });
    case "incluir": {
      const numero = normalizarNumero(op.numero);
      if (!numero || !/^[1-9]\d{7,14}$/.test(numero)) return recusa(estado, "numero_invalido");
      const nome = nomeDe(op.nome);
      if (nome === undefined) return recusa(estado, "nome_invalido");
      const chave = chaveDoNumero(numero);
      if (m.numeros.some((n) => n.numero !== null && chaveDoNumero(n.numero) === chave)) {
        return recusa(estado, "ja_incluido");
      }
      if (m.numeros.length >= LIMITE_NUMEROS_TESTE) return recusa(estado, "limite_numeros");
      const linha: LinhaTesteExemplo = {
        id: novoId(),
        numero,
        nome,
        contato_id: null,
        criado_em: agora,
      };
      return comModo(estado, { ...m, numeros: [...m.numeros, linha] });
    }
    case "incluirContato": {
      const contato = estado.contatos.find((c) => c.id === op.contatoId);
      if (!contato) return recusa(estado, "nao_encontrado");
      const dado = nomeDe(op.nome);
      if (dado === undefined) return recusa(estado, "nome_invalido");
      const tel = telefoneDe(contato);
      const numero = tel ? normalizarNumero(`+${tel}`) : null;
      const valido = numero && /^[1-9]\d{7,14}$/.test(numero) ? numero : null;
      if (
        linhaDoContato(estado, contato.id) !== null ||
        (valido &&
          m.numeros.some(
            (n) => n.numero !== null && chaveDoNumero(n.numero) === chaveDoNumero(valido),
          ))
      ) {
        return recusa(estado, "ja_incluido");
      }
      if (m.numeros.length >= LIMITE_NUMEROS_TESTE) return recusa(estado, "limite_numeros");
      // sem nome dado, o do contato, cortado em 60 letras (como o banco)
      const doContato = contato.nome?.trim() || contato.nome_whatsapp?.trim() || "";
      const nome =
        dado ?? (doContato ? Array.from(doContato).slice(0, LIMITE_NOME_TESTE).join("") : null);
      const linha: LinhaTesteExemplo = {
        id: novoId(),
        numero: valido,
        nome: nome ?? null,
        contato_id: valido ? null : contato.id,
        criado_em: agora,
      };
      return comModo(estado, { ...m, numeros: [...m.numeros, linha] });
    }
    case "remover": {
      if (!m.numeros.some((n) => n.id === op.id)) return recusa(estado, "nao_encontrado");
      return comModo(estado, { ...m, numeros: m.numeros.filter((n) => n.id !== op.id) });
    }
    case "removerContato": {
      const contato = estado.contatos.find((c) => c.id === op.contatoId);
      const chave = contato ? chaveDoNumero(telefoneDe(contato)) : null;
      const fica = m.numeros.filter(
        (n) =>
          n.contato_id !== op.contatoId &&
          !(chave && n.numero !== null && chaveDoNumero(n.numero) === chave),
      );
      if (fica.length === m.numeros.length) return recusa(estado, "nao_incluido");
      return comModo(estado, { ...m, numeros: fica });
    }
  }
}
