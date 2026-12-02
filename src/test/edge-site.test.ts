// @vitest-environment node
// Desde o PR 4 da Ciranda na edge (spec, §3 e §8), o site registra o endereço da
// edge e toca o motor por ela, sem a origem do pedido e sem a motor_endereco antiga, e sem fallback
// para o site. O núcleo que vai nos pacotes da edge (src/edge e o que ele alcança) guarda o ramo
// antigo do site (acordarMotor(origem), AMBIENTE_SITE) só para os bytes dos pacotes não mudarem:
// nenhum caminho do site o usa mais. O comportamento está nos testes do adaptador
// (mensageria/motor-site.server.test.ts), do servidor (mc1-server-prepara.test.ts), da tela
// (plataforma/dados/motor-tela.test.ts) e das rotas antigas (nucleo/rota-cron.test.ts,
// nucleo/webhook-paridade.test.ts, ligacoes/rotas.test.ts). Aqui, a prova pelo código.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const SRC = join(RAIZ, "src");

function arquivos(dir: string): string[] {
  const saida: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) saida.push(...arquivos(p));
    else if (/\.(ts|tsx)$/.test(e.name)) saida.push(p);
  }
  return saida;
}

/** O código de src (sem testes, dublês e o types.ts gerado), com o caminho relativo à raiz. */
const codigo = arquivos(SRC)
  .map((p) => relative(RAIZ, p).split("\\").join("/"))
  .filter(
    (p) =>
      !/\.(test|spec)\.tsx?$/.test(p) &&
      !p.includes("/__testes__/") &&
      !p.startsWith("src/test/") &&
      p !== "src/integrations/supabase/types.ts",
  )
  .map((p) => ({ p, texto: readFileSync(join(RAIZ, p), "utf8") }));

/** Os arquivos de src que entram nos três pacotes da edge (o metafile do gerador). */
function noPacote(): Set<string> {
  const script = [
    `const { gerarTudo } = await import(${JSON.stringify(join(RAIZ, "scripts/edge/gerar.mjs"))});`,
    `const { funcoes } = await gerarTudo(${JSON.stringify(RAIZ)});`,
    "const s = new Set(funcoes.flatMap((f) => f.entradas).filter((e) => e.startsWith('src/')));",
    "console.log(JSON.stringify([...s]));",
  ].join("\n");
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: RAIZ,
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(r.stderr);
  return new Set(JSON.parse(r.stdout) as string[]);
}
const PACOTE = noPacote();
/** Os caminhos do site: o que roda no TanStack Start e não vai nos pacotes da edge. */
const doSite = codigo.filter((a) => !PACOTE.has(a.p));

const ondeAparece = (re: RegExp, lista = codigo) =>
  lista
    .filter((a) => re.test(a.texto))
    .map((a) => a.p)
    .sort();

describe("o site registra a edge e toca o motor por ela (PR 4)", () => {
  it("o gerador enxerga o núcleo nos pacotes, e o adaptador do site fica fora deles", () => {
    expect(PACOTE.has("src/features/mensageria/nucleo/motor.server.ts")).toBe(true);
    expect(PACOTE.has("src/features/mensageria/nucleo/webhook.server.ts")).toBe(true);
    expect(PACOTE.has("src/features/mensageria/motor-site.server.ts")).toBe(false);
    expect(PACOTE.has("src/server.ts")).toBe(false);
  });

  it("a motor_endereco_edge só é chamada pelo motor; o site chega a ela pelo garantirEnderecoEdge", () => {
    expect(ondeAparece(/["'`]motor_endereco_edge["'`]/)).toEqual([
      "src/features/mensageria/nucleo/motor.server.ts",
    ]);
    expect(ondeAparece(/\bgarantirEnderecoEdge\b/, doSite)).toEqual([
      "src/features/mensageria/configuracao.server.ts",
      "src/features/mensageria/motor-site.server.ts",
    ]);
  });

  it("nenhum caminho do site chama a motor_endereco antiga nem o toque com origem", () => {
    expect(ondeAparece(/["'`]motor_endereco["'`]/, doSite)).toEqual([]);
    // o import do toque antigo (estático ou dinâmico) e da origem do motor
    const importa =
      /\b(acordarMotor|origemDoMotor)\b[^;]*?from\s+["'][^"']*motor\.server["']|\{[^}]*\b(acordarMotor|origemDoMotor)\b[^}]*\}\s*=\s*await\s+import\(\s*["'][^"']*motor\.server["']/;
    expect(ondeAparece(importa, doSite)).toEqual([]);
    expect(ondeAparece(/\bAMBIENTE_SITE\b/, doSite)).toEqual([]);
    expect(ondeAparece(/\b(origemDoMotor|ehOrigemDePrevia)\b/, doSite)).toEqual([]);
  });

  it("nada do pedido vira endereço: sem origem, prévia ou window.location (o convite da Equipe segue com o domínio do site)", () => {
    // o pedido só é lido pelo convite e pelo middleware gerado (o Authorization)
    expect(ondeAparece(/\bgetRequest\(/, doSite)).toEqual([
      "src/features/plataforma/equipe/equipe.functions.ts",
      "src/integrations/supabase/auth-middleware.ts",
    ]);
    expect(ondeAparece(/\borigemDoPedido\b/, doSite)).toEqual([
      "src/features/plataforma/equipe/equipe.functions.ts",
    ]);
    expect(
      ondeAparece(/\b(origemDaUrlDoPedido|pedidoDaPrevia|naPrevia|enderecoPublicado)\b/, doSite),
    ).toEqual([]);
    expect(ondeAparece(/window\.location\??\.origin/, doSite)).toEqual([]);
    expect(ondeAparece(/["'`]url_de_previa["'`]|endereco_de_previa/, doSite)).toEqual([]);
  });

  it("o servidor prepara e registra pelo adaptador do site, com o ref do .env", () => {
    const servidor = codigo.find((a) => a.p === "src/server.ts")?.texto ?? "";
    expect(servidor).toMatch(
      /import\(\s*["']\.\/features\/mensageria\/motor-site\.server["']\s*\)/,
    );
    expect(servidor).toMatch(/\bgarantirMotorDoSite\(\)/);
    const adaptador =
      codigo.find((a) => a.p === "src/features/mensageria/motor-site.server.ts")?.texto ?? "";
    expect(adaptador).toMatch(/\brefDoSite\(\)/);
    expect(adaptador).toMatch(/\bgarantirEnderecoEdge\(ref\)/);
    expect(adaptador).toMatch(/tocarMotor\(\{ via: "edge", ref \}/);
  });

  it("os toques do site (tela, pedirEnvio, salvar conexão, saída) passam pelo adaptador", () => {
    expect(ondeAparece(/\btocarMotorDoSite\(/, doSite)).toEqual([
      "src/features/mensageria/configuracao.functions.ts",
      "src/features/mensageria/configuracao/saida.server.ts",
      "src/features/mensageria/motor-site.server.ts",
      // o salvar da Evolution retomada em outra aba (spec-qr-whatsapp, seção 9), como o salvarConexao
      "src/features/mensageria/qr.functions.ts",
      "src/features/plataforma/dados/servidor.server.ts",
    ]);
  });

  it("as três rotas antigas passam o destino da edge (ambienteDoSite) aos handlers, sem fallback", () => {
    const rotas = [
      "src/routes/api/public/whatsapp/$gateway/$conexao.ts",
      "src/routes/api/public/ligacoes/$conexao/$acao.ts",
      "src/routes/api/public/cron/mensageria.ts",
    ];
    for (const r of rotas) {
      const texto = codigo.find((a) => a.p === r)?.texto ?? "";
      expect(texto, r).toMatch(/\bambienteDoSite\(\)/);
      expect(texto, r).toMatch(/if \(!ambiente\) return semAmbienteDoSite\(\);/);
      expect(texto, r).not.toMatch(/AMBIENTE_SITE/);
    }
  });

  it("o ambiente da edge (o ref do SUPABASE_URL) só nasce em src/edge", () => {
    expect(ondeAparece(/\bambienteDaEdge\b/).every((p) => p.startsWith("src/edge/"))).toBe(true);
    expect(ondeAparece(/\brefDaUrlDoProjeto\(/)).toEqual([
      "src/edge/comum.server.ts",
      "src/features/mensageria/nucleo/endereco-edge.ts",
    ]);
  });

  it("nada fora de src/edge importa src/edge", () => {
    const importam = codigo
      .filter((a) => !a.p.startsWith("src/edge/"))
      .filter(
        (a) =>
          /from\s+["'](@\/edge|[./]+\/edge)\//.test(a.texto) ||
          /import\(\s*["']@\/edge\//.test(a.texto),
      )
      .map((a) => a.p);
    expect(importam).toEqual([]);
  });
});
