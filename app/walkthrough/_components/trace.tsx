/* ------------------------------------------------------------------ */
/*  Stage 05 — Commerce Trace.                                         */
/*                                                                     */
/*  The session's real append-only event log, in the order Core stored */
/*  it, with real timestamps. Nothing is added, reordered or inferred: */
/*  if a stage is on this list, an event proving it exists.            */
/*                                                                     */
/*  This is an ordered evidence trail. It is not called an immutable   */
/*  ledger, and no claim of independent verification is made, because  */
/*  the implementation does not support one.                           */
/* ------------------------------------------------------------------ */

import { AUTHORITY_LABEL, AUTHORITY_TONE, EVENT_META } from '../_lib/authorities';
import { clock, day } from '../_lib/format';
import type { SafeRecordedSession } from '../_lib/projection';
import Stage from './stage';

const AUTHORITIES = ['resolution', 'merchant', 'buyer', 'mandate', 'execution'] as const;

export default function TraceStage({ session }: { readonly session: SafeRecordedSession }) {
  const first = session.events[0];

  return (
    <Stage
      id="commerce-trace"
      n="05"
      eyebrow="Commerce Trace"
      kind="recorded"
      title="See how commerce became valid."
      last
    >
      <p className="wt-body mt-7 max-w-[56ch]">
        Every important transition has an authority and a reason. The trail below is this
        session&rsquo;s own event log, in the order Core recorded it.
      </p>

      <ul className="mt-7 flex flex-wrap gap-x-6 gap-y-3 p-0">
        {AUTHORITIES.map((authority) => (
          <li key={authority} className="flex items-center gap-2.5">
            <span
              className="h-[7px] w-[7px] shrink-0 rounded-full"
              style={{ background: AUTHORITY_TONE[authority] }}
              aria-hidden
            />
            <span className="text-[13px] tracking-[-0.01em] text-[color:var(--wt-text-2)]">
              {AUTHORITY_LABEL[authority]}
            </span>
          </li>
        ))}
      </ul>

      <div className="wt-panel mt-8 max-w-[42rem] overflow-hidden">
        <div className="wt-panel-head">
          <span>Commerce trace</span>
          <span className="wt-mono normal-case tracking-normal">
            {first === undefined ? '' : `${day(first.occurredAt)} · UTC`}
          </span>
        </div>

        <ol className="wt-trace p-5 sm:p-6">
          {session.events.map((event, index) => {
            const meta = EVENT_META[event.type];
            return (
              <li
                key={`${event.type}:${index}`}
                className="wt-trace__item"
                style={{ ['--wt-tr' as string]: AUTHORITY_TONE[meta.authority] }}
              >
                <span className="wt-trace__rail" aria-hidden>
                  <span className="wt-trace__pip" />
                </span>
                <span className="wt-trace__body">
                  <span className="wt-trace__top">
                    <span className="wt-trace__label">{meta.label}</span>
                    <span className="wt-trace__at wt-mono">{clock(event.occurredAt)}</span>
                  </span>
                  <span className="wt-trace__auth">{AUTHORITY_LABEL[meta.authority]}</span>
                  <span className="wt-trace__type wt-mono">{event.type}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </div>

      <p className="wt-law mt-12 max-w-[24ch]">
        Payment rails tell you that money moved.
        <br />
        <em>Commerce Trace explains why it was allowed to move.</em>
      </p>
    </Stage>
  );
}
