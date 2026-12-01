import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import estilos from "./VisorDocumento.module.css";

// O Markdown do documento, formatado (spec, seção 7). Seguro por
// padrão: o react-markdown não usa dangerouslySetInnerHTML; o HTML cru do arquivo é ignorado
// (skipHtml) e nenhuma imagem de fora é carregada. Este módulo só carrega quando alguém abre um .md.

const s = estilos as { markdown: string };

export default function VisorMarkdown({ texto }: { texto: string }) {
  return (
    <div className={s.markdown}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          img: ({ alt }) => (alt ? <span>[imagem: {alt}]</span> : null),
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {texto}
      </ReactMarkdown>
    </div>
  );
}
