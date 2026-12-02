import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Banco falso em memória: imita o que o servidor usa do supabase-js (select, insert, update,
// eq, maybeSingle) e as regras do banco que importam aqui: o gatilho que zera os segredos ao
// desativar, o índice único de "ativa" e a checagem do formato da cifra.
const falso = vi.hoisted(() => {
  type Linha = Record<string, unknown>;
  const REGEX = /^v[0-9]+:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$/;
  const estado = {
    tabelas: {} as Record<string, Linha[]>,
    escritas: [] as { tabela: string; op: "insert" | "update"; payload: unknown }[],
    /** "tabela.op" que devolve 0 linhas, para testar a falha calada do PostgREST */
    zeroLinhas: new Set<string>(),
    /** o update de conexoes com este "ativa" devolve 0 linhas (só o passo 2 ou só o 3 do Trocar) */
    zeroLinhasAtiva: null as boolean | null,
    /** roda depois de cada leitura (outra escrita no meio de quem leu) */
    depoisDeLer: null as null | ((tabela: string) => void),
  };

  function formatoOk(tabela: string, l: Linha): boolean {
    if (tabela === "conexoes" && l["segredos"] !== undefined) {
      const s = l["segredos"] as Record<string, unknown>;
      return Object.values(s).every((v) => typeof v === "string" && REGEX.test(v));
    }
    if (tabela === "ia_chaves" && typeof l["chave_cifrada"] === "string") {
      return REGEX.test(l["chave_cifrada"]);
    }
    return true;
  }

  function consulta(tabela: string) {
    let op: "select" | "insert" | "update" = "select";
    let payload: Linha = {};
    let unico = false;
    const filtros: [string, unknown][] = [];
    const linhas = (estado.tabelas[tabela] ??= []);
    const casa = (l: Linha) => filtros.every(([c, v]) => l[c] === v);

    function executar(): { data: unknown; error: unknown } {
      if (op !== "select") {
        estado.escritas.push({ tabela, op, payload: structuredClone(payload) });
        if (estado.zeroLinhas.has(`${tabela}.${op}`)) return { data: [], error: null };
        if (
          tabela === "conexoes" &&
          op === "update" &&
          payload["ativa"] === estado.zeroLinhasAtiva
        ) {
          return { data: [], error: null };
        }
        if (!formatoOk(tabela, payload)) return { data: null, error: { code: "23514" } };
      }
      if (op === "insert") {
        const nova: Linha = { segredos: {}, parametros: {}, ...payload };
        if (tabela === "auditoria") nova["id"] = linhas.length + 1;
        if (tabela === "conexoes") {
          // unique (gateway, id_externo) da base 0000
          const repetida = linhas.some(
            (l) => l["gateway"] === nova["gateway"] && l["id_externo"] === nova["id_externo"],
          );
          if (repetida) return { data: null, error: { code: "23505" } };
          nova["oficial"] = ["meta", "zernio"].includes(String(nova["gateway"]));
          if (nova["ativa"] && linhas.some((l) => l["ativa"])) {
            return { data: null, error: { code: "23505" } };
          }
        }
        linhas.push(nova);
        return { data: [{ id: nova["id"] }], error: null };
      }
      if (op === "update") {
        const alvo = linhas.filter(casa);
        for (const l of alvo) {
          const antesAtiva = l["ativa"] === true;
          Object.assign(l, payload);
          // gatilho conexoes_desativar
          if (tabela === "conexoes" && antesAtiva && l["ativa"] === false) l["segredos"] = {};
        }
        if (tabela === "conexoes" && linhas.filter((l) => l["ativa"]).length > 1) {
          return { data: null, error: { code: "23505" } };
        }
        return { data: alvo.map((l) => ({ id: l["id"] })), error: null };
      }
      const achadas = linhas.filter(casa).map((l) => structuredClone(l));
      estado.depoisDeLer?.(tabela);
      if (unico) {
        if (achadas.length > 1) return { data: null, error: { code: "PGRST116" } };
        return { data: achadas[0] ?? null, error: null };
      }
      return { data: achadas, error: null };
    }

    const q = {
      select: () => q,
      insert: (p: Linha) => {
        op = "insert";
        payload = p;
        return q;
      },
      update: (p: Linha) => {
        op = "update";
        payload = p;
        return q;
      },
      eq: (c: string, v: unknown) => {
        filtros.push([c, v]);
        return q;
      },
      maybeSingle: () => {
        unico = true;
        return q;
      },
      then: (ok: (r: unknown) => unknown, falha?: (e: unknown) => unknown) =>
        Promise.resolve().then(executar).then(ok, falha),
    };
    return q;
  }

  return { estado, supabaseAdmin: { from: (t: string) => consulta(t) } };
});

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: falso.supabaseAdmin }));

// O desligarWebhook falso da Evolution e da Zernio; a Meta e a Z-API não têm (decisão 10 das lacunas).
const desligarWebhook = vi.hoisted(() => vi.fn());
vi.mock("../gateways", async (original) => {
  const real = await original<typeof import("../gateways")>();
  return {
    ...real,
    adaptadorDe: (g: string) => {
      const a = real.adaptadorDe(g);
      if (!a) return null;
      const comDesligar = g === "evolution" || g === "zernio";
      return { ...a, desligarWebhook: comDesligar ? desligarWebhook : undefined };
    },
  };
});

// A fila da conexão que sai (decisão 16 das lacunas): o falso guarda, a cada chamada, quem estava
// ativo naquela hora, para conferir que roda entre o desativar da anterior e o ativar da nova.
const pararFila = vi.hoisted(() => ({
  fn: vi.fn<(id: string) => Promise<string[]>>(),
  ativasNaHora: [] as string[][],
}));
vi.mock("./parar-fila.server", () => ({ pararFilaDaConexao: pararFila.fn }));

import { adaptadorEvolution } from "../gateways/evolution";
import {
  carregarConexao,
  confirmarGerados,
  conexaoAtiva,
  gravarChaveIA,
  gravarConexao,
  lerChaveIA,
} from "./conexoes.server";
import { aadConexao, cifrar } from "./cifra";
import { ErroGateway } from "./tipos";

const CHAVE_SERVICO = "chave-de-servico-falsa-para-teste-conexoes";
const MEMBRO = "9d1c7a20-0000-4000-8000-000000000001";
const SEGREDOS = {
  token: "EAAG-token-meta-em-texto-puro-QWERTY",
  appSecret: "app-secret-em-texto-puro-ASDFGH",
  verifyToken: "verify-token-gerado-ZXCVBN",
};

let antes: string | undefined;

beforeEach(() => {
  antes = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  process.env["SUPABASE_SERVICE_ROLE_KEY"] = CHAVE_SERVICO;
  falso.estado.tabelas = {};
  falso.estado.escritas = [];
  falso.estado.zeroLinhas.clear();
  falso.estado.zeroLinhasAtiva = null;
  desligarWebhook.mockReset().mockResolvedValue(undefined);
  pararFila.ativasNaHora = [];
  pararFila.fn.mockReset().mockImplementation(async () => {
    const linhas = falso.estado.tabelas["conexoes"] ?? [];
    pararFila.ativasNaHora.push(linhas.filter((l) => l["ativa"]).map((l) => String(l["id"])));
    return [];
  });
});

afterEach(() => {
  if (antes === undefined) delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
  else process.env["SUPABASE_SERVICE_ROLE_KEY"] = antes;
});

function novaMeta(idExterno = "1234567890", segredos: Record<string, string> = SEGREDOS) {
  return {
    gateway: "meta" as const,
    nome: "+55 11 99999-0000",
    id_externo: idExterno,
    parametros: { wabaId: "555" },
    segredos,
    membroId: MEMBRO,
  };
}

function textoDasEscritas(): string {
  return JSON.stringify(falso.estado.escritas);
}

function auditorias(): Record<string, unknown>[] {
  return falso.estado.tabelas["auditoria"] ?? [];
}

describe("gravarConexao", () => {
  it("manda ao banco só texto cifrado e grava a auditoria", async () => {
    const id = (await gravarConexao(novaMeta())).id;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    const texto = textoDasEscritas();
    for (const valor of Object.values(SEGREDOS)) expect(texto).not.toContain(valor);

    const linha = falso.estado.tabelas["conexoes"]?.[0];
    expect(linha).toMatchObject({ id, ativa: true, status: "conectada", criado_por: MEMBRO });
    expect(Object.keys(linha?.["segredos"] as object).sort()).toEqual([
      "appSecret",
      "token",
      "verifyToken",
    ]);
    expect(auditorias()).toEqual([
      expect.objectContaining({ acao: "conexao_criada", alvo: id, ator_membro_id: MEMBRO }),
    ]);
  });

  it("carregarConexao e conexaoAtiva devolvem os segredos decifrados", async () => {
    const id = (await gravarConexao(novaMeta())).id;
    const c = await carregarConexao(id);
    expect(c).toEqual({
      id,
      gateway: "meta",
      id_externo: "1234567890",
      parametros: { wabaId: "555" },
      segredos: SEGREDOS,
      oficial: true,
    });
    expect(await conexaoAtiva()).toEqual(c);
    expect(await carregarConexao("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("nova conexão desativa a anterior, que perde os segredos", async () => {
    const primeira = (await gravarConexao(novaMeta("111"))).id;
    const segunda = (await gravarConexao(novaMeta("222"))).id;
    expect(segunda).not.toBe(primeira);

    const linhas = falso.estado.tabelas["conexoes"] ?? [];
    expect(linhas.find((l) => l["id"] === primeira)).toMatchObject({ ativa: false, segredos: {} });
    expect(linhas.find((l) => l["id"] === segunda)).toMatchObject({ ativa: true });
    expect((await conexaoAtiva())?.id).toBe(segunda);
    expect(auditorias().map((a) => [a["acao"], a["alvo"]])).toEqual([
      ["conexao_criada", primeira],
      ["conexao_desativada", primeira],
      ["conexao_criada", segunda],
    ]);
  });

  it("mesmo (gateway, id_externo) reaproveita a linha e reativa", async () => {
    const primeira = (await gravarConexao(novaMeta("111"))).id;
    await gravarConexao(novaMeta("222"));
    const novos = { ...SEGREDOS, token: "EAAG-token-novo-POIUYT" };
    const de_novo = (await gravarConexao(novaMeta("111", novos))).id;

    expect(de_novo).toBe(primeira);
    expect(falso.estado.tabelas["conexoes"]).toHaveLength(2);
    expect((await carregarConexao(primeira))?.segredos).toEqual(novos);
    expect((await conexaoAtiva())?.id).toBe(primeira);
    expect(auditorias().at(-1)).toMatchObject({ acao: "conexao_ativada", alvo: primeira });
  });

  it("salvar o mesmo número: o pedido de permissão gravado entre a leitura e a escrita fica (revisão do Sol, PR #40, achado 3)", async () => {
    const id = (await gravarConexao(novaMeta("111"))).id;
    const linha = falso.estado.tabelas["conexoes"]?.find((l) => l["id"] === id);
    linha!["atualizado_em"] = "v1";
    const pedido = { versao: 1, texto: "Posso ligar?", modelo: null, atualizadoEm: "x" };
    // o admin salva o texto do pedido logo depois de o salvar ler a linha
    let uma = true;
    falso.estado.depoisDeLer = (tabela) => {
      if (tabela !== "conexoes" || !uma) return;
      uma = false;
      linha!["parametros"] = { ...(linha!["parametros"] as object), ligacoesPermissao: pedido };
      linha!["atualizado_em"] = "v2";
    };
    try {
      expect((await gravarConexao(novaMeta("111"))).id).toBe(id);
    } finally {
      falso.estado.depoisDeLer = null;
    }
    expect((await carregarConexao(id))?.parametros).toEqual({
      wabaId: "555",
      ligacoesPermissao: pedido,
    });
  });

  it("salvar o mesmo número de novo mantém parametros.ligacoes e os segredos das ligações", async () => {
    const id = (await gravarConexao(novaMeta("111"))).id;
    const linha = falso.estado.tabelas["conexoes"]?.find((l) => l["id"] === id);
    const ligacoes = { versao: 1, situacao: "ativa", eleven: { agenteId: "agent_1" } };
    linha!["parametros"] = { ...(linha!["parametros"] as object), ligacoes };
    linha!["segredos"] = {
      ...(linha!["segredos"] as object),
      ligacaoToken: await cifrar("token-ligacao-LIG_111", aadConexao(id, "ligacaoToken")),
      ligacaoHmac: await cifrar("hmac-ligacao-LIG_222", aadConexao(id, "ligacaoHmac")),
    };
    const novos = { ...SEGREDOS, token: "EAAG-token-novo-POIUYT" };
    expect((await gravarConexao(novaMeta("111", novos))).id).toBe(id);

    const lida = await carregarConexao(id);
    expect(lida?.parametros).toEqual({ wabaId: "555", ligacoes });
    expect(lida?.segredos).toEqual({
      ...novos,
      ligacaoToken: "token-ligacao-LIG_111",
      ligacaoHmac: "hmac-ligacao-LIG_222",
    });
    // nada em texto puro foi ao banco
    expect(textoDasEscritas()).not.toContain("token-ligacao-LIG_111");
    expect(textoDasEscritas()).not.toContain("hmac-ligacao-LIG_222");
  });

  it("antesDeDesativar (as ligações, D15) roda com a anterior ainda ativa e com os segredos", async () => {
    const primeira = (await gravarConexao(novaMeta("111"))).id;
    const vistos: unknown[] = [];
    const antesDeDesativar = vi.fn(async (id: string) => {
      const c = await carregarConexao(id);
      const ativa = falso.estado.tabelas["conexoes"]?.find((l) => l["id"] === id)?.["ativa"];
      vistos.push({ id, ativa, token: c?.segredos["token"] });
    });
    const segunda = (await gravarConexao(novaMeta("222"), { antesDeDesativar })).id;
    expect(vistos).toEqual([{ id: primeira, ativa: true, token: SEGREDOS.token }]);
    expect((await conexaoAtiva())?.id).toBe(segunda);

    // a mesma conexão salva de novo não desmonta as próprias ligações
    antesDeDesativar.mockClear();
    await gravarConexao(novaMeta("222"), { antesDeDesativar });
    expect(antesDeDesativar).not.toHaveBeenCalled();
  });

  it("antesDeDesativar que falha não impede a troca", async () => {
    await gravarConexao(novaMeta("111"));
    const antesDeDesativar = vi.fn(async () => {
      throw new Error("inesperado");
    });
    const espiao = vi.spyOn(console, "error").mockImplementation(() => {});
    const segunda = (await gravarConexao(novaMeta("222"), { antesDeDesativar })).id;
    espiao.mockRestore();
    expect((await conexaoAtiva())?.id).toBe(segunda);
  });

  it("update que atinge 0 linhas é erro", async () => {
    await gravarConexao(novaMeta("111"));
    falso.estado.zeroLinhas.add("conexoes.update");
    await expect(gravarConexao(novaMeta("111"))).rejects.toThrow(/^banco_gravar_conexao$/);
  });

  it("insert que atinge 0 linhas é erro", async () => {
    falso.estado.zeroLinhas.add("conexoes.insert");
    await expect(gravarConexao(novaMeta())).rejects.toThrow(/^banco_gravar_conexao$/);
  });

  it("insert da nova falhando deixa a anterior ativa e com os segredos", async () => {
    const primeira = (await gravarConexao(novaMeta("111"))).id;
    falso.estado.zeroLinhas.add("conexoes.insert");
    await expect(gravarConexao(novaMeta("222"))).rejects.toThrow(/^banco_gravar_conexao$/);

    const ativa = await conexaoAtiva();
    expect(ativa?.id).toBe(primeira);
    expect(ativa?.segredos).toEqual(SEGREDOS);
    expect(auditorias().map((a) => a["acao"])).toEqual(["conexao_criada"]);
  });

  it("a nova só fica ativa depois de gravada com os segredos", async () => {
    await gravarConexao(novaMeta("111"));
    falso.estado.escritas = [];
    const segunda = (await gravarConexao(novaMeta("222"))).id;
    const conexoes = falso.estado.escritas.filter((e) => e.tabela === "conexoes");
    expect(conexoes.map((e) => [e.op, (e.payload as Record<string, unknown>)["ativa"]])).toEqual([
      ["insert", false],
      ["update", false],
      ["update", true],
    ]);
    expect((await conexaoAtiva())?.id).toBe(segunda);
    expect((await conexaoAtiva())?.segredos).toEqual(SEGREDOS);
  });

  it("auditoria que falha não desfaz nem acusa erro na conexão gravada", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    falso.estado.zeroLinhas.add("auditoria.insert");
    const id = (await gravarConexao(novaMeta("111"))).id;
    expect((await conexaoAtiva())?.id).toBe(id);
    expect(console.error).toHaveBeenCalledWith("auditoria_falhou", "conexao_criada");
    vi.mocked(console.error).mockRestore();
  });

  it("sem a chave de serviço, nada é gravado", async () => {
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
    await expect(gravarConexao(novaMeta())).rejects.toThrow(/^cifra_indisponivel$/);
    expect(falso.estado.escritas).toEqual([]);
  });

  it("o segredo fica preso ao id da linha (copiar para outra linha não abre)", async () => {
    const a = (await gravarConexao(novaMeta("111"))).id;
    const b = (await gravarConexao(novaMeta("222"))).id;
    const linhas = falso.estado.tabelas["conexoes"] ?? [];
    const la = linhas.find((l) => l["id"] === a);
    const lb = linhas.find((l) => l["id"] === b);
    if (!la || !lb) throw new Error("linhas faltando");
    la["segredos"] = lb["segredos"];
    await expect(carregarConexao(a)).rejects.toThrow(/^cifra_invalida$/);
    // trocar o nome do segredo também não abre
    const s = lb["segredos"] as Record<string, string>;
    lb["segredos"] = { token: s["appSecret"] };
    await expect(carregarConexao(b)).rejects.toThrow(/^cifra_invalida$/);
  });
});

// ---------- o mesmo salvar e dois salvamentos ao mesmo tempo (spec-nina-na-edge, §4) ----------

describe("gravarConexao: os segredos gerados e a instância (o mesmo salvar)", () => {
  const SERVIDOR = "https://evo.exemplo.com.br";
  const OUTRO_SERVIDOR = "https://evo.outra.com.br";
  const TOKEN_A = "token-url-do-salvar-A-0123456789abcdefABCDEF";
  const TOKEN_B = "token-url-do-salvar-B-0123456789abcdefABCDEF";
  const ID_OUTRO = "0ddba11c-0000-4000-8000-0000000000bb";

  function novaEvo(token: string, servidor = SERVIDOR, apiKey = "api-key-evolution-1") {
    return {
      gateway: "evolution" as const,
      nome: "vendas",
      id_externo: "vendas",
      parametros: { serverUrl: servidor },
      segredos: { apiKey, tokenUrl: token },
      membroId: MEMBRO,
    };
  }
  /** o que o salvar passa: preservar o token e conferir o servidor */
  function opcoesDe(servidor = SERVIDOR) {
    return {
      preservar: ["tokenUrl"],
      mesmaInstancia: (p: Record<string, unknown>) => p["serverUrl"] === servidor,
    };
  }
  /** A linha que "outro salvar" gravou, com os segredos já cifrados com o id dela. */
  async function linhaDeOutroSalvar(token: string, servidor = SERVIDOR) {
    return {
      id: ID_OUTRO,
      gateway: "evolution",
      id_externo: "vendas",
      nome: "vendas",
      parametros: { serverUrl: servidor },
      segredos: {
        apiKey: await cifrar("api-key-do-outro", aadConexao(ID_OUTRO, "apiKey")),
        tokenUrl: await cifrar(token, aadConexao(ID_OUTRO, "tokenUrl")),
      },
      ativa: false,
      atualizado_em: "v1",
    };
  }
  /** Roda `fazer` uma vez, logo depois da 1ª leitura de conexoes (entre a leitura e a escrita). */
  function depoisDaPrimeiraLeitura(fazer: () => void) {
    let uma = true;
    falso.estado.depoisDeLer = (tabela) => {
      if (tabela !== "conexoes" || !uma) return;
      uma = false;
      fazer();
    };
  }
  afterEach(() => {
    falso.estado.depoisDeLer = null;
  });

  it("salvar de novo mantém o token gravado, troca o resto e devolve o que ficou", async () => {
    const primeira = await gravarConexao(novaEvo(TOKEN_A), opcoesDe());
    expect(primeira.gerados).toEqual({ tokenUrl: TOKEN_A });
    const segunda = await gravarConexao(novaEvo(TOKEN_B, SERVIDOR, "api-key-nova"), opcoesDe());
    expect(segunda).toMatchObject({ id: primeira.id, gerados: { tokenUrl: TOKEN_A } });
    expect((await carregarConexao(primeira.id))?.segredos).toEqual({
      apiKey: "api-key-nova",
      tokenUrl: TOKEN_A,
    });
    expect(textoDasEscritas()).not.toContain(TOKEN_A);
  });

  it("a linha desativada (os segredos apagados) recebe o token novo", async () => {
    const { id } = await gravarConexao(novaEvo(TOKEN_A), opcoesDe());
    await gravarConexao(novaMeta("222"));
    expect(falso.estado.tabelas["conexoes"]?.find((l) => l["id"] === id)?.["segredos"]).toEqual({});
    const de_novo = await gravarConexao(novaEvo(TOKEN_B), opcoesDe());
    expect(de_novo).toMatchObject({ id, gerados: { tokenUrl: TOKEN_B } });
  });

  it("o token gravado que não abre faz a gravação falhar antes de escrever (sem trocar calado)", async () => {
    const { id } = await gravarConexao(novaEvo(TOKEN_A), opcoesDe());
    const linha = falso.estado.tabelas["conexoes"]?.find((l) => l["id"] === id);
    (linha!["segredos"] as Record<string, string>)["tokenUrl"] = await cifrar(
      TOKEN_A,
      aadConexao(ID_OUTRO, "tokenUrl"),
    );
    falso.estado.escritas = [];
    await expect(gravarConexao(novaEvo(TOKEN_B), opcoesDe())).rejects.toThrow(/^cifra_invalida$/);
    expect(falso.estado.escritas).toEqual([]);
  });

  it("o insert que esbarra na linha que outro salvar gravou entre a leitura e a escrita converge para o token dele", async () => {
    const outra = await linhaDeOutroSalvar(TOKEN_A);
    depoisDaPrimeiraLeitura(() => {
      (falso.estado.tabelas["conexoes"] ??= []).push(outra);
    });
    const r = await gravarConexao(novaEvo(TOKEN_B), opcoesDe());
    expect(r).toMatchObject({ id: ID_OUTRO, gerados: { tokenUrl: TOKEN_A } });
    expect(falso.estado.tabelas["conexoes"]).toHaveLength(1);
    expect((await carregarConexao(ID_OUTRO))?.segredos["tokenUrl"]).toBe(TOKEN_A);
    expect(auditorias().map((a) => a["acao"])).toEqual(["conexao_ativada"]);
  });

  it("o update que esbarra na escrita de outro salvar (outra versão da linha) converge para o token dele", async () => {
    const { id } = await gravarConexao(novaEvo(TOKEN_A), opcoesDe());
    await gravarConexao(novaMeta("222"));
    const linha = falso.estado.tabelas["conexoes"]?.find((l) => l["id"] === id);
    linha!["atualizado_em"] = "v1";
    const doOutro = await cifrar("token-do-outro-salvar-XYZ", aadConexao(id, "tokenUrl"));
    // outro salvar grava o token dele logo depois de este ler a linha (ainda sem token)
    depoisDaPrimeiraLeitura(() => {
      linha!["segredos"] = { tokenUrl: doOutro };
      linha!["atualizado_em"] = "v2";
    });
    const r = await gravarConexao(novaEvo(TOKEN_B), opcoesDe());
    expect(r).toMatchObject({ id, gerados: { tokenUrl: "token-do-outro-salvar-XYZ" } });
    expect((await carregarConexao(id))?.segredos["tokenUrl"]).toBe("token-do-outro-salvar-XYZ");
  });

  it("duas gravações ao mesmo tempo, com tokens diferentes, ficam com o mesmo token e uma linha só", async () => {
    const [a, b] = await Promise.all([
      gravarConexao(novaEvo(TOKEN_A), opcoesDe()),
      gravarConexao(novaEvo(TOKEN_B), opcoesDe()),
    ]);
    expect(a.id).toBe(b.id);
    expect(a.gerados?.["tokenUrl"]).toBe(b.gerados?.["tokenUrl"]);
    expect([TOKEN_A, TOKEN_B]).toContain(a.gerados?.["tokenUrl"]);
    expect(falso.estado.tabelas["conexoes"]).toHaveLength(1);
    expect((await carregarConexao(a.id))?.segredos["tokenUrl"]).toBe(a.gerados?.["tokenUrl"]);
  });

  it("a instância com o mesmo nome em outro servidor: instancia_de_outro_servidor, sem escrever nada", async () => {
    const { id } = await gravarConexao(novaEvo(TOKEN_A, OUTRO_SERVIDOR), opcoesDe(OUTRO_SERVIDOR));
    falso.estado.escritas = [];
    await expect(gravarConexao(novaEvo(TOKEN_B), opcoesDe())).rejects.toThrow(
      /^instancia_de_outro_servidor$/,
    );
    expect(falso.estado.escritas).toEqual([]);
    expect((await carregarConexao(id))?.segredos["tokenUrl"]).toBe(TOKEN_A);
  });

  it("a instância de outro servidor gravada por outro salvar entre a leitura e o insert também é recusada", async () => {
    const outra = await linhaDeOutroSalvar(TOKEN_A, OUTRO_SERVIDOR);
    depoisDaPrimeiraLeitura(() => {
      (falso.estado.tabelas["conexoes"] ??= []).push(outra);
    });
    await expect(gravarConexao(novaEvo(TOKEN_B), opcoesDe())).rejects.toThrow(
      /^instancia_de_outro_servidor$/,
    );
    expect(falso.estado.tabelas["conexoes"]).toEqual([outra]);
  });

  it("sem preservar nem mesmaInstancia, a gravação é a de antes (sem gerados)", async () => {
    const r = await gravarConexao(novaMeta("111"));
    expect(r).toEqual({ id: expect.any(String) });
  });

  // ---------- o token pendente (spec-nina-na-edge, §4.2) ----------

  const marcando = (servidor = SERVIDOR) => ({ ...opcoesDe(servidor), marcarPendentes: true });
  const pendentesDa = (id: string) =>
    (
      falso.estado.tabelas["conexoes"]?.find((l) => l["id"] === id)?.["parametros"] as
        Record<string, unknown> | undefined
    )?.["geradosPendentes"];

  it("o token escrito agora fica pendente; o preservado segue a linha; confirmarGerados tira", async () => {
    const primeira = await gravarConexao(novaEvo(TOKEN_A), marcando());
    expect(primeira.pendentes).toEqual(["tokenUrl"]);
    expect(pendentesDa(primeira.id)).toEqual(["tokenUrl"]);
    // salvar de novo antes de confirmar: o token preservado continua pendente
    const segunda = await gravarConexao(novaEvo(TOKEN_B), marcando());
    expect(segunda).toMatchObject({ gerados: { tokenUrl: TOKEN_A }, pendentes: ["tokenUrl"] });
    await confirmarGerados(primeira.id, { tokenUrl: TOKEN_A });
    expect(pendentesDa(primeira.id)).toBeUndefined();
    expect((await carregarConexao(primeira.id))?.parametros).toEqual({ serverUrl: SERVIDOR });
    // confirmado: o salvar seguinte não o marca de novo
    const terceira = await gravarConexao(novaEvo(TOKEN_B), marcando());
    expect(terceira).toMatchObject({ gerados: { tokenUrl: TOKEN_A }, pendentes: [] });
    expect(pendentesDa(primeira.id)).toBeUndefined();
  });

  it("depois do Desconectar (os segredos apagados), o token da reconexão nasce pendente", async () => {
    const { id } = await gravarConexao(novaEvo(TOKEN_A), marcando());
    await confirmarGerados(id, { tokenUrl: TOKEN_A });
    await gravarConexao(novaMeta("222"));
    const de_novo = await gravarConexao(novaEvo(TOKEN_B), marcando());
    expect(de_novo).toMatchObject({ id, gerados: { tokenUrl: TOKEN_B }, pendentes: ["tokenUrl"] });
  });

  it("confirmarGerados compara o valor: o salvar atrasado não confirma o token de uma reconexão posterior", async () => {
    // o salvar A grava TOKEN_A (pendente) e demora no SET
    const { id } = await gravarConexao(novaEvo(TOKEN_A), marcando());
    // no meio, Desconectar e reconectar: a linha perde os segredos e ganha TOKEN_B, pendente
    await gravarConexao(novaMeta("222"));
    const reconexao = await gravarConexao(novaEvo(TOKEN_B), marcando());
    expect(reconexao).toMatchObject({
      id,
      gerados: { tokenUrl: TOKEN_B },
      pendentes: ["tokenUrl"],
    });
    // o SET de A termina e confirma o token que ele levou: TOKEN_B segue pendente
    falso.estado.escritas = [];
    await confirmarGerados(id, { tokenUrl: TOKEN_A });
    expect(pendentesDa(id)).toEqual(["tokenUrl"]);
    expect(falso.estado.escritas).toEqual([]);
    // o SET da reconexão confirma o dela
    await confirmarGerados(id, { tokenUrl: TOKEN_B });
    expect(pendentesDa(id)).toBeUndefined();
  });

  it("sem marcarPendentes, nada é marcado (os outros gateways)", async () => {
    const r = await gravarConexao(novaEvo(TOKEN_A), opcoesDe());
    expect(r.pendentes).toBeUndefined();
    expect(pendentesDa(r.id)).toBeUndefined();
  });

  it("confirmarGerados presa à versão: o que outro gravou no meio fica", async () => {
    const { id } = await gravarConexao(novaEvo(TOKEN_A), marcando());
    const linha = falso.estado.tabelas["conexoes"]?.find((l) => l["id"] === id);
    linha!["atualizado_em"] = "v1";
    depoisDaPrimeiraLeitura(() => {
      linha!["parametros"] = { ...(linha!["parametros"] as object), ligacoes: { versao: 1 } };
      linha!["atualizado_em"] = "v2";
    });
    await confirmarGerados(id, { tokenUrl: TOKEN_A });
    expect(linha!["parametros"]).toEqual({ serverUrl: SERVIDOR, ligacoes: { versao: 1 } });
  });

  it("confirmarGerados sem a marca, ou da linha que não existe, não escreve", async () => {
    const r = await gravarConexao(novaEvo(TOKEN_A), opcoesDe());
    falso.estado.escritas = [];
    await confirmarGerados(r.id, { tokenUrl: TOKEN_A });
    await confirmarGerados("00000000-0000-4000-8000-000000000000", { tokenUrl: TOKEN_A });
    expect(falso.estado.escritas).toEqual([]);
  });

  describe("reconectar a Evolution depois do Desconectar, com o SET falhando (de ponta a ponta)", () => {
    const REF = "abcdefghij0123456789";
    const ORIGEM = "https://nina.exemplo.com.br";
    let webhook: Record<string, unknown> = {};
    let statusSet = 200;
    const sets: unknown[] = [];

    beforeEach(() => {
      // a instância começa livre; cada teste parte do zero
      webhook = {};
      sets.length = 0;
      statusSet = 200;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (u: string, init?: RequestInit) => {
          if (u.includes("/webhook/find/")) {
            return new Response(JSON.stringify(webhook), { status: 200 });
          }
          sets.push(JSON.parse(String(init?.body)));
          return new Response("{}", { status: statusSet });
        }),
      );
    });
    afterEach(() => vi.unstubAllGlobals());

    /** O que o salvar faz: grava (preserva, marca), configura com os pendentes e confirma. */
    async function salvar(token: string) {
      const gravada = await gravarConexao(novaEvo(token), marcando());
      const tokenUrl = gravada.gerados!["tokenUrl"]!;
      const c = {
        id: gravada.id,
        gateway: "evolution" as const,
        id_externo: "vendas",
        parametros: { serverUrl: SERVIDOR },
        segredos: { apiKey: "api-key-evolution-1", tokenUrl },
        oficial: false,
      };
      const url = `${ORIGEM}/api/public/whatsapp/evolution/${gravada.id}?t=${tokenUrl}`;
      const pendentes = (gravada.pendentes ?? []) as "tokenUrl"[];
      try {
        await adaptadorEvolution.configurarWebhook!(c, url, {
          ref: REF,
          geradosPendentes: pendentes,
          instanciaConferida: true,
        });
      } catch (e) {
        return { gravada, erro: (e as ErroGateway).codigo };
      }
      if (pendentes.length > 0) await confirmarGerados(gravada.id, { tokenUrl });
      return { gravada, erro: null };
    }

    async function conectadaEDesconectada(): Promise<string> {
      const { gravada, erro } = await salvar(TOKEN_A);
      expect(erro).toBeNull();
      expect(pendentesDa(gravada.id)).toBeUndefined();
      // o Desconectar: o webhook fica desligado com o token de antes, e a linha perde os segredos
      webhook = {
        enabled: false,
        url: `${ORIGEM}/api/public/whatsapp/evolution/${gravada.id}?t=${TOKEN_A}`,
      };
      await gravarConexao(novaMeta("222"));
      sets.length = 0;
      return gravada.id;
    }

    it("reconectar, o SET falha, salvar de novo: o SET aplica e o token sai de pendente", async () => {
      const id = await conectadaEDesconectada();
      statusSet = 503;
      expect((await salvar(TOKEN_B)).erro).toBe("http:503");
      expect(pendentesDa(id)).toEqual(["tokenUrl"]);
      statusSet = 200;
      const r = await salvar("token-de-um-terceiro-salvar-0123456789abc");
      expect(r.erro).toBeNull();
      // o token da reconexão (o de antes do SET que falhou) foi o que o SET levou
      expect(r.gravada.gerados).toEqual({ tokenUrl: TOKEN_B });
      expect(sets).toHaveLength(2);
      expect(sets[1]).toMatchObject({
        webhook: {
          enabled: true,
          url: `${ORIGEM}/api/public/whatsapp/evolution/${id}?t=${TOKEN_B}`,
        },
      });
      expect(pendentesDa(id)).toBeUndefined();
    });

    it("o mesmo cenário com o webhook de outra instalação continua conflito, sem SET", async () => {
      const id = await conectadaEDesconectada();
      webhook = {
        enabled: false,
        url: "https://copia.exemplo.com/api/public/whatsapp/evolution/22222222-2222-4222-8222-222222222222?t=x",
      };
      expect((await salvar(TOKEN_B)).erro).toBe("webhook_em_conflito");
      expect((await salvar(TOKEN_B)).erro).toBe("webhook_em_conflito");
      expect(sets).toEqual([]);
      expect(pendentesDa(id)).toEqual(["tokenUrl"]);
    });
  });
});

// ---------- o webhook da anterior no Trocar (decisão 10 das lacunas) ----------

const SEGREDOS_EVOLUTION = {
  apiKey: "api-key-evolution-MNBVCX778899",
  webhookSecret: "segredo-evo-0011",
};

function nova(gateway: "meta" | "zapi" | "evolution" | "zernio", idExterno: string) {
  if (gateway === "meta") return novaMeta(idExterno);
  const segredos =
    gateway === "zapi"
      ? { instanceToken: "token-instancia-zapi-QWERTY", clientToken: "client-zapi-ASDF" }
      : SEGREDOS_EVOLUTION;
  return { ...novaMeta(idExterno), gateway, segredos, parametros: {} };
}

describe("gravarConexao: o webhook da conexão anterior", () => {
  it("desliga o webhook da anterior com os segredos dela, antes de desativá-la", async () => {
    const primeira = (await gravarConexao(nova("evolution", "loja-1"))).id;
    let segredosNaHora: unknown = null;
    desligarWebhook.mockImplementation(async (c: { id: string; segredos: unknown }) => {
      // na hora do desligar, a anterior ainda está ativa e com os segredos no banco
      const linha = falso.estado.tabelas["conexoes"]?.find((l) => l["id"] === primeira);
      segredosNaHora = {
        ativa: linha?.["ativa"],
        chaves: Object.keys(linha?.["segredos"] as object),
      };
      expect(c.id).toBe(primeira);
      expect(c.segredos).toEqual(SEGREDOS_EVOLUTION);
    });
    const r = await gravarConexao(nova("meta", "222"));
    expect(desligarWebhook).toHaveBeenCalledTimes(1);
    expect(segredosNaHora).toEqual({ ativa: true, chaves: ["apiKey", "webhookSecret"] });
    // desligou: sem aviso
    expect(r).toEqual({ id: expect.any(String) });
    expect(auditorias().find((a) => a["acao"] === "conexao_desativada")).toMatchObject({
      alvo: primeira,
      detalhe: { gateway: "evolution", webhook: "desligado" },
    });
  });

  it.each(["meta", "zapi"] as const)("anterior na %s (sem API): webhook_no_painel", async (g) => {
    await gravarConexao(nova(g, "111"));
    const r = await gravarConexao(nova("evolution", "loja-2"));
    expect(r.anterior).toEqual({ gateway: g, aviso: "webhook_no_painel" });
    expect(desligarWebhook).not.toHaveBeenCalled();
    expect(auditorias().find((a) => a["acao"] === "conexao_desativada")).toMatchObject({
      detalhe: { gateway: g, webhook: "no_painel" },
    });
  });

  it("o desligar da anterior recebe a posse com o ref informado; sem ref, null (só o caminho antigo)", async () => {
    await gravarConexao(nova("zernio", "acc-1"));
    await gravarConexao(nova("evolution", "loja-1"), { ref: "abcdefghij0123456789" });
    expect(desligarWebhook).toHaveBeenLastCalledWith(
      expect.objectContaining({ gateway: "zernio" }),
      {
        ref: "abcdefghij0123456789",
      },
    );
    await gravarConexao(nova("zernio", "acc-2"));
    expect(desligarWebhook).toHaveBeenLastCalledWith(
      expect.objectContaining({ gateway: "evolution" }),
      { ref: null },
    );
  });

  it.each(["evolution", "zernio"] as const)("anterior na %s que desliga: sem aviso", async (g) => {
    await gravarConexao(nova(g, "111"));
    const r = await gravarConexao(nova("meta", "222"));
    expect(r.anterior).toBeUndefined();
    expect(desligarWebhook).toHaveBeenCalledTimes(1);
  });

  it("o desligar que falha não impede trocar: webhook_nao_desligado, com a causa na auditoria", async () => {
    const primeira = (await gravarConexao(nova("zernio", "acc-1"))).id;
    desligarWebhook.mockRejectedValue(
      new ErroGateway("zernio_http_401", true, "https://x/?t=sigiloso-XYZ"),
    );
    const r = await gravarConexao(nova("meta", "222"));
    expect(r.anterior).toEqual({ gateway: "zernio", aviso: "webhook_nao_desligado" });
    expect((await conexaoAtiva())?.id).toBe(r.id);
    const linhas = falso.estado.tabelas["conexoes"] ?? [];
    expect(linhas.find((l) => l["id"] === primeira)).toMatchObject({ ativa: false, segredos: {} });
    expect(auditorias().find((a) => a["acao"] === "conexao_desativada")).toMatchObject({
      detalhe: { gateway: "zernio", webhook: "nao_desligado", webhook_causa: "zernio_http_401" },
    });
    expect(JSON.stringify(auditorias())).not.toContain("sigiloso");
  });

  it("o teto estourado não impede trocar: webhook_nao_desligado", async () => {
    await gravarConexao(nova("evolution", "loja-1"));
    desligarWebhook.mockImplementation(() => new Promise(() => {}));
    const r = await gravarConexao(nova("meta", "222"), { tetoWebhookMs: 20 });
    expect(r.anterior).toEqual({ gateway: "evolution", aviso: "webhook_nao_desligado" });
    expect((await conexaoAtiva())?.id).toBe(r.id);
    expect(auditorias().find((a) => a["acao"] === "conexao_desativada")).toMatchObject({
      detalhe: { gateway: "evolution", webhook: "nao_desligado", webhook_causa: "tempo_esgotado" },
    });
  });

  it("a anterior que não carrega: webhook_nao_desligado com o gateway lido da ativa", async () => {
    const primeira = (await gravarConexao(nova("evolution", "loja-1"))).id;
    const linha = falso.estado.tabelas["conexoes"]?.find((l) => l["id"] === primeira);
    if (!linha) throw new Error("linha faltando");
    linha["segredos"] = { apiKey: 42 };
    const r = await gravarConexao(nova("meta", "222"));
    expect(desligarWebhook).not.toHaveBeenCalled();
    expect(r.anterior).toEqual({ gateway: "evolution", aviso: "webhook_nao_desligado" });
    expect((await conexaoAtiva())?.id).toBe(r.id);
    expect(auditorias().find((a) => a["acao"] === "conexao_desativada")).toMatchObject({
      detalhe: {
        gateway: "evolution",
        webhook: "nao_desligado",
        webhook_causa: "conexao_nao_carregou",
      },
    });
  });

  it("sem anterior, não chama o desligar nem tem aviso", async () => {
    const r = await gravarConexao(nova("evolution", "loja-1"));
    expect(desligarWebhook).not.toHaveBeenCalled();
    expect(r).toEqual({ id: expect.any(String) });
  });

  it("a mesma conexão salva de novo não desliga o próprio webhook", async () => {
    await gravarConexao(nova("evolution", "loja-1"));
    const r = await gravarConexao(nova("evolution", "loja-1"));
    expect(desligarWebhook).not.toHaveBeenCalled();
    expect(r.anterior).toBeUndefined();
    expect(auditorias().some((a) => a["acao"] === "conexao_desativada")).toBe(false);
  });

  // M1 da revisão: o (2) ou o (3) que falham depois de mexer na anterior não podem cair no
  // erro_ao_gravar genérico, porque a Ciranda fica surda e o salvar seguinte já não vê a anterior
  it("desligou o webhook e o desativar da anterior falhou: troca_sem_desativar", async () => {
    const primeira = (await gravarConexao(nova("evolution", "loja-1"))).id;
    falso.estado.zeroLinhasAtiva = false;
    await expect(gravarConexao(nova("meta", "222"))).rejects.toThrow(/^troca_sem_desativar$/);
    expect(desligarWebhook).toHaveBeenCalledTimes(1);
    // a anterior segue ativa e com os segredos: salvar de novo desliga outra vez e termina
    expect((await conexaoAtiva())?.id).toBe(primeira);
    expect(auditorias().some((a) => a["acao"] === "conexao_desativada")).toBe(false);
    falso.estado.zeroLinhasAtiva = null;
    const r = await gravarConexao(nova("meta", "222"));
    expect((await conexaoAtiva())?.id).toBe(r.id);
    expect(desligarWebhook).toHaveBeenCalledTimes(2);
    expect(auditorias().find((a) => a["acao"] === "conexao_desativada")).toMatchObject({
      alvo: primeira,
      detalhe: { gateway: "evolution", webhook: "desligado" },
    });
  });

  it("webhook que ficou no provedor e o desativar falhou: o erro de banco de sempre", async () => {
    const primeira = (await gravarConexao(nova("zapi", "111"))).id;
    falso.estado.zeroLinhasAtiva = false;
    await expect(gravarConexao(nova("meta", "222"))).rejects.toThrow(/^banco_desativar_conexao$/);
    expect((await conexaoAtiva())?.id).toBe(primeira);
  });

  it.each([
    ["evolution", "troca_sem_ativar"],
    ["zapi", "troca_sem_ativar_no_painel"],
  ] as const)(
    "a anterior (%s) saiu e a nova não ativou: %s, com a auditoria da anterior gravada",
    async (g, codigo) => {
      const primeira = (await gravarConexao(nova(g, "111"))).id;
      falso.estado.zeroLinhasAtiva = true;
      await expect(gravarConexao(nova("meta", "222"))).rejects.toThrow(new RegExp(`^${codigo}$`));
      expect(await conexaoAtiva()).toBeNull();
      expect(auditorias().find((a) => a["acao"] === "conexao_desativada")).toMatchObject({
        alvo: primeira,
        detalhe: { gateway: g },
      });
    },
  );

  it("sem anterior, a nova que não ativa dá o erro de banco de sempre", async () => {
    falso.estado.zeroLinhasAtiva = true;
    await expect(gravarConexao(nova("meta", "222"))).rejects.toThrow(/^banco_ativar_conexao$/);
  });

  it("o insert da nova que falha não toca no webhook da anterior", async () => {
    await gravarConexao(nova("evolution", "loja-1"));
    falso.estado.zeroLinhas.add("conexoes.insert");
    await expect(gravarConexao(nova("meta", "222"))).rejects.toThrow(/^banco_gravar_conexao$/);
    expect(desligarWebhook).not.toHaveBeenCalled();
  });
});

describe("gravarConexao: a fila da conexão anterior (decisão 16)", () => {
  it("para a fila da anterior depois de desativá-la e antes de ativar a nova", async () => {
    const primeira = (await gravarConexao(nova("evolution", "loja-1"))).id;
    expect(pararFila.fn).not.toHaveBeenCalled();
    const r = await gravarConexao(nova("meta", "222"));
    expect(pararFila.fn).toHaveBeenCalledTimes(1);
    expect(pararFila.fn).toHaveBeenCalledWith(primeira);
    // na hora: a anterior já desativada e a nova ainda não ativa
    expect(pararFila.ativasNaHora).toEqual([[]]);
    expect((await conexaoAtiva())?.id).toBe(r.id);
    const desativada = auditorias().find((a) => a["acao"] === "conexao_desativada");
    expect(desativada?.["detalhe"]).not.toHaveProperty("fila_causa");
  });

  it("sem anterior não para fila nenhuma", async () => {
    await gravarConexao(nova("evolution", "loja-1"));
    expect(pararFila.fn).not.toHaveBeenCalled();
  });

  it("a mesma conexão salva de novo não para a própria fila", async () => {
    await gravarConexao(nova("evolution", "loja-1"));
    await gravarConexao(nova("evolution", "loja-1"));
    expect(pararFila.fn).not.toHaveBeenCalled();
  });

  it("a fila que não parou fica na auditoria e não impede a troca", async () => {
    await gravarConexao(nova("zapi", "111"));
    pararFila.fn.mockResolvedValue(["cancelar_fila_nina", "falhar_fila_equipe"]);
    const r = await gravarConexao(nova("meta", "222"));
    expect(r.anterior).toEqual({ gateway: "zapi", aviso: "webhook_no_painel" });
    expect((await conexaoAtiva())?.id).toBe(r.id);
    expect(auditorias().find((a) => a["acao"] === "conexao_desativada")).toMatchObject({
      detalhe: {
        gateway: "zapi",
        webhook: "no_painel",
        fila_causa: "cancelar_fila_nina,falhar_fila_equipe",
      },
    });
  });

  it("o desativar da anterior que falha não mexe na fila", async () => {
    await gravarConexao(nova("zapi", "111"));
    falso.estado.zeroLinhasAtiva = false;
    await expect(gravarConexao(nova("meta", "222"))).rejects.toThrow(/^banco_desativar_conexao$/);
    expect(pararFila.fn).not.toHaveBeenCalled();
  });
});

describe("chaves de IA", () => {
  const CHAVE = "  sk-ant-api03-chave-em-texto-puro-WXYZ  ";

  it("grava cifrada, devolve os 4 últimos e lê de volta", async () => {
    const r = await gravarChaveIA({
      finalidade: "resposta",
      provedor: "anthropic",
      modelo: "claude-haiku-5-5",
      workspace_id: "wrkspc_123",
      chave: CHAVE,
      membroId: MEMBRO,
    });
    expect(r).toEqual({ ultimos4: "WXYZ" });
    expect(textoDasEscritas()).not.toContain("sk-ant-api03-chave-em-texto-puro");

    const linha = falso.estado.tabelas["ia_chaves"]?.[0];
    expect(linha).toMatchObject({
      finalidade: "resposta",
      status: "ativa",
      ultimos4: "WXYZ",
      atualizada_por: MEMBRO,
    });
    expect(typeof linha?.["validada_em"]).toBe("string");

    const lida = await lerChaveIA("resposta");
    expect(lida).toEqual({
      id: linha?.["id"],
      provedor: "anthropic",
      modelo: "claude-haiku-5-5",
      workspace_id: "wrkspc_123",
      chave: CHAVE.trim(),
    });
    expect(auditorias()).toEqual([
      expect.objectContaining({ acao: "chave_cadastrada", ultimos4: "WXYZ", alvo: linha?.["id"] }),
    ]);
  });

  it("trocar mantém o id e audita chave_trocada", async () => {
    const base = {
      finalidade: "resposta" as const,
      provedor: "openai" as const,
      modelo: "gpt-5.5-mini",
      workspace_id: null,
      membroId: MEMBRO,
    };
    await gravarChaveIA({ ...base, chave: "sk-proj-primeira-AAAA" });
    const id = falso.estado.tabelas["ia_chaves"]?.[0]?.["id"];
    await gravarChaveIA({ ...base, chave: "sk-proj-segunda-BBBB" });

    expect(falso.estado.tabelas["ia_chaves"]).toHaveLength(1);
    expect((await lerChaveIA("resposta"))?.chave).toBe("sk-proj-segunda-BBBB");
    expect((await lerChaveIA("resposta"))?.id).toBe(id);
    expect(auditorias().map((a) => a["acao"])).toEqual(["chave_cadastrada", "chave_trocada"]);
  });

  it("sem chave cadastrada, lerChaveIA dá null", async () => {
    expect(await lerChaveIA("transcricao")).toBeNull();
  });

  it("update de chave com 0 linhas é erro", async () => {
    const base = {
      finalidade: "resposta" as const,
      provedor: "openai" as const,
      modelo: "gpt-5.5-mini",
      workspace_id: null,
      chave: "sk-proj-x-CCCC",
      membroId: MEMBRO,
    };
    await gravarChaveIA(base);
    falso.estado.zeroLinhas.add("ia_chaves.update");
    await expect(gravarChaveIA(base)).rejects.toThrow(/^banco_gravar_chave$/);
  });
});
