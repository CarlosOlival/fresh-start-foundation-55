// O modo teste na conversa e nas listas (spec, seção 5): o "Fora do teste" no
// bastão, na lista do Chat e no cartão do Kanban; a faixa com o Incluir/Tirar do admin; o Ligar
// desabilitado; a bolha cortada pelo modo teste; o motivo do retorno; a linha da Saúde.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Bastao } from "@/features/plataforma/chat/Bastao";
import { AVISO_LIGAR_FORA_DO_TESTE, BotaoLigar } from "@/features/plataforma/chat/BotaoLigar";
import { Conversa } from "@/features/plataforma/chat/Conversa";
import { LinhaChat } from "@/features/plataforma/chat/LinhaChat";
import { ENVIO_CANCELADO_MODO_TESTE } from "@/features/plataforma/comum/Bolha";
import { textoFaixaModoTeste } from "@/features/plataforma/comum/FaixaModoTeste";
import { textoDoMotivo } from "@/features/plataforma/comum/retornos";
import { TelaConfiguracao } from "@/features/plataforma/configuracao";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import {
  criarEstadoInicial,
  idContato,
  idConversa,
  type EstadoBase,
  type Mensagem,
} from "@/features/plataforma/exemplo";
import { montarCard } from "@/features/plataforma/kanban/Card";
import { ProvedorPapel, type Papel } from "@/features/plataforma/papel";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
}));

afterEach(() => {
  cleanup();
});

const LEAD = "fernando";

function comModo(ligado: boolean, numeros: string[] = []) {
  return (b: EstadoBase): EstadoBase => ({
    ...b,
    modoTeste: {
      ligado,
      desde: ligado ? new Date().toISOString() : null,
      numeros: numeros.map((numero, i) => ({
        id: `nt-${i}`,
        numero,
        nome: null,
        contato_id: null,
        criado_em: new Date().toISOString(),
      })),
    },
  });
}

function montarConversa(ajustar: (e: EstadoBase) => EstadoBase, papel: Papel = "admin") {
  const inicial = () => ajustar(criarEstadoInicial(new Date()));
  return render(
    <ProvedorPapel inicial={papel}>
      <ProvedorDados exemplo={inicial} progredirEnvios={false}>
        <Conversa conversaId={idConversa(LEAD)} fichaAberta={false} onAlternarFicha={() => {}} />
      </ProvedorDados>
    </ProvedorPapel>,
  );
}

const ladoNina = () =>
  within(screen.getByRole("group", { name: "Quem conduz a conversa" }))
    .getAllByRole("button")
    .find((b) =>
      /^(Ciranda atendendo|Fora do teste|Devolver à Ciranda)/.test(b.getAttribute("aria-label") ?? ""),
    )!;
const faixa = () => document.querySelector<HTMLElement>("[data-faixa-modo-teste]");

describe("a conversa com o modo teste", () => {
  it("desligado: o bastão de sempre e nenhuma faixa", () => {
    montarConversa(comModo(false));
    expect(ladoNina().getAttribute("aria-label")).toMatch(/^Ciranda atendendo/);
    expect(faixa()).toBeNull();
  });

  it("ligado e o contato fora: 'Fora do teste' no bastão e a faixa; o admin inclui e tira ali mesmo", async () => {
    montarConversa(comModo(true));
    expect(ladoNina().getAttribute("aria-label")).toMatch(/^Fora do teste/);
    expect(ladoNina()).toHaveAttribute("data-teste");
    expect(faixa()).toHaveAttribute("data-faixa-modo-teste", "fora");
    expect(within(faixa()!).getByText(/Fernando está fora da lista/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(faixa()!).getByRole("button", { name: "Incluir no teste" }));
    });
    expect(faixa()).toHaveAttribute("data-faixa-modo-teste", "dentro");
    expect(ladoNina().getAttribute("aria-label")).toMatch(/^Ciranda atendendo/);
    await act(async () => {
      fireEvent.click(within(faixa()!).getByRole("button", { name: "Tirar do teste" }));
    });
    expect(faixa()).toHaveAttribute("data-faixa-modo-teste", "fora");
  });

  it("ligado e o contato na lista (pelo número, com ou sem o 9): a Ciranda atende, e a faixa diz", () => {
    montarConversa((e) => {
      const c = comModo(true, ["5511900000003"])(e);
      return c;
    });
    expect(ladoNina().getAttribute("aria-label")).toMatch(/^Ciranda atendendo/);
    expect(faixa()).toHaveAttribute("data-faixa-modo-teste", "dentro");
  });

  it("o atendente vê a faixa sem o Incluir", () => {
    montarConversa(comModo(true), "atendente");
    expect(faixa()).toHaveAttribute("data-faixa-modo-teste", "fora");
    expect(within(faixa()!).queryByRole("button")).toBeNull();
  });

  it("a bolha da Ciranda cortada pelo modo teste: 'Envio cancelado · modo teste'", () => {
    montarConversa((e) => {
      const base = comModo(true)(e);
      const conversaId = idConversa(LEAD);
      const modelo = base.mensagens.find(
        (m) => m.conversa_id === conversaId && m.origem === "nina",
      )!;
      const cortada: Mensagem = {
        ...modelo,
        id: "msg-cortada",
        status: "cancelada",
        erro: "fora_do_teste",
        texto: "Oi, Fernando!",
        momento: new Date().toISOString(),
        criado_em: new Date().toISOString(),
      };
      return { ...base, mensagens: [...base.mensagens, cortada] };
    });
    expect(screen.getByText(ENVIO_CANCELADO_MODO_TESTE)).toBeInTheDocument();
  });
});

describe("as peças", () => {
  it("o bastão: o rótulo e o nome acessível do fora do teste", () => {
    render(
      <Bastao
        estado="nina"
        comigo={false}
        aoAssumir={() => {}}
        aoDevolver={() => {}}
        foraDoTeste
      />,
    );
    const nina = screen.getByRole("button", { name: /^Fora do teste/ });
    expect(nina).toHaveAccessibleName(
      "Fora do teste. Com o modo teste ligado, a Ciranda não responde este contato",
    );
    // com a conversa com uma pessoa, o "Devolver" de sempre
    cleanup();
    render(
      <Bastao estado="humano" comigo aoAssumir={() => {}} aoDevolver={() => {}} foraDoTeste />,
    );
    expect(screen.getByRole("button", { name: /^Devolver à Ciranda/ })).toBeInTheDocument();
  });

  it("o Ligar de quem está fora: desabilitado com o aviso, o clique só avisa e não abre a janela", () => {
    const avisar = vi.fn();
    render(
      <ProvedorPapel inicial="admin">
        <ProvedorDados exemplo={() => criarEstadoInicial(new Date())} progredirEnvios={false}>
          <BotaoLigar
            conversaId={idConversa(LEAD)}
            nome="Fernando"
            telefone="5511900000003"
            aoAvisar={avisar}
            foraDoTeste
          />
        </ProvedorDados>
      </ProvedorPapel>,
    );
    const ligar = screen.getByRole("button", { name: /^Ligar para Fernando/ });
    expect(ligar).toHaveAttribute("aria-disabled", "true");
    expect(ligar).toHaveAccessibleName(`Ligar para Fernando. ${AVISO_LIGAR_FORA_DO_TESTE}`);
    fireEvent.click(ligar);
    expect(avisar).toHaveBeenCalledWith(AVISO_LIGAR_FORA_DO_TESTE);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a linha do Chat: 'Fora do teste' discreto e no nome acessível", () => {
    const e = criarEstadoInicial(new Date());
    const conversa = e.conversas.find((c) => c.id === idConversa(LEAD))!;
    const contato = e.contatos.find((c) => c.id === idContato(LEAD))!;
    render(
      <LinhaChat
        id="l1"
        conversa={conversa}
        contato={contato}
        ultima={null}
        digitando={false}
        responsavel={null}
        etapa={null}
        euId="x"
        selecionada={false}
        agora={Date.now()}
        aoAbrir={() => {}}
        foraDoTeste
      />,
    );
    expect(screen.getByText("Fora do teste")).toBeInTheDocument();
    expect(screen.getByRole("button").getAttribute("aria-label")).toContain("Fora do teste.");
    expect(screen.getByRole("button").getAttribute("aria-label")).not.toContain("Ciranda atendendo");
  });

  it("o cartão do Kanban: a situação e a marca do fora do teste", () => {
    const e = criarEstadoInicial(new Date());
    const conversa = {
      ...e.conversas.find((c) => c.id === idConversa(LEAD))!,
      ultima_do_lead_em: new Date().toISOString(),
    };
    const contato = e.contatos.find((c) => c.id === idContato(LEAD))!;
    const ctx = {
      etapas: e.etapas,
      membros: e.membros,
      euId: e.membros[0]!.id,
      trabalhando: [] as string[],
    };
    const linha = { conversa, contato, ultima: null };
    const dentro = montarCard(ctx, linha, Date.now() + 10 * 60_000);
    const fora = montarCard(
      { ...ctx, foraDoTeste: new Set([conversa.id]) },
      linha,
      Date.now() + 10 * 60_000,
    );
    expect(dentro.foraDoTeste).toBe(false);
    expect(fora.foraDoTeste).toBe(true);
    expect(dentro.situacao).toBe("Ciranda atendendo");
    expect(fora.situacao).toBe("Fora do teste");
    // fora do teste, a Ciranda não aparece "conversando agora" nem digitando (sem o ponto verde)
    const foraAgora = montarCard(
      { ...ctx, foraDoTeste: new Set([conversa.id]), trabalhando: [conversa.id] },
      linha,
      Date.now(),
    );
    expect([foraAgora.ativo, foraAgora.digitando]).toEqual([false, false]);
    expect(montarCard({ ...ctx, trabalhando: [conversa.id] }, linha, Date.now()).digitando).toBe(
      true,
    );
  });

  it("os textos: a faixa, o motivo do retorno", () => {
    expect(textoFaixaModoTeste({ ligado: false, incluido: false, atende: true }, "Ana")).toBeNull();
    expect(textoFaixaModoTeste({ ligado: true, incluido: true, atende: true }, "Ana")).toBe(
      "Modo teste: Ana está na lista, e a Ciranda responde.",
    );
    expect(textoFaixaModoTeste({ ligado: true, incluido: false, atende: false }, "Ana")).toMatch(
      /fora da lista/,
    );
    expect(textoDoMotivo("fora_do_teste")).toBe("o contato estava fora do teste");
  });

  it("a Saúde diz que o modo teste está ligado e quantos números a Ciranda atende", () => {
    vi.useFakeTimers();
    try {
      render(
        <ProvedorPapel inicial="admin">
          <ProvedorDados
            exemplo={() => comModo(true, ["5511987654321"])(criarEstadoInicial(new Date()))}
            progredirEnvios={false}
          >
            <TelaConfiguracao />
          </ProvedorDados>
        </ProvedorPapel>,
      );
      expect(screen.getByTestId("cfg-saude-modo-teste")).toHaveTextContent(
        "Modo teste ligado: a Ciranda só atende 1 número.",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
