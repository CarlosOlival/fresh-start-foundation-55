// O modo teste no exemplo em memória (spec): a mesma regra das funções do banco
// (numero_chave, numero_teste_do_contato, nina_atende, modo_teste_fora e as ações do admin).
import { describe, expect, it } from "vitest";

import {
  ariaIndicador,
  chaveDoNumero,
  erroDoModoTeste,
  quantosNumeros,
  textoErroModoTeste,
  textoIndicador,
  type ErroModoTeste,
} from "@/features/plataforma/comum/modoTeste";
import { criarEstadoInicial } from "@/features/plataforma/exemplo/dados";
import {
  estadoModoTesteNoExemplo,
  foraDoTesteNoExemplo,
  ninaAtendeNoExemplo,
  operarModoTesteNoExemplo,
} from "@/features/plataforma/exemplo/modoTeste";
import type { EstadoBase, Membro } from "@/features/plataforma/exemplo/tipos";

const AGORA = "2026-11-29T12:00:00.000Z";

function base(): EstadoBase {
  return criarEstadoInicial(new Date(AGORA));
}

let n = 0;
const novoId = () => `nt-${++n}`;

function admin(e: EstadoBase): Membro {
  return e.membros.find((m) => m.papel === "admin")!;
}

function operar(e: EstadoBase, op: Parameters<typeof operarModoTesteNoExemplo>[1], eu = admin(e)) {
  return operarModoTesteNoExemplo(e, op, eu, AGORA, novoId);
}

describe("a chave do número (a numero_chave)", () => {
  it("brasileiro válido: 55 + DDD + os 8 últimos (com e sem o 9); o resto, exato", () => {
    expect(chaveDoNumero("5511987654321")).toBe("551187654321");
    expect(chaveDoNumero("551187654321")).toBe("551187654321");
    expect(chaveDoNumero("+55 (11) 98765-4321")).toBe("551187654321");
    expect(chaveDoNumero("14155550100")).toBe("14155550100");
    expect(chaveDoNumero("5501987654321")).toBe("5501987654321");
    expect(chaveDoNumero("")).toBeNull();
    expect(chaveDoNumero(null)).toBeNull();
  });
});

describe("os textos", () => {
  it("o indicador: a contagem e a pausa com a lista vazia", () => {
    expect(textoIndicador(2)).toBe("Modo teste · 2 números");
    expect(textoIndicador(1)).toBe("Modo teste · 1 número");
    expect(textoIndicador(0)).toBe("Modo teste · Ciranda pausada");
    expect(quantosNumeros(0)).toBe("nenhum número");
    expect(ariaIndicador(0, true)).toMatch(
      /lista está vazia.*não responde ninguém.*Abrir o modo teste/,
    );
    expect(ariaIndicador(3, false)).toBe(
      "Modo teste ligado: a Ciranda só responde 3 números da lista.",
    );
  });

  it("a recusa do banco vira o erro da tela; cada erro tem texto", () => {
    expect(erroDoModoTeste({ code: "P0001", message: "ja_incluido" })).toEqual({
      erro: "ja_incluido",
    });
    expect(erroDoModoTeste({ code: "P0001", message: "contato_nao_encontrado" })).toEqual({
      erro: "nao_encontrado",
    });
    expect(erroDoModoTeste({ code: "42501", message: "permission denied" })).toEqual({
      erro: "sem_acesso",
    });
    expect(erroDoModoTeste(new Error("rede"))).toEqual({ erro: "falha", detalhe: "rede" });
    const erros: ErroModoTeste[] = [
      "numero_invalido",
      "ja_incluido",
      "limite_numeros",
      "nome_invalido",
      "nao_incluido",
      "nao_encontrado",
      "modo_teste_incompleto",
      "sem_acesso",
      "falha",
    ];
    for (const e of erros) expect(textoErroModoTeste(e).length).toBeGreaterThan(10);
  });
});

describe("o modo teste no exemplo", () => {
  it("nasce desligado e vazio, e a Ciranda atende todo mundo", () => {
    const e = base();
    expect(estadoModoTesteNoExemplo(e)).toEqual({ ligado: false, desde: null, numeros: [] });
    for (const cv of e.conversas) expect(ninaAtendeNoExemplo(e, cv.id)).toBe(true);
    expect(
      foraDoTesteNoExemplo(
        e,
        e.conversas.map((c) => c.id),
      ).size,
    ).toBe(0);
  });

  it("ligado com a lista vazia: ninguém é atendido (a pausa); com um número da lista, só ele", () => {
    let e = base();
    e = operar(e, { tipo: "definir", ligado: true }).estado;
    expect(estadoModoTesteNoExemplo(e)).toMatchObject({ ligado: true, desde: AGORA });
    const ids = e.conversas.map((c) => c.id);
    expect(foraDoTesteNoExemplo(e, ids).size).toBe(ids.length);
    const alvo = e.conversas[0]!;
    // o contato com um celular de verdade (com o 9): a lista guarda sem o 9, e é o mesmo número
    e = {
      ...e,
      contatos: e.contatos.map((c) =>
        c.id === alvo.contato_id ? { ...c, telefone: "5511987654321" } : c,
      ),
    };
    const sem9 = "551187654321";
    const r = operar(e, { tipo: "incluir", numero: sem9, nome: "Teste" });
    expect(r.resultado).toEqual({ ok: true });
    e = r.estado;
    expect(ninaAtendeNoExemplo(e, alvo.id)).toBe(true);
    expect(foraDoTesteNoExemplo(e, ids)).toEqual(new Set(ids.filter((id) => id !== alvo.id)));
  });

  it("as recusas: número inválido, repetido (com o 9), nome grande, mais de 50 e quem não é admin", () => {
    let e = base();
    expect(operar(e, { tipo: "incluir", numero: "123", nome: null }).resultado).toEqual({
      ok: false,
      erro: "numero_invalido",
    });
    e = operar(e, { tipo: "incluir", numero: "(11) 98765-4321", nome: null }).estado;
    expect(
      operar(e, { tipo: "incluir", numero: "+55 11 8765-4321", nome: null }).resultado,
    ).toEqual({
      ok: false,
      erro: "ja_incluido",
    });
    expect(
      operar(e, { tipo: "incluir", numero: "11 97777-0000", nome: "x".repeat(61) }).resultado,
    ).toEqual({
      ok: false,
      erro: "nome_invalido",
    });
    for (let i = 1; i < 50; i++)
      e = operar(e, { tipo: "incluir", numero: `+1415555${String(1000 + i)}`, nome: null }).estado;
    expect(estadoModoTesteNoExemplo(e).numeros).toHaveLength(50);
    expect(operar(e, { tipo: "incluir", numero: "+14155559999", nome: null }).resultado).toEqual({
      ok: false,
      erro: "limite_numeros",
    });
    const atendente = e.membros.find((m) => m.papel === "atendente")!;
    expect(operar(e, { tipo: "definir", ligado: true }, atendente).resultado).toEqual({
      ok: false,
      erro: "sem_acesso",
    });
  });

  it("incluir e tirar pelo contato: com telefone entra o número (e o nome do contato); tirar pelo contato tira as linhas dele", () => {
    let e = base();
    const contato = e.contatos[0]!;
    e = operar(e, { tipo: "incluirContato", contatoId: contato.id }).estado;
    const [linha] = estadoModoTesteNoExemplo(e).numeros;
    expect(linha).toMatchObject({ numero: contato.telefone, contato_id: null, nome: contato.nome });
    expect(operar(e, { tipo: "incluirContato", contatoId: contato.id }).resultado).toEqual({
      ok: false,
      erro: "ja_incluido",
    });
    const r = operar(e, { tipo: "removerContato", contatoId: contato.id });
    expect(r.resultado).toEqual({ ok: true });
    expect(estadoModoTesteNoExemplo(r.estado).numeros).toEqual([]);
    expect(operar(r.estado, { tipo: "removerContato", contatoId: contato.id }).resultado).toEqual({
      ok: false,
      erro: "nao_incluido",
    });
    expect(operar(r.estado, { tipo: "remover", id: "nao-existe" }).resultado).toEqual({
      ok: false,
      erro: "nao_encontrado",
    });
  });

  it("o contato sem telefone entra pelo contato (o vínculo explícito), e a lista mostra o nome dele", () => {
    let e = base();
    const contato = { ...e.contatos[0]!, telefone: null };
    e = { ...e, contatos: [contato, ...e.contatos.slice(1)] };
    e = operar(e, { tipo: "incluirContato", contatoId: contato.id }).estado;
    e = operar(e, { tipo: "definir", ligado: true }).estado;
    const [linha] = estadoModoTesteNoExemplo(e).numeros;
    expect(linha).toMatchObject({
      numero: null,
      contato_id: contato.id,
      contatoNome: contato.nome,
    });
    const cv = e.conversas.find((c) => c.contato_id === contato.id)!;
    expect(ninaAtendeNoExemplo(e, cv.id)).toBe(true);
  });
});
