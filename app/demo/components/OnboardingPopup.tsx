'use client';

import { Home, MessageSquare, Shield } from 'lucide-react';

type Step = { icon: React.ReactNode; title: string; sub: string };

const STEPS: Step[] = [
  {
    icon: <Home size={20} className="text-[#3D3BF3]" />,
    title: 'Check in to your property',
    sub: 'Pick from our Dubai portfolio',
  },
  {
    icon: <MessageSquare size={20} className="text-[#3D3BF3]" />,
    title: 'Talk naturally',
    sub: 'Request services, book experiences',
  },
  {
    icon: <Shield size={20} className="text-[#3D3BF3]" />,
    title: 'Every action signed',
    sub: 'Switch to HostOps to see the proof',
  },
];

export default function OnboardingPopup({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-5"
      style={{ background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(2px)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Zolofy"
    >
      <div className="z-rise w-full max-w-[360px] rounded-[24px] bg-white p-7 shadow-[0_12px_48px_rgba(0,0,0,0.2)]">
        {/* Brand */}
        <div className="flex flex-col items-center text-center">
          <img src="/Z_ICON.png" alt="Zolofy" className="h-10 w-10 rounded-[10px] object-cover" />
          <p className="mt-3 text-[13px] text-[#8E8E93]">Welcome to Zolofy</p>
          <h2 className="mt-1 text-[20px] font-bold tracking-[-0.02em] text-[#1C1C1E]">
            Your AI-powered stay companion
          </h2>
        </div>

        <div className="my-5 h-px w-full bg-[#F0F0F0]" />

        {/* Steps */}
        <div className="space-y-4">
          {STEPS.map((s, i) => (
            <div key={i} className="flex items-start gap-3.5">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EEF0FF]">
                {s.icon}
              </span>
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[#1C1C1E]">{s.title}</div>
                <div className="text-[12px] text-[#8E8E93]">{s.sub}</div>
              </div>
            </div>
          ))}
        </div>

        <p className="mt-5 text-center text-[11px] text-[#AEAEB2]">Demo mode · No real payments</p>

        <button
          type="button"
          onClick={onDismiss}
          className="mt-5 w-full rounded-[12px] bg-[#3D3BF3] py-3.5 text-[15px] font-semibold text-white transition active:scale-[0.98]"
        >
          Get started →
        </button>
      </div>
    </div>
  );
}
