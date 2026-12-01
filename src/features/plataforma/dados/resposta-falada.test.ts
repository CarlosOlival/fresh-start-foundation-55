// @vitest-environment node
// (o filtro roda no servidor: o Request, o Headers e o Response do Node, como os do Worker)
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  MARGEM_FORMULARIO_BYTES,
  MAX_BYTES_AUDIO_RESPOSTA,
  formatosPelosBytes,
  recusaDoFormulario,
} from "./resposta-falada";

const b = (...xs: (number | string)[]) =>
  new Uint8Array(
    xs.flatMap((x) => (typeof x === "string" ? Array.from(x, (c) => c.charCodeAt(0)) : [x])),
  );

describe("formatosPelosBytes (o tipo pelos primeiros bytes)", () => {
  it("reconhece os formatos que o navegador grava e os que a transcrição aceita", () => {
    expect(formatosPelosBytes(b(0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42))).toEqual(["webm"]);
    expect(formatosPelosBytes(b(0, 0, 0, 0x24, "ftypisom"))).toEqual(["m4a"]);
    expect(formatosPelosBytes(b("OggS", 0, 2))).toEqual(["ogg"]);
    expect(formatosPelosBytes(b("RIFF", 1, 2, 3, 4, "WAVEfmt "))).toEqual(["wav"]);
    expect(formatosPelosBytes(b("fLaC", 0))).toEqual(["flac"]);
    expect(formatosPelosBytes(b("ID3", 4, 0))).toEqual(["mp3", "aac"]);
    expect(formatosPelosBytes(b(0xff, 0xfb, 0x90))).toEqual(["mp3", "aac"]);
    expect(formatosPelosBytes(b(0xff, 0xf1, 0x50))).toEqual(["mp3", "aac"]);
  });

  it("o que não é áudio, ou vem cortado, não tem formato", () => {
    expect(formatosPelosBytes(b("%PDF-1.7"))).toEqual([]);
    expect(formatosPelosBytes(b("RIFF", 1, 2, 3, 4, "AVI LIST"))).toEqual([]);
    expect(formatosPelosBytes(b(0x89, "PNG"))).toEqual([]);
    expect(formatosPelosBytes(b(0x1a, 0x45))).toEqual([]);
    expect(formatosPelosBytes(b(0xff, 0x10))).toEqual([]);
    expect(formatosPelosBytes(new Uint8Array())).toEqual([]);
  });
});

/** Um JWT com o payload dado (a assinatura não importa aqui: o requireSupabaseAuth confere). */
function jwt(payload: Record<string, unknown>): string {
  const parte = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${parte({ alg: "ES256" })}.${parte(payload)}.assinatura`;
}

const AGORA = Date.UTC(2026, 10, 27, 12, 0, 0);
const VALIDO = jwt({ sub: "u-1", exp: AGORA / 1000 + 3600 });

function pedido(h: Record<string, string>, method = "POST") {
  return { method, headers: new Headers(h) };
}

const FORM = "multipart/form-data; boundary=----x";

describe("recusaDoFormulario (o filtro antes de o TanStack ler o formulário)", () => {
  it("só olha POST de formulário: o resto segue", () => {
    expect(recusaDoFormulario(pedido({ "content-type": "application/json" }), AGORA)).toBeNull();
    expect(recusaDoFormulario(pedido({ "content-type": FORM }, "GET"), AGORA)).toBeNull();
    expect(recusaDoFormulario(pedido({}), AGORA)).toBeNull();
  });

  it("sem Content-Length: 411; maior que o teto do áudio mais a margem do formulário: 413", () => {
    const sem = recusaDoFormulario(
      pedido({ "content-type": FORM, authorization: `Bearer ${VALIDO}` }),
      AGORA,
    );
    expect(sem?.status).toBe(411);
    const lixo = recusaDoFormulario(
      pedido({
        "content-type": FORM,
        "content-length": "muito",
        authorization: `Bearer ${VALIDO}`,
      }),
      AGORA,
    );
    expect(lixo?.status).toBe(411);
    const teto = MAX_BYTES_AUDIO_RESPOSTA + MARGEM_FORMULARIO_BYTES;
    const grande = recusaDoFormulario(
      pedido({ "content-type": FORM, "content-length": String(teto + 1) }),
      AGORA,
    );
    expect(grande?.status).toBe(413);
    // urlencoded também é formulário para o TanStack
    expect(
      recusaDoFormulario(
        pedido({
          "content-type": "application/x-www-form-urlencoded",
          "content-length": String(teto + 1),
        }),
        AGORA,
      )?.status,
    ).toBe(413);
    expect(
      recusaDoFormulario(
        pedido({
          "content-type": FORM,
          "content-length": String(teto),
          authorization: `Bearer ${VALIDO}`,
        }),
        AGORA,
      ),
    ).toBeNull();
  });

  it("sem sessão: 401 (sem token, token que não é JWT, sem sub ou vencido); com sessão, segue", () => {
    const com = (autorizacao?: string) =>
      recusaDoFormulario(
        pedido({
          "content-type": FORM,
          "content-length": "50000",
          ...(autorizacao ? { authorization: autorizacao } : {}),
        }),
        AGORA,
      );
    expect(com()?.status).toBe(401);
    expect(com("Basic abc")?.status).toBe(401);
    expect(com("Bearer abc")?.status).toBe(401);
    expect(com("Bearer a.%%%.c")?.status).toBe(401);
    expect(com(`Bearer ${jwt({ exp: AGORA / 1000 + 3600 })}`)?.status).toBe(401);
    expect(com(`Bearer ${jwt({ sub: "u-1", exp: AGORA / 1000 - 120 })}`)?.status).toBe(401);
    // 60 s de tolerância de relógio
    expect(com(`Bearer ${jwt({ sub: "u-1", exp: AGORA / 1000 - 30 })}`)).toBeNull();
    expect(com(`Bearer ${VALIDO}`)).toBeNull();
  });

  it("o filtro está ligado nos pedidos do src/start.ts, depois do CSRF", () => {
    const start = readFileSync(path.resolve(__dirname, "../../../start.ts"), "utf-8");
    expect(start).toMatch(/recusaDoFormulario\(ctx\.request\)/);
    expect(start).toMatch(
      /requestMiddleware:\s*\[errorMiddleware, csrfMiddleware, formularioMiddleware\]/,
    );
  });
});
