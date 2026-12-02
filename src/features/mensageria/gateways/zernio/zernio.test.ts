import { afterEach, describe, expect, it, vi } from "vitest";
import { desligarWebhookDaConexao } from "../../nucleo/desligar-webhook.server";
import { marcarSoLida } from "../../nucleo/lida";
import { ERRO_ENVIO_INCERTO, ErroGateway, type ConexaoServidor } from "../../nucleo/tipos";
import { adaptadorZernio as a, MAX_BYTES_MIDIA } from "./index";

const SEGREDO = "segredo-de-teste-webhook";
const CHAVE = "sk_chave_de_teste_0000";

const conexao: ConexaoServidor = {
  id: "11111111-2222-3333-4444-555555555555",
  gateway: "zernio",
  id_externo: "acc_1",
  parametros: {},
  segredos: { apiKey: CHAVE, webhookSecret: SEGREDO },
  oficial: true,
};

function envelope(extra: Record<string, unknown>, evento = "message.received") {
  return {
    id: "evt-1",
    event: evento,
    timestamp: "2026-10-28T13:00:00Z",
    account: { accountId: "acc_1", profileId: "prof_1" },
    conversation: { id: "conv_1", participantId: "5511999998888", participantName: "Ana Exemplo" },
    ...extra,
  };
}

function entrada(msg: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return envelope({
    message: {
      id: "m_1",
      conversationId: "conv_1",
      platform: "whatsapp",
      platformMessageId: "wamid.AAA",
      direction: "incoming",
      attachments: [],
      sender: { id: "5511999998888", phoneNumber: "+5511999998888", name: "Ana Exemplo" },
      sentAt: "2026-10-28T12:59:58Z",
      ...msg,
    },
    ...extra,
  });
}

function assinar(corpo: string, segredo = SEGREDO) {
  return import("node:crypto").then((m) =>
    m.createHmac("sha256", segredo).update(corpo).digest("hex"),
  );
}

afterEach(() => vi.unstubAllGlobals());

function falso(status: number, corpo: unknown = {}, cab: Record<string, string> = {}) {
  const f = vi.fn(
    async () =>
      new Response(typeof corpo === "string" ? corpo : JSON.stringify(corpo), {
        status,
        headers: cab,
      }),
  );
  vi.stubGlobal("fetch", f);
  return f;
}

describe("montarConexao", () => {
  it("monta com accountId e os segredos pelos nomes fixos", () => {
    const r = a.montarConexao(
      { apiKey: " sk_x ", accountId: "acc_9" },
      { webhookSecret: "gerado" },
    );
    expect(r).toEqual({
      id_externo: "acc_9",
      parametros: {},
      segredos: { apiKey: "sk_x", webhookSecret: "gerado" },
    });
  });
  it("campo faltando lança conexao_invalida definitivo", () => {
    for (const campos of [{ apiKey: "sk" }, { accountId: "a" }]) {
      try {
        a.montarConexao(campos, { webhookSecret: "g" });
        throw new Error("não lançou");
      } catch (e) {
        expect(e).toBeInstanceOf(ErroGateway);
        expect((e as ErroGateway).codigo).toBe("conexao_invalida");
        expect((e as ErroGateway).definitivo).toBe(true);
      }
    }
  });
});

describe("validarWebhook e idEvento", () => {
  const corpo = JSON.stringify(entrada({ text: "oi" }));
  it("assinatura certa passa, errada ou ausente falha", async () => {
    const ok = new Request("https://x/", {
      method: "POST",
      headers: { "X-Zernio-Signature": await assinar(corpo) },
    });
    expect(await a.validarWebhook(ok, corpo, conexao)).toBe(true);
    const legado = new Request("https://x/", {
      method: "POST",
      headers: { "X-Late-Signature": await assinar(corpo) },
    });
    expect(await a.validarWebhook(legado, corpo, conexao)).toBe(true);
    const ruim = new Request("https://x/", {
      method: "POST",
      headers: { "X-Zernio-Signature": await assinar(corpo, "outro") },
    });
    expect(await a.validarWebhook(ruim, corpo, conexao)).toBe(false);
    const adulterado = new Request("https://x/", {
      method: "POST",
      headers: { "X-Zernio-Signature": await assinar(corpo) },
    });
    expect(await a.validarWebhook(adulterado, corpo + " ", conexao)).toBe(false);
    expect(
      await a.validarWebhook(new Request("https://x/", { method: "POST" }), corpo, conexao),
    ).toBe(false);
  });
  it("idEvento: id do corpo (assinado) primeiro; sem ele, cabeçalho ou alias antigo", () => {
    const h = (n: string) => new Request("https://x/", { headers: { [n]: "e1" } });
    expect(a.idEvento!(h("X-Zernio-Event-Id"), {})).toBe("e1");
    expect(a.idEvento!(h("X-Late-Event-Id"), {})).toBe("e1");
    expect(a.idEvento!(new Request("https://x/"), { id: "e2" })).toBe("e2");
    // cabeçalho trocado num corpo capturado não passa pela deduplicação
    expect(a.idEvento!(h("X-Zernio-Event-Id"), { id: "e2" })).toBe("e2");
    expect(a.idEvento!(new Request("https://x/"), {})).toBeNull();
  });
});

describe("traduzir", () => {
  it("texto de entrada", () => {
    const r = a.traduzir(entrada({ text: "Oi, quero saber o preço" }), conexao);
    expect(r).toEqual([
      {
        tipo: "entrada",
        ids: [
          { tipo: "telefone", valor: "5511999998888" },
          { tipo: "zernio_conversa", valor: "conv_1" },
        ],
        nome_whatsapp: "Ana Exemplo",
        msg: {
          id_externo: "wamid.AAA",
          id_gateway: "m_1",
          tipo: "texto",
          texto: "Oi, quero saber o preço",
          momento: "2026-10-28T12:59:58.000Z",
        },
      },
    ]);
  });
  it("áudio com url de mídia", () => {
    const r = a.traduzir(
      entrada({
        attachments: [
          {
            type: "audio",
            mimeType: "audio/ogg",
            url: "https://zernio.com/api/v1/whatsapp/media/md1?accountId=acc_1",
            payload: { id: "md1", voice: true },
          },
        ],
      }),
      conexao,
    );
    expect(r[0]).toMatchObject({
      tipo: "entrada",
      msg: {
        tipo: "audio",
        midia_mime: "audio/ogg",
        midia_ref_externa: "https://zernio.com/api/v1/whatsapp/media/md1?accountId=acc_1",
      },
    });
  });
  it("imagem com legenda e documento", () => {
    const img = a.traduzir(
      entrada({
        text: "veja",
        attachments: [{ type: "image", mimeType: "image/jpeg", payload: { id: "md2" } }],
      }),
      conexao,
    );
    expect(img[0]).toMatchObject({
      msg: { tipo: "imagem", texto: "veja", midia_ref_externa: "md2" },
    });
    const doc = a.traduzir(
      entrada({
        attachments: [
          {
            type: "file",
            mimeType: "application/pdf",
            url: "https://zernio.com/x",
            filename: "tabela.pdf",
          },
        ],
      }),
      conexao,
    );
    expect(doc[0]).toMatchObject({
      msg: { tipo: "documento", midia_nome: "tabela.pdf", midia_mime: "application/pdf" },
    });
  });
  it("figurinha, localização e contato", () => {
    expect(
      a.traduzir(
        entrada({ attachments: [{ type: "sticker", url: "https://zernio.com/s" }] }),
        conexao,
      )[0],
    ).toMatchObject({ msg: { tipo: "figurinha" } });
    const loc = a.traduzir(
      entrada({}, { metadata: { location: { latitude: 1.5, longitude: 2.5, name: "Loja" } } }),
      conexao,
    );
    expect(loc[0]).toMatchObject({
      tipo: "entrada",
      msg: { tipo: "outro", texto: "[localização] · Loja · 1.5, 2.5" },
    });
    const ct = a.traduzir(
      entrada({}, { metadata: { contacts: [{ name: { formatted_name: "Bia Exemplo" } }] } }),
      conexao,
    );
    expect(ct[0]).toMatchObject({ msg: { tipo: "outro", texto: "[contato] Bia Exemplo" } });
  });
  it("eco do próprio número vira saida_celular", () => {
    const corpo = envelope(
      {
        message: {
          id: "m_2",
          platform: "whatsapp",
          platformMessageId: "wamid.BBB",
          direction: "outgoing",
          text: "respondi pelo celular",
          attachments: [],
          sender: { id: "acc_1" },
          sentAt: "2026-10-28T13:05:00Z",
          source: "whatsapp_business_app",
          sentVia: null,
        },
      },
      "message.sent",
    );
    expect(a.traduzir(corpo, conexao)).toEqual([
      {
        tipo: "saida_celular",
        ids: [
          { tipo: "telefone", valor: "5511999998888" },
          { tipo: "zernio_conversa", valor: "conv_1" },
        ],
        msg: {
          id_externo: "wamid.BBB",
          id_gateway: "m_2",
          tipo: "texto",
          texto: "respondi pelo celular",
          momento: "2026-10-28T13:05:00.000Z",
        },
      },
    ]);
  });
  it("entrada citando: replyTo em texto ou objeto vira responde_a_id_externo (wamid primeiro)", () => {
    const casos: [Record<string, unknown>, Record<string, unknown>, string][] = [
      [{ replyTo: " wamid.CITADA " }, {}, "wamid.CITADA"],
      [{ replyTo: { id: "m_0", platformMessageId: "wamid.OBJ" } }, {}, "wamid.OBJ"],
      [{ replyTo: { messageId: "wamid.MID" } }, {}, "wamid.MID"],
      [{ replyToMessageId: "wamid.SOLTO" }, {}, "wamid.SOLTO"],
      [{ context: { id: "wamid.CTX" } }, {}, "wamid.CTX"],
      [{}, { metadata: { context: { id: "wamid.META" } } }, "wamid.META"],
    ];
    for (const [msg, extra, esperado] of casos) {
      const [ev] = a.traduzir(entrada({ text: "isso aqui", ...msg }, extra), conexao);
      expect(ev).toMatchObject({ tipo: "entrada" });
      if (ev?.tipo !== "entrada") throw new Error("não é entrada");
      expect(ev.msg.responde_a_id_externo).toBe(esperado);
      expect(ev.msg.texto).toBe("isso aqui");
    }
  });
  it("entrada citando com mídia mantém a citação; citação vazia ou da própria mensagem some", () => {
    const [img] = a.traduzir(
      entrada({
        text: "olha",
        replyTo: "wamid.CITADA",
        attachments: [{ type: "image", mimeType: "image/jpeg", url: "https://zernio.com/x" }],
      }),
      conexao,
    );
    if (img?.tipo !== "entrada") throw new Error("não é entrada");
    expect(img.msg.tipo).toBe("imagem");
    expect(img.msg.responde_a_id_externo).toBe("wamid.CITADA");
    for (const replyTo of ["", "   ", "wamid.AAA", "m_1", { platformMessageId: "" }, 42, null]) {
      const [ev] = a.traduzir(entrada({ text: "oi", replyTo }), conexao);
      if (ev?.tipo !== "entrada") throw new Error("não é entrada");
      expect(ev.msg).not.toHaveProperty("responde_a_id_externo");
    }
  });
  it("eco do celular citando também leva responde_a_id_externo", () => {
    const corpo = envelope(
      {
        message: {
          id: "m_2",
          platform: "whatsapp",
          platformMessageId: "wamid.BBB",
          direction: "outgoing",
          text: "respondendo a sua pergunta",
          attachments: [],
          sender: { id: "acc_1" },
          sentAt: "2026-10-28T13:05:00Z",
          source: "whatsapp_business_app",
          replyTo: { platformMessageId: "wamid.AAA" },
        },
      },
      "message.sent",
    );
    const [ev] = a.traduzir(corpo, conexao);
    expect(ev).toMatchObject({
      tipo: "saida_celular",
      msg: { id_externo: "wamid.BBB", responde_a_id_externo: "wamid.AAA" },
    });
  });
  it("status entregue, lido e falhou", () => {
    const base = {
      message: {
        id: "m_2",
        platformMessageId: "wamid.BBB",
        platform: "whatsapp",
        direction: "outgoing",
      },
      statusAt: "2026-10-28T13:06:00Z",
    };
    // o status casa pelo wamid, que é o id gravado no envio (data.messageId) e no eco
    expect(a.traduzir(envelope(base, "message.delivered"), conexao)).toEqual([
      { tipo: "status", id: "wamid.BBB", status: "entregue", momento: "2026-10-28T13:06:00.000Z" },
    ]);
    expect(a.traduzir(envelope(base, "message.read"), conexao)).toEqual([
      { tipo: "status", id: "wamid.BBB", status: "lida", momento: "2026-10-28T13:06:00.000Z" },
    ]);
    // nome herdado do protótipo não vira status
    expect(a.traduzir(envelope(base, "constructor"), conexao)[0]).toMatchObject({
      tipo: "ignorar",
    });
    expect(
      a.traduzir(envelope({ ...base, error: { code: 131026 } }, "message.failed"), conexao)[0],
    ).toMatchObject({ status: "falhou" });
  });
  it("grupo, reação, outra conta e outra plataforma são ignorados", () => {
    const grupo = entrada(
      { text: "oi" },
      { conversation: { id: "c", participantId: "120363000000@g.us" } },
    );
    expect(a.traduzir(grupo, conexao)[0]).toMatchObject({ tipo: "ignorar" });
    expect(a.traduzir(envelope({}, "reaction.received"), conexao)[0]).toMatchObject({
      tipo: "ignorar",
    });
    expect(
      a.traduzir(entrada({ text: "oi" }, { account: { accountId: "outra" } }), conexao)[0],
    ).toMatchObject({ tipo: "ignorar", motivo: "outra_conta" });
    expect(a.traduzir(entrada({ text: "oi", platform: "instagram" }), conexao)[0]).toMatchObject({
      tipo: "ignorar",
    });
  });
  it("contato só com bsuid", () => {
    const corpo = entrada(
      {
        text: "oi",
        sender: {
          id: "BR.13491208655302741918",
          businessScopedUserId: "BR.13491208655302741918",
          name: "Caio",
        },
      },
      { conversation: { id: "conv_9", participantId: "BR.13491208655302741918" } },
    );
    const r = a.traduzir(corpo, conexao);
    expect(r[0]).toMatchObject({
      tipo: "entrada",
      ids: [
        { tipo: "bsuid", valor: "BR.13491208655302741918" },
        { tipo: "zernio_conversa", valor: "conv_9" },
      ],
    });
  });
  it("editada e apagada casam pelo wamid com a original", () => {
    const ed = envelope(
      {
        message: {
          id: "m_1",
          platformMessageId: "wamid.AAA",
          direction: "incoming",
          text: "novo",
          sentAt: "2026-10-28T12:59:58Z",
          sender: { id: "5511999998888" },
        },
        editedAt: "2026-10-28T13:10:00Z",
      },
      "message.edited",
    );
    expect(a.traduzir(ed, conexao)[0]).toMatchObject({
      tipo: "entrada",
      msg: {
        id_externo: "wamid.AAA",
        texto: "novo",
        editada: true,
        momento: "2026-10-28T12:59:58.000Z",
      },
    });
    const ap = envelope(
      {
        message: { id: "m_1", platformMessageId: "wamid.AAA", direction: "incoming", text: "x" },
        deletedAt: "2026-10-28T13:11:00Z",
      },
      "message.deleted",
    );
    expect(a.traduzir(ap, conexao)[0]).toMatchObject({
      tipo: "entrada",
      msg: { id_externo: "wamid.AAA", apagada: true },
    });
  });
  it("edição ou apagamento sem wamid, ou de mensagem nossa, é ignorado", () => {
    const sem = envelope({ message: { id: "m_1", text: "novo" } }, "message.edited");
    expect(a.traduzir(sem, conexao)).toEqual([{ tipo: "ignorar", motivo: "sem_id_plataforma" }]);
    const nossa = envelope(
      { message: { id: "m_1", platformMessageId: "wamid.X", direction: "outgoing", text: "y" } },
      "message.edited",
    );
    expect(a.traduzir(nossa, conexao)).toEqual([{ tipo: "ignorar", motivo: "edicao_saida" }]);
    const apagadaNossa = envelope(
      { message: { id: "m_1", platformMessageId: "wamid.X", direction: "outgoing" } },
      "message.deleted",
    );
    expect(a.traduzir(apagadaNossa, conexao)).toEqual([
      { tipo: "ignorar", motivo: "apagada_saida" },
    ]);
  });
  it("remetente diferente do participante da conversa é tratado como grupo", () => {
    const corpo = entrada(
      { text: "oi", sender: { id: "5511777776666", phoneNumber: "+5511777776666" } },
      { conversation: { id: "conv_g", participantId: "5511999998888" } },
    );
    expect(a.traduzir(corpo, conexao)).toEqual([
      { tipo: "ignorar", motivo: "grupo_ou_transmissao" },
    ]);
    const comGroupId = entrada({ text: "oi", groupId: "g1" });
    expect(a.traduzir(comGroupId, conexao)[0]).toMatchObject({ tipo: "ignorar" });
  });
  it("histórico importado (já lido e antigo) não arma a Ciranda", () => {
    const antiga = entrada({ text: "oi", isRead: true, sentAt: "2026-06-01T10:00:00Z" });
    expect(a.traduzir(antiga, conexao)).toEqual([{ tipo: "ignorar", motivo: "historico" }]);
    // lida, mas recente: entra
    const recente = entrada({ text: "oi", isRead: true });
    expect(a.traduzir(recente, conexao)[0]).toMatchObject({ tipo: "entrada" });
  });
  it("evento de mensagem sem account.accountId é ignorado", () => {
    const corpo = entrada({ text: "oi" }) as Record<string, unknown>;
    delete corpo["account"];
    expect(a.traduzir(corpo, conexao)).toEqual([{ tipo: "ignorar", motivo: "sem_conta" }]);
  });
  it("conexão conectou e desconectou", () => {
    expect(a.traduzir(envelope({}, "account.connected"), conexao)).toEqual([
      { tipo: "conexao", status: "conectada" },
    ]);
    expect(a.traduzir(envelope({}, "account.disconnected"), conexao)).toEqual([
      { tipo: "conexao", status: "desconectada" },
    ]);
  });
  it("corpo lixo vira ignorar sem lançar", () => {
    for (const lixo of [
      null,
      undefined,
      42,
      "texto",
      [],
      {},
      { event: 7 },
      { event: "message.received" },
      { event: "message.received", message: 3 },
    ]) {
      const r = a.traduzir(lixo, conexao);
      expect(r).toHaveLength(1);
      expect(r[0]!.tipo).toBe("ignorar");
    }
  });
});

describe("baixarMidia", () => {
  it("url da Zernio leva o Bearer e devolve os bytes", async () => {
    const f = falso(200, "binario", { "content-type": "application/octet-stream" });
    const url = "https://zernio.com/api/v1/whatsapp/media/md1?accountId=acc_1";
    const r = await a.baixarMidia(url, conexao);
    expect(f).toHaveBeenCalledTimes(1);
    const [u, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(u).toBe(url);
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(`Bearer ${CHAVE}`);
    expect(new TextDecoder().decode(r.bytes)).toBe("binario");
    expect(r.mime).toBe("application/octet-stream");
  });
  it("só o mediaId monta a url com accountId", async () => {
    const f = falso(200, "x");
    await a.baixarMidia("md7", conexao);
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://zernio.com/api/v1/whatsapp/media/md7?accountId=acc_1",
    );
  });
  it("URL https fora da Zernio é baixada sem o Bearer; http é recusado", async () => {
    const f = falso(200, "x", { "content-type": "image/png" });
    const r = await a.baixarMidia("https://outro.exemplo/arquivo", conexao);
    expect(r.mime).toBe("image/png");
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["Authorization"]).toBeUndefined();
    const g = falso(200, "x");
    await expect(a.baixarMidia("http://outro.exemplo/arquivo", conexao)).rejects.toMatchObject({
      definitivo: true,
    });
    expect(g).not.toHaveBeenCalled();
  });
  it("400 é mídia expirada, definitiva; 500 não", async () => {
    falso(400);
    await expect(a.baixarMidia("md1", conexao)).rejects.toMatchObject({
      codigo: "midia_expirada",
      definitivo: true,
    });
    falso(500);
    await expect(a.baixarMidia("md1", conexao)).rejects.toMatchObject({ definitivo: false });
  });
  it("sem Content-Length, o teto vale durante a leitura: o corpo que não acaba para em 25 MB", async () => {
    const { corpo, puxados } = corpoSemFim();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(corpo, { status: 200 })),
    );
    await expect(a.baixarMidia("md1", conexao)).rejects.toMatchObject({
      codigo: "midia_grande_demais",
      definitivo: true,
    });
    expect(puxados()).toBeLessThanOrEqual(27);
  });
  it("acima de 25 MB é midia_grande_demais, definitiva (pelo content-length ou pelo corpo)", async () => {
    const corpoDe = (bytes: Uint8Array<ArrayBuffer>, cab: Record<string, string> = {}) =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(bytes, { status: 200, headers: cab })),
      );
    corpoDe(new Uint8Array(3), { "content-length": String(MAX_BYTES_MIDIA + 1) });
    await expect(a.baixarMidia("md1", conexao)).rejects.toMatchObject({
      codigo: "midia_grande_demais",
      definitivo: true,
    });
    // sem content-length: confere o tamanho real depois de ler
    corpoDe(new Uint8Array(MAX_BYTES_MIDIA + 1));
    await expect(a.baixarMidia("md1", conexao)).rejects.toMatchObject({
      codigo: "midia_grande_demais",
      definitivo: true,
    });
    // no limite, baixa normal
    corpoDe(new Uint8Array(MAX_BYTES_MIDIA), {
      "content-length": String(MAX_BYTES_MIDIA),
      "content-type": "video/mp4",
    });
    const r = await a.baixarMidia("md1", conexao);
    expect(r.bytes.byteLength).toBe(MAX_BYTES_MIDIA);
    expect(r.mime).toBe("video/mp4");
  });
});

describe("enviar", () => {
  const destino = [
    { tipo: "telefone", valor: "5511999998888" },
    { tipo: "zernio_conversa", valor: "conv_1" },
  ] as const;

  it("texto vai para a conversa e devolve o wamid (data.messageId) como id_externo", async () => {
    const f = falso(200, { data: { messageId: "wamid.OUT" } });
    const r = await a.enviar({ destino: [...destino], tipo: "texto", texto: "olá" }, conexao);
    expect(r).toEqual({ id_externo: "wamid.OUT" });
    const [u, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(u).toBe("https://zernio.com/api/v1/inbox/conversations/conv_1/messages");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ accountId: "acc_1", message: "olá" });
    expect((init.headers as Record<string, string>)["Authorization"]).toBe(`Bearer ${CHAVE}`);
  });
  it("mídia: imagem com legenda, documento e áudio ogg", async () => {
    const f = falso(200, { data: { messageId: "wamid.A" } });
    await a.enviar(
      {
        destino: [...destino],
        tipo: "imagem",
        texto: "legenda",
        midia: { url: "https://x/a.jpg", mime: "image/jpeg" },
      },
      conexao,
    );
    await a.enviar(
      {
        destino: [...destino],
        tipo: "documento",
        midia: { url: "https://x/a.pdf", mime: "application/pdf", nome: "a.pdf" },
      },
      conexao,
    );
    const r = await a.enviar(
      {
        destino: [...destino],
        tipo: "audio",
        midia: { url: "https://x/a.ogg", mime: "audio/ogg" },
      },
      conexao,
    );
    expect(r).toEqual({ id_externo: "wamid.A" });
    const corpos = f.mock.calls.map((c) =>
      JSON.parse((c as unknown as [string, RequestInit])[1].body as string),
    );
    expect(corpos[0]).toEqual({
      accountId: "acc_1",
      attachmentUrl: "https://x/a.jpg",
      attachmentType: "image",
      message: "legenda",
    });
    expect(corpos[1]).toEqual({
      accountId: "acc_1",
      attachmentUrl: "https://x/a.pdf",
      attachmentType: "file",
      attachmentName: "a.pdf",
    });
    expect(corpos[2]).toEqual({
      accountId: "acc_1",
      attachmentUrl: "https://x/a.ogg",
      attachmentType: "audio",
      voiceNote: true,
    });
  });
  // Regressão do áudio da Ciranda (decisão da sessão da voz): nota de voz, sem legenda.
  it("áudio ogg/opus sai como nota de voz", async () => {
    const f = falso(200, { data: { messageId: "wamid.V" } });
    await a.enviar(
      {
        destino: [...destino],
        tipo: "audio",
        texto: "transcrição da fala",
        midia: { url: "https://x/v.ogg", mime: "audio/ogg; codecs=opus" },
      },
      conexao,
    );
    const corpo = JSON.parse(
      (f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(corpo).toMatchObject({
      attachmentUrl: "https://x/v.ogg",
      attachmentType: "audio",
      voiceNote: true,
    });
  });
  it("áudio com texto no pedido não manda legenda", async () => {
    const f = falso(200, { data: { messageId: "wamid.V" } });
    await a.enviar(
      {
        destino: [...destino],
        tipo: "audio",
        texto: "transcrição da fala",
        midia: { url: "https://x/v.ogg", mime: "audio/ogg; codecs=opus" },
      },
      conexao,
    );
    const corpo = JSON.parse(
      (f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(corpo).not.toHaveProperty("message");
  });
  it("citando: respondeA vai em replyTo no texto e na mídia; nulo ou vazio não manda", async () => {
    const f = falso(200, { data: { messageId: "wamid.OUT" } });
    await a.enviar(
      { destino: [...destino], tipo: "texto", texto: "respondendo", respondeA: " wamid.AAA " },
      conexao,
    );
    await a.enviar(
      {
        destino: [...destino],
        tipo: "imagem",
        texto: "segue",
        midia: { url: "https://x/a.jpg", mime: "image/jpeg" },
        respondeA: "wamid.BBB",
      },
      conexao,
    );
    await a.enviar({ destino: [...destino], tipo: "texto", texto: "sem" }, conexao);
    for (const respondeA of [null, "", "  "]) {
      await a.enviar({ destino: [...destino], tipo: "texto", texto: "sem", respondeA }, conexao);
    }
    const corpos = f.mock.calls.map((c) =>
      JSON.parse((c as unknown as [string, RequestInit])[1].body as string),
    );
    expect(corpos[0]).toEqual({ accountId: "acc_1", message: "respondendo", replyTo: "wamid.AAA" });
    expect(corpos[1]).toEqual({
      accountId: "acc_1",
      attachmentUrl: "https://x/a.jpg",
      attachmentType: "image",
      message: "segue",
      replyTo: "wamid.BBB",
    });
    for (const corpo of corpos.slice(2)) {
      expect(corpo).toEqual({ accountId: "acc_1", message: "sem" });
    }
  });
  it("manda a Idempotency-Key com o id da mensagem; 409 é passageiro", async () => {
    const f = falso(200, { data: { messageId: "wamid.OUT" } });
    await a.enviar(
      { destino: [...destino], tipo: "texto", texto: "olá", chave: "msg-uuid-1" },
      conexao,
    );
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("msg-uuid-1");
    falso(409, { error: "in progress" });
    await expect(
      a.enviar({ destino: [...destino], tipo: "texto", texto: "x", chave: "k" }, conexao),
    ).rejects.toMatchObject({ definitivo: false });
  });
  it("422 com a Idempotency-Key depois da 1ª tentativa: envio incerto (pode ter saído)", async () => {
    const pedido = {
      destino: [...destino],
      tipo: "texto" as const,
      texto: "olá",
      chave: "msg-uuid-1",
    };
    falso(422, { error: "Idempotency key reused with different body" });
    await expect(a.enviar({ ...pedido, tentativa: 2 }, conexao)).rejects.toMatchObject({
      codigo: ERRO_ENVIO_INCERTO,
      definitivo: false,
    });
    // na 1ª tentativa (ou sem chave), o 422 é recusa comum: definitivo
    falso(422, { error: "invalid" });
    await expect(a.enviar({ ...pedido, tentativa: 1 }, conexao)).rejects.toMatchObject({
      codigo: "zernio_http_422",
      definitivo: true,
    });
    falso(422, { error: "invalid" });
    await expect(a.enviar({ ...pedido }, conexao)).rejects.toMatchObject({
      codigo: "zernio_http_422",
    });
    falso(422, { error: "invalid" });
    await expect(
      a.enviar({ destino: [...destino], tipo: "texto", texto: "x", tentativa: 3 }, conexao),
    ).rejects.toMatchObject({ codigo: "zernio_http_422", definitivo: true });
  });
  it("422 depois de uma resposta de erro da Zernio na tentativa anterior: recusa comum (definitivo)", async () => {
    const pedido = {
      destino: [...destino],
      tipo: "texto" as const,
      texto: "olá",
      chave: "msg-uuid-1",
      respondeA: "wamid.CITADA",
    };
    // sem 2xx a Zernio não guardou a chave: o 422 é validação e o ciclo tenta sem a citação
    for (const erroAnterior of [
      "zernio_http_503",
      "zernio_http_500",
      "zernio_http_408",
      "limite_de_chamadas",
      "limite_destinatario",
      "limite_meta_130429",
    ]) {
      falso(422, { error: "replyTo not found" });
      await expect(
        a.enviar({ ...pedido, tentativa: 2, erroAnterior }, conexao),
      ).rejects.toMatchObject({ codigo: "zernio_http_422", definitivo: true });
    }
    // o anterior pode ter sido aceito: continua incerto
    for (const erroAnterior of [
      null,
      "",
      "tempo_esgotado",
      "falha_de_rede",
      "sem_tempo",
      "erro_interno",
      "zernio_http_409",
      "envio_incerto",
    ]) {
      falso(422, { error: "Idempotency key reused with different body" });
      await expect(
        a.enviar({ ...pedido, tentativa: 3, erroAnterior }, conexao),
      ).rejects.toMatchObject({ codigo: ERRO_ENVIO_INCERTO, definitivo: false });
    }
  });
  it("400 com 131056 (limite por destinatário) é passageiro; outro 400 continua definitivo", async () => {
    for (const corpo of [
      { error: "Too many messages", code: 131056 },
      { error: "x", code: "platform_api_error", platformError: { code: 131056 } },
    ]) {
      falso(400, corpo);
      await expect(
        a.enviar({ destino: [...destino], tipo: "texto", texto: "x" }, conexao),
      ).rejects.toMatchObject({ codigo: "limite_destinatario", definitivo: false });
    }
    falso(400, { error: "x", platformError: { code: 131047 } });
    await expect(
      a.enviar({ destino: [...destino], tipo: "texto", texto: "x" }, conexao),
    ).rejects.toMatchObject({ definitivo: true });
  });
  it("sem conversa da Zernio falha de forma definitiva sem chamar", async () => {
    const f = falso(200);
    await expect(
      a.enviar(
        { destino: [{ tipo: "telefone", valor: "5511" }], tipo: "texto", texto: "oi" },
        conexao,
      ),
    ).rejects.toMatchObject({ definitivo: true });
    expect(f).not.toHaveBeenCalled();
  });
  it("400 definitivo; 429, 408 e 500 não; rede não", async () => {
    const pedido = { destino: [...destino], tipo: "texto" as const, texto: "oi" };
    for (const [status, definitivo] of [
      [400, true],
      [401, true],
      [429, false],
      [408, false],
      [500, false],
    ] as const) {
      falso(status, { error: "x" });
      const e = await a.enviar(pedido, conexao).catch((x) => x);
      expect(e).toBeInstanceOf(ErroGateway);
      expect(e.definitivo).toBe(definitivo);
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error(`falha com ${CHAVE}`);
      }),
    );
    const e = await a.enviar(pedido, conexao).catch((x) => x);
    expect(e).toBeInstanceOf(ErroGateway);
    expect(e.definitivo).toBe(false);
    expect(e.message).not.toContain(CHAVE);
  });
});

describe("marcarLidaEDigitando", () => {
  const p = {
    destino: [{ tipo: "zernio_conversa" as const, valor: "conv_1" }],
    ids_externos: ["wamid.AAA"],
  };
  it("chama o endpoint de digitando", async () => {
    const f = falso(200, { success: true });
    await a.marcarLidaEDigitando(p, conexao);
    const [u, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(u).toBe("https://zernio.com/api/v1/inbox/conversations/conv_1/typing");
    expect(JSON.parse(init.body as string)).toEqual({ accountId: "acc_1" });
  });
  it("falha não lança", async () => {
    falso(500);
    await expect(a.marcarLidaEDigitando(p, conexao)).resolves.toBeUndefined();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("rede");
      }),
    );
    await expect(a.marcarLidaEDigitando(p, conexao)).resolves.toBeUndefined();
    await expect(
      a.marcarLidaEDigitando({ destino: [], ids_externos: [] }, conexao),
    ).resolves.toBeUndefined();
  });
});

describe("marcarLida (só o lido)", () => {
  it("a Zernio não tem lido sem digitando: sem marcarLida, marcarSoLida não chama nada", async () => {
    expect(a.marcarLida).toBeUndefined();
    const f = falso(200, { success: true });
    const r = await marcarSoLida(
      a,
      { destino: [{ tipo: "zernio_conversa", valor: "conv_1" }], ids_externos: ["wamid.AAA"] },
      conexao,
    );
    expect(r).toBe(false);
    // nunca cai no endpoint de digitando
    expect(f).not.toHaveBeenCalled();
  });
});

// ---------- webhooks: a posse estrita (spec, §4.1) ----------

const REF = "abcdefghij0123456789";
const REF_OUTRO = "zzzzzzzzzz9876543210";
const POSSE = { ref: REF };
/** Outra cópia da Ciranda com a mesma chave: o id começa igual (o nome "Ciranda 11111111" colide). */
const ID_OUTRA = "11111111-9999-4999-8999-999999999999";
const URL_SITE = `https://app.exemplo.com.br/api/public/whatsapp/zernio/${conexao.id}`;
const URL_PREVIA = `https://id-preview--abc.lovable.app/api/public/whatsapp/zernio/${conexao.id}`;
const URL_EDGE = `https://${REF}.supabase.co/functions/v1/nina-whatsapp/zernio/${conexao.id}`;

type PedidoZernio = { metodo: string; url: string; corpo: Record<string, unknown> | undefined };

/**
 * A Zernio falsa: cada GET /webhooks/settings devolve a próxima lista (a última se repete); PUT e
 * POST respondem statusEscrita. "rede" no lugar da lista derruba a conexão.
 */
function zernioFalsa(
  listas: unknown[],
  opcoes: { statusLista?: number; statusEscrita?: number } = {},
) {
  const pedidos: PedidoZernio[] = [];
  let leituras = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string, init?: RequestInit) => {
      const metodo = init?.method ?? "GET";
      pedidos.push({
        metodo,
        url: u,
        corpo: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined,
      });
      if (metodo === "GET") {
        const lista = listas[Math.min(leituras, listas.length - 1)];
        leituras += 1;
        if (lista === "rede") throw new TypeError("falhou");
        if (lista === "corpo_quebrado") {
          return {
            status: 200,
            text: async () => {
              throw new TypeError("terminated");
            },
          } as unknown as Response;
        }
        return new Response(JSON.stringify(lista), { status: opcoes.statusLista ?? 200 });
      }
      return new Response("{}", { status: opcoes.statusEscrita ?? 200 });
    }),
  );
  return {
    pedidos,
    escritas: () => pedidos.filter((p) => p.metodo !== "GET"),
    metodos: () => pedidos.map((p) => p.metodo),
  };
}

function item(id: string, url: string | undefined, extra: Record<string, unknown> = {}) {
  return {
    _id: id,
    ...(url === undefined ? {} : { url }),
    accountIds: ["acc_1"],
    isActive: true,
    ...extra,
  };
}

/** Os webhooks da outra cópia (mesma chave, mesma conta, mesmo nome) e de um terceiro. */
const DA_OUTRA_COPIA = [
  item("b_site", `https://copia-b.lovable.app/api/public/whatsapp/zernio/${ID_OUTRA}`, {
    name: "Ciranda 11111111",
  }),
  item("b_edge", `https://${REF_OUTRO}.supabase.co/functions/v1/nina-whatsapp/zernio/${ID_OUTRA}`, {
    name: "Ciranda 11111111",
  }),
  // o id desta conexão no host de outro ref: não é desta cópia
  item(
    "b_ref",
    `https://${REF_OUTRO}.supabase.co/functions/v1/nina-whatsapp/zernio/${conexao.id}`,
    {
      name: "Ciranda 11111111",
    },
  ),
  // o nome igual sem URL nenhuma
  item("b_nome", undefined, { name: "Ciranda 11111111" }),
  { _id: "terceiro", name: "n8n", url: "https://n8n.exemplo/hook", accountIds: [], isActive: true },
];

/** URLs com o id desta conexão que não provam nada (§4.1: sem substring, sufixo, escape...). */
const AMBIGUAS = [
  `${URL_SITE}/`,
  `${URL_SITE}-b`,
  `${URL_SITE}?t=abc`,
  `${URL_SITE}#x`,
  `${URL_SITE}?`,
  `http://app.exemplo.com.br/api/public/whatsapp/zernio/${conexao.id}`,
  `https://App.Exemplo.com.br/api/public/whatsapp/zernio/${conexao.id}`,
  `https://app.exemplo.com.br:8443/api/public/whatsapp/zernio/${conexao.id}`,
  `https://user@app.exemplo.com.br/api/public/whatsapp/zernio/${conexao.id}`,
  `https://app.exemplo.com.br/x/api/public/whatsapp/zernio/${conexao.id}`,
  `https://app.exemplo.com.br//api/public/whatsapp/zernio/${conexao.id}`,
  `https://app.exemplo.com.br/api/public/whatsapp%2Fzernio/${conexao.id}`,
  `https://app.exemplo.com.br/api/public/whatsapp/zernio/%31${conexao.id.slice(1)}`,
  `https://app.exemplo.com.br/api/public/whatsapp/evolution/${conexao.id}`,
  `https://app.exemplo.com.br/api/public/../public/whatsapp/zernio/${conexao.id}`,
  `https://app.exemplo.com.br\\api/public/whatsapp/zernio/${conexao.id}`,
  `https://outro.exemplo/hook?u=/api/public/whatsapp/zernio/${conexao.id}`,
  `https://${REF}.supabase.co/api/public/whatsapp/zernio/${conexao.id}`,
  `https://app.exemplo.com.br/functions/v1/nina-whatsapp/zernio/${conexao.id}`,
  `https://${REF}.supabase.co:443/functions/v1/nina-whatsapp/zernio/${conexao.id}`,
  `https://${REF}.supabase.co.evil.com/functions/v1/nina-whatsapp/zernio/${conexao.id}`,
  ` ${URL_SITE}`,
];

describe("configurarWebhook", () => {
  const url = URL_SITE;

  it("sem nenhum nosso: cria (POST) escopado só à conta desta conexão", async () => {
    const z = zernioFalsa([{ webhooks: DA_OUTRA_COPIA }]);
    await a.configurarWebhook!(conexao, url, POSSE);
    expect(z.metodos()).toEqual(["GET", "POST"]);
    const [post] = z.escritas();
    expect(post!.url).toBe("https://zernio.com/api/v1/webhooks/settings");
    expect(post!.corpo).toMatchObject({ url, secret: SEGREDO, accountIds: ["acc_1"] });
    expect(post!.corpo).not.toHaveProperty("webhookId");
    expect(post!.corpo!["events"]).toContain("message.received");
    expect(post!.corpo!["events"]).toContain("message.read");
  });

  it("atualiza com PUT o nosso da URL exata, sem reler a lista quando não há sobra", async () => {
    const z = zernioFalsa([[item("w1", url)]]);
    await a.configurarWebhook!(conexao, url, POSSE);
    expect(z.metodos()).toEqual(["GET", "PUT"]);
    expect(z.escritas()[0]!.corpo).toMatchObject({
      webhookId: "w1",
      url,
      secret: SEGREDO,
      accountIds: ["acc_1"],
      isActive: true,
    });
  });

  it.each([
    ["a prévia (outra origem do site)", URL_PREVIA],
    ["a edge do ref próprio", URL_EDGE],
  ])("reaproveita o nosso de outro endereço: %s", async (_nome, outro) => {
    const z = zernioFalsa([
      { data: [...DA_OUTRA_COPIA, item("w_meu", outro, { isActive: false })] },
    ]);
    await a.configurarWebhook!(conexao, url, POSSE);
    expect(z.metodos()).toEqual(["GET", "PUT"]);
    expect(z.escritas()[0]!.corpo).toMatchObject({ webhookId: "w_meu", url, isActive: true });
  });

  it("prefere a URL exata; depois do sucesso relê a lista e desativa só as sobras ainda nossas", async () => {
    const lista = [
      item("w_previa", URL_PREVIA),
      ...DA_OUTRA_COPIA,
      item("w_exata", url),
      item("w_edge", URL_EDGE),
      item("w_desligada", URL_SITE, { isActive: false }),
    ];
    // na releitura, a da prévia perdeu a prova (outra conta entrou no escopo): fica
    const relida = lista.map((i) =>
      i._id === "w_previa" ? { ...i, accountIds: ["acc_1", "acc_2"] } : i,
    );
    const z = zernioFalsa([{ webhooks: lista }, { webhooks: relida }]);
    await a.configurarWebhook!(conexao, url, POSSE);
    expect(z.metodos()).toEqual(["GET", "PUT", "GET", "PUT"]);
    expect(z.escritas().map((p) => p.corpo)).toEqual([
      expect.objectContaining({ webhookId: "w_exata", isActive: true }),
      { webhookId: "w_edge", isActive: false },
    ]);
  });

  it("a releitura que falha não desativa nada e não derruba o salvar", async () => {
    const z = zernioFalsa([[item("w_exata", url), item("w_previa", URL_PREVIA)], "rede"]);
    await a.configurarWebhook!(conexao, url, POSSE);
    expect(z.metodos()).toEqual(["GET", "PUT", "GET"]);
  });

  it("duas cópias com a mesma chave, a mesma conta e o mesmo nome: nada da outra é tocado", async () => {
    const z = zernioFalsa([{ webhooks: DA_OUTRA_COPIA }]);
    await a.configurarWebhook!(conexao, url, POSSE);
    const ids = z.escritas().map((p) => p.corpo!["webhookId"]);
    expect(ids).toEqual([undefined]);
    // a outra cópia, com o próprio ref, também não reconhece os desta
    const outra: ConexaoServidor = { ...conexao, id: ID_OUTRA };
    const z2 = zernioFalsa([{ webhooks: [item("a_site", URL_SITE), item("a_edge", URL_EDGE)] }]);
    await a.configurarWebhook!(
      outra,
      `https://copia-b.lovable.app/api/public/whatsapp/zernio/${ID_OUTRA}`,
      {
        ref: REF_OUTRO,
      },
    );
    expect(z2.metodos()).toEqual(["GET", "POST"]);
  });

  it.each(AMBIGUAS)("URL ambígua não prova posse: %s", async (ambigua) => {
    const z = zernioFalsa([[item("w_amb", ambigua, { name: "Ciranda 11111111" })]]);
    await a.configurarWebhook!(conexao, url, POSSE);
    expect(z.metodos()).toEqual(["GET", "POST"]);
  });

  it("sem ref, o endereço da edge não é reconhecido (nunca outro ref no lugar)", async () => {
    const z = zernioFalsa([[item("w_edge", URL_EDGE)]]);
    await a.configurarWebhook!(conexao, url, { ref: null });
    expect(z.metodos()).toEqual(["GET", "POST"]);
  });

  it.each([
    ["ausente", undefined],
    ["nulo", null],
    ["vazio", []],
  ])(
    "o endereço desta conexão com o escopo %s é nosso (a prova é o endereço): o PUT grava a conta",
    async (_nome, contas) => {
      const semEscopo: Record<string, unknown> = { _id: "w_meu", url: URL_EDGE, isActive: false };
      if (contas !== undefined) semEscopo["accountIds"] = contas;
      const z = zernioFalsa([[semEscopo, ...DA_OUTRA_COPIA]]);
      await a.configurarWebhook!(conexao, url, POSSE);
      expect(z.metodos()).toEqual(["GET", "PUT"]);
      expect(z.escritas()[0]!.corpo).toMatchObject({
        webhookId: "w_meu",
        url,
        accountIds: ["acc_1"],
        isActive: true,
      });
    },
  );

  it.each([
    ["com outra conta", ["acc_outra"]],
    ["com várias contas", ["acc_1", "acc_2"]],
    ["fora do formato", "acc_1"],
  ])(
    "o endereço desta conexão com o escopo explícito %s: não mexe, não duplica e avisa (webhook_em_conflito)",
    async (_nome, contas) => {
      const comEscopo = { _id: "w_sem_prova", url: URL_EDGE, isActive: true, accountIds: contas };
      if (contas === undefined) delete (comEscopo as Record<string, unknown>)["accountIds"];
      const z = zernioFalsa([[comEscopo, ...DA_OUTRA_COPIA]]);
      await expect(a.configurarWebhook!(conexao, url, POSSE)).rejects.toMatchObject({
        codigo: "webhook_em_conflito",
      });
      expect(z.metodos()).toEqual(["GET"]);
    },
  );

  it("o endereço desta conexão sem id também não se prova: avisa sem duplicar", async () => {
    const z = zernioFalsa([[{ url, accountIds: ["acc_1"], isActive: true }]]);
    await expect(a.configurarWebhook!(conexao, url, POSSE)).rejects.toMatchObject({
      codigo: "webhook_em_conflito",
    });
    expect(z.metodos()).toEqual(["GET"]);
  });

  it("com um nosso provado e outro do mesmo endereço com escopo incompatível: avisa, sem escrever (o provado não vira duplicata)", async () => {
    for (const contas of [["acc_outra"], ["acc_1", "acc_2"]]) {
      const z = zernioFalsa([
        [item("w_meu", url), item("w_sem_prova", URL_PREVIA, { accountIds: contas })],
      ]);
      await expect(a.configurarWebhook!(conexao, url, POSSE)).rejects.toMatchObject({
        codigo: "webhook_em_conflito",
      });
      expect(z.metodos()).toEqual(["GET"]);
    }
  });

  it.each([
    ["HTTP 500", [[]], { statusLista: 500 }],
    ["HTTP 401", [[]], { statusLista: 401 }],
    ["resposta que não é lista", [{ ok: true }], {}],
    ["rede", ["rede"], {}],
    ["corpo que falha na leitura", ["corpo_quebrado"], {}],
  ] as const)(
    "lista que falha (%s) não autoriza escrita às cegas",
    async (_nome, listas, opcoes) => {
      const z = zernioFalsa([...listas], opcoes);
      await expect(a.configurarWebhook!(conexao, url, POSSE)).rejects.toBeInstanceOf(ErroGateway);
      expect(z.metodos()).toEqual(["GET"]);
    },
  );

  it("erro da Zernio no PUT ou no POST lança ErroGateway", async () => {
    zernioFalsa([[]], { statusEscrita: 401 });
    await expect(a.configurarWebhook!(conexao, url, POSSE)).rejects.toBeInstanceOf(ErroGateway);
    zernioFalsa([[item("w1", url)]], { statusEscrita: 500 });
    await expect(a.configurarWebhook!(conexao, url, POSSE)).rejects.toMatchObject({
      codigo: "zernio_http_500",
    });
  });
});

describe("desligarWebhook", () => {
  it("desativa só os nossos com a prova (o antigo, a prévia e a edge do ref próprio)", async () => {
    const z = zernioFalsa([
      {
        webhooks: [
          item("w_site", URL_SITE),
          ...DA_OUTRA_COPIA,
          item("w_previa", URL_PREVIA),
          item("w_edge", URL_EDGE),
          item("w_ja_desligado", URL_SITE, { isActive: false }),
        ],
      },
    ]);
    await a.desligarWebhook!(conexao, POSSE);
    expect(z.pedidos[0]).toMatchObject({
      metodo: "GET",
      url: "https://zernio.com/api/v1/webhooks/settings",
    });
    for (const p of z.escritas()) {
      expect(p.url).toBe("https://zernio.com/api/v1/webhooks/settings");
      expect(p.metodo).toBe("PUT");
    }
    expect(z.escritas().map((p) => p.corpo)).toEqual([
      { webhookId: "w_site", isActive: false },
      { webhookId: "w_previa", isActive: false },
      { webhookId: "w_edge", isActive: false },
    ]);
  });

  it("duas cópias com a mesma chave: desconectar esta não toca a outra (nem o nome igual)", async () => {
    const z = zernioFalsa([{ webhooks: DA_OUTRA_COPIA }]);
    await a.desligarWebhook!(conexao, POSSE);
    expect(z.metodos()).toEqual(["GET"]);
  });

  it.each(AMBIGUAS)("URL ambígua não é desligada: %s", async (ambigua) => {
    const z = zernioFalsa([[item("w_amb", ambigua, { name: "Ciranda 11111111" })]]);
    await a.desligarWebhook!(conexao, POSSE);
    expect(z.metodos()).toEqual(["GET"]);
  });

  it("sem ref, a edge não é desligada", async () => {
    const z = zernioFalsa([[item("w_edge", URL_EDGE)]]);
    await a.desligarWebhook!(conexao, { ref: null });
    expect(z.metodos()).toEqual(["GET"]);
  });

  it("o endereço desta conexão sem escopo (ausente ou vazio) é desligado como os outros nossos", async () => {
    for (const contas of [undefined, null, []]) {
      const semEscopo: Record<string, unknown> = {
        _id: "w_sem_escopo",
        url: URL_SITE,
        isActive: true,
      };
      if (contas !== undefined) semEscopo["accountIds"] = contas;
      const z = zernioFalsa([[item("w_edge", URL_EDGE), semEscopo, ...DA_OUTRA_COPIA]]);
      await a.desligarWebhook!(conexao, POSSE);
      expect(z.escritas().map((p) => p.corpo)).toEqual([
        { webhookId: "w_edge", isActive: false },
        { webhookId: "w_sem_escopo", isActive: false },
      ]);
    }
  });

  it("o endereço desta conexão com escopo explícito incompatível fica e lança posse_indeterminada (o Desconectar avisa)", async () => {
    for (const contas of [["acc_outra"], ["acc_1", "acc_2"], "acc_1"]) {
      const semProva: Record<string, unknown> = {
        _id: "w_sem_prova",
        url: URL_SITE,
        isActive: true,
      };
      if (contas !== undefined) semProva["accountIds"] = contas;
      const z = zernioFalsa([[item("w_edge", URL_EDGE), semProva]]);
      await expect(a.desligarWebhook!(conexao, POSSE)).rejects.toMatchObject({
        codigo: "posse_indeterminada",
      });
      expect(z.escritas().map((p) => p.corpo)).toEqual([{ webhookId: "w_edge", isActive: false }]);
    }
  });

  it("lista que falha ou indeterminada é lançada, sem PUT", async () => {
    for (const [listas, opcoes] of [
      [[[]], { statusLista: 401 }],
      [[{ ok: true }], {}],
      [["rede"], {}],
      [["corpo_quebrado"], {}],
    ] as const) {
      const z = zernioFalsa([...listas], opcoes);
      await expect(a.desligarWebhook!(conexao, POSSE)).rejects.toBeInstanceOf(ErroGateway);
      expect(z.metodos()).toEqual(["GET"]);
    }
  });

  it("falha HTTP no PUT é lançada", async () => {
    zernioFalsa([[item("w_site", URL_SITE)]], { statusEscrita: 500 });
    await expect(a.desligarWebhook!(conexao, POSSE)).rejects.toMatchObject({
      codigo: "zernio_http_500",
    });
  });

  it("conexão sem apiKey é inválida, sem chamar a Zernio", async () => {
    const z = zernioFalsa([[]]);
    await expect(
      a.desligarWebhook!({ ...conexao, segredos: { webhookSecret: SEGREDO } }, POSSE),
    ).rejects.toMatchObject({ codigo: "conexao_invalida" });
    expect(z.pedidos).toHaveLength(0);
  });
});

describe("Trocar e Desconectar (desligarWebhookDaConexao) com a outra cópia na mesma chave", () => {
  it("só os desta conexão saem; os da outra cópia e o nome igual ficam", async () => {
    const z = zernioFalsa([
      { webhooks: [...DA_OUTRA_COPIA, item("w_site", URL_SITE), item("w_edge", URL_EDGE)] },
    ]);
    const r = await desligarWebhookDaConexao(async () => conexao, conexao.id, POSSE);
    expect(r).toEqual({ gateway: "zernio", resultado: "desligado" });
    expect(z.escritas().map((p) => p.corpo)).toEqual([
      { webhookId: "w_site", isActive: false },
      { webhookId: "w_edge", isActive: false },
    ]);
  });

  it("o endereço desta conexão com escopo de outra conta vira nao_desligado, com a causa", async () => {
    zernioFalsa([[{ _id: "w", url: URL_SITE, accountIds: ["acc_outra"], isActive: true }]]);
    const r = await desligarWebhookDaConexao(async () => conexao, conexao.id, POSSE);
    expect(r).toEqual({
      gateway: "zernio",
      resultado: "nao_desligado",
      causa: "posse_indeterminada",
    });
  });
});

/** Um corpo sem Content-Length que nunca acaba (1 MiB por pedaço): o arrayBuffer() não voltaria. */
function corpoSemFim() {
  let puxados = 0;
  const corpo = new ReadableStream<Uint8Array>({
    pull(c) {
      puxados++;
      c.enqueue(new Uint8Array(1024 * 1024));
    },
  });
  return { corpo, puxados: () => puxados };
}
