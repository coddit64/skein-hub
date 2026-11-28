import { useEffect, useState } from 'react';
import { Bell, Check } from 'lucide-react';
import {
  getNotifications,
  saveNotifications,
  testNotifications,
  type NotificationConfig,
} from '../api';
import { Field, PageHeader, Panel } from '../components';

export function Notifications() {
  const [config, setConfig] = useState<NotificationConfig | null>(null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getNotifications()
      .then(setConfig)
      .catch(() => setMessage('Could not load notification settings'));
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!config) return;
    setSaving(true);
    setMessage('');
    try {
      setConfig(await saveNotifications(config));
      setMessage('Saved');
    } catch {
      setMessage('Could not save notifications');
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    setMessage('');
    try {
      await testNotifications();
      setMessage('Test notification sent');
    } catch {
      setMessage('Could not send the test notification');
    }
  }

  return (
    <main>
      <PageHeader
        title="Notifications"
        subtitle="Send questions, approvals, and task failures to a webhook, Slack, or Telegram."
      />
      {message ? <p role="status">{message}</p> : null}
      {config ? (
        <Panel title="Channels" icon={<Bell size={15} aria-hidden="true" />}>
          <form onSubmit={save}>
            <Field label="Generic webhook URL" htmlFor="notify-webhook" hint="Receives a JSON event.">
              <input
                id="notify-webhook"
                type="url"
                value={config.webhook}
                onChange={(e) => setConfig({ ...config, webhook: e.target.value })}
              />
            </Field>
            <Field label="Slack incoming webhook" htmlFor="notify-slack">
              <input
                id="notify-slack"
                type="url"
                value={config.slack}
                onChange={(e) => setConfig({ ...config, slack: e.target.value })}
              />
            </Field>
            <div className="field-grid">
              <Field label="Telegram bot token" htmlFor="notify-telegram-token">
                <input
                  id="notify-telegram-token"
                  type="password"
                  value={config.telegramToken}
                  onChange={(e) => setConfig({ ...config, telegramToken: e.target.value })}
                />
              </Field>
              <Field label="Telegram chat ID" htmlFor="notify-telegram-chat">
                <input
                  id="notify-telegram-chat"
                  value={config.telegramChat}
                  onChange={(e) => setConfig({ ...config, telegramChat: e.target.value })}
                />
              </Field>
            </div>
            <div className="form-actions">
              <button type="submit" className="primary" disabled={saving}>
                <Check size={14} aria-hidden="true" />
                {saving ? 'Saving…' : 'Save channels'}
              </button>
              <button type="button" onClick={() => void test()}>
                Send test
              </button>
            </div>
          </form>
        </Panel>
      ) : null}
    </main>
  );
}
