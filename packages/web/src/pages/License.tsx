import { useEffect, useState } from 'react';
import { getLicense, type LicenseStatus } from '../api';
import { BadgeCheck, CircleCheck, Clock } from 'lucide-react';
import { PageHeader, Panel } from '../components';

export function License() {
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    getLicense()
      .then((res) => setStatus(res.license))
      .catch(() => setError('Could not load the license status'));
  }, []);

  return (
    <main>
      <PageHeader
        title="License"
        subtitle="Verified offline, advisory only, with a 30-day grace period after expiry. Core features are never gated."
      />
      {error ? <p role="alert">{error}</p> : null}
      {status ? (
        <>
          <div className="license-grid">
            <div className="license-cell">
              <span>
                <BadgeCheck size={13} aria-hidden="true" /> Present
              </span>
              <strong>{status.present ? 'Yes' : 'No'}</strong>
            </div>
            <div className="license-cell">
              <span>
                <CircleCheck size={13} aria-hidden="true" /> Valid
              </span>
              <strong>{status.valid ? 'Yes' : 'No'}</strong>
            </div>
            <div className="license-cell">
              <span>
                <Clock size={13} aria-hidden="true" /> In grace
              </span>
              <strong>{status.grace ? 'Yes' : 'No'}</strong>
            </div>
          </div>
          <Panel title="Claims" icon={<BadgeCheck size={15} aria-hidden="true" />}>
            {status.claims ? (
              <dl className="kv">
                <dt>Tenant</dt>
                <dd>{status.claims.tenantId}</dd>
                <dt>Seats</dt>
                <dd>{status.claims.seats}</dd>
                <dt>Expires</dt>
                <dd>{status.claims.expiresAt}</dd>
              </dl>
            ) : (
              <p className="muted">No license installed.</p>
            )}
            {status.reason ? (
              <p className="muted" style={{ marginTop: 14 }}>
                {status.reason}
              </p>
            ) : null}
          </Panel>
        </>
      ) : null}
    </main>
  );
}
