// O filtro de dado pessoal do texto do Contexto, antes de ele ir ao modelo da Ciranda consultora e à
// expansão das referências (spec, seção 7). E-mail vira [e-mail], telefone vira
// [telefone] e CPF vira [CPF]. O resto do texto da empresa fica: o preço, o horário, o CNPJ, o CEP,
// o endereço e os nomes de produto. Puro.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// CNPJ e CEP são da empresa: guardados antes e devolvidos depois, para o telefone não os comer
const CNPJ = /\b\d{2}\.?\d{3}\.?\d{3}\/\d{4}-?\d{2}\b/g;
const CEP = /\b\d{5}-\d{3}\b/g;
const CPF_FORMATADO = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;
// 11 algarismos seguidos: com DDD e o 9 do celular é telefone; senão, CPF
const ONZE = /(?<![\d])\d{11}(?![\d])/g;
// telefone: com ou sem +55, DDD (com ou sem parênteses), o 9 e 8 algarismos, com traço, ponto ou
// espaço entre os grupos
const TELEFONE =
  /(?<![\d])(?:\+?\s?55[\s.-]?)?(?:\(?\d{2}\)?[\s.-]?)?(?:9[\s.-]?)?\d{4}[\s.-]?\d{4}(?![\d])/g;

export function filtrarPessoal(texto: string): string {
  const guardados: string[] = [];
  const guardar = (m: string) => {
    guardados.push(m);
    return `\u0000${guardados.length - 1}\u0000`;
  };
  let t = texto.replace(EMAIL, "[e-mail]");
  t = t.replace(CNPJ, guardar).replace(CEP, guardar);
  t = t.replace(CPF_FORMATADO, "[CPF]");
  t = t.replace(ONZE, (m) => (/^\d{2}9\d{8}$/.test(m) ? "[telefone]" : "[CPF]"));
  t = t.replace(TELEFONE, "[telefone]");
  // eslint-disable-next-line no-control-regex
  return t.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => guardados[Number(i)] ?? "");
}
