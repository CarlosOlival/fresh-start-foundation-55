// @vitest-environment node
// Documentos no Contexto, versão 2 (spec; migrations
// nina_contexto_documentos_1, _2 e _3): a tabela contexto_documentos (descrição e tokens, gravada
// só pelo servidor), a chave 'documentos' do contexto_salvar, o contexto_restaurar com os
// documentos e as regras do bucket privado 'contexto'.
import { describe, it } from "vitest";
import { montarBase, TEMPO_TESTE, usarBanco, type Banco } from "./montar";

const SALVAR = "select public.contexto_salvar($1, $2::jsonb) as r";
const RESTAURAR = "select public.contexto_restaurar($1) as r";
const INSERIR = `insert into public.contexto_documentos (id, nome, mime, tamanho, descricao, tokens)
                 values ($1, $2, $3, $4, $5, $6)`;

// 1ª conta vira admin pelo gatilho; as outras recebem membro direto (como o servidor faz).
async function equipe(t: Banco) {
  const uAdmin = await t.criarUsuario("admin@empresa.exemplo", "Admin");
  const uAdmin2 = await t.criarUsuario("admin2@empresa.exemplo", "Admin Dois");
  const uAtend = await t.criarUsuario("atendente@empresa.exemplo", "Atendente");
  const uFora = await t.criarUsuario("fora@empresa.exemplo", "Sem convite");
  await t.sql(
    `insert into public.membros (user_id, nome, email, papel) values ($1, 'Admin Dois', 'admin2@empresa.exemplo', 'admin')`,
    [uAdmin2],
  );
  await t.sql(
    `insert into public.membros (user_id, nome, email, papel) values ($1, 'Atendente', 'atendente@empresa.exemplo', 'atendente')`,
    [uAtend],
  );
  return { uAdmin, uAdmin2, uAtend, uFora };
}

/** Registra um documento como o servidor (service_role) e devolve o id. */
async function documento(t: Banco, descricao = "Tabela de preços dos planos.") {
  const id = crypto.randomUUID();
  await t.como("service_role", null, (q) =>
    q(INSERIR, [id, "tabela.pdf", "application/pdf", 2048, descricao, 1500]),
  );
  return id;
}

async function documentosDaAtual(t: Banco): Promise<string[]> {
  const [l] = await t.sql(
    "select documentos from public.contexto_versoes order by id desc limit 1",
  );
  return l.documentos;
}

const base = await montarBase();
const t = usarBanco(base);

describe("banco: documentos do Contexto", { timeout: TEMPO_TESTE }, () => {
  it("estrutura: sem texto e sem a função de registro da versão 1; descrição e tokens no lugar", async () => {
    const colunas = await t.sql(
      `select column_name, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'contexto_documentos' order by ordinal_position`,
    );
    t.igual(
      colunas.map((c) => c.column_name),
      [
        "id",
        "nome",
        "mime",
        "tamanho",
        "criado_por",
        "criado_em",
        "descricao",
        "tokens",
        "miniatura",
      ],
      "colunas",
    );
    t.igual(
      colunas.filter((c) => ["descricao", "tokens"].includes(c.column_name)).map((c) => c.is_nullable),
      ["NO", "NO"],
      "obrigatórias",
    );
    const [{ existe }] = await t.sql(
      `select to_regprocedure('public.contexto_documento_registrar(uuid, text, text, integer, text)') is not null as existe`,
    );
    t.igual(existe, false, "a função de registro saiu");
  });

  it("miniatura: opcional; só data URL de imagem (JPEG, PNG ou WebP) de até 60 mil letras", async () => {
    const com = `insert into public.contexto_documentos (id, nome, mime, tamanho, descricao, tokens, miniatura)
                 values ($1, 'a.pdf', 'application/pdf', 10, 'ok', 10, $2)`;
    await t.como("service_role", null, async (q) => {
      await q(com, [crypto.randomUUID(), null]);
      await q(com, [crypto.randomUUID(), "data:image/jpeg;base64,/9j/4AAQSkZJRg=="]);
      await t.erro(q(com, [crypto.randomUUID(), "data:text/html;base64,PHNjcmlwdD4="]), "check");
      await t.erro(q(com, [crypto.randomUUID(), "https://exemplo.com/a.png"]), "check");
      await t.erro(
        q(com, [crypto.randomUUID(), `data:image/png;base64,${"A".repeat(60_000)}`]),
        "check",
      );
    });
  });

  it("permissões: só o servidor grava; membro só lê; ninguém muda", async () => {
    const [g] = await t.sql(
      `select has_table_privilege('authenticated', 'public.contexto_documentos', 'select') as le,
              has_table_privilege('authenticated', 'public.contexto_documentos', 'insert') as grava,
              has_table_privilege('service_role', 'public.contexto_documentos', 'insert') as servidor_grava,
              has_table_privilege('service_role', 'public.contexto_documentos', 'update') as servidor_muda,
              has_table_privilege('service_role', 'public.contexto_documentos', 'delete') as servidor_apaga,
              has_table_privilege('anon', 'public.contexto_documentos', 'select') as anon_le`,
    );
    t.igual(
      g,
      {
        le: true,
        grava: false,
        servidor_grava: true,
        servidor_muda: false,
        servidor_apaga: false,
        anon_le: false,
      },
      "grants",
    );
  });

  it("registro: descrição de 1 a 300 letras, tokens de 1 a 300 mil, tipo e tamanho conferidos", async () => {
    await t.como("service_role", null, async (q) => {
      const id = () => crypto.randomUUID();
      await t.erro(q(INSERIR, [id(), "a.pdf", "application/pdf", 10, "", 10]), "check");
      await t.erro(q(INSERIR, [id(), "a.pdf", "application/pdf", 10, "x".repeat(301), 10]), "check");
      await t.erro(q(INSERIR, [id(), "a.pdf", "application/pdf", 10, "ok", 0]), "check");
      await t.erro(q(INSERIR, [id(), "a.pdf", "application/pdf", 10, "ok", 300_001]), "check");
      await t.erro(q(INSERIR, [id(), "a.docx", "application/msword", 10, "ok", 10]), "check");
      await t.erro(q(INSERIR, [id(), "a.pdf", "application/pdf", 10_485_761, "ok", 10]), "check");
      await q(INSERIR, [id(), "a.pdf", "application/pdf", 10, "x".repeat(300), 300_000]);
    });
  });

  it("leitura: membro lê (inclusive o atendente); quem não é membro não lê; o admin não grava direto", async () => {
    const { uAdmin, uAtend, uFora } = await equipe(t);
    const id = await documento(t);
    await t.como("authenticated", uAtend, async (q) => {
      t.igual(
        await q("select id, descricao, tokens from public.contexto_documentos"),
        [{ id, descricao: "Tabela de preços dos planos.", tokens: 1500 }],
        "atendente lê",
      );
    });
    await t.como("authenticated", uFora, async (q) => {
      t.igual((await q("select id from public.contexto_documentos")).length, 0, "fora não lê");
    });
    await t.como("authenticated", uAdmin, async (q) => {
      await t.erro(
        q(INSERIR, [crypto.randomUUID(), "x.txt", "text/plain", 1, "x", 1]),
        "permission denied",
      );
    });
  });

  it("salvar: a lista de documentos vira versão, na ordem; os campos de antes ficam; restaurar traz os documentos", async () => {
    const { uAdmin } = await equipe(t);
    const d1 = await documento(t, "primeiro");
    const d2 = await documento(t, "segundo");
    await t.como("authenticated", uAdmin, async (q) => {
      const [{ r: v1 }] = await q(SALVAR, [null, '{"preco":"R$ 100"}']);
      const [{ r: v2 }] = await q(SALVAR, [
        v1.id,
        JSON.stringify({ documentos: [d2, d1.toUpperCase()] }),
      ]);
      t.igual(v2.numero, 2, "versão 2");
      // os mesmos documentos de novo: nada muda
      const [{ r: igual }] = await q(SALVAR, [v2.id, JSON.stringify({ documentos: [d2, d1] })]);
      t.igual(igual.id, v2.id, "nada diferente devolve a atual");
      // outro campo: os documentos continuam
      const [{ r: v3 }] = await q(SALVAR, [v2.id, '{"tom_voz":"leve"}']);
      t.igual(await documentosDaAtual(t), [d2, d1], "documentos na v3, na ordem");
      const [{ r: v4 }] = await q(SALVAR, [v3.id, JSON.stringify({ documentos: [] })]);
      t.igual(await documentosDaAtual(t), [], "removidos na v4");
      const [{ r: v5 }] = await q(RESTAURAR, [v3.id]);
      t.igual(v5.numero, v4.numero + 1, "restauração");
    });
    const [l] = await t.sql(
      "select preco, tom_voz, documentos, origem from public.contexto_versoes order by id desc limit 1",
    );
    t.igual(
      l,
      { preco: "R$ 100", tom_voz: "leve", documentos: [d2, d1], origem: "restauracao" },
      "restaurou os documentos",
    );
  });

  it("salvar: até 10 documentos, formato, id que não existe e dois admins mexendo nos documentos", async () => {
    const { uAdmin, uAdmin2, uAtend } = await equipe(t);
    const ids: string[] = [];
    for (let i = 0; i < 11; i++) ids.push(await documento(t, `doc ${i}`));
    const [{ r: v1 }] = await t.como("authenticated", uAdmin, (q) =>
      q(SALVAR, [null, '{"preco":"1"}']),
    );
    await t.como("authenticated", uAdmin, async (q) => {
      await t.erro(q(SALVAR, [v1.id, JSON.stringify({ documentos: ids })]), "limite_documentos");
      await t.erro(
        q(SALVAR, [v1.id, JSON.stringify({ documentos: [ids[0], ids[0]] })]),
        "mudancas_invalidas",
      );
      await t.erro(
        q(SALVAR, [v1.id, JSON.stringify({ documentos: ["nao-e-uuid"] })]),
        "mudancas_invalidas",
      );
      await t.erro(q(SALVAR, [v1.id, JSON.stringify({ documentos: [1] })]), "mudancas_invalidas");
      await t.erro(q(SALVAR, [v1.id, '{"documentos":"x"}']), "mudancas_invalidas");
      await t.erro(
        q(SALVAR, [v1.id, JSON.stringify({ documentos: [crypto.randomUUID()] })]),
        "nao_encontrado",
      );
    });
    await t.como("authenticated", uAtend, async (q) => {
      await t.erro(q(SALVAR, [v1.id, JSON.stringify({ documentos: [ids[0]] })]), "sem_acesso");
    });
    // 10 cabem
    const [{ r: v2 }] = await t.como("authenticated", uAdmin, (q) =>
      q(SALVAR, [v1.id, JSON.stringify({ documentos: ids.slice(0, 10) })]),
    );
    t.igual((await documentosDaAtual(t)).length, 10, "10 documentos");
    // os dois abriram a v2: o 1º troca os documentos; o 2º, outra troca, recebe contexto_mudou
    await t.como("authenticated", uAdmin, (q) =>
      q(SALVAR, [v2.id, JSON.stringify({ documentos: [ids[0]] })]),
    );
    await t.como("authenticated", uAdmin2, async (q) => {
      await t.erro(q(SALVAR, [v2.id, JSON.stringify({ documentos: [ids[1]] })]), "contexto_mudou");
      // um campo que ninguém mexeu ainda junta, e os documentos do 1º ficam
      await q(SALVAR, [v2.id, '{"horario":"8h às 18h"}']);
    });
    t.igual(await documentosDaAtual(t), [ids[0]], "o documento do 1º admin ficou");
  });

  it("storage: bucket 'contexto' — membro lê, só admin grava, só {uuid} sem pasta", async () => {
    const { uAdmin, uAtend, uFora } = await equipe(t);
    await t.sql(
      `insert into storage.buckets (id, name, public) values ('contexto', 'contexto', false)`,
    );
    const nome = crypto.randomUUID();
    await t.como("authenticated", uAtend, async (q) => {
      await t.erro(
        q(`insert into storage.objects (bucket_id, name) values ('contexto', $1)`, [nome]),
        "row-level security",
      );
    });
    await t.como("authenticated", uAdmin, async (q) => {
      await t.erro(
        q(`insert into storage.objects (bucket_id, name) values ('contexto', $1)`, [
          `pasta/${nome}`,
        ]),
        "row-level security",
      );
      await t.erro(
        q(`insert into storage.objects (bucket_id, name) values ('contexto', 'tabela.pdf')`),
        "row-level security",
      );
      await q(`insert into storage.objects (bucket_id, name) values ('contexto', $1)`, [nome]);
    });
    await t.como("authenticated", uAtend, async (q) => {
      t.igual(
        (await q(`select name from storage.objects where bucket_id = 'contexto'`)).map(
          (l) => l.name,
        ),
        [nome],
        "atendente lê",
      );
    });
    await t.como("authenticated", uFora, async (q) => {
      t.igual(
        (await q(`select name from storage.objects where bucket_id = 'contexto'`)).length,
        0,
        "fora não lê",
      );
    });
  });
});
