import { NextResponse } from 'next/server';
import { ALLOWED_ACCOUNTS } from '@/lib/accounts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(ALLOWED_ACCOUNTS);
}
