import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { apiFetch } from '../api/client';
import { operatorKey } from '../operatorKey';

/** The cockpit shows the operator's whole fleet, so it is for the operator only. */
export function OperatorGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'checking' | 'ok' | 'ask'>('checking');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');

  const check = () =>
    apiFetch('/api/control/fault').then(
      () => setState('ok'),
      (e: Error) => {
        setState('ask');
        if (operatorKey.get()) setError(e.message);
      },
    );

  useEffect(() => {
    void check();
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    operatorKey.set(value.trim());
    void check();
  };

  if (state === 'ok') return <>{children}</>;
  if (state === 'checking') return <div className="centered">Checking access…</div>;
  return (
    <div className="centered">
      <form className="card" onSubmit={submit}>
        <h1>Operator access</h1>
        <label>
          Operator key
          <input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoFocus required />
        </label>
        <button className="btn-primary">Open cockpit</button>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </div>
  );
}
