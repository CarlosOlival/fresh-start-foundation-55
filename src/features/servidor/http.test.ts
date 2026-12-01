import { describe, expect, it } from "vitest";

import { abrirPrazo, lerBytesComTeto, pedir, TempoEsgotado, type Fetch } from "./http";

// O corpo que não pôde ser lido (spec, §4.2): o pedir continua devolvendo
// null, como antes, mas com a marca corpoIlegivel, para quem decide posse não ler "sem corpo".

function resposta(status: number, texto: () => Promise<string>): Fetch {
  return async () => ({ status, text: texto }) as unknown as Response;
}

describe("pedir: o corpo da resposta", () => {
  it("lido: o JSON, sem a marca; vazio: null, sem a marca", async () => {
    const prazo = abrirPrazo(1_000);
    try {
      expect(
        await pedir(
          { fetch: resposta(200, async () => '{"a":1}') },
          prazo,
          "https://x.exemplo",
          {},
        ),
      ).toEqual({ status: 200, corpo: { a: 1 } });
      expect(
        await pedir({ fetch: resposta(200, async () => "") }, prazo, "https://x.exemplo", {}),
      ).toEqual({ status: 200, corpo: null });
    } finally {
      prazo.encerrar();
    }
  });

  it("que falha na leitura: corpo null com corpoIlegivel (não é um corpo vazio)", async () => {
    const prazo = abrirPrazo(1_000);
    try {
      const r = await pedir(
        {
          fetch: resposta(200, async () => {
            throw new TypeError("terminated");
          }),
        },
        prazo,
        "https://x.exemplo",
        {},
      );
      expect(r).toEqual({ status: 200, corpo: null, corpoIlegivel: true });
    } finally {
      prazo.encerrar();
    }
  });

  it("que falha na leitura depois do prazo: TempoEsgotado, como antes", async () => {
    const controle = new AbortController();
    const prazo = { sinal: controle.signal, encerrar: () => {} };
    const fetch: Fetch = async () =>
      ({
        status: 200,
        text: async () => {
          controle.abort();
          throw new TypeError("aborted");
        },
      }) as unknown as Response;
    await expect(pedir({ fetch }, prazo, "https://x.exemplo", {})).rejects.toBeInstanceOf(
      TempoEsgotado,
    );
  });
});

describe("lerBytesComTeto (o teto durante a leitura, spec, §6.2)", () => {
  /** Uma resposta que entrega o corpo em pedaços, e conta quantos pedaços foram puxados. */
  function emPedacos(pedacos: number[], cabecalhos: Record<string, string> = {}) {
    let puxados = 0;
    let cancelado = false;
    const corpo = new ReadableStream<Uint8Array>({
      pull(c) {
        const n = pedacos[puxados++];
        if (n === undefined) c.close();
        else c.enqueue(new Uint8Array(n).fill(puxados));
      },
      cancel() {
        cancelado = true;
      },
    });
    const resposta = new Response(corpo, { headers: cabecalhos });
    return { resposta, puxados: () => puxados, cancelado: () => cancelado };
  }

  it("até o teto: os bytes inteiros, na ordem", async () => {
    const r = emPedacos([3, 4, 3]);
    const bytes = await lerBytesComTeto(r.resposta, 10);
    expect(bytes).toEqual(new Uint8Array([1, 1, 1, 2, 2, 2, 2, 3, 3, 3]));
  });

  it("passou do teto, sem Content-Length: null, para de ler e cancela a resposta", async () => {
    const r = emPedacos([4, 4, 4, 4, 4, 4]);
    await expect(lerBytesComTeto(r.resposta, 10)).resolves.toBeNull();
    expect(r.puxados()).toBeLessThanOrEqual(4);
    expect(r.cancelado()).toBe(true);
  });

  it("sem corpo: vazio", async () => {
    await expect(lerBytesComTeto(new Response(null), 10)).resolves.toEqual(new Uint8Array(0));
  });

  it("o erro da leitura lança, como o arrayBuffer()", async () => {
    const corpo = new ReadableStream<Uint8Array>({
      pull(c) {
        c.error(new Error("conexão caiu"));
      },
    });
    await expect(lerBytesComTeto(new Response(corpo), 10)).rejects.toThrow("conexão caiu");
  });
});
