import { Link } from "@tanstack/react-router";
import { FlaskConical } from "lucide-react";

import { movimentoReduzido } from "@/components/nina/VooNina";
import { cx, type Classes } from "@/components/subido/cx";

import { ariaIndicador, textoIndicador, type EstadoModoTeste } from "./comum/modoTeste";
import { useEstadoModoTesteOpcional, useModoTeste } from "./dados/modoTeste";
import estilos from "./IndicadorModoTeste.module.css";
import { usePapel, type Papel } from "./papel";

const s = estilos as Classes<
  | "indicador"
  | "icone"
  | "texto"
  | "noMenu"
  | "longo"
  | "curto"
  | "sr"
  | "cheia"
  | "ateCelular"
  | "ateTelefone"
>;

/** O id do cartão do modo teste na Configuração (o indicador leva até ele). */
export const ID_CARTAO_MODO_TESTE = "cfg-card-teste";

/**
 * Rola até o cartão do modo teste e põe o foco no título dele (um instante depois, para a área já
 * ter montado). Devolve o cancelar.
 */
export function irAoCartaoModoTeste(): () => void {
  const t = setTimeout(() => {
    const cartao = document.getElementById(ID_CARTAO_MODO_TESTE);
    if (!cartao) return;
    cartao.scrollIntoView?.({ block: "start", behavior: movimentoReduzido() ? "auto" : "smooth" });
    document.getElementById("cfg-h-teste")?.focus({ preventScroll: true });
  }, 80);
  return () => clearTimeout(t);
}

/** O texto curto do topo do celular: "Teste · 2" e, com a lista vazia, "Teste · pausa". */
function textoCurto(n: number): string {
  return n === 0 ? "Teste · pausa" : `Teste · ${n}`;
}

/**
 * O indicador do modo teste (spec, seção 5, e a decisão do Alexandre de 29/11):
 * com o modo ligado, uma pílula pequena perto do nome da Ciranda, em toda tela, para quem ligou o modo
 * entender por que a Ciranda não responde todo mundo. O admin vai por ela ao cartão da Configuração; o
 * atendente só lê (a Configuração é do admin). Desligado, carregando ou com a leitura falhando: nada.
 */
export function IndicadorModoTeste({ papel, lugar }: { papel: Papel; lugar: "menu" | "topo" }) {
  const { leitura } = useModoTeste();
  return <Pilula estado={leitura.dados ?? null} papel={papel} lugar={lugar} />;
}

/**
 * O mesmo indicador no cabeçalho de uma tela cheia do celular (a gaveta, a etapa expandida do
 * Kanban, a conversa, o painel da Ciranda, o fluxo da Configuração, o editor do Contexto, a folha do
 * Ligar): elas cobrem o topo, e o indicador tem de estar em toda tela (S5 da revisão da fase B).
 * Sempre o texto curto. `ate`: até onde a tela é cheia ("celular", abaixo de 900 px; "telefone",
 * abaixo de 600 px; "sempre"); acima, o do menu ou do topo continua à vista, e este some. O papel
 * vem do provedor. Sem os provedores de dados (uma tela montada sozinha num teste), nada.
 */
export function IndicadorModoTesteCheia({
  ate = "celular",
}: {
  ate?: "celular" | "telefone" | "sempre" | undefined;
}) {
  const estado = useEstadoModoTesteOpcional();
  const { papel } = usePapel();
  return (
    <Pilula
      estado={estado}
      papel={papel}
      lugar="cheia"
      className={ate === "celular" ? s.ateCelular : ate === "telefone" ? s.ateTelefone : undefined}
    />
  );
}

function Pilula({
  estado,
  papel,
  lugar,
  className,
}: {
  estado: EstadoModoTeste | null;
  papel: Papel;
  lugar: "menu" | "topo" | "cheia";
  className?: string | undefined;
}) {
  if (!estado?.ligado) return null;
  const n = estado.numeros.length;
  const admin = papel === "admin";
  const miolo = (
    <>
      <span className={s.icone} aria-hidden="true">
        <FlaskConical size={14} strokeWidth={2} />
      </span>
      <span className={s.texto}>
        <span className={s.longo}>{textoIndicador(n)}</span>
        <span className={s.curto}>{textoCurto(n)}</span>
      </span>
    </>
  );
  const pilula = admin ? (
    <Link
      to="/app/configuracao"
      hash={ID_CARTAO_MODO_TESTE}
      className={cx(s.indicador, lugar === "cheia" && s.cheia, className)}
      aria-label={ariaIndicador(n, true)}
      title="Modo teste ligado: abrir na Configuração"
      data-modo-teste=""
      data-lugar={lugar === "cheia" ? "cheia" : undefined}
      onClick={() => void irAoCartaoModoTeste()}
    >
      {miolo}
    </Link>
  ) : (
    <span
      className={cx(s.indicador, lugar === "cheia" && s.cheia, className)}
      title="Modo teste ligado. Só o admin muda."
      data-modo-teste=""
      data-lugar={lugar === "cheia" ? "cheia" : undefined}
    >
      <span className={s.sr}>{ariaIndicador(n, false)}</span>
      <span aria-hidden="true" style={{ display: "contents" }}>
        {miolo}
      </span>
    </span>
  );
  return lugar === "menu" ? <div className={cx(s.noMenu)}>{pilula}</div> : pilula;
}
