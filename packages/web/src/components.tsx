import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { StatusIcon } from './icons';

export function PageHeader({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head-copy">
        <h1>{title}</h1>
        {subtitle ? <p className="subtitle">{subtitle}</p> : null}
      </div>
      {children ? <div className="page-actions">{children}</div> : null}
    </header>
  );
}

export function Panel({
  title,
  icon,
  action,
  children,
  className = '',
}: {
  title?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`.trim()}>
      {title || action ? (
        <div className="panel-head">
          {title ? (
            <h2>
              {icon}
              {title}
            </h2>
          ) : (
            <span />
          )}
          {action ? <div className="panel-action">{action}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Empty({
  children,
  hint,
  icon,
}: {
  children: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="empty">
      {icon}
      <p>{children}</p>
      {hint ? <span>{hint}</span> : null}
    </div>
  );
}

export function Status({ state }: { state: string }) {
  return (
    <span className={`status status-${state}`}>
      <StatusIcon state={state} />
      {state}
    </span>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint ? (
        <span className="field-hint" id={`${htmlFor}-hint`}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}


export function Pagination({
  page,
  pageCount,
  setPage,
  total,
  pageSize,
}: {
  page: number;
  pageCount: number;
  setPage: (page: number) => void;
  total: number;
  pageSize: number;
}) {
  if (pageCount <= 1) return null;
  const candidates = new Set<number>([1, pageCount, page - 1, page, page + 1]);
  const pages = [...candidates].filter((value) => value >= 1 && value <= pageCount).sort((a, b) => a - b);
  const nodes: (number | string)[] = [];
  for (let i = 0; i < pages.length; i += 1) {
    if (i > 0 && pages[i] - pages[i - 1] > 1) nodes.push(`gap-${pages[i]}`);
    nodes.push(pages[i]);
  }
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav className="pagination" aria-label="Pagination">
      <button
        type="button"
        onClick={() => setPage(page - 1)}
        disabled={page <= 1}
        aria-label="Previous page"
      >
        <ChevronLeft size={14} aria-hidden="true" />
        Prev
      </button>
      <span className="pagination-pages">
        {nodes.map((node) =>
          typeof node === 'number' ? (
            <button
              key={node}
              type="button"
              className={node === page ? 'page current' : 'page'}
              onClick={() => setPage(node)}
              aria-current={node === page ? 'page' : undefined}
            >
              {node}
            </button>
          ) : (
            <span key={node} className="pagination-gap">
              …
            </span>
          ),
        )}
      </span>
      <button
        type="button"
        onClick={() => setPage(page + 1)}
        disabled={page >= pageCount}
        aria-label="Next page"
      >
        Next
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      <span className="pagination-total">
        {from}–{to} of {total}
      </span>
    </nav>
  );
}
