import { useState } from "react";

import { Aviso, Botao } from "@/components/subido";

import { textoErroModoTeste, type ModoTesteDaConversa } from "./modoTeste";
import { useModoTeste, useModoTesteDaConversa } from "../dados/modoTeste";
import { usePapel } from "../papel";

/** O texto da faixa, puro: quem está fora não recebe resposta da Ciranda; quem está dentro, sim. */
export function textoFaixaModoTeste(
  estado: ModoTesteDaConversa,
  primeiroNome: string,
): string | null {
  if (!estado.ligado) return null;
  return estado.atende
    ? `Modo teste: ${primeiroNome} está na lista, e a Ciranda responde.`
    : `Modo teste: ${primeiroNome} está fora da lista. A Ciranda não responde, mas a equipe pode responder normalmente.`;
}

/**
 * A faixa do modo teste na conversa (o Chat e a gaveta do Kanban; spec, seção 5):
 * com o modo ligado, diz se a Ciranda responde este contato. O admin inclui ou tira o contato da lista
 * ali mesmo ("Incluir no teste" entra pelo número dele ou, sem número, pelo contato; "Tirar do teste"
 * tira todas as linhas que o incluem). Desligado, nada.
 */
export function FaixaModoTeste({
  conversaId,
  contatoId,
  primeiroNome,
  className,
}: {
  conversaId: string;
  contatoId: string;
  primeiroNome: string;
  className?: string | undefined;
}) {
  const { papel } = usePapel();
  const { acoes } = useModoTeste();
  const leitura = useModoTesteDaConversa(conversaId);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const estado = leitura.dados;
  const texto = estado ? textoFaixaModoTeste(estado, primeiroNome) : null;
  if (!estado || !texto) return null;
  const admin = papel === "admin";

  const mudar = async () => {
    if (ocupado) return;
    setOcupado(true);
    const r = estado.incluido
      ? await acoes.removerContato(contatoId)
      : await acoes.incluirContato(contatoId);
    setOcupado(false);
    setErro(r.ok ? null : textoErroModoTeste(r.erro));
  };

  return (
    <div
      className={className}
      // entre o cabeçalho e as mensagens da conversa (a coluna é flex): não cresce
      style={{ flex: "none", padding: "8px var(--cv-pad, 20px) 0" }}
      data-faixa-modo-teste={estado.atende ? "dentro" : "fora"}
    >
      <Aviso
        tom="info"
        compacto
        acao={
          admin ? (
            <Botao
              variante="contorno"
              tamanho="compacto"
              carregando={ocupado}
              onClick={() => void mudar()}
            >
              {estado.incluido ? "Tirar do teste" : "Incluir no teste"}
            </Botao>
          ) : undefined
        }
      >
        {erro ?? texto}
      </Aviso>
    </div>
  );
}
