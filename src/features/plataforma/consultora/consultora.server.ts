// A lógica da Ciranda consultora (spec, seção 6): a pergunta livre do painel "Fale
// com a Ciranda", respondida com a chave do cérebro do cliente e o modelo mais barato do provedor, com
// ferramentas só de leitura no login da pessoa. A ordem:
//   1. o login e o membro ativo (admin ou atendente); sem membro, sem_acesso;
//   2. a chave de resposta; sem chave utilizável, devolve sem reservar nada;
//   3. a reserva no teto do dia (consultora_reservar), ANTES do provedor; recusa = sem provedor;
//   4. o provedor (até 4 passos, o último sem ferramentas; orçamento de resultados; 40 s);
//   5. num finally, o registro do custo (consultora_registrar), com as chamadas que aconteceram;
//   6. a conferência das referências: só sai o número que o servidor escreve.
// Nunca lança: toda falha vira { ok: false, erro } com código fixo. O log leva só códigos.
// A pergunta segue até o registro mesmo se a aba fechar (waitUntil, lib/segundo-plano.ts): na
// Cloudflare, a desconexão do navegador cancela o que não está no waitUntil, e a reserva ficava
// 'reservada', sem o custo da chamada que o provedor já tinha feito.
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateText, isStepCount, wrapLanguageModel, type ModelMessage } from "ai";

import type { Database, Json } from "@/integrations/supabase/types";
import { emSegundoPlano } from "@/lib/segundo-plano";

import type { PapelMembro } from "../exemplo/tipos";
import { ateOPrazo, criarFerramentas, novoRegistro } from "./ferramentas.server";
import {
  historicoParaModelo,
  instrucoesDaConsultora,
  MAX_PERGUNTA,
  mensagemDaPergunta,
} from "./instrucoes";
import { ehRecusaDoModelo, escolherModelo, limiteDeSaida, opcoesDaConsultora } from "./modelo";
import { conferirResposta, FRASE_SEGURA } from "./referencias";
import { usoDoModelo } from "./uso";
import { telasDaResposta } from "./telas";
import type { PassoUsado } from "./custo.server";
import type {
  EntradaPerguntar,
  ErroConsultora,
  ResultadoEstado,
  ResultadoPerguntar,
} from "./tipos";

type Cliente = SupabaseClient<Database>;
export type ContextoConsultora = { supabase: Cliente; userId: string };

/** O prazo da pergunta inteira (os passos e as ferramentas). */
export const PRAZO_MS = 40_000;
/** Os passos do modelo; o último é sempre sem ferramentas. */
export const MAX_PASSOS = 4;
/**
 * Depois do prazo, quanto o registro espera a chamada ao modelo que ainda está no ar terminar (ou largar
 * com o aborto): o custo dela entra no registro, que só fecha depois.
 */
export const GRACA_MS = 5_000;
/** O prazo próprio do registro do custo no banco (o `finally` não espera o banco para sempre). */
export const PRAZO_BANCO_MS = 5_000;

function log(codigo: string) {
  console.warn(`[consultora] ${codigo}`);
}

async function membroAtivo(
  ctx: ContextoConsultora,
): Promise<{ id: string; papel: PapelMembro } | null> {
  const r = await ctx.supabase
    .from("membros")
    .select("id, papel")
    .eq("user_id", ctx.userId)
    .eq("ativo", true)
    .maybeSingle();
  if (r.error || !r.data) return null;
  return { id: r.data.id, papel: r.data.papel === "admin" ? "admin" : "atendente" };
}

async function clienteAdmin(): Promise<Cliente> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

const numOuNulo = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const textoOuNulo = (v: unknown) => (typeof v === "string" ? v : null);

/**
 * O que o atendente não vê (seção 3 da spec, as mesmas regras do Dashboard): a falta de chave, a chave
 * recusada e a falta de crédito viram um código só, "ia_indisponivel". Neutralizado aqui, no servidor:
 * a tela não recebe o motivo que o papel não pode ler.
 */
export function erroDoPapel(erro: ErroConsultora, papel: PapelMembro): ErroConsultora {
  if (papel === "admin") return erro;
  return erro === "sem_ia" || erro === "chave_fora_de_uso" || erro === "sem_credito"
    ? "ia_indisponivel"
    : erro;
}

type OpcoesPerguntar = { prazoMs?: number; gracaMs?: number; prazoBancoMs?: number };

/**
 * A pergunta livre: só leitura, com o login da pessoa (seção 6). O trabalho inteiro fica no waitUntil
 * da requisição: fechar a aba não corta o provedor nem o registro (o custo e o fecho da reserva).
 */
export function perguntarConsultoraLogica(
  ctx: ContextoConsultora,
  e: EntradaPerguntar,
  opcoes: OpcoesPerguntar = {},
): Promise<ResultadoPerguntar> {
  const trabalho = perguntar(ctx, e, opcoes);
  emSegundoPlano(trabalho);
  return trabalho;
}

async function perguntar(
  ctx: ContextoConsultora,
  e: EntradaPerguntar,
  opcoes: OpcoesPerguntar,
): Promise<ResultadoPerguntar> {
  const geracao = e.geracao;
  const falha = (
    erro: ErroConsultora,
    extra: Partial<Extract<ResultadoPerguntar, { ok: false }>> = {},
  ): ResultadoPerguntar => ({
    ok: false,
    erro,
    geracao,
    ...extra,
  });
  const pergunta = e.pergunta.trim();
  if (!pergunta || pergunta.length > MAX_PERGUNTA) return falha("pergunta_invalida");
  try {
    // 1. quem pergunta
    const membro = await membroAtivo(ctx);
    if (!membro) return falha("sem_acesso");
    // daqui em diante, o código do erro já sai neutralizado pelo papel
    const falhaDoPapel: typeof falha = (erro, extra) =>
      falha(erroDoPapel(erro, membro.papel), extra);

    // 2. a chave do cérebro
    const { lerChaveUtilizavel } = await import("@/features/mensageria/ia/chaves.server");
    const lida = await lerChaveUtilizavel("resposta");
    if (!lida.ok)
      return falhaDoPapel(
        lida.motivo === "sem_chave"
          ? "sem_ia"
          : lida.motivo === "chave_fora_de_uso"
            ? "chave_fora_de_uso"
            : "ia_indisponivel",
      );
    const chave = lida.chave;
    if (
      chave.provedor !== "anthropic" &&
      chave.provedor !== "openai" &&
      chave.provedor !== "openrouter"
    )
      return falhaDoPapel("sem_ia");

    // 3. a reserva, antes do provedor
    const admin = await clienteAdmin();
    const reserva = await admin.rpc("consultora_reservar", { p_membro: membro.id });
    if (reserva.error) {
      log("reserva_falhou");
      return /sem_acesso/.test(reserva.error.message ?? "") ? falha("sem_acesso") : falha("falha");
    }
    const r = obj(reserva.data);
    if (r["ok"] !== true) {
      if (r["motivo"] === "teto")
        return falha("teto", { voltaEm: textoOuNulo(r["voltaEm"]), restantes: 0 });
      if (r["motivo"] === "ocupada") return falha("ocupada");
      return falha("falha");
    }
    const idPergunta = String(r["pergunta"]);
    const restantes = numOuNulo(r["restantes"]);

    // 4. o provedor
    const registro = novoRegistro();
    const agora = new Date();
    const ferramentas = criarFerramentas(
      { cliente: ctx.supabase, papel: membro.papel, agora },
      registro,
    );
    const messages: ModelMessage[] = [
      ...historicoParaModelo(e.historico),
      { role: "user", content: mensagemDaPergunta(pergunta, agora) },
    ];
    const { criarModelo, opcoesDoProvedor } =
      await import("@/features/mensageria/ia/modelo.server");
    const passos: PassoUsado[] = [];
    const prazo = AbortSignal.timeout(opcoes.prazoMs ?? PRAZO_MS);
    const escolha = escolherModelo(chave.provedor, chave.modelo);
    let texto: string | null = null;
    let erroFinal: ErroConsultora | null = null;

    // O custo de cada chamada ao modelo, exatamente uma vez: guardado no instante em que o provedor
    // responde (antes das ferramentas e de qualquer outra coisa do AI SDK). Depois do prazo, nenhuma
    // chamada nova começa; o registro espera a que está no ar (até GRACA_MS) e só então fecha. O que
    // chegar depois do fechamento (um provedor que ignora o aborto por mais que a graça) não entra
    // escondido: vai para o log com código.
    let fechado = false;
    let noAr = 0;
    let avisarParada: (() => void) | null = null;
    const vigiado = (modelo: string) =>
      wrapLanguageModel({
        model: criarModelo({ ...chave, modelo }) as Parameters<
          typeof wrapLanguageModel
        >[0]["model"],
        middleware: {
          specificationVersion: "v4",
          wrapGenerate: async ({ doGenerate }) => {
            if (fechado || prazo.aborted) throw new Error("prazo");
            noAr += 1;
            try {
              const r = await doGenerate();
              // o limite de saída acabou (na OpenAI, o raciocínio conta nele): o texto vem cortado ou
              // vazio, e a resposta cai na frase segura. O código no log mostra quando acontece
              if (r.finishReason?.unified === "length") log("saida_cortada");
              const passo = {
                modelo,
                passo: {
                  usage: usoDoModelo(r.usage),
                  providerMetadata: r.providerMetadata,
                  response: { id: r.response?.id, headers: r.response?.headers },
                },
              };
              if (fechado) log("custo_depois_do_registro");
              else passos.push(passo);
              return r;
            } finally {
              noAr -= 1;
              if (noAr === 0) avisarParada?.();
            }
          },
        },
      });

    const tentar = async (modelo: string) => {
      // até o prazo, mesmo que uma ferramenta não largue: a pergunta não fica presa
      const resposta = await ateOPrazo(
        generateText({
          model: vigiado(modelo),
          instructions: instrucoesDaConsultora(membro.papel),
          messages,
          tools: ferramentas,
          // o último passo, e o que vem depois de o orçamento acabar, é sempre sem ferramentas
          prepareStep: ({ stepNumber }) =>
            stepNumber >= MAX_PASSOS - 1 || registro.esgotado ? { activeTools: [] } : undefined,
          stopWhen: [isStepCount(MAX_PASSOS)],
          toolCallConcurrency: 1,
          maxOutputTokens: limiteDeSaida(chave.provedor),
          maxRetries: 0,
          abortSignal: prazo,
          providerOptions: opcoesDaConsultora(chave.provedor, opcoesDoProvedor(chave.provedor)),
        }),
        prazo,
        "geracao",
      );
      return resposta.text;
    };

    try {
      try {
        texto = await tentar(escolha.modelo);
      } catch (erro) {
        // o provedor recusou o modelo barato antes de responder: uma vez, com o do cérebro
        if (!escolha.doCerebro && passos.length === 0 && !prazo.aborted && ehRecusaDoModelo(erro)) {
          log("modelo_recusado");
          texto = await tentar(chave.modelo);
        } else {
          throw erro;
        }
      }
    } catch (erro) {
      if (prazo.aborted) erroFinal = "demorou";
      else {
        const { classificarErroIA } = await import("@/features/mensageria/ia/erros");
        const classe = classificarErroIA(erro, chave.provedor);
        erroFinal =
          classe.motivo === "chave_invalida"
            ? "chave_fora_de_uso"
            : classe.motivo === "sem_credito"
              ? "sem_credito"
              : "ia_indisponivel";
        log(`provedor_${classe.codigo}`);
      }
    } finally {
      // 5. o custo real, sempre (até a pergunta que falhou pode ter custado). Primeiro, a chamada ao
      // modelo que ainda está no ar termina (o aborto do prazo a derruba; até GRACA_MS); depois o
      // registro fecha, e nada mais entra
      if (noAr > 0) {
        await new Promise<void>((ok) => {
          const t = setTimeout(ok, opcoes.gracaMs ?? GRACA_MS);
          avisarParada = () => {
            clearTimeout(t);
            ok();
          };
        });
        if (noAr > 0) log("registro_sem_esperar_o_modelo");
      }
      fechado = true;
      const fechados = [...passos];
      try {
        // o banco também tem prazo: a resposta não fica presa no registro
        await ateOPrazo(
          (async () => {
            const { linhasDeCusto } = await import("./custo.server");
            const linhas = await linhasDeCusto(chave.provedor, fechados);
            // "respondida" pede ao menos uma chamada (o banco confere); sem passo, é "falhou"
            const respondida = texto !== null && erroFinal === null && linhas.length > 0;
            const reg = await admin.rpc("consultora_registrar", {
              p_pergunta: idPergunta,
              p_resultado: respondida ? "respondida" : "falhou",
              p_chamadas: linhas as Json,
            });
            if (reg.error) log("registro_falhou");
          })(),
          AbortSignal.timeout(opcoes.prazoBancoMs ?? PRAZO_BANCO_MS),
          "registro",
        );
      } catch (erro) {
        log(
          erro instanceof Error && erro.message === "prazo"
            ? "registro_demorou"
            : "registro_falhou",
        );
      }
    }
    if (erroFinal || texto === null)
      return falhaDoPapel(erroFinal ?? "ia_indisponivel", { restantes });

    // 6. a conferência das referências
    const conferida = conferirResposta(texto, registro.chamadas);
    const telas = telasDaResposta(conferida.telas, registro.usadas, membro.papel);
    if (!conferida.ok) {
      log(`resposta_reprovada_${conferida.motivo}`);
      return { ok: true, texto: FRASE_SEGURA, telas, conferida: false, restantes, geracao };
    }
    return { ok: true, texto: conferida.texto, telas, conferida: true, restantes, geracao };
  } catch {
    log("falha");
    return falha("falha");
  }
}

/** Se a consultora atende esta pessoa agora, e quantas perguntas restam (o painel pergunta ao abrir). */
export async function estadoConsultoraLogica(ctx: ContextoConsultora): Promise<ResultadoEstado> {
  try {
    const membro = await membroAtivo(ctx);
    if (!membro) return { ok: false, erro: "sem_acesso" };
    const { lerChaveUtilizavel } = await import("@/features/mensageria/ia/chaves.server");
    const lida = await lerChaveUtilizavel("resposta");
    if (!lida.ok) {
      // o atendente não lê o motivo da chave (seção 3): só que a conversa por texto está indisponível
      const motivo =
        membro.papel !== "admin"
          ? "indisponivel"
          : lida.motivo === "sem_chave"
            ? "sem_ia"
            : "chave_fora_de_uso";
      return { ok: true, disponivel: false, motivo, restantes: null };
    }
    const admin = await clienteAdmin();
    const uso = await admin.rpc("consultora_uso", { p_membro: membro.id });
    if (uso.error) return { ok: false, erro: "falha" };
    const restantes = numOuNulo(obj(uso.data)["restantes"]);
    if (restantes !== null && restantes <= 0)
      return { ok: true, disponivel: false, motivo: "teto", restantes: 0 };
    return { ok: true, disponivel: true, motivo: null, restantes };
  } catch {
    return { ok: false, erro: "falha" };
  }
}
