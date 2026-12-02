import { FlaskConical } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { Aviso, Botao, Campo, cx } from "@/components/subido";
import { s as lista } from "@/features/onboarding/lista";
import { IC } from "@/features/onboarding/lista/dados";
import { formatarNumero, normalizarNumero } from "@/features/servidor/numero-whatsapp";

import {
  LIMITE_NOME_TESTE,
  LIMITE_NUMEROS_TESTE,
  quantosNumeros,
  textoErroModoTeste,
  type LinhaTeste,
  type ResultadoModoTeste,
} from "../comum/modoTeste";
import { Carregando, ErroLeitura } from "../dados/estados";
import { useModoTeste } from "../dados/modoTeste";
import { ID_CARTAO_MODO_TESTE } from "../IndicadorModoTeste";
import estilosTeste from "./CartaoModoTeste.module.css";
import { c } from "./estilos";
import { DialogoConfirmar, LinhaEstado } from "./pecas";

import type { Classes } from "@/components/subido/cx";

const t = estilosTeste as Classes<
  "lista" | "linha" | "linhaTexto" | "numero" | "nome" | "vazia" | "incluir" | "conta"
>;

/** As confirmações (decisões do Alexandre: a lista vazia é a pausa; desligar não responde o de antes). */
export const CONFIRMAR_LIGAR_VAZIO = {
  titulo: "Ligar o modo teste com a lista vazia?",
  texto:
    "A Ciranda não vai responder ninguém até você incluir um número (funciona como uma pausa). A equipe continua enviando normalmente.",
  acao: "Ligar e pausar a Ciranda",
} as const;
export const CONFIRMAR_DESLIGAR = {
  titulo: "Desligar o modo teste?",
  texto:
    "A Ciranda volta a atender todo mundo. O que chegou durante o teste fica sem resposta: ela responde a próxima mensagem de cada pessoa.",
  acao: "Desligar o modo teste",
} as const;

/** O que a linha mostra: o número formatado, ou o contato (só BSUID ou @lid), e o nome dado. */
function rotuloDaLinha(l: LinhaTeste): { principal: string; apoio: string | null } {
  if (l.numero) return { principal: formatarNumero(l.numero), apoio: l.nome };
  const contato = l.contatoNome ?? l.nome ?? "Contato do WhatsApp";
  return { principal: contato, apoio: "Incluído pela conversa" };
}

interface Props {
  admin: boolean;
  oculto: boolean;
  /** O aviso rápido da tela (o toast da Configuração). */
  aoAvisar: (texto: string, tom?: "ok" | "info") => void;
}

/**
 * O cartão "Modo teste" da Configuração (spec, seção 5), acima do ritmo: o
 * interruptor (nasce desligado), a lista (até 50) e o campo de incluir, com a prévia do número. Com
 * o modo ligado, a Ciranda só responde quem está na lista; a lista vazia funciona como pausa. O
 * atendente só vê (a Configuração é do admin). No banco, cada ação é uma função do modo teste, com a
 * troca de estado na mesma transação; no exemplo, a memória.
 */
export function CartaoModoTeste({ admin, oculto, aoAvisar }: Props) {
  const { leitura, acoes } = useModoTeste();
  const estado = leitura.dados;
  const [numero, setNumero] = useState("");
  const [nome, setNome] = useState("");
  const [erroCampo, setErroCampo] = useState<string | null>(null);
  const [erroAcao, setErroAcao] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState<"ligar" | "desligar" | null>(null);
  const idBase = useId();

  const ligado = estado?.ligado === true;
  const numeros = estado?.numeros ?? [];
  const cheia = numeros.length >= LIMITE_NUMEROS_TESTE;
  const previa = numero.trim() ? normalizarNumero(numero) : null;

  const resultado = (r: ResultadoModoTeste, ok: string) => {
    if (r.ok) {
      setErroAcao(null);
      aoAvisar(ok);
      return true;
    }
    setErroAcao(textoErroModoTeste(r.erro));
    return false;
  };

  const definir = async (valor: boolean) => {
    setConfirmar(null);
    setOcupado("definir");
    const r = await acoes.definir(valor);
    setOcupado(null);
    resultado(
      r,
      valor ? "Modo teste ligado." : "Modo teste desligado. A Ciranda volta a atender todo mundo.",
    );
  };

  const alternar = () => {
    if (!admin || ocupado || !estado) return;
    if (ligado) setConfirmar("desligar");
    else if (numeros.length === 0) setConfirmar("ligar");
    else void definir(true);
  };

  const incluir = async (ev: FormEvent) => {
    ev.preventDefault();
    if (ocupado) return;
    if (!numero.trim() || !previa) {
      setErroCampo(textoErroModoTeste("numero_invalido"));
      return;
    }
    setErroCampo(null);
    setOcupado("incluir");
    const r = await acoes.incluir(numero, nome.trim() || null);
    setOcupado(null);
    if (!r.ok && (r.erro === "numero_invalido" || r.erro === "ja_incluido")) {
      setErroCampo(textoErroModoTeste(r.erro));
      return;
    }
    if (resultado(r, `${formatarNumero(previa)} entrou no teste.`)) {
      setNumero("");
      setNome("");
    }
  };

  const remover = async (l: LinhaTeste) => {
    if (ocupado) return;
    setOcupado(l.id);
    const r = await acoes.remover(l.id);
    setOcupado(null);
    resultado(r, `${rotuloDaLinha(l).principal} saiu do teste.`);
  };

  const idNumero = `${idBase}-numero`;
  const idNome = `${idBase}-nome`;

  return (
    <section
      id={ID_CARTAO_MODO_TESTE}
      className={cx(c.cfCartao, c.cfBlk, oculto && c.cfOculto)}
      aria-labelledby="cfg-m-teste cfg-h-teste"
      tabIndex={-1}
    >
      <header className={c.cfBlkCab}>
        <span className={lista.linhaIcone} aria-hidden="true">
          <FlaskConical size={20} strokeWidth={1.75} />
        </span>
        <div className={c.cfBlkTitulo}>
          <p className={c.cfMeta} id="cfg-m-teste">
            Modo teste
          </p>
          <h2 id="cfg-h-teste" tabIndex={-1} className={c.cfBlkH}>
            A Ciranda só responde a sua lista
          </h2>
        </div>
        {estado &&
          (ligado ? (
            <LinhaEstado tom="atencao" icone={IC.triangulo}>
              {numeros.length === 0
                ? "Ligado · Ciranda pausada"
                : `Ligado · ${quantosNumeros(numeros.length)}`}
            </LinhaEstado>
          ) : (
            <LinhaEstado tom="ok" icone={IC.ok}>
              Desligado
            </LinhaEstado>
          ))}
      </header>
      <p className={c.cfApoio}>
        Para testar a Ciranda com segurança: com o modo ligado, ela só responde os números desta lista.
        A equipe continua enviando para qualquer contato, e o que chegar de outras pessoas fica no
        Chat, sem resposta da Ciranda.
      </p>

      {!estado ? (
        leitura.erro ? (
          <ErroLeitura
            erro={leitura.erro}
            titulo="Não deu para carregar o modo teste"
            tentarDeNovo={leitura.tentarDeNovo}
            compacto
          />
        ) : (
          <Carregando forma="texto" quantos={2} rotulo="Carregando o modo teste" />
        )
      ) : (
        <>
          <div className={c.cfReg} role="group" aria-labelledby="cfg-rot-teste">
            <div className={c.cfRegCab}>
              <p className={c.cfCampoRotulo} id="cfg-rot-teste">
                Modo teste
              </p>
              {admin ? (
                <button
                  type="button"
                  role="switch"
                  className={c.cfChave}
                  aria-checked={ligado}
                  aria-labelledby="cfg-rot-teste"
                  aria-describedby="cfg-ajuda-teste"
                  aria-disabled={ocupado ? true : undefined}
                  onClick={alternar}
                >
                  <span className={c.cfChaveTrilho} aria-hidden="true">
                    <span className={c.cfChaveBola} />
                  </span>
                  <span className={c.cfChaveRot} aria-hidden="true">
                    {ligado ? "Ligado" : "Desligado"}
                  </span>
                </button>
              ) : (
                <span className={c.cfChaveRot} data-so="">
                  {ligado ? "Ligado" : "Desligado"}
                </span>
              )}
            </div>
            <p className={c.cfAjuda} id="cfg-ajuda-teste">
              {ligado
                ? numeros.length === 0
                  ? "A lista está vazia: a Ciranda não responde ninguém agora (funciona como pausa)."
                  : `A Ciranda só responde ${quantosNumeros(numeros.length)} da lista.`
                : "A Ciranda atende todo mundo. Inclua os números de teste antes de ligar, se quiser."}
            </p>
          </div>

          {erroAcao ? (
            <Aviso tom="erro" compacto>
              {erroAcao}
            </Aviso>
          ) : null}

          <div className={c.cfReg} role="group" aria-labelledby="cfg-rot-lista">
            <div className={c.cfRegCab}>
              <p className={c.cfCampoRotulo} id="cfg-rot-lista">
                Números de teste
              </p>
              <span className={t.conta}>
                {numeros.length} de {LIMITE_NUMEROS_TESTE}
              </span>
            </div>
            {numeros.length === 0 ? (
              <p className={t.vazia}>
                Nenhum número ainda. Inclua o seu WhatsApp (e o de quem vai testar) aqui embaixo, ou
                use &quot;Incluir no teste&quot; na conversa.
              </p>
            ) : (
              <ul className={t.lista} aria-label="Números de teste">
                {numeros.map((l) => {
                  const r = rotuloDaLinha(l);
                  return (
                    <li key={l.id} className={t.linha}>
                      <span className={t.linhaTexto}>
                        <span className={t.numero}>{r.principal}</span>
                        {r.apoio ? <span className={t.nome}>{r.apoio}</span> : null}
                      </span>
                      {admin ? (
                        <Botao
                          variante="discreto"
                          tamanho="compacto"
                          carregando={ocupado === l.id}
                          disabled={!!ocupado && ocupado !== l.id}
                          aria-label={`Tirar ${r.principal} do teste`}
                          onClick={() => void remover(l)}
                        >
                          Tirar
                        </Botao>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {admin ? (
            <form
              className={t.incluir}
              onSubmit={(ev) => void incluir(ev)}
              noValidate
              aria-label="Incluir número de teste"
            >
              <Campo
                id={idNumero}
                rotulo="WhatsApp com DDD"
                inputMode="tel"
                autoComplete="off"
                placeholder="(11) 98765-4321"
                value={numero}
                onChange={(ev) => {
                  setNumero(ev.target.value);
                  setErroCampo(null);
                }}
                erro={erroCampo ?? undefined}
                dica={
                  previa
                    ? `Vai entrar como ${formatarNumero(previa)}`
                    : "Fora do Brasil, comece com + e o código do país."
                }
                disabled={cheia}
              />
              <Campo
                id={idNome}
                rotulo="Nome (opcional)"
                autoComplete="off"
                maxLength={LIMITE_NOME_TESTE}
                value={nome}
                onChange={(ev) => setNome(ev.target.value)}
                disabled={cheia}
              />
              <Botao
                type="submit"
                carregando={ocupado === "incluir"}
                disabled={cheia || (!!ocupado && ocupado !== "incluir")}
              >
                Incluir
              </Botao>
            </form>
          ) : null}
          {admin && cheia ? (
            <p className={c.cfAjuda}>{textoErroModoTeste("limite_numeros")}</p>
          ) : null}
        </>
      )}

      {confirmar === "ligar" ? (
        <DialogoConfirmar
          {...CONFIRMAR_LIGAR_VAZIO}
          aoCancelar={() => setConfirmar(null)}
          aoConfirmar={() => void definir(true)}
        />
      ) : confirmar === "desligar" ? (
        <DialogoConfirmar
          {...CONFIRMAR_DESLIGAR}
          aoCancelar={() => setConfirmar(null)}
          aoConfirmar={() => void definir(false)}
        />
      ) : null}
    </section>
  );
}
