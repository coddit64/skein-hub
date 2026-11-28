import { useEffect, useState } from 'react';
import { Boxes, RefreshCw } from 'lucide-react';
import { getMe, getModels, refreshModels, type ModelRow } from '../api';
import { Empty, PageHeader, Pagination, Panel } from '../components';
import { usePaged } from '../lib/pagination';

const PROVIDERS = ['openrouter', 'opencode-go', 'opencode'] as const;
const LABELS: Record<string, string> = {
  openrouter: 'OpenRouter',
  'opencode-go': 'OpenCode Go',
  opencode: 'OpenCode Zen',
};

export function Models() {
  const [models, setModels] = useState<ModelRow[]>([]);
  const [provider, setProvider] = useState<string>('openrouter');
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [platformAdmin, setPlatformAdmin] = useState(false);

  async function load() {
    try {
      setModels((await getModels()).models);
    } catch {
      setMessage('Could not load the model catalog');
    }
  }

  useEffect(() => {
    void load();
    getMe()
      .then((res) => setPlatformAdmin(!!res.user.platformAdmin))
      .catch(() => {});
  }, []);

  async function refresh() {
    setRefreshing(true);
    setMessage('');
    try {
      const result = await refreshModels();
      setMessage(
        `Refreshed ${Object.entries(result)
          .map(([name, count]) => `${LABELS[name] ?? name}: ${count}`)
          .join(' · ')}`,
      );
      await load();
    } catch {
      setMessage('Could not refresh model catalogs');
    } finally {
      setRefreshing(false);
    }
  }

  const visible = models
    .filter((model) => model.provider === provider)
    .filter((model) => {
      const text = `${model.modelId} ${model.displayName}`.toLowerCase();
      return !query || text.includes(query.toLowerCase());
    });
  const modelPages = usePaged(visible, 20);

  return (
    <main>
      <PageHeader
        title="Models"
        subtitle="Agent model catalog from OpenRouter and OpenCode Zen/Go. Refresh pulls the latest listings; OpenCode Go uses the built-in catalog."
      >
        {platformAdmin ? (
          <button type="button" className="primary" onClick={() => void refresh()} disabled={refreshing}>
            <RefreshCw size={14} aria-hidden="true" />
            {refreshing ? 'Refreshing…' : 'Refresh catalogs'}
          </button>
        ) : null}
      </PageHeader>

      {message ? <p role="status">{message}</p> : null}

      <Panel title="Catalog" icon={<Boxes size={15} aria-hidden="true" />}>
        <div className="catalog-tabs" role="tablist" aria-label="Provider">
          {PROVIDERS.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={provider === name}
              className={provider === name ? 'catalog-tab active' : 'catalog-tab'}
              onClick={() => {
                setProvider(name);
                modelPages.setPage(1);
              }}
            >
              {LABELS[name]}
              <span>{models.filter((model) => model.provider === name).length}</span>
            </button>
          ))}
        </div>

        <div className="catalog-toolbar">
          <input
            aria-label="Search models"
            placeholder="Search models"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              modelPages.setPage(1);
            }}
          />
          <span className="muted">{visible.length} models</span>
        </div>

        {visible.length === 0 ? (
          <Empty icon={<Boxes size={18} aria-hidden="true" />} hint="Refresh catalogs to import models.">
            No models for this provider yet.
          </Empty>
        ) : (
          <div className="catalog-table data-table">
            <div className="row head">
              <span>Model</span>
              <span>ID</span>
              <span>Context</span>
            </div>
            {modelPages.items.map((model) => (
              <div className="row" key={`${model.provider}|${model.modelId}`}>
                <span className="strong">{model.displayName}</span>
                <code>{model.modelId}</code>
                <span className="muted">
                  {model.context ? `${Math.round(model.context / 1000)}k` : '—'}
                </span>
              </div>
            ))}
          </div>
        )}
        <Pagination {...modelPages} />
      </Panel>
    </main>
  );
}
