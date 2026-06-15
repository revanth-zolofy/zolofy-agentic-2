'use client';

import { useEffect, useState } from 'react';
import { ArrowLeftRight, HelpCircle } from 'lucide-react';
import GuestOps from './components/GuestOps';
import HostOps from './components/HostOps';
import OnboardingPopup from './components/OnboardingPopup';
import CheckInScreen from './components/CheckInScreen';
import SwitchPropertySheet from './components/SwitchPropertySheet';
import CheckOutDialog from './components/CheckOutDialog';
import { DemoModeToggle } from './components/DemoLayout';
import { DemoProvider, useDemoContext } from './context/DemoContext';
import {
  CHAT_KEY,
  DEMO_PROPERTIES,
  DISPATCH_KEY,
  ONBOARDED_KEY,
  PROOF_KEY,
  SESSION_KEY,
  type DemoProperty,
  type GuestSession,
} from './data/demoProperties';

type Mode = 'guest' | 'host';

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]" aria-hidden>
      <path d="M12 12.1a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4Z" />
      <path d="M4.6 20.3a7.6 7.6 0 0 1 14.8 0" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]" aria-hidden>
      <path d="M18 9.8a6 6 0 1 0-12 0c0 7-2.3 7.2-2.3 7.2h16.6S18 16.8 18 9.8Z" />
      <path d="M9.7 20a2.5 2.5 0 0 0 4.6 0" />
    </svg>
  );
}

export default function DemoPage() {
  return (
    <DemoProvider>
      <DemoInner />
    </DemoProvider>
  );
}

function DemoInner() {
  const { checkInProperty, checkOutProperty, resetGuestArtifacts } = useDemoContext();

  const [hydrated, setHydrated] = useState(false);
  const [mode, setMode] = useState<Mode>('guest');
  const [session, setSession] = useState<GuestSession | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [greeting, setGreeting] = useState<string | undefined>(undefined);

  // Hydrate from storage on mount (avoids SSR mismatch).
  useEffect(() => {
    try {
      const onboarded = localStorage.getItem(ONBOARDED_KEY) === 'true';
      if (!onboarded) setShowOnboarding(true);
      const savedSession = sessionStorage.getItem(SESSION_KEY);
      if (savedSession) setSession(JSON.parse(savedSession) as GuestSession);
    } catch {}
    setHydrated(true);
  }, []);

  function dismissOnboarding() {
    try {
      localStorage.setItem(ONBOARDED_KEY, 'true');
    } catch {}
    setShowOnboarding(false);
  }

  function persistSession(next: GuestSession | null) {
    try {
      if (next) sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch {}
  }

  function clearGuestStorage() {
    try {
      sessionStorage.removeItem(CHAT_KEY);
      sessionStorage.removeItem(PROOF_KEY);
      sessionStorage.removeItem(DISPATCH_KEY);
    } catch {}
  }

  function handleCheckIn(next: GuestSession) {
    setSession(next);
    persistSession(next);
    checkInProperty(next.propertyId);
    setGreeting(undefined);
    setMode('guest');
  }

  function handleSwitch(property: DemoProperty) {
    if (!session) return;
    const previousId = session.propertyId;
    const next: GuestSession = {
      ...session,
      propertyId: property.id,
      propertyName: property.name,
      propertyType: property.type,
      propertyLocation: property.location,
      propertyImage: property.image,
      currentDay: 1,
      totalDays: session.nights,
    };
    // Reset the prior stay's chat + proof.
    clearGuestStorage();
    resetGuestArtifacts();
    checkOutProperty(previousId);
    checkInProperty(property.id);
    setSession(next);
    persistSession(next);
    setGreeting(`Switched to ${property.name}. How can I help, ${session.guestName}?`);
    setSwitchOpen(false);
  }

  function handleCheckOut() {
    if (session) checkOutProperty(session.propertyId);
    clearGuestStorage();
    persistSession(null);
    resetGuestArtifacts();
    setSession(null);
    setGreeting(undefined);
    setCheckoutOpen(false);
  }

  if (!hydrated) return null;

  const showGuestSessionHeader = mode === 'guest' && session !== null;

  return (
    <div className="bg-[#FAFAF8] antialiased">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[390px] flex-col">
        {/* Fixed top area */}
        <div className="shrink-0 px-4 pt-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <img src="/Z_ICON.png" alt="Zolofy" className="h-8 w-8 shrink-0 rounded-[8px] object-cover" />
              <span className="text-[17px] font-bold tracking-[-0.02em] text-[#1C1C1E]">Zolofy</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="How it works"
                onClick={() => setShowOnboarding(true)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#3A3A3C] shadow-[0_1px_4px_rgba(0,0,0,0.08)] transition duration-200 ease-out active:scale-95"
              >
                <HelpCircle size={18} />
              </button>
              <button
                type="button"
                aria-label={mode === 'guest' ? 'Profile' : 'Notifications'}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#3A3A3C] shadow-[0_1px_4px_rgba(0,0,0,0.08)] transition duration-200 ease-out active:scale-95"
              >
                {mode === 'guest' ? <PersonIcon /> : <BellIcon />}
              </button>
            </div>
          </div>

          <DemoModeToggle mode={mode} onChange={setMode} />

          {showGuestSessionHeader ? (
            <div className="mt-2.5">
              <p className="text-center text-[12px] text-[#8E8E93]">
                {session!.propertyName} — Day {session!.currentDay} of {session!.totalDays}
              </p>
              <div className="mt-1.5 flex items-center justify-end gap-4">
                <button
                  type="button"
                  onClick={() => setSwitchOpen(true)}
                  className="flex items-center gap-1 text-[12px] text-[#8E8E93] transition active:opacity-60"
                >
                  <ArrowLeftRight size={13} /> Switch
                </button>
                <button
                  type="button"
                  onClick={() => setCheckoutOpen(true)}
                  className="text-[12px] text-[#8E8E93] transition active:opacity-60"
                >
                  Check out
                </button>
              </div>
            </div>
          ) : mode === 'host' ? (
            <p className="mt-2.5 text-center text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8E8E93]">
              {DEMO_PROPERTIES.length} Properties · Dubai
            </p>
          ) : null}
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col pt-3">
          {mode === 'host' ? (
            <HostOps />
          ) : session ? (
            <GuestOps key={session.propertyId} session={session} greeting={greeting} />
          ) : (
            <CheckInScreen onCheckIn={handleCheckIn} />
          )}
        </div>
      </div>

      {/* Overlays */}
      {showOnboarding && <OnboardingPopup onDismiss={dismissOnboarding} />}
      {switchOpen && session && (
        <SwitchPropertySheet
          currentPropertyId={session.propertyId}
          onSwitch={handleSwitch}
          onClose={() => setSwitchOpen(false)}
        />
      )}
      {checkoutOpen && session && (
        <CheckOutDialog
          propertyName={session.propertyName}
          onCancel={() => setCheckoutOpen(false)}
          onConfirm={handleCheckOut}
        />
      )}
    </div>
  );
}
