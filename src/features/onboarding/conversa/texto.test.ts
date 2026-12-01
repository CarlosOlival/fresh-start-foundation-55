import { describe, expect, it } from "vitest";

import { ROTEIRO } from "../roteiro";
import {
  aplicarSugestao,
  emUmaLinha,
  inicioDaEdicao,
  inicioDaSelecao,
  normalizarResposta,
  paragrafos,
  sugestaoAtiva,
} from "./texto";

describe("normalizarResposta", () => {
  it("tira só as pontas: as quebras de dentro ficam, inclusive as linhas vazias", () => {
    expect(normalizarResposta("  \n linha 1\n\n\nlinha 2  \n ")).toBe("linha 1\n\n\nlinha 2");
  });

  it("CRLF e CR viram LF", () => {
    expect(normalizarResposta("a\r\nb\rc")).toBe("a\nb\nc");
  });
});

describe("emUmaLinha (o painel)", () => {
  it("junta as linhas não vazias com ponto médio, cada uma sem os espaços das pontas", () => {
    expect(emUmaLinha("Prazo de entrega\nPreço\n\n  Medo do 3D  ")).toBe(
      "Prazo de entrega · Preço · Medo do 3D",
    );
  });

  it("guarda o que a pessoa digitou: marcador de lista e pontuação ficam, e o ponto médio também", () => {
    expect(emUmaLinha("- Prazo\nSeja leve.\nHorários:\nseg a sex")).toBe(
      "- Prazo · Seja leve. · Horários: · seg a sex",
    );
    expect(emUmaLinha("- Projeto em 3D")).toBe("- Projeto em 3D");
  });

  it("uma linha só fica como está", () => {
    expect(emUmaLinha("  Projeto em 3D ")).toBe("Projeto em 3D");
  });
});

describe("paragrafos (o resumo)", () => {
  it("guarda os parágrafos, mas junta as linhas vazias seguidas numa só", () => {
    expect(paragrafos("Parágrafo 1   \nlinha 2\n\n\n\nParágrafo 2\r\n")).toBe(
      "Parágrafo 1\nlinha 2\n\nParágrafo 2",
    );
  });
});

describe("aplicarSugestao", () => {
  const tom = ROTEIRO.find((p) => p.campo === "tom_voz")!.sugestoes!.map((s) => s.texto);
  const [leve, , formal, animado] = tom as [string, string, string, string];

  it("caixa vazia recebe a sugestão", () => {
    expect(aplicarSugestao("", formal, tom)).toBe(formal);
    expect(aplicarSugestao(" \n ", formal, tom)).toBe(formal);
  });

  it("trocar de sugestão troca só o texto da anterior", () => {
    expect(aplicarSugestao(formal, animado, tom)).toBe(animado);
    expect(aplicarSugestao(`${formal}\nSem gírias.`, leve, tom)).toBe(`${leve}\nSem gírias.`);
  });

  it("o texto da pessoa fica, na linha de baixo da sugestão", () => {
    expect(aplicarSugestao("Nunca prometa desconto.", animado, tom)).toBe(
      `${animado}\nNunca prometa desconto.`,
    );
  });

  it("clicar na sugestão ativa desmarca: sai só ela, e o complemento da pessoa fica", () => {
    expect(aplicarSugestao(formal, formal, tom)).toBe("");
    expect(aplicarSugestao(`${formal}\nSem gírias.`, formal, tom)).toBe("Sem gírias.");
    expect(aplicarSugestao(`${formal}  \n\nSem gírias.`, formal, tom)).toBe("\nSem gírias.");
  });

  it("a sugestão do começo, com complemento ou espaço no fim da linha, continua ativa", () => {
    expect(sugestaoAtiva(`${formal}\nSem gírias.`, tom)).toBe(formal);
    expect(sugestaoAtiva(`${formal}  `, tom)).toBe(formal);
    expect(sugestaoAtiva(`${formal} Sempre.`, tom)).toBeNull();
  });

  it("sugestão que é começo de outra não é trocada pela metade", () => {
    const horario = ROTEIRO.find((p) => p.campo === "horario")!.sugestoes!.map((s) => s.texto);
    const [h24, util, sabado] = horario as [string, string, string];
    expect(aplicarSugestao(sabado, util, horario)).toBe(util);
    expect(aplicarSugestao(util, h24, horario)).toBe(h24);
  });

  it("sugestão citada no meio do texto, ou seguida de outra coisa na mesma linha, não é trocada", () => {
    const citada = `Prefiro algo como ${formal} Mas sem exagero.`;
    expect(aplicarSugestao(citada, animado, tom)).toBe(`${animado}\n${citada}`);
    expect(aplicarSugestao(`${formal} Sempre.`, animado, tom)).toBe(
      `${animado}\n${formal} Sempre.`,
    );
  });

  it("sugestão editada vira texto da pessoa: a nova entra em cima e a editada fica", () => {
    const editada = "Formal: trate por senhor e evite abreviações.";
    expect(sugestaoAtiva(editada, tom)).toBeNull();
    expect(aplicarSugestao(editada, animado, tom)).toBe(`${animado}\n${editada}`);
  });

  it("$ no texto não vira padrão de troca", () => {
    expect(aplicarSugestao("a", "R$ 10 $&", ["x"])).toBe("R$ 10 $&\na");
    expect(aplicarSugestao("x\nb", "R$ 10 $&", ["x"])).toBe("R$ 10 $&\nb");
  });
});

describe("inicioDaEdicao", () => {
  const S = "Formal: trate por senhor ou senhora e evite abreviações.";

  it("sem a seleção, é o primeiro caractere que mudou", () => {
    expect(inicioDaEdicao(S, `${S}\nSem gírias.`)).toBe(S.length);
    expect(inicioDaEdicao(S, S.replace("senhor", "doutor"))).toBe(S.indexOf("senhor"));
    expect(inicioDaEdicao(S, S)).toBe(Infinity);
  });

  it("colar o mesmo texto por cima de tudo começa no começo da seleção", () => {
    const sel = { inicio: 0, fim: S.length, tipo: "insertFromPaste" };
    expect(inicioDaEdicao(S, `${S}\nExceto feriados.`, sel)).toBe(0);
  });

  it("com seleção, vale o começo dela mesmo quando o valor não muda", () => {
    const tudo = `${S}\nExceto feriados.`;
    const sel = { inicio: 0, fim: tudo.length, tipo: "insertFromPaste" };
    expect(inicioDaEdicao(tudo, tudo, sel)).toBe(0);
    expect(inicioDaEdicao(tudo, tudo)).toBe(Infinity);
  });

  it("quebrar a linha no fim da sugestão começa depois dela; apagar para trás, um antes", () => {
    const fim = { inicio: S.length, fim: S.length };
    expect(inicioDaEdicao(S, `${S}\n`, { ...fim, tipo: "insertLineBreak" })).toBe(S.length);
    expect(inicioDaEdicao(S, `${S}\nX`, { ...fim, tipo: "deleteContentBackward" })).toBe(
      S.length - 1,
    );
  });

  it("apagar para trás com o cursor no começo não mexe em nada (o chip continua do chip)", () => {
    const comeco = { inicio: 0, fim: 0, tipo: "deleteContentBackward" };
    expect(inicioDaSelecao(comeco)).toBe(Infinity);
    expect(inicioDaEdicao(S, S, comeco)).toBe(Infinity);
  });
});
