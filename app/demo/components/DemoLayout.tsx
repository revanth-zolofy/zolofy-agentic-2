'use client';

export type Mode = 'guest' | 'host';

type DemoModeToggleProps = {
  mode: Mode;
  onChange: (mode: Mode) => void;
};

export function DemoModeToggle({ mode, onChange }: DemoModeToggleProps) {
  return (
    <div className="flex w-full rounded-[20px] bg-[#F2F2F7] p-1 text-[13px]">
      {(['guest', 'host'] as const).map((value) => {
        const active = mode === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => onChange(value)}
            className={`flex-1 rounded-[16px] px-4 py-2 transition duration-200 ease-out ${
              active
                ? 'bg-white font-bold text-[#3D3BF3] shadow-[0_1px_4px_rgba(0,0,0,0.12)]'
                : 'font-medium text-[#8E8E93]'
            }`}
            aria-pressed={active}
          >
            {value === 'guest' ? 'GuestOps' : 'HostOps'}
          </button>
        );
      })}
    </div>
  );
}
