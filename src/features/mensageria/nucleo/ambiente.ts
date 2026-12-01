// Onde o núcleo da mensageria está rodando (spec, §2, e §8, revisão 2, erro
// 1). Os handlers do webhook, das ligações e do worker são os mesmos no site e na edge; o que muda
// é o toque do motor e o que se grava antes dele:
// - site: o legado (o toque grava antes a origem do pedido: acordarMotor(origem) e
//   motor_endereco). Desde o PR 4 nenhuma rota do site o passa: elas passam o destino da edge, com o
//   ref do .env (ambienteDoSite, em mensageria/motor-site.server.ts). Fica só como o padrão dos
//   handlers, para os pacotes da edge não mudarem;
// - edge: o ref do projeto. Na função da edge, lido e validado do SUPABASE_URL do ambiente dela
//   (src/edge/comum.server.ts, refDaUrlDoProjeto); nas rotas antigas do site, o do .env. O toque
//   garante antes o endereço da nina-worker (motor_endereco_edge) e nunca grava origem.
// Sem nenhuma dependência.

export type Ambiente = { readonly via: "site" } | { readonly via: "edge"; readonly ref: string };

/** O site, legado: o padrão dos handlers (nenhuma rota o passa desde o PR 4). */
export const AMBIENTE_SITE: Ambiente = Object.freeze({ via: "site" });
