/* ------------------------------------------------------------------ */
/*  /opencommerce — merchant onboarding.                               */
/*                                                                     */
/*  Paste a website → compile a draft Commerce Contract → review it    */
/*  → resolve buyer intent against it. Publishing is always explicit.  */
/*                                                                     */
/*  The legacy pre-payment console demo lives at                       */
/*  /demo/swiggy-prepayment.                                           */
/* ------------------------------------------------------------------ */

import MerchantOnboarding from './_components/onboarding';

export default function OpenCommerceOnboardingPage() {
  return (
    <main className="min-h-screen bg-white text-zinc-950 antialiased">
      {/* ── header ── */}
      <header className="border-b border-zinc-200">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5" style={{ height: 56 }}>
          <a href="/" className="text-[13.5px] font-semibold tracking-[-0.01em]">
            Zolofy <span className="text-zinc-400">OpenCommerce</span>
          </a>
          <span className="hidden text-[12.5px] text-zinc-400 sm:block">Demo — no real bookings or payments</span>
        </div>
      </header>

      <MerchantOnboarding />

      {/* ── footer ── */}
      <footer className="border-t border-zinc-200">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-5 py-6 text-[12px] text-zinc-500 sm:flex-row sm:items-center">
          <span>Zolofy OpenCommerce · offer-resolution infrastructure for agentic commerce</span>
          <span>Offers resolve only from merchant-confirmed pricing and rules.</span>
        </div>
      </footer>
    </main>
  );
}
