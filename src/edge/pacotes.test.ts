// @vitest-environment node
// Os pacotes versionados da edge (supabase/functions/nina-*/ e src/edge/pacotes.json;
// spec, §6.1). A rotina: o edge:check, sem escrever, confere que os arquivos
// do repositório são os que a fonte gera, byte a byte; pacote velho, faltando ou sobrando falha
// com a instrução de rodar o edge:gerar. E o gerador: duas gerações em duas pastas (a fonte
// copiada para outro caminho) dão os mesmos bytes, e mudar uma fonte alcançada sem gerar falha.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { VERSAO_DO_PACOTE } from "./versao";

const RAIZ = join(__dirname, "..", "..");
const GERAR = join(RAIZ, "scripts", "edge", "gerar.mjs");
const FUNCOES = ["nina-ligacoes", "nina-whatsapp", "nina-worker"];
const TEMPO = 120_000;

const temporarias: string[] = [];
afterAll(() => {
  for (const p of temporarias) rmSync(p, { recursive: true, force: true });
});
function pastaTemporaria(): string {
  const p = mkdtempSync(join(tmpdir(), "nina-edge-"));
  temporarias.push(p);
  return p;
}

function gerar(...args: string[]) {
  const r = spawnSync(process.execPath, [GERAR, ...args], { cwd: RAIZ, encoding: "utf8" });
  return { codigo: r.status, saida: `${r.stdout}${r.stderr}` };
}

/** Os arquivos gerados (relativos à saída) e os bytes deles. */
function gerados(saida: string): Map<string, Buffer> {
  const m = new Map<string, Buffer>();
  for (const f of FUNCOES) {
    for (const a of ["index.ts", "pacote.js"]) {
      const rel = `supabase/functions/${f}/${a}`;
      m.set(rel, readFileSync(join(saida, rel)));
    }
  }
  m.set("src/edge/pacotes.json", readFileSync(join(saida, "src/edge/pacotes.json")));
  return m;
}

/** Uma cópia dos gerados do repositório numa pasta nova (a saída de um --check). */
function copiaDosGerados(): string {
  const saida = pastaTemporaria();
  for (const [rel, bytes] of gerados(RAIZ)) {
    mkdirSync(join(saida, rel, ".."), { recursive: true });
    writeFileSync(join(saida, rel), bytes);
  }
  return saida;
}

/** A fonte copiada para outro caminho: src, tsconfig, package.json e .env; node_modules ligado. */
function copiaDaFonte(): string {
  const raiz = pastaTemporaria();
  cpSync(join(RAIZ, "src"), join(raiz, "src"), { recursive: true });
  for (const a of ["tsconfig.json", "package.json", ".env"]) {
    if (existsSync(join(RAIZ, a))) cpSync(join(RAIZ, a), join(raiz, a));
  }
  symlinkSync(join(RAIZ, "node_modules"), join(raiz, "node_modules"), "dir");
  return raiz;
}

describe("edge:check (a rotina)", () => {
  it(
    "os pacotes versionados são os que a fonte gera",
    () => {
      const r = gerar("--check");
      expect(r.saida).toMatch(/edge:check ok/);
      expect(r.codigo).toBe(0);
    },
    TEMPO,
  );

  it(
    "pacote velho, manifesto velho, arquivo faltando e sobrando: falha, com a instrução",
    () => {
      const saida = copiaDosGerados();
      const pacote = join(saida, "supabase/functions/nina-worker/pacote.js");
      writeFileSync(pacote, Buffer.concat([readFileSync(pacote), Buffer.from("\n")]));
      const manifesto = join(saida, "src/edge/pacotes.json");
      writeFileSync(manifesto, readFileSync(manifesto, "utf8").replace('"0.25.12"', '"0.25.11"'));
      unlinkSync(join(saida, "supabase/functions/nina-ligacoes/index.ts"));
      writeFileSync(join(saida, "supabase/functions/nina-whatsapp/velho.js"), "x");
      mkdirSync(join(saida, "supabase/functions/outra"));
      writeFileSync(join(saida, "supabase/functions/outra/index.ts"), "x");

      const r = gerar("--check", "--saida", saida);
      expect(r.codigo).toBe(1);
      expect(r.saida).toContain("velho: supabase/functions/nina-worker/pacote.js");
      expect(r.saida).toContain("velho: src/edge/pacotes.json");
      expect(r.saida).toContain("faltando: supabase/functions/nina-ligacoes/index.ts");
      expect(r.saida).toContain("sobrando: supabase/functions/nina-whatsapp/velho.js");
      expect(r.saida).toContain("sobrando: supabase/functions/outra");
      expect(r.saida).toContain("Rode npm run edge:gerar");
      // o check não escreve nada
      expect(existsSync(join(saida, "supabase/functions/nina-ligacoes/index.ts"))).toBe(false);
      expect(existsSync(join(saida, "supabase/functions/nina-whatsapp/velho.js"))).toBe(true);

      // o gerar conserta o que é dele (e apaga o que sobra nas três pastas); a pasta de fora fica
      expect(gerar("--saida", saida).codigo).toBe(0);
      expect(existsSync(join(saida, "supabase/functions/nina-whatsapp/velho.js"))).toBe(false);
      const depois = gerar("--check", "--saida", saida);
      expect(depois.codigo).toBe(1);
      expect(depois.saida).not.toMatch(/velho:|faltando:|nina-whatsapp\/velho\.js/);
      expect(depois.saida).toContain("sobrando: supabase/functions/outra (fora das três funções");
    },
    TEMPO,
  );

  it(
    "a pasta sem os gerados: falha, com cada arquivo faltando",
    () => {
      const r = gerar("--check", "--saida", pastaTemporaria());
      expect(r.codigo).toBe(1);
      expect(r.saida.match(/^ {2}faltando: /gm)).toHaveLength(7);
    },
    TEMPO,
  );
});

describe("o gerador", () => {
  it(
    "determinístico: duas gerações em duas pastas, com a fonte em outro caminho, dão os mesmos bytes",
    () => {
      const a = pastaTemporaria();
      const b = pastaTemporaria();
      expect(gerar("--saida", a).codigo).toBe(0);
      const raizB = copiaDaFonte();
      const r = gerar("--raiz", raizB, "--saida", b);
      expect(r.saida).not.toMatch(/aviso do esbuild/);
      expect(r.codigo).toBe(0);
      const ga = gerados(a);
      const gb = gerados(b);
      expect([...gb.keys()]).toEqual([...ga.keys()]);
      for (const [rel, bytes] of ga) expect(gb.get(rel)?.equals(bytes), rel).toBe(true);
      // e nenhum caminho de nenhuma das duas fontes entra nos pacotes
      for (const [rel, bytes] of ga) {
        const texto = bytes.toString("utf8");
        expect(texto, rel).not.toContain(RAIZ);
        expect(texto, rel).not.toContain(raizB);
      }
      // só os gerados: nada além das três pastas e do manifesto
      expect(readdirSync(join(a, "supabase/functions")).sort()).toEqual(FUNCOES);
    },
    TEMPO,
  );

  it(
    "mudar uma fonte alcançada pelo pacote sem gerar de novo: o check falha",
    () => {
      const raiz = copiaDaFonte();
      const comum = join(raiz, "src/edge/comum.server.ts");
      writeFileSync(
        comum,
        readFileSync(comum, "utf8").replace('"edge_ambiente"', '"edge_ambiente_mudado"'),
      );
      const r = gerar("--check", "--raiz", raiz, "--saida", RAIZ);
      expect(r.codigo).toBe(1);
      for (const f of FUNCOES)
        expect(r.saida).toContain(`velho: supabase/functions/${f}/pacote.js`);
    },
    TEMPO,
  );

  it("o marcador da versão é o mesmo no gerador e em src/edge/versao.ts", () => {
    const gerador = readFileSync(GERAR, "utf8");
    expect(gerador).toContain(`export const MARCADOR = "${VERSAO_DO_PACOTE}";`);
  });

  it("o manifesto: a versão e o sha256 de cada arquivo, os nativos e o esbuild do lock", () => {
    const manifesto = JSON.parse(readFileSync(join(RAIZ, "src/edge/pacotes.json"), "utf8")) as {
      esbuild: string;
      funcoes: Record<string, Record<string, unknown>>;
    };
    expect(manifesto.esbuild).toBe("0.25.12");
    const pacote = JSON.parse(readFileSync(join(RAIZ, "package.json"), "utf8")) as {
      devDependencies: Record<string, string>;
      scripts: Record<string, string>;
    };
    expect(pacote.devDependencies["esbuild"]).toBe("0.25.12");
    expect(pacote.scripts["edge:gerar"]).toBe("node scripts/edge/gerar.mjs");
    expect(pacote.scripts["edge:check"]).toBe("node scripts/edge/gerar.mjs --check");
    expect(readFileSync(join(RAIZ, "bun.lock"), "utf8")).toContain('"esbuild": "0.25.12"');
    expect(Object.keys(manifesto.funcoes)).toEqual(FUNCOES);
    for (const f of FUNCOES) {
      const m = manifesto.funcoes[f]!;
      expect(m["versao"]).toMatch(/^[0-9a-f]{64}$/);
      expect(m["nativos"]).toEqual(expect.arrayContaining(["node:process"]));
      for (const n of m["nativos"] as string[]) expect(n).toMatch(/^node:[a-z_]+$/);
      // a versão está dentro do pacote (no lugar do marcador)
      const texto = readFileSync(join(RAIZ, `supabase/functions/${f}/pacote.js`), "utf8");
      expect(texto).toContain(m["versao"] as string);
      expect(texto).not.toContain(VERSAO_DO_PACOTE);
      expect(readFileSync(join(RAIZ, `supabase/functions/${f}/index.ts`), "utf8")).toBe(
        'import { tratar } from "./pacote.js";\nDeno.serve(tratar);\n',
      );
    }
  });
});
