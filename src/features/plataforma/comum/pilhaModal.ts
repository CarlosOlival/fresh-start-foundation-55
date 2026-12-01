// A pilha dos diálogos modais da plataforma: a Gaveta (sem `ancorada`) e a folha do Ligar no celular.
// Os dois podem ficar abertos juntos: com o Ligar aberto em 700 px, a Ficha do lead abre por cima
// (a Gaveta modal), e a tela que estreita para o celular faz do Ligar a folha modal, por cima da Ficha.
// Antes, cada um travava a rolagem do body sozinho, guardando o valor que achava lá; fechados fora de
// ordem, quem fechava por último devolvia o "hidden" do outro, e a página ficava sem rolar sem nenhum
// modal aberto (3ª revisão do Sol, PR #30). Aqui fica o que é de todos:
// - a rolagem do body trava quando entra o primeiro modal e volta ao valor de antes quando sai o
//   último, em qualquer ordem;
// - só o topo (o último que entrou, que é o que fica por cima na tela) trata o Esc e prende o Tab
//   (`noTopo`), e o foco fica nele: ao entrar e ao voltar ao topo (o de cima saiu), o foco que está
//   fora vai para dentro (`focar`);
// - só vale o inert do topo. A folha do Ligar deixa o resto da página inert (`inertarFundo`); a Gaveta
//   não, porque os avisos e as regiões aria-live da página seguem falando com ela aberta (o Tab fica
//   preso nela e ela tem o aria-modal). Quando o topo muda, o inert de antes sai e o do topo novo
//   entra: fechar devolve a página ao estado do modal de baixo.

import { inertarFora } from "./inerte";

export interface CamadaModal {
  /** O que é da camada: fica fora do inert e conta como "dentro" para o foco (o painel, o véu). */
  elementos(): readonly (Element | null | undefined)[];
  /** Põe o foco na camada (o primeiro campo, o painel). Só é chamado com o foco fora dela. */
  focar(): void;
  /** No topo, o resto da página fica inert (a folha do Ligar, que fica no lugar, sem portal). */
  inertarFundo?: boolean | undefined;
}

const pilha: CamadaModal[] = [];
let rolagemAntes: string | null = null;
let desfazerInert: (() => void) | null = null;

function dentroDe(camada: CamadaModal, alvo: Element | null): boolean {
  if (!alvo) return false;
  return camada.elementos().some((el) => !!el && el.contains(alvo));
}

const topo = (): CamadaModal | undefined => pilha[pilha.length - 1];

/** O inert de antes sai e o do topo de agora entra (só a folha do Ligar deixa o fundo inert). */
function aplicarInertDoTopo(): void {
  desfazerInert?.();
  desfazerInert = null;
  const t = topo();
  if (t?.inertarFundo) desfazerInert = inertarFora(t.elementos());
}

/** O foco que está fora do topo (no body, num modal de baixo, na página) vai para o topo. */
function focarNoTopo(): void {
  const t = topo();
  if (t && !dentroDe(t, document.activeElement)) t.focar();
}

/**
 * Põe a camada no topo da pilha. A primeira trava a rolagem do body; a camada recebe o inert do resto
 * (se pedir) e o foco, se ele estiver fora dela. Devolve quem tira a camada (de qualquer posição): se
 * ela era o topo, a de baixo volta a ser o topo, com o inert dela e o foco; a última devolve a rolagem.
 */
export function entrarNaPilha(camada: CamadaModal): () => void {
  if (pilha.length === 0) {
    rolagemAntes = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  pilha.push(camada);
  aplicarInertDoTopo();
  focarNoTopo();
  let saiu = false;
  return () => {
    if (saiu) return;
    saiu = true;
    const i = pilha.indexOf(camada);
    if (i < 0) return;
    const eraTopo = i === pilha.length - 1;
    pilha.splice(i, 1);
    if (eraTopo) {
      aplicarInertDoTopo();
      focarNoTopo();
    }
    if (pilha.length === 0) {
      document.body.style.overflow = rolagemAntes ?? "";
      rolagemAntes = null;
    }
  };
}

/** A camada está no topo da pilha (é ela quem trata o Esc e o Tab)? */
export function noTopo(camada: CamadaModal): boolean {
  return topo() === camada;
}

/** Nenhum modal aberto: um painel que não é modal (o Ligar no computador) pode tratar o Esc. */
export function pilhaVazia(): boolean {
  return pilha.length === 0;
}

/**
 * O foco de quem fechou volta ao `alvo` (quem abriu), se não há modal aberto ou se o alvo está dentro
 * do topo. Se o alvo ficou fora do topo (atrás de outro modal), o foco fica no topo.
 */
export function devolverFoco(alvo: HTMLElement | null | undefined): void {
  const t = topo();
  if (t && !(alvo && dentroDe(t, alvo))) {
    focarNoTopo();
    return;
  }
  if (alvo?.isConnected) alvo.focus({ preventScroll: true });
}
