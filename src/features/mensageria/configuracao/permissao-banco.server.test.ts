import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PermissaoGravada } from "../ligacoes/pedido-permissao";

// A gravação de conexoes.parametros.ligacoesPermissao (spec, seção 3): a trava
// pela versão da linha (o atualizado_em), sem apagar as outras chaves, e só com a conexão conectada.

const falso = vi.hoisted(() => ({
  linha: null as null | {
    parametros: Record<string, unknown>;
    atualizado_em: string;
    status: string;
    ativa: boolean;
    id_externo: string;
  },
  /** Antes do update, outra escrita muda a linha (as vezes que ainda acontece). */
  outroGravaNoMeio: 0,
  /** Antes do update, o que a outra escrita faz na linha (além de mudar a versão). */
  noMeio: null as null | (() => void),

  updates: [] as { campos: Record<string, unknown>; filtros: [string, unknown][] }[],
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const filtros: [string, unknown][] = [];
      let campos: Record<string, unknown> | null = null;
      const c: Record<string, unknown> = {};
      c["select"] = () => c;
      c["eq"] = (col: string, v: unknown) => (filtros.push([col, v]), c);
      c["maybeSingle"] = async () => ({ data: structuredClone(falso.linha), error: null });
      c["update"] = (v: Record<string, unknown>) => ((campos = v), c);
      c["then"] = (ok: (v: unknown) => unknown) => {
        if (!campos) return Promise.resolve({ data: null, error: null }).then(ok);
        falso.updates.push({ campos, filtros: [...filtros] });
        if (falso.outroGravaNoMeio > 0 && falso.linha) {
          falso.outroGravaNoMeio -= 1;
          falso.linha.atualizado_em = `${falso.linha.atualizado_em}+`;
          falso.noMeio?.();
        }
        const l = falso.linha;
        const vale =
          !!l &&
          filtros.every(
            ([col, v]) => (l as unknown as Record<string, unknown>)[col] === v || col === "id",
          );
        if (vale && l) {
          l.parametros = campos["parametros"] as Record<string, unknown>;
          l.atualizado_em = `v${falso.updates.length}`;
        }
        return Promise.resolve({ data: vale ? [{ id: "cx-1" }] : [], error: null }).then(ok);
      };
      return c;
    },
  },
}));

import { mesmaConexao } from "../ligacoes/pedido-permissao";
import { gravarPermissaoPedido } from "./permissao-banco.server";

const novo = (texto: string) => (atual: PermissaoGravada) => ({
  ...atual,
  texto,
  atualizadoEm: "2026-11-24T15:00:00.000Z",
});

beforeEach(() => {
  falso.linha = {
    parametros: { phoneId: "106540352242922", wabaId: "998877", ligacoes: { situacao: "ativa" } },
    atualizado_em: "v0",
    status: "conectada",
    ativa: true,
    id_externo: "106540352242922",
  };
  falso.outroGravaNoMeio = 0;
  falso.noMeio = null;
  falso.updates = [];
});

describe("gravarPermissaoPedido", () => {
  it("grava a chave sem mexer nas outras, presa à versão lida e à conexão conectada", async () => {
    const r = await gravarPermissaoPedido("cx-1", novo("Oi"));
    expect(r).toMatchObject({ ok: true, mudou: true, gravada: { texto: "Oi" } });
    expect(falso.linha!.parametros).toMatchObject({
      phoneId: "106540352242922",
      wabaId: "998877",
      ligacoes: { situacao: "ativa" },
      ligacoesPermissao: { versao: 1, texto: "Oi" },
    });
    expect(falso.updates[0]!.filtros).toEqual([
      ["id", "cx-1"],
      ["status", "conectada"],
      ["ativa", true],
      ["atualizado_em", "v0"],
    ]);
  });

  it("outro gravou no meio: relê e tenta de novo, sem apagar o que o outro gravou", async () => {
    falso.outroGravaNoMeio = 1;
    const r = await gravarPermissaoPedido("cx-1", novo("Oi"));
    expect(r).toMatchObject({ ok: true, mudou: true });
    expect(falso.updates).toHaveLength(2);
  });

  it("perde em todas as tentativas: ok false, perdeu", async () => {
    falso.outroGravaNoMeio = 5;
    expect(await gravarPermissaoPedido("cx-1", novo("Oi"))).toEqual({
      ok: false,
      motivo: "perdeu",
    });
    expect(falso.updates).toHaveLength(3);
  });

  it("nada a mudar: não grava", async () => {
    const r = await gravarPermissaoPedido("cx-1", () => null);
    expect(r).toMatchObject({ ok: true, mudou: false });
    expect(falso.updates).toHaveLength(0);
  });

  it("a conexão caída: não grava (o atualizado_em é a hora da queda que o painel mostra)", async () => {
    falso.linha!.status = "erro";
    expect(await gravarPermissaoPedido("cx-1", novo("Oi"))).toEqual({
      ok: false,
      motivo: "conexao_com_problema",
    });
    expect(falso.updates).toHaveLength(0);
  });
});

// ---------- a 5ª conferência do Sol no PR #40: a conexão trocada no meio ----------

describe("gravarPermissaoPedido: a conexão desativada ou com outro WABA ou número", () => {
  const USADA = { wabaId: "998877", phoneId: "106540352242922" };

  it("a conexão desativada (a troca de número deixa o status conectada): não grava", async () => {
    falso.linha!.ativa = false;
    expect(await gravarPermissaoPedido("cx-1", novo("Oi"))).toEqual({
      ok: false,
      motivo: "conexao_mudou",
    });
    expect(falso.updates).toHaveLength(0);
  });

  it("com o WABA e o número da leitura: grava", async () => {
    const r = await gravarPermissaoPedido("cx-1", novo("Oi"), { usada: USADA });
    expect(r).toMatchObject({ ok: true, mudou: true });
  });

  it("o WABA removido, outro WABA ou outro número: não grava", async () => {
    for (const parametros of [
      { phoneId: "106540352242922" },
      { phoneId: "106540352242922", wabaId: "112233" },
      { phoneId: "999999999999999", wabaId: "998877" },
    ]) {
      falso.linha!.parametros = parametros;
      expect(await gravarPermissaoPedido("cx-1", novo("Oi"), { usada: USADA })).toEqual({
        ok: false,
        motivo: "conexao_mudou",
      });
    }
    expect(falso.updates).toHaveLength(0);
  });

  it("a troca de número entre a leitura e o update: a versão segura, e a releitura recusa", async () => {
    falso.outroGravaNoMeio = 1;
    falso.noMeio = () => {
      falso.linha!.ativa = false;
    };
    expect(await gravarPermissaoPedido("cx-1", novo("Oi"), { usada: USADA })).toEqual({
      ok: false,
      motivo: "conexao_mudou",
    });
    // o 1º update não valeu (a versão mudou); a releitura não tenta outro
    expect(falso.updates).toHaveLength(1);
    expect(falso.linha!.parametros).not.toHaveProperty("ligacoesPermissao");
  });
});

describe("mesmaConexao (a conferência da leitura final, logo antes do POST)", () => {
  const USADA = { wabaId: "998877", phoneId: "106540352242922" };
  const linha = (o: Record<string, unknown> = {}) => ({
    ativa: true,
    parametros: { phoneId: "106540352242922", wabaId: "998877" },
    id_externo: "106540352242922",
    ...o,
  });

  it("ativa e com o mesmo número: vale, com ou sem o WABA", () => {
    expect(mesmaConexao(linha(), USADA, true)).toBe(true);
    expect(mesmaConexao(linha(), USADA, false)).toBe(true);
  });

  it("o status não conta (6ª conferência, item 2): a linha não tem status nesta conferência", () => {
    const comErro = { ...linha(), status: "erro" };
    expect(mesmaConexao(comErro, USADA, true)).toBe(true);
  });

  it("desativada ou com outro número: não vale", () => {
    expect(mesmaConexao(linha({ ativa: false }), USADA, false)).toBe(false);
    const outroNumero = linha({ parametros: { phoneId: "999999999999999", wabaId: "998877" } });
    expect(mesmaConexao(outroNumero, USADA, false)).toBe(false);
  });

  it("o WABA removido ou trocado só conta no modelo (comWaba)", () => {
    for (const parametros of [
      { phoneId: "106540352242922" },
      { phoneId: "106540352242922", wabaId: "112233" },
    ]) {
      expect(mesmaConexao(linha({ parametros }), USADA, false)).toBe(true);
      expect(mesmaConexao(linha({ parametros }), USADA, true)).toBe(false);
    }
  });
});
