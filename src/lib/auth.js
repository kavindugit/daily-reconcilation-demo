import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { NextResponse } from 'next/server';
import { query, ensureDbReady } from './db';

export const FULL_ACCESS_ROLES = ['admin', 'accountant', 'accountant_higher', 'superadmin'];
export const ACCOUNTANT_ROLES = ['accountant', 'accountant_higher'];
export const SURPLUS_TRANSFER_ROLES = ['accountant', 'accountant_higher', 'superadmin'];
export const APPROVER_ROLES = ['accountant_higher', 'superadmin'];

const ACCESS_TOKEN_EXPIRE_MINUTES = Number(process.env.ACCESS_TOKEN_EXPIRE_MINUTES || '480') || 480;

function getSecretKeyBytes() {
  const secret = process.env.SECRET_KEY || 'fallback_demo_secret_change_in_vercel_env';
  return new TextEncoder().encode(secret);
}

export function displayName(user) {
  return user?.full_name || user?.username || 'Unknown';
}

export async function hashPassword(plain) {
  return bcrypt.hash(String(plain), 10);
}

export async function verifyPassword(plain, hashed) {
  if (!plain || !hashed) return false;
  try {
    return await bcrypt.compare(String(plain), String(hashed));
  } catch {
    return false;
  }
}

export async function createAccessToken(payload) {
  const expSeconds = Math.floor(Date.now() / 1000) + ACCESS_TOKEN_EXPIRE_MINUTES * 60;
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime(expSeconds)
    .sign(getSecretKeyBytes());
}

export async function verifyAccessToken(token) {
  const { payload } = await jwtVerify(token, getSecretKeyBytes(), { algorithms: ['HS256'] });
  return payload;
}

export function extractBearerToken(request) {
  const header = request.headers.get('authorization') || request.headers.get('Authorization') || '';
  if (header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

export async function getCurrentUser(request) {
  await ensureDbReady();
  const token = extractBearerToken(request);
  if (!token) return null;
  try {
    const payload = await verifyAccessToken(token);
    const username = payload?.sub;
    if (!username) return null;
    const res = await query(
      `SELECT id, username, role, full_name FROM users WHERE username = $1 LIMIT 1`,
      [username]
    );
    return res.rows[0] || null;
  } catch {
    return null;
  }
}

export async function requireUser(request) {
  const user = await getCurrentUser(request);
  if (!user) {
    return {
      user: null,
      error: NextResponse.json({ detail: 'Could not validate credentials' }, { status: 401 }),
    };
  }
  return { user, error: null };
}

export async function requireAuditorOrAdmin(request) {
  const { user, error } = await requireUser(request);
  if (error) return { user: null, error };
  if (!FULL_ACCESS_ROLES.includes(user.role)) {
    return {
      user: null,
      error: NextResponse.json(
        { detail: 'Not authorized. Accountant or Admin access required.' },
        { status: 403 }
      ),
    };
  }
  return { user, error: null };
}

export async function requireApprover(request) {
  const { user, error } = await requireUser(request);
  if (error) return { user: null, error };
  if (!APPROVER_ROLES.includes(user.role)) {
    return {
      user: null,
      error: NextResponse.json(
        { detail: 'Only the Accountant (Higher) or Super Admin can accept, reject or approve.' },
        { status: 403 }
      ),
    };
  }
  return { user, error: null };
}
