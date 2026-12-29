import type { ReactNode } from 'react';
import { plainText } from '../lib/drafts';

export function MarkdownPreview({ body }: { body: string }) {
  const nodes: ReactNode[] = [];
  const lines = body.split('\n');
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith('```')) {
        codeLines.push(lines[index]);
        index += 1;
      }
      nodes.push(<pre key={`code-${index}`} className="preview-code"><code>{codeLines.join('\n')}</code></pre>);
      index += 1;
      continue;
    }
    if (/^#{1,6}\s/.test(line)) {
      nodes.push(<h3 key={index}>{line.replace(/^#{1,6}\s+/, '')}</h3>);
    } else if (/^-\s/.test(line)) {
      nodes.push(<div className="preview-list-item" key={index}>• {line.replace(/^-\s+/, '')}</div>);
    } else {
      nodes.push(<p key={index}>{plainText(line) || ' '}</p>);
    }
    index += 1;
  }
  return <div className="markdown-preview">{nodes}</div>;
}
