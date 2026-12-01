// O preparo da cópia antes da 1ª conta (spec, §3, "Primeira conta"). A 1ª
// conta só vira admin pelo gatilho membros_primeira_conta, que a preparar_copia() instala numa
// cópia nova. A página espera o preparo no máximo 2 s (src/server.ts) e segue: com o banco lento, o
// cadastro chegava antes do gatilho, e a 1ª conta nascia sem admin. Por isso o cadastro
// (CriarConta.tsx, pela função prepararCadastro) espera o preparo de verdade, com um teto largo, e
// só cria a conta depois dele. O preparo é o mesmo do servidor (prepararCopia: lembrado por 1 h na
// instância, e a falha não fica lembrada). Não é verificação das funções da edge.
// A função é pública (ainda não há conta): como a página (src/server.ts), cada instância pede o
// preparo no máximo 1 vez a cada 30 s depois de uma falha. Dentro da pausa, o cadastro responde o
// "tente de novo" sem pedir nada ao banco; cadastros ao mesmo tempo dividem o mesmo preparo.
// Carregado só dentro do handler (preparo.functions.ts): o supabaseAdmin nunca vai ao navegador.

/** Até quanto o cadastro espera o preparo da cópia (o banco lento, a partida a frio). */
export const TETO_PREPARO_CADASTRO_MS = 20_000;

export type ResultadoPrepararCadastro = { ok: true } | { ok: false; erro: "preparo_falhou" };

/**
 * A pausa depois de uma falha (ou do teto), por instância: a mesma da página (REPREPARAR_APOS_MS
 * em src/server.ts).
 */
export const PAUSA_APOS_FALHA_MS = 30_000;

const FALHOU: ResultadoPrepararCadastro = { ok: false, erro: "preparo_falhou" };

/** O preparo que um cadastro desta instância pediu e ainda não terminou. */
let emAndamento: Promise<ResultadoPrepararCadastro> | null = null;
/** Quando o último preparo pedido pelo cadastro falhou (Date.now()); null = não falhou. */
let falhouEm: number | null = null;

async function preparar(tetoMs: number): Promise<ResultadoPrepararCadastro> {
  try {
    const { comTeto, prepararCopia } = await import("@/features/mensageria/nucleo/motor.server");
    const r = await comTeto(prepararCopia(), tetoMs, "falhou" as const);
    return r === "falhou" ? FALHOU : { ok: true };
  } catch {
    return FALHOU;
  }
}

/**
 * Espera a cópia preparada (prepararCopia), até `tetoMs`. "pronta" ou "preparada" = pode criar a
 * conta; a falha ou o teto = não pode, e o cadastro pede para tentar de novo. Um preparo do
 * cadastro em andamento é dividido; sem ele, nos 30 s depois de uma falha, responde a falha na hora,
 * sem pedir o preparo. Nunca lança.
 */
export function prepararCadastroLogica(
  opcoes: { tetoMs?: number } = {},
): Promise<ResultadoPrepararCadastro> {
  if (emAndamento) return emAndamento;
  if (falhouEm !== null && Date.now() - falhouEm < PAUSA_APOS_FALHA_MS) {
    return Promise.resolve(FALHOU);
  }
  const promessa = preparar(opcoes.tetoMs ?? TETO_PREPARO_CADASTRO_MS).then((r) => {
    falhouEm = r.ok ? null : Date.now();
    if (emAndamento === promessa) emAndamento = null;
    return r;
  });
  emAndamento = promessa;
  return promessa;
}
