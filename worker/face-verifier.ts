import { HTTPException } from 'hono/http-exception';

declare global {
  interface Env {
    FACE_VERIFIER_URL?: string;
    FACE_VERIFIER_SECRET?: string;
  }
}

/**
 * FACE_CHECK_MODE=basic accepts a single selfie with on-device face detection (no identity match or
 * liveness), for installs without a face verifier. Any other value keeps full server verification.
 */
export const basicFaceCheck = (env: Env) => (env.FACE_CHECK_MODE as string | undefined) === 'basic';

export const unavailable = () => new HTTPException(503, { message: 'Face verification is temporarily unavailable. Please try again or contact your admin.' });

function verifierUrl(env: Env) {
  if (!env.FACE_VERIFIER_URL || !env.FACE_VERIFIER_SECRET) throw unavailable();
  let url: URL;
  try { url = new URL(env.FACE_VERIFIER_URL); } catch { throw unavailable(); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) throw unavailable();
  return url;
}

export function requireVerifier(env: Env) {
  verifierUrl(env);
}

export async function verifyFace(env: Env, path: '/enroll' | '/step', form: FormData): Promise<unknown> {
  const url = new URL(path, verifierUrl(env));
  const res = await fetch(url, {
    method: 'POST', body: form, headers: { Authorization: `Bearer ${env.FACE_VERIFIER_SECRET}` },
    redirect: 'manual', signal: AbortSignal.timeout(25_000),
  }).catch((error: unknown) => {
    console.warn('face-verifier connection failed', error instanceof Error ? error.message : 'unknown');
    throw unavailable();
  });
  if (res.status === 422) {
    const result = await res.json().catch(() => null) as { error?: unknown } | null;
    throw new HTTPException(422, { message: typeof result?.error === 'string' ? result.error : 'Face verification did not pass. Try again.' });
  }
  if (!res.ok) {
    console.warn('face-verifier returned an unexpected status', res.status);
    throw unavailable();
  }
  return res.json().catch(() => { throw unavailable(); });
}

export function isEmbedding(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === 128 && value.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1)
    && Math.abs(value.reduce((total, n) => total + n * n, 0) - 1) < 0.01;
}

export async function sha256Bytes(bytes: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}
