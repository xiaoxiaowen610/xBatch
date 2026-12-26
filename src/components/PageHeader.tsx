import type { ReactNode } from 'react';

export function PageHeader({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <header className="page-header between"><div><div className="row"><h1>{title}</h1>{description && <span className="date-label">{description}</span>}</div></div>{children && <div className="row header-actions">{children}</div>}</header>;
}
