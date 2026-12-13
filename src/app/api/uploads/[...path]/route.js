import { NextResponse } from 'next/server';
import { ensureDbReady } from '@/lib/db';
import { getDemoFile } from '@/lib/files';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request, context) {
  try {
    await ensureDbReady();
    const { path: segments } = await context.params;
    const relPath = Array.isArray(segments) ? segments.join('/') : String(segments || '');
    const file = await getDemoFile(relPath);
    if (!file) {
      return NextResponse.json({ detail: 'File not found or expired' }, { status: 404 });
    }

    const cacheHeader = file.expires_at
      ? 'private, max-age=300'
      : 'public, max-age=3600';

    return new NextResponse(Buffer.from(file.data), {
      status: 200,
      headers: {
        'Content-Type': file.content_type || 'application/octet-stream',
        'Cache-Control': cacheHeader,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
