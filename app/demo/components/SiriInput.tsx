'use client';

import { type FormEvent, type ReactNode, useState } from 'react';

export type Suggestion = {
  icon: ReactNode;
  label: string;
  trigger?: string;
};

type Props = {
  onSend: (text: string) => void;
  busy: boolean;
  suggestions: Suggestion[];
  placeholder?: string;
  /** "warm" renders a soft static warm ring while idle (HostOps). */
  idleGlow?: 'none' | 'warm';
};

function MicIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
    </svg>
  );
}

function ArrowUpIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  );
}

export default function SiriInput({
  onSend,
  busy,
  suggestions,
  placeholder = 'Ask anything…',
  idleGlow = 'none',
}: Props) {
  const [input, setInput] = useState('');
  const [focused, setFocused] = useState(false);

  const showRainbow = focused || busy;
  const showWarm = !showRainbow && idleGlow === 'warm';
  const canSend = input.trim().length > 0 && !busy;

  function submit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    onSend(text);
  }

  function pick(text: string) {
    if (busy) return;
    onSend(text);
  }

  return (
    <div className="shrink-0 px-4 pb-[calc(12px+env(safe-area-inset-bottom,8px))] pt-3">
      {/* Suggestion pills — hidden while processing */}
      <div
        className={`mb-3 flex flex-wrap items-center justify-center gap-2 transition-all duration-300 ${
          busy ? 'pointer-events-none h-0 -translate-y-1 overflow-hidden opacity-0' : 'opacity-100'
        }`}
      >
        {suggestions.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => pick(s.trigger ?? s.label)}
            className="flex items-center gap-1.5 rounded-[20px] border border-[#E0E0E0] bg-white px-3.5 py-2 text-[13px] font-medium text-[#3A3A3C] shadow-[0_1px_4px_rgba(0,0,0,0.04)] transition duration-200 ease-out active:scale-95"
          >
            <span className="text-[14px] leading-none" aria-hidden>
              {s.icon}
            </span>
            {s.label}
          </button>
        ))}
      </div>

      {/* Input bar */}
      <div className="relative">
        {/* Rainbow rotating ring (focus / processing) */}
        <div
          aria-hidden
          className={`z-siri-ring pointer-events-none absolute -inset-[2.5px] rounded-[30px] transition-opacity duration-300 ${
            showRainbow ? 'opacity-100' : 'opacity-0'
          }`}
        />
        <div
          aria-hidden
          className={`z-siri-ring pointer-events-none absolute -inset-[7px] rounded-[34px] blur-md transition-opacity duration-300 ${
            showRainbow ? 'opacity-50' : 'opacity-0'
          }`}
        />
        {/* Warm static ring (HostOps idle) */}
        <div
          aria-hidden
          className={`z-warm-ring pointer-events-none absolute -inset-[2px] rounded-[30px] transition-opacity duration-300 ${
            showWarm ? 'opacity-70' : 'opacity-0'
          }`}
        />

        <form
          onSubmit={submit}
          className={`relative flex h-[52px] items-center gap-2 overflow-hidden rounded-[26px] pl-3.5 pr-1.5 transition-all duration-200 ${
            focused
              ? 'scale-[1.02] bg-white/90 backdrop-blur-xl'
              : showWarm
                ? 'bg-[#FDF9F4]'
                : 'bg-[#F2F2F7]'
          } ${busy ? 'z-input-shimmer' : ''}`}
          style={focused ? { boxShadow: '0 0 0 3px rgba(91,91,214,0.2)' } : undefined}
        >
          <span className="shrink-0 text-[#8E8E93]" aria-hidden>
            <MicIcon />
          </span>
          <input
            data-z-demo-input
            value={input}
            disabled={busy}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => setInput(e.target.value)}
            placeholder={focused ? 'Listening…' : placeholder}
            aria-label="Message Zolofy"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-[#1C1C1E] outline-none placeholder:text-[#AEAEB2] disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send"
            className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-white transition-all duration-200 ${
              canSend
                ? 'bg-gradient-to-br from-[#5856F0] to-[#3D3BF3] shadow-[0_2px_8px_rgba(61,59,243,0.35)]'
                : 'bg-[#C7C7CC]'
            }`}
          >
            <ArrowUpIcon />
          </button>
        </form>
      </div>
    </div>
  );
}
