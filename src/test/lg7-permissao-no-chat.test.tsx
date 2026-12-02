import { act, cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EstadoPermissaoDeLigar } from "@/features/mensageria/ligacoes/tipos";
import { Conversa } from "@/features/plataforma/chat/Conversa";
import { textoDoPainel } from "@/features/plataforma/chat/ligar";

import { BlocoPermissao } from "@/features/plataforma/comum/BlocoPermissao";
import { Bolha, type AutorBolha, type MensagemBolha } from "@/features/plataforma/comum/Bolha";
import { resumoMensagem } from "@/features/plataforma/comum/LinhaConversa";
import { LinhaConversa } from "@/features/plataforma/comum/LinhaConversa";
import {
  envioDoPedidoDePermissao,
  estadoDaPermissao,
  origemVisivel,
  tituloDaPermissao,
} from "@/features/plataforma/comum/permissao";
import { estadoPermissaoDe } from "@/features/plataforma/dados/ligarSaida";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import {
  criarEstadoInicial,
  idConversa,
  type EstadoBase,
  type Mensagem,
} from "@/features/plataforma/exemplo";
import { Card, type DadosCard } from "@/features/plataforma/kanban/Card";
import { deQuem } from "@/features/plataforma/kanban/Previa";
import { ProvedorPapel } from "@/features/plataforma/papel";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
}));

// O pedido de permissão para ligar e a resposta do lead no chat (o que vai ao WhatsApp aparece no
// chat; Alexandre, 18/11/2026).
afterEach(() => cleanup());

function msg(campos: Partial<MensagemBolha> = {}): MensagemBolha {
  return {
    id: "m-perm",
    origem: "nina",
    tipo: "permissao_ligacao",
    status: "entregue",
    texto: "Podemos te ligar por aqui, pelo WhatsApp?",
    momento: "2026-11-18T15:00:00.000Z",
    ...campos,
  };
}

describe("O cartão da permissão para ligar", () => {
  it("o pedido da empresa: o título e o texto que o lead recebeu", () => {
    render(<BlocoPermissao origem="nina" texto="Podemos te ligar por aqui, pelo WhatsApp?" />);
    expect(screen.getByText("Pedido para ligar")).toBeInTheDocument();
    expect(screen.getByText("Podemos te ligar por aqui, pelo WhatsApp?")).toBeInTheDocument();
    expect(document.querySelector("[data-permissao]")).toHaveAttribute("data-permissao", "pedido");
  });

  it("a resposta do lead: o que ele escolheu, e a recusa em vermelho", () => {
    const { rerender } = render(
      <BlocoPermissao origem="lead" texto="Permitiu ligações pelo WhatsApp por 7 dias" />,
    );
    expect(screen.getByText("Permitiu ligações pelo WhatsApp por 7 dias")).toBeInTheDocument();
    expect(document.querySelector("[data-permissao]")).toHaveAttribute("data-permissao", "aceitou");
    rerender(<BlocoPermissao origem="lead" texto="Recusou as ligações pelo WhatsApp" />);
    const bloco = document.querySelector("[data-permissao]");
    expect(bloco).toHaveAttribute("data-permissao", "recusou");
    expect(bloco).toHaveAttribute("data-fase", "falhou");
  });

  it("a resposta sem texto (ou com outro texto): neutra, nem aceite nem recusa", () => {
    const { rerender } = render(<BlocoPermissao origem="lead" texto={null} />);
    let bloco = document.querySelector("[data-permissao]");
    expect(bloco).toHaveAttribute("data-permissao", "resposta");
    expect(bloco).not.toHaveAttribute("data-fase");
    expect(screen.getByText("Resposta ao pedido para ligar")).toBeInTheDocument();
    rerender(<BlocoPermissao origem="lead" texto="Outra coisa" />);
    bloco = document.querySelector("[data-permissao]");
    expect(bloco).toHaveAttribute("data-permissao", "resposta");
    expect(estadoDaPermissao({ origem: "lead", texto: "   " })).toBe("resposta");
  });

  it("o título da prévia da lista", () => {
    expect(tituloDaPermissao({ origem: "humano_tela", texto: "x" })).toBe("Pedido para ligar");
    expect(tituloDaPermissao({ origem: "lead", texto: "Permitiu ligações pelo WhatsApp" })).toBe(
      "Permitiu ligações pelo WhatsApp",
    );
  });
});

describe("O balão do tipo permissao_ligacao", () => {
  const EQUIPE: AutorBolha = { nome: "Equipe", papel: "Equipe" };
  const LEAD: AutorBolha = { nome: "Carlos", nomeCompleto: "Carlos Lima" };

  it("o pedido é da equipe, e não da Ciranda: a bolinha e o nome acessível; sem Responder", () => {
    const responder = vi.fn();
    render(<Bolha mensagem={msg()} autor={EQUIPE} nomeLead="Carlos" aoResponder={responder} />);
    const artigo = screen.getByRole("article");
    expect(artigo).toHaveAttribute("data-origem", "humano_tela");
    expect(artigo.querySelector('[data-quem="nina"]')).toBeNull();
    expect(artigo.querySelector('[data-quem="equipe"]')).not.toBeNull();
    expect(artigo.getAttribute("aria-label")).toMatch(/^Equipe, Equipe/);
    expect(screen.queryByRole("button", { name: "Responder citando esta mensagem" })).toBeNull();
  });

  it("a resposta do lead também fica sem Responder (o id dela não é da Meta)", () => {
    render(
      <Bolha
        mensagem={msg({
          origem: "lead",
          status: "recebida",
          texto: "Recusou as ligações pelo WhatsApp",
        })}
        autor={LEAD}
        nomeLead="Carlos"
        aoResponder={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Responder citando esta mensagem" })).toBeNull();
  });

  it("um texto da Ciranda continua com o Responder e como da Ciranda", () => {
    render(
      <Bolha
        mensagem={msg({ tipo: "texto", texto: "Oi!" })}
        autor={{ nome: "Ciranda" }}
        nomeLead="Carlos"
        aoResponder={vi.fn()}
      />,
    );
    expect(screen.getByRole("article")).toHaveAttribute("data-origem", "nina");
    expect(
      screen.getByRole("button", { name: "Responder citando esta mensagem" }),
    ).toBeInTheDocument();
  });

  // 6ª reconferência do Sol 6.2 (v8 do 3º envio): o pedido é reservado antes do envio à Meta, com o
  // id provisório "reserva:<uuid>" no lugar do WAMID, e confirmado depois. A reserva que ficou sem o
  // WAMID (o Worker parou depois da Meta, ou o banco caiu) é dita no chat
  it("o pedido reservado: o relógio até a confirmação; esquecido (5 min), 'Envio não confirmado', sem vistos", () => {
    const ha = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const reservado = (min: number, extra: Partial<MensagemBolha> = {}) =>
      msg({ status: "enviada", id_gateway: "reserva:u-1", momento: ha(min), ...extra });
    const vistos = () => document.querySelector("[data-vistos]")?.getAttribute("data-vistos");
    const { rerender } = render(<Bolha mensagem={reservado(1)} autor={EQUIPE} nomeLead="Carlos" />);
    expect(vistos()).toBe("enviando");
    expect(screen.getByRole("article").getAttribute("aria-label")).toMatch(/, Enviando$/);
    expect(screen.queryByText("Envio não confirmado")).toBeNull();
    rerender(<Bolha mensagem={reservado(6)} autor={EQUIPE} nomeLead="Carlos" />);
    expect(screen.getByText("Envio não confirmado")).toBeInTheDocument();
    expect(vistos()).toBeUndefined();
    expect(screen.getByRole("article").getAttribute("aria-label")).toMatch(
      /, envio não confirmado$/,
    );
    // confirmado (com o WAMID): os vistos de sempre, mesmo antigo
    rerender(
      <Bolha
        mensagem={reservado(60, { id_gateway: "wamid.P1" })}
        autor={EQUIPE}
        nomeLead="Carlos"
      />,
    );
    expect(vistos()).toBe("enviada");
    expect(screen.queryByText("Envio não confirmado")).toBeNull();
    // a Meta recusou (a reserva virou falha): "Não enviada", como antes
    rerender(
      <Bolha mensagem={reservado(1, { status: "falhou" })} autor={EQUIPE} nomeLead="Carlos" />,
    );
    expect(screen.queryByText("Envio não confirmado")).toBeNull();
    expect(screen.getByRole("article").getAttribute("aria-label")).toMatch(/, Não enviada$/);
  });

  it("envioDoPedidoDePermissao: só o pedido reservado; a resposta do lead e outras mensagens, nunca", () => {
    const agora = Date.parse("2026-11-23T12:00:00.000Z");
    const m = (o: Record<string, unknown>) => ({
      tipo: "permissao_ligacao",
      origem: "nina",
      status: "enviada",
      id_gateway: "reserva:u-1",
      momento: "2026-11-23T11:56:00.000Z",
      ...o,
    });
    expect(envioDoPedidoDePermissao(m({}), agora)).toBe("enviando");
    expect(envioDoPedidoDePermissao(m({ momento: "2026-11-23T11:55:00.000Z" }), agora)).toBe(
      "nao_confirmado",
    );
    expect(envioDoPedidoDePermissao(m({ momento: null }), agora)).toBe("nao_confirmado");
    expect(envioDoPedidoDePermissao(m({ id_gateway: "wamid.P1" }), agora)).toBeNull();
    expect(envioDoPedidoDePermissao(m({ id_gateway: null }), agora)).toBeNull();
    expect(envioDoPedidoDePermissao(m({ status: "falhou" }), agora)).toBeNull();
    expect(envioDoPedidoDePermissao(m({ origem: "lead", status: "recebida" }), agora)).toBeNull();
    expect(envioDoPedidoDePermissao(m({ tipo: "texto" }), agora)).toBeNull();
  });

  it("origemVisivel: só o pedido de saída muda", () => {
    expect(origemVisivel({ origem: "nina", tipo: "permissao_ligacao" })).toBe("humano_tela");
    expect(origemVisivel({ origem: "lead", tipo: "permissao_ligacao" })).toBe("lead");
    expect(origemVisivel({ origem: "nina", tipo: "texto" })).toBe("nina");
  });
});

describe("A prévia e o Kanban", () => {
  it("a prévia flutuante do card põe o pedido do lado da equipe, e a resposta do lado do lead", () => {
    expect(deQuem({ origem: "nina", tipo: "permissao_ligacao" })).toBe("equipe");
    expect(deQuem({ origem: "lead", tipo: "permissao_ligacao" })).toBe("lead");
    expect(deQuem({ origem: "nina", tipo: "texto" })).toBe("nina");
    expect(deQuem({ origem: "humano_celular", tipo: "texto" })).toBe("equipe");
  });

  it('a prévia da lista: "Equipe: Pedido para ligar", e não "Ciranda: …"', () => {
    const ultima = { ...msg(), id: "m1" };
    expect(resumoMensagem(ultima as never)).toBe("Pedido para ligar");
    render(
      <LinhaConversa
        conversa={
          {
            id: "c1",
            nao_lidas: 0,
            ultima_mensagem_em: ultima.momento,
            ultima_mensagem_preview: ultima.texto,
          } as never
        }
        contato={{ id: "k1", nome: "Carlos Lima" } as never}
        ultima={ultima as never}
        situacao={{ quem: "nina", digitando: false } as never}
        aoAbrir={vi.fn()}
      />,
    );
    expect(document.body.textContent).toContain("Equipe: Pedido para ligar");
    expect(document.body.textContent).not.toContain("Ciranda: Pedido para ligar");
  });

  it("o cartão do Kanban mostra o telefone antes da prévia", () => {
    const dados: DadosCard = {
      contatoId: "k1",
      conversaId: "c1",
      etapaId: "e1",
      nome: "Carlos Lima",
      empresa: null,
      selo: "nina",
      iniciaisMembro: null,
      hora: "12:00",
      esperaS: null,
      falha: false,
      previa: "Pedido para ligar",
      tomPrevia: null,
      statusUltima: "entregue",
      tipoUltima: "permissao_ligacao",
      naoLidas: 0,
      ativo: false,
      digitando: false,
      frio: 0,
      situacao: "Ciranda atendendo",
    };
    render(
      <Card
        dados={dados}
        menuAberto={false}
        aoAlternarMenu={vi.fn()}
        opcoes={[]}
        aoMover={vi.fn()}
        aoAbrir={vi.fn()}
        arrastavel={false}
      />,
    );
    expect(document.querySelector("svg.lucide-phone")).not.toBeNull();
  });
});

describe("O pedido na conversa do Chat", () => {
  const AGORA = new Date("2026-10-30T17:45:00.000Z");
  const LEAD_ID = "ricardo";

  /** O exemplo com o pedido de permissão (sem membro gravado) como a última mensagem do Ricardo. */
  function comPedido(): EstadoBase {
    const e = criarEstadoInicial(AGORA);
    const conversaId = idConversa(LEAD_ID);
    const modelo = e.mensagens.find((m) => m.conversa_id === conversaId && m.origem === "lead")!;
    const momento = new Date(AGORA.getTime() - 60_000).toISOString();
    const pedido: Mensagem = {
      ...modelo,
      id: "m-pedido",
      direcao: "saida",
      origem: "nina",
      tipo: "permissao_ligacao",
      status: "entregue",
      texto: "Podemos te ligar por aqui, pelo WhatsApp?",
      transcricao: null,
      momento,
      criado_em: momento,
      autor_membro_id: null,
      midia_nome: null,
      midia_mime: null,
      midia_tamanho: null,
      midia_caminho: null,
      midia_status: null,
      editada: false,
      apagada_em: null,
      erro: null,
      reacao: null,
      citaId: null,
      duracaoS: null,
    };
    return { ...e, mensagens: [...e.mensagens, pedido] };
  }

  /**
   * O pedido e duas respostas do lead a ele, a recusa e depois o aceite (v10 do 3º envio: cada
   * resposta é uma mensagem do chat, pelo wamid dela; 8ª reconferência do Sol 6.2, achado 2).
   */
  function comPedidoEDuasRespostas(): EstadoBase {
    const e = comPedido();
    const pedido = e.mensagens.find((m) => m.id === "m-pedido")!;
    const resposta = (id: string, texto: string, segundos: number): Mensagem => {
      const momento = new Date(AGORA.getTime() - 60_000 + segundos * 1000).toISOString();
      return {
        ...pedido,
        id,
        direcao: "entrada",
        origem: "lead",
        status: "recebida",
        texto,
        momento,
        criado_em: momento,
      };
    };
    return {
      ...e,
      mensagens: [
        ...e.mensagens,
        resposta("m-recusa", "Recusou as ligações pelo WhatsApp", 10),
        resposta("m-aceite", "Permitiu ligações pelo WhatsApp por 7 dias", 20),
      ],
    };
  }

  function Montar({
    children,
    exemplo = comPedido,
  }: {
    children: ReactNode;
    exemplo?: () => EstadoBase;
  }) {
    return (
      <ProvedorPapel inicial="admin">
        <ProvedorDados exemplo={exemplo} progredirEnvios={false} relogio={() => AGORA}>
          {children}
        </ProvedorDados>
      </ProvedorPapel>
    );
  }

  it('o balão do pedido diz "Equipe", e não Ciranda', async () => {
    render(
      <Montar>
        <Conversa conversaId={idConversa(LEAD_ID)} fichaAberta={false} onAlternarFicha={() => {}} />
      </Montar>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    const bloco = document.querySelector('[data-permissao="pedido"]')!;
    expect(bloco).not.toBeNull();
    const artigo = bloco.closest("article")!;
    expect(artigo).toHaveAttribute("data-origem", "humano_tela");
    expect(artigo.getAttribute("aria-label")).toMatch(/^Equipe, Equipe/);
    expect(artigo.querySelector('[data-quem="nina"]')).toBeNull();
  });

  // 8ª reconferência do Sol 6.2, achado 2: o lead pode aceitar o pedido que recusou (e o contrário);
  // cada resposta é um cartão do lado do lead, na ordem, sem Responder
  it("a recusa e depois o aceite ao mesmo pedido: um cartão para cada, na ordem, do lado do lead", async () => {
    render(
      <Montar exemplo={comPedidoEDuasRespostas}>
        <Conversa conversaId={idConversa(LEAD_ID)} fichaAberta={false} onAlternarFicha={() => {}} />
      </Montar>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    const blocos = [...document.querySelectorAll("[data-permissao]")];
    expect(blocos.map((b) => b.getAttribute("data-permissao"))).toEqual([
      "pedido",
      "recusou",
      "aceitou",
    ]);
    const responder = { name: "Responder citando esta mensagem" };
    for (const b of blocos.slice(1)) {
      const artigo = b.closest("article") as HTMLElement;
      expect(artigo).toHaveAttribute("data-origem", "lead");
      expect(artigo).toHaveAttribute("data-lado", "esq");
      expect(within(artigo).queryByRole("button", responder)).toBeNull();
    }
    // a fala comum do lead, na mesma conversa, continua com o Responder
    const fala = [...document.querySelectorAll('article[data-origem="lead"]')].find(
      (a) => !a.querySelector("[data-permissao]"),
    ) as HTMLElement;
    expect(within(fala).queryByRole("button", responder)).not.toBeNull();
    expect(screen.getByText("Recusou as ligações pelo WhatsApp")).toBeInTheDocument();
    expect(screen.getByText("Permitiu ligações pelo WhatsApp por 7 dias")).toBeInTheDocument();
  });
});

// 7ª reconferência do Sol 6.2, achado 4: com a reserva ainda sem a confirmação da Meta (o prazo
// esgotado, o pedido saindo ou não), o painel do Ligar dizia "O pedido foi enviado" até a reserva
// ser esquecida (5 min). O servidor manda o estado da reserva (semConfirmar), e o painel diz a verdade
describe("O painel do Ligar com o pedido ainda sem confirmar", () => {
  const AGORA = new Date("2026-11-17T18:01:00.000Z");
  const aguardando = (semConfirmar?: boolean): EstadoPermissaoDeLigar => ({
    permissao: "nenhuma",
    expiraEm: null,
    podeLigar: false,
    podePedir: false,
    dentroDaJanela: true,
    motivo: "aguardando_lead",
    pedido: {
      pedidoEm: "2026-11-17T18:00:00.000Z",
      resposta: null,
      permanente: null,
      respondidoEm: null,
      ...(semConfirmar === undefined ? {} : { semConfirmar }),
    },
    pedirDeNovoEm: null,
  });

  it("a reserva sem confirmar: 'Enviando o pedido… (não confirmado)', sem dizer que foi enviado", () => {
    const t = textoDoPainel(aguardando(true), "Carlos", AGORA);
    expect(t).toMatchObject({
      titulo: "Enviando o pedido… (não confirmado)",
      acao: null,
      botao: null,
      tom: "espera",
    });
    expect(`${t.titulo} ${t.texto} ${t.detalhe}`).not.toMatch(/foi enviado|Pedido enviado/);
    expect(t.texto).toContain("pode não ter chegado ao lead");
    expect(t.detalhe).toBe("Pedido registrado hoje, às 15:00.");
  });

  it("o pedido confirmado (sem o campo, ou false) continua 'O pedido foi enviado'", () => {
    for (const e of [aguardando(), aguardando(false)]) {
      const t = textoDoPainel(e, "Carlos", AGORA);
      expect(t.titulo).toBe("Aguardando o lead autorizar");
      expect(t.texto).toMatch(/^O pedido foi enviado pelo WhatsApp\./);
    }
  });

  it("o estado que vem do servidor leva o semConfirmar só quando é true", () => {
    const servidor = (pedido: Record<string, unknown>) =>
      estadoPermissaoDe({ ...aguardando(), pedido: { ...aguardando().pedido, ...pedido } })?.pedido;
    expect(servidor({ semConfirmar: true })).toMatchObject({ semConfirmar: true });
    expect(servidor({ semConfirmar: "sim" })).not.toHaveProperty("semConfirmar");
    expect(servidor({})).not.toHaveProperty("semConfirmar");
  });
});
