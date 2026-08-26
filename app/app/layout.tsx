import type { Metadata } from 'next';
import { zolofyFontVars } from '../opencommerce/_lib/fonts';

/**
 * The merchant area. Mirrors the typography the Merchant Lab already used
 * under /opencommerce so the route move changes nothing visually.
 */
export const metadata: Metadata = {
  title: 'Merchant Lab — Zolofy',
  description:
    'Define how your business sells: offerings, buyer inputs, pricing rules, constraints, '
    + 'policies and approvals. This controls the Vibe Shopping experience your customers use.',
};

export default function MerchantAreaLayout({ children }: { children: React.ReactNode }) {
  return <div className={`zolofy-surface ${zolofyFontVars}`}>{children}</div>;
}
