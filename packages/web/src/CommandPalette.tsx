import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { Search, CornerDownLeft } from 'lucide-react';

export type PaletteGroup = {
  label: string;
  links: { to: string; label: string; icon: LucideIcon }[];
};

type Item = { to: string; label: string; group: string; icon: LucideIcon };

export function CommandPalette({
  open,
  onClose,
  groups,
}: {
  open: boolean;
  onClose: () => void;
  groups: PaletteGroup[];
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const items = useMemo<Item[]>(
    () =>
      groups.flatMap((group) =>
        group.links.map((link) => ({
          to: link.to,
          label: link.label,
          group: group.label,
          icon: link.icon,
        })),
      ),
    [groups],
  );

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return items;
    return items.filter((item) =>
      `${item.group} ${item.label} ${item.to}`.toLowerCase().includes(term),
    );
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const previous = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.requestAnimationFrame(() => inputRef.current?.focus());

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = originalOverflow;
      previous?.focus?.();
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const node = itemRefs.current[active];
    if (typeof node?.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [active, open]);

  if (!open) return null;

  function choose(item: Item | undefined) {
    if (!item) return;
    navigate(item.to);
    onClose();
  }

  function onInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((current) => (filtered.length === 0 ? 0 : (current + 1) % filtered.length));
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) =>
        filtered.length === 0 ? 0 : (current - 1 + filtered.length) % filtered.length,
      );
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      choose(filtered[active]);
    }
    if (event.key === 'Tab') {
      event.preventDefault();
    }
  }

  return createPortal(
    <div
      className="palette-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-search">
          <Search size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onInputKeyDown}
            placeholder="Jump to a page…"
            aria-label="Search pages"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>esc</kbd>
        </div>
        <div className="palette-list" role="listbox" aria-label="Pages">
          {filtered.length === 0 ? (
            <p className="palette-empty">No page matches “{query}”.</p>
          ) : (
            filtered.map((item, index) => {
              const Icon = item.icon;
              const previous = filtered[index - 1];
              const showGroup = !previous || previous.group !== item.group;
              return (
                <div key={`${item.group}-${item.to}`}>
                  {showGroup ? <p className="palette-group">{item.group}</p> : null}
                  <button
                    ref={(node) => {
                      itemRefs.current[index] = node;
                    }}
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    className={index === active ? 'palette-item active' : 'palette-item'}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(item)}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{item.label}</span>
                    <small className="mono">{item.to}</small>
                    {index === active ? <CornerDownLeft size={12} aria-hidden="true" /> : null}
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="palette-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> to move
          </span>
          <span>
            <kbd>↵</kbd> to open
          </span>
          <span className="mono">skein / console</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
