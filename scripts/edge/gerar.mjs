// Gera os pacotes das funções da Ciranda na edge (spec, §6.1) a partir de
// src/edge, com o esbuild fixo do lock (bun.lock):
//   npm run edge:gerar   escreve supabase/functions/nina-{whatsapp,worker,ligacoes}/{index.ts,pacote.js}
//                        e o manifesto src/edge/pacotes.json, e apaga o que sobrar nessas pastas;
//   npm run edge:check   gera em memória e confere, sem escrever, que os arquivos versionados são
//                        esses, byte a byte (falta, sobra ou pacote velho: sai com 1).
// Opções: --raiz <pasta> (a fonte; padrão, a raiz do repositório) e --saida <pasta> (onde ficam os
// gerados; padrão, a raiz). O deploy é do agente do Lovable, com os bytes do repositório: nada aqui
// roda no build do site nem no deploy.
// Determinístico: sem data, sem caminho absoluto, sem sourcemap e sem nada do .env (ref, chave) ou
// de segredo. O pacote leva o marcador da versão (src/edge/versao.ts), trocado pelo sha256 do
// próprio pacote com o marcador no lugar (sem circularidade); o manifesto guarda essa versão e o
// sha256 dos bytes finais.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build, version as versaoDoEsbuild } from "esbuild";

export const VERSAO_ESBUILD = "0.25.12";
/** O marcador de src/edge/versao.ts (o teste pacotes.test.ts confere que é o mesmo). */
export const MARCADOR = "@@NINA_EDGE_VERSAO@@";
/** As três funções, em lista explícita: o nome no Supabase e a entrada em src/edge. */
export const FUNCOES = [
  { nome: "nina-ligacoes", entrada: "src/edge/ligacoes.server.ts" },
  { nome: "nina-whatsapp", entrada: "src/edge/whatsapp.server.ts" },
  { nome: "nina-worker", entrada: "src/edge/worker.server.ts" },
];
/** O banner provado em 26/11: o process do Node para o código que lê process.env. */
export const BANNER =
  'import __processo from "node:process"; if (!globalThis.process) globalThis.process = __processo;';
export const INDEX = 'import { tratar } from "./pacote.js";\nDeno.serve(tratar);\n';
export const PASTA_FUNCOES = "supabase/functions";
export const MANIFESTO = "src/edge/pacotes.json";
const ARQUIVOS_DA_FUNCAO = ["index.ts", "pacote.js"];

/** O que nunca entra num pacote da edge (o caminho no metafile). */
const PROIBIDOS = [
  [/\.tsx$/, "componente React (.tsx)"],
  [/(^|\/)src\/routes\//, "rota do TanStack"],
  [/(^|\/)src\/components\//, "componente de tela"],
  [/(^|\/)src\/design-system\//, "design system"],
  [/(^|\/)src\/(server|start|router)\.tsx?$/, "entrada do site"],
  [/routeTree\.gen/, "árvore de rotas"],
  [/(^|\/)src\/integrations\/supabase\/(client|auth-middleware)\.ts$/, "cliente do navegador"],
  [
    /node_modules\/(@tanstack|react|react-dom|scheduler|pdfjs-dist|h3|nitro|srvx|vite)\//,
    "UI, SSR/TanStack ou pdf.js",
  ],
  [/\.(test|spec)\.[cm]?[jt]sx?$/, "teste"],
  [/(^|\/)(src\/test|__testes__|__mocks__|mocks?)\//, "teste ou dublê"],
];

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Os valores do .env da fonte (o ref, a URL, a chave publishable): nenhum pode entrar no pacote. */
function valoresDoEnv(raiz) {
  const arquivo = join(raiz, ".env");
  if (!existsSync(arquivo)) return [];
  return readFileSync(arquivo, "utf8")
    .split(/\r?\n/)
    .map((linha) => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/.exec(linha)?.[1] ?? "")
    .map((v) => v.trim().replace(/^(["'])(.*)\1$/, "$2"))
    .filter((v) => v.length >= 8);
}

/** Gera em memória os arquivos de uma função e o que entrou nela. Lança se algo proibido entrou. */
async function gerarFuncao(raiz, funcao, proibidosNoTexto) {
  const resultado = await build({
    absWorkingDir: raiz,
    entryPoints: [funcao.entrada],
    outfile: `${PASTA_FUNCOES}/${funcao.nome}/pacote.js`,
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: true,
    legalComments: "eof",
    sourcemap: false,
    external: ["node:*"],
    tsconfig: "tsconfig.json",
    banner: { js: BANNER },
    logLevel: "silent",
  });
  for (const aviso of resultado.warnings) {
    console.warn(`aviso do esbuild em ${funcao.nome}: ${aviso.text}`);
  }
  const entradas = Object.keys(resultado.metafile.inputs).sort();
  const proibidas = [];
  for (const entrada of entradas) {
    for (const [re, motivo] of PROIBIDOS) {
      if (re.test(entrada)) proibidas.push(`${entrada} (${motivo})`);
    }
  }
  if (proibidas.length > 0) {
    throw new Error(
      `${funcao.nome}: entrou no pacote o que não pode:\n  ${proibidas.join("\n  ")}`,
    );
  }
  // os módulos nativos que o pacote importa: os do código e o node:process do banner
  const saida = Object.values(resultado.metafile.outputs)[0];
  const externos = saida.imports.filter((i) => i.external).map((i) => i.path);
  const nativos = [...new Set([...externos, "node:process"])].sort();
  if (nativos.some((n) => !n.startsWith("node:"))) {
    throw new Error(`${funcao.nome}: import externo fora de node:* (${nativos.join(", ")})`);
  }

  const previo = Buffer.from(resultado.outputFiles[0].contents);
  const texto = previo.toString("utf8");
  const vezes = texto.split(MARCADOR).length - 1;
  if (vezes !== 1) {
    throw new Error(`${funcao.nome}: o marcador da versão aparece ${vezes} vezes (esperado: 1)`);
  }
  const versao = sha256(previo);
  const pacote = Buffer.from(texto.replace(MARCADOR, versao), "utf8");
  const final = pacote.toString("utf8");
  for (const proibido of proibidosNoTexto) {
    if (final.includes(proibido.valor)) {
      throw new Error(`${funcao.nome}: o pacote contém ${proibido.nome}`);
    }
  }
  const index = Buffer.from(INDEX, "utf8");
  return {
    nome: funcao.nome,
    versao,
    arquivos: { "index.ts": index, "pacote.js": pacote },
    nativos,
    entradas,
  };
}

/** Gera em memória tudo o que vai para o repositório: caminho relativo → bytes, e o resumo. */
export async function gerarTudo(raiz) {
  if (versaoDoEsbuild !== VERSAO_ESBUILD) {
    throw new Error(
      `esbuild ${versaoDoEsbuild}; o gerador pede ${VERSAO_ESBUILD} (rode bun install --frozen-lockfile)`,
    );
  }
  const raizAbsoluta = resolve(raiz);
  const proibidosNoTexto = [
    { nome: "o caminho da fonte", valor: raizAbsoluta },
    { nome: "a pasta do usuário", valor: homedir() },
    ...valoresDoEnv(raizAbsoluta).map((valor) => ({ nome: "um valor do .env", valor })),
  ].filter((p) => p.valor.length > 1);
  const funcoes = [];
  for (const funcao of FUNCOES)
    funcoes.push(await gerarFuncao(raizAbsoluta, funcao, proibidosNoTexto));

  const arquivos = new Map();
  const manifesto = {
    aviso: "Gerado por npm run edge:gerar (scripts/edge/gerar.mjs). Não edite à mão.",
    esbuild: VERSAO_ESBUILD,
    funcoes: {},
  };
  for (const f of funcoes) {
    const registro = { versao: f.versao };
    for (const nome of ARQUIVOS_DA_FUNCAO) {
      const bytes = f.arquivos[nome];
      arquivos.set(`${PASTA_FUNCOES}/${f.nome}/${nome}`, bytes);
      registro[nome] = { bytes: bytes.length, sha256: sha256(bytes) };
    }
    registro.nativos = f.nativos;
    manifesto.funcoes[f.nome] = registro;
  }
  arquivos.set(MANIFESTO, Buffer.from(`${JSON.stringify(manifesto, null, 2)}\n`, "utf8"));
  return { arquivos, funcoes, manifesto };
}

/** O que há em supabase/functions além dos arquivos gerados (relativo à saída). */
function sobrando(saida, esperados) {
  const pasta = join(saida, PASTA_FUNCOES);
  if (!existsSync(pasta)) return [];
  const extras = [];
  const nomes = new Set(FUNCOES.map((f) => f.nome));
  for (const item of readdirSync(pasta).sort()) {
    const rel = `${PASTA_FUNCOES}/${item}`;
    if (!nomes.has(item) || !statSync(join(pasta, item)).isDirectory()) {
      extras.push({ rel, gerenciado: false });
      continue;
    }
    for (const dentro of readdirSync(join(pasta, item)).sort()) {
      const relDentro = `${rel}/${dentro}`;
      if (!esperados.has(relDentro)) extras.push({ rel: relDentro, gerenciado: true });
    }
  }
  return extras;
}

/** Confere a saída contra o gerado em memória. Devolve a lista de problemas (vazia = em dia). */
export function conferir(saida, arquivos) {
  const problemas = [];
  for (const [rel, bytes] of arquivos) {
    const caminho = join(saida, rel);
    if (!existsSync(caminho)) problemas.push(`faltando: ${rel}`);
    else if (!readFileSync(caminho).equals(bytes)) problemas.push(`velho: ${rel}`);
  }
  for (const extra of sobrando(saida, arquivos)) {
    problemas.push(
      extra.gerenciado
        ? `sobrando: ${extra.rel}`
        : `sobrando: ${extra.rel} (fora das três funções da Ciranda: apague à mão ou acrescente em scripts/edge/gerar.mjs)`,
    );
  }
  return problemas;
}

/** Escreve os gerados na saída e apaga o que sobra dentro das pastas das três funções. */
export function escrever(saida, arquivos) {
  for (const [rel, bytes] of arquivos) {
    const caminho = join(saida, rel);
    mkdirSync(dirname(caminho), { recursive: true });
    if (!existsSync(caminho) || !readFileSync(caminho).equals(bytes)) writeFileSync(caminho, bytes);
  }
  for (const extra of sobrando(saida, arquivos)) {
    if (extra.gerenciado) rmSync(join(saida, extra.rel), { recursive: true, force: true });
  }
}

function argumento(args, nome) {
  const i = args.indexOf(nome);
  if (i === -1) return undefined;
  const valor = args[i + 1];
  if (!valor || valor.startsWith("--")) throw new Error(`${nome} pede uma pasta`);
  return valor;
}

function kb(n) {
  return `${(n / 1024).toFixed(1)} KB`;
}

async function principal(args) {
  const raizDoRepo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const raiz = resolve(argumento(args, "--raiz") ?? raizDoRepo);
  const saida = resolve(argumento(args, "--saida") ?? raiz);
  const { arquivos, funcoes } = await gerarTudo(raiz);
  if (args.includes("--check")) {
    const problemas = conferir(saida, arquivos);
    if (problemas.length > 0) {
      console.error(
        `Os pacotes da edge não batem com a fonte:\n  ${problemas.join("\n  ")}\n` +
          "Rode npm run edge:gerar e versione supabase/functions/nina-* e src/edge/pacotes.json.",
      );
      return 1;
    }
    console.log(
      `edge:check ok: ${funcoes.map((f) => `${f.nome} ${f.versao.slice(0, 12)}`).join(", ")}`,
    );
    return 0;
  }
  escrever(saida, arquivos);
  for (const f of funcoes) {
    const deSrc = f.entradas.filter((e) => e.startsWith("src/")).length;
    const pacotes = new Set(
      f.entradas.map((e) => /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(e)?.[1]).filter(Boolean),
    );
    console.log(
      `${f.nome}: ${kb(f.arquivos["pacote.js"].length)}, versão ${f.versao.slice(0, 12)}, ` +
        `${deSrc} módulos de src, pacotes [${[...pacotes].sort().join(", ")}], ` +
        `nativos [${f.nativos.join(", ")}]`,
    );
    if (args.includes("--entradas")) for (const e of f.entradas) console.log(`  ${e}`);
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2)).then(
    (codigo) => process.exit(codigo),
    (erro) => {
      console.error(erro instanceof Error ? erro.message : String(erro));
      process.exit(1);
    },
  );
}
