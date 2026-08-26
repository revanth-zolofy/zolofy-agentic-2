import type { Metadata } from 'next';
import { zolofyFontVars } from './_lib/fonts';

/**
 * Wraps the OpenCommerce runtime explainer and the frozen legacy draft
 * preview. Merchant onboarding moved to /create and the Merchant Lab to
 * /app/[merchantSlug], so this no longer describes an operator surface —
 * per-page metadata carries the specifics.
 */
export const metadata: Metadata = {
  title: 'OpenCommerce — Zolofy',
  description:
    'The runtime under Zolofy: Merchant Commerce Contract, Commerce Session, deterministic '
    + 'resolution, merchant approval, buyer authorization, signed mandates and the Commerce Trace.',
};

export default function OpenCommerceLayout({ children }: { children: React.ReactNode }) {
  return <div className={`zolofy-surface ${zolofyFontVars}`}>{children}</div>;
}
