// @vitest-environment node
// O motor visto do site (motor-site.server.ts; spec, §3): o destino é sempre a
// nina-worker da edge do ref do .env. O ref válido e o inválido, o preparo e o registro juntos (só o
// sucesso dos dois conta), e o toque sem origem, sem fallback para o site. O motor é falso.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  prepararCopia: vi.fn(),
  garantirEnderecoEdge: vi.fn(),
  tocarMotor: vi.fn(),
}));
vi.mock("./nucleo/motor.server", () => m);

import {
  ambienteDoSite,
  garantirEnderecoDoSite,
  garantirMotorDoSite,
  semAmbienteDoSite,
  tocarMotorDoSite,
} from "./motor-site.server";

const REF_SITE = import.meta.env["VITE_SUPABASE_PROJECT_ID"] as string;
const INVALIDOS = ["", "REF-MAIUSCULO-0123456", "curto", "https://abc.supabase.co"];

beforeEach(() => {
  m.prepararCopia.mockReset().mockResolvedValue("pronta");
  m.garantirEnderecoEdge.mockReset().mockResolvedValue(true);
  m.tocarMotor.mockReset().mockResolvedValue("tocado");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("o ref do .env", () => {
  it("o desta cópia tem o formato do Supabase (20 letras minúsculas ou dígitos)", () => {
    expect(REF_SITE).toMatch(/^[a-z0-9]{20}$/);
  });

  it("válido: o destino das rotas antigas é a edge do ref", () => {
    expect(ambienteDoSite()).toEqual({ via: "edge", ref: REF_SITE });
  });

  it.each(INVALIDOS)(
    "inválido (%j): sem destino, e a rota responde 500 (sem fallback)",
    async (ref) => {
      vi.stubEnv("VITE_SUPABASE_PROJECT_ID", ref);
      expect(ambienteDoSite()).toBeNull();
      const r = semAmbienteDoSite();
      expect(r.status).toBe(500);
      expect(await r.text()).toBe("erro");
      expect(console.error).toHaveBeenCalledWith("ref_invalido");
    },
  );
});

describe("garantirEnderecoDoSite", () => {
  it("registra a nina-worker do ref do .env", async () => {
    expect(await garantirEnderecoDoSite()).toBe(true);
    expect(m.garantirEnderecoEdge).toHaveBeenCalledWith(REF_SITE);
  });

  it("o registro recusado ou que lança vira false", async () => {
    m.garantirEnderecoEdge.mockResolvedValueOnce(false);
    expect(await garantirEnderecoDoSite()).toBe(false);
    m.garantirEnderecoEdge.mockRejectedValueOnce(new Error("rede"));
    expect(await garantirEnderecoDoSite()).toBe(false);
  });

  it.each(INVALIDOS)("ref inválido (%j): false, sem ir ao banco", async (ref) => {
    vi.stubEnv("VITE_SUPABASE_PROJECT_ID", ref);
    expect(await garantirEnderecoDoSite()).toBe(false);
    expect(m.garantirEnderecoEdge).not.toHaveBeenCalled();
  });
});

describe("garantirMotorDoSite: o preparo e o registro juntos", () => {
  it.each(["pronta", "preparada"])("preparo %s e registro aceito: true", async (preparo) => {
    m.prepararCopia.mockResolvedValueOnce(preparo);
    expect(await garantirMotorDoSite()).toBe(true);
    expect(m.prepararCopia).toHaveBeenCalledTimes(1);
    expect(m.garantirEnderecoEdge).toHaveBeenCalledWith(REF_SITE);
  });

  it.each([
    ["o preparo falhou", () => m.prepararCopia.mockResolvedValueOnce("falhou")],
    ["o preparo lançou", () => m.prepararCopia.mockRejectedValueOnce(new Error("x"))],
    ["o registro foi recusado", () => m.garantirEnderecoEdge.mockResolvedValueOnce(false)],
    ["o registro lançou", () => m.garantirEnderecoEdge.mockRejectedValueOnce(new Error("x"))],
  ])("%s: false (nada fica lembrado), e o outro corre mesmo assim", async (_caso, falhar) => {
    falhar();
    expect(await garantirMotorDoSite()).toBe(false);
    expect(m.prepararCopia).toHaveBeenCalledTimes(1);
    expect(m.garantirEnderecoEdge).toHaveBeenCalledTimes(1);
  });

  it("ref inválido: prepara a cópia mesmo assim (a 1ª conta precisa), mas devolve false", async () => {
    vi.stubEnv("VITE_SUPABASE_PROJECT_ID", "invalido");
    expect(await garantirMotorDoSite()).toBe(false);
    expect(m.prepararCopia).toHaveBeenCalledTimes(1);
    expect(m.garantirEnderecoEdge).not.toHaveBeenCalled();
  });

  it("os dois começam juntos: o registro não espera o preparo", async () => {
    m.prepararCopia.mockReturnValueOnce(new Promise(() => {}));
    void garantirMotorDoSite();
    await Promise.resolve();
    expect(m.garantirEnderecoEdge).toHaveBeenCalledTimes(1);
  });
});

describe("tocarMotorDoSite", () => {
  it("toca pela edge do ref, sem origem, com as opções de quem chama", async () => {
    expect(await tocarMotorDoSite()).toBe("tocado");
    expect(m.tocarMotor).toHaveBeenCalledWith({ via: "edge", ref: REF_SITE }, {});
    await tocarMotorDoSite({ renovar: true });
    expect(m.tocarMotor).toHaveBeenLastCalledWith(
      { via: "edge", ref: REF_SITE },
      { renovar: true },
    );
  });

  it("devolve o que o motor respondeu; o que lança vira falhou", async () => {
    m.tocarMotor.mockResolvedValueOnce("recente");
    expect(await tocarMotorDoSite()).toBe("recente");
    m.tocarMotor.mockRejectedValueOnce(new Error("x"));
    expect(await tocarMotorDoSite()).toBe("falhou");
  });

  it.each(INVALIDOS)(
    "ref inválido (%j): falhou, sem tocar (sem fallback para o site)",
    async (ref) => {
      vi.stubEnv("VITE_SUPABASE_PROJECT_ID", ref);
      expect(await tocarMotorDoSite()).toBe("falhou");
      expect(m.tocarMotor).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledWith("motor_toque_falhou", "ref_invalido");
    },
  );
});
