// O ref do projeto do Supabase, no site (TanStack Start), para o núcleo reconhecer os endereços
// da edge (nucleo/endereco-edge.ts; spec, §2). Vem do .env versionado
// (VITE_SUPABASE_PROJECT_ID, que o Vite troca no build) e só é lido no servidor: nunca do pedido
// (Origin, Host) nem um ref fixo do modelo. Fica fora do núcleo, porque a edge não tem o
// import.meta.env do Vite; ela vai ler o ref do SUPABASE_URL dela.
import { lerRef } from "./nucleo/endereco-edge";

/** O ref desta cópia. null = ausente ou fora do formato: a edge não é reconhecida (sem outro ref). */
export function refDoSite(): string | null {
  let bruto: unknown;
  try {
    bruto = import.meta.env["VITE_SUPABASE_PROJECT_ID"];
  } catch {
    // fora do Vite (sem import.meta.env)
    bruto = undefined;
  }
  const ref = lerRef(bruto);
  if (ref === null) console.error("ref_invalido");
  return ref;
}
