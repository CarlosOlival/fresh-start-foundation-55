// Conexões de WhatsApp e chaves de IA no banco, pelo servidor (supabaseAdmin, que ignora RLS).
// Os segredos chegam e saem daqui em texto puro, mas só vão ao banco cifrados (cifra.ts), com
// o dado associado preso ao id da linha. Nenhum erro daqui cita valor de segredo.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database, Json } from "@/integrations/supabase/types";

import { manterLigacoes } from "../ligacoes/gravadas";
import { aadChave, aadConexao, cifrar, decifrar } from "./cifra";
import {
  AVISO_DO_WEBHOOK,
  desligarWebhookDaConexao,
  detalheDoWebhook,
  TETO_DESLIGAR_WEBHOOK_MS,
  type AvisoWebhook,
  type WebhookDesligado,
} from "./desligar-webhook.server";
import { pararFilaDaConexao } from "./parar-fila.server";
import {
  ERRO_OUTRA_INSTANCIA,
  GATEWAYS_MENSAGERIA,
  PARAMETRO_GERADOS_PENDENTES,
  type ConexaoServidor,
  type GatewayId,
} from "./tipos";

type Finalidade = Database["public"]["Enums"]["ia_finalidade"];
type Provedor = Database["public"]["Enums"]["ia_provedor"];

const COLUNAS_CONEXAO = "id, gateway, id_externo, parametros, segredos, oficial";

/** Falha de banco sem nenhum dado da linha: só a operação. */
function falhaBanco(operacao: string): Error {
  return new Error(`banco_${operacao}`);
}

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Os valores de texto de um objeto jsonb (os segredos cifrados); o resto é ignorado. */
function soTextos(v: unknown): Record<string, string> {
  const textos: Record<string, string> = {};
  if (!ehObjeto(v)) return textos;
  for (const [nome, valor] of Object.entries(v))
    if (typeof valor === "string") textos[nome] = valor;
  return textos;
}

function ehGateway(v: unknown): v is GatewayId {
  return typeof v === "string" && (GATEWAYS_MENSAGERIA as readonly string[]).includes(v);
}

type LinhaConexao = {
  id: string;
  gateway: string;
  id_externo: string;
  parametros: Json;
  segredos: Json;
  oficial: boolean | null;
};

async function montarConexaoServidor(linha: LinhaConexao): Promise<ConexaoServidor | null> {
  if (!ehGateway(linha.gateway)) return null;
  const segredos: Record<string, string> = {};
  if (ehObjeto(linha.segredos)) {
    for (const [nome, valor] of Object.entries(linha.segredos)) {
      if (typeof valor !== "string") throw new Error("cifra_invalida");
      segredos[nome] = await decifrar(valor, aadConexao(linha.id, nome));
    }
  }
  return {
    id: linha.id,
    gateway: linha.gateway,
    id_externo: linha.id_externo,
    parametros: ehObjeto(linha.parametros) ? linha.parametros : {},
    segredos,
    oficial: linha.oficial === true,
  };
}

/** Carrega a conexão pelo id, com os segredos decifrados. null = não existe. */
export async function carregarConexao(id: string): Promise<ConexaoServidor | null> {
  const { data, error } = await supabaseAdmin
    .from("conexoes")
    .select(COLUNAS_CONEXAO)
    .eq("id", id)
    .maybeSingle();
  if (error) throw falhaBanco("ler_conexao");
  return data ? montarConexaoServidor(data as LinhaConexao) : null;
}

/** A conexão (gateway, id_externo), com os segredos decifrados. null = não existe. */
export async function carregarConexaoPorExterno(
  gateway: GatewayId,
  idExterno: string,
): Promise<ConexaoServidor | null> {
  const { data, error } = await supabaseAdmin
    .from("conexoes")
    .select(COLUNAS_CONEXAO)
    .eq("gateway", gateway)
    .eq("id_externo", idExterno)
    .maybeSingle();
  if (error) throw falhaBanco("ler_conexao");
  return data ? montarConexaoServidor(data as LinhaConexao) : null;
}

/**
 * Os parametros da conexão (gateway, id_externo), sem os segredos. null = não existe. Só para a
 * conferência antes de falar com o gateway (a instância da Evolution em outro servidor): quem
 * decide é a gravação (gravarConexao, mesmaInstancia).
 */
export async function lerParametrosPorExterno(
  gateway: GatewayId,
  idExterno: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin
    .from("conexoes")
    .select("parametros")
    .eq("gateway", gateway)
    .eq("id_externo", idExterno)
    .maybeSingle();
  if (error) throw falhaBanco("ler_conexao");
  if (!data) return null;
  return ehObjeto(data.parametros) ? data.parametros : {};
}

/** A conexão ativa (no máximo uma), com os segredos decifrados. */
export async function conexaoAtiva(): Promise<ConexaoServidor | null> {
  const { data, error } = await supabaseAdmin
    .from("conexoes")
    .select(COLUNAS_CONEXAO)
    .eq("ativa", true)
    .maybeSingle();
  if (error) throw falhaBanco("ler_conexao");
  return data ? montarConexaoServidor(data as LinhaConexao) : null;
}

async function cifrarSegredos(
  id: string,
  segredos: Record<string, string>,
): Promise<Record<string, string>> {
  const cifrados: Record<string, string> = {};
  for (const [nome, valor] of Object.entries(segredos)) {
    cifrados[nome] = await cifrar(valor, aadConexao(id, nome));
  }
  return cifrados;
}

/** Exige que a escrita tenha atingido exatamente 1 linha (UPDATE sob RLS falha calado). */
function exigirUmaLinha(r: { data: unknown[] | null; error: unknown }, operacao: string): void {
  if (r.error || !r.data || r.data.length !== 1) throw falhaBanco(operacao);
}

// Auditoria é melhor esforço: a escrita principal já deu certo e não é desfeita. A falha fica
// no log só com o código da operação.
async function auditar(linha: Database["public"]["Tables"]["auditoria"]["Insert"]): Promise<void> {
  try {
    const r = await supabaseAdmin.from("auditoria").insert(linha).select("id");
    exigirUmaLinha(r, "auditoria");
  } catch {
    console.error("auditoria_falhou", linha.acao);
  }
}

export type NovaConexao = {
  gateway: GatewayId;
  /** rótulo da conexão (número ou instância) */
  nome: string;
  id_externo: string;
  parametros: Record<string, unknown>;
  /** em texto puro; são cifrados aqui */
  segredos: Record<string, string>;
  membroId: string;
};

export type ConexaoGravada = {
  id: string;
  /**
   * Os segredos de `preservar` como ficaram gravados, decifrados (relidos depois da escrita): são
   * os que valem para a URL e o webhook. Ausente = sem `preservar`.
   */
  gerados?: Record<string, string>;
  /**
   * Com marcarPendentes: os gerados que ainda não foram confirmados no gateway, como ficaram
   * gravados (relidos depois da escrita).
   */
  pendentes?: string[];
  /**
   * A conexão que saiu no Trocar (decisão 10 da spec-lacunas-mensageria), quando o webhook dela
   * ficou no provedor: webhook_no_painel (Meta e Z-API) ou webhook_nao_desligado. Ausente = não
   * havia outra ativa, ou o webhook dela foi desligado.
   */
  anterior?: { gateway: GatewayId; aviso: AvisoWebhook };
};

/**
 * O Trocar parou no meio, depois de mexer na conexão anterior (o salvar mostra o texto de cada um):
 * troca_sem_desativar = o webhook da anterior já foi desligado no provedor, mas ela não foi
 * desativada (segue ativa e surda); troca_sem_ativar = a anterior saiu, mas a nova não ficou ativa;
 * troca_sem_ativar_no_painel = o mesmo, e o webhook da anterior ficou no provedor. Salvar de novo
 * termina a troca.
 */
export type TrocaIncompleta =
  "troca_sem_desativar" | "troca_sem_ativar" | "troca_sem_ativar_no_painel";

type LinhaLida = { id: string; parametros: Json; segredos: Json; atualizado_em: string };

async function lerLinhaPorExterno(
  gateway: GatewayId,
  idExterno: string,
): Promise<LinhaLida | null> {
  const r = await supabaseAdmin
    .from("conexoes")
    .select("id, parametros, segredos, atualizado_em")
    .eq("gateway", gateway)
    .eq("id_externo", idExterno)
    .maybeSingle();
  if (r.error) throw falhaBanco("ler_conexao");
  return r.data;
}

/** Os nomes em parametros.geradosPendentes (o que não for texto é ignorado). */
export function lerGeradosPendentes(parametros: unknown): string[] {
  const v = ehObjeto(parametros) ? parametros[PARAMETRO_GERADOS_PENDENTES] : undefined;
  return Array.isArray(v) ? v.filter((n): n is string => typeof n === "string") : [];
}

/**
 * O que vai na linha: os segredos novos, cifrados com o id dela; os de `preservar` que a linha já
 * tem ficam como estão (o mesmo salvar, spec-nina-na-edge §4: dois salvamentos ao mesmo tempo
 * convergem para o primeiro gravado); e as ligações (manterLigacoes). O preservado é aberto antes
 * de gravar: o que não abre faz o salvar falhar antes de qualquer escrita, sem trocar calado. Com
 * `marcar`, os pendentes: o gerado escrito agora fica pendente; o preservado segue o que a linha
 * dizia.
 */
async function juntarComLinha(
  base: LinhaLida | null,
  id: string,
  nova: NovaConexao,
  preservar: readonly string[],
  marcar: boolean,
): Promise<{ parametros: Record<string, unknown>; segredos: Record<string, string> }> {
  const cifrados = await cifrarSegredos(id, nova.segredos);
  const guardados = base ? soTextos(base.segredos) : {};
  const pendentesAntes = base ? lerGeradosPendentes(base.parametros) : [];
  const pendentes: string[] = [];
  for (const nome of preservar) {
    const guardado = guardados[nome];
    if (!guardado) {
      pendentes.push(nome);
      continue;
    }
    await decifrar(guardado, aadConexao(id, nome));
    cifrados[nome] = guardado;
    if (pendentesAntes.includes(nome)) pendentes.push(nome);
  }
  // salvar o mesmo número de novo mantém as ligações (spec-ligacoes 2.1): o estado e os dois
  // segredos, já cifrados com o id da mesma linha, são copiados como estão
  const junta = base
    ? manterLigacoes(
        { parametros: ehObjeto(base.parametros) ? base.parametros : {}, segredos: guardados },
        { parametros: nova.parametros, segredos: cifrados },
      )
    : { parametros: { ...nova.parametros }, segredos: cifrados };
  if (marcar) {
    delete junta.parametros[PARAMETRO_GERADOS_PENDENTES];
    if (pendentes.length > 0) junta.parametros[PARAMETRO_GERADOS_PENDENTES] = pendentes;
  }
  return junta;
}

/**
 * Tira de parametros.geradosPendentes os segredos de `usados` (nome → valor usado no configurar
 * do webhook que deu certo), só se o valor gravado ainda é o usado: um salvar atrasado não
 * confirma o token de uma reconexão posterior. A escrita vai presa à versão da linha (o
 * atualizado_em), com até 3 leituras: o que outro gravou no meio fica. Sem a marca, não escreve
 * nada. Lança banco_* se não conseguir.
 */
export async function confirmarGerados(
  id: string,
  usados: Readonly<Record<string, string>>,
): Promise<void> {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const lida = await supabaseAdmin
      .from("conexoes")
      .select("parametros, segredos, atualizado_em")
      .eq("id", id)
      .maybeSingle();
    if (lida.error) throw falhaBanco("ler_conexao");
    if (!lida.data) return;
    const guardados = soTextos(lida.data.segredos);
    const confirmados: string[] = [];
    for (const [nome, valor] of Object.entries(usados)) {
      const guardado = guardados[nome];
      if (!guardado) continue;
      let atual: string;
      try {
        atual = await decifrar(guardado, aadConexao(id, nome));
      } catch {
        continue;
      }
      if (atual === valor) confirmados.push(nome);
    }
    const antes = lerGeradosPendentes(lida.data.parametros);
    const restantes = antes.filter((n) => !confirmados.includes(n));
    if (restantes.length === antes.length) return;
    const parametros = ehObjeto(lida.data.parametros) ? { ...lida.data.parametros } : {};
    if (restantes.length > 0) parametros[PARAMETRO_GERADOS_PENDENTES] = restantes;
    else delete parametros[PARAMETRO_GERADOS_PENDENTES];
    const r = await supabaseAdmin
      .from("conexoes")
      .update({ parametros: parametros as NonNullable<Json> })
      .eq("id", id)
      .eq("atualizado_em", lida.data.atualizado_em)
      .select("id");
    if (r.error) throw falhaBanco("gravar_conexao");
    if ((r.data ?? []).length === 1) return;
  }
  throw falhaBanco("gravar_conexao");
}

/**
 * Grava a conexão e a deixa como a única ativa. Se já existe a mesma (gateway, id_externo),
 * reaproveita a linha. Devolve o id da conexão e o aviso do webhook da anterior.
 * Ordem: (1) grava a nova inativa, com os segredos; (1b) desliga o webhook da anterior no
 * provedor, como o Desconectar (melhor esforço, com o teto); (2) desativa a anterior (o gatilho
 * conexoes_desativar apaga os segredos dela, sem volta); (2b) para a fila da anterior em silêncio,
 * como o Desconectar (decisão 16; melhor esforço, a falha fica na auditoria): entre o (2) e o (3)
 * não há conexão ativa, e o pegar_envios não concorre com as órfãs; (3) ativa a nova. Falha em
 * (1) não mexe em nada. Falha em (2) depois de desligar o webhook lança troca_sem_desativar. Falha em (3)
 * deixa sem conexão ativa, mas a nova fica com os segredos: salvar de novo reaproveita a linha e
 * ativa; com anterior, lança troca_sem_ativar (ou troca_sem_ativar_no_painel), porque no salvar
 * seguinte ela já não é a ativa e o aviso do webhook dela se perderia.
 */
export async function gravarConexao(
  nova: NovaConexao,
  opcoes?: {
    tetoWebhookMs?: number;
    /**
     * O ref do projeto desta cópia, para o desligar do webhook da anterior reconhecer o endereço
     * da edge (PosseWebhook). Ausente = null: só o caminho antigo do site.
     */
    ref?: string | null;
    /**
     * Roda com a anterior ainda ativa e com os segredos, antes do (1b): as ligações pelo WhatsApp
     * saem (D15 da spec-ligacoes). Melhor esforço: uma falha não para a troca.
     */
    antesDeDesativar?: (anteriorId: string) => Promise<unknown>;
    /**
     * Os segredos que nós geramos (o mesmo salvar): o que a linha já tem fica, e o de
     * nova.segredos só entra onde ela não tem. Os que ficaram voltam em `gerados`, relidos.
     */
    preservar?: readonly string[];
    /**
     * Guarda em parametros.geradosPendentes os de `preservar` ainda sem confirmação no gateway
     * (PARAMETRO_GERADOS_PENDENTES); os que ficaram voltam em `pendentes`.
     */
    marcarPendentes?: boolean;
    /**
     * A linha que já existe é a mesma instância? (Evolution: o mesmo servidor.) false lança
     * ERRO_OUTRA_INSTANCIA: antes de qualquer escrita, ou na releitura, se outro salvar a mudou.
     */
    mesmaInstancia?: (parametros: Record<string, unknown>) => boolean;
  },
): Promise<ConexaoGravada> {
  const preservar = opcoes?.preservar ?? [];
  const marcar = opcoes?.marcarPendentes === true;
  const conferirInstancia = (linha: { parametros: Json } | null) => {
    if (!linha || !opcoes?.mesmaInstancia) return;
    if (!opcoes.mesmaInstancia(ehObjeto(linha.parametros) ? linha.parametros : {})) {
      throw new Error(ERRO_OUTRA_INSTANCIA);
    }
  };
  let base = await lerLinhaPorExterno(nova.gateway, nova.id_externo);
  conferirInstancia(base);

  const ativa = await supabaseAdmin
    .from("conexoes")
    .select("id, gateway")
    .eq("ativa", true)
    .maybeSingle();
  if (ativa.error) throw falhaBanco("ler_conexao");
  const anterior = ativa.data?.id ?? null;
  const gatewayAnterior = ehGateway(ativa.data?.gateway) ? ativa.data.gateway : null;

  // (1) a nova, sem tocar em "ativa": a reaproveitada mantém o que tem (inativa, ou já a ativa).
  // A escrita na linha que existe vai presa à versão lida (o atualizado_em): o que outro gravou
  // nela depois da leitura (o pedido de permissão para ligar, as ligações, o token de outro salvar)
  // não some (achado 3 da revisão do Sol, PR #40). Com 0 linhas, relê: outra versão = junta de
  // novo sobre a linha de agora (até 3 vezes); a mesma = falha. O insert que esbarra na mesma
  // (gateway, id_externo), gravada por outro salvar entre a leitura e a escrita, vira a escrita
  // por cima dela, que preserva o que ela gerou.
  let id = "";
  let reaproveitada = false;
  for (let tentativa = 0; ; tentativa++) {
    const campos = { nome: nova.nome, status: "conectada" as const, ultimo_erro: null };
    if (base) {
      id = base.id;
      const junta = await juntarComLinha(base, id, nova, preservar, marcar);
      const r = await supabaseAdmin
        .from("conexoes")
        .update({
          ...campos,
          parametros: junta.parametros as NonNullable<Json>,
          segredos: junta.segredos as NonNullable<Json>,
        })
        .eq("id", id)
        .eq("atualizado_em", base.atualizado_em)
        .select("id");
      if (r.error || (r.data ?? []).length === 1 || tentativa >= 2) {
        exigirUmaLinha(r, "gravar_conexao");
        reaproveitada = true;
        break;
      }
      const versaoTentada = base.atualizado_em;
      const relida = await supabaseAdmin
        .from("conexoes")
        .select("id, parametros, segredos, atualizado_em")
        .eq("id", id)
        .maybeSingle();
      if (relida.error || !relida.data || relida.data.atualizado_em === versaoTentada) {
        throw falhaBanco("gravar_conexao");
      }
      base = relida.data;
      conferirInstancia(base);
    } else {
      // o id entra no dado associado, por isso existe antes de gravar
      id = crypto.randomUUID();
      const junta = await juntarComLinha(null, id, nova, preservar, marcar);
      const r = await supabaseAdmin
        .from("conexoes")
        .insert({
          ...campos,
          parametros: junta.parametros as NonNullable<Json>,
          segredos: junta.segredos as NonNullable<Json>,
          id,
          gateway: nova.gateway,
          id_externo: nova.id_externo,
          criado_por: nova.membroId,
          ativa: false,
        })
        .select("id");
      const codigo = (r.error as { code?: unknown } | null)?.code;
      if (codigo === "23505" && tentativa < 2) {
        base = await lerLinhaPorExterno(nova.gateway, nova.id_externo);
        if (!base) throw falhaBanco("gravar_conexao");
        conferirInstancia(base);
        continue;
      }
      exigirUmaLinha(r, "gravar_conexao");
      break;
    }
  }

  // Relê o que ficou gravado: os segredos preservados que valem (de quem gravou primeiro) e a
  // instância, que outro salvar pode ter mudado entre a escrita e aqui.
  let gerados: Record<string, string> | undefined;
  let pendentes: string[] | undefined;
  if (preservar.length > 0 || opcoes?.mesmaInstancia) {
    const final = await supabaseAdmin
      .from("conexoes")
      .select("parametros, segredos")
      .eq("id", id)
      .maybeSingle();
    if (final.error || !final.data) throw falhaBanco("ler_conexao");
    conferirInstancia(final.data);
    const guardados = soTextos(final.data.segredos);
    gerados = {};
    if (marcar) pendentes = lerGeradosPendentes(final.data.parametros);
    for (const nome of preservar) {
      const guardado = guardados[nome];
      if (!guardado) throw falhaBanco("gravar_conexao");
      gerados[nome] = await decifrar(guardado, aadConexao(id, nome));
    }
  }
  const jaAtiva = anterior === id;

  let webhook: WebhookDesligado | null = null;
  // o gateway da anterior vem da leitura da ativa quando ela não carregou com os segredos
  let gatewayDoWebhook: GatewayId | null = null;
  if (!jaAtiva) {
    if (anterior !== null) {
      // (1a) as ligações da anterior, com os segredos dela ainda guardados
      if (opcoes?.antesDeDesativar) {
        try {
          await opcoes.antesDeDesativar(anterior);
        } catch {
          console.error("antes_de_desativar_falhou");
        }
      }
      // (1b) antes de desativar, com os segredos da anterior ainda guardados; nunca lança
      webhook = await desligarWebhookDaConexao(
        () => carregarConexao(anterior),
        anterior,
        { ref: opcoes?.ref ?? null },
        opcoes?.tetoWebhookMs ?? TETO_DESLIGAR_WEBHOOK_MS,
      );
      gatewayDoWebhook = webhook.gateway ?? gatewayAnterior;
      // (2) a anterior
      const r = await supabaseAdmin
        .from("conexoes")
        .update({ ativa: false })
        .eq("id", anterior)
        .select("id");
      // com o webhook já desligado, a anterior segue ativa mas não recebe nada: a tela precisa
      // saber, como no Desconectar (e, como lá, sem auditoria: salvar de novo audita)
      if (webhook.resultado === "desligado" && (r.error || !r.data || r.data.length !== 1)) {
        throw new Error("troca_sem_desativar" satisfies TrocaIncompleta);
      }
      exigirUmaLinha(r, "desativar_conexao");
      // (2b) a fila da anterior; nunca lança
      const fila = await pararFilaDaConexao(anterior);
      // logo depois do (2): se o (3) falhar, no salvar seguinte já não existe anterior
      await auditar({
        acao: "conexao_desativada",
        alvo: anterior,
        ator_membro_id: nova.membroId,
        detalhe: {
          ...detalheDoWebhook({ ...webhook, gateway: gatewayDoWebhook }),
          ...(fila.length > 0 ? { fila_causa: fila.join(",") } : {}),
        },
      });
    }
    // (3) a nova; uma nova tentativa, porque aqui a anterior já perdeu os segredos
    const ativar = () =>
      supabaseAdmin.from("conexoes").update({ ativa: true }).eq("id", id).select("id");
    let r = await ativar();
    if (r.error || !r.data || r.data.length !== 1) r = await ativar();
    if (webhook && (r.error || !r.data || r.data.length !== 1)) {
      const codigo: TrocaIncompleta = AVISO_DO_WEBHOOK[webhook.resultado]
        ? "troca_sem_ativar_no_painel"
        : "troca_sem_ativar";
      throw new Error(codigo);
    }
    exigirUmaLinha(r, "ativar_conexao");
  }

  await auditar({
    acao: reaproveitada ? "conexao_ativada" : "conexao_criada",
    alvo: id,
    ator_membro_id: nova.membroId,
  });
  const aviso = webhook ? AVISO_DO_WEBHOOK[webhook.resultado] : null;
  return {
    id,
    ...(aviso && gatewayDoWebhook ? { anterior: { gateway: gatewayDoWebhook, aviso } } : {}),
    ...(gerados ? { gerados } : {}),
    ...(pendentes ? { pendentes } : {}),
  };
}

export type ChaveIA = {
  id: string;
  provedor: Provedor;
  modelo: string;
  workspace_id: string | null;
  chave: string;
};

/** A chave de IA da finalidade, decifrada. null = não cadastrada (ou sem chave própria). */
export async function lerChaveIA(finalidade: Finalidade): Promise<ChaveIA | null> {
  const { data, error } = await supabaseAdmin
    .from("ia_chaves")
    .select("id, provedor, modelo, workspace_id, chave_cifrada")
    .eq("finalidade", finalidade)
    .maybeSingle();
  if (error) throw falhaBanco("ler_chave");
  if (!data || data.chave_cifrada === null) return null;
  return {
    id: data.id,
    provedor: data.provedor,
    modelo: data.modelo,
    workspace_id: data.workspace_id,
    chave: await decifrar(data.chave_cifrada, aadChave(data.id)),
  };
}

export type NovaChaveIA = {
  finalidade: Finalidade;
  provedor: Provedor;
  modelo: string;
  workspace_id: string | null;
  /** em texto puro; é cifrada aqui */
  chave: string;
  membroId: string;
};

/** Grava (ou troca) a chave da finalidade, mantendo o id da linha. Devolve os 4 últimos. */
export async function gravarChaveIA(nova: NovaChaveIA): Promise<{ ultimos4: string }> {
  const chave = nova.chave.trim();
  const ultimos4 = chave.slice(-4);
  const existente = await supabaseAdmin
    .from("ia_chaves")
    .select("id")
    .eq("finalidade", nova.finalidade)
    .maybeSingle();
  if (existente.error) throw falhaBanco("ler_chave");
  const trocada = existente.data !== null;
  const id = existente.data?.id ?? crypto.randomUUID();
  const chave_cifrada = await cifrar(chave, aadChave(id));

  const campos = {
    provedor: nova.provedor,
    modelo: nova.modelo,
    workspace_id: nova.workspace_id,
    chave_cifrada,
    ultimos4,
    status: "ativa" as const,
    ultimo_erro: null,
    validada_em: new Date().toISOString(),
    atualizada_por: nova.membroId,
  };
  if (trocada) {
    const r = await supabaseAdmin.from("ia_chaves").update(campos).eq("id", id).select("id");
    exigirUmaLinha(r, "gravar_chave");
  } else {
    const r = await supabaseAdmin
      .from("ia_chaves")
      .insert({ ...campos, id, finalidade: nova.finalidade })
      .select("id");
    exigirUmaLinha(r, "gravar_chave");
  }
  await auditar({
    acao: trocada ? "chave_trocada" : "chave_cadastrada",
    alvo: id,
    ator_membro_id: nova.membroId,
    ultimos4,
    detalhe: { finalidade: nova.finalidade, provedor: nova.provedor, modelo: nova.modelo },
  });
  return { ultimos4 };
}
