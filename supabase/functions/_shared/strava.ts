import { admin, env, HttpError, must } from './http.ts';

const enc = new TextEncoder();

async function hmac(data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(env('STATE_SECRET')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
  return btoa(String.fromCharCode(...sig)).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' }[c]!));
}

/** « state » OAuth signé : relie le retour de Strava à l'utilisateur, valable 10 minutes. */
export async function signState(userId: string): Promise<string> {
  const payload = `${userId}.${Date.now()}`;
  return `${payload}.${await hmac(payload)}`;
}

export async function readState(state: string): Promise<string> {
  const [userId, ts, sig] = state.split('.');
  if (!userId || !ts || !sig || (await hmac(`${userId}.${ts}`)) !== sig) throw new HttpError(400, 'Lien Strava invalide.');
  if (Date.now() - Number(ts) > 10 * 60 * 1000) throw new HttpError(400, 'Lien Strava expiré, recommence.');
  return userId;
}

interface TokenResponse { access_token: string; refresh_token: string; expires_at: number; athlete?: { id: number } }

export async function exchange(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('STRAVA_CLIENT_ID'), client_secret: env('STRAVA_CLIENT_SECRET'), ...params }),
  });
  const data = await res.json();
  if (!res.ok) {
    console.error('Strava token', res.status, data);
    throw new HttpError(502, 'Strava a refusé la connexion.');
  }
  return data as TokenResponse;
}

/** Jeton d'accès valide, rafraîchi si besoin. */
export async function accessToken(userId: string): Promise<string | null> {
  const db = admin();
  const conn = must(await db.from('strava_connections').select('access_token, refresh_token, expires_at').eq('user_id', userId).maybeSingle(), 'Lecture Strava');
  if (!conn) return null;
  if (new Date(conn.expires_at).getTime() - 60_000 > Date.now()) return conn.access_token;
  const t = await exchange({ grant_type: 'refresh_token', refresh_token: conn.refresh_token });
  must(await db.from('strava_connections').update({
    access_token: t.access_token, refresh_token: t.refresh_token, expires_at: new Date(t.expires_at * 1000).toISOString(), updated_at: new Date().toISOString(),
  }).eq('user_id', userId), 'Rafraîchissement Strava');
  return t.access_token;
}
