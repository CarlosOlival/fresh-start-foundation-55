import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  TEXTO_PEDIDO_PADRAO,
  type ModeloPedidoTela,
  type PedidoDeLigacaoTela,
} from "@/features/mensageria/ligacoes/pedido-permissao";
import {
  ServidorPedidoLigacaoContexto,
  pedidoDeLigacaoDe,
  type ServidorPedidoLigacao,
} from "@/features/plataforma/dados/pedidoLigacao";
import {
  criarAcoesConfiguracaoBanco,
  type ServidorConfiguracao,
} from "@/features/plataforma/dados/configuracao";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { criarClienteFalso } from "@/features/plataforma/dados/testes/clienteFalso";
import { PedidoPermissao } from "@/features/plataforma/ligacoes/PedidoPermissao";

// O cartão do pedido de permissão para ligar, em Ligações → Ajustes (spec,
// seções 3 e 6; decisão de 24/11/2026), no modo banco, com as funções de servidor trocadas por falsas.

afterEach(() => {
  cleanup();
});

async function esperar() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}

function modelo(o: Partial<ModeloPedidoTela> = {}): ModeloPedidoTela {
  return {
    estado: "aprovado",
    motivo: null,
    texto: TEXTO_PEDIDO_PADRAO,
    categoria: "utilidade",
    editarDeNovoEm: null,
    ...o,
  };
}

function pedido(o: Partial<PedidoDeLigacaoTela> = {}): PedidoDeLigacaoTela {
  return {
    texto: TEXTO_PEDIDO_PADRAO,
    doProduto: true,
    modelo: modelo(),
    modeloDesatualizado: false,
    ...o,
  };
}

function servidorFalso(sobre: Partial<Record<keyof ServidorPedidoLigacao, unknown>> = {}) {
  return {
    ler: vi.fn(async () => ({ ok: true, pedido: pedido() })),
    salvar: vi.fn(async () => ({ ok: true, pedido: pedido() })),
    enviarModelo: vi.fn(async () => ({ ok: true, pedido: pedido() })),
    ...sobre,
  } as unknown as ServidorPedidoLigacao &
    Record<keyof ServidorPedidoLigacao, ReturnType<typeof vi.fn>>;
}

function montar(servidor = servidorFalso()) {
  const avisar = vi.fn();
  const f = criarClienteFalso({ uid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ProvedorDados fonte="banco" cliente={f.cliente}>
        <ServidorPedidoLigacaoContexto.Provider value={servidor}>
          <PedidoPermissao avisar={avisar} />
        </ServidorPedidoLigacaoContexto.Provider>
      </ProvedorDados>
    </QueryClientProvider>,
  );
  return { servidor, avisar };
}

const cartao = () => screen.getByRole("region", { name: "Pedido de permissão para ligar" });
const campo = () => within(cartao()).getByRole("textbox", { name: "Texto padrão do pedido" });
const botao = (nome: string) => within(cartao()).getByRole("button", { name: nome });
const semBotao = (nome: string) => within(cartao()).queryByRole("button", { name: nome });
const modeloNaTela = () => cartao().querySelector<HTMLElement>("[data-lg-modelo]")!;

describe("O cartão do pedido de permissão (banco)", () => {
  it("lê ao abrir: o texto, as duas linhas da diferença e o modelo aprovado, com a categoria", async () => {
    const { servidor } = montar();
    expect(cartao()).toHaveTextContent("Conferindo o pedido e o modelo na Meta…");
    await esperar();
    expect(servidor.ler).toHaveBeenCalledTimes(1);
    expect(campo()).toHaveValue(TEXTO_PEDIDO_PADRAO);
    expect(cartao()).toHaveTextContent("o pedido sai na hora, com o texto abaixo");
    expect(cartao()).toHaveTextContent("Fora desse prazo, sai pelo modelo aprovado pela Meta");
    expect(modeloNaTela()).toHaveAttribute("data-lg-modelo", "aprovado");
    expect(modeloNaTela()).toHaveTextContent("Aprovado");
    expect(modeloNaTela()).toHaveTextContent("Categoria: utilidade");
    expect(modeloNaTela()).toHaveTextContent(
      "O pedido fora das 24 h sai com o texto deste modelo.",
    );
    // aprovado e em dia: só o Conferir de novo
    expect(semBotao("Criar o modelo")).toBeNull();
    expect(semBotao("Mandar o texto atual para a análise")).toBeNull();
    fireEvent.click(botao("Conferir de novo"));
    await esperar();
    expect(servidor.ler).toHaveBeenCalledTimes(2);
  });

  it("sem modelo (quem ativou antes): Criar o modelo, que manda para a análise", async () => {
    const { servidor, avisar } = montar(
      servidorFalso({
        ler: vi.fn(async () => ({
          ok: true,
          pedido: pedido({
            modelo: modelo({ estado: "sem_modelo", texto: null, categoria: null }),
          }),
        })),
        enviarModelo: vi.fn(async () => ({
          ok: true,
          pedido: pedido({ modelo: modelo({ estado: "em_analise" }) }),
        })),
      }),
    );
    await esperar();
    expect(modeloNaTela()).toHaveTextContent("Ainda não criado");
    expect(modeloNaTela()).toHaveTextContent("Sem o modelo, o pedido só sai dentro das 24 h.");
    fireEvent.click(botao("Criar o modelo"));
    await esperar();
    expect(servidor.enviarModelo).toHaveBeenCalledTimes(1);
    expect(avisar).toHaveBeenCalledWith("Modelo mandado para a análise da Meta.");
    expect(modeloNaTela()).toHaveTextContent("Em análise na Meta");
    expect(semBotao("Criar o modelo")).toBeNull();
  });

  it("sem o ID da conta do WhatsApp Business: diz onde preencher, sem botão de criar", async () => {
    montar(
      servidorFalso({
        ler: vi.fn(async () => ({
          ok: true,
          pedido: pedido({ modelo: modelo({ estado: "sem_waba", texto: null, categoria: null }) }),
        })),
      }),
    );
    await esperar();
    expect(modeloNaTela()).toHaveTextContent("Falta o ID da conta");
    expect(modeloNaTela()).toHaveTextContent("cartão WhatsApp, na Configuração (Consertar)");
    expect(semBotao("Criar o modelo")).toBeNull();
  });

  it("recusado: o motivo da Meta, e o texto que está no modelo", async () => {
    montar(
      servidorFalso({
        ler: vi.fn(async () => ({
          ok: true,
          pedido: pedido({
            modelo: modelo({ estado: "recusado", motivo: "a Meta achou o texto promocional" }),
          }),
        })),
      }),
    );
    await esperar();
    expect(modeloNaTela()).toHaveTextContent("Recusado pela Meta");
    expect(modeloNaTela()).toHaveTextContent(
      "A Meta recusou o modelo: a Meta achou o texto promocional.",
    );
    expect(modeloNaTela().querySelector("blockquote")).toHaveTextContent(TEXTO_PEDIDO_PADRAO);
  });

  it("o modelo ficou com o texto anterior: Mandar o texto atual; no limite de edições, travado com a hora", async () => {
    const desatualizado = pedido({
      texto: "Texto novo",
      doProduto: false,
      modeloDesatualizado: true,
    });
    montar(servidorFalso({ ler: vi.fn(async () => ({ ok: true, pedido: desatualizado })) }));
    await esperar();
    expect(modeloNaTela()).toHaveTextContent("Texto que está no modelo (o anterior):");
    expect(botao("Mandar o texto atual para a análise")).toBeEnabled();
    cleanup();

    montar(
      servidorFalso({
        ler: vi.fn(async () => ({
          ok: true,
          pedido: {
            ...desatualizado,
            modelo: modelo({ editarDeNovoEm: "2026-11-25T12:00:00.000Z" }),
          },
        })),
      }),
    );
    await esperar();
    expect(botao("Mandar o texto atual para a análise")).toBeDisabled();
    expect(modeloNaTela()).toHaveTextContent(
      "A Meta deixa editar o modelo aprovado 1 vez por dia e 10 por mês. Dá para mandar o texto atual em 25/11, às 09:00.",
    );
    cleanup();

    // em análise: a Meta não deixa editar
    montar(
      servidorFalso({
        ler: vi.fn(async () => ({
          ok: true,
          pedido: { ...desatualizado, modelo: modelo({ estado: "em_analise" }) },
        })),
      }),
    );
    await esperar();
    expect(botao("Mandar o texto atual para a análise")).toBeDisabled();
    expect(modeloNaTela()).toHaveTextContent("A Meta não deixa editar o modelo durante a análise.");
  });

  it("salvar o texto: manda o texto aparado; com o modelo sem mudar, o aviso do servidor fica no cartão", async () => {
    const aviso =
      "O texto novo já vale para os pedidos dentro das 24 h, mas o modelo da Meta (o pedido fora das 24 h) não mudou. O modelo ainda está em análise.";
    const { servidor, avisar } = montar(
      servidorFalso({
        salvar: vi.fn(async () => ({
          ok: true,
          pedido: pedido({ texto: "Posso te ligar?", doProduto: false, modeloDesatualizado: true }),
          aviso,
        })),
      }),
    );
    await esperar();
    fireEvent.change(campo(), { target: { value: "  Posso te ligar?  " } });
    expect(cartao()).toHaveTextContent("Mudanças ainda não salvas");
    fireEvent.click(botao("Salvar o texto"));
    await esperar();
    expect(servidor.salvar).toHaveBeenCalledWith("  Posso te ligar?  ");
    expect(cartao()).toHaveTextContent(aviso);
    expect(avisar).not.toHaveBeenCalled();
    expect(campo()).toHaveValue("Posso te ligar?");
    expect(cartao()).not.toHaveTextContent("Mudanças ainda não salvas");
  });

  it("o texto vazio, com {{ }} ou acima de 1.024 caracteres: Salvar travado, com o porquê", async () => {
    const { servidor } = montar();
    await esperar();
    fireEvent.change(campo(), { target: { value: "Oi {{1}}" } });
    expect(botao("Salvar o texto")).toBeDisabled();
    expect(campo()).toHaveAccessibleDescription(
      "Tire as chaves duplas ({{ }}): no modelo da Meta, elas viram variáveis.",
    );
    fireEvent.change(campo(), { target: { value: "x".repeat(1025) } });
    expect(botao("Salvar o texto")).toBeDisabled();
    expect(campo()).toHaveAccessibleDescription(
      "O texto tem 1.025 caracteres; o limite da Meta é 1.024. Encurte para salvar.",
    );
    fireEvent.change(campo(), { target: { value: "   " } });
    expect(botao("Salvar o texto")).toBeDisabled();
    fireEvent.click(botao("Desfazer"));
    expect(campo()).toHaveValue(TEXTO_PEDIDO_PADRAO);
    expect(servidor.salvar).not.toHaveBeenCalled();
  });

  it("a recusa ao salvar fica no cartão, e o rascunho também", async () => {
    montar(
      servidorFalso({
        salvar: vi.fn(async () => ({
          ok: false,
          erro: "conexao_com_problema",
          mensagem: "A conexão do WhatsApp está com problema.",
        })),
      }),
    );
    await esperar();
    fireEvent.change(campo(), { target: { value: "Outro" } });
    fireEvent.click(botao("Salvar o texto"));
    await esperar();
    expect(cartao()).toHaveTextContent("A conexão do WhatsApp está com problema.");
    expect(campo()).toHaveValue("Outro");
  });

  it("a leitura falhou: o erro do servidor e o Tentar de novo", async () => {
    const ler = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        erro: "sem_acesso",
        mensagem: "Só um admin muda o pedido.",
      })
      .mockResolvedValue({ ok: true, pedido: pedido() });
    montar(servidorFalso({ ler }));
    await esperar();
    expect(cartao()).toHaveTextContent("Só um admin muda o pedido.");
    fireEvent.click(botao("Tentar de novo"));
    await esperar();
    expect(campo()).toHaveValue(TEXTO_PEDIDO_PADRAO);
  });
});

describe("A camada de dados do cartão", () => {
  it("confere o cartão campo a campo", () => {
    expect(pedidoDeLigacaoDe({ texto: "x", modelo: { estado: "inventado" } })).toBeNull();
    expect(
      pedidoDeLigacaoDe({
        texto: "Oi",
        doProduto: "sim",
        modelo: { estado: "aprovado", categoria: "outra", motivo: 3, editarDeNovoEm: "" },
        modeloDesatualizado: true,
        segredo: "x",
      }),
    ).toEqual({
      texto: "Oi",
      doProduto: false,
      modelo: {
        estado: "aprovado",
        motivo: null,
        texto: null,
        categoria: null,
        editarDeNovoEm: null,
      },
      modeloDesatualizado: true,
    });
  });
});

describe("revisão do Sol, PR #40", () => {
  it("achado 5: desativado, o cartão não manda editar; com outro texto, Criar outro modelo", async () => {
    const { servidor } = montar(
      servidorFalso({
        ler: vi.fn(async () => ({
          ok: true,
          pedido: pedido({
            texto: "Texto novo",
            doProduto: false,
            modelo: modelo({ estado: "desativado" }),
            modeloDesatualizado: true,
          }),
        })),
        enviarModelo: vi.fn(async () => ({
          ok: true,
          pedido: pedido({
            texto: "Texto novo",
            modelo: modelo({ estado: "em_analise", texto: "Texto novo" }),
          }),
        })),
      }),
    );
    await esperar();
    expect(modeloNaTela()).toHaveTextContent("Desativado pela Meta");
    expect(modeloNaTela()).not.toHaveTextContent("salve para mandar de novo");
    expect(semBotao("Mandar o texto atual para a análise")).toBeNull();
    fireEvent.click(botao("Criar outro modelo"));
    await esperar();
    expect(servidor.enviarModelo).toHaveBeenCalledTimes(1);
  });

  it("achado 5: desativado com o mesmo texto: pede para mudar o texto, sem botão de criar", async () => {
    montar(
      servidorFalso({
        ler: vi.fn(async () => ({
          ok: true,
          pedido: pedido({ modelo: modelo({ estado: "desativado" }) }),
        })),
      }),
    );
    await esperar();
    expect(modeloNaTela()).toHaveTextContent("mude o texto padrão");
    expect(semBotao("Criar outro modelo")).toBeNull();
  });

  it("achado 4: mudado fora da Ciranda (incompatível): diz por quê e oferece Criar outro modelo", async () => {
    montar(
      servidorFalso({
        ler: vi.fn(async () => ({
          ok: true,
          pedido: pedido({ modelo: modelo({ estado: "incompativel", texto: "Olá {{1}}" }) }),
        })),
      }),
    );
    await esperar();
    expect(modeloNaTela()).toHaveTextContent("Mudado fora da Ciranda");
    expect(modeloNaTela()).toHaveTextContent("variável, cabeçalho, rodapé ou botão");
    expect(botao("Criar outro modelo")).toBeEnabled();
  });

  it("achado 6: o Criar o modelo some ao concluir, e o foco vai para o título do cartão (não cai no body)", async () => {
    montar(
      servidorFalso({
        ler: vi.fn(async () => ({
          ok: true,
          pedido: pedido({
            modelo: modelo({ estado: "sem_modelo", texto: null, categoria: null }),
          }),
        })),
        enviarModelo: vi.fn(async () => ({
          ok: true,
          pedido: pedido({ modelo: modelo({ estado: "em_analise" }) }),
        })),
      }),
    );
    await esperar();
    const criar = botao("Criar o modelo");
    criar.focus();
    fireEvent.click(criar);
    await esperar();
    expect(semBotao("Criar o modelo")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Pedido de permissão para ligar" }),
    );
  });
});

describe("reconferência do Sol, PR #40, item 3: o aviso do WABA chega à tela", () => {
  it("o conserto de outro campo e o Conferir trazem o aviso do WABA, sem falhar", async () => {
    const aviso = "Esse ID da conta do WhatsApp Business não é a conta deste número.";
    const servidor = {
      consertarCampoConexao: vi.fn(async () => ({ ok: true, nome: "+55 11", aviso_waba: aviso })),
      conferirConexao: vi.fn(async () => ({ ok: true, nome: "+55 11", aviso_waba: aviso })),
    } as unknown as ServidorConfiguracao;
    const acoes = criarAcoesConfiguracaoBanco(servidor, new QueryClient());
    expect(await acoes.consertarCampo("token", "novo")).toEqual({
      ok: true,
      nome: "+55 11",
      avisoWaba: aviso,
    });
    expect(await acoes.conferirConexao()).toEqual({ ok: true, nome: "+55 11", avisoWaba: aviso });
  });
});
