import { RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { AreaTexto, Aviso, Botao, Estado, Giro, Selo, type TomEstado } from "@/components/subido";
import {
  MAX_TEXTO_PEDIDO,
  lerTextoDoPedido,
  quandoEmBrasilia,
  type ModeloPedidoTela,
  type PedidoDeLigacaoTela,
} from "@/features/mensageria/ligacoes/pedido-permissao";

import { usePedidoLigacao, type ResultadoAcaoPedido } from "../dados/pedidoLigacao";
import { l } from "./estilos";
import type { TomAvisoCurto } from "./pecas";

// O pedido de permissão para ligar, na aba Ajustes (spec, seções 3 e 6; decisão
// de 24/11/2026; só o admin, com as ligações ativas):
// - o texto padrão do pedido, editável. Salvar vale na hora para o pedido dentro das 24 h e manda o
//   modelo da Meta de novo para a análise;
// - o modelo da Meta (o pedido fora das 24 h): o estado lido agora (em análise, aprovado, recusado,
//   com o motivo), a categoria que a Meta deu e o texto que está nele quando é outro;
// - a ação do modelo: criar (quem ativou antes da feature), mandar o texto atual para a análise
//   (quando o modelo ficou com o anterior) ou conferir de novo.

export const ID_PEDIDO = "lg-h-pedido";

/** As duas linhas que explicam a diferença entre os dois jeitos do pedido. */
export const LINHAS_PEDIDO = [
  "Dentro de 24 h da última mensagem do lead, o pedido sai na hora, com o texto abaixo (a equipe pode ajustar para cada lead na janela do Ligar).",
  // "pode": na janela gratuita de uma conversa que começou por anúncio, a Meta não cobra (item 5 da
  // reconferência do Sol, PR #40)
  "Fora desse prazo, sai pelo modelo aprovado pela Meta, com o texto dele, e a Meta pode cobrar pelo envio.",
] as const;

/** O estado do modelo, de relance. */
export const ROTULO_MODELO: Record<ModeloPedidoTela["estado"], { rotulo: string; tom: TomEstado }> =
  {
    sem_waba: { rotulo: "Falta o ID da conta", tom: "atencao" },
    sem_modelo: { rotulo: "Ainda não criado", tom: "neutro" },
    em_analise: { rotulo: "Em análise na Meta", tom: "andamento" },
    aprovado: { rotulo: "Aprovado", tom: "sucesso" },
    recusado: { rotulo: "Recusado pela Meta", tom: "erro" },
    pausado: { rotulo: "Pausado pela Meta", tom: "atencao" },
    desativado: { rotulo: "Desativado pela Meta", tom: "erro" },
    incompativel: { rotulo: "Mudado fora da Ciranda", tom: "atencao" },
    nao_conferido: { rotulo: "Não deu para conferir", tom: "atencao" },
  };

/**
 * O que o estado do modelo quer dizer para o pedido fora das 24 h. `desatualizado`: o texto padrão é
 * outro que o do modelo.
 */
export function explicacaoDoModelo(m: ModeloPedidoTela, desatualizado = false): string {
  switch (m.estado) {
    case "sem_waba":
      return "O modelo mora na conta do WhatsApp Business, e a conexão não tem o ID dela. Preencha o ID no cartão WhatsApp, na Configuração (Consertar), e crie o modelo aqui.";
    case "sem_modelo":
      return "Sem o modelo, o pedido só sai dentro das 24 h. Crie o modelo: a Meta analisa em até 24 h.";
    case "em_analise":
      return "A Meta está analisando o texto (leva até 24 h). Até aprovar, o pedido fora das 24 h não sai.";
    case "aprovado":
      return "O pedido fora das 24 h sai com o texto deste modelo.";
    case "recusado":
      return `A Meta recusou o modelo${m.motivo ? `: ${m.motivo}` : ""}. Ajuste o texto e salve para mandar de novo para a análise.`;
    case "pausado":
      return "A Meta pausou o modelo por causa das respostas dos clientes. Revise o texto e salve para mandar de novo.";
    // a Meta não edita o desativado (só o aprovado, o recusado e o pausado): só outro modelo, e com
    // outro texto, porque ela recusa o duplicado (revisão do Sol, PR #40, achado 5)
    case "desativado":
      return m.texto && !desatualizado
        ? "A Meta desativou o modelo de vez, e ele não sai mais nem se edita. Para criar outro, mude o texto padrão e salve: a Meta recusa um modelo novo com o mesmo texto."
        : "A Meta desativou o modelo de vez, e ele não sai mais nem se edita. Crie outro modelo com o texto atual: a Meta analisa em até 24 h.";
    case "incompativel":
      return "Alguém mudou o modelo no Gerenciador do WhatsApp (com variável, cabeçalho, rodapé ou botão), e a Ciranda não consegue mandá-lo como está. Crie outro modelo com o texto atual: a Meta analisa em até 24 h.";
    default:
      return "Não deu para ler o modelo na Meta agora. Confira de novo em alguns minutos.";
  }
}

interface Props {
  avisar: (texto: string, tom?: TomAvisoCurto) => void;
}

export function PedidoPermissao({ avisar }: Props) {
  const controle = usePedidoLigacao();
  const { pedido, lendo, agindo, falha } = controle;
  const [rascunho, setRascunho] = useState<string | null>(null);
  const [erroAcao, setErroAcao] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const voltarFoco = useRef(false);
  const base = useId();

  const ocupado = agindo !== null;
  const valor = rascunho ?? pedido?.texto ?? "";
  const mudou = rascunho !== null && pedido !== null && rascunho.trim() !== pedido.texto;
  const lido = lerTextoDoPedido(valor, true);
  const tamanho = valor.trim().length;
  // com o erro, o contador some (a dica dá lugar ao erro): o erro do tamanho diz quantos são
  const erroTexto =
    rascunho === null || lido.ok
      ? undefined
      : tamanho > MAX_TEXTO_PEDIDO
        ? `O texto tem ${tamanho.toLocaleString("pt-BR")} caracteres; o limite da Meta é ${MAX_TEXTO_PEDIDO.toLocaleString("pt-BR")}. Encurte para salvar.`
        : lido.mensagem;

  const depois = (r: ResultadoAcaoPedido, ok: string) => {
    if (!r.ok) {
      setErroAcao(r.mensagem);
      return;
    }
    setErroAcao(null);
    setAviso(r.aviso);
    if (!r.aviso) avisar(ok);
  };

  const salvar = () => {
    if (ocupado || !lido.ok) return;
    setErroAcao(null);
    setAviso(null);
    void controle.salvar(valor).then((r) => {
      if (r.ok) setRascunho(null);
      depois(r, "Texto do pedido salvo.");
      document.getElementById(ID_PEDIDO)?.focus({ preventScroll: true });
    });
  };

  const enviar = () => {
    if (ocupado) return;
    setErroAcao(null);
    setAviso(null);
    voltarFoco.current = true;
    void controle.enviarModelo().then((r) => depois(r, "Modelo mandado para a análise da Meta."));
  };

  // O botão que tinha o foco some com o modelo criado ou mandado: depois da renderização, o foco que
  // caiu no body vai para o título do cartão (revisão do Sol, PR #40, achado 6). O que já seguiu para
  // outro lugar fica lá.
  useEffect(() => {
    if (!voltarFoco.current || agindo !== null) return;
    voltarFoco.current = false;
    const ativo = document.activeElement;
    if (!ativo || ativo === document.body) {
      document.getElementById(ID_PEDIDO)?.focus({ preventScroll: true });
    }
  }, [agindo, pedido]);

  return (
    <section className={l.lgSecao} aria-labelledby={ID_PEDIDO} data-lg-pedido="">
      <h2 id={ID_PEDIDO} tabIndex={-1} className={l.lgSecaoH}>
        Pedido de permissão para ligar
      </h2>
      <div className={l.lgPedidoLinhas}>
        {LINHAS_PEDIDO.map((t) => (
          <p key={t} className={l.lgAjuda}>
            {t}
          </p>
        ))}
      </div>

      {!pedido && falha ? (
        <Aviso
          tom="erro"
          compacto
          acao={
            <Botao variante="contorno" tamanho="compacto" onClick={controle.ler}>
              Tentar de novo
            </Botao>
          }
        >
          {falha}
        </Aviso>
      ) : !pedido ? (
        <div className={l.lgPedidoLendo}>
          <Giro tamanho={16} />
          <span>Conferindo o pedido e o modelo na Meta…</span>
        </div>
      ) : (
        <>
          <AreaTexto
            id={`${base}-texto`}
            rotulo="Texto padrão do pedido"
            linhas={3}
            value={valor}
            disabled={ocupado}
            erro={erroTexto}
            dica={
              <span className={l.lgPedidoDica}>
                <span>
                  {pedido.doProduto && rascunho === null
                    ? "O texto que vem com a Ciranda. Salvar um texto novo manda o modelo de novo para a análise da Meta."
                    : "Salvar vale na hora dentro das 24 h e manda o modelo de novo para a análise da Meta."}
                </span>
                <span className={l.lgPedidoConta}>
                  {tamanho}/{MAX_TEXTO_PEDIDO}
                </span>
              </span>
            }
            onChange={(ev) => setRascunho(ev.target.value)}
          />
          {erroAcao ? (
            <Aviso tom="erro" compacto>
              {erroAcao}
            </Aviso>
          ) : null}
          {aviso ? (
            <Aviso tom="atencao" compacto>
              {aviso}
            </Aviso>
          ) : null}
          {mudou ? (
            <div className={l.lgSecaoPe}>
              <p className={l.lgMeta}>Mudanças ainda não salvas</p>
              <Botao variante="discreto" disabled={ocupado} onClick={() => setRascunho(null)}>
                Desfazer
              </Botao>
              <Botao carregando={agindo === "salvando"} disabled={!lido.ok} onClick={salvar}>
                Salvar o texto
              </Botao>
            </div>
          ) : null}
          <Modelo
            pedido={pedido}
            lendo={lendo}
            ocupado={ocupado}
            enviando={agindo === "enviando"}
            aoEnviar={enviar}
            aoConferir={controle.ler}
          />
        </>
      )}
    </section>
  );
}

function Modelo({
  pedido,
  lendo,
  ocupado,
  enviando,
  aoEnviar,
  aoConferir,
}: {
  pedido: PedidoDeLigacaoTela;
  lendo: boolean;
  ocupado: boolean;
  enviando: boolean;
  aoEnviar: () => void;
  aoConferir: () => void;
}) {
  const m = pedido.modelo;
  const r = ROTULO_MODELO[m.estado];
  // o botão do modelo: criar (sem modelo), criar outro (o desativado com outro texto e o mudado fora
  // da Ciranda: a Meta não os edita, achados 4 e 5), ou mandar o texto atual (o modelo ficou com o
  // anterior)
  const outro =
    m.estado === "incompativel" || (m.estado === "desativado" && pedido.modeloDesatualizado);
  const criar = m.estado === "sem_modelo" || outro;
  const mandar =
    !criar &&
    pedido.modeloDesatualizado &&
    m.estado !== "sem_waba" &&
    m.estado !== "desativado" &&
    m.estado !== "incompativel";
  const travado =
    m.estado === "em_analise"
      ? "A Meta não deixa editar o modelo durante a análise. Quando ela terminar, mande o texto atual."
      : m.estado === "aprovado" && m.editarDeNovoEm
        ? `A Meta deixa editar o modelo aprovado 1 vez por dia e 10 por mês. Dá para mandar o texto atual ${quandoEmBrasilia(m.editarDeNovoEm)}.`
        : null;
  return (
    <div className={l.lgPedidoModelo} data-lg-modelo={m.estado} aria-busy={lendo || undefined}>
      <div className={l.lgPedidoModeloCab}>
        <h3 className={l.lgBlocoH}>Modelo na Meta (fora das 24&nbsp;h)</h3>
        <Estado tom={r.tom} rotulo={r.rotulo} />
        {m.categoria ? (
          <Selo compacto tom="neutro">
            {m.categoria === "marketing" ? "Categoria: marketing" : "Categoria: utilidade"}
          </Selo>
        ) : null}
      </div>
      <p className={l.lgAjuda}>{explicacaoDoModelo(m, pedido.modeloDesatualizado)}</p>
      {m.texto && (pedido.modeloDesatualizado || m.estado !== "aprovado") ? (
        <div className={l.lgPedidoNoModelo}>
          <p className={l.lgMeta}>
            {pedido.modeloDesatualizado
              ? "Texto que está no modelo (o anterior):"
              : "Texto no modelo:"}
          </p>
          <blockquote className={l.lgPedidoCitacao}>{m.texto}</blockquote>
        </div>
      ) : null}
      {mandar && travado ? <p className={l.lgMeta}>{travado}</p> : null}
      <div className={l.lgPedidoAcoes}>
        {criar ? (
          <Botao carregando={enviando} disabled={ocupado} onClick={aoEnviar}>
            {outro ? "Criar outro modelo" : "Criar o modelo"}
          </Botao>
        ) : mandar ? (
          <Botao carregando={enviando} disabled={ocupado || !!travado} onClick={aoEnviar}>
            Mandar o texto atual para a análise
          </Botao>
        ) : null}
        <Botao
          variante="contorno"
          icone={<RefreshCw size={16} aria-hidden="true" />}
          carregando={lendo}
          disabled={ocupado}
          onClick={aoConferir}
        >
          Conferir de novo
        </Botao>
      </div>
    </div>
  );
}
