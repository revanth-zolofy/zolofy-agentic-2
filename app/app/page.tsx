import { redirect } from 'next/navigation';

/**
 * Merchant area entry.
 *
 * There is one onboarding implementation and it lives at /create, which is
 * also where the public funnel points. Rather than mount a second copy
 * here, /app sends a merchant with no workspace yet to the same place.
 *
 * A merchant who already has a workspace goes straight to
 * /app/[merchantSlug]; there is deliberately no workspace picker, because
 * this build has no buyer or merchant identity to enumerate one from.
 */
export default function MerchantAreaPage() {
  redirect('/create');
}
