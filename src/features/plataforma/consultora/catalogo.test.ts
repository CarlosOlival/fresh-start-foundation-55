// O catálogo das métricas (spec, seção 3): falha se uma ferramenta devolver métrica
// fora do catálogo, se uma contagem não declarar o substantivo, ou se um substantivo do catálogo não
// estiver na lista da conferência. Roda cada ferramenta com os dados de exemplo.
// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import {
  CATALOGO,
  defDaMetrica,
  FERRAMENTAS,
  normalizar,
  SUBSTANTIVOS_CONTAVEIS,
  type NomeFerramenta,
} from "./catalogo";
import { AGORA, clienteDoUsuario } from "./__testes__/banco";
import { dadosDe, executarFerramenta } from "./__testes__/executar";
import { criarFerramentas, novoRegistro } from "./ferramentas.server";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

const ENTRADA: Partial<Record<NomeFerramenta, Record<string, unknown>>> = {
  resumo_periodo: { periodo: "7_dias" },
  funil: { periodo: "30_dias" },
  problemas: { periodo: "hoje" },
  custo: { periodo: "este_mes" },
};

describe("consultora: o catálogo das métricas", () => {
  it("toda contagem declara o substantivo (singular e plural), e todo substantivo está na lista da conferência", () => {
    for (const ferramenta of FERRAMENTAS) {
      for (const def of CATALOGO[ferramenta]) {
        if (def.tipo !== "contagem") {
          expect(def.substantivo, `${ferramenta}.${def.padrao}`).toBeUndefined();
          continue;
        }
        const s = def.substantivo;
        expect(s?.singular && s.plural, `${ferramenta}.${def.padrao}`).toBeTruthy();
        for (const w of [s!, ...(s!.sinonimos ?? [])].flatMap((x) => [x.singular, x.plural])) {
          expect(
            SUBSTANTIVOS_CONTAVEIS.has(normalizar(w)),
            `${ferramenta}.${def.padrao}: ${w}`,
          ).toBe(true);
        }
      }
    }
  });

  it("as palavras do Dashboard e as de fora de ferramenta estão na lista; as que nenhuma ferramenta conta, não", () => {
    for (const w of [
      "erro",
      "áudios",
      "envio",
      "desconexão",
      "perdidos",
      "passagem",
      "documento",
      "falha",
      "ligação",
      "convites",
      "reais",
      "segundos",
    ]) {
      expect(SUBSTANTIVOS_CONTAVEIS.has(normalizar(w)), w).toBe(true);
    }
    for (const w of [
      "pergunta",
      "vez",
      "tela",
      "momento",
      "pouco",
      "novidade",
      "dica",
      "coisa",
      "area",
    ]) {
      expect(SUBSTANTIVOS_CONTAVEIS.has(normalizar(w)), w).toBe(false);
    }
  });

  it("a chave casa com o tipo certo: a variação do motivo é porcentagem, e o motivo pode ter algarismo", () => {
    expect(defDaMetrica("resumo_periodo", "passados_motivo.sem_credito_variacao")?.tipo).toBe(
      "porcentagem",
    );
    expect(defDaMetrica("resumo_periodo", "passados_motivo.sem_credito")?.tipo).toBe("contagem");
    expect(defDaMetrica("resumo_periodo", "resposta_nina_p90_variacao")?.tipo).toBe("porcentagem");
    expect(defDaMetrica("retornos_hoje", "nao_enviados.fora_24h")?.tipo).toBe("contagem");
  });

  it.each(["admin", "atendente"] as const)(
    "cada ferramenta (%s) só devolve métricas do catálogo",
    async (papel) => {
      const { cliente } = clienteDoUsuario({ papel });
      const registro = novoRegistro();
      const ferramentas = criarFerramentas({ cliente, papel, agora: AGORA }, registro);
      for (const nome of FERRAMENTAS) {
        if (!(nome in ferramentas)) {
          expect(papel === "atendente" && nome === "custo", nome).toBe(true);
          continue;
        }
        // um registro por ferramenta: o orçamento da pergunta não corta o teste
        const r = novoRegistro();
        const fs = criarFerramentas({ cliente, papel, agora: AGORA }, r);
        const dados = dadosDe(await executarFerramenta(fs, nome, ENTRADA[nome] ?? {}));
        expect(dados["erro"], nome).toBeUndefined();
        const metricas = dados["metricas"] as Record<string, unknown>;
        // a situação sem nada parado não tem número (nem o "desde")
        if (nome !== "situacao") expect(Object.keys(metricas).length, nome).toBeGreaterThan(0);
        for (const chave of Object.keys(metricas)) {
          expect(defDaMetrica(nome, chave), `${nome}.${chave} fora do catálogo`).not.toBeNull();
        }
        // o que vai ao modelo é o que o registro guarda para as referências
        expect(Object.keys(r.chamadas.get("c1")!.metricas).sort(), nome).toEqual(
          Object.keys(metricas).sort(),
        );
      }
    },
  );
});
