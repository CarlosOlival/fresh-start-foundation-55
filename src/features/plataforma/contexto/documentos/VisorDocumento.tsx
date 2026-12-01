import { Download, Maximize2, Minus, Plus, Trash2, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { Aviso, BotaoIcone } from "@/components/subido";
import { cx, type Classes } from "@/components/subido/cx";

import { Gaveta } from "../../comum/Gaveta";
import { IndicadorModoTesteCheia } from "../../IndicadorModoTeste";
import { useArquivoDocumento, type DocumentoContexto } from "../../dados/contexto-documentos";
import { Carregando, ErroLeitura } from "../../dados/estados";
import { tamanhoTexto } from "../regras";
import { rotuloDoTipo } from "./regras";
import type { ControleVisorPdf } from "./visor-pdf";

/** A classe da área do visor de PDF (o CSS do pdf.js vale só dentro dela; visor-pdf.ts). */
const CLASSE_AREA_PDF = "nina-pdf";

import estilos from "./VisorDocumento.module.css";

// Ver o documento sem baixar (spec, "Ver o documento";
// spec): uma segunda gaveta, larga no computador e em tela cheia no
// celular. PDF pelo visor do pdf.js (visor-pdf.ts), Markdown formatado (VisorMarkdown.tsx) e TXT como
// texto. O arquivo vem pelo download do Storage, sob RLS. Os módulos pesados só carregam aqui.

const s = estilos as Classes<
  | "barra"
  | "barraTexto"
  | "nome"
  | "meta"
  | "acoes"
  | "separador"
  | "area"
  | "pdfArea"
  | "pdfRolagem"
  | "pdfCarregando"
  | "texto"
  | "estado"
  | "avisoBaixar"
>;

/** O Markdown sem formatação, quando o módulo do react-markdown não carregou (sem internet). */
function MarkdownComoTexto({ texto }: { texto: string }) {
  return <pre className={s.texto}>{texto}</pre>;
}

// os módulos pesados (o visor do pdf.js e o react-markdown) só no navegador: no pacote do servidor
// (import.meta.env.SSR), o import some, e o servidor do Worker não leva nenhum dos dois. Se o
// módulo do Markdown não carregar, o texto aparece sem formatação, dentro do visor, em vez de a
// falha subir para a tela inteira (4ª revisão do Sol)
const VisorMarkdown = import.meta.env.SSR
  ? () => null
  : lazy(() => import("./VisorMarkdown").catch(() => ({ default: MarkdownComoTexto })));
const carregarVisorPdf = import.meta.env.SSR
  ? () => Promise.reject(new Error("so_no_navegador"))
  : () => import("./visor-pdf");

interface Props {
  /** O documento aberto; null fecha. */
  doc: DocumentoContexto | null;
  aoFechar: () => void;
  /** Baixa o arquivo; devolve false se não deu (o aviso aparece no próprio visor). */
  aoBaixar: (doc: DocumentoContexto) => Promise<boolean>;
  /** Só o admin na versão atual: o Remover do visor (a gaveta da lista pede a confirmação). */
  aoRemover?: ((doc: DocumentoContexto) => void) | undefined;
}

export function VisorDocumento({ doc, aoFechar, aoBaixar, aoRemover }: Props) {
  return (
    <Gaveta
      aberta={doc !== null}
      aoFechar={aoFechar}
      rotulo={doc ? `Ver ${doc.nome}` : "Ver o documento"}
      largura="min(980px, 100% - 24px)"
    >
      {doc ? (
        // trocar de documento começa do zero: a página, o aviso de baixar e o visor
        <Conteudo
          key={doc.id}
          doc={doc}
          aoFechar={aoFechar}
          aoBaixar={aoBaixar}
          aoRemover={aoRemover}
        />
      ) : null}
    </Gaveta>
  );
}

function Conteudo({
  doc,
  aoFechar,
  aoBaixar,
  aoRemover,
}: Omit<Props, "doc"> & { doc: DocumentoContexto }) {
  const arquivo = useArquivoDocumento(doc.id);
  const pdf = doc.mime === "application/pdf";
  const [pagina, setPagina] = useState<{ atual: number; total: number } | null>(null);
  const [erroBaixar, setErroBaixar] = useState(false);
  const controle = useRef<ControleVisorPdf | null>(null);

  let corpo;
  if (arquivo.carregando)
    corpo = (
      <div className={s.estado}>
        <Carregando forma="lista" quantos={3} rotulo={`Abrindo ${doc.nome}`} />
      </div>
    );
  else if (arquivo.erro || !arquivo.dados)
    corpo = (
      <div className={s.estado}>
        <ErroLeitura
          compacto
          erro={arquivo.erro ?? "falha"}
          tentarDeNovo={arquivo.tentarDeNovo}
          titulo="Não deu para abrir o documento"
        />
      </div>
    );
  else if (pdf)
    corpo = (
      <VisorPdf
        arquivo={arquivo.dados}
        nome={doc.nome}
        controle={controle}
        aoMudarPagina={(atual, total) => setPagina({ atual, total })}
      />
    );
  else corpo = <VisorTexto arquivo={arquivo.dados} markdown={doc.mime === "text/markdown"} />;

  return (
    <>
      <div className={s.barra}>
        <div className={s.barraTexto}>
          <h2 className={s.nome} tabIndex={-1} data-autofocus="" title={doc.nome}>
            {doc.nome}
          </h2>
          <p className={s.meta}>
            {rotuloDoTipo(doc.mime)} · {tamanhoTexto(doc.tamanho)}
            {pdf && pagina ? ` · página ${pagina.atual} de ${pagina.total}` : ""}
          </p>
        </div>
        <div className={s.acoes}>
          {/* o visor é uma gaveta modal (no celular, a tela cheia; no computador, o véu desfoca o
              menu): o indicador do modo teste (S5) */}
          <IndicadorModoTesteCheia ate="sempre" />
          {pdf ? (
            <>
              <BotaoIcone
                rotulo="Diminuir"
                variante="discreto"
                tamanho="compacto"
                icone={<Minus size={18} />}
                onClick={() => controle.current?.menos()}
              />
              <BotaoIcone
                rotulo="Ajustar à largura"
                variante="discreto"
                tamanho="compacto"
                icone={<Maximize2 size={18} />}
                onClick={() => controle.current?.ajustar()}
              />
              <BotaoIcone
                rotulo="Aumentar"
                variante="discreto"
                tamanho="compacto"
                icone={<Plus size={18} />}
                onClick={() => controle.current?.mais()}
              />
              <span className={s.separador} aria-hidden="true" />
            </>
          ) : null}
          <BotaoIcone
            rotulo={`Baixar ${doc.nome}`}
            variante="discreto"
            tamanho="compacto"
            icone={<Download size={18} />}
            onClick={() => {
              setErroBaixar(false);
              void aoBaixar(doc).then((ok) => setErroBaixar(!ok));
            }}
          />
          {aoRemover ? (
            <BotaoIcone
              rotulo={`Remover ${doc.nome}`}
              variante="discreto"
              tamanho="compacto"
              icone={<Trash2 size={18} />}
              onClick={() => aoRemover(doc)}
            />
          ) : null}
          <BotaoIcone
            rotulo="Fechar o documento"
            variante="discreto"
            tamanho="compacto"
            icone={<X size={18} />}
            onClick={aoFechar}
          />
        </div>
      </div>
      <div className={s.area}>
        {erroBaixar ? (
          <div className={s.avisoBaixar}>
            <Aviso tom="erro" compacto aoFechar={() => setErroBaixar(false)}>
              Não deu para baixar agora. Verifique a internet e tente de novo.
            </Aviso>
          </div>
        ) : null}
        {corpo}
      </div>
    </>
  );
}

function VisorPdf({
  arquivo,
  nome,
  controle,
  aoMudarPagina,
}: {
  arquivo: Blob;
  nome: string;
  controle: { current: ControleVisorPdf | null };
  aoMudarPagina: (atual: number, total: number) => void;
}) {
  const rolagem = useRef<HTMLDivElement>(null);
  const [falhou, setFalhou] = useState(false);
  // até a 1ª página aparecer (carregar o pdf.js, abrir o arquivo, desenhar), a área mostra o carregando
  const [pronto, setPronto] = useState(false);
  // "Tentar de novo" conta uma tentativa nova: o efeito roda de novo e monta o visor do zero
  const [tentativa, setTentativa] = useState(0);
  const aoMudar = useRef(aoMudarPagina);
  aoMudar.current = aoMudarPagina;

  useEffect(() => {
    // fechar, trocar de documento ou tentar de novo cancela a abertura em andamento
    const fim = new AbortController();
    void (async () => {
      const bytes = new Uint8Array(await arquivo.arrayBuffer());
      const { montarVisorPdf } = await carregarVisorPdf();
      if (fim.signal.aborted || !rolagem.current) return;
      const montado = await montarVisorPdf({
        container: rolagem.current,
        bytes,
        sinal: fim.signal,
        aoMudarPagina: (a, t) => aoMudar.current(a, t),
        aoPronto: () => {
          if (!fim.signal.aborted) setPronto(true);
        },
        aoErro: () => {
          if (!fim.signal.aborted) setFalhou(true);
        },
      });
      // os botões de zoom só falam com o visor desta abertura, nunca com um que já fechou
      if (!fim.signal.aborted) controle.current = montado;
    })().catch(() => {
      if (!fim.signal.aborted) setFalhou(true);
    });
    return () => {
      fim.abort();
      controle.current = null;
    };
  }, [arquivo, controle, tentativa]);

  return (
    <div className={cx(s.pdfArea, CLASSE_AREA_PDF)}>
      {falhou ? (
        <div className={s.estado}>
          <ErroLeitura
            compacto
            erro="falha"
            tentarDeNovo={() => {
              setFalhou(false);
              setPronto(false);
              setTentativa((n) => n + 1);
            }}
            titulo={`Não deu para mostrar ${nome}. Tente de novo ou baixe o arquivo.`}
          />
        </div>
      ) : null}
      {!falhou && !pronto ? (
        <div className={s.pdfCarregando}>
          <Carregando forma="lista" quantos={3} rotulo={`Abrindo ${nome}`} />
        </div>
      ) : null}
      {/* o PDFViewer exige o contêiner com posição absoluta; as páginas, cada abertura põe as suas.
          Durante o carregando ele fica por baixo, com o tamanho de verdade (o ajuste à largura mede
          ele), mas inerte: o teclado e o leitor de tela não chegam às páginas encobertas */}
      <div
        ref={rolagem}
        className={s.pdfRolagem}
        hidden={falhou}
        inert={falhou || !pronto}
        tabIndex={0}
        aria-label={`Páginas de ${nome}`}
      />
    </div>
  );
}

function VisorTexto({ arquivo, markdown }: { arquivo: Blob; markdown: boolean }) {
  const [texto, setTexto] = useState<string | null>(null);
  useEffect(() => {
    let ativo = true;
    void arquivo.text().then((t) => {
      if (ativo) setTexto(t);
    });
    return () => {
      ativo = false;
    };
  }, [arquivo]);
  if (texto === null)
    return (
      <div className={s.estado}>
        <Carregando forma="lista" quantos={3} rotulo="Abrindo o texto" />
      </div>
    );
  if (!markdown) return <pre className={s.texto}>{texto}</pre>;
  return (
    <Suspense
      fallback={
        <div className={s.estado}>
          <Carregando forma="lista" quantos={3} rotulo="Abrindo o texto" />
        </div>
      }
    >
      <VisorMarkdown texto={texto} />
    </Suspense>
  );
}
