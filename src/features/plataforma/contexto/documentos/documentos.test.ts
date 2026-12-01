// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { acoesContexto, lerContexto, reiniciarContexto } from "../loja";
import { juntarMudancas, resumoDaVersao, versaoAtual } from "../regras";
import { lerDocumento, type LerPdf } from "./ler";
import {
  cabeNaVersao,
  estimarTokens,
  MAX_BYTES_DOCUMENTO,
  MAX_DOCUMENTOS,
  MAX_TOKENS_DOCUMENTO,
  mimeDoNome,
  textoDaFalha,
  textoDaRecusaDoServidor,
  tokensTexto,
  usoTexto,
} from "./regras";

// Os documentos do Contexto, versão 2 (spec): as regras puras, a
// conferência do arquivo (com um leitor de PDF falso; o de verdade está em pdf.test.ts) e a loja
// em memória.

const arquivo = (nome: string, conteudo: BlobPart, tipo = "") =>
  new File([conteudo], nome, { type: tipo });
const pdfQueDiz =
  (texto: string): LerPdf =>
  async () =>
    texto;
const pdfQueFalha =
  (nome: string): LerPdf =>
  async () => {
    const e = new Error("falhou");
    e.name = nome;
    throw e;
  };

describe("regras", () => {
  it("o tipo vem do nome (o navegador manda o .md sem tipo)", () => {
    expect(mimeDoNome("Tabela.PDF")).toBe("application/pdf");
    // só a extensão depois de um ponto que não é o 1º caractere
    expect(mimeDoNome("pdf")).toBeNull();
    expect(mimeDoNome(".pdf")).toBeNull();
    expect(mimeDoNome("notas.md")).toBe("text/markdown");
    expect(mimeDoNome("notas.markdown")).toBe("text/markdown");
    expect(mimeDoNome("leia.txt")).toBe("text/plain");
    expect(mimeDoNome("planilha.xlsx")).toBeNull();
    expect(mimeDoNome("sem-extensao")).toBeNull();
  });

  it("a estimativa é um piso: letras ÷ 4,5 (a contagem real é do servidor)", () => {
    expect(estimarTokens(0)).toBe(0);
    expect(estimarTokens(9)).toBe(2);
    expect(estimarTokens(1_000_000)).toBe(222_223);
    // 300 mil tokens: cerca de 1,35 milhão de letras
    expect(estimarTokens(1_350_000)).toBe(MAX_TOKENS_DOCUMENTO);
  });

  it("cabe na versão: até 10 documentos", () => {
    expect(MAX_DOCUMENTOS).toBe(10);
    expect(cabeNaVersao(9)).toBeNull();
    expect(cabeNaVersao(10)).toBe("quantos");
  });

  it("as frases da tela", () => {
    expect(usoTexto(3)).toBe("3 de 10 documentos");
    expect(tokensTexto(850)).toBe("850 tokens");
    // arredonda para baixo
    expect(tokensTexto(12_999)).toBe("12 mil tokens");
    expect(textoDaFalha("tokens", "manual.pdf")).toContain("passa de 300 mil tokens");
    expect(textoDaFalha("quantos", "x.pdf")).toContain("já tem 10 documentos");
    expect(textoDaRecusaDoServidor("sem_ia", "x.pdf")).toContain("não tem uma IA configurada");
    expect(textoDaRecusaDoServidor("grande", "x.pdf")).toContain("até 300 mil tokens");
    expect(textoDaRecusaDoServidor("modelo_recusou", "x.pdf")).toContain("um modelo que leia PDF");
    expect(textoDaRecusaDoServidor("nao_sei", "x.pdf")).toBe(
      "Não deu para guardar o arquivo agora. Tente de novo.",
    );
  });
});

describe("lerDocumento", () => {
  it("TXT e Markdown: o tipo e o piso dos tokens", async () => {
    // 19 letras ÷ 4,5 = 4,2: arredonda para cima
    expect(await lerDocumento(arquivo("notas.md", "# Preços\r\n\r\nPlano A"))).toEqual({
      ok: true,
      mime: "text/markdown",
      tokens: 5,
    });
    expect(await lerDocumento(arquivo("leia.txt", "Horário: 8h às 18h"))).toMatchObject({
      ok: true,
      mime: "text/plain",
    });
  });

  it("PDF: pelo leitor de PDF; o escaneado (sem texto) entra, porque o modelo lê a imagem", async () => {
    expect(
      await lerDocumento(arquivo("tabela.pdf", "%PDF-1.4"), pdfQueDiz("Plano A: R$ 200")),
    ).toEqual({ ok: true, mime: "application/pdf", tokens: 4 });
    expect(await lerDocumento(arquivo("scan.pdf", "%PDF"), pdfQueDiz(""))).toEqual({
      ok: true,
      mime: "application/pdf",
      tokens: 0,
    });
  });

  it("recusa com o motivo: formato, tamanho, vazio, tokens, PDF com senha ou ilegível", async () => {
    expect(await lerDocumento(arquivo("planilha.xlsx", "x"))).toEqual({
      ok: false,
      falha: "formato",
    });
    const grande = arquivo("grande.txt", new Uint8Array(MAX_BYTES_DOCUMENTO + 1));
    expect(await lerDocumento(grande)).toEqual({ ok: false, falha: "grande" });
    expect(await lerDocumento(arquivo("vazio.txt", ""))).toEqual({ ok: false, falha: "vazio" });
    expect(await lerDocumento(arquivo("brancos.md", " \n\n \t"))).toEqual({
      ok: false,
      falha: "vazio",
    });
    // mais de 1,35 milhão de letras: passa de 300 mil tokens já pelo piso
    expect(
      await lerDocumento(arquivo("enorme.pdf", "%PDF"), pdfQueDiz("x".repeat(1_400_000))),
    ).toEqual({ ok: false, falha: "tokens" });
    expect(
      await lerDocumento(arquivo("cofre.pdf", "%PDF"), pdfQueFalha("PasswordException")),
    ).toEqual({ ok: false, falha: "senha" });
    expect(
      await lerDocumento(arquivo("quebrado.pdf", "%PDF"), pdfQueFalha("InvalidPDFException")),
    ).toEqual({ ok: false, falha: "ilegivel" });
  });
});

describe("a loja: documentos na versão (memória)", () => {
  const D1 = "11111111-1111-4111-8111-111111111111";
  const D2 = "22222222-2222-4222-8222-222222222222";

  beforeEach(() => reiniciarContexto());
  afterEach(() => reiniciarContexto());

  it("a 1ª versão pode nascer só de um documento", async () => {
    reiniciarContexto({ versoes: [] });
    expect(await acoesContexto("admin").trocarDocumentos([D1])).toEqual({ ok: true, versao: 1 });
    expect(versaoAtual(lerContexto()).resumo).toBe("Primeira versão, com 1 documento.");
  });

  it("trocarDocumentos cria uma versão nova, sem mexer nos campos; o resumo conta os documentos", async () => {
    const antes = versaoAtual(lerContexto());
    const acoes = acoesContexto("admin");
    expect(await acoes.trocarDocumentos([D1, D2])).toEqual({ ok: true, versao: antes.numero + 1 });
    const v = versaoAtual(lerContexto());
    expect(v.documentos).toEqual([D1, D2]);
    expect(v.campos).toEqual(antes.campos);
    expect(v.resumo).toBe("2 documentos novos.");
    expect(await acoes.trocarDocumentos([D2])).toMatchObject({ ok: true });
    expect(versaoAtual(lerContexto()).resumo).toBe("1 documento removido.");
    // a mesma lista: nada muda
    const n = versaoAtual(lerContexto()).numero;
    expect(await acoes.trocarDocumentos([D2])).toEqual({ ok: true, versao: n });
  });

  it("só o admin, só na versão atual, no máximo 10", async () => {
    expect(await acoesContexto("atendente").trocarDocumentos([D1])).toEqual({
      ok: false,
      erro: "sem_permissao",
    });
    const admin = acoesContexto("admin");
    const ids = Array.from(
      { length: 11 },
      (_, i) => `${String(i).padStart(2, "0")}111111-1111-4111-8111-111111111111`,
    );
    expect(await admin.trocarDocumentos(ids)).toEqual({ ok: false, erro: "limite_documentos" });
    const antiga = lerContexto().versoes.at(-1)!;
    admin.verVersao(antiga.id);
    expect(await admin.trocarDocumentos([D1])).toEqual({ ok: false, erro: "versao_antiga" });
  });

  it("a lista de uma versão que ficou para trás dá contexto_mudou, e o documento do outro fica", async () => {
    const admin = acoesContexto("admin");
    const base = versaoAtual(lerContexto()).id;
    // outro admin põe o D1 depois que a tela leu a versão
    await admin.trocarDocumentos([D1]);
    expect(await admin.trocarDocumentos([D2], base)).toEqual({ ok: false, erro: "contexto_mudou" });
    expect(versaoAtual(lerContexto()).documentos).toEqual([D1]);
  });

  it("junção: documentos mudados por outro admin desde a base dão contexto_mudou", () => {
    const base = { ...versaoAtual(lerContexto()), documentos: [] };
    const atual = { ...base, documentos: [D1] };
    expect(juntarMudancas(atual, base, { documentos: [D2] })).toEqual({
      ok: false,
      erro: "contexto_mudou",
    });
    // outro campo junta e mantém os documentos da atual
    const j = juntarMudancas(atual, base, { preco: "R$ 1" });
    expect(j.ok && j.novo.documentos).toEqual([D1]);
    expect(resumoDaVersao(base, { ...atual, campos: { ...atual.campos, preco: "R$ 1" } })).toBe(
      "Preço e documentos.",
    );
  });
});
