import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ConexaoServidor, Evento } from "./tipos";

// A resposta do lead ao pedido de permissão para ligar (spec, seção 3): a
// ligacao_permissao_responder_destino (v8 do 3º envio) grava a resposta e a mensagem dela no chat.
// Ela casa só pelo wamid do pedido (v11): sem pedido com ele, o evento fica pendente.
const falso = vi.hoisted(() => ({
  rpcs: [] as { nome: string; args: Record<string, unknown> }[],
  erro: null as unknown,
  casaram: 1,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async (nome: string, args: Record<string, unknown>) => {
      falso.rpcs.push({ nome, args });
      return falso.erro ? { data: null, error: falso.erro } : { data: falso.casaram, error: null };
    },
  },
}));

import { respostaDaPermissao, textoDaRespostaDePermissao } from "../ligacoes/registro";
import { aplicarEventos } from "./webhook.server";

const conexao: ConexaoServidor = {
  id: "cx-1",
  gateway: "meta",
  id_externo: "106540352242922",
  parametros: {},
  segredos: {},
  oficial: true,
};

const evento = (o: Partial<Extract<Evento, { tipo: "permissao_ligar" }>> = {}): Evento => ({
  tipo: "permissao_ligar",
  pedidoId: "wamid.P1",
  respostaId: "wamid.R1",
  resposta: "aceitou",
  permanente: false,
  expiraEm: "2026-11-24T15:00:00.000Z",
  momento: "2026-11-17T15:00:00.000Z",
  ...o,
});

beforeEach(() => {
  falso.rpcs = [];
  falso.erro = null;
  falso.casaram = 1;
});

describe("aplicarEventos: permissao_ligar", () => {
  it("grava a resposta no pedido citado, da mesma conexão, com o texto do chat; sem o número de quem respondeu", async () => {
    expect(await aplicarEventos([evento()], conexao, 1)).toEqual({ pendente: false });
    expect(falso.rpcs).toEqual([
      {
        nome: "ligacao_permissao_responder_destino",
        args: {
          p_conexao: "cx-1",
          p_pedido_wamid: "wamid.P1",
          p_resposta: "aceitou",
          p_permanente: false,
          p_expira_em: "2026-11-24T15:00:00.000Z",
          p_momento: "2026-11-17T15:00:00.000Z",
          p_texto: "Permitiu ligações pelo WhatsApp por 7 dias",
          // sem o p_telefone (v11, 9ª reconferência do Sol 6.2): a resposta casa só pelo wamid do
          // pedido, e a v11 tirou o parâmetro do número
          // o wamid da própria resposta (v10): cada resposta é uma mensagem do chat, e a repetição
          // dela não muda nada (8ª reconferência do Sol 6.2, achado 2)
          p_resposta_wamid: "wamid.R1",
        },
      },
    ]);
  });

  it("sem o wamid da resposta: vai nulo (o banco faz uma mensagem por pedido, como antes)", async () => {
    const { respostaId: _r, ...semId } = evento() as Extract<Evento, { tipo: "permissao_ligar" }>;
    await aplicarEventos([semId], conexao, 1);
    expect(falso.rpcs[0]?.args).toMatchObject({ p_resposta_wamid: null });
  });

  it("a resposta que chega antes de o pedido ficar gravado: o evento fica pendente (Sol, PR #24)", async () => {
    falso.casaram = 0;
    expect(await aplicarEventos([evento()], conexao, 1)).toEqual({ pendente: true });
  });

  it("a recusa não guarda permanente", async () => {
    await aplicarEventos(
      [evento({ resposta: "recusou", permanente: true, expiraEm: null })],
      conexao,
      1,
    );
    expect(falso.rpcs[0]?.args).toMatchObject({
      p_resposta: "recusou",
      p_permanente: null,
      p_texto: "Recusou as ligações pelo WhatsApp",
    });
  });

  it("erro do banco lança (o evento fica para nova tentativa)", async () => {
    falso.erro = { message: "x" };
    await expect(aplicarEventos([evento()], conexao, 1)).rejects.toThrow("banco_permissao_ligar");
  });

  it("o texto do chat: permanente, por 7 dias e a recusa", () => {
    expect(textoDaRespostaDePermissao({ resposta: "aceitou", permanente: true })).toBe(
      "Permitiu ligações pelo WhatsApp",
    );
    expect(textoDaRespostaDePermissao({ resposta: "aceitou", permanente: false })).toBe(
      "Permitiu ligações pelo WhatsApp por 7 dias",
    );
    expect(textoDaRespostaDePermissao({ resposta: "recusou", permanente: true })).toBe(
      "Recusou as ligações pelo WhatsApp",
    );
    // a tela lê o estado pelo texto gravado; outro texto fica neutro
    for (const r of [
      { resposta: "aceitou", permanente: true },
      { resposta: "aceitou", permanente: false },
      { resposta: "recusou", permanente: null },
    ] as const) {
      expect(respostaDaPermissao(textoDaRespostaDePermissao(r))).toBe(r.resposta);
    }
    expect(respostaDaPermissao("")).toBeNull();
    expect(respostaDaPermissao(null)).toBeNull();
    expect(respostaDaPermissao("Resposta ao pedido")).toBeNull();
  });
});
