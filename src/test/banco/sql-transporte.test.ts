// @vitest-environment node
// O SQL que ainda vai ao agente do Lovable (os arquivos de NINA_SQL_EXTRA) chega sem depender de
// caractere especial. No caminho até o Lovable, os escapes de Unicode viraram os próprios
// caracteres e os espaços Unicode viraram espaços comuns (a numero_teste_normalizar da base 0064,
// consertada pelo nina_modo_teste_normalizar). A regra:
// - nenhum escape de Unicode ou hexadecimal (barra invertida seguida de u, U ou x) em lugar nenhum
//   do arquivo, nem em comentário;
// - nenhum espaço fora do ASCII nem caractere invisível de formatação (as categorias Zs, Zl, Zp e
//   Cf) em lugar nenhum: o comentário dentro do corpo de uma função entra no md5 dela;
// - nenhum caractere fora do ASCII fora de comentário (o acento fica nos comentários). Um
//   caractere especial no código sai de chr(<código>).
// Sem NINA_SQL_EXTRA, só o conferidor é testado. A mesma conferência, para rodar à mão:
// .claude/sql-pendente/ferramentas/ascii.py (fora do repositório).
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";

import { arquivosExtra } from "./montar";

/** O texto com os comentários ("--" até o fim da linha e /* *\/) trocados por espaços. */
export function semComentarios(texto: string): string {
  let out = "";
  let i = 0;
  let aspa: string | null = null;
  while (i < texto.length) {
    const c = texto[i]!;
    if (aspa) {
      out += c;
      if (c === aspa) {
        if (texto[i + 1] === aspa) {
          out += aspa;
          i += 2;
          continue;
        }
        aspa = null;
      } else if (c === "\\" && aspa === "'" && i + 1 < texto.length) {
        out += texto[i + 1];
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (c === "'" || c === '"') {
      aspa = c;
      out += c;
      i += 1;
      continue;
    }
    if (texto.startsWith("--", i)) {
      const j = texto.indexOf("\n", i);
      const fim = j < 0 ? texto.length : j;
      out += " ".repeat(fim - i);
      i = fim;
      continue;
    }
    if (texto.startsWith("/*", i)) {
      const j = texto.indexOf("*/", i + 2);
      const fim = j < 0 ? texto.length : j + 2;
      out += texto.slice(i, fim).replace(/[^\n]/g, " ");
      i = fim;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

const ESCAPE = /\\[uUx]/;
const INVISIVEL = /[\p{Zs}\p{Zl}\p{Zp}\p{Cf}]/u;
const codigo = (c: string) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

/** Os problemas de transporte do arquivo, um por linha: "<linha>: <o quê>". */
export function problemasDeTransporte(texto: string): string[] {
  const erros: string[] = [];
  texto.split("\n").forEach((linha, k) => {
    const m = ESCAPE.exec(linha);
    if (m) erros.push(`${k + 1}: escape ${m[0]}`);
    const estranhos = [...new Set([...linha].filter((c) => c !== " " && INVISIVEL.test(c)))];
    if (estranhos.length)
      erros.push(`${k + 1}: espaço ou invisível ${estranhos.map(codigo).join(" ")}`);
  });
  semComentarios(texto)
    .split("\n")
    .forEach((linha, k) => {
      const fora = [...new Set([...linha].filter((c) => c.codePointAt(0)! > 127))];
      if (fora.length)
        erros.push(`${k + 1}: fora do ASCII no código ${fora.map(codigo).join(" ")}`);
    });
  return erros;
}

describe("o conferidor do SQL que vai ao Lovable", () => {
  const nbsp = String.fromCodePoint(0xa0);
  const zwsp = String.fromCodePoint(0x200b);

  it("aceita acento em comentário, também dentro do corpo da função, e chr() no código", () => {
    const ok = [
      "-- só acento em comentário",
      "create function f() returns text language sql as $$",
      "  -- ação",
      "  select '[' || chr(160) || ']' /* função */",
      "$$;",
      "select 'it''s -- nao e comentario'; -- é comentário: ç",
    ].join("\n");
    expect(problemasDeTransporte(ok)).toEqual([]);
  });

  it("reprova escape, espaço Unicode e caractere invisível em qualquer lugar, e acento no código", () => {
    expect(problemasDeTransporte("select '[\\u00a0]';")).toEqual(["1: escape \\u"]);
    expect(problemasDeTransporte("-- o \\x41 no comentário")).toEqual(["1: escape \\x"]);
    expect(problemasDeTransporte(`-- comentário com${nbsp}espaço`)).toEqual([
      "1: espaço ou invisível U+00A0",
    ]);
    expect(problemasDeTransporte(`select 'a${zwsp}b';`)).toEqual([
      "1: espaço ou invisível U+200B",
      "1: fora do ASCII no código U+200B",
    ]);
    expect(problemasDeTransporte("select 'função';")).toEqual([
      "1: fora do ASCII no código U+00E7 U+00E3",
    ]);
    // o "--" dentro de uma string não começa comentário
    expect(problemasDeTransporte("select '-- é';")).toEqual(["1: fora do ASCII no código U+00E9"]);
  });
});

const extras = arquivosExtra();

describe.skipIf(extras.length === 0)(
  "o SQL pendente (NINA_SQL_EXTRA) vai ao Lovable só com ASCII no código",
  () => {
    for (const arq of extras) {
      it(basename(arq), () => {
        expect(problemasDeTransporte(readFileSync(arq, "utf8"))).toEqual([]);
      });
    }
  },
);
