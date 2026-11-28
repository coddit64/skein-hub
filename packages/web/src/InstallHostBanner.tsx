import { useEffect, useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';

function installCommand(origin: string): string | null {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  const loopback =
    url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !loopback) return null;
  return `curl -fsSL ${url.origin}/install.sh | bash -s --`;
}

export function InstallHostBanner({ origin = window.location.origin }: { origin?: string } = {}) {
  const command = installCommand(origin);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      return;
    } catch {
      // Browsers without the async clipboard API fall through to execCommand.
    }
    const textarea = document.createElement('textarea');
    textarea.value = command;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      if (document.execCommand('copy')) setCopied(true);
    } catch {
      // Leave the button in its default state; the command stays selectable.
    } finally {
      document.body.removeChild(textarea);
    }
  }

  return (
    <section className="install-banner" aria-label="Install Skein on a host">
      <div className="install-banner-copy">
        <Terminal size={18} aria-hidden="true" />
        <div>
          <strong>Install Skein on a host</strong>
          <p>Run this on the machine that runs your agents, then approve it in the portal.</p>
        </div>
      </div>
      {command ? (
        <div className="install-command">
          <code>{command}</code>
          <button
            type="button"
            className="install-copy"
            onClick={() => void copy()}
            aria-label={copied ? 'Copied install command' : 'Copy install command'}
          >
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      ) : (
        <p className="install-warning" role="status">
          Install commands are hidden because this hub is served over HTTP. Open it over HTTPS to
          get a copyable command.
        </p>
      )}
    </section>
  );
}
