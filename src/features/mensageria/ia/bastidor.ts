// O raciocínio da rodada escrito para o lead ("Não há mensagem nova da Ana, então não envio nada
// agora", "Não enviei nada à lead"): na Ciranda vitrine, 29 mensagens em 21 conversas (13 a
// 15/11/2026). Hoje só mede: a resposta que parece bastidor sai como veio e vai ao log
// (respostaDeBastidor, em responder.server.ts). Nada é descartado nem recusado por ele, porque o
// mesmo texto pode ser resposta legítima (5ª a 9ª conferências do Sol, 25/11/2026). A proteção
// contra o vazamento é a causa corrigida em 17/11 (as entradas da rodada no fim do histórico) e a
// regra do prompt padrão. Puro.

// Regra (revisões do Sol, 25/11/2026): a bolha inteira tem de ser bastidor, e ao menos uma frase tem de
// apontar o lead sem dúvida, na terceira pessoa: a palavra "lead" ("do lead", "ao lead") ou o nome do
// contato desta conversa ("da Ana", com a Ana sendo o lead). "Da Jadlog", "da transportadora", "dele",
// "desde a minha última mensagem" e a decisão sem dizer de quem só acompanham uma frase assim; sozinhas,
// são conversa com o lead e saem. Na dúvida, a resposta sai: descartar uma resposta legítima deixa o
// lead sem nada, e um bastidor raro que passe só é feio.

const SEM_MENSAGEM = String.raw`(?:n[ãa]o h[áa]|nenhuma|sem)(?: nenhuma)? mensage(?:m|ns) novas?`;
const NAO_ENVIO = String.raw`n[ãa]o (?:envio|enviei|vou enviar|vou mandar|mando) (?:mais )?nada`;
const NAO_RESPONDO = String.raw`n[ãa]o (?:respondo|vou responder)`;
const DESDE_A_ULTIMA = String.raw`desde a (?:minha )?[úu]ltima (?:resposta|mensagem|pergunta|rodada)`;
const AO_LEAD = String.raw`(?:ao|à|para o|para a|pro|pra) lead`;
const AGORA = String.raw`(?:agora|por enquanto)`;
/** De quem: o lead, ele/ela, ou um nome (que só conta se for o do contato: nomeDoLead). */
const QUEM = String.raw`(?<quem>d[oa] lead|del[ae]s?|d[oa] (?<nome>\p{L}+(?: \p{L}+){0,2}?))`;

/**
 * Frases de bastidor. "lead": a frase aponta o lead sozinha (tem a palavra lead); "quem": aponta se o
 * QUEM dela apontar (quemEhOLead); "acompanha": nunca aponta, só acompanha outra que aponte.
 */
type Aponta = "lead" | "quem" | "acompanha";

const FRASES: { re: RegExp; aponta: Aponta }[] = (
  [
    // a decisão: "Não há mensagem nova da Ana, então não envio nada agora"
    {
      f: String.raw`^${SEM_MENSAGEM}(?: ${QUEM})?(?: ${DESDE_A_ULTIMA})?\s*(?:[,;]\s*)?(?:(?:e|ent[ãa]o|portanto)\s+)?(?:ent[ãa]o\s+)?(?:${NAO_ENVIO}|${NAO_RESPONDO})(?<lead> ${AO_LEAD})?(?: ${AGORA})?$`,
      aponta: "quem",
    },
    // a nota sem a decisão: "Nenhuma mensagem nova do lead desde a última resposta"
    {
      f: String.raw`^${SEM_MENSAGEM}(?: ${QUEM})?(?: desde a (?:sua |minha )?[úu]ltima (?:resposta|mensagem|pergunta|rodada))?$`,
      aponta: "quem",
    },
    { f: String.raw`^n[ãa]o enviei nada ${AO_LEAD}$`, aponta: "lead" },
    { f: String.raw`^${NAO_ENVIO} ${AO_LEAD} ${AGORA}$`, aponta: "lead" },
    {
      f: String.raw`^${NAO_ENVIO} ${AO_LEAD},? (?:pois|porque|j[áa] que) ${SEM_MENSAGEM}(?: d(?:el[ae]|[oa] lead))?$`,
      aponta: "lead",
    },
    // a Ciranda falando dela mesma na terceira pessoa ("e a última pergunta da Ciranda ainda está sem resposta")
    {
      f: String.raw`^(?:${SEM_MENSAGEM}(?: ${QUEM})?,? e )?a [úu]ltima (?:pergunta|resposta|mensagem) da Ciranda (?:ainda )?(?:est[áa]|ficou|segue|continua) sem resposta$`,
      aponta: "quem",
    },
    // o que acompanha a decisão sem dizer nada ao lead ("Aguardo a resposta dela")
    {
      f: String.raw`^(?:ent[ãa]o )?(?:${NAO_ENVIO}|${NAO_RESPONDO})(?: ${AGORA})?$`,
      aponta: "acompanha",
    },
    { f: String.raw`^nenhuma a[çc][ãa]o (?:é )?necess[áa]ria(?: agora)?$`, aponta: "acompanha" },
    {
      f: String.raw`^(?:(?:fico|sigo|vou ficar) no aguardo|(?:(?:fico|sigo|vou ficar) |vou )?aguard(?:o|ando|ar))(?: (?:d[ao] |de uma |a |o |uma |seu |sua )?(?:resposta|retorno)(?: ${QUEM})?)?$`,
      aponta: "acompanha",
    },
  ] satisfies { f: string; aponta: Aponta }[]
).map(({ f, aponta }) => ({ re: new RegExp(f, "iu"), aponta }));

/** Os nomes do lead desta conversa: o do contato e o do WhatsApp. */
export function nomesDoLead(
  contato: { nome: string | null; nome_whatsapp: string | null } | null | undefined,
): string[] {
  return [contato?.nome, contato?.nome_whatsapp].filter(
    (n): n is string => typeof n === "string" && n.trim() !== "",
  );
}

function palavras(nome: string): string[] {
  return nome
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .split(/\s+/u)
    .filter((p) => p !== "");
}

/**
 * "da Ana" é do lead só se a Ana é o lead: o nome escrito com maiúscula, começando pelo primeiro nome do
 * contato e só com palavras do nome dele ("da Ana Paula" para a Ana Paula Souza; "da Ana Transportes", não).
 */
function nomeDoLead(nome: string, nomes: readonly string[]): boolean {
  if (nome.charAt(0) === nome.charAt(0).toLocaleLowerCase("pt-BR")) return false;
  const escrito = palavras(nome);
  return nomes.some((n) => {
    const doContato = palavras(n);
    return escrito[0] === doContato[0] && escrito.every((p) => doContato.includes(p));
  });
}

type Leitura = "aponta" | "acompanha" | null;

function lerFrase(frase: string, nomes: readonly string[]): Leitura {
  for (const { re, aponta } of FRASES) {
    const m = re.exec(frase);
    if (!m) continue;
    const nome = m.groups?.["nome"];
    // um nome que não é o do lead (a transportadora, a Jadlog): é conversa com o lead
    if (nome !== undefined && !nomeDoLead(nome, nomes)) return null;
    if (aponta === "lead" || m.groups?.["lead"]) return "aponta";
    const quem = m.groups?.["quem"];
    if (aponta === "quem" && quem !== undefined && (nome !== undefined || /lead$/iu.test(quem)))
      return "aponta";
    return "acompanha";
  }
  return null;
}

const BORDA_DE_LINHA = /^\s*(?:>\s*)?(?:[-–—•*]\s+|\d{1,2}[.)]\s+)?/u;
const MARCADORES = /[*_~`]/g;

/** Tira das pontas o que não é texto (aspas, parênteses, espaço), numa varredura só. */
function aparar(frase: string): string {
  const fora = (c: string) => /[\s("“”')]/u.test(c);
  let i = 0;
  let j = frase.length;
  while (i < j && fora(frase[i]!)) i++;
  while (j > i && fora(frase[j - 1]!)) j--;
  return frase.slice(i, j);
}

/** Sem os marcadores do WhatsApp (*negrito*, _itálico_, ~riscado~, `código`, > citação) e de lista. */
function semMarcadores(texto: string): string {
  return texto
    .split("\n")
    .map((linha) => aparar(linha.replace(BORDA_DE_LINHA, "").replace(MARCADORES, "")))
    .filter((linha) => linha !== "")
    .join("\n");
}

/**
 * A bolha é o raciocínio da rodada, e não conversa com o lead? `nomes` são os do contato desta conversa
 * (nomesDoLead); sem eles, só a palavra "lead" aponta o lead.
 */
export function ehBastidor(texto: string, nomes: readonly string[] = []): boolean {
  // pergunta é conversa com o lead
  if (texto.includes("?")) return false;
  const lidas = semMarcadores(texto)
    .split(/[.!…\n]+/u)
    .map(aparar)
    .filter((f) => f !== "")
    .map((f) => lerFrase(f, nomes));
  return lidas.length > 0 && lidas.every((l) => l !== null) && lidas.includes("aponta");
}
