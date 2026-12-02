// O motor visto do site (TanStack Start), desde a ativação da Ciranda na edge (spec,
// §3 e §8, PR 4). O destino do motor é sempre a nina-worker da edge desta cópia, pelo ref do .env
// (refDoSite): o site registra esse endereço (motor_endereco_edge) e toca o motor (acordar_motor),
// nunca grava a origem do pedido nem chama a motor_endereco antiga, e não há fallback para o site.
// - garantirMotorDoSite: o preparo da cópia (prepararCopia) e o registro do endereço, juntos. É o
//   que src/server.ts pede na 1ª requisição de cada instância; só o sucesso dos dois conta.
// - garantirEnderecoDoSite: só o registro (o salvar da conexão falha se ele falhar).
// - tocarMotorDoSite: os toques do site (tela, salvar conexão, concluir onboarding, saída,
//   pedirEnvio). O tocarMotor da edge garante o registro antes do toque, independente do cache da
//   página, e protege a operação inteira pelo waitUntil.
// - ambienteDoSite: o que as rotas antigas (/api/public/...) passam aos handlers. Elas continuam
//   aceitando os callbacks que já as usam, mas o toque delas também vai para a edge.
// Ref ausente ou fora do formato: nada vai ao banco, e o log leva só o código (ref_invalido).
// Nenhuma função daqui lança.
import { refDoSite } from "./endereco-site.server";
import type { Ambiente } from "./nucleo/ambiente";
import {
  garantirEnderecoEdge,
  prepararCopia,
  tocarMotor,
  type OpcoesToque,
  type ResultadoToque,
} from "./nucleo/motor.server";

/** O destino do motor para os handlers das rotas antigas: a edge do ref. null = ref inválido. */
export function ambienteDoSite(): Ambiente | null {
  const ref = refDoSite();
  return ref === null ? null : { via: "edge", ref };
}

/** 500 das rotas antigas sem o ref (ambienteDoSite = null): sem fallback para o site. */
export function semAmbienteDoSite(): Response {
  return new Response("erro", {
    status: 500,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

/** O endereço da nina-worker deste ref registrado no motor. false = ref inválido ou o banco recusou. */
export async function garantirEnderecoDoSite(): Promise<boolean> {
  const ref = refDoSite();
  if (ref === null) return false;
  try {
    return await garantirEnderecoEdge(ref);
  } catch {
    return false;
  }
}

/**
 * A cópia preparada e o endereço da edge registrado, ao mesmo tempo. true só com os dois: o preparo
 * "pronta" ou "preparada" e o registro aceito.
 */
export async function garantirMotorDoSite(): Promise<boolean> {
  const [preparo, endereco] = await Promise.all([
    prepararCopia().catch(() => "falhou" as const),
    garantirEnderecoDoSite(),
  ]);
  return preparo !== "falhou" && endereco;
}

/**
 * Um toque do site no motor: o registro da edge e o acordar_motor (tocarMotor com o destino da
 * edge), sem origem. Teto de 3 s, ou o `tetoMs` menor. Nunca lança.
 */
export async function tocarMotorDoSite(opcoes: OpcoesToque = {}): Promise<ResultadoToque> {
  const ref = refDoSite();
  if (ref === null) {
    console.error("motor_toque_falhou", "ref_invalido");
    return "falhou";
  }
  try {
    return await tocarMotor({ via: "edge", ref }, opcoes);
  } catch {
    return "falhou";
  }
}
