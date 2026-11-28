// Retour d'autorisation Strava (sans JWT) : échange le code, enregistre les jetons, renvoie vers l'app.
import { admin, env, HttpError, must, serve } from '../_shared/http.ts';
import { exchange, readState } from '../_shared/strava.ts';

serve(async req => {
  const params = new URL(req.url).searchParams;
  const back = (result: string) => Response.redirect(`${env('APP_URL')}/?strava=${result}`, 302);
  if (params.get('error')) return back('refuse');

  const code = params.get('code');
  if (!code) throw new HttpError(400, 'Code Strava manquant.');
  if (!(params.get('scope') ?? '').includes('activity:read')) return back('droits');
  const userId = await readState(params.get('state') ?? '');

  const t = await exchange({ grant_type: 'authorization_code', code });
  must(await admin().from('strava_connections').upsert({
    user_id: userId,
    athlete_id: t.athlete?.id ?? null,
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expires_at: new Date(t.expires_at * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  }), 'Enregistrement Strava');
  return back('ok');
});
