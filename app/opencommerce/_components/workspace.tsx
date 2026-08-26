'use client';

/* ------------------------------------------------------------------ */
/*  Merchant workspace — the control plane at                          */
/*  /opencommerce/[merchantSlug].                                      */
/*                                                                     */
/*  CANONICAL: this route renders the persisted, server-backed Merchant */
/*  Lab and nothing else. Which implementation appears here is decided  */
/*  by the server — never by what happens to be in this browser's       */
/*  localStorage. Clearing local storage, or arriving with a local      */
/*  draft for a matching slug, changes nothing about what renders.      */
/*                                                                     */
/*  A legacy browser-local draft (from the pre-persistence import       */
/*  pipeline) is still DETECTED, because silently ignoring a merchant's */
/*  earlier work would be worse than telling them about it. But it is   */
/*  detection only: it is handed to the editor as an explicit, opt-in   */
/*  "import this into your draft / discard it" offer, and it never      */
/*  selects a different editor.                                        */
/*                                                                     */
/*  Core is read here purely so the header can show what is actually    */
/*  published before the merchant unlocks the draft; a failed or absent */
/*  publication is a normal state (a merchant who has never published), */
/*  not an error.                                                      */
/* ------------------------------------------------------------------ */

import { useEffect, useState } from 'react';
import type { CommerceContract } from '../_lib/types';
import { discardLocal, loadDraft } from '../_lib/store';
import { getPublishedCoreContract } from '../_lib/core-api-client';
import type { CommerceContractV0 } from '../../../packages/opencommerce-core/src/index';
import MerchantLabEditor from './merchant-lab-editor';

export default function MerchantWorkspace({ slug }: { slug: string }) {
  const [adminPassword, setAdminPassword] = useState('');
  const [coreContract, setCoreContract] = useState<CommerceContractV0 | null>(null);
  const [coreLoaded, setCoreLoaded] = useState(false);
  const [legacyDraft, setLegacyDraft] = useState<CommerceContract | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const published = await getPublishedCoreContract(slug);
        if (!cancelled) setCoreContract(published);
      } catch {
        // A merchant with nothing published is an ordinary state, and a Core
        // read failure must not stop the merchant reaching their draft.
        if (!cancelled) setCoreContract(null);
      } finally {
        if (!cancelled) setCoreLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [slug]);

  /* Detection only. Nothing below branches on this. */
  useEffect(() => { setLegacyDraft(loadDraft(slug)); }, [slug]);

  if (!coreLoaded) {
    return <div className="p-10 text-center font-mono text-[12px] text-zinc-400">loading workspace…</div>;
  }

  return (
    <MerchantLabEditor
      slug={slug}
      contract={coreContract}
      adminPassword={adminPassword}
      onAdminPasswordChange={setAdminPassword}
      legacyDraft={legacyDraft}
      onDiscardLegacy={() => { discardLocal(slug); setLegacyDraft(null); }}
    />
  );
}
