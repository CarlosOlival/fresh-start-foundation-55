// Os endereços das funções da Ciranda no Supabase da própria cópia (spec, §2 e
// §4.1): o ref validado, as URLs canônicas e o reconhecimento, com rigor, das URLs de webhook que
// são de uma conexão (o caminho antigo do site e o da edge). Puro: sem ambiente e sem nada do
// pedido (Origin, Host, Referer). Quem usa passa o ref: o site lê do .env
// (endereco-site.server.ts); a edge vai ler do SUPABASE_URL dela. Ref inválido nunca vira outro
// endereço: montar lança ref_invalido, e reconhecer não reconhece a edge. Na edge, o ref sai de
// refDaUrlDoProjeto.
import type { AcaoLigacao } from "../ligacoes/tipos";
import { NOMES_SEGREDOS, type GatewayId } from "./tipos";

/** O ref de um projeto do Supabase: 20 letras minúsculas ou dígitos (proposta da spec, §2). */
const REF = /^[a-z0-9]{20}$/;
/** O id de uma conexão (crypto.randomUUID, em minúsculas). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** O token do ?t= que nós geramos (gerarSegredo: base64url, sem "="). */
const TOKEN = /^[A-Za-z0-9_-]{1,256}$/;
/** Nome de host em minúsculas, com ao menos um ponto: sem porta, usuário, IP com porta ou escape. */
const HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** https://<autoridade><caminho>[?<query>], sem fragmento. As partes são conferidas uma a uma. */
const PARTES = /^https:\/\/([^/?#]+)(\/[^?#]*)(?:\?([^#]*))?$/;
/** Teto de tamanho do que se tenta reconhecer (o que vem do gateway). */
const MAX_URL = 2048;

export const FUNCAO_WHATSAPP = "nina-whatsapp";
export const FUNCAO_WORKER = "nina-worker";
export const FUNCAO_LIGACOES = "nina-ligacoes";

/** O ref, se tem o formato; null = ausente ou fora do formato. */
export function lerRef(valor: unknown): string | null {
  return typeof valor === "string" && REF.test(valor) ? valor : null;
}

/** O SUPABASE_URL da edge: https://<ref>.supabase.co, com no máximo a barra do fim. */
const URL_DO_PROJETO = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/;

/**
 * O ref a partir do SUPABASE_URL do ambiente da edge (spec, §2): só
 * https://<ref>.supabase.co, lido do texto cru. Recusa http, porta, usuário ou senha, caminho além
 * de "/", query, fragmento, maiúscula, espaço e outro domínio (o proxy do site,
 * c--…-prod.lovable.cloud, também fica de fora). null = fora disso; quem chama não procura outro.
 */
export function refDaUrlDoProjeto(valor: unknown): string | null {
  if (typeof valor !== "string" || valor.length > 64) return null;
  return lerRef(URL_DO_PROJETO.exec(valor)?.[1]);
}

function exigirRef(ref: string): string {
  if (lerRef(ref) === null) throw new Error("ref_invalido");
  return ref;
}

function exigirConexao(conexaoId: string): string {
  if (!UUID.test(conexaoId)) throw new Error("conexao_invalida");
  return conexaoId;
}

/** O host das funções do projeto: <ref>.supabase.co. */
export function hostDasFuncoes(ref: string): string {
  return `${exigirRef(ref)}.supabase.co`;
}

/** https://<ref>.supabase.co/functions/v1, sem barra no fim. */
export function baseDasFuncoes(ref: string): string {
  return `https://${hostDasFuncoes(ref)}/functions/v1`;
}

/** O caminho do webhook antigo, no site: /api/public/whatsapp/<gateway>/<conexão>. */
export function caminhoWebhookLegado(gateway: GatewayId, conexaoId: string): string {
  return `/api/public/whatsapp/${gateway}/${exigirConexao(conexaoId)}`;
}

/** O caminho do webhook na edge: /functions/v1/nina-whatsapp/<gateway>/<conexão>. */
export function caminhoWebhookEdge(gateway: GatewayId, conexaoId: string): string {
  return `/functions/v1/${FUNCAO_WHATSAPP}/${gateway}/${exigirConexao(conexaoId)}`;
}

/** O webhook da conexão na edge; com tokenUrl (Z-API e Evolution), ?t= codificado. */
export function urlWebhookEdge(
  ref: string,
  gateway: GatewayId,
  conexaoId: string,
  tokenUrl?: string,
): string {
  const base = `https://${hostDasFuncoes(ref)}${caminhoWebhookEdge(gateway, conexaoId)}`;
  return tokenUrl ? `${base}?t=${encodeURIComponent(tokenUrl)}` : base;
}

/** O worker da mensageria na edge. */
export function urlWorkerEdge(ref: string): string {
  return `${baseDasFuncoes(ref)}/${FUNCAO_WORKER}`;
}

/** Um callback das ligações na edge (início, equipe ou pós-chamada). */
export function urlLigacaoEdge(ref: string, conexaoId: string, acao: AcaoLigacao): string {
  return `${baseDasFuncoes(ref)}/${FUNCAO_LIGACOES}/${exigirConexao(conexaoId)}/${acao}`;
}

/** O gateway leva o token na URL do webhook (Z-API e Evolution). */
function levaToken(gateway: GatewayId): boolean {
  return NOMES_SEGREDOS[gateway].includes("tokenUrl");
}

export type WebhookReconhecido = {
  /** legado = o caminho do site (qualquer host HTTPS); edge = o host do ref próprio */
  via: "legado" | "edge";
  /** o valor do ?t= (só Z-API e Evolution); null = sem query */
  token: string | null;
};

export type WebhookEsperado = {
  gateway: GatewayId;
  conexaoId: string;
  /** o ref próprio; null = desconhecido, e o endereço da edge nunca é reconhecido */
  ref: string | null;
};

/**
 * A URL é o webhook desta conexão? Reconhece só duas formas, lidas do texto cru, sem normalizar:
 * - legado: https://<host>/api/public/whatsapp/<gateway>/<conexão>, com qualquer host HTTPS que
 *   não seja do Supabase (o site, na prévia ou publicado; o id da conexão não vem no remix);
 * - edge: https://<ref próprio>.supabase.co/functions/v1/nina-whatsapp/<gateway>/<conexão>.
 * Z-API e Evolution aceitam só a query ?t=<token> (o token não é conferido aqui); os outros,
 * nenhuma. Recusa porta, usuário, maiúscula no host, fragmento, barra a mais, escape (%2F, \),
 * sufixo no id, outro gateway, outra conexão, outro ref e o endereço da edge sem ref. null = não é.
 */
export function reconhecerWebhook(
  url: unknown,
  esperado: WebhookEsperado,
): WebhookReconhecido | null {
  if (typeof url !== "string" || url.length > MAX_URL) return null;
  if (!UUID.test(esperado.conexaoId)) return null;
  const partes = PARTES.exec(url);
  if (!partes) return null;
  const [, host = "", caminho = "", query] = partes;
  if (!HOST.test(host)) return null;

  let token: string | null = null;
  if (query !== undefined) {
    if (!levaToken(esperado.gateway)) return null;
    const t = /^t=(.*)$/.exec(query)?.[1];
    if (t === undefined || !TOKEN.test(t)) return null;
    token = t;
  }

  const ref = lerRef(esperado.ref);
  if (caminho === caminhoWebhookEdge(esperado.gateway, esperado.conexaoId)) {
    return ref !== null && host === hostDasFuncoes(ref) ? { via: "edge", token } : null;
  }
  if (caminho === caminhoWebhookLegado(esperado.gateway, esperado.conexaoId)) {
    return host === "supabase.co" || host.endsWith(".supabase.co")
      ? null
      : { via: "legado", token };
  }
  return null;
}
