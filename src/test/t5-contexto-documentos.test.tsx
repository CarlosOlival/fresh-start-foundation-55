import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TelaContexto } from "@/features/plataforma/contexto";
import { lerDocumento } from "@/features/plataforma/contexto/documentos/ler";
import { montarVisorPdf } from "@/features/plataforma/contexto/documentos/visor-pdf";
import { reiniciarContexto } from "@/features/plataforma/contexto/loja";
import { CHAVES } from "@/features/plataforma/dados/chaves";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { relerAberto } from "@/features/plataforma/dados/tempoReal";
import {
  descreverDocumentoContexto,
  garantirBucketContexto,
} from "@/features/plataforma/dados/servidor.functions";
import {
  criarClienteFalso,
  type Consulta,
  type Resposta,
} from "@/features/plataforma/dados/testes/clienteFalso";
import type { VersaoContextoBanco } from "@/features/plataforma/dados/tipos";
import { ProvedorPapel, type Papel } from "@/features/plataforma/papel";

// Os documentos do Contexto no modo banco (spec, versão 2), com o
// cliente do Supabase falso: o botão do rodapé, a gaveta, subir (o bucket, o arquivo, a descrição
// pelo servidor e a versão nova), remover, baixar e o atendente só lendo. A conferência do arquivo
// é falsa aqui (documentos.test.ts testa a de verdade), e o servidor também.

vi.mock("@/components/nina/VooNina", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/nina/VooNina")>();
  return {
    ...real,
    useVooNina: () => ({
      ativo: false,
      pousar: vi.fn(),
      voar: vi.fn(() => Promise.resolve()),
      mudarEstado: vi.fn(),
      legenda: vi.fn(),
      soltar: vi.fn(),
    }),
    movimentoReduzido: () => true,
  };
});
vi.mock("@/features/plataforma/dados/servidor.functions", () => ({
  garantirBucketContexto: vi.fn(async () => ({ ok: true })),
  descreverDocumentoContexto: vi.fn(),
}));
vi.mock("@/features/plataforma/contexto/documentos/ler", () => ({ lerDocumento: vi.fn() }));
// a miniatura e o visor do PDF usam canvas e o pdf.js de verdade: aqui são falsos
vi.mock("@/features/plataforma/contexto/documentos/miniatura", () => ({
  miniaturaDoPdf: vi.fn(async () => "data:image/jpeg;base64,/9j/AAAA"),
}));
/** O que o visor de PDF falso recebe (os avisos que o pdf.js daria). */
type AvisosVisor = {
  aoMudarPagina: (a: number, t: number) => void;
  aoPronto: () => void;
  aoErro: () => void;
};
const abrirPdfFalso = async (p: AvisosVisor) => {
  p.aoMudarPagina(1, 3);
  p.aoPronto();
  return { mais: vi.fn(), menos: vi.fn(), ajustar: vi.fn(), destruir: vi.fn() };
};
vi.mock("@/features/plataforma/contexto/documentos/visor-pdf", () => ({
  montarVisorPdf: vi.fn(),
}));

const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EU = "mb-eu";
const D1 = "11111111-1111-4111-8111-111111111111";
const membro = (papel: Papel) => ({
  id: EU,
  nome: "Davi",
  email: "davi@teste.com",
  papel,
  ativo: true,
  user_id: UID,
  criado_em: "2026-10-01T12:00:00.000Z",
  vistos: {},
});

const LINHA: VersaoContextoBanco = {
  id: 16,
  numero: 6,
  empresa_oferta: "Padaria do bairro",
  cliente_ideal: "",
  preco: "Pão a R$ 1",
  diferenciais: "",
  objecoes: "",
  quando_passar_humano: "",
  tom_voz: "Próximo",
  horario: "",
  itens: [],
  documentos: [D1],
  origem: "edicao",
  criado_por: EU,
  criado_em: "2026-11-01T10:00:00-03:00",
  restaurada_de: null,
};
const DOC = {
  id: D1,
  nome: "tabela.pdf",
  mime: "application/pdf",
  tamanho: 3_355_443,
  descricao: "Tabela de preços dos planos A e B, com valores e condições.",
  tokens: 12_480,
  miniatura: null,
  criado_por: EU,
  criado_em: "2026-11-01T10:00:00-03:00",
};

function montar(
  papel: Papel = "admin",
  opcoes: {
    erroDocumentos?: boolean;
    /** A versão atual que o banco devolve (padrão: LINHA). */
    linha?: () => VersaoContextoBanco;
    /** O upload responde por aqui (padrão: sucesso). */
    upload?: () => Promise<Resposta>;
    /** Os documentos da versão (padrão: [DOC]). */
    documentos?: Record<string, unknown>[];
    /** O download do arquivo para o visor (padrão: um Blob vazio). */
    baixar?: (caminho: string) => Resposta;
  } = {},
) {
  const atual = opcoes.linha ?? (() => LINHA);
  const responder = (c: Consulta): Resposta | undefined => {
    if (c.tabela === "membros")
      return c.unica
        ? { data: membro(papel), error: null }
        : { data: [membro(papel)], error: null };
    if (c.tabela === "contexto_documentos")
      return opcoes.erroDocumentos
        ? { data: null, error: { code: "42501", message: "permission denied" } }
        : { data: opcoes.documentos ?? [DOC], error: null };
    if (c.tabela !== "contexto_versoes") return undefined;
    if (c.unica) return { data: atual(), error: null };
    return { data: [atual()], error: null };
  };
  const f = criarClienteFalso({
    uid: UID,
    consulta: responder,
    ...(opcoes.upload ? { upload: opcoes.upload } : {}),
    ...(opcoes.baixar ? { baixar: opcoes.baixar } : {}),
    rpc: (nome) => {
      if (nome === "contexto_salvar") return { data: { id: 17, numero: 7 }, error: null };
      return undefined;
    },
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(CHAVES.eu, membro(papel));
  render(
    <QueryClientProvider client={qc}>
      <ProvedorDados fonte="banco" cliente={f.cliente}>
        <ProvedorPapel inicial={papel}>
          <TelaContexto />
        </ProvedorPapel>
      </ProvedorDados>
    </QueryClientProvider>,
  );
  return Object.assign(f, { qc });
}

async function abrirGaveta() {
  fireEvent.click(await screen.findByRole("button", { name: "Documentos (1)" }));
  const gaveta = await screen.findByRole("dialog", { name: "Documentos do Contexto" });
  await within(gaveta).findByText("tabela.pdf");
  return gaveta;
}

beforeEach(() => {
  reiniciarContexto({ jaEntrou: true });
  vi.mocked(montarVisorPdf).mockReset();
  vi.mocked(montarVisorPdf).mockImplementation(abrirPdfFalso as never);
  vi.mocked(lerDocumento).mockReset();
  vi.mocked(garantirBucketContexto).mockClear();
  vi.mocked(descreverDocumentoContexto).mockReset();
  // o servidor registra o documento com a descrição que o modelo escreveu
  vi.mocked(descreverDocumentoContexto).mockImplementation((async ({
    data,
  }: {
    data: { documentoId: string; nome: string };
  }) => ({
    ok: true,
    documento: { ...DOC, id: data.documentoId, nome: data.nome },
  })) as never);
});

afterEach(() => {
  cleanup();
  reiniciarContexto();
});

describe("documentos do Contexto (modo banco)", () => {
  it("o rodapé mostra quantos; a gaveta lista o documento, os tokens e a descrição", async () => {
    montar();
    const gaveta = await abrirGaveta();
    expect(within(gaveta).getByText(/PDF · 3,2 MB · 12 mil tokens/)).toBeInTheDocument();
    expect(
      within(gaveta).getByText("Tabela de preços dos planos A e B, com valores e condições."),
    ).toBeInTheDocument();
    expect(within(gaveta).queryByRole("button", { name: "Ver o que a Ciranda leu" })).toBeNull();
    expect(within(gaveta).getByText("1 de 10")).toBeInTheDocument();
  });

  it("subir: garante o bucket, sobe o arquivo com o id, pede a descrição ao servidor e põe o id no fim da versão", async () => {
    vi.mocked(lerDocumento).mockResolvedValue({ ok: true, mime: "text/markdown", tokens: 6 });
    const f = montar();
    const gaveta = await abrirGaveta();
    const entrada = gaveta.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      fireEvent.change(entrada, {
        // o navegador costuma mandar o .md sem tipo
        target: { files: [new File(["# Horário\n\n8h às 18h."], "horario.md", { type: "" })] },
      });
    });
    await within(gaveta).findByText("A Ciranda já consulta horario.md (versão 7).");
    expect(garantirBucketContexto).toHaveBeenCalledTimes(1);
    expect(f.uploads).toHaveLength(1);
    const up = f.uploads[0]!;
    expect(up.bucket).toBe("contexto");
    expect(up.caminho).toMatch(/^[0-9a-f-]{36}$/);
    // o tipo vai no próprio Blob: com um Blob, o storage-js ignora o contentType (1ª revisão do conselho)
    expect(up.arquivo).toBeInstanceOf(Blob);
    expect((up.arquivo as Blob).type).toBe("text/markdown");
    // o registro é do servidor, que chama o modelo da Ciranda; a tela não grava contexto_documentos
    expect(descreverDocumentoContexto).toHaveBeenCalledWith({
      data: { documentoId: up.caminho, nome: "horario.md" },
    });
    expect(f.rpcs.some((r) => r.nome === "contexto_documento_registrar")).toBe(false);
    const salvar = f.rpcs.find((r) => r.nome === "contexto_salvar")!;
    expect(salvar.args).toEqual({ p_base: 16, p_mudancas: { documentos: [D1, up.caminho] } });
  });

  it("a rede cai no pedido da descrição: repete uma vez, com o mesmo id", async () => {
    vi.mocked(lerDocumento).mockResolvedValue({ ok: true, mime: "text/plain", tokens: 3 });
    const padrao = vi.mocked(descreverDocumentoContexto).getMockImplementation()!;
    vi.mocked(descreverDocumentoContexto)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementationOnce(padrao);
    const f = montar();
    const gaveta = await abrirGaveta();
    await act(async () => {
      fireEvent.change(gaveta.querySelector('input[type="file"]')!, {
        target: { files: [new File(["Horário: 8h."], "horario.txt", { type: "text/plain" })] },
      });
    });
    await within(gaveta).findByText("A Ciranda já consulta horario.txt (versão 7).");
    const chamadas = vi.mocked(descreverDocumentoContexto).mock.calls;
    expect(chamadas).toHaveLength(2);
    expect(chamadas[0]![0]).toEqual(chamadas[1]![0]);
    expect(f.uploads).toHaveLength(1);
  });

  it("subir recusado na conferência: o motivo, e nada vai ao banco nem ao servidor", async () => {
    vi.mocked(lerDocumento).mockResolvedValue({ ok: false, falha: "senha" });
    const f = montar();
    const gaveta = await abrirGaveta();
    await act(async () => {
      fireEvent.change(gaveta.querySelector('input[type="file"]')!, {
        target: { files: [new File(["%PDF"], "cofre.pdf")] },
      });
    });
    await within(gaveta).findByText("cofre.pdf tem senha. Tire a senha e suba de novo.");
    expect(f.uploads).toHaveLength(0);
    expect(descreverDocumentoContexto).not.toHaveBeenCalled();
    expect(f.rpcs.filter((r) => r.nome.startsWith("contexto_"))).toHaveLength(0);
  });

  it("subir recusado pelo servidor (o modelo não aceita o tamanho): o motivo, e a versão não muda", async () => {
    vi.mocked(lerDocumento).mockResolvedValue({
      ok: true,
      mime: "application/pdf",
      tokens: 90_000,
    });
    vi.mocked(descreverDocumentoContexto).mockResolvedValue({
      ok: false,
      erro: "falha",
      mensagem: "grande",
    } as never);
    const f = montar();
    const gaveta = await abrirGaveta();
    await act(async () => {
      fireEvent.change(gaveta.querySelector('input[type="file"]')!, {
        target: { files: [new File(["%PDF"], "manual.pdf")] },
      });
    });
    await within(gaveta).findByText(/manual\.pdf passa do tamanho que a IA da Ciranda aceita/);
    expect(f.uploads).toHaveLength(1);
    expect(f.rpcs.some((r) => r.nome === "contexto_salvar")).toBe(false);
  });

  it("remover: pede confirmação e grava a versão sem o documento", async () => {
    const f = montar();
    const gaveta = await abrirGaveta();
    fireEvent.click(within(gaveta).getByRole("button", { name: "Remover tabela.pdf" }));
    const confirma = within(gaveta).getByRole("group", { name: "Remover tabela.pdf" });
    expect(confirma).toHaveTextContent("Ele continua nas versões antigas.");
    await act(async () => {
      fireEvent.click(within(confirma).getByRole("button", { name: "Remover" }));
    });
    await within(gaveta).findByText(/tabela\.pdf saiu do Contexto \(versão 7\)/);
    expect(f.rpcs.find((r) => r.nome === "contexto_salvar")?.args).toEqual({
      p_base: 16,
      p_mudancas: { documentos: [] },
    });
  });

  it("atendente: vê e baixa (com o nome original), sem subir nem remover", async () => {
    const f = montar("atendente");
    const gaveta = await abrirGaveta();
    expect(within(gaveta).queryByRole("button", { name: /escolha no computador/ })).toBeNull();
    expect(within(gaveta).queryByRole("button", { name: "Remover tabela.pdf" })).toBeNull();
    const clique = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await act(async () => {
        fireEvent.click(within(gaveta).getByRole("button", { name: "Baixar tabela.pdf" }));
      });
      await waitFor(() => expect(clique).toHaveBeenCalledTimes(1));
    } finally {
      clique.mockRestore();
    }
    expect(f.assinaturas).toEqual([
      { caminhos: [D1], validade: 60, opcoes: { download: "tabela.pdf" } },
    ]);
  });

  it("sem a lista (erro ao ler), não sobe: não dá para conferir os limites", async () => {
    montar("admin", { erroDocumentos: true });
    fireEvent.click(await screen.findByRole("button", { name: "Documentos (1)" }));
    const gaveta = await screen.findByRole("dialog", { name: "Documentos do Contexto" });
    await within(gaveta).findByText("Não deu para carregar os documentos");
    expect(within(gaveta).getByRole("button", { name: "escolha no computador" })).toBeDisabled();
  });

  it("Esc com a seção aberta e o foco fora: fecha a gaveta, e a seção fica", async () => {
    montar();
    fireEvent.click(await screen.findByRole("button", { name: "Documentos (1)" }));
    await screen.findByRole("dialog", { name: "Documentos do Contexto" });
    // a seção aberta por baixo (o clique no disco, como na tela)
    await act(async () => {
      fireEvent.click(document.querySelector("[data-grupo='oferta']")!);
    });
    expect(document.querySelector("#ctx-secao")).not.toBeNull();
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "Escape" });
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Documentos do Contexto" })).toBeNull(),
    );
    expect(document.querySelector("#ctx-secao")).not.toBeNull();
  });

  it("subir grava com a versão do clique, mesmo se a versão mudar enquanto o arquivo sobe", async () => {
    vi.mocked(lerDocumento).mockResolvedValue({ ok: true, mime: "text/plain", tokens: 3 });
    let linha = LINHA;
    let qc: QueryClient | null = null;
    const f = montar("admin", {
      linha: () => linha,
      // outro admin grava a versão 7 (id 17) enquanto o arquivo sobe, e a tela relê
      upload: async () => {
        linha = {
          ...LINHA,
          id: 17,
          numero: 7,
          documentos: [D1, "22222222-2222-4222-8222-222222222222"],
        };
        await qc!.refetchQueries({ queryKey: CHAVES.contexto });
        // a tela já mostra a versão 7 antes de o upload terminar
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Documentos (2)" })).toBeInTheDocument(),
        );
        return { data: { path: "ok" }, error: null };
      },
    });
    qc = f.qc;
    const gaveta = await abrirGaveta();
    // fora do act: a tela precisa renderizar de novo no meio do upload, como no navegador
    fireEvent.change(gaveta.querySelector('input[type="file"]')!, {
      target: { files: [new File(["Horário: 8h."], "horario.txt", { type: "text/plain" })] },
    });
    await waitFor(() => expect(f.rpcs.some((r) => r.nome === "contexto_salvar")).toBe(true));
    // a lista e a base do clique (a versão 16): o banco devolve contexto_mudou em vez de apagar o documento do outro
    const salvar = f.rpcs.find((r) => r.nome === "contexto_salvar")!;
    expect(salvar.args["p_base"]).toBe(16);
    expect((salvar.args["p_mudancas"] as { documentos: string[] }).documentos).toEqual([
      D1,
      f.uploads[0]!.caminho,
    ]);
  });

  it("clicar no documento abre o visor: o PDF pelo pdf.js, com a página e o total, e Baixar", async () => {
    // o Blob do jsdom não tem arrayBuffer(): um objeto com o mesmo método
    const f = montar("admin", {
      baixar: () => ({ data: { arrayBuffer: async () => new ArrayBuffer(4) }, error: null }),
    });
    const gaveta = await abrirGaveta();
    fireEvent.click(within(gaveta).getByRole("button", { name: "Ver tabela.pdf" }));
    const visor = await screen.findByRole("dialog", { name: "Ver tabela.pdf" });
    await within(visor).findByText(/página 1 de 3/);
    expect(within(visor).getByRole("button", { name: "Baixar tabela.pdf" })).toBeInTheDocument();
    expect(within(visor).getByRole("button", { name: "Ajustar à largura" })).toBeInTheDocument();
    // o arquivo veio pelo download do Storage, sob RLS (sem link assinado)
    expect(f.downloads).toEqual([{ bucket: "contexto", caminho: D1 }]);
    expect(f.assinaturas).toEqual([]);
  });

  it("o arquivo aberto no visor não é baixado de novo quando o tempo real ou a volta à aba releem tudo", async () => {
    const f = montar("admin", {
      baixar: () => ({ data: { arrayBuffer: async () => new ArrayBuffer(4) }, error: null }),
    });
    const gaveta = await abrirGaveta();
    fireEvent.click(within(gaveta).getByRole("button", { name: "Ver tabela.pdf" }));
    const visor = await screen.findByRole("dialog", { name: "Ver tabela.pdf" });
    await within(visor).findByText(/página 1 de 3/);
    const antes = f.consultas.length;
    await act(async () => {
      relerAberto(f.qc); // a janela voltou ao foco, ou o canal do tempo real voltou
      await f.qc.invalidateQueries({ queryKey: CHAVES.contexto }); // o Contexto mudou no banco
    });
    // o resto do Contexto foi relido de verdade; só o arquivo, que nunca muda, não
    await waitFor(() => expect(f.consultas.length).toBeGreaterThan(antes));
    expect(f.downloads).toHaveLength(1);
    expect(vi.mocked(montarVisorPdf)).toHaveBeenCalledTimes(1);
  });

  it("o visor mostra o carregando até a 1ª página aparecer", async () => {
    let avisos: AvisosVisor | null = null;
    vi.mocked(montarVisorPdf).mockImplementation((async (p: AvisosVisor) => {
      avisos = p;
      return { mais: vi.fn(), menos: vi.fn(), ajustar: vi.fn(), destruir: vi.fn() };
    }) as never);
    montar("admin", {
      baixar: () => ({ data: { arrayBuffer: async () => new ArrayBuffer(4) }, error: null }),
    });
    const gaveta = await abrirGaveta();
    fireEvent.click(within(gaveta).getByRole("button", { name: "Ver tabela.pdf" }));
    const visor = await screen.findByRole("dialog", { name: "Ver tabela.pdf" });
    await waitFor(() => expect(avisos).not.toBeNull());
    expect(within(visor).getByRole("status", { name: "Abrindo tabela.pdf" })).toBeInTheDocument();
    // as páginas, por baixo do carregando, ficam fora do alcance do teclado e do leitor de tela
    const paginas = visor.querySelector('[aria-label="Páginas de tabela.pdf"]')!;
    expect(paginas).toHaveAttribute("inert");
    act(() => avisos!.aoPronto());
    expect(within(visor).queryByRole("status", { name: "Abrindo tabela.pdf" })).toBeNull();
    expect(paginas).not.toHaveAttribute("inert");
  });

  it("se o PDF não monta, o visor mostra o erro, e Tentar de novo abre do zero", async () => {
    let avisos: AvisosVisor | null = null;
    vi.mocked(montarVisorPdf).mockImplementation((async (p: AvisosVisor) => {
      avisos = p;
      return { mais: vi.fn(), menos: vi.fn(), ajustar: vi.fn(), destruir: vi.fn() };
    }) as never);
    montar("admin", {
      baixar: () => ({ data: { arrayBuffer: async () => new ArrayBuffer(4) }, error: null }),
    });
    const gaveta = await abrirGaveta();
    fireEvent.click(within(gaveta).getByRole("button", { name: "Ver tabela.pdf" }));
    const visor = await screen.findByRole("dialog", { name: "Ver tabela.pdf" });
    await waitFor(() => expect(avisos).not.toBeNull());
    act(() => avisos!.aoErro());
    expect(
      within(visor).getByText("Não deu para mostrar tabela.pdf. Tente de novo ou baixe o arquivo."),
    ).toBeInTheDocument();
    expect(visor.querySelector('[aria-label="Páginas de tabela.pdf"]')).toHaveAttribute("inert");
    expect(within(visor).queryByRole("status", { name: "Abrindo tabela.pdf" })).toBeNull();
    fireEvent.click(within(visor).getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(vi.mocked(montarVisorPdf)).toHaveBeenCalledTimes(2));
    expect(within(visor).getByRole("status", { name: "Abrindo tabela.pdf" })).toBeInTheDocument();
  });

  it("sem documentos, a gaveta mostra 0 de 10 e a área de subir", async () => {
    montar("admin", { linha: () => ({ ...LINHA, documentos: [] }), documentos: [] });
    fireEvent.click(await screen.findByRole("button", { name: "Documentos" }));
    const gaveta = await screen.findByRole("dialog", { name: "Documentos do Contexto" });
    expect(await within(gaveta).findByText("0 de 10")).toBeInTheDocument();
    expect(within(gaveta).getByRole("button", { name: "escolha no computador" })).toBeEnabled();
  });

  it("o Markdown abre formatado, sem HTML cru", async () => {
    const MD = {
      ...DOC,
      id: "33333333-3333-4333-8333-333333333333",
      nome: "faq.md",
      mime: "text/markdown",
    };
    montar("admin", {
      linha: () => ({ ...LINHA, documentos: [MD.id] }),
      documentos: [MD],
      // o Blob do jsdom não tem text(): um objeto com o mesmo método
      baixar: () => ({
        data: { text: async () => "# Perguntas\n\n**Prazo:** 7 dias\n\n<script>x</script>" },
        error: null,
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Documentos (1)" }));
    const gaveta = await screen.findByRole("dialog", { name: "Documentos do Contexto" });
    fireEvent.click(await within(gaveta).findByRole("button", { name: "Ver faq.md" }));
    const visor = await screen.findByRole("dialog", { name: "Ver faq.md" });
    expect(await within(visor).findByRole("heading", { name: "Perguntas" })).toBeInTheDocument();
    expect(within(visor).getByText("Prazo:").tagName).toBe("STRONG");
    expect(visor.querySelector("script")).toBeNull();
  });

  it("subir um PDF manda a miniatura da 1ª página junto com o pedido da descrição", async () => {
    vi.mocked(lerDocumento).mockResolvedValue({ ok: true, mime: "application/pdf", tokens: 900 });
    montar();
    const gaveta = await abrirGaveta();
    await act(async () => {
      fireEvent.change(gaveta.querySelector('input[type="file"]')!, {
        target: { files: [new File(["%PDF"], "catalogo.pdf", { type: "application/pdf" })] },
      });
    });
    await within(gaveta).findByText("A Ciranda já consulta catalogo.pdf (versão 7).");
    expect(vi.mocked(descreverDocumentoContexto).mock.calls[0]![0]).toMatchObject({
      data: { nome: "catalogo.pdf", miniatura: "data:image/jpeg;base64,/9j/AAAA" },
    });
  });

  it("Remover no visor fecha o visor e pede a confirmação na lista", async () => {
    montar();
    const gaveta = await abrirGaveta();
    fireEvent.click(within(gaveta).getByRole("button", { name: "Ver tabela.pdf" }));
    const visor = await screen.findByRole("dialog", { name: "Ver tabela.pdf" });
    fireEvent.click(within(visor).getByRole("button", { name: "Remover tabela.pdf" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Ver tabela.pdf" })).toBeNull(),
    );
    expect(within(gaveta).getByRole("group", { name: "Remover tabela.pdf" })).toHaveTextContent(
      "Ele continua nas versões antigas.",
    );
  });
});
