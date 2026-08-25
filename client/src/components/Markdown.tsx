import { memo, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { IconCheck, IconCopy } from './icons';

/** Copy button overlay for a <pre> block. */
function PreWithCopy({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  function copy() {
    const text = ref.current?.innerText ?? '';
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  }

  return (
    <div className="group/code relative">
      <pre ref={ref}>{children}</pre>
      <button
        onClick={copy}
        title="Copy code"
        className="absolute right-2 top-2 rounded-md border border-zinc-700/60 bg-black/60 p-1.5 text-zinc-400 opacity-0 backdrop-blur transition-opacity hover:text-zinc-100 group-hover/code:opacity-100"
      >
        {copied ? <IconCheck size={13} className="text-emerald-400" /> : <IconCopy size={13} />}
      </button>
    </div>
  );
}

/**
 * Renders agent/user markdown (GFM tables, fenced code with highlighting).
 * Memoized: streaming parents re-render often; identical content skips work.
 */
export const Markdown = memo(function Markdown({ content }: { content: string }) {
  return (
    <div className="chat-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={{
          pre: ({ children }) => <PreWithCopy>{children}</PreWithCopy>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
