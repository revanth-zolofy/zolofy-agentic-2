'use client';

export default function CheckOutDialog({
  propertyName,
  onCancel,
  onConfirm,
}: {
  propertyName: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-8"
      style={{ background: 'rgba(0,0,0,0.4)' }}
      role="dialog"
      aria-modal="true"
    >
      <div className="z-rise w-full max-w-[300px] rounded-[18px] bg-white p-5 text-center shadow-[0_12px_48px_rgba(0,0,0,0.2)]">
        <p className="text-[15px] font-semibold text-[#1C1C1E]">End your stay at {propertyName}?</p>
        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 rounded-[12px] bg-[#F2F2F7] py-2.5 text-[14px] font-medium text-[#1C1C1E] transition active:scale-[0.98]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex-1 rounded-[12px] bg-[#FF3B30] py-2.5 text-[14px] font-semibold text-white transition active:scale-[0.98]"
          >
            Check out
          </button>
        </div>
      </div>
    </div>
  );
}
