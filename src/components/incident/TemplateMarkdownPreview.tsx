'use client';

import type { ReactNode } from 'react';
import { FileText } from 'lucide-react';

function parseInlineMarkdown(text: string): ReactNode {
  const parts: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={match.index} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={match.index}
          className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[') && token.includes('](')) {
      const closeBracket = token.indexOf('](');
      const label = token.slice(1, closeBracket);
      parts.push(
        <span key={match.index} className="font-medium text-primary underline underline-offset-2">
          {label}
        </span>
      );
    }
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts.length > 0 ? parts : text;
}

/** Lightweight safe preview of template description Markdown (`**bold**`, `` `code` ``, headings, bullets). */
export default function TemplateMarkdownPreview({
  content,
  emptyTitle = 'No description preview',
  emptyHint = 'Type incident guidance, runbook steps, or checklists in the Write tab.',
}: {
  content: string;
  emptyTitle?: string;
  emptyHint?: string;
}) {
  if (!content.trim()) {
    return (
      <div className="flex flex-col items-center justify-center py-6 text-center text-xs text-muted-foreground">
        <FileText className="mb-1.5 h-4 w-4 opacity-50" aria-hidden="true" />
        <p className="font-medium text-foreground">{emptyTitle}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{emptyHint}</p>
      </div>
    );
  }

  const lines = content.split('\n');
  return (
    <div className="space-y-1.5 text-xs leading-relaxed text-foreground/90">
      {lines.map((line, idx) => {
        if (!line.trim()) return <div key={idx} className="h-1.5" />;
        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="mt-2 text-xs font-semibold text-foreground">
              {parseInlineMarkdown(line.slice(4))}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={idx} className="mt-2 text-sm font-semibold text-foreground">
              {parseInlineMarkdown(line.slice(3))}
            </h3>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-1.5 pl-2">
              <span className="mt-0.5 text-muted-foreground" aria-hidden="true">
                &bull;
              </span>
              <span>{parseInlineMarkdown(line.slice(2))}</span>
            </div>
          );
        }
        return <p key={idx}>{parseInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}
