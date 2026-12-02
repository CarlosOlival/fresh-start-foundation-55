import { readFileSync } from "node:fs";
import path from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgenteParaLigar, EstadoPermissaoDeLigar } from "@/features/mensageria/ligacoes/tipos";
import { BotaoLigar } from "@/features/plataforma/chat/BotaoLigar";
import { Conversa } from "@/features/plataforma/chat/Conversa";
import { TelaChat } from "@/features/plataforma/chat/TelaChat";
import { focaveisDe } from "@/features/plataforma/comum/focaveis";
import {
  TEXTO_PEDIDO_LEAD,
  agentePadrao,
  linkWhatsApp,
  objetivoDoPedido,
  textoDoPainel,
  podeRepetir,
  textoFalhaSaida,
} from "@/features/plataforma/chat/ligar";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import {
  ESTADO_DESATUALIZADO,
  ServidorSaidaContexto,
  agenteParaLigarDe,
  estadoPermissaoDe,
  limparDemoSaida,
  useLigarSaida,
  type ServidorSaida,
} from "@/features/plataforma/dados/ligarSaida";
import { criarClienteFalso } from "@/features/plataforma/dados/testes/clienteFalso";
import {
  criarEstadoInicial,
  idConversa,
  type ChaveIA,
  type EstadoBase,
} from "@/features/plataforma/exemplo";
import { ProvedorPapel } from "@/features/plataforma/papel";

import { regrasCss } from "./css";

// A tela da ligação de saída (spec, seção 6): o botão "Ligar" da conversa, o
// painel em cada estado da permissão do lead e a camada de dados. No modo exemplo, sem rede.
// Ligar com um agente (spec, A2 e A3): o "Como ligar", a lista de agentes
// (os Ativos primeiro, o indisponível desabilitado), o objetivo até 500 caracteres e o "Eu mesmo, pelo
// meu WhatsApp". O pedido que chega ao servidor é conferido no modo banco, com o servidor falso.

const navegar = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navegar,
}));

const AGORA = new Date("2026-11-17T15:00:00-03:00");
const LEAD = "Ricardo Menezes";

beforeEach(() => {
  limparDemoSaida();
});
afterEach(() => {
  cleanup();
});

const CHAVE_VOZ = {
  id: "k-voz",
  finalidade: "voz",
  provedor: "elevenlabs",
  modelo: "",
  status: "ativa",
  ultimos4: "EL11",
  ultimo_erro: null,
  validada_em: AGORA.toISOString(),
  atualizada_em: AGORA.toISOString(),
  atualizada_por: null,
} as ChaveIA;

/** O exemplo com as ligações ativas (ou não). */
function exemplo(ativas: boolean): EstadoBase {
  const base = criarEstadoInicial(new Date());
  return {
    ...base,
    conexao: { ...base.conexao!, gateway: "meta", oficial: true },
    chaves: [...base.chaves.filter((k) => k.finalidade !== "voz"), CHAVE_VOZ],
    configuracao: { ...base.configuracao, voz_id: "v1", voz_nome: "Voz" },
    ligacoes: ativas ? { ativadaEm: AGORA.toISOString() } : null,
  };
}

function montar(ativas = true, mudar: (e: EstadoBase) => EstadoBase = (e) => e) {
  const avisar = vi.fn();
  render(
    <ProvedorPapel inicial="atendente">
      <ProvedorDados exemplo={() => mudar(exemplo(ativas))} progredirEnvios={false}>
        <Conversa
          conversaId={idConversa("ricardo")}
          fichaAberta={false}
          onAlternarFicha={() => {}}
          avisar={avisar}
        />
      </ProvedorDados>
    </ProvedorPapel>,
  );
  return { avisar };
}

async function esperar() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

const botaoLigar = () => screen.getByRole("button", { name: `Ligar para ${LEAD}` });
const painel = () => document.querySelector<HTMLElement>("[data-lgr-painel]")!;

describe("O botão Ligar na conversa (exemplo)", () => {
  it("só aparece com as ligações ativas", () => {
    montar(false);
    expect(screen.queryByRole("button", { name: `Ligar para ${LEAD}` })).toBeNull();
  });

  it("o atendente também liga: pedir, aguardar o lead, ligar", async () => {
    const { avisar } = montar(true);
    // fechado, não lê nada; aberto, lê a permissão
    expect(painel()).toBeNull();
    fireEvent.click(botaoLigar());
    await esperar();
    expect(botaoLigar()).toHaveAttribute("aria-expanded", "true");
    expect(painel()).toHaveTextContent("Falta a permissão do lead");
    expect(painel()).toHaveTextContent(TEXTO_PEDIDO_LEAD);
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    expect(painel()).toHaveTextContent("Aguardando o lead autorizar");
    // aguardando, nenhuma ação: o único botão da janela é o Fechar
    expect(
      within(painel())
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Fechar"]);
    // Esc fecha e devolve o foco ao botão
    fireEvent.keyDown(document, { key: "Escape" });
    expect(painel()).toBeNull();
    expect(document.activeElement).toBe(botaoLigar());
    // reaberto: a demo responde que o lead permitiu por 7 dias
    fireEvent.click(botaoLigar());
    await esperar();
    expect(painel()).toHaveTextContent(`Ligar para ${LEAD}`);
    expect(painel()).toHaveTextContent("O lead permitiu ligações até");
    fireEvent.click(within(painel()).getByRole("button", { name: "Ligar agora" }));
    await esperar();
    expect(painel()).toBeNull();
    // o padrão é o primeiro agente Ativo pronto, e o aviso cita o agente
    expect(avisar).toHaveBeenCalledWith(
      `Vendas – retorno está ligando para ${LEAD}. A ligação aparece na conversa.`,
      undefined,
    );
  });
});

const agentesNaJanela = () =>
  Array.from(painel().querySelectorAll<HTMLElement>("[data-lgr-agente]"));
const radioDoAgente = (nome: string) =>
  within(painel()).getByRole("radio", { name: new RegExp(`^${nome}`) });

describe("Como ligar (exemplo)", () => {
  it("abre no Como ligar: os agentes com o selo, os Ativos primeiro, e o primeiro Ativo marcado", async () => {
    montar(true);
    fireEvent.click(botaoLigar());
    await esperar();
    expect(painel()).toHaveAttribute("role", "dialog");
    expect(painel()).toHaveAccessibleName(`Ligar para ${LEAD}`);
    const modo = within(painel()).getByRole("group", { name: "Como ligar" });
    const comAgente = within(modo).getByRole("radio", { name: "Com um agente" });
    expect(comAgente).toBeChecked();
    // o foco entra na janela, no modo marcado
    expect(document.activeElement).toBe(comAgente);
    expect(
      agentesNaJanela().map((a) => a.querySelector("[class*='lgrOpcaoNome']")!.textContent),
    ).toEqual(["Vendas – retorno", "Ciranda", "Suporte"]);
    expect(agentesNaJanela()[0]!.querySelector("[data-selo-uso]")).toHaveTextContent(
      "Ativa: faz ligações",
    );
    expect(agentesNaJanela()[1]!.querySelector("[data-selo-uso]")).toHaveTextContent(
      "Receptiva: recebe as ligações do número",
    );
    expect(radioDoAgente("Vendas – retorno")).toBeChecked();
    expect(
      within(painel()).getByRole("textbox", { name: "Objetivo da ligação (opcional)" }),
    ).toHaveAttribute("placeholder", "Ex.: retomar o orçamento de ontem e combinar a visita");
  });

  it("o indisponível fica desabilitado, com o motivo; o desatualizado liga, com o aviso", async () => {
    montar(true, (e) => ({
      ...e,
      ligacaoAgentes: e.ligacaoAgentes!.map((a) =>
        a.id === "ag-retorno"
          ? { ...a, erroSincronia: "A ElevenLabs recusou." }
          : a.id === "ag-suporte"
            ? { ...a, semAgenteLa: true }
            : a,
      ),
    }));
    fireEvent.click(botaoLigar());
    await esperar();
    // a última atualização falhou: ele liga com a configuração anterior (não fica desabilitado)
    const retorno = radioDoAgente("Vendas – retorno");
    expect(retorno).toBeEnabled();
    expect(retorno).toBeChecked();
    expect(retorno).toHaveAccessibleDescription(
      "A última atualização falhou. Ele liga com a versão anterior.",
    );
    const suporte = radioDoAgente("Suporte");
    expect(suporte).toBeDisabled();
    expect(suporte).toHaveAccessibleDescription("Ainda não está pronto para ligar.");
  });

  it("sem Ativo pronto, marca o Receptivo que atende", async () => {
    montar(true, (e) => ({
      ...e,
      ligacaoAgentes: e.ligacaoAgentes!.map((a) =>
        a.id === "ag-retorno" ? { ...a, semAgenteLa: true } : a,
      ),
    }));
    fireEvent.click(botaoLigar());
    await esperar();
    expect(radioDoAgente("Vendas – retorno")).toBeDisabled();
    expect(radioDoAgente("Ciranda")).toBeChecked();
  });

  it('"Pelo meu WhatsApp": o link wa.me com os dígitos do lead, numa aba nova, sem o servidor', async () => {
    const { avisar } = montar(true);
    fireEvent.click(botaoLigar());
    await esperar();
    fireEvent.click(within(painel()).getByRole("radio", { name: "Pelo meu WhatsApp" }));
    // o painel de permissão e os agentes saem: esta ligação não passa pela Ciranda
    expect(painel().querySelector("[data-lgr-agentes]")).toBeNull();
    expect(painel().querySelector("[data-lgr-permissao]")).toBeNull();
    const link = within(painel()).getByRole("link", { name: "Abrir o WhatsApp" });
    expect(link).toHaveAttribute("href", "https://wa.me/5511900000001");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    fireEvent.click(link);
    expect(painel()).toBeNull();
    expect(avisar).not.toHaveBeenCalled();
  });

  it('sem o telefone do lead, o "Eu mesmo" fica desabilitado, com o motivo', async () => {
    montar(true, (e) => ({
      ...e,
      contatos: e.contatos.map((c) => (c.nome === LEAD ? { ...c, telefone: null } : c)),
    }));
    fireEvent.click(botaoLigar());
    await esperar();
    const eu = within(painel()).getByRole("radio", { name: /^Pelo meu WhatsApp/ });
    expect(eu).toBeDisabled();
    expect(eu).toHaveAccessibleDescription("Sem o telefone do lead");
    expect(within(painel()).queryByRole("link")).toBeNull();
  });
});

/* ---------- o pedido que chega ao servidor (modo banco, servidor falso) ---------- */

const PODE_LIGAR: EstadoPermissaoDeLigar = {
  permissao: "permanente",
  expiraEm: null,
  podeLigar: true,
  podePedir: false,
  dentroDaJanela: true,
  motivo: null,
  pedido: null,
  pedirDeNovoEm: null,
};

const AGENTES: AgenteParaLigar[] = [
  {
    id: "ag-n",
    nome: "Ciranda",
    uso: "receber",
    objetivo: "vendas",
    atende: true,
    indisponivel: null,
    desatualizado: false,
  },
  {
    id: "ag-x",
    nome: "Antigo",
    uso: "ligar",
    objetivo: "outro",
    atende: false,
    indisponivel: "nao_sincronizado",
    desatualizado: false,
  },
  {
    id: "ag-r",
    nome: "Retorno",
    uso: "ligar",
    objetivo: "vendas",
    atende: false,
    indisponivel: null,
    desatualizado: false,
  },
];

function servidorFalso(sobre: Partial<Record<keyof ServidorSaida, unknown>> = {}) {
  return {
    permissao: vi.fn(async () => ({ ok: true, estado: PODE_LIGAR })),
    pedir: vi.fn(async () => ({ ok: true, estado: PODE_LIGAR })),
    ligar: vi.fn(async () => ({ ok: true, ligacaoId: "lg-1" })),
    agentes: vi.fn(async () => ({ ok: true, agentes: AGENTES })),
    ...sobre,
  } as unknown as ServidorSaida & Record<keyof ServidorSaida, ReturnType<typeof vi.fn>>;
}

function montarBanco(servidor = servidorFalso(), telefone: string | null = "55 (11) 98888-7777") {
  const avisar = vi.fn();
  const f = criarClienteFalso({ uid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let agora = { conversa: "cv-1", tel: telefone };
  const arvore = () => (
    <QueryClientProvider client={qc}>
      <ProvedorDados fonte="banco" cliente={f.cliente}>
        <ServidorSaidaContexto.Provider value={servidor}>
          <BotaoLigar
            conversaId={agora.conversa}
            nome="Juliana"
            telefone={agora.tel}
            aoAvisar={avisar}
          />
        </ServidorSaidaContexto.Provider>
      </ProvedorDados>
    </QueryClientProvider>
  );
  const r = render(arvore());
  /** O mesmo botão, com outro telefone do lead (a janela continua aberta). */
  const trocarTelefone = (tel: string | null) => {
    agora = { ...agora, tel };
    r.rerender(arvore());
  };
  /** O mesmo botão em outra conversa (como no Chat do computador, que não remonta a Conversa). */
  const trocarConversa = (conversa: string) => {
    agora = { ...agora, conversa };
    r.rerender(arvore());
  };
  /** Tira o botão da tela (o celular voltou para a lista e abriu outra conversa). */
  const desmontar = () => r.unmount();
  return { servidor, avisar, trocarTelefone, trocarConversa, desmontar };
}

const objetivoCampo = () =>
  within(painel()).getByRole("textbox", { name: "Objetivo da ligação (opcional)" });
const ligarAgora = () => within(painel()).getByRole("button", { name: "Ligar agora" });

describe("Ligar com um agente (banco)", () => {
  it("lê os agentes ao abrir, ordena os Ativos primeiro e liga com o agente escolhido e o objetivo aparado", async () => {
    const { servidor, avisar } = montarBanco();
    expect(servidor.agentes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    expect(servidor.agentes).toHaveBeenCalledTimes(1);
    expect(
      agentesNaJanela().map((a) => a.querySelector("[class*='lgrOpcaoNome']")!.textContent),
    ).toEqual(["Antigo", "Retorno", "Ciranda"]);
    expect(radioDoAgente("Antigo")).toBeDisabled();
    expect(radioDoAgente("Retorno")).toBeChecked();
    fireEvent.click(radioDoAgente("Ciranda"));
    fireEvent.change(objetivoCampo(), { target: { value: "  Retomar o orçamento de ontem.  " } });
    expect(painel()).toHaveTextContent("29/500");
    fireEvent.click(ligarAgora());
    await esperar();
    expect(servidor.ligar).toHaveBeenCalledWith("cv-1", {
      agenteId: "ag-n",
      objetivo: "Retomar o orçamento de ontem.",
    });
    expect(painel()).toBeNull();
    expect(avisar).toHaveBeenCalledWith(
      "Ciranda está ligando para Juliana. A ligação aparece na conversa.",
    );
  });

  it("sem objetivo, o pedido vai sem ele", async () => {
    const { servidor } = montarBanco();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    fireEvent.change(objetivoCampo(), { target: { value: "   " } });
    fireEvent.click(ligarAgora());
    await esperar();
    expect(servidor.ligar).toHaveBeenCalledWith("cv-1", { agenteId: "ag-r", objetivo: undefined });
  });

  it("passou de 500 caracteres: o Ligar fica desabilitado e o campo avisa", async () => {
    const { servidor } = montarBanco();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    fireEvent.change(objetivoCampo(), { target: { value: "a".repeat(500) } });
    expect(ligarAgora()).toBeEnabled();
    expect(objetivoCampo()).not.toHaveAttribute("aria-invalid");
    fireEvent.change(objetivoCampo(), { target: { value: "a".repeat(501) } });
    expect(ligarAgora()).toBeDisabled();
    expect(objetivoCampo()).toHaveAttribute("aria-invalid", "true");
    expect(objetivoCampo()).toHaveAccessibleDescription(
      "O objetivo tem 501 caracteres; o limite é 500. Encurte para ligar.",
    );
    fireEvent.click(ligarAgora());
    await esperar();
    expect(servidor.ligar).not.toHaveBeenCalled();
  });

  it("a recusa do servidor (agente indisponível) mostra a mensagem e a janela fica aberta", async () => {
    const mensagem = "Este agente não está pronto para ligar. Escolha outro agente.";
    const { avisar } = montarBanco(
      servidorFalso({
        ligar: vi.fn(async () => ({ ok: false, erro: "agente_indisponivel", mensagem })),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    fireEvent.click(ligarAgora());
    await esperar();
    expect(within(painel()).getByRole("alert")).toHaveTextContent(mensagem);
    expect(avisar).not.toHaveBeenCalled();
  });

  it("sem agente pronto, o Ligar fica desabilitado e a janela diz por quê", async () => {
    montarBanco(
      servidorFalso({
        agentes: vi.fn(async () => ({
          ok: true,
          agentes: [{ ...AGENTES[0]!, indisponivel: "nao_sincronizado" }],
        })),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    expect(ligarAgora()).toBeDisabled();
    expect(painel()).toHaveTextContent("Nenhum agente está pronto para ligar agora.");
  });

  it("a falha ao ler os agentes oferece Tentar de novo", async () => {
    const agentes = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        erro: "erro_ao_ler",
        mensagem: "Não deu para ler os agentes.",
      })
      .mockResolvedValueOnce({ ok: true, agentes: AGENTES });
    montarBanco(servidorFalso({ agentes }));
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    const grupo = painel().querySelector<HTMLElement>("[data-lgr-agentes]")!;
    expect(grupo).toHaveTextContent("Não deu para ler os agentes.");
    fireEvent.click(within(grupo).getByRole("button", { name: "Tentar de novo" }));
    await esperar();
    expect(radioDoAgente("Retorno")).toBeChecked();
  });

  it("o contador e o limite contam o objetivo aparado, como o servidor", async () => {
    const { servidor } = montarBanco();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    // 500 caracteres com uma quebra de linha e espaços nas pontas não bloqueiam
    fireEvent.change(objetivoCampo(), { target: { value: `  ${"a".repeat(500)}\n` } });
    expect(painel()).toHaveTextContent("500/500");
    expect(objetivoCampo()).not.toHaveAttribute("aria-invalid");
    expect(ligarAgora()).toBeEnabled();
    fireEvent.click(ligarAgora());
    await esperar();
    expect(servidor.ligar).toHaveBeenCalledWith("cv-1", {
      agenteId: "ag-r",
      objetivo: "a".repeat(500),
    });
  });

  it("o agente marcado que fica indisponível ao reler não é trocado: o Ligar fica desabilitado, com o aviso", async () => {
    const agentes = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, agentes: AGENTES })
      .mockResolvedValueOnce({
        ok: true,
        agentes: AGENTES.map((a) =>
          a.id === "ag-n" ? { ...a, indisponivel: "nao_sincronizado" } : a,
        ),
      });
    montarBanco(servidorFalso({ agentes }));
    const ligar = () => screen.getByRole("button", { name: "Ligar para Juliana" });
    fireEvent.click(ligar());
    await esperar();
    fireEvent.click(radioDoAgente("Ciranda"));
    // fecha e abre de novo: relê, e a Ciranda deixou de estar pronta
    fireEvent.click(ligar());
    fireEvent.click(ligar());
    await esperar();
    expect(agentes).toHaveBeenCalledTimes(2);
    const nina = radioDoAgente("Ciranda");
    expect(nina).toBeChecked();
    expect(nina).toBeDisabled();
    // o Retorno (o padrão) não é marcado sozinho
    expect(radioDoAgente("Retorno")).not.toBeChecked();
    expect(ligarAgora()).toBeDisabled();
    expect(painel()).toHaveTextContent(
      "O agente escolhido não está mais disponível. Escolha outro.",
    );
    // escolher outro libera o Ligar
    fireEvent.click(radioDoAgente("Retorno"));
    expect(ligarAgora()).toBeEnabled();
    expect(painel().querySelector("[data-lgr-saiu]")).toBeNull();
  });

  it("o marcado que some da lista: nenhum fica marcado e a janela pede outro", async () => {
    const agentes = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, agentes: AGENTES })
      .mockResolvedValueOnce({ ok: true, agentes: AGENTES.filter((a) => a.id !== "ag-r") });
    montarBanco(servidorFalso({ agentes }));
    const ligar = () => screen.getByRole("button", { name: "Ligar para Juliana" });
    fireEvent.click(ligar());
    await esperar();
    expect(radioDoAgente("Retorno")).toBeChecked();
    fireEvent.click(ligar());
    fireEvent.click(ligar());
    await esperar();
    expect(radioDoAgente("Ciranda")).not.toBeChecked();
    expect(ligarAgora()).toBeDisabled();
    expect(painel()).toHaveTextContent("O agente escolhido não está mais disponível.");
  });

  it("a recusa agente_indisponivel relê a lista e não troca o agente", async () => {
    const agentes = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, agentes: AGENTES })
      .mockResolvedValueOnce({
        ok: true,
        agentes: AGENTES.map((a) =>
          a.id === "ag-r" ? { ...a, indisponivel: "nao_sincronizado" } : a,
        ),
      });
    const mensagem = "Este agente não está pronto para ligar. Escolha outro agente.";
    const { servidor, avisar } = montarBanco(
      servidorFalso({
        agentes,
        ligar: vi.fn(async () => ({ ok: false, erro: "agente_indisponivel", mensagem })),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    fireEvent.click(ligarAgora());
    await esperar();
    expect(servidor.ligar).toHaveBeenCalledTimes(1);
    expect(agentes).toHaveBeenCalledTimes(2);
    expect(radioDoAgente("Retorno")).toBeDisabled();
    expect(radioDoAgente("Retorno")).toHaveAccessibleDescription(
      "Ainda não está pronto para ligar.",
    );
    expect(radioDoAgente("Ciranda")).not.toBeChecked();
    expect(ligarAgora()).toBeDisabled();
    expect(painel()).toHaveTextContent(mensagem);
    expect(avisar).not.toHaveBeenCalled();
    // escolher outro agente tira a recusa do anterior da tela (Opus, PR #26)
    fireEvent.click(radioDoAgente("Ciranda"));
    expect(painel()).not.toHaveTextContent(mensagem);
    expect(ligarAgora()).toBeEnabled();
  });

  it("trocar de agente não apaga a falha que não é do agente (a ligação que pode ter saído; Opus, PR #26)", async () => {
    const mensagem = "A ElevenLabs não confirmou a ligação a tempo, e ela pode ter saído.";
    montarBanco(
      servidorFalso({
        ligar: vi.fn(async () => ({ ok: false, erro: "tempo_esgotado", mensagem })),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    fireEvent.click(ligarAgora());
    await esperar();
    expect(painel()).toHaveTextContent(mensagem);
    fireEvent.click(radioDoAgente("Ciranda"));
    expect(painel()).toHaveTextContent(mensagem);
  });

  it('"Abrir o WhatsApp" fecha a janela e devolve o foco ao botão Ligar', async () => {
    montarBanco();
    const ligar = screen.getByRole("button", { name: "Ligar para Juliana" });
    fireEvent.click(ligar);
    await esperar();
    fireEvent.click(within(painel()).getByRole("radio", { name: "Pelo meu WhatsApp" }));
    fireEvent.click(within(painel()).getByRole("link", { name: "Abrir o WhatsApp" }));
    expect(painel()).toBeNull();
    expect(document.activeElement).toBe(ligar);
  });

  it('o telefone que some com o "Pelo meu WhatsApp" escolhido: a janela volta para o agente e relê a permissão antes de oferecer o Ligar agora', async () => {
    // a 1ª leitura pode ligar; a 2ª (sem o telefone) só responde quando o teste mandar
    let responder: (v: unknown) => void = () => {};
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockImplementationOnce(() => new Promise((r) => (responder = r)));
    const { trocarTelefone } = montarBanco(servidorFalso({ permissao }));
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    expect(ligarAgora()).toBeEnabled();
    fireEvent.click(within(painel()).getByRole("radio", { name: "Pelo meu WhatsApp" }));
    expect(within(painel()).getByRole("link", { name: "Abrir o WhatsApp" })).toBeTruthy();
    trocarTelefone(null);
    await esperar();
    // o segmento, o corpo e o pé contam a mesma história: com um agente
    expect(within(painel()).getByRole("radio", { name: "Com um agente" })).toBeChecked();
    expect(within(painel()).getByRole("radio", { name: /^Pelo meu WhatsApp/ })).not.toBeChecked();
    expect(within(painel()).queryByRole("link")).toBeNull();
    expect(painel()).toHaveAttribute("data-modo", "agente");
    expect(painel().querySelector("[data-lgr-agentes]")).not.toBeNull();
    // a permissão lida era do número antigo: relê, e até a resposta não há ação nenhuma
    expect(permissao).toHaveBeenCalledTimes(2);
    expect(painel()).toHaveTextContent("Conferindo a permissão do lead…");
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    // o servidor responde pelo contato sem telefone: a janela diz por quê, ainda sem ação
    await act(async () => {
      responder({
        ok: true,
        estado: { ...PODE_LIGAR, permissao: "nenhuma", podeLigar: false, motivo: "sem_telefone" },
      });
    });
    await esperar();
    expect(painel()).toHaveTextContent("Este contato não tem telefone");
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
  });

  it("outro telefone com a janela aberta: a ação some até a releitura e volta com a permissão nova", async () => {
    let responder: (v: unknown) => void = () => {};
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockImplementationOnce(() => new Promise((r) => (responder = r)));
    const { servidor, trocarTelefone } = montarBanco(servidorFalso({ permissao }));
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    expect(ligarAgora()).toBeEnabled();
    trocarTelefone("55 (11) 97777-6666");
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(2);
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    await act(async () => {
      responder({ ok: true, estado: PODE_LIGAR });
    });
    await esperar();
    fireEvent.click(ligarAgora());
    await esperar();
    expect(servidor.ligar).toHaveBeenCalledTimes(1);
  });

  it("tocar no véu (a folha do celular) fecha a janela e devolve o foco ao botão Ligar", async () => {
    montarBanco();
    const ligar = screen.getByRole("button", { name: "Ligar para Juliana" });
    fireEvent.click(ligar);
    await esperar();
    const veu = painel().previousElementSibling as HTMLElement;
    expect(veu).toHaveAttribute("aria-hidden", "true");
    fireEvent.click(veu);
    expect(painel()).toBeNull();
    expect(document.activeElement).toBe(ligar);
  });

  it('"Eu mesmo" usa só os dígitos do telefone e não chama o servidor', async () => {
    const { servidor } = montarBanco();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    fireEvent.click(within(painel()).getByRole("radio", { name: "Pelo meu WhatsApp" }));
    expect(within(painel()).getByRole("link", { name: "Abrir o WhatsApp" })).toHaveAttribute(
      "href",
      "https://wa.me/5511988887777",
    );
    expect(servidor.ligar).not.toHaveBeenCalled();
  });
});

/** A tela com esta largura, para as media queries (a folha do celular vai até 599 px). */
function largura(px: number) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => {
      const min = /min-width:\s*(\d+)px/.exec(query);
      const max = /max-width:\s*(\d+)px/.exec(query);
      return {
        matches: (!min || px >= Number(min[1])) && (!max || px <= Number(max[1])),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => {},
      };
    },
  });
}

describe("O foco e a folha do celular (revisão do Sol, PR #30)", () => {
  afterEach(() => {
    largura(1440);
  });

  const fechar = () => within(painel()).getByRole("button", { name: "Fechar" });

  it("no celular, a folha é modal: o Tab do último volta ao primeiro, e o Shift+Tab do primeiro vai ao último", async () => {
    largura(390);
    montarBanco();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    expect(painel()).toHaveAttribute("aria-modal", "true");
    expect(document.body.style.overflow).toBe("hidden");
    // o último da folha é a ação do pé; o primeiro, o Fechar
    ligarAgora().focus();
    fireEvent.keyDown(ligarAgora(), { key: "Tab" });
    expect(document.activeElement).toBe(fechar());
    fireEvent.keyDown(fechar(), { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(ligarAgora());
    // no meio, o Tab segue a ordem normal (a folha não mexe)
    objetivoCampo().focus();
    expect(fireEvent.keyDown(objetivoCampo(), { key: "Tab" })).toBe(true);
    expect(document.activeElement).toBe(objetivoCampo());
  });

  it("no celular, o Tab com o foco fora da folha (no body) volta para dentro", async () => {
    largura(390);
    montarBanco();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(document.activeElement).toBe(fechar());
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(ligarAgora());
  });

  it("fechada a folha, a página volta a rolar e o foco volta ao Ligar", async () => {
    largura(390);
    montarBanco();
    const ligar = screen.getByRole("button", { name: "Ligar para Juliana" });
    fireEvent.click(ligar);
    await esperar();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(painel()).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(ligar);
  });

  it("no computador, a janela não é modal: o Tab do último segue para a página", async () => {
    largura(1440);
    montarBanco();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    expect(painel()).not.toHaveAttribute("aria-modal");
    expect(document.body.style.overflow).toBe("");
    ligarAgora().focus();
    expect(fireEvent.keyDown(ligarAgora(), { key: "Tab" })).toBe(true);
  });

  it("depois de pedir, o foco vai para o estado novo (o botão do pedido sumiu), no celular e no computador", async () => {
    for (const px of [390, 1440]) {
      largura(px);
      limparDemoSaida();
      const r = render(
        <ProvedorPapel inicial="atendente">
          <ProvedorDados exemplo={() => exemplo(true)} progredirEnvios={false}>
            <Conversa
              conversaId={idConversa("ricardo")}
              fichaAberta={false}
              onAlternarFicha={() => {}}
              avisar={() => {}}
            />
          </ProvedorDados>
        </ProvedorPapel>,
      );
      fireEvent.click(botaoLigar());
      await esperar();
      const pedir = within(painel()).getByRole("button", { name: "Pedir permissão" });
      pedir.focus();
      fireEvent.click(pedir);
      await esperar();
      const caixa = painel().querySelector("[data-lgr-permissao]");
      expect(caixa).toHaveTextContent("Aguardando o lead autorizar");
      expect(document.activeElement).toBe(caixa);
      // o estado é uma região com nome: o leitor de tela diz o estado novo
      expect(caixa).toHaveAccessibleName("Aguardando o lead autorizar");
      r.unmount();
    }
  });

  // Mudou de propósito (revisão do Sol no 71244e3): antes, o foco voltava ao botão do pedido, que
  // continuava no pé. Agora a falha deixa o estado desatualizado, e o botão sai enquanto a janela
  // relê (no Chromium, o botão travado já soltava o foco no body): o foco vai para o estado, uma vez
  // só, e fica lá quando o pedido volta com a releitura.
  it("o pedido que falha: o botão sai enquanto a janela relê, e o foco vai para o estado", async () => {
    const releitura = adiado();
    const estadoPedir: EstadoPermissaoDeLigar = {
      ...PODE_LIGAR,
      permissao: "nenhuma",
      podeLigar: false,
      podePedir: true,
      motivo: "pedir",
    };
    montarBanco(
      servidorFalso({
        permissao: vi
          .fn()
          .mockResolvedValueOnce({ ok: true, estado: estadoPedir })
          .mockReturnValueOnce(releitura.promessa),
        pedir: vi.fn(async () => ({
          ok: false,
          erro: "provedor_fora",
          mensagem: "A Meta não respondeu.",
        })),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    const pedir = within(painel()).getByRole("button", { name: "Pedir permissão" });
    pedir.focus();
    fireEvent.click(pedir);
    await esperar();
    const caixa = painel().querySelector("[data-lgr-permissao]");
    expect(within(painel()).getByRole("alert")).toHaveTextContent("A Meta não respondeu.");
    expect(within(painel()).queryByRole("button", { name: "Pedir permissão" })).toBeNull();
    expect(document.activeElement).toBe(caixa);
    await releitura.responder({ ok: true, estado: estadoPedir });
    await esperar();
    expect(within(painel()).getByRole("button", { name: "Pedir permissão" })).toBeEnabled();
    expect(within(painel()).getByRole("alert")).toHaveTextContent("A Meta não respondeu.");
    expect(document.activeElement).toBe(caixa);
    expect(caixa).toHaveAccessibleName("Falta a permissão do lead");
  });

  it("Ligar agora fecha a janela e devolve o foco ao botão Ligar (não ao body)", async () => {
    montarBanco();
    const ligar = screen.getByRole("button", { name: "Ligar para Juliana" });
    fireEvent.click(ligar);
    await esperar();
    ligarAgora().focus();
    fireEvent.click(ligarAgora());
    await esperar();
    expect(painel()).toBeNull();
    expect(document.activeElement).toBe(ligar);
  });

  it("no computador, o Esc com o foco já fora da janela (na página) fecha e leva o foco ao botão Ligar", async () => {
    render(<button type="button">Outro lugar</button>);
    montarBanco();
    const ligar = screen.getByRole("button", { name: "Ligar para Juliana" });
    fireEvent.click(ligar);
    await esperar();
    // a janela do computador não prende o Tab: o foco segue para a página, e o Esc ainda é dela
    const outro = screen.getByRole("button", { name: "Outro lugar" });
    outro.focus();
    fireEvent.keyDown(outro, { key: "Escape" });
    await esperar();
    expect(painel()).toBeNull();
    expect(document.activeElement).toBe(ligar);
  });

  it("a janela que fecha com o foco já em outro lugar da página não o puxa de volta", async () => {
    render(<button type="button">Outro lugar</button>);
    montarBanco();
    const ligar = screen.getByRole("button", { name: "Ligar para Juliana" });
    fireEvent.click(ligar);
    await esperar();
    const outro = screen.getByRole("button", { name: "Outro lugar" });
    outro.focus();
    fireEvent.pointerDown(outro);
    expect(painel()).toBeNull();
    expect(document.activeElement).toBe(outro);
  });
});

/** Uma resposta do servidor que só chega quando o teste mandar. */
function adiado() {
  let resolver: (v: unknown) => void = () => {};
  const promessa = new Promise<unknown>((r) => (resolver = r));
  return { promessa, responder: (v: unknown) => act(async () => resolver(v)) };
}

const PEDIR: EstadoPermissaoDeLigar = {
  ...PODE_LIGAR,
  permissao: "nenhuma",
  podeLigar: false,
  podePedir: true,
  motivo: "pedir",
};
const AGUARDANDO: EstadoPermissaoDeLigar = {
  ...PEDIR,
  podePedir: false,
  motivo: "aguardando_lead",
  pedido: {
    pedidoEm: "2026-11-17T18:00:00.000Z",
    resposta: null,
    permanente: null,
    respondidoEm: null,
  },
};
const SEM_TELEFONE: EstadoPermissaoDeLigar = {
  ...PODE_LIGAR,
  permissao: "nenhuma",
  podeLigar: false,
  motivo: "sem_telefone",
};

describe("A resposta do número antigo é descartada (2ª revisão do Sol, PR #30)", () => {
  const abrir = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
  };

  it("o pedido que volta depois de o telefone sumir não põe a janela em Aguardando, e a janela relê", async () => {
    const pedido = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PEDIR })
      .mockResolvedValue({ ok: true, estado: SEM_TELEFONE });
    const { trocarTelefone } = montarBanco(
      servidorFalso({ permissao, pedir: vi.fn(() => pedido.promessa) }),
    );
    await abrir();
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    trocarTelefone(null);
    await esperar();
    expect(painel()).toHaveTextContent("Este contato não tem telefone");
    expect(permissao).toHaveBeenCalledTimes(2);
    await pedido.responder({ ok: true, estado: AGUARDANDO });
    await esperar();
    expect(painel()).toHaveTextContent("Este contato não tem telefone");
    expect(painel()).not.toHaveTextContent("Aguardando o lead autorizar");
    // o pedido foi para o número antigo: a janela relê o de agora (a leitura de antes pode ter saído
    // antes de o pedido mudar o servidor)
    expect(permissao).toHaveBeenCalledTimes(3);
    expect(painel()).toHaveTextContent("Este contato não tem telefone");
  });

  it("a recusa do pedido para o número antigo também não aparece", async () => {
    const pedido = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PEDIR })
      .mockResolvedValue({ ok: true, estado: PEDIR });
    const { trocarTelefone } = montarBanco(
      servidorFalso({ permissao, pedir: vi.fn(() => pedido.promessa) }),
    );
    await abrir();
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    trocarTelefone("55 (11) 97777-6666");
    await esperar();
    await pedido.responder({ ok: false, erro: "provedor_fora", mensagem: "A Meta não respondeu." });
    await esperar();
    expect(within(painel()).queryByRole("alert")).toBeNull();
    expect(within(painel()).getByRole("button", { name: "Pedir permissão" })).toBeEnabled();
  });

  it("a leitura do número antigo que chega depois da do número novo não sobrescreve", async () => {
    const antiga = adiado();
    const nova = adiado();
    const permissao = vi
      .fn()
      .mockReturnValueOnce(antiga.promessa)
      .mockReturnValueOnce(nova.promessa);
    const { trocarTelefone } = montarBanco(servidorFalso({ permissao }));
    await abrir();
    trocarTelefone(null);
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(2);
    await nova.responder({ ok: true, estado: SEM_TELEFONE });
    await esperar();
    expect(painel()).toHaveTextContent("Este contato não tem telefone");
    await antiga.responder({ ok: true, estado: PODE_LIGAR });
    await esperar();
    expect(painel()).toHaveTextContent("Este contato não tem telefone");
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
  });

  it("a ligação que volta depois de o telefone mudar não fecha a janela nem avisa, e a janela relê", async () => {
    const ligacao = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockResolvedValue({
        ok: true,
        estado: { ...PODE_LIGAR, podeLigar: false, motivo: "ligacao_em_andamento" },
      });
    const { avisar, servidor, trocarTelefone } = montarBanco(
      servidorFalso({ permissao, ligar: vi.fn(() => ligacao.promessa) }),
    );
    await abrir();
    fireEvent.click(ligarAgora());
    await esperar();
    trocarTelefone("55 (11) 97777-6666");
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(2);
    await ligacao.responder({ ok: true, ligacaoId: "lg-1" });
    await esperar();
    expect(painel()).not.toBeNull();
    expect(avisar).not.toHaveBeenCalled();
    expect(servidor.agentes).toHaveBeenCalledTimes(1);
    // a ligação saiu para o número antigo: a releitura mostra o que o servidor diz agora
    expect(permissao).toHaveBeenCalledTimes(3);
    expect(painel()).toHaveTextContent("Já há uma ligação em andamento");
  });
});

describe("A resposta de antes de uma troca, mesmo de volta ao mesmo número (3ª revisão do Sol, PR #30)", () => {
  const abrir = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
  };
  const NUMERO_A = "55 (11) 98888-7777";

  // A → B → A e A → sem telefone → A: o telefone volta ao de antes, mas a resposta da ação que saiu no
  // primeiro A é de outra geração (comparar o telefone a aceitava)
  const idas: [string, (t: (tel: string | null) => void) => void][] = [
    [
      "A → B → A",
      (t) => {
        t("55 (11) 97777-6666");
        t(NUMERO_A);
      },
    ],
    [
      "A → sem telefone → A",
      (t) => {
        t(null);
        t(NUMERO_A);
      },
    ],
  ];

  it.each(idas)(
    "%s: o pedido do primeiro A não sobrescreve a releitura com Aguardando",
    async (_n, ida) => {
      const pedido = adiado();
      const permissao = vi.fn(async () => ({ ok: true, estado: PEDIR }));
      const { trocarTelefone } = montarBanco(
        servidorFalso({ permissao, pedir: vi.fn(() => pedido.promessa) }),
      );
      await abrir();
      fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
      await esperar();
      ida((tel) => trocarTelefone(tel));
      await esperar();
      // a releitura de A terminou e oferece o pedido de novo
      expect(within(painel()).getByRole("button", { name: "Pedir permissão" })).toBeEnabled();
      const leituras = permissao.mock.calls.length;
      await pedido.responder({ ok: true, estado: AGUARDANDO });
      await esperar();
      expect(painel()).not.toHaveTextContent("Aguardando o lead autorizar");
      expect(within(painel()).getByRole("button", { name: "Pedir permissão" })).toBeEnabled();
      // o pedido saiu: a janela relê o que o servidor diz agora
      expect(permissao).toHaveBeenCalledTimes(leituras + 1);
    },
  );

  it.each(idas)(
    "%s: a ligação do primeiro A não fecha a janela nem avisa, e a janela relê",
    async (_n, ida) => {
      const ligacao = adiado();
      const permissao = vi.fn(async () => ({ ok: true, estado: PODE_LIGAR }));
      const { avisar, trocarTelefone } = montarBanco(
        servidorFalso({ permissao, ligar: vi.fn(() => ligacao.promessa) }),
      );
      await abrir();
      fireEvent.click(ligarAgora());
      await esperar();
      ida((tel) => trocarTelefone(tel));
      await esperar();
      expect(ligarAgora()).toBeEnabled();
      const leituras = permissao.mock.calls.length;
      await ligacao.responder({ ok: true, ligacaoId: "lg-1" });
      await esperar();
      expect(painel()).not.toBeNull();
      expect(avisar).not.toHaveBeenCalled();
      expect(permissao).toHaveBeenCalledTimes(leituras + 1);
    },
  );

  it("outra conversa e de volta: o pedido da primeira vez não põe a janela reaberta em Aguardando", async () => {
    const pedido = adiado();
    const permissao = vi.fn(async () => ({ ok: true, estado: PEDIR }));
    const { trocarConversa } = montarBanco(
      servidorFalso({ permissao, pedir: vi.fn(() => pedido.promessa) }),
    );
    await abrir();
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    trocarConversa("cv-2");
    await esperar();
    // trocar de conversa fecha a janela
    expect(painel()).toBeNull();
    trocarConversa("cv-1");
    await esperar();
    await abrir();
    expect(within(painel()).getByRole("button", { name: "Pedir permissão" })).toBeEnabled();
    const leituras = permissao.mock.calls.length;
    await pedido.responder({ ok: true, estado: AGUARDANDO });
    await esperar();
    expect(painel()).not.toHaveTextContent("Aguardando o lead autorizar");
    expect(permissao).toHaveBeenCalledTimes(leituras + 1);
  });

  it("outra conversa e de volta: a ligação da primeira vez não fecha a janela reaberta nem avisa", async () => {
    const ligacao = adiado();
    const { avisar, trocarConversa } = montarBanco(
      servidorFalso({ ligar: vi.fn(() => ligacao.promessa) }),
    );
    await abrir();
    fireEvent.click(ligarAgora());
    await esperar();
    trocarConversa("cv-2");
    await esperar();
    trocarConversa("cv-1");
    await esperar();
    await abrir();
    expect(ligarAgora()).toBeEnabled();
    await ligacao.responder({ ok: true, ligacaoId: "lg-1" });
    await esperar();
    expect(painel()).not.toBeNull();
    expect(avisar).not.toHaveBeenCalled();
  });

  it("sem troca, a resposta segue valendo (a geração só sobe quando a conversa ou o telefone mudam)", async () => {
    const pedido = adiado();
    montarBanco(
      servidorFalso({
        permissao: vi.fn(async () => ({ ok: true, estado: PEDIR })),
        pedir: vi.fn(() => pedido.promessa),
      }),
    );
    await abrir();
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    await pedido.responder({ ok: true, estado: AGUARDANDO });
    await esperar();
    expect(painel()).toHaveTextContent("Aguardando o lead autorizar");
  });
});

describe("As leituras em voo e o botão que saiu da tela (4ª revisão do Sol, PR #30)", () => {
  const abrir = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
  };

  it("a releitura do descarte que volta depois do pedido do número novo não reabre o Pedir permissão", async () => {
    const pedidoA = adiado();
    const pedidoB = adiado();
    const releitura = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PEDIR })
      .mockResolvedValueOnce({ ok: true, estado: PEDIR })
      .mockReturnValueOnce(releitura.promessa)
      .mockResolvedValue({ ok: true, estado: AGUARDANDO });
    const pedir = vi
      .fn()
      .mockReturnValueOnce(pedidoA.promessa)
      .mockReturnValueOnce(pedidoB.promessa);
    const { trocarTelefone } = montarBanco(servidorFalso({ permissao, pedir }));
    await abrir();
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    trocarTelefone("55 (11) 97777-6666");
    await esperar();
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    // o pedido do número antigo volta: é descartado, e a janela relê (a leitura fica em voo)
    await pedidoA.responder({ ok: true, estado: AGUARDANDO });
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(3);
    // o pedido do número novo volta antes da releitura
    await pedidoB.responder({ ok: true, estado: AGUARDANDO });
    await esperar();
    expect(painel()).toHaveTextContent("Aguardando o lead autorizar");
    // a releitura saiu antes de o pedido do número novo mudar o servidor: não vale mais
    await releitura.responder({ ok: true, estado: PEDIR });
    await esperar();
    expect(painel()).toHaveTextContent("Aguardando o lead autorizar");
    expect(within(painel()).queryByRole("button", { name: "Pedir permissão" })).toBeNull();
  });

  it("a falha do pedido do número novo não perde o estado que a leitura em voo traria: relê sem apagar o alerta", async () => {
    const pedidoA = adiado();
    const pedidoB = adiado();
    const releitura = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PEDIR })
      .mockResolvedValueOnce({ ok: true, estado: PEDIR })
      .mockReturnValueOnce(releitura.promessa)
      .mockResolvedValue({ ok: true, estado: AGUARDANDO });
    const pedir = vi
      .fn()
      .mockReturnValueOnce(pedidoA.promessa)
      .mockReturnValueOnce(pedidoB.promessa);
    const { trocarTelefone } = montarBanco(servidorFalso({ permissao, pedir }));
    await abrir();
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    trocarTelefone("55 (11) 97777-6666");
    await esperar();
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    await pedidoA.responder({ ok: true, estado: AGUARDANDO });
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(3);
    // o pedido do número novo falha com a releitura ainda em voo: a janela relê na hora
    await pedidoB.responder({
      ok: false,
      erro: "provedor_fora",
      mensagem: "A Meta não respondeu.",
    });
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(4);
    expect(painel()).toHaveTextContent("Aguardando o lead autorizar");
    expect(within(painel()).getByRole("alert")).toHaveTextContent("A Meta não respondeu.");
    expect(within(painel()).queryByRole("button", { name: "Pedir permissão" })).toBeNull();
    // a releitura antiga, que voltaria com o estado de antes, não vale mais
    await releitura.responder({ ok: true, estado: PEDIR });
    await esperar();
    expect(painel()).toHaveTextContent("Aguardando o lead autorizar");
    expect(within(painel()).queryByRole("button", { name: "Pedir permissão" })).toBeNull();
  });

  it("a falha da ligação do número novo com leitura em voo relê e mostra a ligação em andamento", async () => {
    const ligacaoA = adiado();
    const ligacaoB = adiado();
    const releitura = adiado();
    const emAndamento = {
      ok: true,
      estado: { ...PODE_LIGAR, podeLigar: false, motivo: "ligacao_em_andamento" },
    };
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockReturnValueOnce(releitura.promessa)
      .mockResolvedValue(emAndamento);
    const ligar = vi
      .fn()
      .mockReturnValueOnce(ligacaoA.promessa)
      .mockReturnValueOnce(ligacaoB.promessa);
    const { avisar, trocarTelefone } = montarBanco(servidorFalso({ permissao, ligar }));
    await abrir();
    fireEvent.click(ligarAgora());
    await esperar();
    trocarTelefone("55 (11) 97777-6666");
    await esperar();
    fireEvent.click(ligarAgora());
    await esperar();
    await ligacaoA.responder({ ok: true, ligacaoId: "lg-a" });
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(3);
    await ligacaoB.responder({
      ok: false,
      erro: "provedor_fora",
      mensagem: "A ElevenLabs não respondeu.",
    });
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(4);
    expect(painel()).toHaveTextContent("Já há uma ligação em andamento");
    expect(within(painel()).getByRole("alert")).toHaveTextContent("A ElevenLabs não respondeu.");
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    await releitura.responder({ ok: true, estado: PODE_LIGAR });
    await esperar();
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    expect(avisar).not.toHaveBeenCalled();
  });

  // Mudou de propósito (revisão do Sol no 71244e3): antes, a falha só relia com leitura em voo. Agora
  // a falha sempre deixa o estado desatualizado e relê, mantendo o alerta.
  it("a falha sem leitura em voo também relê, sem apagar o alerta", async () => {
    const releitura = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PEDIR })
      .mockReturnValueOnce(releitura.promessa);
    const pedir = vi
      .fn()
      .mockResolvedValue({ ok: false, erro: "provedor_fora", mensagem: "A Meta não respondeu." });
    montarBanco(servidorFalso({ permissao, pedir }));
    await abrir();
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(2);
    expect(within(painel()).getByRole("alert")).toHaveTextContent("A Meta não respondeu.");
    expect(painel()).toHaveTextContent("Conferindo a permissão do lead…");
    expect(within(painel()).queryByRole("button", { name: "Pedir permissão" })).toBeNull();
    await releitura.responder({ ok: true, estado: PEDIR });
    await esperar();
    expect(within(painel()).getByRole("alert")).toHaveTextContent("A Meta não respondeu.");
    expect(within(painel()).getByRole("button", { name: "Pedir permissão" })).toBeEnabled();
  });

  it('a ligação que volta com o botão fora da tela não avisa "está ligando" em outra conversa', async () => {
    const ligacao = adiado();
    const permissao = vi.fn().mockResolvedValue({ ok: true, estado: PODE_LIGAR });
    const { avisar, desmontar } = montarBanco(
      servidorFalso({ permissao, ligar: vi.fn(() => ligacao.promessa) }),
    );
    await abrir();
    fireEvent.click(ligarAgora());
    await esperar();
    desmontar();
    await ligacao.responder({ ok: true, ligacaoId: "lg-1" });
    await esperar();
    expect(avisar).not.toHaveBeenCalled();
  });
});

describe("O estado desatualizado depois da falha de uma ação (revisão do Sol no 71244e3, PR #30)", () => {
  const ligarPara = () => screen.getByRole("button", { name: "Ligar para Juliana" });
  const abrir = async () => {
    fireEvent.click(ligarPara());
    await esperar();
  };
  /** Fecha e abre de novo: a leitura da reabertura sai (e fica em voo, se o servidor segurar). */
  const reabrir = async () => {
    fireEvent.click(ligarPara());
    fireEvent.click(ligarPara());
    await esperar();
  };
  const TEMPO_ESGOTADO = "A ElevenLabs não confirmou a ligação a tempo, e ela pode ter saído.";
  const EM_ANDAMENTO: EstadoPermissaoDeLigar = {
    ...PODE_LIGAR,
    podeLigar: false,
    motivo: "ligacao_em_andamento",
  };
  const caixa = () => painel().querySelector("[data-lgr-permissao]");

  // Achado 1: no 71244e3, a releitura que falhava trocava o alerta pelo erro dela e liberava o Ligar
  // agora depois de um tempo_esgotado (a ligação pode ter saído).
  it("achado 1: a releitura que também falha depois do tempo_esgotado mantém o alerta e o bloqueio; o Consultar de novo relê sem apagá-lo", async () => {
    const ligacao = adiado();
    const reaberta = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockReturnValueOnce(reaberta.promessa)
      .mockResolvedValueOnce({ ok: false, erro: "falha", mensagem: null })
      .mockResolvedValue({ ok: true, estado: PODE_LIGAR });
    const { servidor } = montarBanco(
      servidorFalso({ permissao, ligar: vi.fn(() => ligacao.promessa) }),
    );
    await abrir();
    fireEvent.click(ligarAgora());
    await esperar();
    // fecha e reabre enquanto liga: a leitura da reabertura fica em voo (o cenário do Sol)
    await reabrir();
    expect(permissao).toHaveBeenCalledTimes(2);
    await ligacao.responder({ ok: false, erro: "tempo_esgotado", mensagem: TEMPO_ESGOTADO });
    await esperar();
    // a falha relê, e a releitura também falha: o alerta é o da ligação, e nada de Ligar agora
    expect(permissao).toHaveBeenCalledTimes(3);
    expect(within(painel()).getByRole("alert")).toHaveTextContent(TEMPO_ESGOTADO);
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    expect(caixa()).toHaveTextContent("Não deu para conferir a permissão do lead agora.");
    expect(caixa()).toHaveAccessibleName("Não deu para conferir a permissão do lead agora.");
    // a leitura da reabertura, que saiu antes da falha, não vale mais
    await reaberta.responder({ ok: true, estado: PODE_LIGAR });
    await esperar();
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    expect(within(painel()).getByRole("alert")).toHaveTextContent(TEMPO_ESGOTADO);
    // o Consultar de novo relê sem apagar o alerta; a ligação pode ter saído, e o bloqueio fica
    const consultar = within(painel()).getByRole("button", { name: "Consultar de novo" });
    consultar.focus();
    fireEvent.click(consultar);
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(4);
    expect(caixa()).toHaveTextContent("Pode ligar");
    expect(within(painel()).getByRole("alert")).toHaveTextContent(TEMPO_ESGOTADO);
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    expect(within(painel()).queryByRole("button", { name: "Consultar de novo" })).toBeNull();
    // o Consultar de novo sumiu com o foco: ele foi para o estado, não para o body
    expect(document.activeElement).toBe(caixa());
    expect(servidor.ligar).toHaveBeenCalledTimes(1);
  });

  // Achado 2: no 71244e3, o Ligar agora seguia habilitado durante a releitura de recuperação, e o
  // clique mandava outra tentativa.
  it("achado 2: durante a releitura da recuperação, a janela não oferece o Ligar agora", async () => {
    const ligacao = adiado();
    const reaberta = adiado();
    const recuperacao = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockReturnValueOnce(reaberta.promessa)
      .mockReturnValueOnce(recuperacao.promessa)
      .mockResolvedValue({ ok: true, estado: PODE_LIGAR });
    const ligar = vi
      .fn()
      .mockReturnValueOnce(ligacao.promessa)
      .mockResolvedValue({ ok: false, erro: "provedor_fora", mensagem: "Outra recusa." });
    montarBanco(servidorFalso({ permissao, ligar }));
    await abrir();
    fireEvent.click(ligarAgora());
    await esperar();
    await reabrir();
    await ligacao.responder({
      ok: false,
      erro: "provedor_fora",
      mensagem: "A ElevenLabs não respondeu.",
    });
    await esperar();
    // a recuperação está em voo: o clique no Ligar agora (no 71244e3 ele estava aqui, habilitado)
    // não manda outra tentativa, porque não há o que clicar
    expect(permissao).toHaveBeenCalledTimes(3);
    const durante = within(painel()).queryByRole("button", { name: "Ligar agora" });
    if (durante) fireEvent.click(durante);
    await esperar();
    expect(ligar).toHaveBeenCalledTimes(1);
    expect(durante).toBeNull();
    expect(caixa()).toHaveTextContent("Conferindo a permissão do lead…");
    expect(within(painel()).getByRole("alert")).toHaveTextContent("A ElevenLabs não respondeu.");
    // a recuperação volta certa: o Ligar agora volta, habilitado, com o alerta da ligação
    await recuperacao.responder({ ok: true, estado: PODE_LIGAR });
    await esperar();
    expect(ligarAgora()).toBeEnabled();
    expect(within(painel()).getByRole("alert")).toHaveTextContent("A ElevenLabs não respondeu.");
    await reaberta.responder({ ok: true, estado: EM_ANDAMENTO });
    await esperar();
    expect(ligarAgora()).toBeEnabled();
  });

  it("achado 2, no hook: com o estado desatualizado, pedir e ligar não saem", async () => {
    const recuperacao = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockReturnValueOnce(recuperacao.promessa);
    const ligar = vi.fn(async () => ({
      ok: false,
      erro: "provedor_fora",
      mensagem: "A ElevenLabs não respondeu.",
    }));
    const servidor = servidorFalso({ permissao, ligar });
    const f = criarClienteFalso({ uid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useLigarSaida("cv-1", true, "5511988887777"), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={qc}>
          <ProvedorDados fonte="banco" cliente={f.cliente}>
            <ServidorSaidaContexto.Provider value={servidor}>
              {children}
            </ServidorSaidaContexto.Provider>
          </ProvedorDados>
        </QueryClientProvider>
      ),
    });
    await esperar();
    expect(result.current.estado).toMatchObject(PODE_LIGAR);
    expect(result.current.desatualizado).toBe(false);
    await act(async () => {
      await result.current.ligar();
    });
    await esperar();
    expect(result.current.desatualizado).toBe(true);
    expect(result.current.agindo).toBe("lendo");
    let r: unknown;
    await act(async () => {
      r = await result.current.ligar();
      result.current.pedir();
    });
    expect(r).toEqual({ ok: false, erro: ESTADO_DESATUALIZADO, mensagem: null });
    expect(ligar).toHaveBeenCalledTimes(1);
    expect(servidor.pedir).not.toHaveBeenCalled();
    expect(result.current.falha?.mensagem).toBe("A ElevenLabs não respondeu.");
    await recuperacao.responder({ ok: true, estado: PODE_LIGAR });
    await esperar();
    expect(result.current.desatualizado).toBe(false);
    expect(result.current.falha?.mensagem).toBe("A ElevenLabs não respondeu.");
  });

  // Achado 3: no 71244e3, a falha só relia se o contador de leituras em voo passasse de zero, e o
  // contador também contava as leituras já invalidadas (a de B, depois da troca para C). A mesma falha
  // relia ou não conforme uma leitura de outro número.
  it.each([
    ["com a leitura de B ainda pendente", true],
    ["com a leitura de B já de volta", false],
  ])("achado 3: a falha em C relê o número de agora %s", async (_n, pendente) => {
    const leituraB = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockReturnValueOnce(leituraB.promessa)
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockResolvedValue({ ok: true, estado: EM_ANDAMENTO });
    const ligar = vi.fn(async () => ({
      ok: false,
      erro: "provedor_fora",
      mensagem: "A ElevenLabs não respondeu.",
    }));
    const { trocarTelefone } = montarBanco(servidorFalso({ permissao, ligar }));
    await abrir();
    trocarTelefone("55 (11) 97777-6666");
    await esperar();
    trocarTelefone("55 (11) 96666-5555");
    await esperar();
    if (!pendente) {
      await leituraB.responder({ ok: true, estado: PEDIR });
      await esperar();
    }
    expect(permissao).toHaveBeenCalledTimes(3);
    fireEvent.click(ligarAgora());
    await esperar();
    // relê sempre, com ou sem a leitura de B no caminho, e mostra o que o servidor diz de C
    expect(permissao).toHaveBeenCalledTimes(4);
    expect(caixa()).toHaveTextContent("Já há uma ligação em andamento");
    expect(within(painel()).getByRole("alert")).toHaveTextContent("A ElevenLabs não respondeu.");
    if (pendente) {
      await leituraB.responder({ ok: true, estado: PEDIR });
      await esperar();
    }
    // a leitura de B, de outro número, não muda nada
    expect(permissao).toHaveBeenCalledTimes(4);
    expect(caixa()).toHaveTextContent("Já há uma ligação em andamento");
    expect(within(painel()).queryByRole("button", { name: "Pedir permissão" })).toBeNull();
  });

  // Achado 4: no 71244e3, o foco voltava ao Pedir permissão depois da falha e caía no body quando a
  // releitura de recuperação o tirava (Aguardando).
  it("achado 4: o Pedir permissão com o foco que a recuperação tira: o foco vai para o estado, não para o body", async () => {
    const pedidoA = adiado();
    const pedidoB = adiado();
    const releitura = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PEDIR })
      .mockResolvedValueOnce({ ok: true, estado: PEDIR })
      .mockReturnValueOnce(releitura.promessa)
      .mockResolvedValue({ ok: true, estado: AGUARDANDO });
    const pedir = vi
      .fn()
      .mockReturnValueOnce(pedidoA.promessa)
      .mockReturnValueOnce(pedidoB.promessa);
    const { trocarTelefone } = montarBanco(servidorFalso({ permissao, pedir }));
    await abrir();
    fireEvent.click(within(painel()).getByRole("button", { name: "Pedir permissão" }));
    await esperar();
    trocarTelefone("55 (11) 97777-6666");
    await esperar();
    const botaoPedir = within(painel()).getByRole("button", { name: "Pedir permissão" });
    botaoPedir.focus();
    fireEvent.click(botaoPedir);
    await esperar();
    // o pedido do número antigo volta: descartado, e a releitura fica em voo
    await pedidoA.responder({ ok: true, estado: AGUARDANDO });
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(3);
    // o pedido de agora falha; a recuperação traz o Aguardando, sem o Pedir permissão
    await pedidoB.responder({
      ok: false,
      erro: "provedor_fora",
      mensagem: "A Meta não respondeu.",
    });
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(4);
    expect(caixa()).toHaveTextContent("Aguardando o lead autorizar");
    expect(within(painel()).queryByRole("button", { name: "Pedir permissão" })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(caixa());
    await releitura.responder({ ok: true, estado: PEDIR });
    await esperar();
    expect(caixa()).toHaveTextContent("Aguardando o lead autorizar");
    expect(document.activeElement).toBe(caixa());
  });
  // Conferência final do Sol no 1c9313c: a reabertura cuja leitura falhava trocava o alerta do
  // tempo_esgotado pelo erro dela e liberava o Ligar agora com a permissão de antes.
  it("a reabertura cuja leitura falha depois do tempo_esgotado mantém o alerta e não libera o Ligar agora", async () => {
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockResolvedValueOnce({
        ok: false,
        erro: "falha",
        mensagem: "Não deu para falar com o servidor agora.",
      })
      .mockResolvedValue({ ok: true, estado: PODE_LIGAR });
    const { servidor } = montarBanco(
      servidorFalso({
        permissao,
        ligar: vi.fn(async () => ({ ok: false, erro: "tempo_esgotado", mensagem: TEMPO_ESGOTADO })),
      }),
    );
    await abrir();
    fireEvent.click(ligarAgora());
    await esperar();
    // a recuperação volta certa: o alerta fica, e o Ligar agora segue travado pelo tempo_esgotado
    expect(permissao).toHaveBeenCalledTimes(2);
    expect(within(painel()).getByRole("alert")).toHaveTextContent(TEMPO_ESGOTADO);
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    // fecha e reabre; a leitura da reabertura falha
    await reabrir();
    expect(permissao).toHaveBeenCalledTimes(3);
    expect(within(painel()).getByRole("alert")).toHaveTextContent(TEMPO_ESGOTADO);
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    expect(caixa()).toHaveTextContent("Não deu para conferir a permissão do lead agora.");
    expect(servidor.ligar).toHaveBeenCalledTimes(1);
    // a reabertura com a leitura certa começa do zero: apaga o alerta e libera ligar de novo
    await reabrir();
    expect(permissao).toHaveBeenCalledTimes(4);
    expect(within(painel()).queryByRole("alert")).toBeNull();
    expect(ligarAgora()).toBeEnabled();
  });

  it("a reabertura com a recuperação em voo, cuja leitura falha, mantém o alerta; a recuperação antiga não vale", async () => {
    const recuperacao = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockReturnValueOnce(recuperacao.promessa)
      .mockResolvedValueOnce({
        ok: false,
        erro: "falha",
        mensagem: "Não deu para falar com o servidor agora.",
      })
      .mockResolvedValue({ ok: true, estado: PODE_LIGAR });
    const { servidor } = montarBanco(
      servidorFalso({
        permissao,
        ligar: vi.fn(async () => ({ ok: false, erro: "tempo_esgotado", mensagem: TEMPO_ESGOTADO })),
      }),
    );
    await abrir();
    fireEvent.click(ligarAgora());
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(2);
    await reabrir();
    expect(permissao).toHaveBeenCalledTimes(3);
    expect(within(painel()).getByRole("alert")).toHaveTextContent(TEMPO_ESGOTADO);
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    // a recuperação da abertura anterior volta depois: não vale mais
    await recuperacao.responder({ ok: true, estado: PODE_LIGAR });
    await esperar();
    expect(within(painel()).getByRole("alert")).toHaveTextContent(TEMPO_ESGOTADO);
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    expect(servidor.ligar).toHaveBeenCalledTimes(1);
  });

  it("o estado que recebe o foco é rolado para a vista (a folha rolada até o objetivo)", async () => {
    const rolar = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = rolar;
    try {
      const permissao = vi
        .fn()
        .mockResolvedValueOnce({ ok: true, estado: PEDIR })
        .mockResolvedValue({ ok: true, estado: AGUARDANDO });
      const pedido = adiado();
      montarBanco(servidorFalso({ permissao, pedir: vi.fn(() => pedido.promessa) }));
      await abrir();
      const botaoPedir = within(painel()).getByRole("button", { name: "Pedir permissão" });
      botaoPedir.focus();
      fireEvent.click(botaoPedir);
      await esperar();
      await pedido.responder({
        ok: false,
        erro: "provedor_fora",
        mensagem: "A Meta não respondeu.",
      });
      await esperar();
      expect(document.activeElement).toBe(caixa());
      expect(rolar).toHaveBeenCalledWith({ block: "nearest" });
      expect(rolar.mock.contexts.some((c) => c === caixa())).toBe(true);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("achado 4, sem nada em voo: o foco que caiu com a ação vai para o estado e fica nele quando a ação volta", async () => {
    const releitura = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockReturnValueOnce(releitura.promessa);
    const ligar = vi.fn(async () => ({
      ok: false,
      erro: "provedor_fora",
      mensagem: "A ElevenLabs não respondeu.",
    }));
    montarBanco(servidorFalso({ permissao, ligar }));
    await abrir();
    ligarAgora().focus();
    fireEvent.click(ligarAgora());
    await esperar();
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    expect(document.activeElement).toBe(caixa());
    await releitura.responder({ ok: true, estado: PODE_LIGAR });
    await esperar();
    expect(ligarAgora()).toBeEnabled();
    expect(document.activeElement).toBe(caixa());
  });

  it("o foco que já seguiu para outro lugar da janela (o Fechar) fica onde está quando a ação some", async () => {
    const releitura = adiado();
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockReturnValueOnce(releitura.promessa);
    const ligacao = adiado();
    montarBanco(servidorFalso({ permissao, ligar: vi.fn(() => ligacao.promessa) }));
    await abrir();
    fireEvent.click(ligarAgora());
    await esperar();
    within(painel()).getByRole("button", { name: "Fechar" }).focus();
    await ligacao.responder({ ok: false, erro: "provedor_fora", mensagem: "Não respondeu." });
    await esperar();
    expect(within(painel()).queryByRole("button", { name: "Ligar agora" })).toBeNull();
    expect(document.activeElement).toBe(within(painel()).getByRole("button", { name: "Fechar" }));
  });

  it("reabrir a janela começa do zero: a leitura certa da abertura apaga o alerta e devolve a ação", async () => {
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PODE_LIGAR })
      .mockResolvedValueOnce({ ok: false, erro: "falha", mensagem: null })
      .mockResolvedValue({ ok: true, estado: PODE_LIGAR });
    montarBanco(
      servidorFalso({
        permissao,
        ligar: vi.fn(async () => ({
          ok: false,
          erro: "tempo_esgotado",
          mensagem: TEMPO_ESGOTADO,
        })),
      }),
    );
    await abrir();
    fireEvent.click(ligarAgora());
    await esperar();
    expect(within(painel()).getByRole("button", { name: "Consultar de novo" })).toBeTruthy();
    await reabrir();
    expect(within(painel()).queryByRole("alert")).toBeNull();
    expect(ligarAgora()).toBeEnabled();
  });
});

describe("A folha do celular deixa o fundo inert (2ª revisão do Sol, PR #30)", () => {
  afterEach(() => {
    largura(1440);
    document.querySelectorAll("[data-toast]").forEach((el) => el.remove());
  });

  /** O botão no cabeçalho de uma conversa, com o fundo em volta (e um toast no body, fora da raiz). */
  function montarComFundo() {
    const avisar = vi.fn();
    const f = criarClienteFalso({ uid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const servidor = servidorFalso();
    const arvore = (comBotao: boolean) => (
      <QueryClientProvider client={qc}>
        <ProvedorDados fonte="banco" cliente={f.cliente}>
          <ServidorSaidaContexto.Provider value={servidor}>
            <section>
              <header>
                <button type="button" aria-label="Voltar para a lista de conversas" />
                {comBotao ? (
                  <BotaoLigar
                    conversaId="cv-1"
                    nome="Juliana"
                    telefone="5511988887777"
                    aoAvisar={avisar}
                  />
                ) : null}
                <button type="button" aria-label="Ficha do lead" />
              </header>
              <textarea aria-label="Escreva" />
            </section>
            <div inert data-ja-inert="">
              A lista, atrás da conversa cheia
            </div>
          </ServidorSaidaContexto.Provider>
        </ProvedorDados>
      </QueryClientProvider>
    );
    const r = render(arvore(true));
    const toast = document.createElement("div");
    toast.setAttribute("data-toast", "");
    document.body.appendChild(toast);
    return { tirarBotao: () => r.rerender(arvore(false)) };
  }

  const fundo = () => [
    screen.getByRole("button", { name: "Voltar para a lista de conversas", hidden: true }),
    screen.getByRole("button", { name: "Ficha do lead", hidden: true }),
    screen.getByRole("textbox", { name: "Escreva", hidden: true }),
    document.querySelector("[data-toast]")!,
  ];
  const inerte = (el: Element) => el.closest("[inert]") !== null;
  /** Os inert da página: depois de fechar, só o que já era. */
  const inertes = () =>
    Array.from(document.querySelectorAll("[inert]")).map((el) =>
      el.hasAttribute("data-ja-inert") ? "a lista" : el.outerHTML.slice(0, 40),
    );

  it("aberta no celular, o fundo inteiro fica inert, e a folha e o véu não", async () => {
    largura(390);
    montarComFundo();
    const ligar = screen.getByRole("button", { name: "Ligar para Juliana" });
    fireEvent.click(ligar);
    await esperar();
    for (const el of fundo()) expect(inerte(el), el.outerHTML.slice(0, 60)).toBe(true);
    // o botão Ligar fica atrás do véu, inert com o resto
    expect(inerte(ligar)).toBe(true);
    expect(inerte(painel())).toBe(false);
    expect(inerte(painel().previousElementSibling!)).toBe(false);
    // o que já era inert continua; dentro da folha, todos os controles seguem alcançáveis
    expect(document.querySelector("[data-ja-inert]")).toHaveAttribute("inert");
    // (focaveisDe deixa de fora o que está dentro de um inert: a folha inert daria zero)
    expect(focaveisDe(painel()).length).toBeGreaterThan(3);
  });

  it.each([
    ["Esc", () => fireEvent.keyDown(document, { key: "Escape" })],
    ["Fechar", () => fireEvent.click(within(painel()).getByRole("button", { name: "Fechar" }))],
    ["véu", () => fireEvent.click(painel().previousElementSibling!)],
    ["Ligar agora", () => fireEvent.click(ligarAgora())],
    [
      "Abrir o WhatsApp",
      () => {
        fireEvent.click(within(painel()).getByRole("radio", { name: "Pelo meu WhatsApp" }));
        fireEvent.click(within(painel()).getByRole("link", { name: "Abrir o WhatsApp" }));
      },
    ],
  ])("fechada pelo %s, o inert sai (e o que já era fica)", async (_nome, fechar) => {
    largura(390);
    montarComFundo();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    expect(inertes().length).toBeGreaterThan(1);
    fechar();
    await esperar();
    expect(painel()).toBeNull();
    expect(inertes()).toEqual(["a lista"]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ligar para Juliana" }));
  });

  it("desmontado com a folha aberta, o inert sai", async () => {
    largura(390);
    const { tirarBotao } = montarComFundo();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    expect(inertes().length).toBeGreaterThan(1);
    tirarBotao();
    await esperar();
    expect(inertes()).toEqual(["a lista"]);
    for (const el of fundo().slice(0, 3)) expect(inerte(el)).toBe(false);
  });

  it.each([900, 1100, 1279, 1440])(
    "em %i px a janela não é modal: nada fica inert (a ficha presa segue usável)",
    async (px) => {
      largura(px);
      montarComFundo();
      fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
      await esperar();
      expect(painel()).not.toHaveAttribute("aria-modal");
      expect(inertes()).toEqual(["a lista"]);
    },
  );
});

describe("A resposta do pedido não tira o foco de quem já seguiu (2ª revisão do Sol, PR #30)", () => {
  afterEach(() => {
    largura(1440);
  });

  const fechar = () => within(painel()).getByRole("button", { name: "Fechar" });

  async function pedirEIrParaOFechar() {
    const pedido = adiado();
    montarBanco(
      servidorFalso({
        permissao: vi.fn(async () => ({ ok: true, estado: PEDIR })),
        pedir: vi.fn(() => pedido.promessa),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
    const pedir = within(painel()).getByRole("button", { name: "Pedir permissão" });
    pedir.focus();
    fireEvent.click(pedir);
    await esperar();
    // com o pedido no caminho, a pessoa vai para o Fechar
    fechar().focus();
    return pedido;
  }

  it.each([320, 390, 1440])("o pedido aceito, em %i px: o foco fica no Fechar", async (px) => {
    largura(px);
    const pedido = await pedirEIrParaOFechar();
    await pedido.responder({ ok: true, estado: AGUARDANDO });
    await esperar();
    expect(painel()).toHaveTextContent("Aguardando o lead autorizar");
    expect(document.activeElement).toBe(fechar());
  });

  it.each([320, 390, 1440])("o pedido recusado, em %i px: o foco fica no Fechar", async (px) => {
    largura(px);
    const pedido = await pedirEIrParaOFechar();
    await pedido.responder({ ok: false, erro: "provedor_fora", mensagem: "A Meta não respondeu." });
    await esperar();
    expect(within(painel()).getByRole("alert")).toHaveTextContent("A Meta não respondeu.");
    expect(document.activeElement).toBe(fechar());
  });
});

describe("A janela do Ligar e a ficha presa, de 900 a 1279 px (revisão do Sol, PR #30)", () => {
  const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  afterEach(() => {
    largura(1440);
    vi.restoreAllMocks();
    if (original) Object.defineProperty(document, "elementFromPoint", original);
    else delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  });

  const caixa = (left: number, top: number, right: number, bottom: number) =>
    ({
      left,
      top,
      right,
      bottom,
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      toJSON: () => ({}),
    }) as DOMRect;
  const ficha = () => screen.queryByRole("dialog", { name: /^Ficha de / });

  it("abrir o Ligar, que fica por cima da ficha, não a recolhe; o campo de escrever, coberto por ela, ainda recolhe", async () => {
    largura(1100);
    render(
      <ProvedorPapel inicial="atendente">
        <ProvedorDados exemplo={() => exemplo(true)} progredirEnvios={false}>
          <TelaChat conversaInicial={idConversa("ricardo")} />
        </ProvedorDados>
      </ProvedorPapel>,
    );
    await esperar();
    // A geometria do Chromium em 1100 × 800 (o jsdom não mede): a ficha nos 340 px da direita, do fim
    // do cabeçalho para baixo; a janela do Ligar no cabeçalho estreito, por cima da ficha; o campo de
    // escrever embaixo, com a direita por baixo da ficha.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.hasAttribute("data-ancorada")) return caixa(736, 151, 1076, 780);
      if (this.closest("[data-lgr-painel]")) return caixa(660, 160, 1060, 400);
      if (this.tagName === "TEXTAREA") return caixa(600, 650, 1050, 760);
      return caixa(0, 0, 0, 0);
    });
    // quem fica por cima em cada ponto (o que o Chromium responde): a janela do Ligar onde ela está;
    // a ficha no resto da direita
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: (x: number, y: number) => {
        const p = document.querySelector("[data-lgr-painel]");
        if (p && x >= 660 && x <= 1060 && y >= 160 && y <= 400) return p;
        if (x >= 736 && y >= 151) return document.querySelector("[data-ancorada]");
        return document.body;
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ficha do lead" }));
    expect(ficha()).toHaveAttribute("data-ancorada");
    fireEvent.click(botaoLigar());
    await esperar();
    // o foco foi para o "Como ligar", dentro da janela do Ligar: a ficha fica
    expect(document.activeElement?.closest("[data-lgr-painel]")).not.toBeNull();
    expect(ficha()).toBeInTheDocument();
    within(painel()).getByRole("textbox", { name: "Objetivo da ligação (opcional)" }).focus();
    expect(ficha()).toBeInTheDocument();
    // fechado o Ligar, a ficha continua e o foco volta ao botão
    fireEvent.keyDown(document, { key: "Escape" });
    expect(painel()).toBeNull();
    expect(document.activeElement).toBe(botaoLigar());
    expect(ficha()).toBeInTheDocument();
    // a regra de sempre: o campo de escrever, por baixo da ficha, recolhe a ficha
    act(() => document.querySelector<HTMLElement>("textarea")!.focus());
    expect(ficha()).toBeNull();
  });
});

/**
 * A tela que muda de largura com a página aberta: o matchMedia avisa as media queries (o
 * useSyncExternalStore relê). Devolve quem muda a largura.
 */
function telaQueMuda(px: number) {
  let atual = px;
  const ouvintes = new Set<() => void>();
  const casa = (query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    const max = /max-width:\s*(\d+)px/.exec(query);
    return (!min || atual >= Number(min[1])) && (!max || atual <= Number(max[1]));
  };
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      get matches() {
        return casa(query);
      },
      media: query,
      onchange: null,
      addListener: (fn: () => void) => ouvintes.add(fn),
      removeListener: (fn: () => void) => ouvintes.delete(fn),
      addEventListener: (_t: string, fn: () => void) => ouvintes.add(fn),
      removeEventListener: (_t: string, fn: () => void) => ouvintes.delete(fn),
      dispatchEvent: () => false,
    }),
  });
  return (novo: number) =>
    act(() => {
      atual = novo;
      for (const fn of Array.from(ouvintes)) fn();
    });
}

describe("A Ficha e a folha do Ligar abertas juntas (3ª revisão do Sol, PR #30)", () => {
  afterEach(() => {
    largura(1440);
    document.body.style.overflow = "";
  });

  const ficha = () => screen.queryByRole("dialog", { name: /^Ficha de /, hidden: true });
  const fichaInert = () => !!ficha()?.closest("[inert]");
  const ativo = () => document.activeElement;
  /** Esc onde o foco está (como o navegador manda). */
  const esc = () => fireEvent.keyDown(ativo() ?? document.body, { key: "Escape" });

  /** O roteiro do Sol: em 700 px, o Ligar aberto e a Ficha aberta pelo teclado, por cima dele. */
  async function osDoisEm700() {
    const redimensionar = telaQueMuda(700);
    render(
      <ProvedorPapel inicial="atendente">
        <ProvedorDados exemplo={() => exemplo(true)} progredirEnvios={false}>
          <TelaChat conversaInicial={idConversa("ricardo")} />
        </ProvedorDados>
      </ProvedorPapel>,
    );
    await esperar();
    fireEvent.click(botaoLigar());
    await esperar();
    expect(painel()).not.toHaveAttribute("aria-modal");
    const botaoFicha = screen.getByRole("button", { name: "Ficha do lead" });
    botaoFicha.focus();
    fireEvent.click(botaoFicha);
    await esperar();
    expect(ficha()).toHaveAttribute("aria-modal", "true");
    expect(painel()).not.toBeNull();
    expect(ficha()!.contains(ativo())).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    return { redimensionar, botaoFicha };
  }

  it("em 390 px a folha fica por cima e recebe o foco; o 1º Esc fecha a folha e devolve a Ficha; o 2º fecha a Ficha e a página volta a rolar", async () => {
    const { redimensionar, botaoFicha } = await osDoisEm700();
    await redimensionar(390);
    await esperar();
    expect(painel()).toHaveAttribute("aria-modal", "true");
    expect(fichaInert()).toBe(true);
    // o foco não cai no body: vai para a folha, que é o topo
    expect(painel().contains(ativo())).toBe(true);
    esc();
    await esperar();
    expect(painel()).toBeNull();
    expect(ficha()).not.toBeNull();
    expect(fichaInert()).toBe(false);
    expect(ficha()!.contains(ativo())).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    esc();
    await esperar();
    expect(ficha()).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(document.querySelectorAll("[inert]:not([data-chat-lista])")).toHaveLength(0);
    expect(ativo()).toBe(botaoFicha);
  });

  it("em 390 px, o véu da folha fecha só a folha; a Ficha segue com o foco e a trava", async () => {
    const { redimensionar } = await osDoisEm700();
    await redimensionar(390);
    await esperar();
    fireEvent.click(painel().previousElementSibling!);
    await esperar();
    expect(painel()).toBeNull();
    expect(ficha()!.contains(ativo())).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    esc();
    await esperar();
    expect(document.body.style.overflow).toBe("");
  });

  it("de volta a 700 px com os dois abertos, a Ficha volta ao topo com o foco; fechadas as duas, nada fica travado", async () => {
    const { redimensionar, botaoFicha } = await osDoisEm700();
    await redimensionar(390);
    await esperar();
    await redimensionar(700);
    await esperar();
    expect(painel()).not.toHaveAttribute("aria-modal");
    expect(fichaInert()).toBe(false);
    expect(ficha()!.contains(ativo())).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    // e de novo para o celular: a folha volta ao topo
    await redimensionar(390);
    await esperar();
    expect(painel().contains(ativo())).toBe(true);
    await redimensionar(700);
    await esperar();
    esc();
    await esperar();
    expect(ficha()).toBeNull();
    expect(ativo()).toBe(botaoFicha);
    expect(document.body.style.overflow).toBe("");
    // a janela do computador ficou aberta embaixo; sem modal, o Esc é dela
    esc();
    await esperar();
    expect(painel()).toBeNull();
    expect(document.body.style.overflow).toBe("");
  });

  it("a Ficha fechada por cima da janela do computador (700 px): o Esc fecha só a Ficha", async () => {
    const { botaoFicha } = await osDoisEm700();
    (ativo() as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await esperar();
    expect(ficha()).toBeNull();
    expect(painel()).not.toBeNull();
    expect(ativo()).toBe(botaoFicha);
    expect(document.body.style.overflow).toBe("");
  });
});

function estado(extra: Partial<EstadoPermissaoDeLigar> = {}): EstadoPermissaoDeLigar {
  return {
    permissao: "nenhuma",
    expiraEm: null,
    podeLigar: false,
    podePedir: false,
    dentroDaJanela: false,
    motivo: null,
    pedido: null,
    pedirDeNovoEm: null,
    ...extra,
  };
}

describe("Os textos do painel", () => {
  it("cada motivo diz a regra e, quando há, quando dá de novo", () => {
    const agora = new Date("2026-11-17T15:00:00-03:00");
    const amanha = "2026-11-18T17:00:00.000Z";
    expect(
      textoDoPainel(estado({ podeLigar: true, permissao: "permanente" }), LEAD, agora),
    ).toMatchObject({
      acao: "ligar",
      detalhe: "O lead permitiu ligações sem prazo.",
    });
    expect(textoDoPainel(estado({ motivo: "pedir", podePedir: true }), LEAD, agora).acao).toBe(
      "pedir",
    );
    expect(
      textoDoPainel(estado({ motivo: "recusou", pedirDeNovoEm: amanha }), LEAD, agora),
    ).toMatchObject({
      acao: null,
      titulo: "O lead não permitiu ligações",
      detalhe: "Dá para pedir de novo 18/11, às 14:00.",
    });
    expect(textoDoPainel(estado({ motivo: "fora_da_janela" }), LEAD, agora).texto).toContain(
      "24 h depois da última mensagem do lead",
    );
    expect(textoDoPainel(estado({ motivo: "limite_de_pedidos" }), LEAD, agora).texto).toContain(
      "1 vez por dia e 2 vezes por semana",
    );
    expect(textoDoPainel(estado({ motivo: "ligacao_em_andamento" }), LEAD, agora).acao).toBeNull();
    // a Meta não deixa ligar agora, com a permissão valendo: nada de "tira a permissão" nem de pedir
    // de novo (revisão do Sol, PR #30); a hora em que libera, quando o estado traz
    const travada = textoDoPainel(
      estado({ motivo: "meta_nao_deixa", permissao: "permanente" }),
      LEAD,
      agora,
    );
    expect(travada).toMatchObject({
      acao: null,
      titulo: "A Meta não deixa ligar agora",
      detalhe: "Tente de novo mais tarde.",
    });
    expect(travada.texto).toContain("O lead já deu a permissão");
    expect(travada.texto).toContain("Não precisa pedir de novo.");
    expect(`${travada.titulo} ${travada.texto}`).not.toMatch(
      /tira a permissão|permitir de novo|bloqueou/,
    );
    expect(
      textoDoPainel(
        estado({ motivo: "meta_nao_deixa", permissao: "temporaria", ligarDeNovoEm: amanha }),
        LEAD,
        agora,
      ).detalhe,
    ).toBe("Dá para ligar de novo 18/11, às 14:00.");
    // aguardando: o servidor só sabe que mandou o pedido (a entrega é da Meta), então "enviado"
    const aguardando = textoDoPainel(
      estado({
        motivo: "aguardando_lead",
        pedido: { pedidoEm: amanha, resposta: null, permanente: null, respondidoEm: null },
      }),
      LEAD,
      agora,
    );
    expect(aguardando).toMatchObject({ acao: null, tom: "espera" });
    expect(aguardando.texto).toBe(
      "O pedido foi enviado pelo WhatsApp. Esta janela se atualiza sozinha quando o lead responder.",
    );
    expect(aguardando.texto).not.toContain("chegou");
    expect(textoFalhaSaida({ erro: "x", mensagem: "Frase do servidor." })).toBe(
      "Frase do servidor.",
    );
    // a ElevenLabs não confirmou a tempo: a ligação pode ter saído, então nada de "Ligar agora" de novo
    expect(podeRepetir({ erro: "tempo_esgotado" })).toBe(false);
    expect(podeRepetir({ erro: "provedor_fora" })).toBe(true);
    expect(podeRepetir(null)).toBe(true);
  });
});

describe("A janela cabe na tela (a estrutura do CSS; o jsdom não aplica @media nem mede)", () => {
  // Estes testes só garantem que cada regra está no bloco certo. A geometria (a ação à vista, o
  // segmento que quebra em 320 px, a folha sem rolar para o lado) foi conferida no Chromium com o Chat
  // do exemplo, em 320, 390, 1100 × 800, 1279 × 640 e 1440 × 900 (as fotos do PR #30). No computador,
  // a janela começa a ~146 px do alto e a coluna da conversa termina 20 px antes do fim da tela.
  const regras = regrasCss(
    readFileSync(
      path.resolve(__dirname, "../features/plataforma/chat/BotaoLigar.module.css"),
      "utf-8",
    ),
  );
  const regra = (seletor: string, contexto: string[] = []) => {
    const achadas = regras.filter(
      (r) => r.seletor === seletor && r.contexto.join(" | ") === contexto.join(" | "),
    );
    expect(achadas, `${contexto.join(" | ")} ${seletor}`).toHaveLength(1);
    return achadas[0]!;
  };
  const ordem = (seletor: string, contexto: string[]) => regras.indexOf(regra(seletor, contexto));

  it("no computador, a altura deixa o pé (a ação) dentro da coluna da conversa", () => {
    expect(regra(".lgrPainel").corpo).toContain("max-height: min(680px, calc(100dvh - 184px));");
  });

  it("abaixo de 900 px (a conversa em tela cheia), mais altura; a folha do celular vem depois e vale", () => {
    expect(regra(".lgrPainel", ["@media (max-width: 899px)"]).corpo).toBe(
      "max-height: min(680px, calc(100dvh - 96px));",
    );
    expect(regra(".lgrPainel", ["@media (max-width: 599px)"]).corpo).toContain(
      "max-height: 88dvh;",
    );
    expect(ordem(".lgrPainel", ["@media (max-width: 899px)"])).toBeLessThan(
      ordem(".lgrPainel", ["@media (max-width: 599px)"]),
    );
  });

  it("na tela baixa, a janela inteira rola e o pé fica preso embaixo", () => {
    const baixa = ["@media (max-height: 520px)"];
    expect(regra(".lgrPainel", baixa).corpo).toContain("overflow-y: auto;");
    expect(regra(".lgrCorpo", baixa).corpo).toBe("flex: none; overflow: visible;");
    expect(regra(".lgrPe", baixa).corpo).toBe("position: sticky; bottom: 0;");
  });

  it("o rótulo do segmento pode quebrar (não há nowrap), e as colunas encolhem até zero", () => {
    expect(regra(".lgrModo").corpo).toContain("grid-template-columns: repeat(2, minmax(0, 1fr));");
    expect(regra(".lgrSeg").corpo).toContain("min-width: 0;");
    expect(
      regras
        .filter((r) => r.seletor.startsWith(".lgrSeg"))
        .map((r) => r.corpo)
        .join(" "),
    ).not.toContain("nowrap");
  });
});

describe("As regras puras do Como ligar", () => {
  it("o agente padrão, o link do WhatsApp e o objetivo do pedido", () => {
    expect(agentePadrao(AGENTES)).toBe("ag-r");
    expect(agentePadrao([AGENTES[0]!, AGENTES[1]!])).toBe("ag-n");
    expect(agentePadrao([AGENTES[1]!])).toBeNull();
    // o Ativo pronto sem aviso vem antes do desatualizado, mesmo depois dele na lista (Opus, PR #26)
    const desatualizado = { ...AGENTES[2]!, id: "ag-d", nome: "Agenda", desatualizado: true };
    expect(agentePadrao([desatualizado, AGENTES[2]!])).toBe("ag-r");
    expect(agentePadrao([desatualizado, AGENTES[0]!])).toBe("ag-d");
    expect(linkWhatsApp("+55 (11) 98888-7777")).toBe("https://wa.me/5511988887777");
    expect(linkWhatsApp(null)).toBeNull();
    expect(linkWhatsApp("")).toBeNull();
    // só o internacional (E.164): curto, zerado ou longo demais não vira link (Sol, PR #26)
    expect(linkWhatsApp("123")).toBeNull();
    expect(linkWhatsApp("011988887777")).toBeNull();
    expect(linkWhatsApp("1".repeat(16))).toBeNull();
    expect(linkWhatsApp("BR.AbCdEf123")).toBeNull();
    expect(objetivoDoPedido("  x  ")).toBe("x");
    expect(objetivoDoPedido("   ")).toBeUndefined();
  });
});

describe("A camada de dados da saída", () => {
  it("confere cada agente da janela campo a campo", () => {
    expect(agenteParaLigarDe({ id: "a", nome: "A", uso: "outro" })).toBeNull();
    expect(
      agenteParaLigarDe({ id: "a", nome: "A", uso: "ligar", indisponivel: "novo_motivo" }),
    ).toEqual({
      id: "a",
      nome: "A",
      uso: "ligar",
      objetivo: "outro",
      atende: false,
      // um motivo desconhecido deixa o agente de fora (na dúvida, não liga)
      indisponivel: "nao_sincronizado",
      desatualizado: false,
    });
    expect(
      agenteParaLigarDe({
        id: "b",
        nome: "B",
        uso: "receber",
        indisponivel: null,
        desatualizado: true,
      }),
    ).toMatchObject({ indisponivel: null, desatualizado: true });
  });

  it("confere o estado campo a campo", () => {
    expect(estadoPermissaoDe({ permissao: "outra" })).toBeNull();
    expect(
      estadoPermissaoDe({
        permissao: "temporaria",
        expiraEm: "2026-11-24T12:00:00.000Z",
        podeLigar: true,
        podePedir: "sim",
        dentroDaJanela: true,
        motivo: "inventado",
        pedido: { pedidoEm: "2026-11-17T12:00:00.000Z", resposta: "aceitou", permanente: false },
        pedirDeNovoEm: null,
        ligarDeNovoEm: 5,
        segredo: "x",
      }),
    ).toEqual({
      permissao: "temporaria",
      expiraEm: "2026-11-24T12:00:00.000Z",
      podeLigar: true,
      podePedir: false,
      dentroDaJanela: true,
      motivo: null,
      pedido: {
        pedidoEm: "2026-11-17T12:00:00.000Z",
        resposta: "aceitou",
        permanente: false,
        respondidoEm: null,
      },
      pedirDeNovoEm: null,
      ligarDeNovoEm: null,
      pedidoPor: null,
      textoPedido: null,
      modeloPedido: null,
    });
    expect(
      estadoPermissaoDe({ permissao: "permanente", ligarDeNovoEm: "2026-11-18T17:00:00.000Z" })
        ?.ligarDeNovoEm,
    ).toBe("2026-11-18T17:00:00.000Z");
    // o pedido de permissão (decisão de 24/11/2026): a via, o texto e o estado do modelo
    expect(
      estadoPermissaoDe({
        permissao: "nenhuma",
        pedidoPor: "modelo",
        textoPedido: "Podemos ligar?",
        modeloPedido: { estado: "recusado", motivo: "a Meta achou o texto promocional" },
      }),
    ).toMatchObject({
      pedidoPor: "modelo",
      textoPedido: "Podemos ligar?",
      modeloPedido: { estado: "recusado", motivo: "a Meta achou o texto promocional" },
    });
    expect(
      estadoPermissaoDe({
        permissao: "nenhuma",
        pedidoPor: "sms",
        modeloPedido: { estado: "inventado" },
      }),
    ).toMatchObject({ pedidoPor: null, modeloPedido: null });
  });
});

// ---------- o pedido de permissão: a mensagem dentro das 24 h e o modelo fora delas ----------
// (spec, seções 3 e 6; decisão de 24/11/2026, opção A)

describe("O texto do pedido na janela do Ligar (banco)", () => {
  const PEDIR_MENSAGEM: EstadoPermissaoDeLigar = {
    ...PODE_LIGAR,
    permissao: "nenhuma",
    podeLigar: false,
    podePedir: true,
    motivo: "pedir",
    pedidoPor: "mensagem",
    textoPedido: "Texto padrão do admin: posso te ligar?",
  };
  const PEDIR_MODELO: EstadoPermissaoDeLigar = {
    ...PEDIR_MENSAGEM,
    dentroDaJanela: false,
    pedidoPor: "modelo",
    textoPedido: "Podemos te ligar pelo WhatsApp para falar do seu pedido?",
  };
  const AGUARDANDO_LEAD: EstadoPermissaoDeLigar = {
    ...PEDIR_MENSAGEM,
    podePedir: false,
    motivo: "aguardando_lead",
    pedidoPor: null,
    textoPedido: null,
    pedido: {
      pedidoEm: "2026-11-24T18:00:00.000Z",
      resposta: null,
      permanente: null,
      respondidoEm: null,
    },
  };
  const abrir = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await esperar();
  };
  const campoPedido = () => within(painel()).getByRole("textbox", { name: "Mensagem do pedido" });
  const botaoPedir = () => within(painel()).getByRole("button", { name: "Pedir permissão" });

  it("dentro das 24 h: o texto padrão se ajusta só para este lead, e o pedido leva a via e o texto aparado", async () => {
    const pedir = vi.fn(async () => ({ ok: true, estado: AGUARDANDO_LEAD }));
    const { servidor } = montarBanco(
      servidorFalso({
        permissao: vi.fn(async () => ({ ok: true, estado: PEDIR_MENSAGEM })),
        pedir,
      }),
    );
    await abrir();
    expect(campoPedido()).toHaveValue("Texto padrão do admin: posso te ligar?");
    expect(painel()).toHaveTextContent("que você pode ajustar só para este lead");
    expect(painel()).not.toHaveTextContent("A Meta pode cobrar");
    // sem ajuste, nada de "Voltar ao texto padrão"
    expect(within(painel()).queryByRole("button", { name: "Voltar ao texto padrão" })).toBeNull();
    fireEvent.change(campoPedido(), {
      target: { value: "  Oi, Juliana! Posso te ligar agora?  " },
    });
    expect(painel()).toHaveTextContent("34/1024");
    fireEvent.click(botaoPedir());
    await esperar();
    expect(servidor.pedir).toHaveBeenCalledWith("cv-1", {
      via: "mensagem",
      texto: "  Oi, Juliana! Posso te ligar agora?  ",
    });
    // o pedido saiu: o campo some, e o texto ajustado não volta num próximo pedido
    expect(within(painel()).queryByRole("textbox", { name: "Mensagem do pedido" })).toBeNull();
  });

  it("dentro das 24 h, sem ajuste: o pedido leva o texto que a tela mostrou (revisão do Sol, PR #40, achado 2)", async () => {
    const { servidor } = montarBanco(
      servidorFalso({
        permissao: vi.fn(async () => ({ ok: true, estado: PEDIR_MENSAGEM })),
        pedir: vi.fn(async () => ({ ok: true, estado: AGUARDANDO_LEAD })),
      }),
    );
    await abrir();
    fireEvent.click(botaoPedir());
    await esperar();
    // o admin pode mudar o padrão no meio: o lead recebe o que a janela mostrou
    expect(servidor.pedir).toHaveBeenCalledWith("cv-1", {
      via: "mensagem",
      texto: "Texto padrão do admin: posso te ligar?",
    });
  });

  it("o Voltar ao texto padrão desfaz o ajuste; vazio ou acima de 1.024 caracteres, o Pedir trava", async () => {
    const { servidor } = montarBanco(
      servidorFalso({ permissao: vi.fn(async () => ({ ok: true, estado: PEDIR_MENSAGEM })) }),
    );
    await abrir();
    fireEvent.change(campoPedido(), { target: { value: "Outro texto" } });
    fireEvent.click(within(painel()).getByRole("button", { name: "Voltar ao texto padrão" }));
    expect(campoPedido()).toHaveValue("Texto padrão do admin: posso te ligar?");
    fireEvent.change(campoPedido(), { target: { value: "   " } });
    expect(botaoPedir()).toBeDisabled();
    expect(campoPedido()).toHaveAccessibleDescription("Escreva o texto do pedido.");
    fireEvent.change(campoPedido(), { target: { value: "a".repeat(1025) } });
    expect(botaoPedir()).toBeDisabled();
    expect(campoPedido()).toHaveAttribute("aria-invalid", "true");
    expect(campoPedido()).toHaveAccessibleDescription(
      "O texto tem 1.025 caracteres; o limite da Meta é 1.024. Encurte para pedir.",
    );
    fireEvent.click(botaoPedir());
    await esperar();
    expect(servidor.pedir).not.toHaveBeenCalled();
    fireEvent.change(campoPedido(), { target: { value: "a".repeat(1024) } });
    expect(botaoPedir()).toBeEnabled();
  });

  it("a falha do pedido não apaga o texto ajustado; fechar a janela apaga", async () => {
    const permissao = vi.fn(async () => ({ ok: true, estado: PEDIR_MENSAGEM }));
    montarBanco(
      servidorFalso({
        permissao,
        pedir: vi.fn(async () => ({
          ok: false,
          erro: "provedor_fora",
          mensagem: "A Meta não respondeu como esperado.",
        })),
      }),
    );
    await abrir();
    fireEvent.change(campoPedido(), { target: { value: "Meu texto para a Juliana" } });
    fireEvent.click(botaoPedir());
    await esperar();
    await esperar();
    expect(painel()).toHaveTextContent("A Meta não respondeu como esperado.");
    expect(campoPedido()).toHaveValue("Meu texto para a Juliana");
    fireEvent.click(within(painel()).getByRole("button", { name: "Fechar" }));
    await abrir();
    expect(campoPedido()).toHaveValue("Texto padrão do admin: posso te ligar?");
  });

  it("fora das 24 h (opção A): o texto do modelo aprovado, sem edição, com o custo; o pedido leva a via do modelo", async () => {
    const { servidor } = montarBanco(
      servidorFalso({
        permissao: vi.fn(async () => ({ ok: true, estado: PEDIR_MODELO })),
        pedir: vi.fn(async () => ({ ok: true, estado: AGUARDANDO_LEAD })),
      }),
    );
    await abrir();
    expect(within(painel()).queryByRole("textbox", { name: "Mensagem do pedido" })).toBeNull();
    const citacao = painel().querySelector("blockquote")!;
    expect(citacao).toHaveTextContent("Podemos te ligar pelo WhatsApp para falar do seu pedido?");
    expect(painel()).toHaveTextContent(
      "Fora desse prazo, a Ciranda manda o modelo aprovado pela Meta",
    );
    expect(painel()).toHaveTextContent("Texto aprovado pela Meta: não muda aqui.");
    expect(painel()).toHaveTextContent("Ligações → Ajustes");
    // a Meta pode não cobrar (a janela gratuita de anúncio): reconferência do Sol, PR #40, item 5
    expect(painel()).toHaveTextContent("A Meta pode cobrar por este pedido.");
    fireEvent.click(botaoPedir());
    await esperar();
    // o texto que a janela mostrou: o servidor confere que é o aprovado (achado 2)
    expect(servidor.pedir).toHaveBeenCalledWith("cv-1", {
      via: "modelo",
      texto: "Podemos te ligar pelo WhatsApp para falar do seu pedido?",
    });
  });

  it("fora das 24 h, o modelo em análise ou recusado: a janela diz por quê, sem o botão de pedir", async () => {
    for (const [modeloPedido, trecho] of [
      [{ estado: "em_analise", motivo: null }, "ainda está em análise na Meta (leva até 24 h)"],
      [
        { estado: "recusado", motivo: "a Meta achou o texto promocional" },
        "a Meta recusou o modelo (a Meta achou o texto promocional)",
      ],
      [{ estado: "sem_modelo", motivo: null }, "o modelo ainda não foi criado"],
      [{ estado: "sem_waba", motivo: null }, "falta o ID da conta do WhatsApp Business"],
    ] as const) {
      montarBanco(
        servidorFalso({
          permissao: vi.fn(async () => ({
            ok: true,
            estado: {
              ...PEDIR_MODELO,
              podePedir: false,
              motivo: "fora_da_janela",
              pedidoPor: null,
              textoPedido: null,
              modeloPedido,
            },
          })),
        }),
      );
      await abrir();
      expect(painel()).toHaveTextContent("O pedido fora das 24 h não está pronto");
      expect(painel()).toHaveTextContent(trecho);
      expect(painel()).toHaveTextContent(
        "Se o lead escrever, dá para pedir na hora, como mensagem.",
      );
      expect(within(painel()).queryByRole("button", { name: "Pedir permissão" })).toBeNull();
      cleanup();
    }
  });

  it("a janela de 24 h mudou no meio (pedido_mudou): o alerta fica, e a janela relê e mostra o jeito novo", async () => {
    const permissao = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, estado: PEDIR_MENSAGEM })
      .mockResolvedValue({ ok: true, estado: PEDIR_MODELO });
    const mensagem =
      "A janela de 24 h do lead fechou enquanto você decidia. Agora o pedido sai pelo modelo aprovado pela Meta: confira o texto e peça de novo.";
    montarBanco(
      servidorFalso({
        permissao,
        pedir: vi.fn(async () => ({ ok: false, erro: "pedido_mudou", mensagem })),
      }),
    );
    await abrir();
    fireEvent.click(botaoPedir());
    await esperar();
    await esperar();
    expect(permissao).toHaveBeenCalledTimes(2);
    expect(painel()).toHaveTextContent(mensagem);
    expect(painel().querySelector("blockquote")).toHaveTextContent(
      "Podemos te ligar pelo WhatsApp para falar do seu pedido?",
    );
    expect(within(painel()).queryByRole("textbox", { name: "Mensagem do pedido" })).toBeNull();
  });
});

describe("Os textos do painel do pedido (decisão de 24/11/2026)", () => {
  it("na mensagem, o texto editável; no modelo, a citação, o aviso de que não muda e o custo", () => {
    const agora = new Date("2026-11-24T15:00:00-03:00");
    const mensagem = textoDoPainel(
      estado({ motivo: "pedir", podePedir: true, pedidoPor: "mensagem", textoPedido: "Oi?" }),
      LEAD,
      agora,
    );
    expect(mensagem).toMatchObject({ acao: "pedir", citacao: null, editavel: "Oi?" });
    // sem o texto (um estado de antes), o padrão do produto
    expect(textoDoPainel(estado({ motivo: "pedir", podePedir: true }), LEAD, agora).editavel).toBe(
      TEXTO_PEDIDO_LEAD,
    );
    const modelo = textoDoPainel(
      estado({ motivo: "pedir", podePedir: true, pedidoPor: "modelo", textoPedido: "Aprovado" }),
      LEAD,
      agora,
    );
    expect(modelo).toMatchObject({
      acao: "pedir",
      citacao: "Aprovado",
      editavel: null,
      custo: "A Meta pode cobrar por este pedido.",
    });
    expect(
      textoDoPainel(
        estado({ motivo: "fora_da_janela", modeloPedido: { estado: "em_analise", motivo: null } }),
        LEAD,
        agora,
      ),
    ).toMatchObject({
      acao: null,
      tom: "espera",
      titulo: "O pedido fora das 24 h não está pronto",
    });
  });
});
