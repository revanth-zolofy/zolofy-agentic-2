/**
 * Vibe Shopping — the merchant-deployed buyer experience.
 *
 * A merchant links their own customers here from their own website. It is
 * merchant-specific by construction: the slug selects one published
 * commerce definition plus that merchant's own Business Profile, and
 * nothing in this route can see or reach another merchant. There is no
 * discovery, no catalogue, no cross-merchant anything, and no showcase
 * merchant this page falls back to when a slug is empty.
 *
 * EVERYTHING ON THIS PAGE COMES FROM ONE MERCHANT'S OWN PERSISTED DATA:
 *
 *   - what can be bought, which questions are asked, which answers are
 *     legal, and every price -> their published Commerce Contract;
 *   - their name, location, description, logo, cover image, accent colour
 *     and every offering photo -> their Business Profile.
 *
 * There is no third source, no seeded demo content and no branch on which
 * merchant is being shopped. A merchant created a minute ago renders
 * through exactly this code path.
 *
 * Both are read server-side so the first paint already knows who the
 * merchant is, and so the price-free projection boundary is applied before
 * anything reaches the browser.
 */

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { readPublicVibeExperience } from '../../opencommerce/_server/application';
import { vibeContractView } from '../../opencommerce/_lib/vibe-contract-view';
import { zolofyFontVars } from '../../opencommerce/_lib/fonts';
import VibeExperience from '../_components/vibe-experience';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function generateMetadata(
  { params }: { params: Promise<{ merchantSlug: string }> },
): Promise<Metadata> {
  const { merchantSlug } = await params;
  try {
    const experience = await readPublicVibeExperience(merchantSlug);
    if (experience === null) return { title: 'Not available' };
    const name = experience.profile.display_name ?? merchantSlug;
    return {
      title: `${name} · plan with AI`,
      description: experience.profile.description
        ?? `Describe what you want. ${name}'s own pricing and rules resolve the offer.`,
    };
  } catch {
    return { title: 'Vibe Shopping — Zolofy' };
  }
}

export default async function VibeShoppingPage({
  params,
}: {
  params: Promise<{ merchantSlug: string }>;
}) {
  const { merchantSlug } = await params;

  /* One gate, shared with the API routes behind this page: published
   * commerce AND Vibe Shopping enabled in the merchant's profile. A
   * merchant who has published but not enabled is not public yet, and a
   * merchant who enabled but has not published has nothing to resolve —
   * both are 404, and neither leaks which. */
  let experience;
  try {
    experience = await readPublicVibeExperience(merchantSlug);
  } catch {
    experience = null;
  }
  if (experience === null) notFound();

  return (
    <main className={zolofyFontVars}>
      <VibeExperience
        slug={merchantSlug}
        initialView={vibeContractView(experience.contract, experience.profile)}
      />
    </main>
  );
}
