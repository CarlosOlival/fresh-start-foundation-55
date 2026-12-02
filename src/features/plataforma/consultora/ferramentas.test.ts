// As ferramentas da Ciranda consultora (spec, seções 3 e 7): sem dado pessoal, com a
// neutralização por papel do Dashboard, o id de cada chamada, o corte e o orçamento da pergunta.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AGORA,
  clienteDoUsuario,
  FUNIL_JSON,
  MOTIVO_RETORNO,
  NOME_LEAD,
  NOME_MEMBRO,
  periodoJson,
  TELEFONE_LEAD,
} from "./__testes__/banco";
import { dadosDe, executarFerramenta } from "./__testes__/executar";
import {
  criarFerramentas,
  MAX_CHAMADAS,
  MAX_RESULTADO,
  novoRegistro,
  ateOPrazo,
  ORCAMENTO_LETRAS,
  variacaoDe,
} from "./ferramentas.server";
import { janelaDaConsultora } from "./periodo";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

function montar(papel: "admin" | "atendente", opcoes: Parameters<typeof clienteDoUsuario>[0] = {}) {
  const falso = clienteDoUsuario({ papel, ...opcoes });
  const registro = novoRegistro();
  const ferramentas = criarFerramentas({ cliente: falso.cliente, papel, agora: AGORA }, registro);
  return { ...falso, registro, ferramentas };
}

describe("consultora: as ferramentas", () => {
  it("nada de nome, telefone, texto de lead, motivo de retorno nem nome de membro sai do redutor", async () => {
    const { ferramentas } = montar("admin");
    const saidas = [
      await executarFerramenta(ferramentas, "agora"),
      await executarFerramenta(ferramentas, "situacao"),
      await executarFerramenta(ferramentas, "retornos_hoje"),
      await executarFerramenta(ferramentas, "contexto"),
    ].join("\n");
    for (const proibido of [
      NOME_LEAD,
      TELEFONE_LEAD,
      NOME_MEMBRO,
      MOTIVO_RETORNO,
      "joao@loja.com",
      "98765-4321",
    ]) {
      expect(saidas, proibido).not.toContain(proibido);
    }
    // o filtro trocou, e o resto do texto da empresa ficou
    expect(saidas).toContain("[e-mail]");
    expect(saidas).toContain("[telefone]");
    expect(saidas).toContain("De R$ 3 mil a R$ 40 mil");
  });

  it("cada chamada ganha um id curto, e a mesma ferramenta em dois períodos não se confunde", async () => {
    const { ferramentas, registro } = montar("admin");
    const hoje = dadosDe(
      await executarFerramenta(ferramentas, "resumo_periodo", { periodo: "hoje" }),
    );
    const ontem = dadosDe(
      await executarFerramenta(ferramentas, "resumo_periodo", { periodo: "ontem" }),
    );
    expect([hoje["chamada"], hoje["periodo"]]).toEqual(["c1", "hoje"]);
    expect([ontem["chamada"], ontem["periodo"]]).toEqual(["c2", "ontem"]);
    expect(registro.chamadas.get("c1")!.periodo).toBe("hoje");
    expect(registro.chamadas.get("c2")!.periodo).toBe("ontem");
    expect(registro.usadas).toEqual(["resumo_periodo"]);
    // ao modelo vai só o valor; o rótulo fica no registro, para a expansão
    const m = hoje["metricas"] as Record<string, string>;
    expect([m["leads_novos"], m["primeira_resposta"], m["autonomia"]]).toEqual([
      "12",
      "25 s",
      "75%",
    ]);
    expect(hoje["comparado_com"]).toBe("ontem até esta hora");
    const reg = registro.chamadas.get("c1")!.metricas;
    expect(reg["leads_novos"]).toEqual({ valor: "12", rotulo: "leads novos" });
    expect(reg["primeira_resposta"]).toEqual({
      valor: "25 s",
      rotulo: "até a primeira resposta (mediana)",
    });
    // a janela anterior tem metade: a variação em texto corrido
    expect(reg["leads_novos_variacao"]).toEqual({
      valor: "100%",
      rotulo: "a mais que ontem até esta hora",
    });
  });

  it("o período vai ao modelo sem algarismo, e o rótulo com número fica no registro", async () => {
    const { ferramentas, registro } = montar("admin");
    const semana = dadosDe(
      await executarFerramenta(ferramentas, "resumo_periodo", { periodo: "7_dias" }),
    );
    expect([semana["periodo"], semana["comparado_com"]]).toEqual([
      "na última semana",
      "a semana anterior",
    ]);
    expect(registro.chamadas.get("c1")!.periodo).toBe("últimos 7 dias");
    expect(registro.chamadas.get("c1")!.metricas["leads_novos_variacao"]).toEqual({
      valor: "100%",
      rotulo: "a mais que nos 7 dias anteriores",
    });
    for (const p of ["hoje", "ontem", "30_dias", "este_mes", "mes_passado"] as const) {
      const d = dadosDe(await executarFerramenta(ferramentas, "funil", { periodo: p }));
      expect(String(d["periodo"]), p).not.toMatch(/[0-9]/);
    }
  });

  it("as variações da seção 3: por origem, autônomas, passagens por motivo e o p90 (S5)", async () => {
    const { ferramentas, registro } = montar("admin");
    await executarFerramenta(ferramentas, "resumo_periodo", { periodo: "hoje" });
    const m = registro.chamadas.get("c1")!.metricas;
    expect(Object.keys(m)).toEqual(
      expect.arrayContaining([
        "conversas_variacao",
        "leads_novos_variacao",
        "recebidas_variacao",
        "enviadas_variacao",
        "enviadas_nina_variacao",
        "enviadas_tela_variacao",
        "enviadas_celular_variacao",
        "conversas_autonomas_variacao",
        "passados_variacao",
        "passados_decisao_variacao",
        "passados_falha_variacao",
        "passados_motivo.nina_passou_variacao",
        "passados_motivo.sem_credito_variacao",
        "primeira_resposta_variacao",
        "resposta_nina_variacao",
        "resposta_nina_p90_variacao",
        "autonomia_variacao",
      ]),
    );
    // a janela anterior tem metade das contagens e os mesmos tempos e autonomia
    expect(m["enviadas_nina_variacao"]).toEqual({
      valor: "100%",
      rotulo: "a mais que ontem até esta hora",
    });
    expect(m["resposta_nina_p90_variacao"]).toEqual({
      valor: "igual",
      rotulo: "a ontem até esta hora",
    });
    expect(m["autonomia_variacao"]).toEqual({ valor: "igual", rotulo: "a ontem até esta hora" });
  });

  it("o motivo que só o período anterior teve entra com zero e 100% a menos (S5, rodada 2)", async () => {
    const atual = {
      ...periodoJson(),
      passados: { ninaPassou: 3, falha: 0, porMotivo: { nina_passou: 3 } },
    };
    const anterior = {
      ...periodoJson(0.5),
      passados: {
        ninaPassou: 2,
        falha: 5,
        porMotivo: { nina_passou: 2, sem_credito: 4, chave_invalida: 1 },
      },
    };
    const admin = montar("admin", { periodo: { atual, anterior } });
    await executarFerramenta(admin.ferramentas, "resumo_periodo", { periodo: "hoje" });
    const m = admin.registro.chamadas.get("c1")!.metricas;
    expect(m["passados_motivo.sem_credito"]!.valor).toBe("0");
    expect(m["passados_motivo.sem_credito_variacao"]).toEqual({
      valor: "100%",
      rotulo: "a menos que ontem até esta hora",
    });
    expect(m["passados_motivo.chave_invalida_variacao"]!.valor).toBe("100%");
    expect(m["passados_motivo.nina_passou_variacao"]).toEqual({
      valor: "50%",
      rotulo: "a mais que ontem até esta hora",
    });
    // o atendente: os motivos da chave somados em problema_ia, também só no anterior
    const atendente = montar("atendente", { periodo: { atual, anterior } });
    await executarFerramenta(atendente.ferramentas, "resumo_periodo", { periodo: "hoje" });
    const a = atendente.registro.chamadas.get("c1")!.metricas;
    expect(a["passados_motivo.problema_ia_variacao"]).toEqual({
      valor: "100%",
      rotulo: "a menos que ontem até esta hora",
    });
    expect(Object.keys(a).some((k) => /sem_credito|chave_invalida/.test(k))).toBe(false);
  });

  it("a variação com o arredondamento do Dashboard: 1 casa, e igual só no que ele mostra como 0% (S9)", () => {
    const j = { que: "que ontem até esta hora", igual: "igual a ontem até esta hora" };
    expect(variacaoDe(1003, 1000, j)).toEqual({
      valor: "0,3%",
      rotulo: "a mais que ontem até esta hora",
    });
    expect(variacaoDe(996, 1000, j)).toEqual({
      valor: "0,4%",
      rotulo: "a menos que ontem até esta hora",
    });
    expect(variacaoDe(10004, 10000, j)).toEqual({
      valor: "igual",
      rotulo: "a ontem até esta hora",
    });
    expect(variacaoDe(1125, 1000, j)).toEqual({
      valor: "13%",
      rotulo: "a mais que ontem até esta hora",
    });
    expect(variacaoDe(5, 0, j)).toBeNull();
  });

  it("o mês passado compara com o mês-calendário de antes dele, pelo nome (S10)", () => {
    // 27/11/2026: o mês passado é outubro (31 dias), e o de antes, setembro (30)
    const j = janelaDaConsultora("mes_passado", AGORA)!;
    expect(new Date(j.atual.de).toISOString()).toBe("2026-10-01T03:00:00.000Z");
    expect(new Date(j.atual.ate).toISOString()).toBe("2026-11-01T03:00:00.000Z");
    expect(new Date(j.anterior.de).toISOString()).toBe("2026-09-01T03:00:00.000Z");
    expect(new Date(j.anterior.ate).toISOString()).toBe("2026-10-01T03:00:00.000Z");
    expect([j.que, j.igual, j.anteriorNaFrase]).toEqual([
      "que em setembro",
      "igual a setembro",
      "setembro",
    ]);
    // a virada do ano: em janeiro, o mês passado é dezembro, e o de antes, novembro
    const jan = janelaDaConsultora("mes_passado", new Date("2027-01-10T12:00:00-03:00"))!;
    expect(new Date(jan.anterior.de).toISOString()).toBe("2026-11-01T03:00:00.000Z");
    expect(new Date(jan.anterior.ate).toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(jan.que).toBe("que em novembro");
    // o "este mês" continua com o mesmo tanto de dias antes, e o rótulo diz isso
    const mes = janelaDaConsultora("este_mes", AGORA)!;
    expect(mes.atual.ate - mes.atual.de).toBe(mes.anterior.ate - mes.anterior.de);
    expect(mes.que).toBe("que no mesmo tanto de dias antes");
  });

  it("os retornos de hoje contam cada evento pela data dele: o envio por enviado_em e o fecho por resolvido_em (S4)", async () => {
    const { ferramentas, consultas } = montar("admin");
    const d = dadosDe(await executarFerramenta(ferramentas, "retornos_hoje"));
    const m = d["metricas"] as Record<string, string>;
    // enviados hoje: o que venceu hoje e o que venceu ontem e saiu de madrugada; não o de ontem
    expect(m["retornos_enviados"]).toBe("2");
    expect(m["retornos_pendentes"]).toBe("1");
    expect(m["lembretes_pendentes"]).toBe("1");
    expect(m["nao_enviados.fora_24h"]).toBe("1");
    expect(m["nao_enviados.equipe_na_conversa"]).toBe("1");
    // as três leituras, cada uma pela coluna da data do evento
    const filtros = consultas
      .filter((c) => c.tabela === "retornos")
      .map((c) => c.passos.filter((p) => p[0] === "gte").map((p) => p[1]));
    expect(filtros).toEqual([["vence_em"], ["enviado_em"], ["resolvido_em"]]);
  });

  it("o atendente: os motivos da chave viram problema_ia no resumo e nos problemas, e não há custo", async () => {
    const { ferramentas } = montar("atendente");
    expect("custo" in ferramentas).toBe(false);
    const resumo = dadosDe(
      await executarFerramenta(ferramentas, "resumo_periodo", { periodo: "hoje" }),
    );
    const chaves = Object.keys(resumo["metricas"] as object);
    expect(chaves).toContain("passados_motivo.problema_ia");
    expect(chaves.some((k) => /sem_credito|chave_invalida/.test(k))).toBe(false);
    const problemas = await executarFerramenta(ferramentas, "problemas", { periodo: "hoje" });
    expect(problemas).not.toMatch(/sem_credito|chave_invalida|sem crédito|recusada/);
    const itens = dadosDe(problemas)["itens"] as { motivo: string | null; titulo: string }[];
    expect(itens[0]).toMatchObject({ motivo: "problema_ia" });
    expect(itens[0]!.titulo).toMatch(/problema na IA/);
  });

  it("o admin recebe o motivo real", async () => {
    const { ferramentas } = montar("admin");
    const resumo = dadosDe(
      await executarFerramenta(ferramentas, "resumo_periodo", { periodo: "hoje" }),
    );
    expect(Object.keys(resumo["metricas"] as object)).toEqual(
      expect.arrayContaining(["passados_motivo.sem_credito", "passados_motivo.chave_invalida"]),
    );
    const itens = dadosDe(await executarFerramenta(ferramentas, "problemas", { periodo: "hoje" }))[
      "itens"
    ] as { motivo: string }[];
    expect(itens[0]!.motivo).toBe("sem_credito");
  });

  it("a situação: o atendente não lê a chave e sabe da IA parada pela inferência, com motivo genérico", async () => {
    const atendente = montar("atendente");
    const s = dadosDe(await executarFerramenta(atendente.ferramentas, "situacao"));
    expect([s["estado"], s["motivos"]]).toEqual(["parada", ["problema_ia"]]);
    expect(atendente.consultas.some((c) => c.tabela === "ia_chaves")).toBe(false);
    const admin = montar("admin");
    const a = dadosDe(await executarFerramenta(admin.ferramentas, "situacao"));
    // a chave do admin está ativa: a conversa parada por crédito é antiga para ele (ele vê a chave)
    expect([a["estado"], a["motivos"]]).toEqual(["atendendo", []]);
    expect(admin.consultas.some((c) => c.tabela === "ia_chaves")).toBe(true);
  });

  it("a quantidade de cada problema tem a chave do tipo (falhas, áudios, mensagens, mídias, quedas)", async () => {
    const { ferramentas } = montar("admin");
    const m = dadosDe(await executarFerramenta(ferramentas, "problemas", { periodo: "hoje" }))[
      "metricas"
    ] as Record<string, unknown>;
    expect(Object.keys(m)).toEqual(
      expect.arrayContaining([
        "problemas",
        "item_1.falhas",
        "item_2.audios",
        "item_3.mensagens",
        "item_4.midias",
        "item_5.quedas",
      ]),
    );
  });

  it("erro: sem_acesso e falhou viram resultado, com o id da chamada", async () => {
    const { ferramentas, registro } = montar("admin", {
      falhar: { dashboard_funil: "sem_acesso", dashboard_agora: "boom" },
    });
    expect(dadosDe(await executarFerramenta(ferramentas, "funil", { periodo: "hoje" }))).toEqual({
      chamada: "c1",
      erro: "sem_acesso",
    });
    expect(dadosDe(await executarFerramenta(ferramentas, "agora"))).toEqual({
      chamada: "c2",
      erro: "falhou",
    });
    expect(registro.chamadas.size).toBe(0);
  });

  it("o orçamento: a 7ª chamada nem lê o banco e devolve orcamento; o registro fica esgotado", async () => {
    const { ferramentas, registro, rpcs } = montar("admin");
    for (let i = 0; i < MAX_CHAMADAS; i += 1) await executarFerramenta(ferramentas, "situacao");
    const antes = rpcs.length;
    const r = dadosDe(await executarFerramenta(ferramentas, "agora"));
    expect(r).toEqual({ chamada: `c${MAX_CHAMADAS + 1}`, erro: "orcamento" });
    expect(rpcs.length).toBe(antes);
    expect(registro.esgotado).toBe(true);
  });

  it("o orçamento de letras: somando os resultados, nunca passa de 6.000", async () => {
    const etapas = Array.from({ length: 40 }, (_, i) => ({
      ...FUNIL_JSON.etapas[0],
      etapaId: `e${i}`,
      nome: `Etapa comprida de exemplo ${i}`,
    }));
    const { ferramentas, registro } = montar("admin", {
      rpc: { dashboard_funil: { ...FUNIL_JSON, etapas } },
    });
    const tamanhos: number[] = [];
    for (let i = 0; i < 5 && !registro.esgotado; i += 1) {
      tamanhos.push((await executarFerramenta(ferramentas, "funil", { periodo: "hoje" })).length);
    }
    expect(registro.letras).toBeLessThanOrEqual(ORCAMENTO_LETRAS);
    expect(registro.esgotado).toBe(true);
    // o 1º resultado foi cortado no teto de 2.000 (e marcado), tirando as etapas de índice mais alto
    const primeiro = registro.chamadas.get("c1")!;
    expect(Object.keys(primeiro.metricas).some((k) => k.startsWith("etapa_40."))).toBe(false);
    expect(tamanhos[0]).toBeLessThanOrEqual(MAX_RESULTADO + '<dados fonte="funil"></dados>'.length);
  });

  it("o contexto: os campos vazios, os documentos e o texto filtrado em textos", async () => {
    const { ferramentas } = montar("atendente");
    const d = dadosDe(await executarFerramenta(ferramentas, "contexto"));
    expect(d["campos_vazios"]).toEqual(["objecoes", "horario"]);
    const m = d["metricas"] as Record<string, string>;
    expect([m["campos_vazios"], m["documentos"], m["versao"]]).toEqual(["2", "2", "4"]);
    expect((d["textos"] as Record<string, string>)["preco"]).toBe("De R$ 3 mil a R$ 40 mil");
  });
});

describe("consultora: o prazo nunca deixa rejeição sem tratamento (S12)", () => {
  const soltas: unknown[] = [];
  const ouvir = (e: unknown) => soltas.push(e);
  beforeEach(() => {
    soltas.length = 0;
    process.on("unhandledRejection", ouvir);
  });
  afterEach(() => {
    process.off("unhandledRejection", ouvir);
  });
  const umPouco = () => new Promise((ok) => setTimeout(ok, 30));

  it("com o sinal já abortado, a promessa recebida (já em andamento) ganha tratamento", async () => {
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sinal = AbortSignal.abort();
    const tardia = new Promise<never>((_ok, erro) => setTimeout(() => erro(new Error("banco")), 5));
    await expect(ateOPrazo(tardia, sinal, "leitura")).rejects.toThrow("prazo");
    await umPouco();
    expect(soltas).toEqual([]);
    expect(avisos.mock.calls.map((c) => String(c[0]))).toContain(
      "[consultora] leitura_falhou_depois_do_prazo",
    );
    avisos.mockRestore();
  });

  it("largada no meio pelo prazo, a rejeição de depois também fica tratada", async () => {
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => {});
    const controle = new AbortController();
    const tardia = new Promise<never>((_ok, erro) =>
      setTimeout(() => erro(new Error("banco")), 10),
    );
    const corrida = ateOPrazo(tardia, controle.signal);
    controle.abort();
    await expect(corrida).rejects.toThrow("prazo");
    await umPouco();
    expect(soltas).toEqual([]);
    avisos.mockRestore();
  });

  it("a ferramenta chamada depois do prazo nem começa a leitura", async () => {
    const { ferramentas, rpcs, consultas } = montar("admin", {
      falhar: { dashboard_periodo: "boom" },
    });
    const r = dadosDe(
      await executarFerramenta(
        ferramentas,
        "resumo_periodo",
        { periodo: "hoje" },
        AbortSignal.abort(),
      ),
    );
    expect(r).toEqual({ chamada: "c1", erro: "falhou" });
    expect(rpcs).toEqual([]);
    expect(consultas).toEqual([]);
    await umPouco();
    expect(soltas).toEqual([]);
  });
});
