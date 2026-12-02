// Os botões de tela da resposta da Ciranda consultora (spec, decisão 20): as telas de
// origem das ferramentas usadas e as que o modelo marcou com [[tela:<id>]], sem o que o papel não
// vê, no máximo 2. Puro.
import { AREAS, areaVisivelPara, type AreaId } from "../areas";
import type { PapelMembro } from "../exemplo/tipos";
import type { NomeFerramenta } from "./catalogo";

export interface BotaoTela {
  area: AreaId;
  botao: string;
}

export const MAX_TELAS = 2;

const ARTIGO: Record<AreaId, string> = {
  chat: "o",
  ligacoes: "as",
  contatos: "os",
  kanban: "o",
  dashboard: "o",
  equipe: "a",
  contexto: "o",
  configuracao: "a",
};

/** "Abrir o Chat", "Abrir a Configuração"… */
export function botaoDaTela(area: AreaId): BotaoTela {
  const nome = AREAS.find((a) => a.id === area)?.nome ?? area;
  return { area, botao: `Abrir ${ARTIGO[area]} ${nome}` };
}

/** A tela de origem de cada ferramenta, por papel. */
export function telaDaFerramenta(ferramenta: NomeFerramenta, papel: PapelMembro): AreaId {
  switch (ferramenta) {
    case "agora":
    case "retornos_hoje":
      return "chat";
    case "contexto":
      return "contexto";
    case "situacao":
      return papel === "admin" ? "configuracao" : "dashboard";
    default:
      return "dashboard";
  }
}

const ehArea = (id: string): id is AreaId => AREAS.some((a) => a.id === id);

/** As telas marcadas primeiro (a intenção da resposta), depois as das ferramentas usadas. */
export function telasDaResposta(
  marcadas: readonly string[],
  usadas: readonly NomeFerramenta[],
  papel: PapelMembro,
): BotaoTela[] {
  const ids: AreaId[] = [];
  for (const id of [...marcadas, ...usadas.map((f) => telaDaFerramenta(f, papel))]) {
    if (!ehArea(id) || !areaVisivelPara(id, papel) || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length === MAX_TELAS) break;
  }
  return ids.map(botaoDaTela);
}
