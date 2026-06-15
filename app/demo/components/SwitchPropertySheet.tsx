'use client';

import { X } from 'lucide-react';
import { DEMO_PROPERTIES, type DemoProperty } from '../data/demoProperties';

export default function SwitchPropertySheet({
  currentPropertyId,
  onSwitch,
  onClose,
}: {
  currentPropertyId: string;
  onSwitch: (property: DemoProperty) => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end" role="dialog" aria-modal="true">
      {/* Backdrop */}
      <div
        className="absolute inset-0"
        style={{ background: 'rgba(0,0,0,0.4)' }}
        onClick={onClose}
        aria-hidden
      />

      {/* Sheet */}
      <div
        className="z-sheet-up relative mx-auto w-full max-w-[390px] rounded-t-[20px] bg-white px-4 pb-6 pt-4"
        style={{ maxHeight: '80vh', overflowY: 'auto' }}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-[#1C1C1E]">Switch property</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] text-[#8E8E93] transition active:scale-95"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-2.5">
          {DEMO_PROPERTIES.map((p) => {
            const isCurrent = p.id === currentPropertyId;
            return (
              <button
                key={p.id}
                type="button"
                disabled={isCurrent}
                onClick={() => onSwitch(p)}
                className="flex w-full items-center gap-3.5 rounded-[16px] border text-left transition disabled:cursor-default"
                style={{
                  padding: '14px 16px',
                  borderColor: isCurrent ? '#3D3BF3' : '#E0E0E0',
                  background: isCurrent ? 'rgba(61,59,243,0.04)' : 'white',
                }}
              >
                <img
                  src={p.image}
                  alt={p.name}
                  className="h-16 w-16 shrink-0 rounded-[12px] object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[14px] font-semibold text-[#1C1C1E]">{p.name}</span>
                    {isCurrent && (
                      <span className="shrink-0 rounded-full bg-[#EEF0FF] px-2 py-0.5 text-[10px] font-semibold text-[#3D3BF3]">
                        Current stay
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[12px] text-[#8E8E93]">
                    {p.type} · {p.location}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[#AEAEB2]">{p.description}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
