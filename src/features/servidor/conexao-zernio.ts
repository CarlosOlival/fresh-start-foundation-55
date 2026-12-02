// Validação da conexão da Zernio (a parte da Zernio do validarConexaoLogica, em conexao.ts). Fica
// num módulo só do site: conexao.ts entra nos pacotes da edge (a Meta e a Evolution importam de
// lá), e o texto deste código mudaria os nomes curtos que o minificador escolhe neles.
//
// Um GET só: https://zernio.com/api/v1/accounts?platform=whatsapp com Authorization: Bearer
// <chave> (chamar zernio.com direto, sem o domínio antigo). A resposta é { accounts: [...] }, sem
// paginação; o id da conta é o _id (não há accountId), e a lista traz também as contas
// desconectadas. O salvar grava a conta que esta validação conferiu (o idExterno), nunca outra.

import {
  comum,
  falha,
  type CamposZernio,
  type ContaZernio,
  type Requisicao,
  type ResultadoConexao,
} from "./conexao";
import {
  blindar,
  curto,
  ler,
  lerTexto,
  pedir,
  type OpcoesValidacao,
  type Prazo,
  type RespostaHttp,
} from "./http";

const ZERNIO_BASE = "https://zernio.com/api/v1";

export function requisicaoZernio(c: CamposZernio): Requisicao {
  return {
    url: `${ZERNIO_BASE}/accounts?platform=whatsapp`,
    init: { method: "GET", headers: { Authorization: `Bearer ${c.apiKey}` } },
  };
}

const zernioMsg = {
  chaveVazia: () => falha("credencial_invalida", "Cole a chave de API da Zernio.", "apiKey"),
  chaveRecusada: () =>
    falha(
      "credencial_invalida",
      "A Zernio não reconheceu a chave. Confira se você copiou a chave inteira, sem espaço no começo ou no fim, e se ela ainda está ativa no painel da Zernio.",
      "apiKey",
    ),
  chaveRestrita: () =>
    falha(
      "credencial_invalida",
      "A chave da Zernio existe, mas não tem acesso às contas. Use uma chave com acesso às contas conectadas ou crie uma nova no painel.",
      "apiKey",
    ),
  semNumero: () =>
    falha(
      "nao_encontrado",
      "A chave funciona, mas não há nenhum número de WhatsApp conectado nessa conta da Zernio. Conecte o número no painel da Zernio e tente de novo.",
    ),
  // a conta escolhida (ou a da conexão salva, na chave nova) não está na lista desta chave: o conserto
  // é outra chave
  naoEnxerga: () =>
    falha(
      "nao_encontrado",
      "Essa chave da Zernio não enxerga o número escolhido. Confira se a chave é da mesma conta da Zernio desse número.",
      "apiKey",
    ),
  // "instancia_desconectada": a Configuração grava a conexão como desconectada, como o webhook
  // account.disconnected da Zernio
  desconectada: (rotulo: string) =>
    falha(
      "instancia_desconectada",
      `O número ${rotulo} está desconectado na Zernio. Reconecte no painel da Zernio e tente de novo.`,
    ),
  todasDesconectadas: () =>
    falha(
      "instancia_desconectada",
      "Os números de WhatsApp dessa chave estão desconectados na Zernio. Reconecte no painel da Zernio e tente de novo.",
    ),
  escolher: (contas: ContaZernio[]): ResultadoConexao => ({
    ok: false,
    erro: "escolher_conta",
    mensagem: `Essa chave tem ${contas.length} números de WhatsApp. Escolha qual a Ciranda vai atender.`,
    contas,
  }),
};

function listaDeContas(corpo: unknown): unknown[] {
  if (Array.isArray(corpo)) return corpo;
  for (const chave of ["accounts", "data"]) {
    const v = ler(corpo, chave);
    if (Array.isArray(v)) return v;
    const dentro = ler(v, "accounts");
    if (Array.isArray(dentro)) return dentro;
  }
  return [];
}

function ehWhatsApp(conta: unknown): boolean {
  const plataforma =
    lerTexto(conta, "platform") ?? lerTexto(conta, "type") ?? lerTexto(conta, "channel");
  return plataforma === undefined || /whatsapp/i.test(plataforma);
}

/** O primeiro texto não vazio entre os caminhos, sem os espaços das pontas. */
function primeiroTexto(
  valor: unknown,
  caminhos: readonly (readonly string[])[],
): string | undefined {
  for (const caminho of caminhos) {
    const t = lerTexto(valor, ...caminho)?.trim();
    if (t) return t;
  }
  return undefined;
}

type ContaLida = ContaZernio & { conectada: boolean };

/**
 * Uma conta da lista como a Ciranda usa: o id (o _id), o rótulo (o telefone, senão o nome), o nome (só
 * quando diz algo além do rótulo) e se está conectada. null = sem id.
 */
function lerContaZernio(conta: unknown): ContaLida | null {
  const id = primeiroTexto(conta, [["_id"], ["accountId"], ["id"]]);
  if (!id) return null;
  // no WhatsApp, o username é o próprio telefone ("+55 47 9999-0000")
  const telefone = primeiroTexto(conta, [
    ["metadata", "displayPhoneNumber"],
    ["username"],
    ["phoneNumber"],
    ["displayPhoneNumber"],
    ["metadata", "phoneNumber"],
  ]);
  const nomeLido = primeiroTexto(conta, [["displayName"], ["metadata", "verifiedName"]]);
  const nome = nomeLido ? curto(nomeLido, 40) : undefined;
  const rotulo = telefone
    ? /^\d/.test(telefone)
      ? `+${curto(telefone, 30)}`
      : curto(telefone, 30)
    : (nome ?? `Conta ${curto(id, 24)}`);
  const conectada =
    ler(conta, "isActive") !== false &&
    ler(conta, "enabled") !== false &&
    ler(conta, "needsReconnection") !== true &&
    !ler(conta, "intentionalDisconnectAt");
  return { id, rotulo, ...(nome && nome !== rotulo ? { nome } : {}), conectada };
}

function okZernio(conta: ContaLida): ResultadoConexao {
  return { ok: true, rotulo: conta.rotulo, idExterno: conta.id };
}

export function mapearZernio(r: RespostaHttp, c: CamposZernio): ResultadoConexao {
  const { status, corpo } = r;
  if (status >= 200 && status < 300) {
    const contas = listaDeContas(corpo)
      .filter(ehWhatsApp)
      .map(lerContaZernio)
      .filter((x): x is ContaLida => x !== null);
    // a conta já escolhida (na lista, ou a da conexão salva na chave nova): ela, nunca outra
    if (c.accountId) {
      const conta = contas.find((x) => x.id === c.accountId);
      if (!conta) return zernioMsg.naoEnxerga();
      return conta.conectada ? okZernio(conta) : zernioMsg.desconectada(conta.rotulo);
    }
    // sem escolha: a única conectada vale sozinha; com mais de uma, a pessoa escolhe
    const conectadas = contas.filter((x) => x.conectada);
    if (conectadas.length === 1) return okZernio(conectadas[0]!);
    if (conectadas.length > 1) {
      return zernioMsg.escolher(
        conectadas.map((x) => ({
          id: x.id,
          rotulo: x.rotulo,
          ...(x.nome ? { nome: x.nome } : {}),
        })),
      );
    }
    if (contas.length === 1) return zernioMsg.desconectada(contas[0]!.rotulo);
    return contas.length > 1 ? zernioMsg.todasDesconectadas() : zernioMsg.semNumero();
  }
  if (status === 401) return zernioMsg.chaveRecusada();
  if (status === 403) return zernioMsg.chaveRestrita();
  if (status === 404) return zernioMsg.semNumero();
  if (status === 429) return comum.muitasChamadas("zernio");
  return comum.fora("zernio");
}

/** Chamada só pelo validarConexaoLogica, que cuida do prazo, das falhas de rede e da blindagem dos textos de fora. */
export async function validarZernio(
  campos: Record<string, string>,
  o: OpcoesValidacao | undefined,
  prazo: Prazo,
): Promise<ResultadoConexao> {
  const c: CamposZernio = { apiKey: (campos["apiKey"] ?? "").trim() };
  const accountId = (campos["accountId"] ?? "").trim();
  if (accountId) c.accountId = accountId;
  if (!c.apiKey) return zernioMsg.chaveVazia();
  const req = requisicaoZernio(c);
  const r = mapearZernio(await pedir(o, prazo, req.url, req.init, [c.apiKey]), c);
  // os rótulos e os nomes da lista vêm do provedor: a blindagem do validarConexaoLogica só olha os
  // textos do primeiro nível
  return !r.ok && r.erro === "escolher_conta"
    ? { ...r, contas: r.contas.map((conta) => blindar(conta, [c.apiKey])) }
    : r;
}
