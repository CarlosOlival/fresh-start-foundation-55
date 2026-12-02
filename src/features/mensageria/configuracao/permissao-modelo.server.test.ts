import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Fetch } from "@/features/servidor/http";

import type { ContextoUsuario } from "../configuracao.server";
import {
  CHAVE_PERMISSAO,
  TEXTO_PEDIDO_PADRAO,
  comUltimoNome,
  lerPermissaoGravada,
  type ConexaoUsada,
  type ModeloGravado,
  type PermissaoGravada,
} from "../ligacoes/pedido-permissao";
import type { ConexaoServidor } from "../nucleo/tipos";

// O texto padrão e o modelo da Meta do pedido de permissão (spec, seção 3,
// decisão de 24/11/2026): o banco (conexoes.parametros.ligacoesPermissao) em memória e a Meta
// simulada. Nenhuma conta real da Meta.

const falso = vi.hoisted(() => ({
  admin: true,
  parametros: {} as Record<string, unknown>,
  /** As gravações de parametros.ligacoesPermissao, na ordem. */
  gravacoes: [] as PermissaoGravada[],
  /** A gravação perde a trava (outro gravou no meio) ou a conexão caiu. */
  gravarFalha: null as null | "perdeu" | "conexao_com_problema",
  /** Roda depois de cada gravação aplicada (a resposta do banco que demora). */
  depoisDeGravar: null as null | ((n: number) => void),
  /** A conexão ainda ativa no banco (a troca de número desativa a antiga). */
  ativa: true,
}));

vi.mock("../configuracao.server", () => ({
  membroAdmin: async () => (falso.admin ? "m-admin" : null),
}));
vi.mock("../nucleo/conexoes.server", () => ({
  conexaoAtiva: async () => conexao(),
}));
vi.mock("./permissao-banco.server", async () => {
  const { lerPermissaoGravada: ler, linhaNaoAceita } = await import("../ligacoes/pedido-permissao");
  return {
    gravarPermissaoPedido: async (
      _id: string,
      mudar: (atual: PermissaoGravada) => PermissaoGravada | null,
      opcoes: { usada?: ConexaoUsada | null } = {},
    ) => {
      if (falso.gravarFalha) return { ok: false, motivo: falso.gravarFalha };
      // a mesma conferência da gravação real: ativa, e com o WABA e o número de quem grava
      const linha = {
        status: "conectada",
        ativa: falso.ativa,
        parametros: falso.parametros,
        id_externo: "106540352242922",
      };
      const recusa = linhaNaoAceita(linha, opcoes.usada ?? null);
      if (recusa) return { ok: false, motivo: recusa };
      const atual = ler(falso.parametros);
      const novo = mudar(atual);
      if (!novo) return { ok: true, gravada: atual, mudou: false };
      falso.parametros = { ...falso.parametros, ligacoesPermissao: structuredClone(novo) };
      falso.gravacoes.push(structuredClone(novo));
      falso.depoisDeGravar?.(falso.gravacoes.length);
      return { ok: true, gravada: novo, mudou: true };
    },
  };
});

import {
  enviarModeloDoPedidoLogica,
  pedidoDeLigacaoLogica,
  prepararModeloNaAtivacao,
  salvarTextoDoPedidoLogica,
} from "./permissao-modelo.server";

const TOKEN = "EAAG-token-TOKEN_MODELO_123";
const WABA = "998877665544";
const ID = "546151681022936";
const GRAPH = "https://graph.facebook.com/v26.0";
const AGORA = Date.parse("2026-11-24T15:00:00.000Z");
const CTX = { supabase: {}, userId: "u-1" } as unknown as ContextoUsuario;

const CRIAR = `POST ${GRAPH}/${WABA}/message_templates`;
const LER = `GET ${GRAPH}/${ID}?fields=id%2Cname%2Clanguage%2Cstatus%2Ccategory%2Crejected_reason%2Ccomponents`;
const EDITAR = `POST ${GRAPH}/${ID}`;
const PHONE = "106540352242922";
/** O número na conta (WABA): a criação confere antes (revisão do Sol, PR #40, achado 7). */
const NUMEROS = `GET ${GRAPH}/${WABA}/phone_numbers?fields=id&limit=100`;
const buscar = (nome: string) =>
  `GET ${GRAPH}/${WABA}/message_templates?name=${nome}&fields=id%2Cname%2Clanguage%2Cstatus%2Ccategory%2Crejected_reason%2Ccomponents&limit=100`;

function conexao(): ConexaoServidor {
  return {
    id: "cx-1",
    gateway: "meta",
    id_externo: "106540352242922",
    parametros: structuredClone(falso.parametros),
    segredos: { token: TOKEN },
    oficial: true,
  };
}

type Resposta = { status: number; corpo?: unknown };
function rede(respostas: Record<string, Resposta | Resposta[]>) {
  const chamadas: { chave: string; corpo: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    const chave = `${init?.method ?? "GET"} ${url}`;
    chamadas.push({ chave, corpo: init?.body ? JSON.parse(String(init.body)) : undefined });
    const r0 = respostas[chave];
    // o número na conta, por padrão
    const r =
      (Array.isArray(r0) ? r0.shift() : r0) ??
      (chave === NUMEROS ? { status: 200, corpo: { data: [{ id: PHONE }] } } : undefined);
    if (!r) throw new Error(`pedido não esperado: ${chave}`);
    const texto = r.corpo === undefined ? "" : JSON.stringify(r.corpo);
    return { status: r.status, text: async () => texto } as unknown as Response;
  };
  return { fetch, chamadas };
}

function modeloMeta(o: Record<string, unknown> = {}, texto = TEXTO_PEDIDO_PADRAO): Resposta {
  return {
    status: 200,
    corpo: {
      id: ID,
      name: "pedido_permissao_ligacao",
      language: "pt_BR",
      status: "APPROVED",
      category: "UTILITY",
      components: [{ type: "BODY", text: texto }, { type: "CALL_PERMISSION_REQUEST" }],
      ...o,
    },
  };
}

function gravado(o: Partial<ModeloGravado> = {}): ModeloGravado {
  return {
    wabaId: WABA,
    id: ID,
    nome: "pedido_permissao_ligacao",
    idioma: "pt_BR",
    texto: TEXTO_PEDIDO_PADRAO,
    enviadoEm: "2026-11-20T10:00:00.000Z",
    edicoes: [],
    revisao: 1,
    ...o,
  };
}

function comPermissao(p: Partial<PermissaoGravada>) {
  falso.parametros = {
    ...falso.parametros,
    [CHAVE_PERMISSAO]: { versao: 1, texto: null, modelo: null, atualizadoEm: "x", ...p },
  };
}

let erros: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  falso.admin = true;
  falso.parametros = { phoneId: "106540352242922", wabaId: WABA };
  falso.gravacoes = [];
  falso.gravarFalha = null;
  falso.depoisDeGravar = null;
  falso.ativa = true;
  erros = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  // o token nunca vai ao log
  for (const c of erros.mock.calls) expect(JSON.stringify(c)).not.toContain(TOKEN);
  erros.mockRestore();
});

// ---------- a ativação ----------

describe("prepararModeloNaAtivacao", () => {
  it("cria o modelo com o texto padrão, sem esperar a aprovação, e o guarda", async () => {
    const { fetch, chamadas } = rede({
      [CRIAR]: { status: 200, corpo: { id: ID, status: "PENDING", category: "UTILITY" } },
    });
    await prepararModeloNaAtivacao(conexao(), { fetch, agoraMs: AGORA });
    // antes de criar, o número na conta (achado 7 da revisão do Sol, PR #40)
    expect(chamadas.map((c) => c.chave)).toEqual([NUMEROS, CRIAR]);
    expect(chamadas[1]!.corpo).toEqual({
      name: "pedido_permissao_ligacao",
      language: "pt_BR",
      category: "UTILITY",
      components: [
        { type: "body", text: TEXTO_PEDIDO_PADRAO },
        { type: "call_permission_request" },
      ],
    });
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({
      wabaId: WABA,
      id: ID,
      nome: "pedido_permissao_ligacao",
      idioma: "pt_BR",
      texto: TEXTO_PEDIDO_PADRAO,
      edicoes: [],
    });
  });

  it("sem o ID da conta do WhatsApp Business: não chama a Meta nem lança (o cartão mostra o que falta)", async () => {
    delete falso.parametros["wabaId"];
    const { fetch, chamadas } = rede({});
    await prepararModeloNaAtivacao(conexao(), { fetch, agoraMs: AGORA });
    expect(chamadas).toHaveLength(0);
    expect(falso.gravacoes).toHaveLength(0);
    expect(erros).toHaveBeenCalledWith("ligacoes_ativar_modelo_sem_waba");
  });

  it("a Meta recusa (o token sem a permissão dos modelos): não lança, só o código no log", async () => {
    const { fetch } = rede({ [CRIAR]: { status: 403, corpo: { error: { code: 200 } } } });
    await expect(
      prepararModeloNaAtivacao(conexao(), { fetch, agoraMs: AGORA }),
    ).resolves.toBeUndefined();
    expect(lerPermissaoGravada(falso.parametros).modelo).toBeNull();
    expect(erros).toHaveBeenCalledWith("ligacoes_ativar_modelo_falhou", "sem_permissao_modelos");
  });

  it("a rede cai: não lança", async () => {
    const fetch: Fetch = async () => {
      throw new Error("rede");
    };
    await expect(
      prepararModeloNaAtivacao(conexao(), { fetch, agoraMs: AGORA }),
    ).resolves.toBeUndefined();
  });

  it("já há modelo desta conta (a reativação): não cria outro", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch, chamadas } = rede({});
    await prepararModeloNaAtivacao(conexao(), { fetch, agoraMs: AGORA });
    expect(chamadas).toHaveLength(0);
  });

  it("o modelo gravado é de outra conta (o WABA mudou): cria nesta", async () => {
    comPermissao({ modelo: gravado({ wabaId: "111111" }) });
    const { fetch, chamadas } = rede({
      [CRIAR]: { status: 200, corpo: { id: ID, status: "PENDING", category: "UTILITY" } },
    });
    await prepararModeloNaAtivacao(conexao(), { fetch, agoraMs: AGORA });
    expect(chamadas.map((c) => c.chave)).toEqual([NUMEROS, CRIAR]);
    expect(lerPermissaoGravada(falso.parametros).modelo?.wabaId).toBe(WABA);
  });

  it("o nome ocupado por um pedido de permissão em pt_BR (uma criação que estourou o prazo): adota", async () => {
    const { fetch, chamadas } = rede({
      [CRIAR]: { status: 400, corpo: { error: { code: 100, error_subcode: 2388024 } } },
      [buscar("pedido_permissao_ligacao")]: {
        status: 200,
        corpo: { data: [modeloMeta({ status: "PENDING" }).corpo] },
      },
    });
    await prepararModeloNaAtivacao(conexao(), { fetch, agoraMs: AGORA });
    expect(chamadas.map((c) => c.chave)).toEqual([
      NUMEROS,
      CRIAR,
      buscar("pedido_permissao_ligacao"),
    ]);
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({
      id: ID,
      nome: "pedido_permissao_ligacao",
    });
  });

  it("o nome ocupado por outro modelo (sem o pedido de permissão): tenta o nome seguinte", async () => {
    const { fetch, chamadas } = rede({
      [CRIAR]: [
        { status: 400, corpo: { error: { code: 100, error_subcode: 2388024 } } },
        { status: 200, corpo: { id: "777777", status: "PENDING", category: "UTILITY" } },
      ],
      [buscar("pedido_permissao_ligacao")]: {
        status: 200,
        corpo: {
          data: [
            {
              id: "555555",
              name: "pedido_permissao_ligacao",
              language: "pt_BR",
              status: "APPROVED",
              components: [{ type: "BODY", text: "Outra coisa" }],
            },
          ],
        },
      },
    });
    await prepararModeloNaAtivacao(conexao(), { fetch, agoraMs: AGORA });
    expect(chamadas.map((c) => c.chave)).toEqual([
      NUMEROS,
      CRIAR,
      buscar("pedido_permissao_ligacao"),
      CRIAR,
    ]);
    expect((chamadas[3]!.corpo as { name: string }).name).toBe("pedido_permissao_ligacao_2");
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({
      id: "777777",
      nome: "pedido_permissao_ligacao_2",
    });
  });
});

// ---------- o cartão ----------

describe("pedidoDeLigacao (o cartão)", () => {
  it("só o admin", async () => {
    falso.admin = false;
    expect(await pedidoDeLigacaoLogica(CTX, { agoraMs: AGORA })).toMatchObject({
      ok: false,
      erro: "sem_acesso",
    });
  });

  it("sem o ID da conta: sem_waba, sem ir à Meta, com o texto do produto", async () => {
    delete falso.parametros["wabaId"];
    const { fetch, chamadas } = rede({});
    const r = await pedidoDeLigacaoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toEqual({
      ok: true,
      pedido: {
        texto: TEXTO_PEDIDO_PADRAO,
        doProduto: true,
        modelo: {
          estado: "sem_waba",
          motivo: null,
          texto: null,
          categoria: null,
          editarDeNovoEm: null,
        },
        modeloDesatualizado: false,
      },
    });
    expect(chamadas).toHaveLength(0);
  });

  it("aprovado: o estado lido na Meta agora, com a categoria", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch } = rede({ [LER]: modeloMeta({ category: "MARKETING" }) });
    const r = await pedidoDeLigacaoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({
      ok: true,
      pedido: {
        modelo: { estado: "aprovado", texto: TEXTO_PEDIDO_PADRAO, categoria: "marketing" },
        modeloDesatualizado: false,
      },
    });
  });

  it("recusado: o motivo da Meta em português", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch } = rede({
      [LER]: modeloMeta({ status: "REJECTED", rejected_reason: "PROMOTIONAL" }),
    });
    const r = await pedidoDeLigacaoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({
      ok: true,
      pedido: { modelo: { estado: "recusado", motivo: "a Meta achou o texto promocional" } },
    });
  });

  it("em análise, e o texto padrão já é outro: modeloDesatualizado", async () => {
    comPermissao({ texto: "Texto novo do admin", modelo: gravado() });
    const { fetch } = rede({ [LER]: modeloMeta({ status: "PENDING" }) });
    const r = await pedidoDeLigacaoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({
      ok: true,
      pedido: {
        texto: "Texto novo do admin",
        doProduto: false,
        modelo: { estado: "em_analise", texto: TEXTO_PEDIDO_PADRAO },
        modeloDesatualizado: true,
      },
    });
  });

  it("o modelo sumiu da Meta (apagado no Gerenciador): sem_modelo, e a Ciranda o esquece", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch } = rede({ [LER]: { status: 404, corpo: { error: { code: 803 } } } });
    const r = await pedidoDeLigacaoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, pedido: { modelo: { estado: "sem_modelo" } } });
    expect(lerPermissaoGravada(falso.parametros).modelo).toBeNull();
  });

  it("a Meta fora: nao_conferido, sem apagar nada", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch } = rede({ [LER]: { status: 500, corpo: { error: { code: 2 } } } });
    const r = await pedidoDeLigacaoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, pedido: { modelo: { estado: "nao_conferido" } } });
    expect(lerPermissaoGravada(falso.parametros).modelo?.id).toBe(ID);
  });
});

// ---------- salvar o texto ----------

describe("salvarTextoDoPedido", () => {
  it("texto vazio, grande demais ou com {{ }}: texto_invalido, sem gravar nem ir à Meta", async () => {
    const { fetch, chamadas } = rede({});
    for (const texto of ["   ", "x".repeat(1025), "Oi {{1}}, podemos ligar?"]) {
      const r = await salvarTextoDoPedidoLogica(CTX, { texto }, { fetch, agoraMs: AGORA });
      expect(r).toMatchObject({ ok: false, erro: "texto_invalido" });
    }
    expect(chamadas).toHaveLength(0);
    expect(falso.gravacoes).toHaveLength(0);
  });

  it("aprovado e sem edição recente: grava o texto e edita o modelo (volta para a análise), contando a edição", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch, chamadas } = rede({
      [LER]: modeloMeta(),
      [EDITAR]: { status: 200, corpo: { success: true } },
    });
    const r = await salvarTextoDoPedidoLogica(
      CTX,
      { texto: "  Posso te ligar pelo WhatsApp?  " },
      { fetch, agoraMs: AGORA },
    );
    expect(r).toMatchObject({
      ok: true,
      pedido: {
        texto: "Posso te ligar pelo WhatsApp?",
        doProduto: false,
        modelo: { estado: "em_analise", texto: "Posso te ligar pelo WhatsApp?" },
        modeloDesatualizado: false,
      },
    });
    expect(r).not.toHaveProperty("aviso");
    expect(chamadas.map((c) => c.chave)).toEqual([LER, EDITAR]);
    expect(chamadas[1]!.corpo).toEqual({
      components: [
        { type: "body", text: "Posso te ligar pelo WhatsApp?" },
        { type: "call_permission_request" },
      ],
    });
    const g = lerPermissaoGravada(falso.parametros);
    expect(g.texto).toBe("Posso te ligar pelo WhatsApp?");
    expect(g.modelo).toMatchObject({
      texto: "Posso te ligar pelo WhatsApp?",
      edicoes: [new Date(AGORA).toISOString()],
    });
  });

  it("aprovado e já editado nas últimas 24 h: o texto vale dentro das 24 h, e o aviso diz quando dá para mandar", async () => {
    const ontem = new Date(AGORA - 3 * 3_600_000).toISOString();
    comPermissao({ modelo: gravado({ edicoes: [ontem] }) });
    const { fetch, chamadas } = rede({ [LER]: modeloMeta() });
    const r = await salvarTextoDoPedidoLogica(
      CTX,
      { texto: "Texto de hoje" },
      { fetch, agoraMs: AGORA },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pedido).toMatchObject({
      texto: "Texto de hoje",
      modelo: {
        estado: "aprovado",
        editarDeNovoEm: new Date(AGORA + 21 * 3_600_000).toISOString(),
      },
      modeloDesatualizado: true,
    });
    expect(r.aviso).toContain("1 vez por dia e 10 vezes por mês");
    expect(r.aviso).toContain("em 25/11, às 09:00");
    expect(chamadas.map((c) => c.chave)).toEqual([LER]);
    expect(lerPermissaoGravada(falso.parametros).texto).toBe("Texto de hoje");
  });

  it("aprovado com 10 edições em 30 dias: o limite do mês", async () => {
    const edicoes = Array.from({ length: 10 }, (_, i) =>
      new Date(AGORA - (29 - i) * 86_400_000).toISOString(),
    );
    comPermissao({ modelo: gravado({ edicoes }) });
    const { fetch, chamadas } = rede({ [LER]: modeloMeta() });
    const r = await salvarTextoDoPedidoLogica(CTX, { texto: "Outro" }, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, pedido: { modeloDesatualizado: true } });
    expect(chamadas.map((c) => c.chave)).toEqual([LER]);
  });

  it("a Meta recusa a edição pelo limite (2388039, uma edição fora da Ciranda): o texto fica, com o aviso", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch } = rede({
      [LER]: modeloMeta(),
      [EDITAR]: { status: 400, corpo: { error: { code: 100, error_subcode: 2388039 } } },
    });
    const r = await salvarTextoDoPedidoLogica(CTX, { texto: "Outro" }, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, pedido: { texto: "Outro", modeloDesatualizado: true } });
    if (r.ok) expect(r.aviso).toContain("A Meta deixa editar o modelo aprovado");
  });

  it("em análise: não edita (a Meta não deixa), e o aviso explica", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch, chamadas } = rede({ [LER]: modeloMeta({ status: "PENDING" }) });
    const r = await salvarTextoDoPedidoLogica(CTX, { texto: "Outro" }, { fetch, agoraMs: AGORA });
    expect(chamadas.map((c) => c.chave)).toEqual([LER]);
    if (!r.ok) throw new Error("devia salvar");
    expect(r.aviso).toContain("em análise");
    expect(r.pedido.modeloDesatualizado).toBe(true);
  });

  it("recusado: edita sem limite e não conta a edição", async () => {
    comPermissao({ modelo: gravado({ edicoes: [new Date(AGORA - 3_600_000).toISOString()] }) });
    const { fetch, chamadas } = rede({
      [LER]: modeloMeta({ status: "REJECTED", rejected_reason: "PROMOTIONAL" }),
      [EDITAR]: { status: 200, corpo: { success: true } },
    });
    const r = await salvarTextoDoPedidoLogica(CTX, { texto: "Outro" }, { fetch, agoraMs: AGORA });
    expect(chamadas.map((c) => c.chave)).toEqual([LER, EDITAR]);
    expect(r).toMatchObject({ ok: true, pedido: { modelo: { estado: "em_analise" } } });
    expect(lerPermissaoGravada(falso.parametros).modelo?.edicoes).toHaveLength(1);
  });

  it("sem o ID da conta: o texto fica, e o aviso pede o ID", async () => {
    delete falso.parametros["wabaId"];
    const { fetch, chamadas } = rede({});
    const r = await salvarTextoDoPedidoLogica(CTX, { texto: "Outro" }, { fetch, agoraMs: AGORA });
    expect(chamadas).toHaveLength(0);
    if (!r.ok) throw new Error("devia salvar");
    expect(r.aviso).toContain("ID da conta do WhatsApp Business");
    expect(lerPermissaoGravada(falso.parametros).texto).toBe("Outro");
  });

  it("o texto do produto de volta: guarda null (o padrão do produto)", async () => {
    comPermissao({ texto: "Antigo", modelo: gravado() });
    const { fetch } = rede({ [LER]: modeloMeta() });
    const r = await salvarTextoDoPedidoLogica(
      CTX,
      { texto: TEXTO_PEDIDO_PADRAO },
      { fetch, agoraMs: AGORA },
    );
    expect(r).toMatchObject({ ok: true, pedido: { doProduto: true, modeloDesatualizado: false } });
    expect(lerPermissaoGravada(falso.parametros).texto).toBeNull();
  });

  it("a conexão caída: não grava (o atualizado_em é a hora da queda)", async () => {
    falso.gravarFalha = "conexao_com_problema";
    const { fetch } = rede({});
    const r = await salvarTextoDoPedidoLogica(CTX, { texto: "Outro" }, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "conexao_com_problema" });
  });
});

// ---------- criar ou mandar de novo (o botão) ----------

describe("enviarModeloDoPedido", () => {
  it("sem modelo (quem ativou antes): cria com o texto padrão de agora", async () => {
    comPermissao({ texto: "Texto do admin" });
    const { fetch, chamadas } = rede({
      [CRIAR]: { status: 200, corpo: { id: ID, status: "PENDING", category: "UTILITY" } },
    });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({
      ok: true,
      pedido: { modelo: { estado: "em_analise", texto: "Texto do admin" } },
    });
    const criar = chamadas.find((c) => c.chave === CRIAR)!;
    expect((criar.corpo as { components: { text?: string }[] }).components[0]!.text).toBe(
      "Texto do admin",
    );
  });

  it("sem o ID da conta: sem_waba", async () => {
    delete falso.parametros["wabaId"];
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch: rede({}).fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "sem_waba" });
  });

  it("criado na Meta e não guardado aqui: erro honesto (a próxima tentativa adota pelo nome)", async () => {
    falso.gravarFalha = "perdeu";
    const { fetch } = rede({
      [CRIAR]: { status: 200, corpo: { id: ID, status: "PENDING", category: "UTILITY" } },
    });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
  });

  it("o mesmo texto no modelo: nada a mandar", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch, chamadas } = rede({ [LER]: modeloMeta() });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, pedido: { modelo: { estado: "aprovado" } } });
    expect(chamadas.map((c) => c.chave)).toEqual([LER]);
  });
});

// ---------- a revisão do Sol no PR #40 ----------

describe("revisão do Sol, PR #40", () => {
  it("achado 3: duas edições ao mesmo tempo; a 2ª não mexe no modelo enquanto a 1ª espera a Meta, e o banco fica com o texto que está lá", async () => {
    comPermissao({ modelo: gravado() });
    let liberar: () => void = () => {};
    const editadas: string[] = [];
    const fetch: Fetch = async (url, init) => {
      const chave = `${init?.method ?? "GET"} ${url}`;
      const corpo = (r: Resposta) =>
        ({ status: r.status, text: async () => JSON.stringify(r.corpo) }) as unknown as Response;
      if (chave === LER) return corpo(modeloMeta());
      if (chave === EDITAR) {
        const texto = (JSON.parse(String(init!.body)) as { components: { text?: string }[] })
          .components[0]!.text!;
        editadas.push(texto);
        // a 1ª edição espera a Meta até o teste liberar
        if (editadas.length === 1) await new Promise<void>((ok) => (liberar = ok));
        return corpo({ status: 200, corpo: { success: true } });
      }
      throw new Error(`pedido não esperado: ${chave}`);
    };
    const esperar = async () => {};
    const a = salvarTextoDoPedidoLogica(
      CTX,
      { texto: "Texto A" },
      { fetch, agoraMs: AGORA, esperar },
    );
    await vi.waitFor(() => expect(editadas).toEqual(["Texto A"]));
    const b = await salvarTextoDoPedidoLogica(
      CTX,
      { texto: "Texto B" },
      { fetch, agoraMs: AGORA + 1000, esperar },
    );
    // a 2ª salva o texto, mas não edita o modelo: a 1ª está no meio
    expect(editadas).toEqual(["Texto A"]);
    if (!b.ok) throw new Error("devia salvar o texto");
    expect(b.aviso).toContain("sendo mexido agora");
    liberar();
    const ra = await a;
    expect(ra.ok).toBe(true);
    const g = lerPermissaoGravada(falso.parametros);
    expect(g.texto).toBe("Texto B");
    // o banco diz o que está na Meta: o texto A, em análise, e o padrão B fica para mandar
    expect(g.modelo?.texto).toBe("Texto A");
    expect(g.travas).toEqual({ edicao: null, envios: [] });
    if (ra.ok) expect(ra.pedido).toMatchObject({ texto: "Texto B", modeloDesatualizado: true });
  });

  it("achado 3: um envio pelo modelo em andamento segura a edição (a trava da conexão)", async () => {
    comPermissao({
      modelo: gravado(),
      travas: {
        edicao: null,
        envios: [{ dono: "envio-1", ate: new Date(AGORA + 30_000).toISOString() }],
      },
    });
    const { fetch, chamadas } = rede({ [LER]: modeloMeta() });
    const r = await salvarTextoDoPedidoLogica(
      CTX,
      { texto: "Outro" },
      { fetch, agoraMs: AGORA, esperar: async () => {} },
    );
    expect(chamadas.map((c) => c.chave)).not.toContain(EDITAR);
    if (!r.ok) throw new Error("devia salvar o texto");
    expect(r.aviso).toContain("sendo mexido agora");
    // a trava vencida não segura nada
    comPermissao({
      texto: "Outro",
      modelo: gravado(),
      travas: {
        edicao: null,
        envios: [{ dono: "envio-1", ate: new Date(AGORA - 1).toISOString() }],
      },
    });
    const outra = rede({
      [LER]: modeloMeta(),
      [EDITAR]: { status: 200, corpo: { success: true } },
    });
    await enviarModeloDoPedidoLogica(CTX, { fetch: outra.fetch, agoraMs: AGORA });
    expect(outra.chamadas.map((c) => c.chave)).toEqual([LER, EDITAR]);
  });

  it("achado 4: a adoção não aceita modelo com variável, cabeçalho ou rodapé; tenta o nome seguinte", async () => {
    for (const componentes of [
      [{ type: "BODY", text: "Olá {{1}}, podemos ligar?" }, { type: "CALL_PERMISSION_REQUEST" }],
      [
        { type: "HEADER", format: "TEXT", text: "Atendimento" },
        { type: "BODY", text: "Podemos ligar?" },
        { type: "CALL_PERMISSION_REQUEST" },
      ],
      [
        { type: "BODY", text: "Podemos ligar?" },
        { type: "FOOTER", text: "Equipe" },
        { type: "CALL_PERMISSION_REQUEST" },
      ],
    ]) {
      falso.parametros = { phoneId: PHONE, wabaId: WABA };
      const { fetch, chamadas } = rede({
        [CRIAR]: [
          { status: 400, corpo: { error: { code: 100, error_subcode: 2388024 } } },
          { status: 200, corpo: { id: "777777", status: "PENDING", category: "UTILITY" } },
        ],
        [buscar("pedido_permissao_ligacao")]: {
          status: 200,
          corpo: { data: [modeloMeta({ components: componentes }).corpo] },
        },
      });
      await prepararModeloNaAtivacao(conexao(), { fetch, agoraMs: AGORA });
      expect(chamadas.filter((c) => c.chave === CRIAR)).toHaveLength(2);
      expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({
        id: "777777",
        nome: "pedido_permissao_ligacao_2",
      });
    }
  });

  it("achado 4: o modelo gravado mudado fora da Ciranda (com variável) não serve: incompativel", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch } = rede({
      [LER]: modeloMeta({
        components: [{ type: "BODY", text: "Olá {{1}}" }, { type: "CALL_PERMISSION_REQUEST" }],
      }),
    });
    const r = await pedidoDeLigacaoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: true, pedido: { modelo: { estado: "incompativel" } } });
  });

  it("achado 4: incompatível, o botão cria outro modelo (sem editar o mudado), no nome seguinte", async () => {
    comPermissao({ texto: "Texto novo", modelo: gravado() });
    const { fetch, chamadas } = rede({
      [LER]: modeloMeta({
        components: [
          { type: "HEADER", format: "TEXT", text: "Oi" },
          { type: "BODY", text: TEXTO_PEDIDO_PADRAO },
          { type: "CALL_PERMISSION_REQUEST" },
        ],
      }),
      [CRIAR]: { status: 200, corpo: { id: "888888", status: "PENDING", category: "UTILITY" } },
    });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(chamadas.map((c) => c.chave)).not.toContain(EDITAR);
    expect((chamadas.find((c) => c.chave === CRIAR)!.corpo as { name: string }).name).toBe(
      "pedido_permissao_ligacao_2",
    );
    expect(r).toMatchObject({ ok: true, pedido: { modelo: { estado: "em_analise" } } });
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({
      id: "888888",
      revisao: 2,
    });
  });

  it("achado 5: desativado, a Ciranda cria outro com o texto novo e nunca edita o desativado", async () => {
    comPermissao({ texto: "Texto novo", modelo: gravado() });
    const { fetch, chamadas } = rede({
      [LER]: modeloMeta({ status: "DISABLED" }),
      // o nome seguinte ao do desativado
      [CRIAR]: { status: 200, corpo: { id: "999999", status: "PENDING", category: "UTILITY" } },
    });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(chamadas.map((c) => c.chave)).not.toContain(EDITAR);
    expect(r).toMatchObject({
      ok: true,
      pedido: { modelo: { estado: "em_analise", texto: "Texto novo" } },
    });
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({
      id: "999999",
      nome: "pedido_permissao_ligacao_2",
    });
  });

  it("achado 5: desativado com o mesmo texto: não cria (a Meta recusaria o duplicado) e diz para mudar o texto", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch, chamadas } = rede({ [LER]: modeloMeta({ status: "DISABLED" }) });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "texto_recusado" });
    if (!r.ok) expect(r.mensagem).toContain("mude o texto padrão");
    expect(chamadas.map((c) => c.chave)).toEqual([LER]);
  });

  it("achado 7: o número não está na conta (WABA) guardada: não cria o modelo nela", async () => {
    const { fetch, chamadas } = rede({
      [NUMEROS]: { status: 200, corpo: { data: [{ id: "111111111111111" }] } },
    });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "waba_invalido" });
    if (!r.ok) expect(r.mensagem).toContain("não é a conta deste número");
    expect(chamadas.map((c) => c.chave)).toEqual([NUMEROS]);
    expect(lerPermissaoGravada(falso.parametros).modelo).toBeNull();
  });

  it("achado 7: na ativação, com a conta de outro número, só o código vai ao log", async () => {
    const { fetch, chamadas } = rede({
      [NUMEROS]: { status: 200, corpo: { data: [] } },
    });
    await prepararModeloNaAtivacao(conexao(), { fetch, agoraMs: AGORA });
    expect(chamadas.map((c) => c.chave)).toEqual([NUMEROS]);
    expect(erros).toHaveBeenCalledWith("ligacoes_ativar_modelo_falhou", "waba_invalido");
  });
});

// ---------- a reconferência do Sol no PR #40 ----------

describe("reconferência do Sol, PR #40", () => {
  it("item 1: a trava da sincronia venceu antes da edição na Meta: nada vai à Meta", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch, chamadas } = rede({ [LER]: modeloMeta() });
    const r = await salvarTextoDoPedidoLogica(
      CTX,
      { texto: "Outro" },
      // a trava vale 150 s desde que foi pega; na hora de editar, já se passaram 151 s
      { fetch, agoraMs: AGORA, relogio: () => AGORA + 151_000 },
    );
    expect(chamadas.map((c) => c.chave)).toEqual([LER]);
    if (!r.ok) throw new Error("devia salvar o texto");
    expect(r.aviso).toContain("sendo mexido agora");
    expect(lerPermissaoGravada(falso.parametros).modelo?.texto).toBe(TEXTO_PEDIDO_PADRAO);
  });

  it("item 1: a trava venceu durante a edição na Meta (a chamada demorou): a gravação não vale", async () => {
    comPermissao({ modelo: gravado() });
    let agora = AGORA;
    const base = rede({
      [LER]: modeloMeta(),
      [EDITAR]: { status: 200, corpo: { success: true } },
    });
    const fetch: Fetch = async (url, init) => {
      const r = await base.fetch(url, init);
      // a edição volta 151 s depois da renovação da trava
      if (init?.method === "POST" && String(url).endsWith(`/${ID}`)) agora = AGORA + 151_000;
      return r;
    };
    await salvarTextoDoPedidoLogica(
      CTX,
      { texto: "Outro" },
      { fetch, agoraMs: AGORA, relogio: () => agora },
    );
    expect(base.chamadas.map((c) => c.chave)).toEqual([LER, EDITAR]);
    // o banco não grava o modelo novo fora da trava
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({
      texto: TEXTO_PEDIDO_PADRAO,
      revisao: 1,
    });
    expect(erros).toHaveBeenCalledWith("ligacoes_pedido_modelo_gravar_falhou");
  });

  it("item 1: a revisão do modelo mudou antes da gravação (outra instância, com a trava vencida): não grava", async () => {
    comPermissao({ modelo: gravado() });
    const base = rede({
      [LER]: modeloMeta(),
      [EDITAR]: { status: 200, corpo: { success: true } },
    });
    const fetch: Fetch = async (url, init) => {
      const r = await base.fetch(url, init);
      if (init?.method === "POST" && String(url).endsWith(`/${ID}`)) {
        const p = falso.parametros[CHAVE_PERMISSAO] as { modelo: { revisao: number } };
        p.modelo.revisao = 7;
      }
      return r;
    };
    await salvarTextoDoPedidoLogica(CTX, { texto: "Outro" }, { fetch, agoraMs: AGORA });
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({ revisao: 7 });
    expect(lerPermissaoGravada(falso.parametros).modelo?.texto).toBe(TEXTO_PEDIDO_PADRAO);
  });

  it("item 4: o _2 desativado e o nome base aprovado com o texto antigo: cria o _3, sem religar o antigo", async () => {
    comPermissao({
      texto: "Texto novo",
      modelo: gravado({ nome: "pedido_permissao_ligacao_2", texto: "Texto do _2" }),
    });
    const { fetch, chamadas } = rede({
      [LER]: modeloMeta({
        name: "pedido_permissao_ligacao_2",
        status: "DISABLED",
        components: [{ type: "BODY", text: "Texto do _2" }, { type: "CALL_PERMISSION_REQUEST" }],
      }),
      [CRIAR]: { status: 200, corpo: { id: "333333", status: "PENDING", category: "UTILITY" } },
      // se a busca recomeçasse no nome base, acharia o aprovado antigo
      [buscar("pedido_permissao_ligacao")]: {
        status: 200,
        corpo: { data: [modeloMeta({}, "Texto antigo do base").corpo] },
      },
    });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    const criadas = chamadas
      .filter((c) => c.chave === CRIAR)
      .map((c) => (c.corpo as { name: string }).name);
    expect(criadas).toEqual(["pedido_permissao_ligacao_3"]);
    expect(r).toMatchObject({
      ok: true,
      pedido: { modelo: { estado: "em_analise", texto: "Texto novo" } },
    });
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({ id: "333333" });
  });

  it("item 4: só adota o candidato com o texto pretendido; com outro texto, vai ao nome seguinte", async () => {
    comPermissao({ texto: "Texto novo" });
    const { fetch, chamadas } = rede({
      [CRIAR]: [
        { status: 400, corpo: { error: { code: 100, error_subcode: 2388024 } } },
        { status: 200, corpo: { id: "444444", status: "PENDING", category: "UTILITY" } },
      ],
      [buscar("pedido_permissao_ligacao")]: {
        status: 200,
        corpo: { data: [modeloMeta({}, "Texto antigo").corpo] },
      },
    });
    await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(
      chamadas.filter((c) => c.chave === CRIAR).map((c) => (c.corpo as { name: string }).name),
    ).toEqual(["pedido_permissao_ligacao", "pedido_permissao_ligacao_2"]);
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({ id: "444444" });
  });

  it("item 4: passa do _5 (até 20 nomes) e, quando acabam, diz claramente", async () => {
    const ocupado = { status: 400, corpo: { error: { code: 100, error_subcode: 2388024 } } };
    const outro = { status: 200, corpo: { data: [] } };
    const buscas = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [
        buscar(i === 0 ? "pedido_permissao_ligacao" : `pedido_permissao_ligacao_${i + 1}`),
        outro,
      ]),
    );
    let { fetch, chamadas } = rede({
      [CRIAR]: [
        ...Array.from({ length: 6 }, () => ocupado),
        { status: 200, corpo: { id: "555555", status: "PENDING" } },
      ],
      ...buscas,
    });
    await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect((chamadas.filter((c) => c.chave === CRIAR).at(-1)!.corpo as { name: string }).name).toBe(
      "pedido_permissao_ligacao_7",
    );
    falso.parametros = { phoneId: PHONE, wabaId: WABA };
    ({ fetch, chamadas } = rede({
      [CRIAR]: Array.from({ length: 20 }, () => ocupado),
      ...Object.fromEntries(Object.entries(buscas).map(([k, v]) => [k, v])),
    }));
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "nome_ocupado" });
    if (!r.ok) expect(r.mensagem).toContain("pedido_permissao_ligacao_20");
    expect(chamadas.filter((c) => c.chave === CRIAR)).toHaveLength(20);
  });

  it("item 4: o incompatível que só difere no cabeçalho (o mesmo corpo, sem rodapé): não cria o duplicado, pede outro texto", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch, chamadas } = rede({
      [LER]: modeloMeta({
        components: [
          { type: "HEADER", format: "TEXT", text: "Oi" },
          { type: "BODY", text: TEXTO_PEDIDO_PADRAO },
          { type: "CALL_PERMISSION_REQUEST" },
        ],
      }),
    });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "texto_recusado" });
    if (!r.ok) expect(r.mensagem).toContain("mesmo texto");
    expect(chamadas.map((c) => c.chave)).toEqual([LER]);
  });

  it("item 4: o incompatível com rodapé e o mesmo corpo não é duplicado (a Meta compara o corpo e o rodapé): cria", async () => {
    comPermissao({ modelo: gravado() });
    const { fetch, chamadas } = rede({
      [LER]: modeloMeta({
        components: [
          { type: "BODY", text: TEXTO_PEDIDO_PADRAO },
          { type: "FOOTER", text: "Equipe" },
          { type: "CALL_PERMISSION_REQUEST" },
        ],
      }),
      [CRIAR]: { status: 200, corpo: { id: "666666", status: "PENDING" } },
    });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r.ok).toBe(true);
    expect(chamadas.map((c) => c.chave)).toContain(CRIAR);
  });
});

// ---------- a 3ª conferência do Sol no PR #40 ----------

describe("3ª conferência do Sol, PR #40", () => {
  it.each([
    ["151 s: a trava já venceu quando a resposta chega", 151_000],
    ["140 s: sobram 10 s, menos que o prazo da Meta com folga", 140_000],
  ])("item 1: a renovação antes da edição demora %s; nada vai à Meta", async (_n, atraso) => {
    comPermissao({ modelo: gravado() });
    let agora = AGORA;
    // as gravações do salvar: 1, o texto; 2, pegar a trava; 3, renová-la antes da edição
    falso.depoisDeGravar = (n) => {
      if (n === 3) agora += atraso;
    };
    const { fetch, chamadas } = rede({ [LER]: modeloMeta() });
    const r = await salvarTextoDoPedidoLogica(
      CTX,
      { texto: "Outro" },
      { fetch, agoraMs: AGORA, relogio: () => agora },
    );
    expect(chamadas.map((c) => c.chave)).toEqual([LER]);
    if (!r.ok) throw new Error("devia salvar o texto");
    expect(r.aviso).toContain("sendo mexido agora");
  });

  it("item 1: a renovação antes da criação demora: nenhuma criação na Meta", async () => {
    let agora = AGORA;
    // 1, pegar a trava; 2, renová-la antes do 1º CRIAR
    falso.depoisDeGravar = (n) => {
      if (n === 2) agora += 140_000;
    };
    const { fetch, chamadas } = rede({});
    const r = await enviarModeloDoPedidoLogica(CTX, {
      fetch,
      agoraMs: AGORA,
      relogio: () => agora,
    });
    expect(r).toMatchObject({ ok: false, erro: "modelo_ocupado" });
    expect(chamadas.map((c) => c.chave)).toEqual([NUMEROS]);
  });

  it("item 1 (prova): outro Worker toma a trava de edição durante a edição na Meta; a gravação do modelo não vale, qualquer que seja a hora", async () => {
    comPermissao({ modelo: gravado() });
    const base = rede({
      [LER]: modeloMeta(),
      [EDITAR]: { status: 200, corpo: { success: true } },
    });
    const fetch: Fetch = async (url, init) => {
      const r = await base.fetch(url, init);
      if (init?.method === "POST" && String(url).endsWith(`/${ID}`)) {
        // a tomada da trava é uma escrita na mesma linha: a gravação do modelo, presa à versão da
        // linha e ao dono da trava, não passa por cima dela
        const p = falso.parametros[CHAVE_PERMISSAO] as { travas: Record<string, unknown> };
        p.travas = {
          edicao: { dono: "outro-worker", ate: new Date(AGORA + 150_000).toISOString() },
          envios: [],
        };
      }
      return r;
    };
    await salvarTextoDoPedidoLogica(CTX, { texto: "Outro" }, { fetch, agoraMs: AGORA });
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({
      texto: TEXTO_PEDIDO_PADRAO,
      revisao: 1,
    });
    expect(erros).toHaveBeenCalledWith("ligacoes_pedido_modelo_gravar_falhou");
  });

  it("item 2: o _2 apagado na Meta, o cartão aberto (que o esquece), e o Criar o modelo: começa no _3", async () => {
    comPermissao({ modelo: gravado({ nome: "pedido_permissao_ligacao_2" }) });
    const leitura = rede({ [LER]: { status: 404, corpo: { error: { code: 803 } } } });
    await pedidoDeLigacaoLogica(CTX, { fetch: leitura.fetch, agoraMs: AGORA });
    expect(lerPermissaoGravada(falso.parametros).modelo).toBeNull();
    const { fetch, chamadas } = rede({
      [CRIAR]: { status: 200, corpo: { id: "777777", status: "PENDING" } },
      // se recomeçasse no nome base, adotaria o antigo, com o texto atual
      [buscar("pedido_permissao_ligacao")]: { status: 200, corpo: { data: [modeloMeta().corpo] } },
    });
    await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(
      chamadas.filter((c) => c.chave === CRIAR).map((c) => (c.corpo as { name: string }).name),
    ).toEqual(["pedido_permissao_ligacao_3"]);
    expect(lerPermissaoGravada(falso.parametros).modelo).toMatchObject({
      id: "777777",
      nome: "pedido_permissao_ligacao_3",
    });
  });

  it("item 2: o modelo que perdeu o call_permission_request é incompatível (não esquecido), e o corpo duplicado pede outro texto", async () => {
    comPermissao({ modelo: gravado() });
    const semPedido = modeloMeta({ components: [{ type: "BODY", text: TEXTO_PEDIDO_PADRAO }] });
    const leitura = rede({ [LER]: semPedido });
    const lido = await pedidoDeLigacaoLogica(CTX, { fetch: leitura.fetch, agoraMs: AGORA });
    expect(lido).toMatchObject({ ok: true, pedido: { modelo: { estado: "incompativel" } } });
    expect(lerPermissaoGravada(falso.parametros).modelo?.id).toBe(ID);
    const { fetch, chamadas } = rede({ [LER]: semPedido });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "texto_recusado" });
    expect(chamadas.map((c) => c.chave)).toEqual([LER]);
  });

  it("item 2: a busca de nomes tem um prazo total: com a Meta lenta, para antes dos 20 nomes, com a mensagem do prazo", async () => {
    let agora = AGORA;
    const ocupado = { status: 400, corpo: { error: { code: 100, error_subcode: 2388024 } } };
    const nenhum = { status: 200, corpo: { data: [] } };
    const buscas = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [
        buscar(i === 0 ? "pedido_permissao_ligacao" : `pedido_permissao_ligacao_${i + 1}`),
        nenhum,
      ]),
    );
    const base = rede({ [CRIAR]: Array.from({ length: 20 }, () => ocupado), ...buscas });
    // cada ida à Meta leva 9 s
    const fetch: Fetch = async (url, init) => {
      agora += 9_000;
      return base.fetch(url, init);
    };
    const r = await enviarModeloDoPedidoLogica(CTX, {
      fetch,
      agoraMs: AGORA,
      relogio: () => agora,
    });
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    const criadas = base.chamadas.filter((c) => c.chave === CRIAR).length;
    expect(criadas).toBeGreaterThan(0);
    expect(criadas).toBeLessThan(20);
  });
});

// ---------- a 4ª conferência do Sol no PR #40 ----------

describe("4ª conferência do Sol, PR #40", () => {
  const WABA_B = "112233445566";
  const CRIAR_B = `POST ${GRAPH}/${WABA_B}/message_templates`;
  const NUMEROS_B = `GET ${GRAPH}/${WABA_B}/phone_numbers?fields=id&limit=100`;

  it("item 2: o último nome é por conta (WABA): criar na B não apaga o da A, e a volta à A começa no _3", async () => {
    // na conta A, o _2 some da Meta e o cartão o esquece
    comPermissao({ modelo: gravado({ nome: "pedido_permissao_ligacao_2" }) });
    let leitura = rede({ [LER]: { status: 404, corpo: { error: { code: 803 } } } });
    await pedidoDeLigacaoLogica(CTX, { fetch: leitura.fetch, agoraMs: AGORA });
    // a conexão passa para a conta B, e a Ciranda cria lá
    falso.parametros = { ...falso.parametros, wabaId: WABA_B };
    leitura = rede({
      [NUMEROS_B]: { status: 200, corpo: { data: [{ id: PHONE }] } },
      [CRIAR_B]: { status: 200, corpo: { id: "121212", status: "PENDING" } },
    });
    await enviarModeloDoPedidoLogica(CTX, { fetch: leitura.fetch, agoraMs: AGORA });
    // volta à conta A: sem modelo dela gravado, começa depois do último nome dela
    falso.parametros = { ...falso.parametros, wabaId: WABA };
    const { fetch, chamadas } = rede({
      [CRIAR]: { status: 200, corpo: { id: "343434", status: "PENDING" } },
      [buscar("pedido_permissao_ligacao")]: { status: 200, corpo: { data: [modeloMeta().corpo] } },
    });
    await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(
      chamadas.filter((c) => c.chave === CRIAR).map((c) => (c.corpo as { name: string }).name),
    ).toEqual(["pedido_permissao_ligacao_3"]);
  });

  it("item 2: o mapa dos últimos nomes guarda o mais alto de cada conta e ignora o que não é nome do modelo", () => {
    const g = lerPermissaoGravada({
      [CHAVE_PERMISSAO]: {
        ultimosNomes: {
          [WABA]: "pedido_permissao_ligacao_4",
          [WABA_B]: "pedido_permissao_ligacao",
          "nao-e-waba": "pedido_permissao_ligacao_2",
          "445566778899": "outro_modelo",
        },
      },
    });
    expect(g.ultimosNomes).toEqual({
      [WABA]: "pedido_permissao_ligacao_4",
      [WABA_B]: "pedido_permissao_ligacao",
    });
    // um nome mais baixo não apaga o mais alto da conta; o mais alto entra
    expect(
      comUltimoNome(g.ultimosNomes, { wabaId: WABA, nome: "pedido_permissao_ligacao_2" }),
    ).toEqual(g.ultimosNomes);
    expect(
      comUltimoNome(g.ultimosNomes, { wabaId: WABA_B, nome: "pedido_permissao_ligacao_2" }),
    ).toEqual({
      [WABA]: "pedido_permissao_ligacao_4",
      [WABA_B]: "pedido_permissao_ligacao_2",
    });
  });

  it("item 2: a renovação de 61 s antes da 1ª criação passa do prazo total: nenhuma criação", async () => {
    let agora = AGORA;
    // 1, pegar a trava; 2, renová-la antes do 1º CRIAR (que demora 61 s)
    falso.depoisDeGravar = (n) => {
      if (n === 2) agora += 61_000;
    };
    const { fetch, chamadas } = rede({});
    const r = await enviarModeloDoPedidoLogica(CTX, {
      fetch,
      agoraMs: AGORA,
      relogio: () => agora,
    });
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(chamadas.map((c) => c.chave)).toEqual([NUMEROS]);
  });

  it("item 2: o nome ocupado que a Meta respondeu depois de 61 s: a busca pelo nome não começa", async () => {
    let agora = AGORA;
    const { fetch: daRede, chamadas } = rede({
      [CRIAR]: { status: 400, corpo: { error: { code: 100, error_subcode: 2388024 } } },
    });
    const fetch: Fetch = async (url, init) => {
      const r = await daRede(url, init);
      if (`${init?.method ?? "GET"} ${url}` === CRIAR) agora += 61_000;
      return r;
    };
    const r = await enviarModeloDoPedidoLogica(CTX, {
      fetch,
      agoraMs: AGORA,
      relogio: () => agora,
    });
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(chamadas.map((c) => c.chave)).toEqual([NUMEROS, CRIAR]);
  });

  it("item 2: cada chamada à Meta só ganha o que sobra do prazo total", async () => {
    let agora = AGORA;
    // a renovação antes do 1º CRIAR deixa 100 ms do prazo total
    falso.depoisDeGravar = (n) => {
      if (n === 2) agora += 59_900;
    };
    const { fetch: daRede } = rede({});
    // a Meta que não responde à criação: só o limite da chamada a encerra
    const fetch: Fetch = async (url, init) => {
      if (`${init?.method ?? "GET"} ${url}` !== CRIAR) return daRede(url, init);
      return new Promise<Response>((_, rejeitar) => {
        init?.signal?.addEventListener("abort", () =>
          rejeitar(new DOMException("prazo", "AbortError")),
        );
      });
    };
    const inicio = Date.now();
    const r = await enviarModeloDoPedidoLogica(CTX, {
      fetch,
      agoraMs: AGORA,
      relogio: () => agora,
    });
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    // com o limite inteiro (PRAZO_MS, 10 s), a chamada esperaria 10 s
    expect(Date.now() - inicio).toBeLessThan(3_000);
  });
});

// ---------- a 5ª conferência do Sol no PR #40 ----------

describe("5ª conferência do Sol, PR #40: a conexão trocada no meio da criação ou da edição", () => {
  /** A troca de número: a conexão antiga fica desativada, ainda "conectada". */
  const trocarONumero = () => {
    falso.ativa = false;
  };

  it("a troca de número depois de pegar a trava: a renovação antes da criação recusa, e nada é criado nem gravado", async () => {
    // 1, pegar a trava; a troca vem logo depois
    falso.depoisDeGravar = (n) => {
      if (n === 1) trocarONumero();
    };
    const { fetch, chamadas } = rede({});
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "conexao_mudou" });
    expect(chamadas.map((c) => c.chave)).not.toContain(CRIAR);
    // só a trava foi gravada (antes da troca); nem a soltura grava na desativada
    expect(falso.gravacoes).toHaveLength(1);
    expect(lerPermissaoGravada(falso.parametros).modelo).toBeNull();
  });

  it("a troca de número durante a criação na Meta: o modelo criado não é gravado na conexão desativada", async () => {
    const { fetch: daRede, chamadas } = rede({
      [CRIAR]: { status: 200, corpo: { id: "777777", status: "PENDING" } },
    });
    const fetch: Fetch = async (url, init) => {
      const r = await daRede(url, init);
      if (`${init?.method ?? "GET"} ${url}` === CRIAR) trocarONumero();
      return r;
    };
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "conexao_mudou" });
    expect(chamadas.map((c) => c.chave)).toContain(CRIAR);
    // a trava e a renovação antes do CRIAR; o modelo, não
    expect(falso.gravacoes).toHaveLength(2);
    expect(lerPermissaoGravada(falso.parametros).modelo).toBeNull();
  });

  it("o WABA trocado depois de pegar a trava: a edição do modelo não vai à Meta", async () => {
    comPermissao({ texto: "Posso te ligar por aqui?", modelo: gravado() });
    falso.depoisDeGravar = (n) => {
      if (n === 1) falso.parametros = { ...falso.parametros, wabaId: "112233445566" };
    };
    const { fetch, chamadas } = rede({ [LER]: modeloMeta() });
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "conexao_mudou" });
    expect(chamadas.map((c) => c.chave)).not.toContain(EDITAR);
  });

  it("a troca de número durante a edição na Meta: a edição não é gravada na conexão desativada", async () => {
    comPermissao({ texto: "Posso te ligar por aqui?", modelo: gravado() });
    const { fetch: daRede, chamadas } = rede({
      [LER]: modeloMeta(),
      [EDITAR]: { status: 200, corpo: { success: true } },
    });
    const fetch: Fetch = async (url, init) => {
      const r = await daRede(url, init);
      if (`${init?.method ?? "GET"} ${url}` === EDITAR) trocarONumero();
      return r;
    };
    const r = await enviarModeloDoPedidoLogica(CTX, { fetch, agoraMs: AGORA });
    expect(r).toMatchObject({ ok: false, erro: "conexao_mudou" });
    expect(chamadas.map((c) => c.chave)).toContain(EDITAR);
    expect(lerPermissaoGravada(falso.parametros).modelo?.texto).toBe(TEXTO_PEDIDO_PADRAO);
  });

  it("salvar o texto padrão numa conexão desativada: nada é gravado", async () => {
    trocarONumero();
    const r = await salvarTextoDoPedidoLogica(
      CTX,
      { texto: "Posso te ligar por aqui?" },
      { fetch: rede({}).fetch, agoraMs: AGORA },
    );
    expect(r).toMatchObject({ ok: false, erro: "conexao_mudou" });
    expect(falso.gravacoes).toHaveLength(0);
  });
});
