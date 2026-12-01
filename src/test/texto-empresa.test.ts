import { describe, expect, it } from "vitest";

import { nomeDaEmpresa } from "@/features/plataforma/texto";

const nome = (empresa_oferta: string) => nomeDaEmpresa({ empresa_oferta });

// O nome da empresa no Preparo e no topo da plataforma sai da 1ª resposta do roteiro. O teste de
// ponta a ponta de 30/11/2026 mostrou "Somos a Padaria Pão Quente" no lugar do nome.
describe("o nome da empresa, da 1ª resposta do roteiro", () => {
  it("tira a apresentação do começo (o verbo, com ou sem artigo)", () => {
    expect(nome("Somos a Padaria Pão Quente, padaria artesanal em Campinas")).toBe("Padaria Pão Quente");
    expect(nome("Nós somos o Studio Bela Forma. Pilates e funcional")).toBe("Studio Bela Forma");
    expect(nome("somos a Casa Verde Solar, energia solar")).toBe("Casa Verde Solar");
    expect(nome("A gente é a Ótica Visão, óculos e lentes")).toBe("Ótica Visão");
    expect(nome("Aqui é a Imobiliária Horizonte. Venda e aluguel")).toBe("Imobiliária Horizonte");
    expect(nome("Nossa empresa se chama Bolo da Vó, bolos caseiros")).toBe("Bolo da Vó");
    expect(nome("A empresa é a Clínica Sorriso: odontologia")).toBe("Clínica Sorriso");
    expect(nome("Somos uma agência de turismo, a Viaje Bem")).toBe("agência de turismo");
  });

  it("a revisão: a marca que começa com o verbo sem artigo, a conjunção 'e' e o artigo depois de 'se chama' ficam", () => {
    expect(nome("Somos Educação, cursos livres")).toBe("Somos Educação");
    expect(nome("Aqui e Agora Produções, vídeos para empresas")).toBe("Aqui e Agora Produções");
    expect(nome("Nossa empresa se chama O Boticário da Esquina, perfumaria")).toBe("O Boticário da Esquina");
    expect(nome("Se chama A Casa do Pão. Padaria")).toBe("A Casa do Pão");
    expect(nome("O nome é A Ótica do Centro, óculos")).toBe("A Ótica do Centro");
    expect(nome("SOMOS A PADARIA PÃO QUENTE, padaria")).toBe("PADARIA PÃO QUENTE");
    // uma regra só por resposta (a 2ª revisão): a marca que começa com "Me Chamo" fica inteira
    expect(nome("Somos a Me Chamo Maria, moda feminina")).toBe("Me Chamo Maria");
  });

  it("o nome que começa com artigo, sem o verbo, fica como está", () => {
    expect(nome("A Casa do Pão, padaria de bairro")).toBe("A Casa do Pão");
    expect(nome("O Boticário da Esquina. Perfumaria")).toBe("O Boticário da Esquina");
    expect(nome("Casa Verde Solar. Energia solar para casas")).toBe("Casa Verde Solar");
  });

  it("sem nome depois da apresentação, ou trecho longo, não mostra empresa", () => {
    expect(nome("Somos a")).toBeNull();
    expect(nome("")).toBeNull();
    expect(nome("Somos uma empresa que vende produtos naturais e orgânicos para todo o Brasil desde 2010")).toBeNull();
  });
});
