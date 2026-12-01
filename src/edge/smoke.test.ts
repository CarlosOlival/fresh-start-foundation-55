// @vitest-environment node
// O smoke dos três pacotes reais no Deno (scripts/edge/smoke.mjs; spec,
// §6.1): o despacho, 404/405, a autenticação negativa, o /versao, a cifra e o contexto, sem rede.
// Pula quando a máquina não tem o Deno (o DENO do ambiente, o deno do PATH ou ~/.deno/bin/deno).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");

function acharDeno(): string | null {
  const candidatos = [process.env["DENO"], "deno", join(homedir(), ".deno", "bin", "deno")];
  for (const c of candidatos) {
    if (!c) continue;
    if (c.includes("/") && !existsSync(c)) continue;
    if (spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0) return c;
  }
  return null;
}

const deno = acharDeno();

describe("o smoke dos pacotes no Deno", () => {
  it.skipIf(deno === null)(
    "os três pacotes reais passam (sem rede: sem --allow-net)",
    () => {
      const r = spawnSync(
        deno!,
        [
          "run",
          "--no-config",
          "--no-lock",
          "--no-npm",
          "--no-remote",
          "--allow-read=.",
          "--allow-env",
          "scripts/edge/smoke.mjs",
        ],
        { cwd: RAIZ, encoding: "utf8", timeout: 60_000 },
      );
      const saida = `${r.stdout}${r.stderr}`;
      expect(saida).toMatch(/\d+ ok, 0 falha\(s\)/);
      expect(r.status, saida).toBe(0);
    },
    90_000,
  );
});
