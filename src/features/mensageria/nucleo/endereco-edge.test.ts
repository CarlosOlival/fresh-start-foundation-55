import { describe, expect, it } from "vitest";

import {
  baseDasFuncoes,
  caminhoWebhookLegado,
  lerRef,
  reconhecerWebhook,
  refDaUrlDoProjeto,
  urlLigacaoEdge,
  urlWebhookEdge,
  urlWorkerEdge,
} from "./endereco-edge";

// Os endereços da edge (spec, §2 e §4.1): o ref, as URLs canônicas e o
// reconhecimento estrito das URLs de webhook de uma conexão.

const REF = "abcdefghij0123456789";
const REF_OUTRO = "zzzzzzzzzz9876543210";
const ID = "c0ffee00-abcd-4ef0-8123-0000000000aa";
const ID_OUTRO = "c0ffee00-abcd-4ef0-8123-0000000000ab";
const TOKEN = "Tk_-0123456789abcdefABCDEF0123456789abcdefg";

describe("lerRef", () => {
  it("aceita só 20 letras minúsculas ou dígitos", () => {
    expect(lerRef(REF)).toBe(REF);
    expect(lerRef("zz9yy8xx7ww6vv5uu4tt")).toBe("zz9yy8xx7ww6vv5uu4tt");
    for (const ruim of [
      "",
      REF.slice(1),
      `${REF}a`,
      REF.toUpperCase(),
      "abcdefghij-123456789",
      ` ${REF.slice(1)}`,
      `${REF}\n`,
      "abcdefghij012345678.",
      null,
      undefined,
      20,
      { ref: REF },
    ]) {
      expect(lerRef(ruim)).toBeNull();
    }
  });
});

describe("refDaUrlDoProjeto (o SUPABASE_URL da edge)", () => {
  it("só https://<ref>.supabase.co, com a barra do fim opcional", () => {
    expect(refDaUrlDoProjeto(`https://${REF}.supabase.co`)).toBe(REF);
    expect(refDaUrlDoProjeto(`https://${REF}.supabase.co/`)).toBe(REF);
  });

  it("recusa http, porta, credencial, caminho, query, fragmento, maiúscula e outro host", () => {
    for (const ruim of [
      `http://${REF}.supabase.co`,
      `https://${REF}.supabase.co:443`,
      `https://usuario@${REF}.supabase.co`,
      `https://usuario:senha@${REF}.supabase.co`,
      `https://${REF}.supabase.co/functions/v1`,
      `https://${REF}.supabase.co//`,
      `https://${REF}.supabase.co?x=1`,
      `https://${REF}.supabase.co/?x=1`,
      `https://${REF}.supabase.co#f`,
      `https://${REF.toUpperCase()}.supabase.co`,
      `HTTPS://${REF}.supabase.co`,
      `https://${REF}.SUPABASE.co`,
      `https://${REF}.supabase.co.`,
      `https://${REF}.supabase.com`,
      `https://${REF}.supabase.co.exemplo.com`,
      `https://x.${REF}.supabase.co`,
      `https://${REF.slice(1)}.supabase.co`,
      `https://${REF}a.supabase.co`,
      // o proxy do site na prévia e no publicado
      "https://c--abc-prod.lovable.cloud",
      ` https://${REF}.supabase.co`,
      `https://${REF}.supabase.co\n`,
      `https://${REF}.supabase.co\n/`,
      "",
      null,
      undefined,
      42,
      { url: `https://${REF}.supabase.co` },
    ]) {
      expect(refDaUrlDoProjeto(ruim)).toBeNull();
    }
  });
});

describe("URLs canônicas", () => {
  it("monta a base, o webhook, o worker e as ligações a partir do ref", () => {
    expect(baseDasFuncoes(REF)).toBe(`https://${REF}.supabase.co/functions/v1`);
    expect(urlWebhookEdge(REF, "zernio", ID)).toBe(
      `https://${REF}.supabase.co/functions/v1/nina-whatsapp/zernio/${ID}`,
    );
    expect(urlWebhookEdge(REF, "evolution", ID, TOKEN)).toBe(
      `https://${REF}.supabase.co/functions/v1/nina-whatsapp/evolution/${ID}?t=${TOKEN}`,
    );
    expect(urlWorkerEdge(REF)).toBe(`https://${REF}.supabase.co/functions/v1/nina-worker`);
    for (const acao of ["inicio", "equipe", "pos-chamada"] as const) {
      expect(urlLigacaoEdge(REF, ID, acao)).toBe(
        `https://${REF}.supabase.co/functions/v1/nina-ligacoes/${ID}/${acao}`,
      );
    }
    expect(caminhoWebhookLegado("zapi", ID)).toBe(`/api/public/whatsapp/zapi/${ID}`);
  });

  it("o token do ?t= vai codificado", () => {
    expect(urlWebhookEdge(REF, "zapi", ID, "a b/c+d")).toBe(
      `https://${REF}.supabase.co/functions/v1/nina-whatsapp/zapi/${ID}?t=a%20b%2Fc%2Bd`,
    );
  });

  it("ref inválido lança ref_invalido, sem montar outro endereço", () => {
    for (const ruim of ["", "curto", REF.toUpperCase(), `${REF}.evil.com/x`]) {
      expect(() => baseDasFuncoes(ruim)).toThrow(/^ref_invalido$/);
      expect(() => urlWebhookEdge(ruim, "meta", ID)).toThrow(/^ref_invalido$/);
      expect(() => urlWorkerEdge(ruim)).toThrow(/^ref_invalido$/);
      expect(() => urlLigacaoEdge(ruim, ID, "inicio")).toThrow(/^ref_invalido$/);
    }
  });

  it("id de conexão fora do formato lança", () => {
    for (const ruim of ["", "x", `${ID}/..`, ID.toUpperCase(), `${ID}-b`]) {
      expect(() => urlWebhookEdge(REF, "meta", ruim)).toThrow(/^conexao_invalida$/);
      expect(() => urlLigacaoEdge(REF, ruim, "equipe")).toThrow(/^conexao_invalida$/);
      expect(() => caminhoWebhookLegado("meta", ruim)).toThrow(/^conexao_invalida$/);
    }
  });
});

describe("reconhecerWebhook", () => {
  const zernio = { gateway: "zernio", conexaoId: ID, ref: REF } as const;
  const evolution = { gateway: "evolution", conexaoId: ID, ref: REF } as const;
  const SITE = `https://app.exemplo.com.br/api/public/whatsapp/zernio/${ID}`;
  const EDGE = `https://${REF}.supabase.co/functions/v1/nina-whatsapp/zernio/${ID}`;

  it("o caminho antigo, em qualquer host HTTPS do site (prévia ou publicado)", () => {
    expect(reconhecerWebhook(SITE, zernio)).toEqual({ via: "legado", token: null });
    for (const host of [
      "id-preview--abc.lovable.app",
      "nina.lovable.app",
      "app.minhaempresa.com",
    ]) {
      expect(reconhecerWebhook(`https://${host}/api/public/whatsapp/zernio/${ID}`, zernio)).toEqual(
        { via: "legado", token: null },
      );
    }
  });

  it("a edge só com o host do ref próprio", () => {
    expect(reconhecerWebhook(EDGE, zernio)).toEqual({ via: "edge", token: null });
    expect(reconhecerWebhook(EDGE, { ...zernio, ref: REF_OUTRO })).toBeNull();
    expect(reconhecerWebhook(EDGE, { ...zernio, ref: null })).toBeNull();
    expect(reconhecerWebhook(EDGE, { ...zernio, ref: "invalido" })).toBeNull();
    expect(
      reconhecerWebhook(
        `https://${REF_OUTRO}.supabase.co/functions/v1/nina-whatsapp/zernio/${ID}`,
        zernio,
      ),
    ).toBeNull();
    // o que a URL monta, ela reconhece
    expect(reconhecerWebhook(urlWebhookEdge(REF, "evolution", ID, TOKEN), evolution)).toEqual({
      via: "edge",
      token: TOKEN,
    });
  });

  it("Z-API e Evolution: só a query ?t=<token>; Zernio e Meta: nenhuma", () => {
    const site = `https://app.exemplo.com.br/api/public/whatsapp/evolution/${ID}`;
    expect(reconhecerWebhook(`${site}?t=${TOKEN}`, evolution)).toEqual({
      via: "legado",
      token: TOKEN,
    });
    expect(reconhecerWebhook(site, evolution)).toEqual({ via: "legado", token: null });
    for (const query of [
      "?",
      "?t=",
      `?t=${TOKEN}&x=1`,
      `?x=1&t=${TOKEN}`,
      "?t=a%2Fb",
      "?T=abc",
      "?t=a b",
    ]) {
      expect(reconhecerWebhook(`${site}${query}`, evolution)).toBeNull();
    }
    expect(reconhecerWebhook(`${SITE}?t=${TOKEN}`, zernio)).toBeNull();
    expect(
      reconhecerWebhook(`https://app.exemplo.com.br/api/public/whatsapp/meta/${ID}?t=x`, {
        gateway: "meta",
        conexaoId: ID,
        ref: REF,
      }),
    ).toBeNull();
  });

  it("outro id, outro gateway ou outro caminho não é desta conexão", () => {
    for (const url of [
      `https://app.exemplo.com.br/api/public/whatsapp/zernio/${ID_OUTRO}`,
      `https://app.exemplo.com.br/api/public/whatsapp/evolution/${ID}`,
      `https://${REF}.supabase.co/functions/v1/nina-whatsapp/zapi/${ID}`,
      `https://${REF}.supabase.co/functions/v1/nina-ligacoes/${ID}/inicio`,
      `https://${REF}.supabase.co/functions/v1/nina-whatsapp/zernio/${ID_OUTRO}`,
    ]) {
      expect(reconhecerWebhook(url, zernio)).toBeNull();
    }
  });

  it("recusa escape, sufixo, maiúscula, porta, usuário, fragmento e barra a mais", () => {
    for (const url of [
      `${SITE}/`,
      `${SITE}-b`,
      `${SITE}#x`,
      `${EDGE}#`,
      `${SITE}%00`,
      `http://app.exemplo.com.br/api/public/whatsapp/zernio/${ID}`,
      `HTTPS://app.exemplo.com.br/api/public/whatsapp/zernio/${ID}`,
      `https://APP.exemplo.com.br/api/public/whatsapp/zernio/${ID}`,
      `https://app.exemplo.com.br/api/public/whatsapp/zernio/${ID.toUpperCase()}`,
      `https://app.exemplo.com.br:443/api/public/whatsapp/zernio/${ID}`,
      `https://${REF}.supabase.co:443/functions/v1/nina-whatsapp/zernio/${ID}`,
      `https://u:s@app.exemplo.com.br/api/public/whatsapp/zernio/${ID}`,
      `https://${REF}.supabase.co@evil.com/functions/v1/nina-whatsapp/zernio/${ID}`,
      `https://${REF}.supabase.co.evil.com/functions/v1/nina-whatsapp/zernio/${ID}`,
      `https://evil.com/${REF}.supabase.co/functions/v1/nina-whatsapp/zernio/${ID}`,
      `https://app.exemplo.com.br//api/public/whatsapp/zernio/${ID}`,
      `https://app.exemplo.com.br/api/public/whatsapp%2Fzernio/${ID}`,
      `https://app.exemplo.com.br/api/public/./whatsapp/zernio/${ID}`,
      `https://app.exemplo.com.br/x/../api/public/whatsapp/zernio/${ID}`,
      `https://app.exemplo.com.br\\api/public/whatsapp/zernio/${ID}`,
      `https:/app.exemplo.com.br/api/public/whatsapp/zernio/${ID}`,
      `https://localhost/api/public/whatsapp/zernio/${ID}`,
      `https://127.0.0.1:8080/api/public/whatsapp/zernio/${ID}`,
      `https://-app.exemplo.com.br/api/public/whatsapp/zernio/${ID}`,
      ` ${SITE}`,
      `${SITE} `,
      `${SITE}\n`,
      `https://outro.exemplo/hook?u=/api/public/whatsapp/zernio/${ID}`,
      `https://app.exemplo.com.br/functions/v1/nina-whatsapp/zernio/${ID}`,
      `https://${REF}.supabase.co/api/public/whatsapp/zernio/${ID}`,
      `https://supabase.co/api/public/whatsapp/zernio/${ID}`,
      `https://app.exemplo.com.br/${"a".repeat(2100)}/api/public/whatsapp/zernio/${ID}`,
    ]) {
      expect(reconhecerWebhook(url, zernio), url).toBeNull();
    }
  });

  it("entrada que não é texto, ou esperado com id fora do formato, não reconhece", () => {
    for (const url of [undefined, null, 1, {}, [SITE]]) {
      expect(reconhecerWebhook(url, zernio)).toBeNull();
    }
    expect(reconhecerWebhook(SITE, { ...zernio, conexaoId: ID.toUpperCase() })).toBeNull();
    expect(reconhecerWebhook(SITE, { ...zernio, conexaoId: "" })).toBeNull();
  });
});
