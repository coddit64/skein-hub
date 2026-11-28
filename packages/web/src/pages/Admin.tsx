import { useEffect, useState } from 'react';
import { Building2, Ban, Plus, RotateCcw, UserPlus } from 'lucide-react';
import {
  addTenantUser,
  createTenant,
  getTenants,
  reactivateTenant,
  suspendTenant,
  type AdminTenant,
} from '../api';
import { Empty, Field, PageHeader, Panel } from '../components';

export function Admin() {
  const [tenants, setTenants] = useState<AdminTenant[]>([]);
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [userId, setUserId] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [userPassword, setUserPassword] = useState('');

  async function load() {
    try {
      setTenants((await getTenants()).tenants);
    } catch {
      setMessage('Could not load tenants (platform admin required)');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function newTenant(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    try {
      await createTenant(name, email, password);
      setName('');
      setEmail('');
      setPassword('');
      setMessage('Tenant created');
      await load();
    } catch {
      setMessage('Could not create the tenant');
    }
  }

  async function newUser(event: React.FormEvent) {
    event.preventDefault();
    if (!userId) return;
    setMessage('');
    try {
      await addTenantUser(userId, userEmail, userPassword);
      setUserEmail('');
      setUserPassword('');
      setMessage('User added');
      await load();
    } catch {
      setMessage('Could not add the user');
    }
  }

  async function toggleStatus(tenant: AdminTenant) {
    setMessage('');
    try {
      if (tenant.status === 'suspended') {
        await reactivateTenant(tenant.id);
        setMessage('Tenant reactivated');
      } else {
        await suspendTenant(tenant.id);
        setMessage('Tenant suspended');
      }
      await load();
    } catch {
      setMessage('Could not change the tenant status');
    }
  }

  return (
    <main>
      <PageHeader
        title="Admin"
        subtitle="Platform tenants and operator accounts. Tenant users only see their own fleet."
      />
      {message ? <p role="status">{message}</p> : null}

      <div className="split">
        <Panel title="Tenants" icon={<Building2 size={15} aria-hidden="true" />}>
          {tenants.length === 0 ? (
            <Empty hint="Create the first tenant here.">No tenants visible.</Empty>
          ) : (
            <div className="tenant-list">
              {tenants.map((tenant) => (
                <div key={tenant.id} className="tenant-row">
                  <div>
                    <strong>{tenant.name}</strong>
                    <span className="muted">
                      {tenant.hostCount} host(s) · {tenant.users.length} user(s)
                    </span>
                    <span className="chip">{tenant.status ?? 'active'}</span>
                  </div>
                  <ul>
                    {tenant.users.map((user) => (
                      <li key={user.id}>
                        {user.email}
                        {user.platformAdmin ? <span className="chip">platform admin</span> : null}
                      </li>
                    ))}
                  </ul>
                  <button type="button" className="btn ghost" onClick={() => void toggleStatus(tenant)}>
                    {tenant.status === 'suspended' ? (
                      <>
                        <RotateCcw size={13} aria-hidden="true" /> Reactivate
                      </>
                    ) : (
                      <>
                        <Ban size={13} aria-hidden="true" /> Suspend
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <div className="dash-column">
          <Panel title="New tenant" icon={<Plus size={15} aria-hidden="true" />}>
            <form onSubmit={newTenant}>
              <Field label="Tenant name" htmlFor="tenant-name">
                <input id="tenant-name" value={name} onChange={(e) => setName(e.target.value)} required />
              </Field>
              <Field label="Admin email" htmlFor="tenant-email">
                <input
                  id="tenant-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </Field>
              <Field label="Admin password" htmlFor="tenant-password" hint="At least 12 characters.">
                <input
                  id="tenant-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </Field>
              <div className="form-actions">
                <button type="submit" className="primary">
                  Create tenant
                </button>
              </div>
            </form>
          </Panel>

          <Panel title="Add user" icon={<UserPlus size={15} aria-hidden="true" />}>
            <form onSubmit={newUser}>
              <Field label="Tenant" htmlFor="user-tenant">
                <select id="user-tenant" value={userId} onChange={(e) => setUserId(e.target.value)}>
                  <option value="">Select a tenant</option>
                  {tenants.map((tenant) => (
                    <option key={tenant.id} value={tenant.id}>
                      {tenant.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Email" htmlFor="user-email">
                <input
                  id="user-email"
                  type="email"
                  value={userEmail}
                  onChange={(e) => setUserEmail(e.target.value)}
                  required
                />
              </Field>
              <Field label="Password" htmlFor="user-password" hint="At least 12 characters.">
                <input
                  id="user-password"
                  type="password"
                  value={userPassword}
                  onChange={(e) => setUserPassword(e.target.value)}
                  required
                />
              </Field>
              <div className="form-actions">
                <button type="submit" className="primary" disabled={!userId}>
                  Add user
                </button>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </main>
  );
}
