import type { ReactNode } from 'react';
import { Activity, GitFork, ShieldCheck } from 'lucide-react';
import { BrandMark } from './BrandMark';

function Threads() {
  return (
    <svg viewBox="0 0 420 220" aria-hidden="true" className="login-threads">
      <g fill="none" stroke="currentColor" strokeWidth="1" opacity="0.55">
        <path d="M20 110C90 110 100 30 190 30s100 80 210 80" />
        <path d="M20 110c70 0 80 80 170 80s100-80 210-80" />
        <path d="M20 110c70 0 80-40 170-40s100 40 210 40" />
        <path d="M20 110c70 0 80 40 170 40s100-40 210-40" />
      </g>
      <g fill="currentColor">
        <circle cx="20" cy="110" r="3" />
        <circle cx="190" cy="30" r="3" />
        <circle cx="190" cy="190" r="3" />
        <circle cx="210" cy="70" r="3" />
        <circle cx="210" cy="150" r="3" />
      </g>
      <circle className="thread-live" cx="400" cy="110" r="4" />
      <circle className="thread-live ring" cx="400" cy="110" r="10" strokeWidth="1" opacity="0.35" />
    </svg>
  );
}

export function BrandCredit() {
  return <span>Free and open source · Apache-2.0</span>;
}

export function AuthBrand({ foot }: { foot?: ReactNode }) {
  return (
    <section className="login-brand">
      <div className="auth-brand-inner">
        <div className="login-brand-top">
          <BrandMark />
          <span className="auth-brand-word">Skein</span>
        </div>
        <p className="eyebrow">Fleet control plane</p>
        <h1 className="auth-display">
          Every agent.
          <br />
          <em>One skein.</em>
        </h1>
        <p className="login-tagline">
          One quiet pane for every AI coding agent you run — across machines, networks and time
          zones.
        </p>
        <ul className="login-points">
          <li>
            <Activity size={15} aria-hidden="true" />
            <span>Every host dials out. No SSH, no VPN, no inbound ports.</span>
          </li>
          <li>
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Provider keys sealed to each machine; the hub holds ciphertext only.</span>
          </li>
          <li>
            <GitFork size={15} aria-hidden="true" />
            <span>Tasks, questions, fan-out and cross-host delegation from one place.</span>
          </li>
        </ul>
        <Threads />
      </div>
      {foot ? <span className="login-foot">{foot}</span> : null}
    </section>
  );
}
