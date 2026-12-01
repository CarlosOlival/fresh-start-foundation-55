// A tabela de paridade do número digitado na tela: a mesma lista de casos vale para o
// normalizarNumero do app (src/features/servidor/numero-whatsapp.ts) e para a
// numero_teste_normalizar do banco (nina_modo_teste_funcoes, spec). O teste
// modo-teste.test.ts confere as duas contra o esperado.

/** [o que a pessoa digita, o número só com dígitos (com o código do país) ou null]. */
export const CASOS_NUMERO: readonly (readonly [string, string | null])[] = [
  ["(11) 98765-4321", "5511987654321"],
  ["11 8765-4321", "551187654321"],
  ["011 98765-4321", "5511987654321"],
  ["00 11 98765-4321", "5511987654321"],
  ["5511987654321", "5511987654321"],
  ["+55 11 98765-4321", "5511987654321"],
  ["+55 11 98765-4321 ", "5511987654321"],
  ["\t11 98765-4321\n", "5511987654321"],
  ["+1 (415) 555-0100", "14155550100"],
  ["+351 912 345 678", "351912345678"],
  // com "+", qualquer código de país de 8 a 15 dígitos (o zero da frente também: quem inclui na
  // lista recusa depois, pelo check)
  ["+0 123 4567 89", "0123456789"],
  // sem "+", 11 dígitos ganham o 55 e viram um número brasileiro inválido
  ["14155550100", null],
  ["+55 01 98765-4321", null],
  ["12345", null],
  ["+1234567", null],
  ["+", null],
  ["abc", null],
  ["11 98765-4321 ramal 2", null],
  ["", null],
  ["   ", null],
  // as marcas invisíveis de direção e o BOM saem
  ["\u200e+55 11 98765-4321\u200f", "5511987654321"],
  ["\u202a11 98765-4321\u202c", "5511987654321"],
  ["\u2066(11) 98765-4321\u2069", "5511987654321"],
  ["\ufeff11 98765-4321", "5511987654321"],
  // os traços Unicode contam como hífen
  ["11 98765\u20114321", "5511987654321"],
  ["11 98765\u20144321", "5511987654321"],
  ["11 98765\u22124321", "5511987654321"],
  // os espaços Unicode do \s do JS contam como espaço
  ["11\u00a098765-4321", "5511987654321"],
  ["11\u200998765-4321", "5511987654321"],
  ["+55\u202f11\u300098765-4321", "5511987654321"],
  // o espaço de largura zero e os dígitos largos não são dígito nem espaço
  ["11\u200b98765-4321", null],
  ["\uff11\uff11 98765-4321", null],
];
