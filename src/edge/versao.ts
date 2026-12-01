// A versão do pacote de cada função da edge (spec, §6.1), que o GET
// .../versao devolve. Aqui fica só o marcador: o gerador (scripts/edge/gerar.mjs) calcula o
// sha256 do pacote com o marcador no lugar e troca o marcador por esse hash, sem circularidade. O
// valor final está em src/edge/pacotes.json ("versao" de cada função). Fora do pacote (testes),
// vale o próprio marcador.
export const VERSAO_DO_PACOTE: string = "@@NINA_EDGE_VERSAO@@";
