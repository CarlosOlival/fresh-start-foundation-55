import { beforeEach, describe, expect, it, vi } from "vitest";

// O toque pela tela de ponta a ponta (spec-motor-acordado, "Funções de servidor", e
// spec, §3): a função de servidor, a lógica, o adaptador do site
// (motor-site.server.ts) e o motor de verdade, sobre um supabaseAdmin falso que guarda o endereço
// da edge como o motor_endereco_edge faria. Nada do pedido (a URL, o cabeçalho Origin, a prévia)
// vira endereço do motor: o site registra a nina-worker do ref do .env e toca, sem a
// motor_endereco antiga e sem fallback para o site.
const estado = vi.hoisted(() => ({
  pedido: null as Request | null,
  membro: true,
  /** o motor.url_edge gravado */
  urlEdge: null as string | null,
  /** o banco recusa o registro (outro ref já gravado) */
  recusa: false,
  rpcs: [] as { nome: string; args: unknown }[],
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validar: (d: unknown) => unknown = (d) => d;
    const construtor = {
      middleware: () => construtor,
      validator: (v: (d: unknown) => unknown) => {
        validar = v;
        return construtor;
      },
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) => async (o: { data: unknown }) =>
          h({
            data: validar(o.data),
            context: {
              userId: "u-1",
              supabase: {
                rpc: async (nome: string) =>
                  nome === "eh_membro"
                    ? { data: estado.membro, error: null }
                    : { data: null, error: { message: "rpc desconhecida" } },
              },
            },
          }),
    };
    return construtor;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => {
    if (!estado.pedido) throw new Error("sem pedido");
    return estado.pedido;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async (nome: string, args: Record<string, unknown> = {}) => {
      estado.rpcs.push({ nome, args });
      if (nome === "motor_endereco_edge") {
        const ref = String(args["p_ref"]);
        if (estado.recusa || !/^[a-z0-9]{20}$/.test(ref)) return { data: false, error: null };
        estado.urlEdge = `https://${ref}.supabase.co/functions/v1/nina-worker`;
        return { data: true, error: null };
      }
      if (nome === "acordar_motor") {
        return { data: estado.urlEdge ? "tocado" : "sem_endereco", error: null };
      }
      if (nome === "preparar_copia") return { data: "pronta", error: null };
      return { data: null, error: { code: "42883", message: "x" } };
    },
  },
}));

const REF_SITE = import.meta.env["VITE_SUPABASE_PROJECT_ID"] as string;
type Tela = typeof import("./servidor.functions");
let acordarMotorPelaTela: Tela["acordarMotorPelaTela"];

beforeEach(async () => {
  estado.membro = true;
  estado.urlEdge = null;
  estado.recusa = false;
  estado.rpcs = [];
  // o registro lembrado é de cada instância: um módulo novo por teste
  vi.resetModules();
  ({ acordarMotorPelaTela } = await import("./servidor.functions"));
});

const nomes = () => estado.rpcs.map((r) => r.nome);

describe("acordarMotorPelaTela de ponta a ponta", () => {
  it("registra a nina-worker do ref desta cópia e toca, sem a motor_endereco antiga", async () => {
    estado.pedido = new Request("https://nina.exemplo.com/_serverFn/abc", {
      method: "POST",
      headers: { origin: "https://outro.exemplo" },
    });
    expect(await acordarMotorPelaTela({ data: {} })).toEqual({ ok: true, toque: "tocado" });
    expect(estado.urlEdge).toBe(`https://${REF_SITE}.supabase.co/functions/v1/nina-worker`);
    expect(estado.rpcs).toContainEqual({ nome: "motor_endereco_edge", args: { p_ref: REF_SITE } });
    expect(nomes()).toContain("acordar_motor");
    expect(nomes()).not.toContain("motor_endereco");
    // nada do pedido vai ao banco
    expect(JSON.stringify(estado.rpcs)).not.toMatch(/outro\.exemplo|nina\.exemplo\.com/);
  });

  it("pedido da prévia do Lovable: o mesmo (a prévia toca como o endereço publicado)", async () => {
    estado.pedido = new Request("https://id-preview--abc123.lovable.app/_serverFn/abc", {
      method: "POST",
    });
    expect(await acordarMotorPelaTela({ data: {} })).toEqual({ ok: true, toque: "tocado" });
    expect(estado.rpcs).toContainEqual({ nome: "motor_endereco_edge", args: { p_ref: REF_SITE } });
    expect(nomes()).not.toContain("motor_endereco");
    expect(JSON.stringify(estado.rpcs)).not.toContain("lovable.app");
  });

  it("o registro recusado: não toca (sem fallback para o site), e o próximo toque tenta de novo", async () => {
    estado.pedido = new Request("https://nina.exemplo.com/_serverFn/abc", { method: "POST" });
    const erros = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      estado.recusa = true;
      expect(await acordarMotorPelaTela({ data: {} })).toEqual({ ok: true, toque: "falhou" });
      expect(nomes()).not.toContain("acordar_motor");
      expect(nomes()).not.toContain("motor_endereco");
      estado.recusa = false;
      expect(await acordarMotorPelaTela({ data: {} })).toEqual({ ok: true, toque: "tocado" });
      expect(nomes().filter((n) => n === "motor_endereco_edge")).toHaveLength(2);
    } finally {
      erros.mockRestore();
    }
  });

  it("quem não é membro não toca nem grava", async () => {
    estado.membro = false;
    estado.pedido = new Request("https://nina-nova.exemplo.com/_serverFn/abc", { method: "POST" });
    expect(await acordarMotorPelaTela({ data: {} })).toEqual({ ok: false, erro: "sem_acesso" });
    expect(estado.rpcs).toEqual([]);
  });
});
