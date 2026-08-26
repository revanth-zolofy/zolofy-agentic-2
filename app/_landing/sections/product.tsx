import ProductShot from '../product-shot';
import Reveal from '../reveal';

/**
 * The three surfaces, shown rather than described.
 *
 * Merchant Lab leads and takes the full width because it is the one the
 * hero has not already shown. Vibe Shopping and Commerce Session share the
 * row beneath it. Three items, three cells: no filler tile, and no row of
 * three identical cards.
 */
export default function Product() {
  return (
    <section id="product" className="zl-section">
      <div className="zl-wrap">
        <Reveal>
          <h2 className="zl-h2">Three surfaces.</h2>
        </Reveal>

        <Reveal delay={80}>
          <article className="zl-surface zl-surface--lead mt-14">
            <ProductShot
              name="merchantLab"
              alt="Merchant Lab with a merchant's pricing and rules open for editing."
            />
            <div className="zl-surface__body">
              <h3 className="zl-h3">Merchant Lab</h3>
              <p className="zl-body mt-3 max-w-[52ch]">
                Define offerings, variables, pricing logic, constraints and approval rules.
                Publishing is blocked until every commercially influential value is
                merchant-confirmed.
              </p>
            </div>
          </article>
        </Reveal>

        <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-2">
          <Reveal delay={120}>
            <article className="zl-surface">
              <ProductShot
                name="vibeConversation"
                alt="Vibe Shopping mid-conversation, with the buyer's request taking shape beside the merchant's commerce canvas."
              />
              <div className="zl-surface__body">
                <h3 className="zl-h3">Vibe Shopping</h3>
                <p className="zl-body mt-3">
                  A buyer-facing conversational surface, deployed per merchant. It renders only
                  from that merchant&rsquo;s published contract and business profile.
                </p>
              </div>
            </article>
          </Reveal>

          <Reveal delay={170}>
            <article className="zl-surface">
              <ProductShot
                name="trace"
                alt="A Commerce Trace timeline listing the events a Session appended, in order, with the authority each came from."
              />
              <div className="zl-surface__body">
                <h3 className="zl-h3">Commerce Session</h3>
                <p className="zl-body mt-3">
                  Holds the state from request to outcome. Merchant approval, buyer authorization,
                  mandate lifecycle and execution are separate states. Commerce Trace records how a
                  request became an approved transaction.
                </p>
              </div>
            </article>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
