// Lógica das funções de servidor da plataforma (spec de ligar as telas ao banco, 2.4, primeiro
// bloco, com os ajustes da 2.6): garantir o bucket das mídias, pedir uma passada de envio, pedir o
// "lido" no WhatsApp, apagar um contato e pedir um toque no motor (spec). As funções (createServerFn) ficam em
// servidor.functions.ts, que carrega este arquivo por import() dentro do handler.
//
// - O papel é conferido com o cliente do próprio usuário: eh_membro() ou eh_admin().
// - O supabaseAdmin (chave de serviço, ignora RLS) e o código da mensageria entram por import()
//   dentro de cada função, depois da conferência do papel: nunca vão para o navegador.
// - Nunca lança: toda falha vira { ok: false, erro } com um código fixo, sem dado pessoal.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import {
  ehIdDoGateway,
  PREFIXO_ID_LIGACAO,
  PREFIXO_ID_PERMISSAO,
} from "@/features/mensageria/ligacoes/registro";

import {
  MAX_BYTES_AUDIO_RESPOSTA,
  MAX_DURACAO_RESPOSTA_MS,
  formatosPelosBytes,
} from "./resposta-falada";

export { MAX_BYTES_AUDIO_RESPOSTA, MAX_DURACAO_RESPOSTA_MS } from "./resposta-falada";

export type ClienteUsuario = SupabaseClient<Database>;
export type ContextoUsuario = { supabase: ClienteUsuario; userId: string };

export type SemAcesso = { ok: false; erro: "sem_acesso" };
export type NaoEncontrado = { ok: false; erro: "nao_encontrado" };
/** mensagem: só o código do que falhou (ex.: "bucket_publico"), nunca dado do banco. */
export type Falha = { ok: false; erro: "falha"; mensagem: string };

export type ResultadoGarantirBucket = { ok: true } | SemAcesso | Falha;

export type ResultadoPedirEnvio =
  | { ok: true; enviados: number; falhas: number; devolvidos: number; incertos: number }
  | SemAcesso
  | Falha;

/** toque: o que o banco respondeu ao pedido (acordar_motor), ou "falhou". */
export type ResultadoAcordarMotor =
  { ok: true; toque: "tocado" | "recente" | "sem_endereco" | "falhou" } | SemAcesso | Falha;

/** marcada: o gateway aceitou o "lido". false é normal (spec 2.6): a conversa fica lida na tela. */
export type ResultadoMarcarLida = { ok: true; marcada: boolean } | SemAcesso | NaoEncontrado | Falha;

export type ResultadoApagarContato = { ok: true } | SemAcesso | NaoEncontrado | Falha;

export type EntradaMarcarLida = { conversaId: string };
export type EntradaApagarContato = { contatoId: string };

const SEM_ACESSO: SemAcesso = { ok: false, erro: "sem_acesso" };
const NAO_ENCONTRADO: NaoEncontrado = { ok: false, erro: "nao_encontrado" };

function falha(codigo: string): Falha {
  return { ok: false, erro: "falha", mensagem: codigo };
}

/** O código fixo de um erro lançado (os módulos da mensageria lançam Error("codigo")). */
function codigoDe(erro: unknown, padrao: string): string {
  const msg = erro instanceof Error ? erro.message : "";
  return /^[a-z][a-z0-9_]{1,60}$/.test(msg) ? msg : padrao;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ehUuid(v: string): boolean {
  return UUID.test(v);
}

/** Bucket das mídias (o mesmo nome de nucleo/midia.server.ts, que é a fonte). */
export const BUCKET = "midias";
/** Página da listagem do Storage e lote do remove. */
export const LOTE_STORAGE = 1000;
/** Quantas entradas recentes vão no pedido de "lido" (a Z-API usa as 20 últimas). */
export const MAX_IDS_LIDA = 20;
/** Teto do pedido de "lido" ao gateway: a tela não espera, mas o pedido não fica pendurado. */
export const PRAZO_LIDA_MS = 8_000;
/** Status de saída que contam como "respondida": o lead já recebeu (ou está recebendo). */
const SAIDA_QUE_SAIU = ["enviando", "enviada", "entregue", "lida"] as const;

// ---------- acesso ----------

/** true = membro ativo (eh_membro() com o cliente do usuário). */
export async function ehMembro(ctx: ContextoUsuario): Promise<boolean> {
  const r = await ctx.supabase.rpc("eh_membro");
  return !r.error && r.data === true;
}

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

async function clienteAdmin(): Promise<ClienteUsuario> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

// ---------- garantirBucketMidias (membro) ----------

/**
 * Cria o bucket privado "midias" na primeira vez (o envio da tela chama 1 vez por sessão, antes
 * do 1º upload). "Já existe" conta como sucesso; bucket público é falha ("bucket_publico").
 */
export async function garantirBucketMidiasLogica(
  ctx: ContextoUsuario,
): Promise<ResultadoGarantirBucket> {
  try {
    if (!(await ehMembro(ctx))) return SEM_ACESSO;
    const { garantirBucket } = await import("@/features/mensageria/nucleo/midia.server");
    await garantirBucket();
    return { ok: true };
  } catch (erro) {
    return falha(codigoDe(erro, "bucket_indisponivel"));
  }
}

// ---------- garantirBucketContexto (admin) ----------

/** O bucket dos documentos do Contexto (spec). */
export const BUCKET_CONTEXTO = "contexto";
/** Os limites do bucket: os mesmos de contexto_documentos (base 0054). */
const OPCOES_BUCKET_CONTEXTO = {
  public: false,
  fileSizeLimit: 10 * 1024 * 1024,
  allowedMimeTypes: ["application/pdf", "text/plain", "text/markdown"],
};

// Por isolate: depois da 1ª conferência, não pergunta de novo.
let bucketContextoPronto: Promise<void> | null = null;

function jaExiste(erro: unknown): boolean {
  const e = erro as { status?: number; statusCode?: string; message?: string };
  return e?.status === 409 || e?.statusCode === "409" || /already exists/i.test(e?.message ?? "");
}

async function criarBucketContexto(): Promise<void> {
  const admin = await clienteAdmin();
  const { error } = await admin.storage.createBucket(BUCKET_CONTEXTO, OPCOES_BUCKET_CONTEXTO);
  if (error && !jaExiste(error)) throw new Error("bucket_indisponivel");
  const { data, error: e2 } = await admin.storage.getBucket(BUCKET_CONTEXTO);
  if (e2 || !data) throw new Error("bucket_indisponivel");
  if (data.public !== false) throw new Error("bucket_publico");
}

/**
 * Cria o bucket privado "contexto" na primeira vez (a gaveta dos documentos chama antes do 1º
 * upload), com o teto de 10 MB e os 3 tipos. Só admin: só o admin sobe documento. "Já existe" conta
 * como sucesso; bucket público é falha ("bucket_publico").
 */
export async function garantirBucketContextoLogica(
  ctx: ContextoUsuario,
): Promise<ResultadoGarantirBucket> {
  try {
    if (!(await membroAdmin(ctx))) return SEM_ACESSO;
    if (!bucketContextoPronto) {
      bucketContextoPronto = criarBucketContexto().catch((erro) => {
        bucketContextoPronto = null;
        throw erro;
      });
    }
    await bucketContextoPronto;
    return { ok: true };
  } catch (erro) {
    return falha(codigoDe(erro, "bucket_indisponivel"));
  }
}

/** Só para os testes: esquece o cache do bucket dos documentos. */
export function esquecerBucketContexto(): void {
  bucketContextoPronto = null;
}

// ---------- descreverDocumentoContexto (admin) ----------

export type EntradaDescreverDocumento = {
  documentoId: string;
  nome: string;
  /** A 1ª página do PDF em data URL (miniatura.ts); opcional. */
  miniatura?: string | null | undefined;
};

/** O formato que o check de contexto_documentos.miniatura aceita (base 0057). */
const MINIATURA = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_MINIATURA = 60_000;

/** Um documento do Contexto, como a tela lê (spec, versão 2). */
export type DocumentoDescrito = Pick<
  Database["public"]["Tables"]["contexto_documentos"]["Row"],
  | "id"
  | "nome"
  | "mime"
  | "tamanho"
  | "descricao"
  | "tokens"
  | "miniatura"
  | "criado_por"
  | "criado_em"
>;

/**
 * mensagem: sem_ia (a Ciranda sem chave de IA), chave_invalida, sem_credito, grande (passa dos 300
 * mil tokens ou do que o modelo aceita), modelo_recusou (o modelo não lê o arquivo), demorou,
 * arquivo_indisponivel, tipo_invalido ou ia_indisponivel.
 */
export type ResultadoDescreverDocumento =
  { ok: true; documento: DocumentoDescrito } | SemAcesso | NaoEncontrado | Falha;

const COLUNAS_DOCUMENTO_DESCRITO =
  "id, nome, mime, tamanho, descricao, tokens, miniatura, criado_por, criado_em";
const TIPOS_DOCUMENTO = ["application/pdf", "text/plain", "text/markdown"];
/** O prazo da descrição no upload (a medição de 26/11/2026 deu até 6 s com 235 mil tokens). */
export const PRAZO_DESCRICAO_MS = 120_000;

/**
 * O 400/422 que é excesso de tamanho (Anthropic "prompt is too long", OpenAI "context_length_exceeded"
 * e "maximum context length", "too many pages", "maximum of N pages"). Sem "pages" nem "maximum"
 * soltos: "malformed pages" é o modelo que não lê, e limite de pedidos por minuto é 429.
 */
const TEXTO_DE_GRANDE =
  /prompt is too long|context[_ ]length|context window|maximum context|too many (?:tokens|pages)|maximum (?:of )?\d+ pages|exceeds? the (?:maximum|limit) (?:of )?\d* ?(?:tokens|pages)|request too large/i;

/** Por que a descrição falhou, em código fixo para a tela. */
async function motivoDaDescricao(erro: unknown, provedor: string): Promise<string> {
  if (erro instanceof Error && erro.message === "arquivo_indisponivel")
    return "arquivo_indisponivel";
  const { classificarErroIA } = await import("@/features/mensageria/ia/erros");
  const classe = classificarErroIA(erro, provedor as Parameters<typeof classificarErroIA>[1]);
  if (classe.motivo === "chave_invalida") return "chave_invalida";
  if (classe.motivo === "sem_credito") return "sem_credito";
  if (classe.codigo === "tempo") return "demorou";
  if (classe.codigo === "http_413") return "grande";
  if (classe.codigo === "http_400" || classe.codigo === "http_422") {
    // o 400 por excesso de contexto (tokens ou páginas demais) não é "o modelo não lê o arquivo"
    const corpo = (erro as { responseBody?: unknown }).responseBody;
    const texto = `${erro instanceof Error ? erro.message : ""} ${typeof corpo === "string" ? corpo : ""}`;
    return TEXTO_DE_GRANDE.test(texto) ? "grande" : "modelo_recusou";
  }
  return "ia_indisponivel";
}

/**
 * Registra o documento que o admin acabou de guardar no bucket 'contexto' (o arquivo tem o nome
 * do id): chama o modelo da Ciranda com o documento anexado, pedindo a descrição; os tokens de
 * entrada dessa chamada são o tamanho do documento para o teto (spec).
 * O mesmo id de novo devolve o registro sem chamar a IA. Só admin. Só o servidor grava a tabela.
 */
export async function descreverDocumentoContextoLogica(
  ctx: ContextoUsuario,
  e: EntradaDescreverDocumento,
): Promise<ResultadoDescreverDocumento> {
  try {
    const membroId = await membroAdmin(ctx);
    if (!membroId) return SEM_ACESSO;
    if (!ehUuid(e.documentoId)) return NAO_ENCONTRADO;
    const id = e.documentoId.toLowerCase();
    const admin = await clienteAdmin();
    const ja = await admin
      .from("contexto_documentos")
      .select(COLUNAS_DOCUMENTO_DESCRITO)
      .eq("id", id)
      .maybeSingle();
    if (ja.error) return falha("banco_documentos");
    if (ja.data) return { ok: true, documento: ja.data };

    const info = await admin.storage.from(BUCKET_CONTEXTO).info(id);
    if (info.error || !info.data) return falha("arquivo_indisponivel");
    const nome = e.nome.trim().replace(/\s+/g, " ").slice(0, 200) || "documento";
    // o tipo é o do arquivo guardado (o bucket só aceita os 3), não o do nome que a tela mandou
    const mime = (info.data.contentType ?? "").split(";")[0]!.trim().toLowerCase();
    const tamanho = info.data.size ?? 0;
    if (!TIPOS_DOCUMENTO.includes(mime)) return falha("tipo_invalido");
    if (tamanho < 1 || tamanho > OPCOES_BUCKET_CONTEXTO.fileSizeLimit) return falha("grande");

    const { lerChaveUtilizavel } = await import("@/features/mensageria/ia/chaves.server");
    const lida = await lerChaveUtilizavel("resposta");
    if (!lida.ok) {
      return falha(
        lida.motivo === "sem_chave"
          ? "sem_ia"
          : lida.motivo === "chave_fora_de_uso"
            ? "chave_invalida"
            : "ia_indisponivel",
      );
    }
    const docs = await import("@/features/mensageria/ia/documentos.server");
    let r;
    try {
      r = await docs.perguntarAoDocumento({
        chave: lida.chave,
        documento: { id, mime },
        pergunta: docs.PEDIDO_DESCRICAO,
        sistema: docs.SISTEMA_DESCRICAO,
        maxSaida: 300,
        prazoMs: PRAZO_DESCRICAO_MS,
      });
    } catch (erro) {
      return falha(await motivoDaDescricao(erro, lida.chave.provedor));
    }
    const { registrarCusto } = await import("@/features/mensageria/ia/custo.server");
    await registrarCusto(null, lida.chave, r.passos, false);
    if (r.tokensEntrada > docs.MAX_TOKENS_DOCUMENTO) return falha("grande");
    const descricao = r.texto.replace(/\s+/g, " ").trim().slice(0, docs.MAX_DESCRICAO_DOCUMENTO);
    if (!descricao || r.tokensEntrada < 1) return falha("ia_indisponivel");

    const novo = await admin
      .from("contexto_documentos")
      .insert({
        id,
        nome,
        mime,
        tamanho,
        descricao,
        tokens: r.tokensEntrada,
        // a miniatura que não estiver no formato não vai: o documento entra sem ela
        miniatura:
          mime === "application/pdf" &&
          typeof e.miniatura === "string" &&
          e.miniatura.length <= MAX_MINIATURA &&
          MINIATURA.test(e.miniatura)
            ? e.miniatura
            : null,
        criado_por: membroId,
      })
      .select(COLUNAS_DOCUMENTO_DESCRITO)
      .single();
    if (novo.error || !novo.data) {
      // outro pedido do mesmo id gravou antes: vale o que está no banco
      const de_novo = await admin
        .from("contexto_documentos")
        .select(COLUNAS_DOCUMENTO_DESCRITO)
        .eq("id", id)
        .maybeSingle();
      if (de_novo.data) return { ok: true, documento: de_novo.data };
      return falha("banco_documentos");
    }
    return { ok: true, documento: novo.data };
  } catch (erro) {
    return falha(codigoDe(erro, "ia_indisponivel"));
  }
}

// ---------- transcreverRespostaOnboarding (admin) ----------

/** A resposta falada na conversa do onboarding: o áudio que o navegador gravou (MediaRecorder). */
export type EntradaTranscreverResposta = {
  audio: Blob;
  /** O tipo do arquivo gravado (com ou sem os codecs). */
  mime: string;
  /** Quanto a gravação durou, pelo relógio do navegador. */
  duracaoMs: number;
};

/**
 * mensagem: sem_chave (nenhuma chave desta Ciranda transcreve), grande (passa de 1 MiB ou de 2 min),
 * formato (vazio, num formato que a transcrição não aceita ou com bytes que não são do tipo
 * informado), ocupado (transcrições demais ao mesmo
 * tempo), chave_recusada (o provedor recusou a chave, que ficou marcada como inválida), sem_credito,
 * nao_entendi (o áudio veio mudo ou o provedor não o leu), demorou (o provedor não respondeu a
 * tempo) ou transcricao_indisponivel.
 */
export type ResultadoTranscreverResposta = { ok: true; texto: string } | SemAcesso | Falha;

// O teto (1 MiB, a conta em resposta-falada.ts) e a duração de 2 min vêm de resposta-falada.ts.
/** Folga sobre os 2 min: o relógio do navegador e o fim do MediaRecorder não batem ao milissegundo. */
const FOLGA_DURACAO_MS = 5_000;
/** O prazo da transcrição, com as repetições (o fimEm do transcrever): a pessoa espera na tela. */
export const PRAZO_TRANSCRICAO_RESPOSTA_MS = 30_000;
/** Transcrições ao mesmo tempo por pessoa (por isolate). A tela manda uma por vez. */
export const MAX_TRANSCRICOES_POR_PESSOA = 2;
/** O texto devolvido: 2 min de fala ficam bem abaixo disso. */
const MAX_TEXTO_TRANSCRITO = 4_000;

const PROVEDORES_ESCUTA = ["openai", "openrouter", "groq", "elevenlabs"];
const PROVEDORES_RESPOSTA_QUE_TRANSCREVEM = ["openai", "openrouter"];

type ChaveQueTranscreve = { id: string; status: string };

/**
 * A chave que o transcrever() vai usar, na mesma ordem dele (a da escuta; a da resposta, se for
 * OpenAI ou OpenRouter; a da voz), sem decifrar nada: só para saber se há uma e, depois de uma
 * falha, se ela foi marcada como inválida ou sem crédito. null = nenhuma.
 */
async function chaveQueTranscreve(admin: ClienteUsuario): Promise<ChaveQueTranscreve | null> {
  const { data, error } = await admin
    .from("ia_chaves")
    .select("id, finalidade, provedor, status")
    .in("finalidade", ["transcricao", "resposta", "voz"]);
  if (error) throw new Error("banco_ler_chave");
  const chaves = data ?? [];
  const usavel = (finalidade: string, provedores: readonly string[]) =>
    chaves.find(
      (k) =>
        k.finalidade === finalidade &&
        provedores.includes(k.provedor) &&
        k.status !== "removida" &&
        k.status !== "invalida",
    );
  const chave =
    usavel("transcricao", PROVEDORES_ESCUTA) ??
    usavel("resposta", PROVEDORES_RESPOSTA_QUE_TRANSCREVEM) ??
    usavel("voz", ["elevenlabs"]);
  return chave ? { id: chave.id, status: chave.status } : null;
}

// Por isolate: quantas transcrições cada pessoa tem em andamento.
const transcricoesEmAndamento = new Map<string, number>();

function reservarTranscricao(userId: string): boolean {
  const atual = transcricoesEmAndamento.get(userId) ?? 0;
  if (atual >= MAX_TRANSCRICOES_POR_PESSOA) return false;
  transcricoesEmAndamento.set(userId, atual + 1);
  return true;
}

function soltarTranscricao(userId: string): void {
  const atual = transcricoesEmAndamento.get(userId) ?? 0;
  if (atual <= 1) transcricoesEmAndamento.delete(userId);
  else transcricoesEmAndamento.set(userId, atual - 1);
}

/**
 * Transcreve a resposta que o admin falou na conversa do onboarding (o microfone da caixa): o texto
 * volta para a tela, que o põe no fim da caixa, sem enviar. Nada é gravado além do custo. Usa o
 * transcrever() da mensageria sem mudá-lo (ele entra no pacote da edge): a mesma ordem de chaves que
 * ouve os leads. Só admin (só o admin faz o onboarding); até 1 MiB e 2 min; até 2 por pessoa ao
 * mesmo tempo. O formato vem dos primeiros bytes, que têm de bater com o tipo informado. A duração
 * informada pelo navegador não é conferida no áudio, e não precisa: só o admin usa, com a chave e o
 * dinheiro dele; o navegador já para em 2 min; e o tamanho (a gravação tem taxa fixa, 32 kbps) é o
 * teto real do custo. O custo vai para ia_chamadas como transcrição sem conversa nem rodada: é gasto real, na
 * chave do cliente. Um 401 marca a chave como inválida, como no áudio de um lead (com ele, a mesma
 * chave também falharia nas conversas): a tela recebe chave_recusada.
 */
export async function transcreverRespostaOnboardingLogica(
  ctx: ContextoUsuario,
  e: EntradaTranscreverResposta,
): Promise<ResultadoTranscreverResposta> {
  try {
    if (!(await membroAdmin(ctx))) return SEM_ACESSO;
    if (e.audio.size > MAX_BYTES_AUDIO_RESPOSTA) return falha("grande");
    if (e.duracaoMs > MAX_DURACAO_RESPOSTA_MS + FOLGA_DURACAO_MS) return falha("grande");
    if (e.audio.size < 1) return falha("formato");
    const { formatoDoMime, transcrever } =
      await import("@/features/mensageria/ia/transcrever.server");
    const mime = (e.mime || e.audio.type).split(";")[0]!.trim().toLowerCase();
    const formato = formatoDoMime(mime);
    if (!formato) return falha("formato");
    // os bytes têm de ser do tipo informado (e de áudio), antes de gastar a chave
    const bytes = new Uint8Array(await e.audio.arrayBuffer());
    if (!formatosPelosBytes(bytes.subarray(0, 16)).includes(formato)) return falha("formato");
    if (!reservarTranscricao(ctx.userId)) return falha("ocupado");
    try {
      const admin = await clienteAdmin();
      const antes = await chaveQueTranscreve(admin);
      if (!antes) return falha("sem_chave");
      const r = await transcrever(bytes, mime, {
        fimEm: Date.now() + PRAZO_TRANSCRICAO_RESPOSTA_MS,
      });
      if ("texto" in r) {
        const texto = r.texto.replace(/\s+/g, " ").trim().slice(0, MAX_TEXTO_TRANSCRITO);
        return texto ? { ok: true, texto } : falha("nao_entendi");
      }
      if (r.erro === "passageiro") return falha("demorou");
      // audio_sem_transcricao: a chave mudou de estado? (inválida some da ordem; sem crédito fica)
      const depois = await chaveQueTranscreve(admin);
      if (!depois || depois.id !== antes.id) return falha("chave_recusada");
      if (depois.status === "sem_credito") return falha("sem_credito");
      return falha("nao_entendi");
    } finally {
      soltarTranscricao(ctx.userId);
    }
  } catch (erro) {
    return falha(codigoDe(erro, "transcricao_indisponivel"));
  }
}

/** Só para os testes: esquece as transcrições em andamento. */
export function esquecerTranscricoes(): void {
  transcricoesEmAndamento.clear();
}

// ---------- toque no motor ----------

/**
 * Pede o toque pela edge desta cópia (mensageria/motor-site.server.ts: o registro do endereço da
 * nina-worker e o acordar_motor, sem origem nenhuma do pedido). Nunca lança.
 */
async function tocarMotor(): Promise<ResultadoAcordarMotor> {
  try {
    const { tocarMotorDoSite } = await import("@/features/mensageria/motor-site.server");
    return { ok: true, toque: await tocarMotorDoSite() };
  } catch (erro) {
    return falha(codigoDe(erro, "motor_indisponivel"));
  }
}

/**
 * O conserto pela tela (spec-motor-acordado, "O conserto sozinho"): um membro que vê trabalho
 * vencido pede um toque. O banco não deixa sair dois toques em 40 s.
 */
export async function acordarMotorPelaTelaLogica(
  ctx: ContextoUsuario,
): Promise<ResultadoAcordarMotor> {
  try {
    if (!(await ehMembro(ctx))) return SEM_ACESSO;
  } catch (erro) {
    return falha(codigoDe(erro, "motor_indisponivel"));
  }
  return tocarMotor();
}

// ---------- pedirEnvio (membro) ----------

/**
 * A passada curta de envio que a tela pede depois de gravar (decisão 7): só a etapa de envios.
 * O orçamento é o ORCAMENTO_SOMENTE_ENVIOS_MS do ciclo (spec 2.6), para caber uma mídia; com
 * menos, o anexo gastaria uma tentativa e voltaria para a fila. Duas passadas ao mesmo tempo são
 * seguras (as funções do banco pegam com SKIP LOCKED). Devolve só contagens.
 * No fim, com ou sem falha na passada, pede um toque no motor (pela edge, sem origem): o resto do
 * trabalho (rodadas, mídias) não espera a próxima mensagem.
 */
export async function pedirEnvioLogica(ctx: ContextoUsuario): Promise<ResultadoPedirEnvio> {
  try {
    if (!(await ehMembro(ctx))) return SEM_ACESSO;
  } catch (erro) {
    return falha(codigoDe(erro, "envio_indisponivel"));
  }
  try {
    const { rodarCiclo, ORCAMENTO_SOMENTE_ENVIOS_MS } = await import(
      "@/features/mensageria/nucleo/ciclo.server"
    );
    const resumo = await rodarCiclo({
      somenteEnvios: true,
      orcamentoMs: ORCAMENTO_SOMENTE_ENVIOS_MS,
    });
    const { enviados, falhas, devolvidos, incertos } = resumo.envios;
    return { ok: true, enviados, falhas, devolvidos, incertos };
  } catch (erro) {
    return falha(codigoDe(erro, "envio_indisponivel"));
  } finally {
    await tocarMotor();
  }
}

// ---------- marcarLidaNoWhatsApp (membro) ----------

/**
 * Os id_externo das entradas da conversa que ainda não tiveram resposta: as que chegaram depois
 * da última saída que saiu (ou todas, se nenhuma saiu), na conexão ativa, as 20 mais novas, em
 * ordem de tempo (da mais antiga à mais nova, como o RefLida pede). Sem os registros de ligação
 * ("ligacao:<id>", D25 da spec-ligacoes) e sem a resposta ao pedido de permissão para ligar
 * ("permissao:<wamid>", base 0041): a Meta recusa um id que não é dela. A última saída também não
 * é o pedido de permissão (a fala do lead de antes dele continua sem resposta).
 */
export async function idsParaLida(
  admin: ClienteUsuario,
  conversaId: string,
  conexaoId: string,
): Promise<string[]> {
  const ultimaSaida = await admin
    .from("mensagens")
    .select("momento")
    .eq("conversa_id", conversaId)
    .eq("direcao", "saida")
    .in("status", [...SAIDA_QUE_SAIU])
    // o pedido de permissão para ligar não é resposta ao lead: depois dele, a fala do lead que
    // ainda não teve resposta continua indo ao "lido"
    .neq("tipo", "permissao_ligacao")
    .order("momento", { ascending: false })
    .limit(1);
  if (ultimaSaida.error) throw new Error("lida_saida");
  const desde = ultimaSaida.data?.[0]?.momento ?? null;

  let consulta = admin
    .from("mensagens")
    .select("id_externo, momento")
    .eq("conversa_id", conversaId)
    .eq("direcao", "entrada")
    .eq("conexao_id", conexaoId)
    .not("id_externo", "is", null)
    .not("id_externo", "like", `${PREFIXO_ID_LIGACAO}%`)
    .not("id_externo", "like", `${PREFIXO_ID_PERMISSAO}%`);
  if (desde) consulta = consulta.gt("momento", desde);
  const entradas = await consulta
    .order("momento", { ascending: false })
    .order("id", { ascending: false })
    .limit(MAX_IDS_LIDA);
  if (entradas.error) throw new Error("lida_entradas");
  return (entradas.data ?? [])
    .map((m) => m.id_externo)
    .filter(ehIdDoGateway)
    .reverse();
}

/**
 * Pede o "lido" ao gateway da conexão ativa (decisão 6), sem o "digitando". A tela já zerou as
 * não lidas (marcar_lida) e não espera esta resposta. Sem conexão ativa, sem marcarLida no
 * adaptador (a Zernio), sem destino ou sem id: { ok: true, marcada: false }, sem pedir nada.
 */
export async function marcarLidaNoWhatsAppLogica(
  ctx: ContextoUsuario,
  entrada: EntradaMarcarLida,
): Promise<ResultadoMarcarLida> {
  try {
    if (!(await ehMembro(ctx))) return SEM_ACESSO;
    if (!ehUuid(entrada.conversaId)) return NAO_ENCONTRADO;
    const admin = await clienteAdmin();
    const conversa = await admin
      .from("conversas")
      .select("id")
      .eq("id", entrada.conversaId)
      .maybeSingle();
    if (conversa.error) return falha("lida_conversa");
    if (!conversa.data) return NAO_ENCONTRADO;

    const { conexaoAtiva } = await import("@/features/mensageria/nucleo/conexoes.server");
    const conexao = await conexaoAtiva();
    if (!conexao || Object.keys(conexao.segredos).length === 0) return { ok: true, marcada: false };
    const { adaptadorDe } = await import("@/features/mensageria/gateways");
    const adaptador = adaptadorDe(conexao.gateway);
    if (!adaptador?.marcarLida) return { ok: true, marcada: false };

    const ids = await idsParaLida(admin, entrada.conversaId, conexao.id);
    if (ids.length === 0) return { ok: true, marcada: false };
    const { destinoDoContato } = await import("@/features/mensageria/nucleo/banco.server");
    const destino = await destinoDoContato(entrada.conversaId, conexao.id);
    if (destino.length === 0) return { ok: true, marcada: false };

    const { marcarSoLida } = await import("@/features/mensageria/nucleo/lida");
    const marcada = await marcarSoLida(adaptador, { destino, ids_externos: ids }, conexao, {
      fimEm: Date.now() + PRAZO_LIDA_MS,
    });
    return { ok: true, marcada };
  } catch (erro) {
    return falha(codigoDe(erro, "lida_indisponivel"));
  }
}

// ---------- apagarContato (admin) ----------

type ErroStorage = { status?: number; statusCode?: string | number; message?: string } | null;

function bucketNaoExiste(erro: ErroStorage): boolean {
  if (!erro) return false;
  return /bucket not found/i.test(erro.message ?? "") || String(erro.statusCode ?? "") === "404";
}

/**
 * Os caminhos dos arquivos em midias/{conversaId}/, listando a pasta de 1.000 em 1.000. O bucket
 * que ainda não existe não tem arquivo: lista vazia.
 */
export async function arquivosDaConversa(
  admin: ClienteUsuario,
  conversaId: string,
): Promise<string[]> {
  const caminhos: string[] = [];
  for (let deslocamento = 0; ; deslocamento += LOTE_STORAGE) {
    const { data, error } = await admin.storage
      .from(BUCKET)
      .list(conversaId, {
        limit: LOTE_STORAGE,
        offset: deslocamento,
        sortBy: { column: "name", order: "asc" },
      });
    if (error) {
      if (bucketNaoExiste(error as ErroStorage)) return [];
      throw new Error("midias_nao_listadas");
    }
    const pagina = data ?? [];
    for (const item of pagina) {
      // item sem id é uma subpasta (o caminho é sempre {conversa}/{mensagem}, sem subpasta)
      if (item.name && (item as { id?: string | null }).id != null) {
        caminhos.push(`${conversaId}/${item.name}`);
      }
    }
    if (pagina.length < LOTE_STORAGE) return caminhos;
  }
}

/**
 * Apaga o contato (decisão 12): primeiro os arquivos midias/{conversa_id}/* (listando a pasta),
 * depois a linha do contato (a cascata leva a conversa, as mensagens e o resto), e grava a
 * auditoria contato_apagado com { nome } (sem telefone nem conversa). Se os arquivos não saem,
 * o contato fica: nada de linha apagada com mídia órfã no bucket.
 */
export async function apagarContatoLogica(
  ctx: ContextoUsuario,
  entrada: EntradaApagarContato,
): Promise<ResultadoApagarContato> {
  try {
    const ator = await membroAdmin(ctx);
    if (!ator) return SEM_ACESSO;
    if (!ehUuid(entrada.contatoId)) return NAO_ENCONTRADO;
    const admin = await clienteAdmin();

    const contato = await admin
      .from("contatos")
      .select("id, nome, nome_whatsapp")
      .eq("id", entrada.contatoId)
      .maybeSingle();
    if (contato.error) return falha("contato_nao_lido");
    if (!contato.data) return NAO_ENCONTRADO;

    const conversas = await admin
      .from("conversas")
      .select("id")
      .eq("contato_id", entrada.contatoId);
    if (conversas.error) return falha("conversas_nao_lidas");

    for (const { id } of conversas.data ?? []) {
      const caminhos = await arquivosDaConversa(admin, id);
      for (let i = 0; i < caminhos.length; i += LOTE_STORAGE) {
        const lote = caminhos.slice(i, i + LOTE_STORAGE);
        const { error } = await admin.storage.from(BUCKET).remove(lote);
        if (error) return falha("midias_nao_apagadas");
      }
    }

    const apagado = await admin
      .from("contatos")
      .delete()
      .eq("id", entrada.contatoId)
      .select("id");
    if (apagado.error) return falha("contato_nao_apagado");
    // 0 linhas: outro admin apagou entre a leitura e agora
    if (!apagado.data || apagado.data.length === 0) return NAO_ENCONTRADO;

    const nome = contato.data.nome?.trim() || contato.data.nome_whatsapp?.trim() || null;
    // Auditoria é melhor esforço: o contato já saiu e não volta. A falha fica no log só com o código.
    try {
      const r = await admin
        .from("auditoria")
        .insert({
          acao: "contato_apagado",
          alvo: entrada.contatoId,
          ator_membro_id: ator,
          detalhe: { nome },
        })
        .select("id");
      if (r.error || !r.data || r.data.length !== 1) console.error("auditoria_falhou", "contato_apagado");
    } catch {
      console.error("auditoria_falhou", "contato_apagado");
    }
    return { ok: true };
  } catch (erro) {
    return falha(codigoDe(erro, "contato_nao_apagado"));
  }
}
