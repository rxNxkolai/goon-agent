/**
 * Vance v3 — Markdown renderer for assistant messages.
 * Uses tokens; no hardcoded colors.
 */
import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneLight } from "react-syntax-highlighter/dist/esm/styles/prism";
import "katex/dist/katex.min.css";

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div style={{ fontSize: 14, lineHeight: 1.7, color: "var(--ink)" }}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          code(props) {
            const { className, children, ...rest } = props as { className?: string; children?: React.ReactNode; inline?: boolean };
            const match = /language-(\w+)/.exec(className || "");
            const isInline = !match;
            if (isInline) {
              return (
                <code style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, padding: "1px 5px", borderRadius: 4, background: "var(--bg-3)", color: "var(--ink)" }} {...rest}>
                  {children}
                </code>
              );
            }
            return (
              <SyntaxHighlighter
                language={match[1]}
                style={oneLight}
                PreTag="div"
                customStyle={{ margin: 0, padding: "12px 14px", borderRadius: 8, fontSize: 12.5, fontFamily: "var(--font-mono)", background: "var(--bg-3)" }}
              >
                {String(children).replace(/\n$/, "")}
              </SyntaxHighlighter>
            );
          },
          a: (props) => <a {...props} style={{ color: "var(--ink)", textDecoration: "underline", textUnderlineOffset: 2 }} target="_blank" rel="noopener noreferrer" />,
          table: (props) => <div style={{ overflowX: "auto", margin: "8px 0" }}><table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }} {...props} /></div>,
          th: (props) => <th style={{ textAlign: "left", padding: "6px 10px", borderBottom: "0.5px solid var(--border)", color: "var(--ink-2)", fontWeight: 500 }} {...props} />,
          td: (props) => <td style={{ padding: "6px 10px", borderBottom: "0.5px solid var(--border)" }} {...props} />,
          ul: (props) => <ul style={{ paddingLeft: 20, margin: "6px 0" }} {...props} />,
          ol: (props) => <ol style={{ paddingLeft: 20, margin: "6px 0" }} {...props} />,
          li: (props) => <li style={{ margin: "2px 0" }} {...props} />,
          h1: (props) => <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 22, margin: "12px 0 6px", color: "var(--ink)" }} {...props} />,
          h2: (props) => <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 18, margin: "10px 0 4px", color: "var(--ink)" }} {...props} />,
          h3: (props) => <h3 style={{ fontSize: 14, margin: "8px 0 4px", color: "var(--ink)", fontWeight: 500 }} {...props} />,
          p: (props) => <p style={{ margin: "6px 0" }} {...props} />,
          blockquote: (props) => <blockquote style={{ borderLeft: "2px solid var(--border-2)", margin: "8px 0", padding: "2px 12px", color: "var(--ink-2)" }} {...props} />,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
