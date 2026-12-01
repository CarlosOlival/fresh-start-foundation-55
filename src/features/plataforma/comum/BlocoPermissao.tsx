import type { ReactNode } from "react";
import { Phone, PhoneCall, PhoneForwarded, PhoneOff } from "lucide-react";

import type { Classes } from "@/components/subido/cx";

import estilos from "./BlocoLigacao.module.css";
import { estadoDaPermissao, tituloDaPermissao, type EstadoPermissao } from "./permissao";

const s = estilos as Classes<"blLigacao" | "blCab" | "blIcone" | "blTitulo" | "blResumo">;

const ICONE: Record<EstadoPermissao, typeof Phone> = {
  pedido: PhoneForwarded,
  aceitou: PhoneCall,
  recusou: PhoneOff,
  resposta: Phone,
};

/** O aviso do pedido reservado cujo envio à Meta não foi confirmado (a reserva esquecida, v8). */
export const TEXTO_ENVIO_NAO_CONFIRMADO = "Envio não confirmado";

/**
 * O pedido de permissão para ligar e a resposta do lead no chat (a mensagem do tipo
 * "permissao_ligacao"; spec, seção 3): o que foi ao WhatsApp do lead aparece
 * aqui. O mesmo bloco com contorno da ligação, e não um balão.
 * - Da empresa (saída): "Pedido para ligar", com o texto que o lead recebeu e os tiques do status.
 * - Do lead (entrada): a resposta ("Permitiu ligações pelo WhatsApp por 7 dias", "Recusou…"), pelo
 *   texto que o servidor grava; a recusa em vermelho; sem um desses textos, neutra.
 * - O pedido reservado antes do envio à Meta cuja confirmação não veio (a reserva esquecida: o
 *   Worker parou depois da Meta, ou o banco caiu) diz "Envio não confirmado": ele pode ou não ter
 *   chegado ao lead (spec, seção 3).
 */
export function BlocoPermissao({
  origem,
  texto,
  hora,
  naoConfirmado = false,
}: {
  /** "lead" = a resposta; as outras = o pedido da empresa. */
  origem: string;
  texto: string | null;
  hora?: ReactNode;
  /** O pedido cuja reserva ficou sem o WAMID (envioDoPedidoDePermissao). */
  naoConfirmado?: boolean;
}) {
  const estado = estadoDaPermissao({ origem, texto });
  const Icone = ICONE[estado];
  return (
    <div
      className={s.blLigacao}
      data-permissao={estado}
      data-fase={estado === "recusou" ? "falhou" : undefined}
    >
      <div className={s.blCab}>
        <span className={s.blIcone} aria-hidden="true">
          <Icone size={16} strokeWidth={2} />
        </span>
        <p className={s.blTitulo}>{tituloDaPermissao({ origem, texto })}</p>
        {hora}
      </div>
      {estado === "pedido" && texto ? <p className={s.blResumo}>{texto}</p> : null}
      {estado === "pedido" && naoConfirmado ? (
        <p className={s.blResumo} data-envio="nao_confirmado">
          {TEXTO_ENVIO_NAO_CONFIRMADO}
        </p>
      ) : null}
    </div>
  );
}
