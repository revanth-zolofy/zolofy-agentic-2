'use client';

import { useState } from 'react';
import { DEMO_PROPERTIES, type DemoProperty, type GuestSession } from '../data/demoProperties';

const NIGHT_OPTIONS = [1, 2, 3, 4, 5, 7];

export default function CheckInScreen({ onCheckIn }: { onCheckIn: (session: GuestSession) => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [guestName, setGuestName] = useState('');
  const [nights, setNights] = useState<number | null>(null);
  const [nameFocused, setNameFocused] = useState(false);

  const selected = DEMO_PROPERTIES.find((p) => p.id === selectedId) ?? null;
  const canCheckIn = selected !== null && guestName.trim().length > 0 && nights !== null;

  function handleCheckIn() {
    if (!selected || !nights || !guestName.trim()) return;
    onCheckIn({
      propertyId: selected.id,
      propertyName: selected.name,
      propertyType: selected.type,
      propertyLocation: selected.location,
      propertyImage: selected.image,
      guestName: guestName.trim(),
      nights,
      checkInTime: new Date().toISOString(),
      currentDay: 1,
      totalDays: nights,
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-6 pt-2">
      <h1 className="mb-4 text-center text-[18px] font-bold text-[#1C1C1E]">Where are you staying?</h1>

      <div className="space-y-2.5">
        {DEMO_PROPERTIES.map((p) => (
          <PropertyCard
            key={p.id}
            property={p}
            active={selectedId === p.id}
            onSelect={() => setSelectedId(p.id)}
          />
        ))}
      </div>

      {selected && (
        <div className="z-rise mt-5 space-y-4">
          {/* Guest name */}
          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[#8E8E93]">Your name</label>
            <input
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              onFocus={() => setNameFocused(true)}
              onBlur={() => setNameFocused(false)}
              placeholder="Your name"
              className="h-12 w-full rounded-[12px] border bg-white px-4 text-[15px] text-[#1C1C1E] outline-none transition"
              style={{ borderColor: nameFocused ? '#3D3BF3' : '#E0E0E0' }}
            />
          </div>

          {/* Nights */}
          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[#8E8E93]">Number of nights</label>
            <div className="flex flex-wrap gap-2">
              {NIGHT_OPTIONS.map((n) => {
                const on = nights === n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setNights(n)}
                    className="h-10 w-10 rounded-full border text-[14px] font-semibold transition"
                    style={{
                      background: on ? '#3D3BF3' : 'white',
                      color: on ? 'white' : '#8E8E93',
                      borderColor: on ? '#3D3BF3' : '#E0E0E0',
                    }}
                    aria-pressed={on}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {canCheckIn && (
        <button
          type="button"
          onClick={handleCheckIn}
          className="z-rise mt-6 h-12 w-full rounded-[12px] bg-[#3D3BF3] text-[15px] font-semibold text-white transition active:scale-[0.98]"
        >
          Check in →
        </button>
      )}
    </div>
  );
}

function PropertyCard({
  property,
  active,
  onSelect,
}: {
  property: DemoProperty;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex w-full items-center gap-3.5 rounded-[16px] border text-left transition"
      style={{
        padding: '14px 16px',
        borderColor: active ? '#3D3BF3' : '#E0E0E0',
        background: active ? 'rgba(61,59,243,0.04)' : 'white',
      }}
      aria-pressed={active}
    >
      <img
        src={property.image}
        alt={property.name}
        className="h-16 w-16 shrink-0 rounded-[12px] object-cover"
      />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-semibold text-[#1C1C1E]">{property.name}</div>
        <div className="truncate text-[12px] text-[#8E8E93]">
          {property.type} · {property.location}
        </div>
        <div className="mt-0.5 truncate text-[11px] text-[#AEAEB2]">{property.description}</div>
      </div>
    </button>
  );
}
