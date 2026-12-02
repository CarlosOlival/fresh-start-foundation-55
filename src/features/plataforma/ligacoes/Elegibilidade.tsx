import { IC } from "@/features/onboarding/lista/dados";
import type { ItemElegibilidade } from "@/features/mensageria/ligacoes/tipos";

import { AtalhoArea } from "../comum/AtalhoArea";
import { Ic } from "../configuracao/pecas";
import type { Classes } from "@/components/subido/cx";

import gavetaEstilos from "./GavetaVerificacao.module.css";
import { BlocoLimite } from "./LimiteMeta";
import {
  BLOCO_LIMITE,
  NOME_GRUPO,
  ORDEM_GRUPOS,
  TEXTOS_ITEM,
  TEXTO_FALHOU,
  detalheOk,
  textoFalta,
} from "./verificacao";
import { l } from "./estilos";

const gv = gavetaEstilos as Classes<"demais" | "demaisLista" | "seta">;

const ICONE: Record<ItemElegibilidade["estado"], string> = {
  ok: IC.ok,
  falta: IC.triangulo,
  falhou: IC.alerta,
  nao_conferido: IC.pendente,
};

/** O que o leitor de tela ouve depois do rótulo (o ícone diz o estado, nunca só a cor). */
const ESTADO_SR: Record<ItemElegibilidade["estado"], string> = {
  ok: " (pronto)",
  falta: " (falta)",
  falhou: " (não deu para conferir)",
  nao_conferido: " (ainda não conferido)",
};

/**
 * A lista da verificação (spec, seção 21): três grupos, "Na Ciranda", "Regras da
 * Meta" e "Na ElevenLabs", para o cliente ver de quem é cada regra. Cada item mostra a regra antes
 * de conferir, o valor quando ajuda (o limite de hoje) e, quando falta, o que fazer. O limite da
 * Meta que falta, o caso comum, ganha o bloco próprio (LimiteMeta.tsx) no alto da lista, com o
 * caminho conforme o caso.
 */
export function ListaElegibilidade({ itens }: { itens: readonly ItemElegibilidade[] }) {
  // o limite da Meta que falta (o caso comum) abre a lista: é o que o cliente tem de resolver
  const limite = itens.find((i) => i.id === "meta_limite" && i.estado === "falta");
  // só o limite falta: os grupos recolhem numa linha (abrem para conferir); com outra pendência,
  // ficam abertos, para ela não sumir
  const soLimite = !!limite && itens.every((i) => i === limite || i.estado === "ok");
  // recolhida, a lista mostra só os itens certos: o limite já tem o bloco dele, acima
  const visiveis = soLimite ? itens.filter((i) => i !== limite) : itens;
  const grupos = ORDEM_GRUPOS.map((dono) => {
    const doGrupo = visiveis.filter((i) => i.dono === dono);
    if (doGrupo.length === 0) return null;
    const idH = `lg-eleg-${dono}`;
    // o grupo todo certo vira uma linha só (abre para ver os itens): o que falta aparece primeiro
    const tudoCerto = doGrupo.every((i) => i.estado === "ok");
    const ninaFalta = dono === "nina" && doGrupo.some((i) => i.estado === "falta");
    const lista = (
      <ul className={l.lgElegItens}>
        {doGrupo.map((item) => (
          <ItemDaLista key={item.id} item={item} />
        ))}
      </ul>
    );
    return (
      <section key={dono} className={l.lgElegGrupo} aria-labelledby={idH} data-dono={dono}>
        <h3 id={idH} className={l.lgElegGrupoH}>
          {NOME_GRUPO[dono]}
        </h3>
        {tudoCerto ? (
          <details className={l.lgElegResumo} data-resumo={dono}>
            <summary>
              <Ic d={IC.ok} tamanho="p" />
              <span>
                Tudo certo{" "}
                <span className={l.lgElegConta}>
                  · {doGrupo.length === 1 ? "1 item" : `${doGrupo.length} itens`}
                </span>
              </span>
              <Ic d={IC.chevronDireita} tamanho="p" className={l.lgElegSeta} />
            </summary>
            {lista}
          </details>
        ) : (
          lista
        )}
        {ninaFalta && (
          <div>
            <AtalhoArea para="/app/configuracao" variante="discreto" tamanho="compacto">
              Abrir a Configuração
            </AtalhoArea>
          </div>
        )}
      </section>
    );
  });
  return (
    <div className={l.lgEleg}>
      {limite ? <BlocoLimite valor={limite.valor} /> : null}
      {soLimite ? (
        <details className={gv.demais} data-resumo="demais">
          <summary>
            <Ic d={IC.ok} tamanho="p" />
            {BLOCO_LIMITE.demais(visiveis.length)}
            <Ic d={IC.chevronDireita} tamanho="p" className={gv.seta} />
          </summary>
          <div className={gv.demaisLista}>{grupos}</div>
        </details>
      ) : (
        grupos
      )}
    </div>
  );
}

function ItemDaLista({ item }: { item: ItemElegibilidade }) {
  const t = TEXTOS_ITEM[item.id];
  const limiteFalta = item.id === "meta_limite" && item.estado === "falta";
  const detalhe =
    item.estado === "ok"
      ? detalheOk(item)
      : item.estado === "falta"
        ? limiteFalta
          ? "Veja acima como liberar."
          : textoFalta(item)
        : item.estado === "falhou"
          ? TEXTO_FALHOU
          : t.regra;
  return (
    <li className={l.lgElegItem} data-estado={item.estado} data-item={item.id}>
      <Ic d={ICONE[item.estado]} tamanho="p" />
      <div className={l.lgElegTexto}>
        <span className={l.lgElegRotulo}>
          {t.rotulo}
          <span className={l.lgSr}>{ESTADO_SR[item.estado]}</span>
        </span>
        {detalhe ? <span className={l.lgElegDetalhe}>{detalhe}</span> : null}
      </div>
    </li>
  );
}
