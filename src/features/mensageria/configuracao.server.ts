// Lógica das funções de servidor da Configuração (configuracao.functions.ts): salvar a conexão
// de WhatsApp, salvar a chave de IA e ver de novo um segredo que nós geramos. Só o admin usa,
// conferido por eh_admin() com o cliente do próprio usuário. A chave e a credencial coladas
// nunca voltam na resposta; os erros são códigos fixos.
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  mapearOpenRouterChave,
  requisicaoOpenRouterChave,
  validarChaveIALogica,
} from "@/features/servidor/chave-ia";
import { validarChaveElevenLabs } from "@/features/servidor/chave-elevenlabs";
import { chaveLeAgente } from "@/features/servidor/ligacoes-elevenlabs";
import { formatarNumero, mesmoNumero, normalizarNumero } from "@/features/servidor/numero-whatsapp";
import {
  baseEvolution,
  nomeInstancia,
  validarConexaoLogica,
  type ResultadoConexao,
} from "@/features/servidor/conexao";
import {
  abrirPrazo,
  blindar,
  FalhaDeRede,
  ler,
  lerTexto,
  pedir,
  TempoEsgotado,
  type OpcoesValidacao,
  type Prazo,
} from "@/features/servidor/http";
import type { Database } from "@/integrations/supabase/types";

import { refDoSite } from "./endereco-site.server";
import { lerRef, urlWebhookEdge } from "./nucleo/endereco-edge";
import { adaptadorDe } from "./gateways";
import { camposParaGuardarEvolution } from "./gateways/evolution/chave.server";
import { MODELO_ESCUTA_ELEVENLABS } from "./ia/fala";
import { gerarSegredo } from "./nucleo/cifra";
import { tokenDaInstanciaEvolution } from "./nucleo/token-evolution.server";
import {
  carregarConexao,
  confirmarGerados,
  gravarChaveIA,
  gravarConexao,
  lerParametrosPorExterno,
  type ConexaoGravada,
  type TrocaIncompleta,
} from "./nucleo/conexoes.server";
import type { AvisoWebhook } from "./nucleo/desligar-webhook.server";
import { lerResumoChaveIA } from "./configuracao/banco.server";
import { agentesDasLigacoes, existemLigacoes } from "./configuracao/ligacoes-banco.server";
import { MENSAGEM_CHAVE_OUTRA_CONTA, MENSAGEM_CHAVE_PRESA } from "./ligacoes/mensagens";
import { segredosCompletos } from "./nucleo/segredos";
import {
  ERRO_OUTRA_INSTANCIA,
  ERRO_WEBHOOK_EM_CONFLITO,
  ErroGateway,
  NOMES_SEGREDOS,
  SEGREDOS_GERADOS,
  type ConexaoServidor,
  type GatewayId,
  type SegredoGerado,
} from "./nucleo/tipos";

export type ClienteUsuario = SupabaseClient<Database>;
export type ContextoUsuario = { supabase: ClienteUsuario; userId: string };

export type SemAcesso = { ok: false; erro: "sem_acesso" };
const SEM_ACESSO: SemAcesso = { ok: false, erro: "sem_acesso" };

// ---------- entradas ----------

export type EntradaSalvarConexao = { gateway: string; campos: Record<string, string> };

export type FinalidadeIA = "resposta" | "transcricao" | "voz";
export type ProvedorChave = "anthropic" | "openai" | "openrouter" | "groq" | "elevenlabs";
export type EntradaSalvarChaveIA = {
  finalidade: FinalidadeIA;
  provedor: ProvedorChave;
  modelo: string;
  chave: string;
  /**
   * Só Anthropic. Ausente = mantém o que está gravado, se o provedor for o mesmo; null = sem
   * workspace (apaga o gravado).
   */
  workspace_id?: string | null;
};

export type EntradaVerSegredo = { conexao_id: string; nome: SegredoGerado };

// ---------- respostas ----------

/**
 * webhook_em_conflito: a Evolution ou a Zernio já mandam as mensagens para outro endereço (ou não
 * dá para provar que o webhook é desta conexão), e o salvar não mexeu nele (spec-nina-na-edge, §4.1
 * e §4.2). O admin resolve no painel do provedor. O antigo url_de_previa saiu: o webhook é o da
 * edge desta cópia, o mesmo na prévia e no publicado (§4).
 */
export type AvisoConexao = "webhook_nao_configurado" | "webhook_em_conflito" | "waba_nao_conferido";

export type ResultadoSalvarConexao =
  | {
      ok: true;
      conexao_id: string;
      /** o rótulo da conexão (número ou instância), o mesmo gravado em conexoes.nome */
      nome: string;
      gateway: GatewayId;
      url_webhook: string;
      verifyToken?: string;
      avisos: AvisoConexao[];
      /**
       * O Trocar (decisão 10 da spec-lacunas-mensageria): o webhook da conexão que saiu ficou no
       * provedor, como no Desconectar. Ausente = não havia outra ativa, ou desligou.
       */
      conexao_anterior?: { gateway: GatewayId; aviso: AvisoWebhook };
    }
  | SemAcesso
  // as recusas da validação, inclusive o escolher_conta da Zernio (a lista dos números conectados)
  | Exclude<ResultadoConexao, { ok: true }>
  | { ok: false; erro: "gateway_nao_implementado" | "conexao_invalida" | ErroGravacao }
  // o Trocar que parou no meio (TEXTOS_TROCA_INCOMPLETA)
  | { ok: false; erro: "erro_ao_gravar"; mensagem: string }
  // o número do WhatsApp da Z-API e da Evolution (spec-qr-whatsapp, seção 8)
  | { ok: false; erro: "numero_invalido"; campo: "numero"; mensagem: string }
  // a conexão guardada com o mesmo gateway e id externo não deu para ler ou abrir: nada é salvo, em
  // vez de trocar calado os segredos que nós geramos (spec-nina-na-edge, §4, "Mesmo salvar")
  | { ok: false; erro: "erro_ao_ler" | "cifra_invalida"; mensagem: string }
  // Evolution: a instância com este nome já é de uma conexão em outro servidor (a colisão do §4)
  | { ok: false; erro: "instancia_de_outro_servidor"; campo: "instanceName"; mensagem: string }
  // o endereço do motor na edge não ficou registrado (motor_endereco_edge): nada foi salvo
  // (spec-nina-na-edge, §3, "Salvar conexão distingue as duas falhas")
  | { ok: false; erro: "endereco_nao_registrado"; mensagem: string }
  | {
      ok: false;
      erro: "numero_diferente";
      /** os dois formatados ("+55 11 98765-4321") */
      numero_conectado: string;
      numero_informado: string;
      mensagem: string;
    };

export type ErroGravacao = "cifra_indisponivel" | "erro_ao_gravar";

/**
 * O Trocar que parou depois de mexer na conexão anterior (gravarConexao): o salvar de novo
 * termina. Sem o texto, a tela diria só "tente de novo" e o admin não saberia que a Ciranda parou.
 */
export const TEXTOS_TROCA_INCOMPLETA: Record<TrocaIncompleta, string> = {
  troca_sem_desativar:
    "O webhook da conexão antiga já foi desligado no provedor, mas a troca não terminou. Salve de novo para terminar: até lá, a Ciranda não recebe mensagens.",
  troca_sem_ativar:
    "A conexão antiga já saiu, mas a nova não ficou ativa. Salve de novo para terminar: até lá, a Ciranda não recebe mensagens.",
  troca_sem_ativar_no_painel:
    "A conexão antiga já saiu, mas a nova não ficou ativa. Salve de novo para terminar: até lá, a Ciranda não recebe mensagens. Tire também o webhook da conexão antiga no painel do provedor.",
};

function textoDaTrocaIncompleta(falhou: unknown): string | null {
  if (!(falhou instanceof Error) || !Object.hasOwn(TEXTOS_TROCA_INCOMPLETA, falhou.message)) {
    return null;
  }
  return TEXTOS_TROCA_INCOMPLETA[falhou.message as TrocaIncompleta];
}

export type ErroSalvarChave =
  | "chave_invalida"
  | "sem_permissao"
  | "sem_credito"
  | "workspace_necessario"
  | "modelo_indisponivel"
  | "provedor_fora"
  | "tempo_esgotado"
  | "provedor_nao_permitido"
  /** a chave da voz presa enquanto houver ligações (D22 da spec-ligacoes) */
  | "ligacoes_ativas"
  | ErroGravacao;

export type ResultadoSalvarChaveIA =
  | { ok: true; ultimos4: string; status: "ativa" }
  | SemAcesso
  | { ok: false; erro: ErroSalvarChave; mensagem: string };

export type ResultadoVerSegredo =
  | { ok: true; valor: string }
  | SemAcesso
  | { ok: false; erro: "nao_encontrado" | "cifra_indisponivel" | "cifra_invalida" | "erro_ao_ler" };

// ---------- acesso ----------

/** id do membro admin ativo do usuário; null = sem acesso. */
export async function membroAdmin(ctx: ContextoUsuario): Promise<string | null> {
  const admin = await ctx.supabase.rpc("eh_admin");
  if (admin.error || admin.data !== true) return null;
  const membro = await ctx.supabase
    .from("membros")
    .select("id")
    .eq("user_id", ctx.userId)
    .eq("ativo", true)
    .maybeSingle();
  if (membro.error || !membro.data) return null;
  return membro.data.id;
}

export function erroDeGravacao(falhou: unknown): ErroGravacao {
  return falhou instanceof Error && falhou.message === "cifra_indisponivel"
    ? "cifra_indisponivel"
    : "erro_ao_gravar";
}

// ---------- salvarConexao ----------

/** Segredos que nós geramos para o gateway (Meta: verifyToken; Zernio: webhookSecret; ...). */
export function nomesGerados(gateway: GatewayId): SegredoGerado[] {
  return SEGREDOS_GERADOS.filter((nome) => NOMES_SEGREDOS[gateway].includes(nome));
}

/**
 * O webhook da conexão na edge desta cópia (spec, §4):
 * https://<ref>.supabase.co/functions/v1/nina-whatsapp/<gateway>/<conexão>, com ?t= codificado na
 * Z-API e na Evolution. O mesmo na prévia e no publicado. Lança com ref ou conexão fora do formato.
 */
export function montarUrlWebhook(
  ref: string,
  gateway: GatewayId,
  conexaoId: string,
  tokenUrl?: string,
): string {
  return urlWebhookEdge(ref, gateway, conexaoId, tokenUrl);
}

/**
 * As ligações pelo WhatsApp da conexão que sai no Trocar (D15 da spec-ligacoes), sem bloquear: o
 * que não sair fica como pendência no cartão Ligações. Carregada só aqui (import dinâmico), para o
 * salvar não puxar a ElevenLabs quando não há troca.
 */
async function desmontarLigacoesDaAnterior(anteriorId: string): Promise<void> {
  const { desmontarLigacoesDaConexao } = await import("./configuracao/ligacoes.server");
  await desmontarLigacoesDaConexao(anteriorId);
}

export type OpcoesSalvarConexao = OpcoesValidacao & {
  /**
   * O ref do projeto do Supabase: monta o webhook da edge, reconhece o webhook da edge como desta
   * conexão (PosseWebhook) e registra o endereço do motor. Ausente = o do site (refDoSite); nunca
   * vem do pedido.
   */
  ref?: string | null;
};

// ---------- o mesmo salvar ----------

const TEXTO_LEITURA_FALHOU =
  "Não conseguimos ler a conexão guardada agora, e nada foi salvo. Tente de novo em instantes.";
const TEXTO_CIFRA_INVALIDA =
  "Não conseguimos abrir os dados guardados desta conexão, e nada foi salvo. Desconecte este WhatsApp em Configuração e conecte de novo.";
export const TEXTO_ENDERECO_NAO_REGISTRADO =
  "Não conseguimos preparar o endereço que recebe as mensagens desta Ciranda, e nada foi salvo. Tente de novo em instantes.";

/** Até quanto o salvar espera o registro do endereço do motor (o banco que não responde). */
export const TETO_REGISTRO_ENDERECO_MS = 5_000;

/**
 * O endereço da nina-worker deste ref registrado no motor (motor_endereco_edge, pelo
 * garantirEnderecoEdge, que lembra só o sucesso), com teto de 5 s. false = o registro falhou, foi
 * recusado ou não respondeu a tempo. Não confere se as funções estão no ar (spec-nina-na-edge, §3).
 */
async function registrarEnderecoDoMotor(ref: string): Promise<boolean> {
  try {
    const { comTeto, garantirEnderecoEdge } = await import("./nucleo/motor.server");
    return await comTeto(garantirEnderecoEdge(ref), TETO_REGISTRO_ENDERECO_MS, false);
  } catch {
    return false;
  }
}

/** As duas URLs de servidor da Evolution são o mesmo servidor (as bases de baseEvolution). */
function mesmoServidorEvolution(guardado: unknown, serverUrl: unknown): boolean {
  const antes = typeof guardado === "string" ? baseEvolution(guardado) : null;
  const agora = typeof serverUrl === "string" ? baseEvolution(serverUrl) : null;
  return antes !== null && agora !== null && antes.base === agora.base;
}

function recusaOutroServidor(
  instancia: string,
): Extract<ResultadoSalvarConexao, { erro: "instancia_de_outro_servidor" }> {
  return {
    ok: false,
    erro: "instancia_de_outro_servidor",
    campo: "instanceName",
    mensagem: `Já existe uma conexão com a instância "${instancia}" em outro servidor da Evolution. Para usar este servidor, dê outro nome à instância.`,
  };
}

export async function salvarConexaoLogica(
  ctx: ContextoUsuario,
  entrada: EntradaSalvarConexao,
  opcoes: OpcoesSalvarConexao = {},
): Promise<ResultadoSalvarConexao> {
  const membroId = await membroAdmin(ctx);
  if (!membroId) return SEM_ACESSO;

  const { ref: refInformado, ...opcoesValidacao } = opcoes;
  const ref = refInformado !== undefined ? refInformado : refDoSite();
  // o endereço do motor na edge antes de tudo (spec-nina-na-edge, §3): sem ele (ou sem o ref), nada
  // é salvo nem configurado no gateway, e o erro diz o que fazer. A falha só no toque, depois,
  // continua aceita
  const refValido = lerRef(ref);
  if (refValido === null || !(await registrarEnderecoDoMotor(refValido))) {
    return { ok: false, erro: "endereco_nao_registrado", mensagem: TEXTO_ENDERECO_NAO_REGISTRADO };
  }
  // Z-API e Evolution: o número do WhatsApp, conferido antes de falar com o gateway (seção 8)
  const pedeNumero = entrada.gateway === "zapi" || entrada.gateway === "evolution";
  const informado = pedeNumero ? normalizarNumero(entrada.campos["numero"] ?? "") : null;
  if (pedeNumero && !informado) {
    return {
      ok: false,
      erro: "numero_invalido",
      campo: "numero",
      mensagem:
        "Digite o número do WhatsApp com DDD, por exemplo 11 98765-4321. De outro país, comece com + e o código.",
    };
  }
  // Evolution: a conexão é identificada só pelo gateway e pelo nome da instância (gravarConexao e a
  // constraint da base 0000). A instância com o mesmo nome em outro servidor é recusada já aqui,
  // antes de falar com o gateway (o Conectar criaria a instância lá). Só uma antecipação, sem
  // segredos: quem decide é a gravação (mesmaInstancia), que confere de novo na mesma escrita.
  if (entrada.gateway === "evolution") {
    const idExterno = nomeInstancia(entrada.campos["instanceName"]);
    const servidor = entrada.campos["serverUrl"] ?? "";
    let guardados: Record<string, unknown> | null;
    try {
      guardados = await lerParametrosPorExterno("evolution", idExterno);
    } catch {
      return { ok: false, erro: "erro_ao_ler", mensagem: TEXTO_LEITURA_FALHOU };
    }
    if (
      guardados &&
      baseEvolution(servidor) &&
      !mesmoServidorEvolution(guardados["serverUrl"], servidor)
    ) {
      return recusaOutroServidor(idExterno);
    }
  }

  const validacao = await validarConexaoLogica(
    {
      gateway: entrada.gateway as Parameters<typeof validarConexaoLogica>[0]["gateway"],
      campos: entrada.campos,
    },
    // só o "Conectar" cria a instância da Evolution que não existe (spec-qr-whatsapp, seção 7)
    { ...opcoesValidacao, criarEvolution: { token: tokenDaInstanciaEvolution }, waba: "conectar" },
  );
  if (!validacao.ok) return validacao;
  // o celular que leu o QR é de outro número: nada é gravado, e a tela pergunta o que fazer
  if (informado && validacao.numero && !mesmoNumero(validacao.numero, informado)) {
    const conectado = formatarNumero(validacao.numero);
    const digitado = formatarNumero(informado);
    return {
      ok: false,
      erro: "numero_diferente",
      numero_conectado: conectado,
      numero_informado: digitado,
      mensagem: `Este celular é do ${conectado}, não do ${digitado} que você informou.`,
    };
  }
  // o nome é o número como a pessoa digitou; o guardado é o que o WhatsApp informou, se informou
  const nomeConexao = informado ? formatarNumero(informado) : validacao.rotulo;

  const adaptador = adaptadorDe(entrada.gateway);
  if (!adaptador) return { ok: false, erro: "gateway_nao_implementado" };
  const gateway = adaptador.gateway;

  // Evolution: o nome efetivo ("nina" quando vazio) e, se a Ciranda criou a instância, o token próprio
  let campos = { ...entrada.campos };
  if (gateway === "evolution") {
    const guardar = await camposParaGuardarEvolution(entrada.campos, opcoesValidacao);
    if (!guardar.ok) return guardar;
    campos = guardar.campos;
  }
  // Zernio: a conta é a que a validação conferiu (a escolhida, a da conexão salva ou a única
  // conectada), pelo id da lista. Nada de outro GET, que podia achar outro número; sem o id, o
  // montarConexao recusa (conexao_invalida)
  if (gateway === "zernio") campos["accountId"] = validacao.idExterno ?? "";

  const gerados: Partial<Record<SegredoGerado, string>> = {};
  for (const nome of nomesGerados(gateway)) gerados[nome] = gerarSegredo();

  let montada: ReturnType<typeof adaptador.montarConexao>;
  try {
    montada = adaptador.montarConexao(campos, gerados);
  } catch (falhou) {
    if (falhou instanceof ErroGateway && falhou.codigo === "gateway_nao_implementado") {
      return { ok: false, erro: "gateway_nao_implementado" };
    }
    return { ok: false, erro: "conexao_invalida" };
  }
  // os gerados valem sobre o que o adaptador devolver, para a URL e o banco baterem
  const segredos: Record<string, string> = {};
  for (const [nome, valor] of Object.entries(montada.segredos)) {
    if (typeof valor === "string") segredos[nome] = valor;
  }
  for (const [nome, valor] of Object.entries(gerados)) {
    if (valor !== undefined) segredos[nome] = valor;
  }
  // Conexão ativa com segredo vazio deixaria o webhook validar com chave vazia. Para os
  // adaptadores: montarConexao devolve todos os NOMES_SEGREDOS do gateway que não são gerados
  // (Meta: token e appSecret), senão o salvar responde conexao_invalida.
  if (!segredosCompletos(gateway, segredos)) return { ok: false, erro: "conexao_invalida" };

  let gravada: ConexaoGravada;
  try {
    gravada = await gravarConexao(
      {
        gateway,
        nome: nomeConexao,
        id_externo: montada.id_externo,
        parametros: informado
          ? { ...montada.parametros, numero: validacao.numero ?? informado }
          : montada.parametros,
        segredos,
        membroId,
      },
      {
        ref,
        antesDeDesativar: desmontarLigacoesDaAnterior,
        // O mesmo salvar (spec-nina-na-edge, §4): a linha que já existe com este gateway e id
        // externo fica com o id, o histórico e os segredos que nós geramos (webhookSecret da
        // Zernio, tokenUrl da Evolution e da Z-API, verifyToken da Meta). A gravação não troca o
        // que já está gravado e devolve o que ficou: dois salvamentos ao mesmo tempo convergem, o
        // webhook de antes segue valendo se o PUT ou o SET falhar e a Meta não pede outro verify
        // token. A conexão nova (ou a desativada, que perdeu os segredos) fica com os de agora.
        preservar: nomesGerados(gateway),
        ...(gateway === "evolution"
          ? {
              mesmaInstancia: (p: Record<string, unknown>) =>
                mesmoServidorEvolution(p["serverUrl"], montada.parametros["serverUrl"]),
              marcarPendentes: true,
            }
          : {}),
      },
    );
  } catch (falhou) {
    const mensagem = textoDaTrocaIncompleta(falhou);
    if (mensagem) return { ok: false, erro: "erro_ao_gravar", mensagem };
    const codigo = falhou instanceof Error ? falhou.message : "";
    if (codigo === ERRO_OUTRA_INSTANCIA) return recusaOutroServidor(montada.id_externo);
    if (codigo === "cifra_invalida") {
      return { ok: false, erro: "cifra_invalida", mensagem: TEXTO_CIFRA_INVALIDA };
    }
    return { ok: false, erro: erroDeGravacao(falhou) };
  }
  const conexaoId = gravada.id;
  // os segredos gerados que ficaram gravados (os de antes, ou os de outro salvar que gravou
  // primeiro) valem para a URL, o webhook e a resposta
  const efetivos: Record<string, string> = { ...segredos };
  for (const nome of nomesGerados(gateway)) {
    const efetivo = gravada.gerados?.[nome];
    if (efetivo) {
      gerados[nome] = efetivo;
      efetivos[nome] = efetivo;
    }
  }
  // Evolution: o token ainda sem confirmação no gateway (nasceu agora, ou num salvar anterior
  // cujo SET falhou). Por ele, a configuração própria desligada depois do expurgo recebe o SET,
  // também no salvar seguinte; o SET que dá certo o confirma.
  const pendentes = (gravada.pendentes ?? []).filter((n): n is SegredoGerado =>
    nomesGerados(gateway).includes(n as SegredoGerado),
  );

  // a URL real da edge (o ref já foi conferido no registro), com o token que ficou gravado
  const url_webhook = montarUrlWebhook(refValido, gateway, conexaoId, gerados.tokenUrl);
  const avisos: AvisoConexao[] = [];
  if (validacao.avisoWaba) avisos.push("waba_nao_conferido");

  if (adaptador.configurarWebhook) {
    const conexao: ConexaoServidor = {
      id: conexaoId,
      gateway,
      id_externo: montada.id_externo,
      parametros: montada.parametros,
      segredos: efetivos,
      oficial: gateway === "meta" || gateway === "zernio",
    };
    try {
      await adaptador.configurarWebhook(conexao, url_webhook, {
        ref,
        // a validação conferiu o estado da instância da Evolution agora há pouco
        ...(gateway === "evolution"
          ? { geradosPendentes: pendentes, instanciaConferida: true }
          : {}),
      });
      if (pendentes.length > 0) {
        try {
          // pelo valor que o SET levou: só confirma se o gravado ainda é esse
          await confirmarGerados(
            conexaoId,
            Object.fromEntries(pendentes.map((n) => [n, efetivos[n] ?? ""])),
          );
        } catch {
          // fica pendente: o salvar seguinte ainda aceita a própria desligada (sem afrouxar o resto)
          console.error("confirmar_gerados_falhou");
        }
      }
    } catch (falhou) {
      // o webhook de outro dono fica como está; o de antes desta conexão segue valendo (os
      // segredos são os mesmos)
      avisos.push(
        falhou instanceof ErroGateway && falhou.codigo === ERRO_WEBHOOK_EM_CONFLITO
          ? "webhook_em_conflito"
          : "webhook_nao_configurado",
      );
    }
  }

  const resultado: ResultadoSalvarConexao = {
    ok: true,
    conexao_id: conexaoId,
    nome: nomeConexao,
    gateway,
    url_webhook,
    avisos,
  };
  if (gateway === "meta" && gerados.verifyToken) resultado.verifyToken = gerados.verifyToken;
  if (gravada.anterior) resultado.conexao_anterior = gravada.anterior;
  return resultado;
}

// ---------- salvarChaveIA ----------

const GROQ_MODELOS = "https://api.groq.com/openai/v1/models";

export type FalhaChave = { ok: false; erro: ErroSalvarChave; mensagem: string };

export function falhaChave(erro: ErroSalvarChave, mensagem: string): FalhaChave {
  return { ok: false, erro, mensagem };
}

/**
 * D22 da spec-ligacoes: enquanto alguma conexão tiver parametros.ligacoes, a chave da ElevenLabs
 * da voz não se remove e não recebe a cópia da escuta (o agente e o número das ligações ficam na
 * conta dela). A troca pelo salvar passa se a chave nova é da mesma conta (chaveDaMesmaConta,
 * D29). null = livre. Sem a leitura, recusa também (erro_ao_gravar).
 */
export async function chavePresaPelasLigacoes(): Promise<FalhaChave | null> {
  try {
    return (await existemLigacoes()) ? falhaChave("ligacoes_ativas", MENSAGEM_CHAVE_PRESA) : null;
  } catch {
    return falhaChave(
      "erro_ao_gravar",
      "Não conseguimos conferir as ligações agora. Tente de novo em instantes.",
    );
  }
}

/**
 * D29 da spec-ligacoes: com ligações, a chave nova da voz só entra se é da mesma conta da
 * ElevenLabs, isto é, se lê o agente de cada conexão com ligações (GET do agente com 200). Uma
 * conexão com ligações sem agente (a ativação no começo, ou a desativação que deixou pendências)
 * não tem como ser conferida: recusa com a chave presa (D22), que pede para terminar as ligações
 * antes. Roda uma vez, com a chave já validada, logo antes de gravar. null = livre.
 */
export async function chaveDaMesmaConta(
  chave: string,
  opcoes: OpcoesValidacao | undefined,
): Promise<FalhaChave | null> {
  let agentes: (string | null)[];
  try {
    agentes = await agentesDasLigacoes();
  } catch {
    return falhaChave(
      "erro_ao_gravar",
      "Não conseguimos conferir as ligações agora. Tente de novo em instantes.",
    );
  }
  if (agentes.some((agente) => agente === null)) {
    return falhaChave("ligacoes_ativas", MENSAGEM_CHAVE_PRESA);
  }
  for (const agente of new Set(agentes as string[])) {
    if (!(await chaveLeAgente(chave, agente, opcoes))) {
      return falhaChave("ligacoes_ativas", MENSAGEM_CHAVE_OUTRA_CONTA);
    }
  }
  return null;
}

const msgGroq = {
  chaveVazia: () => falhaChave("chave_invalida", "Cole a chave de API da Groq para continuar."),
  modeloVazio: () =>
    falhaChave("modelo_indisponivel", "Escolha um modelo antes de testar a chave."),
  chaveInvalida: () =>
    falhaChave(
      "chave_invalida",
      "A Groq não reconheceu a chave. Confira se copiou a chave inteira e se ela ainda está ativa no console da Groq.",
    ),
  semPermissao: () =>
    falhaChave(
      "sem_permissao",
      "A chave da Groq existe, mas não tem permissão para listar os modelos.",
    ),
  modelo: (modelo: string) =>
    falhaChave(
      "modelo_indisponivel",
      `A chave funciona, mas o modelo ${modelo.trim()} não está disponível para ela na Groq. Escolha outro modelo.`,
    ),
  muitas: () =>
    falhaChave(
      "provedor_fora",
      "A Groq está recebendo chamadas demais agora. Espere um minuto e tente de novo.",
    ),
  fora: () =>
    falhaChave(
      "provedor_fora",
      "A Groq não respondeu como esperado. Pode ser uma instabilidade do lado dela: tente de novo em alguns minutos.",
    ),
  semRede: () =>
    falhaChave(
      "provedor_fora",
      "Não conseguimos falar com a Groq agora. Tente de novo em alguns minutos.",
    ),
  tempo: () =>
    falhaChave(
      "tempo_esgotado",
      "A Groq demorou mais de 10 segundos para responder. Tente de novo em instantes.",
    ),
};

/** Testa a chave da Groq com GET /openai/v1/models. null = aceita. */
export async function validarGroq(
  chave: string,
  modelo: string,
  opcoes?: OpcoesValidacao,
): Promise<FalhaChave | null> {
  const limpa = chave.trim();
  if (!limpa) return msgGroq.chaveVazia();
  if (!modelo.trim()) return msgGroq.modeloVazio();
  const prazo = abrirPrazo(opcoes?.prazoMs);
  let resultado: FalhaChave | null;
  try {
    const r = await pedir(
      opcoes,
      prazo,
      GROQ_MODELOS,
      { method: "GET", headers: { Authorization: `Bearer ${limpa}` } },
      [chave],
    );
    if (r.status >= 200 && r.status < 300) {
      const lista = ler(r.corpo, "data");
      const achou =
        !Array.isArray(lista) || lista.some((item) => lerTexto(item, "id") === modelo.trim());
      resultado = achou ? null : msgGroq.modelo(modelo);
    } else if (r.status === 401) resultado = msgGroq.chaveInvalida();
    else if (r.status === 403) resultado = msgGroq.semPermissao();
    else if (r.status === 429) resultado = msgGroq.muitas();
    else resultado = msgGroq.fora();
  } catch (falhou) {
    if (falhou instanceof TempoEsgotado) resultado = msgGroq.tempo();
    else if (falhou instanceof FalhaDeRede) resultado = msgGroq.semRede();
    else resultado = msgGroq.fora();
  } finally {
    prazo.encerrar();
  }
  return resultado ? blindar(resultado, [chave]) : null;
}

/** Na transcrição, a OpenRouter só confere a chave e o saldo (whisper não usa ferramentas). */
async function validarOpenRouterSoChave(
  chave: string,
  opcoes: OpcoesValidacao | undefined,
): Promise<FalhaChave | null> {
  const prazo: Prazo = abrirPrazo(opcoes?.prazoMs);
  try {
    const req = requisicaoOpenRouterChave({ provedor: "openrouter", chave, modelo: "" });
    const erro = mapearOpenRouterChave(await pedir(opcoes, prazo, req.url, req.init, [chave]));
    return erro && !erro.ok ? blindar(erro, [chave]) : null;
  } catch (falhou) {
    if (falhou instanceof TempoEsgotado) {
      return falhaChave(
        "tempo_esgotado",
        "A OpenRouter demorou mais de 10 segundos para responder. Tente de novo em instantes.",
      );
    }
    return falhaChave(
      "provedor_fora",
      "Não conseguimos falar com a OpenRouter agora. Tente de novo em alguns minutos.",
    );
  } finally {
    prazo.encerrar();
  }
}

/**
 * A conferência grátis da chave (lista de modelos ou contagem de tokens, sem gerar resposta).
 * null = aceita.
 */
export async function validarChave(
  entrada: EntradaSalvarChaveIA,
  opcoes: OpcoesValidacao | undefined,
): Promise<FalhaChave | null> {
  const { provedor, finalidade, chave, modelo } = entrada;
  // a ElevenLabs não tem modelo a conferir (na voz e na escuta): só a chave e o crédito
  // (servidor/chave-elevenlabs.ts)
  if (provedor === "elevenlabs") return validarChaveElevenLabs(chave, opcoes);
  if (provedor === "groq") return validarGroq(chave, modelo, opcoes);
  if (provedor === "openrouter" && finalidade === "transcricao") {
    if (!chave.trim())
      return falhaChave("chave_invalida", "Cole a chave de API da OpenRouter para continuar.");
    if (!modelo.trim())
      return falhaChave("modelo_indisponivel", "Escolha um modelo antes de testar a chave.");
    return validarOpenRouterSoChave(chave, opcoes);
  }
  const r = await validarChaveIALogica(
    entrada.workspace_id
      ? { provedor, chave, modelo, workspaceId: entrada.workspace_id }
      : { provedor, chave, modelo },
    opcoes,
  );
  return r.ok ? null : r;
}

/**
 * O modelo que vai para o banco. A voz nasce sem modelo ("ainda não escolhido", P1 da spec da
 * voz) e a escuta pela ElevenLabs usa o Scribe, fixo (spec P3): nos
 * dois, o pedido não escolhe.
 */
function modeloGravado(entrada: EntradaSalvarChaveIA): string {
  if (entrada.finalidade === "voz") return "";
  if (entrada.provedor === "elevenlabs") return MODELO_ESCUTA_ELEVENLABS;
  return entrada.modelo.trim();
}

export async function salvarChaveIALogica(
  ctx: ContextoUsuario,
  entrada: EntradaSalvarChaveIA,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoSalvarChaveIA> {
  const membroId = await membroAdmin(ctx);
  if (!membroId) return SEM_ACESSO;

  if (entrada.provedor === "groq" && entrada.finalidade !== "transcricao") {
    return falhaChave(
      "provedor_nao_permitido",
      "A Groq só pode ser usada na transcrição de áudio.",
    );
  }
  // a ElevenLabs na voz e na escuta, e a voz só com a ElevenLabs (os checks do banco: a 0012 e a
  // da escuta, spec B1)
  if (entrada.provedor === "elevenlabs" && entrada.finalidade === "resposta") {
    return falhaChave(
      "provedor_nao_permitido",
      "A ElevenLabs não responde às mensagens: ela fica na voz e na escuta.",
    );
  }
  if (entrada.finalidade === "voz" && entrada.provedor !== "elevenlabs") {
    return falhaChave("provedor_nao_permitido", "A voz da Ciranda usa uma chave da ElevenLabs.");
  }
  if (entrada.provedor === "anthropic" && entrada.finalidade === "transcricao") {
    return falhaChave(
      "provedor_nao_permitido",
      "A Anthropic não transcreve áudio. Para a transcrição, use uma chave da OpenAI, da OpenRouter, da Groq ou da ElevenLabs.",
    );
  }

  // workspace ausente = o gravado, se a chave guardada é do mesmo provedor (a tela de trocar a
  // chave não pede o workspace de novo); null = sem workspace
  let workspace = entrada.workspace_id;
  if (workspace === undefined && entrada.provedor === "anthropic") {
    try {
      const atual = await lerResumoChaveIA(entrada.finalidade);
      workspace = atual?.provedor === entrada.provedor ? atual.workspace_id : null;
    } catch {
      return falhaChave(
        "erro_ao_gravar",
        "Não conseguimos ler a chave guardada agora. Tente de novo em instantes.",
      );
    }
  }
  const comWorkspace: EntradaSalvarChaveIA = { ...entrada, workspace_id: workspace ?? null };

  const falhou = await validarChave(comWorkspace, opcoes);
  if (falhou) return falhou;
  // com ligações, a chave nova da voz só entra se é da mesma conta (D29 da spec-ligacoes). Depois
  // da validação: uma chave errada, sem permissão ou sem rede mostra a mensagem de sempre, e uma
  // ativação que começou durante a validação já aparece aqui
  if (entrada.finalidade === "voz") {
    const outraConta = await chaveDaMesmaConta(entrada.chave, opcoes);
    if (outraConta) return outraConta;
  }

  try {
    const { ultimos4 } = await gravarChaveIA({
      finalidade: entrada.finalidade,
      provedor: entrada.provedor,
      modelo: modeloGravado(entrada),
      workspace_id: entrada.provedor === "anthropic" && workspace ? workspace : null,
      chave: entrada.chave,
      membroId,
    });
    return { ok: true, ultimos4, status: "ativa" };
  } catch (erro) {
    const codigo = erroDeGravacao(erro);
    return falhaChave(
      codigo,
      codigo === "cifra_indisponivel"
        ? "O servidor não está pronto para guardar chaves agora. Avise o suporte."
        : "Não conseguimos guardar a chave agora. Tente de novo em instantes.",
    );
  }
}

// ---------- verSegredoGerado ----------

export async function verSegredoGeradoLogica(
  ctx: ContextoUsuario,
  entrada: EntradaVerSegredo,
): Promise<ResultadoVerSegredo> {
  const membroId = await membroAdmin(ctx);
  if (!membroId) return SEM_ACESSO;
  if (!(SEGREDOS_GERADOS as readonly string[]).includes(entrada.nome)) {
    return { ok: false, erro: "nao_encontrado" };
  }
  let conexao: ConexaoServidor | null;
  try {
    conexao = await carregarConexao(entrada.conexao_id);
  } catch (falhou) {
    const msg = falhou instanceof Error ? falhou.message : "";
    if (msg === "cifra_indisponivel" || msg === "cifra_invalida") return { ok: false, erro: msg };
    return { ok: false, erro: "erro_ao_ler" };
  }
  const valor = conexao?.segredos[entrada.nome];
  if (!conexao || typeof valor !== "string") return { ok: false, erro: "nao_encontrado" };
  return { ok: true, valor };
}
