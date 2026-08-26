import Reveal from '../reveal';

/**
 * One idea: a request goes in, the merchant's own logic decides, an offer
 * comes out.
 *
 * The stages carry no amount. The real number is in the hero, where it is
 * a screenshot of the product actually producing it; repeating a figure
 * here would either duplicate that or, worse, be typed by hand -- which is
 * the one kind of number this page cannot afford to show.
 */
const STAGES = [
  {
    label: 'Agent request',
    body: 'Dates, occupancy, options, quantity, urgency.',
    tone: 'var(--z-resolution)',
  },
  {
    label: 'Merchant contract',
    body: 'Pricing logic, constraints, eligibility, approval rules.',
    tone: 'var(--z-merchant)',
  },
  {
    label: 'Resolved offer',
    body: 'Priced, versioned and bound to the contract it came from.',
    tone: 'var(--z-accent-2)',
  },
] as const;

export default function WhatZolofyDoes() {
  return (
    <section id="what" className="zl-section">
      <div className="zl-wrap">
        <Reveal>
          <h2 className="zl-h2 max-w-[22ch]">
            Merchants define the rules. Zolofy resolves the offer.
          </h2>
        </Reveal>

        <Reveal delay={80}>
          <p className="zl-body mt-8 max-w-[62ch]">
            A fixed SKU already has its price. A room for three nights does not: it depends on
            dates, occupancy, minimum stay and add-ons. The agent structures the request. The
            merchant&rsquo;s logic determines the answer.
          </p>
        </Reveal>

        <Reveal delay={140}>
          <ol className="zl-stage mt-14">
            {STAGES.map((stage) => (
              <li key={stage.label} className="zl-stage__item">
                <span
                  className="zl-stage__pip"
                  style={{ ['--zl-pip' as string]: stage.tone }}
                  aria-hidden
                />
                <span className="zl-stage__label">{stage.label}</span>
                <span className="zl-stage__body">{stage.body}</span>
              </li>
            ))}
          </ol>
        </Reveal>
      </div>
    </section>
  );
}
