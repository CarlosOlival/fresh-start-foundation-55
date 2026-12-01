import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

import {
  enviarModeloPedidoLigacao,
  pedidoDeLigacao,
  salvarTextoPedidoLigacao,
} from "@/features/mensageria/ligacoes.functions";
import {
  ESTADOS_MODELO,
  TEXTO_PEDIDO_PADRAO,
  lerTextoDoPedido,
  type EstadoModeloPedido,
  type ModeloPedidoTela,
  type PedidoDeLigacaoTela,
} from "@/features/mensageria/ligacoes/pedido-permissao";

import { useModoDados } from "./ProvedorDados";

// O cartão do pedido de permissão para ligar, em Ligações → Ajustes (spec,
// seção 3; decisão de 24/11/2026): o texto padrão e o modelo da Meta que leva o pedido fora das
// 24 h. Só o admin.
//
// - banco: as funções de servidor `pedidoDeLigacao` (lê o estado do modelo na Meta a cada abertura),
//   `salvarTextoPedidoLigacao` e `enviarModeloPedidoLigacao`;
// - exemplo (a demo e os testes): uma simulação sem rede. O modelo nasce aprovado com o texto do
//   produto; salvar um texto novo o manda para a análise, e o "Conferir de novo" seguinte o aprova.

/** O resultado de uma ação do cartão: o aviso (o texto salvo, o modelo não) ou a falha pronta. */
export type ResultadoAcaoPedido =
  { ok: true; aviso: string | null } | { ok: false; mensagem: string };

export interface ControlePedidoLigacao {
  /** O que o cartão mostra; null enquanto lê pela primeira vez (ou depois de uma falha). */
  pedido: PedidoDeLigacaoTela | null;
  lendo: boolean;
  agindo: "salvando" | "enviando" | null;
  /** A leitura falhou: a frase pronta do servidor (ou uma genérica). */
  falha: string | null;
  ler(): void;
  salvar(texto: string): Promise<ResultadoAcaoPedido>;
  enviarModelo(): Promise<ResultadoAcaoPedido>;
}

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** O modelo que veio do servidor, conferido campo a campo; null fora do formato. */
function modeloDe(v: unknown): ModeloPedidoTela | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const estado = o["estado"];
  if (typeof estado !== "string" || !(ESTADOS_MODELO as readonly string[]).includes(estado))
    return null;
  const categoria = o["categoria"];
  return {
    estado: estado as EstadoModeloPedido,
    motivo: texto(o["motivo"]),
    texto: texto(o["texto"]),
    categoria: categoria === "utilidade" || categoria === "marketing" ? categoria : null,
    editarDeNovoEm: texto(o["editarDeNovoEm"]),
  };
}

/** O cartão que veio do servidor, conferido campo a campo; null fora do formato. */
export function pedidoDeLigacaoDe(v: unknown): PedidoDeLigacaoTela | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const t = texto(o["texto"]);
  const modelo = modeloDe(o["modelo"]);
  if (!t || !modelo) return null;
  return {
    texto: t,
    doProduto: o["doProduto"] === true,
    modelo,
    modeloDesatualizado: o["modeloDesatualizado"] === true,
  };
}

const FALHA_GENERICA = "Não deu para falar com o servidor agora. Tente de novo.";

function mensagemDe(r: unknown): string {
  const m = r && typeof r === "object" ? (r as Record<string, unknown>)["mensagem"] : null;
  return texto(m) ?? FALHA_GENERICA;
}

type Lido =
  { ok: true; pedido: PedidoDeLigacaoTela; aviso: string | null } | { ok: false; mensagem: string };

async function comoPedido(p: Promise<unknown>): Promise<Lido> {
  try {
    const r = await p;
    if (r && typeof r === "object" && (r as Record<string, unknown>)["ok"] === true) {
      const pedido = pedidoDeLigacaoDe((r as Record<string, unknown>)["pedido"]);
      if (!pedido) return { ok: false, mensagem: FALHA_GENERICA };
      return { ok: true, pedido, aviso: texto((r as Record<string, unknown>)["aviso"]) };
    }
    return { ok: false, mensagem: mensagemDe(r) };
  } catch {
    return { ok: false, mensagem: FALHA_GENERICA };
  }
}

/** As funções de servidor (os testes trocam por ServidorPedidoLigacaoContexto). */
export interface ServidorPedidoLigacao {
  ler(): Promise<unknown>;
  salvar(texto: string): Promise<unknown>;
  enviarModelo(): Promise<unknown>;
}

export const SERVIDOR_PEDIDO_LIGACAO: ServidorPedidoLigacao = {
  ler: () => pedidoDeLigacao({ data: {} }),
  salvar: (t) => salvarTextoPedidoLigacao({ data: { texto: t } }),
  enviarModelo: () => enviarModeloPedidoLigacao({ data: {} }),
};

export const ServidorPedidoLigacaoContexto =
  createContext<ServidorPedidoLigacao>(SERVIDOR_PEDIDO_LIGACAO);

/** A demo: o estado fora do React (sobrevive a trocar de aba). */
const demo = {
  texto: null as string | null,
  modelo: {
    estado: "aprovado",
    motivo: null,
    texto: TEXTO_PEDIDO_PADRAO,
    categoria: "utilidade",
    editarDeNovoEm: null,
  } as ModeloPedidoTela,
};

function pedidoDaDemo(): PedidoDeLigacaoTela {
  const t = demo.texto ?? TEXTO_PEDIDO_PADRAO;
  return {
    texto: t,
    doProduto: demo.texto === null,
    modelo: { ...demo.modelo },
    modeloDesatualizado: demo.modelo.texto !== null && demo.modelo.texto !== t,
  };
}

/** Limpa a demo (os testes). */
export function limparDemoPedidoLigacao(): void {
  demo.texto = null;
  demo.modelo = {
    estado: "aprovado",
    motivo: null,
    texto: TEXTO_PEDIDO_PADRAO,
    categoria: "utilidade",
    editarDeNovoEm: null,
  };
}

const SERVIDOR_DEMO: ServidorPedidoLigacao = {
  ler: async () => {
    // a demo aprova o que estava em análise na leitura seguinte
    if (demo.modelo.estado === "em_analise") demo.modelo = { ...demo.modelo, estado: "aprovado" };
    return { ok: true, pedido: pedidoDaDemo() };
  },
  salvar: async (bruto) => {
    const lido = lerTextoDoPedido(bruto, true);
    if (!lido.ok) return { ok: false, erro: "texto_invalido", mensagem: lido.mensagem };
    demo.texto = lido.texto === TEXTO_PEDIDO_PADRAO ? null : lido.texto;
    if (demo.modelo.texto !== lido.texto) {
      demo.modelo = { ...demo.modelo, estado: "em_analise", texto: lido.texto };
    }
    return { ok: true, pedido: pedidoDaDemo() };
  },
  enviarModelo: async () => {
    const t = demo.texto ?? TEXTO_PEDIDO_PADRAO;
    demo.modelo = { ...demo.modelo, estado: "em_analise", texto: t, motivo: null };
    return { ok: true, pedido: pedidoDaDemo() };
  },
};

/**
 * O cartão do pedido. Lê ao montar (no banco, cada leitura consulta o modelo na Meta). Salvar e
 * mandar trocam o que está na tela pelo que o servidor devolveu.
 */
export function usePedidoLigacao(): ControlePedidoLigacao {
  const modo = useModoDados();
  const real = useContext(ServidorPedidoLigacaoContexto);
  const servidor = modo === "banco" ? real : SERVIDOR_DEMO;
  const [pedido, setPedido] = useState<PedidoDeLigacaoTela | null>(null);
  const [lendo, setLendo] = useState(false);
  const [agindo, setAgindo] = useState<ControlePedidoLigacao["agindo"]>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const vivo = useRef(true);
  const seq = useRef(0);

  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  const ler = useCallback(() => {
    seq.current += 1;
    const minha = seq.current;
    setLendo(true);
    void comoPedido(servidor.ler()).then((r) => {
      if (!vivo.current || minha !== seq.current) return;
      setLendo(false);
      if (r.ok) {
        setPedido(r.pedido);
        setFalha(null);
      } else setFalha(r.mensagem);
    });
  }, [servidor]);

  useEffect(() => {
    ler();
  }, [ler]);

  const agir = useCallback(
    async (
      qual: "salvando" | "enviando",
      f: () => Promise<unknown>,
    ): Promise<ResultadoAcaoPedido> => {
      // a leitura em voo saiu antes da ação: não sobrescreve o que ela trouxer
      seq.current += 1;
      setAgindo(qual);
      const r = await comoPedido(f());
      if (!vivo.current) return r.ok ? { ok: true, aviso: r.aviso } : r;
      setAgindo(null);
      setLendo(false);
      if (!r.ok) return r;
      setPedido(r.pedido);
      setFalha(null);
      return { ok: true, aviso: r.aviso };
    },
    [],
  );

  const salvar = useCallback(
    (t: string) => agir("salvando", () => servidor.salvar(t)),
    [agir, servidor],
  );
  const enviarModelo = useCallback(
    () => agir("enviando", () => servidor.enviarModelo()),
    [agir, servidor],
  );

  return { pedido, lendo, agindo, falha, ler, salvar, enviarModelo };
}
