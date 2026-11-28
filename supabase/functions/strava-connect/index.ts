// Renvoie l'adresse d'autorisation Strava pour l'utilisateur connecté. Réponse : { url }.
import { env, json, requireUser, serve } from '../_shared/http.ts';
import { signState } from '../_shared/strava.ts';

serve(async req => {
  const user = await requireUser(req);
  const url = new URL('https://www.strava.com/oauth/mobile/authorize');
  url.search = new URLSearchParams({
    client_id: env('STRAVA_CLIENT_ID'),
    redirect_uri: `${env('SUPABASE_URL')}/functions/v1/strava-callback`,
    response_type: 'code',
    approval_prompt: 'auto',
    scope: 'activity:read',
    state: await signState(user.id),
  }).toString();
  return json({ url: url.toString() });
});
