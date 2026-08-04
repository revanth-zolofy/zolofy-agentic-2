import { NextResponse } from 'next/server';
import { ImportError } from './security';

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof ImportError) {
    return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
  }
  const msg = e instanceof Error ? e.message : 'Unexpected error';
  return NextResponse.json({ error: 'internal', message: msg }, { status: 500 });
}
