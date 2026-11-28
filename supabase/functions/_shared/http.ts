import { createClient, type SupabaseClient, type User } from 'jsr:@supabase/supabase-js@2';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function env(name: string, fallback?: string): string {
  const value = Deno.env.get(name) ?? fallback;
  if (value === undefined || value === '') throw new Error(`Variable d'environnement manquante : ${name}`);
  return value;
}

export function numEnv(name: string, fallback: number): number {
  const raw = Deno.env.get(name);
  const n = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isFinite(n)) throw new Error(`Variable d'environnement invalide : ${name}`);
  return n;
}

const CORS = {
  'Access-Control-Allow-Origin': Deno.env.get('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

/** Enveloppe commune : CORS, erreurs lisibles côté app, détails seulement dans les logs. */
export function serve(handler: (req: Request) => Promise<Response>): void {
  Deno.serve(async req => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    try {
      return await handler(req);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: 'Erreur serveur. Réessaie dans un instant.' }, 500);
    }
  });
}

let adminClient: SupabaseClient | null = null;
/** Client service role : contourne la RLS, à n'utiliser que côté serveur. */
export function admin(): SupabaseClient {
  adminClient ??= createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  return adminClient;
}

export async function requireUser(req: Request): Promise<User> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Connecte-toi pour continuer.');
  const { data, error } = await admin().auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Session expirée, reconnecte-toi.');
  return data.user;
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return await req.json() as T;
  } catch {
    throw new HttpError(400, 'Requête illisible.');
  }
}

/** Échoue proprement sur une erreur Supabase. */
export function must<T>(res: { data: T; error: { message: string } | null }, context: string): T {
  if (res.error) throw new Error(`${context} : ${res.error.message}`);
  return res.data;
}

/** Requête de liste : renvoie toujours un tableau. */
export function rows<T>(res: { data: T[] | null; error: { message: string } | null }, context: string): T[] {
  if (res.error) throw new Error(`${context} : ${res.error.message}`);
  return res.data ?? [];
}

export const today = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: env('APP_TIMEZONE', 'Europe/Paris') }).format(new Date());
