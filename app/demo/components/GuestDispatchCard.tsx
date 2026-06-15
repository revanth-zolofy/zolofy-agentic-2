'use client';

type Props = {
  providerName?: string;
  etaMinutes?: number;
  variant?: 'technician' | 'request_sent' | 'host_pending';
  serviceLabel?: string;
  detail?: string;
};

export default function GuestDispatchCard({
  providerName,
  etaMinutes,
  variant = 'technician',
  serviceLabel,
  detail,
}: Props) {
  const heading =
    variant === 'technician'
      ? 'Technician on the way'
      : variant === 'host_pending'
        ? 'Host notified'
        : 'Request confirmed';

  const footer =
    variant === 'host_pending'
      ? 'Your host will review and arrange service shortly.'
      : variant === 'request_sent'
        ? 'Confirmed ✓'
        : 'Your host has been notified.';

  // Maintenance leads with the verified vendor; bookings lead with the product.
  const primary = variant === 'technician' ? providerName : serviceLabel;
  const secondary = variant === 'technician' ? serviceLabel : undefined;

  return (
    <div className="z-card-rise rounded-[20px] bg-white p-5 shadow-[0_4px_24px_rgba(0,0,0,0.08)]">
      <div className="flex items-start gap-3.5">
        <span
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full"
          style={{
            background:
              'radial-gradient(circle, rgba(29,185,84,0.28) 0%, rgba(29,185,84,0.10) 55%, rgba(29,185,84,0) 75%)',
          }}
          aria-hidden
        >
          <span
            className="flex h-8 w-8 items-center justify-center rounded-full text-white"
            style={{ background: '#1DB954', boxShadow: '0 0 12px rgba(29,185,84,0.45)' }}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-[18px] w-[18px]"
            >
              <path d="m5 12.5 4.2 4.2L19 6.5" />
            </svg>
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold text-[#1C1C1E]">{heading}</div>
          {primary && <div className="mt-1 text-[14px] font-medium text-[#1C1C1E]">{primary}</div>}
          {secondary && <div className="mt-0.5 text-[13px] text-[#636366]">{secondary}</div>}
          {etaMinutes != null && variant === 'technician' && (
            <div className="mt-1 text-[13px] font-bold text-[#1DB954]">
              Arriving in ~{etaMinutes} minutes
            </div>
          )}
          {detail && <div className="mt-1 whitespace-pre-line text-[13px] text-[#8E8E93]">{detail}</div>}
          <p
            className={`mt-3 text-[13px] font-medium leading-relaxed ${
              variant === 'request_sent' ? 'text-[#1DB954]' : 'text-[#636366]'
            }`}
          >
            {footer}
          </p>
        </div>
      </div>
    </div>
  );
}
