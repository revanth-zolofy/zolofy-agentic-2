import Reveal from '../reveal';

/* The Checkpoint 1 spine as implemented. Each signature is the real object or
 * event type in packages/opencommerce-core, so a technical reader can go from
 * this list straight to the code. */
const SPINE = [
  { name: 'Merchant Commerce Contract', sig: 'contract_id · version · contract_hash', color: 'var(--z-merchant)' },
  { name: 'Deterministic Resolution', sig: 'resolve(inputs, contract) → line_items', color: 'var(--z-resolution)' },
  { name: 'Quote / E-SKU', sig: 'quote_id · total · expires_at', color: 'var(--z-resolution)' },
  { name: 'Commerce Session', sig: "state: resolving | open | needs_input", color: 'var(--z-resolution)' },
  { name: 'Merchant Approval', sig: 'quote_approved', color: 'var(--z-merchant)' },
  { name: 'Buyer Authorization', sig: 'quote_accepted', color: 'var(--z-buyer)' },
  { name: 'Signed Mandate', sig: 'body_digest · merchant_authorization', color: 'var(--z-mandate)' },
  { name: 'Lifecycle', sig: 'active | consumed | expired | revoked', color: 'var(--z-mandate)' },
  { name: 'Execution', sig: 'ExecutionAttempt · adapter_id', color: 'var(--z-execution)' },
  { name: 'Commerce Trace', sig: 'CommerceEvent[] · append-only', color: 'var(--z-resolution)' },
] as const;

export default function Architecture() {
  return (
    <section id="architecture" className="zl-section">
      <div className="zl-wrap">
        <Reveal>
          <h2 className="zl-h2">Architecture.</h2>
        </Reveal>

        <div className="mt-14 grid grid-cols-[minmax(0,1fr)] gap-14 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-24">
          <Reveal delay={110}>
            <ol className="zl-spine">
              {SPINE.map((node, index) => (
                <li key={node.name} className="zl-spine__item">
                  <span className="zl-spine__n zl-mono">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="zl-spine__rail" aria-hidden>
                    <span className="zl-spine__pip" style={{ ['--zl-pip' as string]: node.color }} />
                  </span>
                  <span className="zl-spine__body">
                    <span className="zl-spine__name">{node.name}</span>
                    <span className="zl-spine__sig zl-mono">{node.sig}</span>
                  </span>
                </li>
              ))}
            </ol>
          </Reveal>

          <Reveal delay={170} className="lg:pt-2">
            <div className="border-l border-[color:var(--z-line-2)] pl-7 lg:pl-9">
              <p className="zl-body">
                Zolofy does not move money. It resolves and governs the commercial state that
                approved systems act on.
              </p>

              <hr className="my-9 border-0 border-t border-[color:var(--z-line)]" />

              <p className="text-[13px] leading-relaxed text-[color:var(--z-text-4)]">
                This is the spine the reference implementation runs today. Support for specific
                agent protocols is not claimed beyond what the repository actually contains.
              </p>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
