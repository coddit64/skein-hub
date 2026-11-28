import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cancelAccountDeletion, confirmAccountDeletion } from '../api';

type State = 'working' | 'scheduled' | 'deleted' | 'cancelled' | 'error';

export function DeleteAccount() {
  const location = useLocation();
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  const token = params.get('token');
  const cancel = params.get('cancel');
  const [state, setState] = useState<State>('working');

  useEffect(() => {
    const value = cancel ?? token;
    if (!value) {
      setState('error');
      return;
    }
    const request = cancel ? cancelAccountDeletion(value) : confirmAccountDeletion(value);
    request
      .then((result) => {
        if (cancel) setState('cancelled');
        else setState('status' in result && result.status === 'deleted' ? 'deleted' : 'scheduled');
      })
      .catch(() => setState('error'));
  }, [cancel, token]);

  const text: Record<State, string> = {
    working: 'Working…',
    scheduled: 'Your workspace is scheduled for deletion. Check your email to cancel.',
    deleted: 'Your account has been deleted.',
    cancelled: 'Deletion cancelled. Your workspace is active again.',
    error: 'This link is invalid or has expired.',
  };

  return (
    <div className="login">
      <section className="login-panel">
        <h2>Account deletion</h2>
        <p role={state === 'error' ? 'alert' : 'status'}>{text[state]}</p>
        <p className="muted">
          <Link to="/login">Back to sign in</Link>
        </p>
      </section>
    </div>
  );
}
