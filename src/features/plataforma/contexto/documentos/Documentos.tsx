import { Check, Download, FileText, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";

import { Aviso, Botao, BotaoIcone } from "@/components/subido";
import { type Classes } from "@/components/subido/cx";

import { FecharGaveta, Gaveta } from "../../comum/Gaveta";
import {
  useAcoesDocumentosContexto,
  useDocumentosContexto,
  type DocumentoContexto,
} from "../../dados/contexto-documentos";
import { Carregando, ErroLeitura, Vazio } from "../../dados/estados";
import type { Erro } from "../../dados/tipos";
import { usePapel } from "../../papel";
import { textoDoErro } from "../Editor";
import { useContexto } from "../loja";
import { quando, tamanhoTexto, versaoNaTela } from "../regras";
import { lerDocumento } from "./ler";
import { miniaturaDoPdf } from "./miniatura";
import {
  ACEITA,
  cabeNaVersao,
  MAX_DOCUMENTOS,
  rotuloDoTipo,
  textoDaFalha,
  textoDaRecusaDoServidor,
  tokensTexto,
} from "./regras";
import { VisorDocumento } from "./VisorDocumento";

import estilos from "./Documentos.module.css";

// A gaveta dos documentos do Contexto (spec): a lista da versão na tela
// e, para o admin na versão atual, subir (arrastando o arquivo ou escolhendo no computador) e
// remover. Subir confere o arquivo no navegador (ler.ts), desenha a miniatura da 1ª página do PDF
// (miniatura.ts), guarda o arquivo e pede ao servidor o registro, com a descrição que o modelo da
// Ciranda escreve (dados/contexto-documentos.ts), e põe o id na versão (acoes.trocarDocumentos). Clicar
// no documento abre o visor (VisorDocumento.tsx). Todo membro vê, abre e baixa.

const s = estilos as Classes<
  | "conteudo"
  | "cab"
  | "cabTexto"
  | "tituloLinha"
  | "titulo"
  | "contagem"
  | "apoio"
  | "corpo"
  | "soltar"
  | "soltarIc"
  | "soltarTexto"
  | "escolher"
  | "regra"
  | "lista"
  | "item"
  | "abrir"
  | "miniatura"
  | "sigla"
  | "info"
  | "nome"
  | "meta"
  | "descricao"
  | "andamento"
  | "barra"
  | "acoes"
  | "confirma"
  | "confirmaAcoes"
  | "toast"
  | "toastIc"
  | "sr"
>;

interface Props {
  aberta: boolean;
  aoFechar: () => void;
  /** O relógio do "Hoje, 18:20" (os testes fixam; padrão: agora). */
  agora?: number | undefined;
}

type Fase = "lendo" | "guardando" | "descrevendo";

/** Quanto tempo o aviso de sucesso fica na tela. */
const SUCESSO_MS = 5000;

/** A recusa de subir o arquivo (o bucket, o upload ou o registro com a descrição). */
function textoDaRecusaDeSubir(erro: Erro, detalhe: string | undefined, nome: string): string {
  if (erro === "sem_acesso" || erro === "sem_permissao") return "Só o admin pode subir documentos.";
  if (erro === "limite_documentos") return textoDoErro("limite_documentos");
  return textoDaRecusaDoServidor(erro === "falha" ? detalhe : undefined, nome);
}

/** A linha do envio e o leitor de tela durante o upload. */
const NA_FASE: Record<Fase, { linha: string; andamento: (nome: string) => string }> = {
  lendo: { linha: "Conferindo o arquivo…", andamento: (n) => `Conferindo ${n}.` },
  guardando: { linha: "Guardando…", andamento: (n) => `Guardando ${n}.` },
  descrevendo: {
    linha: "Lendo e descrevendo o documento…",
    andamento: (n) => `A Ciranda está lendo ${n} para descrever o documento.`,
  },
};

/** "PDF", "MD" ou "TXT", na miniatura sem imagem. */
function sigla(mime: string): string {
  if (mime === "application/pdf") return "PDF";
  if (mime === "text/markdown") return "MD";
  return "TXT";
}

function Miniatura({ src, mime }: { src?: string | null | undefined; mime: string }) {
  return (
    <span className={s.miniatura} data-tipo={sigla(mime)} aria-hidden="true">
      {src ? <img src={src} alt="" /> : <FileText size={20} strokeWidth={1.6} />}
      <span className={s.sigla}>{sigla(mime)}</span>
    </span>
  );
}

export function Documentos({ aberta, aoFechar, agora }: Props) {
  return (
    <Gaveta
      aberta={aberta}
      aoFechar={aoFechar}
      rotulo="Documentos do Contexto"
      largura="min(480px, 100% - 24px)"
    >
      {aberta ? <Conteudo aoFechar={aoFechar} agora={agora} /> : null}
    </Gaveta>
  );
}

function Conteudo({ aoFechar, agora }: Omit<Props, "aberta">) {
  const { estado, acoes } = useContexto();
  const { papel } = usePapel();
  const versao = versaoNaTela(estado);
  const podeMudar = papel === "admin" && estado.vendo === null;
  const lista = useDocumentosContexto(versao.documentos);
  const docs = lista.dados ?? [];
  const arquivos = useAcoesDocumentosContexto();
  const entrada = useRef<HTMLInputElement>(null);
  const [etapa, setEtapa] = useState<{
    fase: Fase;
    nome: string;
    mime: string;
    miniatura?: string | null;
  } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [removendo, setRemovendo] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);
  const [vendo, setVendo] = useState<DocumentoContexto | null>(null);
  const [arrastando, setArrastando] = useState(false);
  const montado = useRef(true);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);
  // o aviso de sucesso some sozinho; o de erro fica até fechar
  useEffect(() => {
    if (!sucesso) return;
    const t = setTimeout(() => setSucesso(null), SUCESSO_MS);
    return () => clearTimeout(t);
  }, [sucesso]);
  // um arquivo solto fora da área, com a gaveta aberta, não abre no navegador (o que tiraria a
  // pessoa da Ciranda): o arrastar de arquivos é barrado na janela toda
  useEffect(() => {
    const barrar = (ev: globalThis.DragEvent) => {
      if (ev.dataTransfer?.types.includes("Files")) ev.preventDefault();
    };
    window.addEventListener("dragover", barrar);
    window.addEventListener("drop", barrar);
    return () => {
      window.removeEventListener("dragover", barrar);
      window.removeEventListener("drop", barrar);
    };
  }, []);
  const relogio = agora ?? Date.now();
  // sem a lista da versão (carregando ou com erro), não dá para conferir os limites antes de subir
  const semLista = lista.carregando || lista.erro !== null;
  const ocupado = etapa !== null || gravando;
  const desligado = ocupado || semLista;

  const subir = async (arquivo: File) => {
    // a lista e a versão do clique: se outro admin mexer nos documentos enquanto lê e guarda, o
    // banco devolve contexto_mudou em vez de apagar o documento dele
    const { id: base, documentos: ids } = versao;
    if (semLista) return;
    // uma confirmação de remover aberta fecha: a remoção espera o upload terminar
    setRemovendo(null);
    setErro(null);
    setSucesso(null);
    // o limite antes de ler o arquivo: nada de abrir um PDF que não vai caber
    if (cabeNaVersao(docs.length)) {
      setErro(textoDaFalha("quantos", arquivo.name));
      return;
    }
    setEtapa({ fase: "lendo", nome: arquivo.name, mime: arquivo.type });
    const lido = await lerDocumento(arquivo);
    const recusa = lido.ok ? cabeNaVersao(docs.length) : lido.falha;
    if (!montado.current) return;
    if (!lido.ok || recusa) {
      setEtapa(null);
      setErro(textoDaFalha(recusa ?? "ilegivel", arquivo.name));
      return;
    }
    // a miniatura da 1ª página (só PDF): se falhar, o documento sobe sem ela
    const miniatura = lido.mime === "application/pdf" ? await miniaturaDoPdf(arquivo) : null;
    if (!montado.current) return;
    setEtapa({ fase: "lendo", nome: arquivo.name, mime: lido.mime, miniatura });
    const r = await arquivos.subir(
      { arquivo, nome: arquivo.name, mime: lido.mime, miniatura },
      (fase) => {
        if (montado.current) setEtapa({ fase, nome: arquivo.name, mime: lido.mime, miniatura });
      },
    );
    const g = r.ok && r.valor ? await acoes.trocarDocumentos([...ids, r.valor], base) : null;
    if (!montado.current) return;
    setEtapa(null);
    if (!r.ok) setErro(textoDaRecusaDeSubir(r.erro, r.detalhe, arquivo.name));
    else if (!g || !g.ok)
      setErro(g ? textoDoErro(g.erro) : textoDaRecusaDeSubir("falha", undefined, arquivo.name));
    else
      setSucesso(`A Ciranda já consulta ${arquivo.name}${g.versao ? ` (versão ${g.versao})` : ""}.`);
  };

  const escolheu = (ev: ChangeEvent<HTMLInputElement>) => {
    const arquivo = ev.target.files?.[0];
    // o mesmo arquivo de novo também dispara o change
    ev.target.value = "";
    if (arquivo) void subir(arquivo);
  };

  const soltou = (ev: DragEvent<HTMLDivElement>) => {
    ev.preventDefault();
    setArrastando(false);
    const arquivo = ev.dataTransfer.files?.[0];
    if (arquivo && !desligado) void subir(arquivo);
  };

  const remover = async (doc: DocumentoContexto) => {
    setGravando(true);
    const g = await acoes.trocarDocumentos(
      versao.documentos.filter((id) => id !== doc.id),
      versao.id,
    );
    if (!montado.current) return;
    setGravando(false);
    setRemovendo(null);
    if (!g.ok) setErro(textoDoErro(g.erro));
    else
      setSucesso(
        `${doc.nome} saiu do Contexto${g.versao ? ` (versão ${g.versao})` : ""}. Ele continua nas versões antigas.`,
      );
  };

  /** Baixa pelo link assinado. Devolve false se não deu (quem chamou mostra o aviso). */
  const baixar = async (doc: DocumentoContexto): Promise<boolean> => {
    const r = await arquivos.link(doc);
    if (!r.ok || !r.valor) return false;
    const a = document.createElement("a");
    a.href = r.valor;
    a.rel = "noopener";
    a.click();
    return true;
  };

  let corpo;
  if (lista.carregando)
    corpo = <Carregando forma="lista" quantos={2} rotulo="Carregando os documentos" />;
  else if (lista.erro)
    corpo = (
      <ErroLeitura
        compacto
        erro={lista.erro}
        tentarDeNovo={lista.tentarDeNovo}
        titulo="Não deu para carregar os documentos"
      />
    );
  else if (!docs.length && !etapa)
    corpo = (
      <Vazio
        compacto
        nivelTitulo={3}
        oQueFalta="Nenhum documento ainda"
        porQueImporta={
          podeMudar
            ? "Suba um PDF, Markdown ou TXT: a Ciranda consulta o documento quando o lead pergunta algo que está nele."
            : "Quando o admin subir um documento, ele aparece aqui."
        }
        acao={null}
      />
    );
  else
    corpo = (
      <ul className={s.lista}>
        {etapa ? (
          <li className={s.item} data-subindo="">
            <span className={s.abrir}>
              <Miniatura src={etapa.miniatura} mime={etapa.mime} />
              <span className={s.info}>
                <span className={s.nome} title={etapa.nome}>
                  {etapa.nome}
                </span>
                <span className={s.andamento}>{NA_FASE[etapa.fase].linha}</span>
                <span className={s.barra} aria-hidden="true" />
              </span>
            </span>
          </li>
        ) : null}
        {docs.map((d) => (
          <li key={d.id} className={s.item} data-documento={d.nome}>
            <button
              type="button"
              className={s.abrir}
              onClick={() => setVendo(d)}
              aria-label={`Ver ${d.nome}`}
              aria-describedby={`doc-${d.id}-meta doc-${d.id}-descricao`}
            >
              <Miniatura src={d.miniatura} mime={d.mime} />
              <span className={s.info}>
                <span className={s.nome} title={d.nome}>
                  {d.nome}
                </span>
                <span className={s.meta} id={`doc-${d.id}-meta`}>
                  {rotuloDoTipo(d.mime)} · {tamanhoTexto(d.tamanho)} · {tokensTexto(d.tokens)} ·{" "}
                  {quando(d.criado_em, relogio)}
                </span>
                <span className={s.descricao} id={`doc-${d.id}-descricao`}>
                  {d.descricao}
                </span>
              </span>
            </button>
            <span className={s.acoes}>
              <BotaoIcone
                rotulo={`Baixar ${d.nome}`}
                variante="discreto"
                tamanho="compacto"
                icone={<Download size={18} />}
                onClick={() =>
                  void baixar(d).then((ok) => {
                    if (!ok && montado.current)
                      setErro("Não deu para baixar agora. Verifique a internet e tente de novo.");
                  })
                }
              />
              {podeMudar ? (
                <BotaoIcone
                  rotulo={`Remover ${d.nome}`}
                  variante="discreto"
                  tamanho="compacto"
                  icone={<Trash2 size={18} />}
                  disabled={ocupado}
                  onClick={() => setRemovendo(d.id)}
                />
              ) : null}
            </span>
            {podeMudar && removendo === d.id ? (
              <div className={s.confirma} role="group" aria-label={`Remover ${d.nome}`}>
                <p>A Ciranda deixa de consultar este documento. Ele continua nas versões antigas.</p>
                <div className={s.confirmaAcoes}>
                  <Botao variante="contorno" tamanho="compacto" onClick={() => setRemovendo(null)}>
                    Cancelar
                  </Botao>
                  <Botao
                    variante="perigo"
                    tamanho="compacto"
                    carregando={gravando}
                    disabled={ocupado}
                    onClick={() => void remover(d)}
                  >
                    {gravando ? "Removendo…" : "Remover"}
                  </Botao>
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    );

  return (
    <>
      {/* com o visor aberto por cima, a gaveta de baixo fica inerte para o teclado e o leitor de tela */}
      <div className={s.conteudo} inert={vendo !== null}>
        <div className={s.cab}>
          <div className={s.cabTexto}>
            <div className={s.tituloLinha}>
              <h2 className={s.titulo} tabIndex={-1} data-autofocus="">
                Documentos
              </h2>
              <span className={s.contagem}>
                {docs.length} de {MAX_DOCUMENTOS}
              </span>
            </div>
            <p className={s.apoio}>
              {estado.vendo !== null
                ? `Os documentos da versão ${versao.numero}, só leitura.`
                : "A Ciranda consulta estes documentos quando o lead pergunta algo que está neles."}
            </p>
          </div>
          <FecharGaveta aoFechar={aoFechar} rotulo="Fechar os documentos" />
        </div>

        <div className={s.corpo}>
          {erro ? (
            <Aviso tom="erro" compacto aoFechar={() => setErro(null)}>
              {erro}
            </Aviso>
          ) : null}

          {podeMudar ? (
            <div
              className={s.soltar}
              data-arrastando={arrastando || undefined}
              data-desligado={desligado || undefined}
              onDragOver={(ev) => {
                if (desligado) return;
                ev.preventDefault();
                setArrastando(true);
              }}
              onDragLeave={() => setArrastando(false)}
              onDrop={soltou}
            >
              <input
                ref={entrada}
                type="file"
                accept={ACEITA}
                hidden
                tabIndex={-1}
                aria-hidden="true"
                onChange={escolheu}
              />
              <span className={s.soltarIc} aria-hidden="true">
                <Upload size={18} />
              </span>
              <span className={s.soltarTexto}>
                <span>
                  Arraste um arquivo aqui ou{" "}
                  <button
                    type="button"
                    className={s.escolher}
                    disabled={desligado}
                    onClick={() => entrada.current?.click()}
                  >
                    escolha no computador
                  </button>
                </span>
                <span className={s.regra}>
                  PDF, Markdown ou TXT, até 10 MB. A Ciranda lê também as imagens do PDF.
                </span>
              </span>
            </div>
          ) : null}

          {corpo}
        </div>

        {sucesso ? (
          <div className={s.toast} role="status">
            <span className={s.toastIc} aria-hidden="true">
              <Check size={14} strokeWidth={2.5} />
            </span>
            <span>{sucesso}</span>
          </div>
        ) : null}

        {/* os avisos já falam sozinhos (alert ou status); aqui, só o andamento do envio */}
        <p className={s.sr} aria-live="polite">
          {etapa ? NA_FASE[etapa.fase].andamento(etapa.nome) : ""}
        </p>
      </div>

      <VisorDocumento
        doc={vendo}
        aoFechar={() => setVendo(null)}
        aoBaixar={baixar}
        aoRemover={
          podeMudar
            ? (d) => {
                setVendo(null);
                setRemovendo(d.id);
              }
            : undefined
        }
      />
    </>
  );
}
