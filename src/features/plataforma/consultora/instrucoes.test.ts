// As instruções, o histórico, as telas e a entrada da função de servidor da Ciranda consultora
// (spec, seções 4, 7 e 8).
import { describe, expect, it, vi } from "vitest";

import { lerEntradaPerguntar } from "./consultora.functions";
import {
  historicoParaModelo,
  instrucoesDaConsultora,
  mascararNumeros,
  MAX_HISTORICO,
  mensagemDaPergunta,
} from "./instrucoes";
import { telasDaResposta } from "./telas";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@tanstack/react-start", () => {
  const cadeia: Record<string, unknown> = {};
  cadeia["middleware"] = () => cadeia;
  cadeia["validator"] = () => cadeia;
  cadeia["handler"] = () => () => Promise.resolve();
  return { createServerFn: () => cadeia, createMiddleware: () => cadeia };
});

describe("consultora: as instruções", () => {
  it("fixas por papel (sem hora nem nome); o mapa do atendente sem a Configuração", () => {
    const admin = instrucoesDaConsultora("admin");
    const atendente = instrucoesDaConsultora("atendente");
    expect(instrucoesDaConsultora("admin")).toBe(admin);
    expect(admin).toContain("(admin)");
    expect(atendente).toContain("(atendente)");
    expect(admin).toContain("- configuracao (Configuração)");
    expect(atendente).not.toContain("- configuracao (");
    expect(admin).toContain("{{m:c1.leads_novos}}");
    // o mapa vem das áreas, sem algarismo
    const mapa = admin.slice(admin.indexOf("Mapa da plataforma"));
    expect(mapa).not.toMatch(/[0-9]/);
  });

  it("sem algarismo nenhum (o modelo não copia número), e o período fica com o modelo", () => {
    for (const papel of ["admin", "atendente"] as const) {
      const t = instrucoesDaConsultora(papel);
      // fora das referências de exemplo ({{m:c1…}})
      expect(t.replace(/\{\{[^}]*\}\}/g, "")).not.toMatch(/[0-9]/);
      expect(t).toContain('O período, escreva você na frase, com as palavras do campo "periodo"');
      // o exemplo serve a qualquer quantidade: sem verbo no plural colado à referência ("chegaram
      // 1 lead novo"), e o zero também vem da métrica (ensaio de 30/11/2026)
      expect(t).toContain(
        "Hoje a Ciranda recebeu {{m:c1.leads_novos}}, {{m:c1.leads_novos_variacao}}.",
      );
      expect(t).toContain("Agora há {{m:c2.aguardando}}.");
      expect(t).not.toContain("chegaram {{m:");
    }
  });

  it("a referência já traz o nome do que conta, e o marcador de tela fica no fim (ensaio de 30/11/2026)", () => {
    for (const papel of ["admin", "atendente"] as const) {
      const t = instrucoesDaConsultora(papel);
      // o que a referência vira, com o rótulo de verdade das ferramentas
      expect(t).toContain('{{m:c1.leads_novos}} vira o número seguido de "leads novos"');
      expect(t).toContain('{{m:c2.aguardando}}, de "conversas esperando alguém da equipe"');
      // os erros do ensaio, como exemplos do que não fazer
      expect(t).toContain(
        'Errado: "leads novos: {{m:c1.leads_novos}}", "{{m:c1.leads_novos}} leads" e "{{m:c2.aguardando}} conversas esperando a equipe".',
      );
      // a lista sem o nome em volta
      expect(t).toContain('"Hoje a Ciranda teve {{m:c1.conversas}} e {{m:c1.recebidas}}."');
      // a tela na frase é pelo nome; o marcador vai no fim
      expect(t).toContain(
        "No fim, depois do texto, se ajudar, indique até duas telas com [[tela:<id>]]",
      );
      expect(t).toContain(
        'Na frase, escreva o nome da tela ("no Dashboard", "no Chat"), nunca o marcador.',
      );
    }
  });

  it("a pergunta e o histórico vão ao modelo sem e-mail, telefone nem CPF (S6)", () => {
    const m = mensagemDaPergunta(
      "Quantas conversas o joao.silva@empresa.com.br teve? Liga no (11) 98765-4321, CPF 123.456.789-09",
      new Date("2026-11-27T15:04:00-03:00"),
    );
    expect(m).toContain(
      "Pergunta: Quantas conversas o [e-mail] teve? Liga no [telefone], CPF [CPF]",
    );
    expect(m).not.toMatch(/joao|98765|123\.456/);
    const msgs = historicoParaModelo([
      {
        pergunta: "E a maria@loja.com, respondeu? O número dela é 11987654321",
        resposta: "Não leio dados de pessoas, como maria@loja.com: isso fica no Chat.",
      },
    ]);
    const tudo = msgs.map((x) => String(x.content)).join("\n");
    expect(tudo).not.toMatch(/maria@|987654321/);
    expect(tudo).toContain("E a [e-mail], respondeu? O número dela é [telefone]");
    expect(tudo).toContain("Não leio dados de pessoas, como [e-mail]: isso fica no Chat.");
  });

  it("a última mensagem leva a hora de Brasília e a pergunta, cortada em 500", () => {
    const m = mensagemDaPergunta(` ${"a".repeat(600)} `, new Date("2026-11-27T15:04:00-03:00"));
    expect(m).toMatch(/^Agora: .*15:04 \(horário de Brasília\)\nPergunta: a{500}$/);
  });

  it("o histórico: os números das respostas viram #, até 4.000 letras das mais novas", () => {
    expect(mascararNumeros("Chegaram 12 leads, 3,5 dias, às 15:30 e US$ 1,23.")).toBe(
      "Chegaram # leads, # dias, às # e US$ #.",
    );
    const longas = Array.from({ length: 10 }, (_, i) => ({
      pergunta: `pergunta ${i} ${"p".repeat(300)}`,
      resposta: "r".repeat(600),
    }));
    const msgs = historicoParaModelo(longas);
    const total = msgs.reduce((s, m) => s + String(m.content).length, 0);
    expect(total).toBeLessThanOrEqual(MAX_HISTORICO);
    // fica a mais nova
    expect(String(msgs[msgs.length - 2]!.content)).toContain("pergunta 9");
    expect(msgs.map((m) => m.role).slice(0, 2)).toEqual(["user", "assistant"]);
  });
});

describe("consultora: as telas", () => {
  it("as marcadas primeiro, depois as das ferramentas; sem o que o papel não vê; no máximo 2", () => {
    expect(
      telasDaResposta(["kanban", "inexistente"], ["resumo_periodo", "agora"], "admin"),
    ).toEqual([
      { area: "kanban", botao: "Abrir o Kanban" },
      { area: "dashboard", botao: "Abrir o Dashboard" },
    ]);
    expect(telasDaResposta(["configuracao"], ["situacao"], "atendente")).toEqual([
      { area: "dashboard", botao: "Abrir o Dashboard" },
    ]);
    expect(telasDaResposta([], ["situacao"], "admin")).toEqual([
      { area: "configuracao", botao: "Abrir a Configuração" },
    ]);
    expect(
      telasDaResposta(["ligacoes", "equipe", "chat"], [], "admin").map((t) => t.botao),
    ).toEqual(["Abrir as Ligações", "Abrir a Equipe"]);
  });
});

describe("consultora: a entrada da pergunta", () => {
  it("aceita a pergunta, o histórico (até 10, cortado) e a geração", () => {
    const historico = Array.from({ length: 12 }, (_, i) => ({
      pergunta: `q${i}`,
      resposta: "r".repeat(700),
    }));
    const e = lerEntradaPerguntar({ pergunta: "  Como foi?  ", historico, geracao: 2 });
    expect(e.pergunta).toBe("Como foi?");
    expect(e.historico).toHaveLength(10);
    expect(e.historico[0]!.pergunta).toBe("q2");
    expect(e.historico[0]!.resposta).toHaveLength(600);
  });

  it.each([
    [null],
    [{ pergunta: "", geracao: 1 }],
    [{ pergunta: "x".repeat(501), geracao: 1 }],
    [{ pergunta: "Oi", geracao: -1 }],
    [{ pergunta: "Oi", geracao: 1, historico: "x" }],
    [{ pergunta: "Oi", geracao: 1, historico: [{ pergunta: 1, resposta: "r" }] }],
  ])("recusa %j", (entrada) => {
    expect(() => lerEntradaPerguntar(entrada)).toThrow(/Pedido inválido/);
  });
});
