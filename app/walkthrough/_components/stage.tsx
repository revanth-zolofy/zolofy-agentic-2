import type { ReactNode } from 'react';

import Reveal from './reveal';

/**
 * One stage on the transaction spine.
 *
 * Purely presentational and free of server-only imports, so the interactive
 * stages can render it from the client and the recorded stages from the
 * server without the page splitting into two visual languages.
 *
 * `kind` renders a small LIVE / RECORDED tag next to the eyebrow. It exists
 * so a reader is never in doubt about which half of the page they are on:
 * stages 01–02 run the resolver live in front of them, and 03–05 are reading
 * back a transaction that already happened.
 */
export default function Stage({
  id,
  n,
  eyebrow,
  title,
  children,
  kind,
  emphasis = false,
  last = false,
}: {
  readonly id: string;
  readonly n: string;
  readonly eyebrow?: string;
  readonly title: string;
  readonly children: ReactNode;
  readonly kind?: 'live' | 'recorded';
  /** Marks the stage where the commercial answer appears. */
  readonly emphasis?: boolean;
  readonly last?: boolean;
}) {
  return (
    <section
      id={id}
      className={`wt-stage scroll-mt-24${emphasis ? ' wt-stage--key' : ''}${last ? ' wt-stage--last' : ''}`}
    >
      <div className="wt-stage__rail" aria-hidden>
        <span className="wt-stage__n wt-mono">{n}</span>
      </div>
      <Reveal as="div" className="wt-stage__body">
        <div className="wt-stage__meta">
          {eyebrow !== undefined && <p className="wt-eyebrow">{eyebrow}</p>}
          {kind !== undefined && (
            <span className={`wt-tag wt-tag--${kind}`}>
              <span className="wt-dot" aria-hidden />
              {kind === 'live' ? 'Live' : 'Recorded'}
            </span>
          )}
        </div>
        <h2 className="wt-h2 mt-3">{title}</h2>
        {children}
      </Reveal>
    </section>
  );
}
