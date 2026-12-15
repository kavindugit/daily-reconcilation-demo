import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { verifyPassword, createAccessToken, displayName } from '@/lib/auth';
import { recordAuditLog } from '@/lib/reconciliation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  try {
    await ensureDbReady();
    const ct = (request.headers.get('content-type') || '').toLowerCase();
    let username = '';
    let password = '';

    if (ct.includes('application/json')) {
      const body = await request.json();
      username = String(body?.username || '').trim();
      password = String(body?.password || '');
    } else if (ct.includes('application/x-www-form-urlencoded')) {
      const text = await request.text();
      const params = new URLSearchParams(text);
      username = String(params.get('username') || '').trim();
      password = String(params.get('password') || '');
    } else {
      const fd = await request.formData();
      username = String(fd.get('username') || '').trim();
      password = String(fd.get('password') || '');
    }

    const res = await query(
      `SELECT id, username, hashed_password, role, full_name FROM users WHERE username = $1 LIMIT 1`,
      [username]
    );
    const user = res.rows[0];
    if (!user || !(await verifyPassword(password, user.hashed_password))) {
      await recordAuditLog({
        userId: username || null,
        eventCategory: 'AUTHENTICATION',
        eventAction: 'LOGIN_FAILED',
        actionStatus: 'DENIED',
        resourceAccessed: '/api/auth/login',
      });
      return NextResponse.json({ detail: 'Incorrect username or password' }, { status: 401 });
    }

    const token = await createAccessToken({
      sub: user.username,
      role: user.role,
      name: displayName(user),
    });

    await recordAuditLog({
      userId: user.username,
      eventCategory: 'AUTHENTICATION',
      eventAction: 'LOGIN_SUCCESS',
      actionStatus: 'SUCCESS',
      resourceAccessed: '/api/auth/login',
      payload: { role: user.role },
    });

    return NextResponse.json({
      access_token: token,
      token_type: 'bearer',
      username: user.username,
      role: user.role,
      full_name: user.full_name,
    });
  } catch (err) {
    return NextResponse.json({ detail: `Login error: ${err.message}` }, { status: 500 });
  }
}
