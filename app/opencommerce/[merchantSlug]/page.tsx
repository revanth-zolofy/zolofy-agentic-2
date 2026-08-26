import { redirect } from 'next/navigation';

/**
 * Legacy alias. The Merchant Lab is now at /app/[merchantSlug].
 *
 * `next.config.ts` already redirects this path before routing, so in
 * practice this component does not render. It is kept, and made an
 * explicit redirect rather than deleted, for two reasons: nothing is lost
 * if the config-level rule is ever removed or bypassed, and the old
 * workspace UI is not left sitting here as a second, divergent copy for
 * someone to edit by mistake.
 *
 * The workspace itself was NOT moved — /app/[merchantSlug] renders the
 * exact same `MerchantWorkspace` component from ../_components.
 */
export default async function LegacyMerchantLabRedirect({
  params,
}: {
  params: Promise<{ merchantSlug: string }>;
}) {
  const { merchantSlug } = await params;
  redirect(`/app/${merchantSlug}`);
}
