// Lit les courses du jour sur Strava et met à jour la preuve des défis Strava en cours.
// Réponse : { connected, results: [{ challenge_id, km, target, status }] }.
import { admin, json, must, requireUser, rows, serve, today } from '../_shared/http.ts';
import { meetsTarget, stravaRunKm } from '../_shared/logic.ts';
import { accessToken } from '../_shared/strava.ts';

serve(async req => {
  const user = await requireUser(req);
  const token = await accessToken(user.id);
  if (!token) return json({ connected: false, results: [] });

  const db = admin();
  const day = today();
  const mine = rows(await db.from('challenge_participants').select('challenge_id').eq('user_id', user.id).eq('outcome', 'active'), 'Lecture des défis');
  const ids = mine.map((r: { challenge_id: string }) => r.challenge_id);
  if (!ids.length) return json({ connected: true, results: [] });

  const challenges = rows(await db.from('challenges').select('id, target_value, start_date, end_date')
    .in('id', ids).eq('status', 'active').eq('proof_source', 'strava').lte('start_date', day).gte('end_date', day), 'Lecture des défis Strava');
  if (!challenges.length) return json({ connected: true, results: [] });

  const after = Math.floor(Date.now() / 1000) - 36 * 3600; // large, puis filtre sur le jour local de l'athlète
  const res = await fetch(`https://www.strava.com/api/v3/athlete/activities?after=${after}&per_page=50`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Strava activités ${res.status}`);
  const km = stravaRunKm(await res.json(), day);

  const results = [];
  for (const c of challenges) {
    const target = c.target_value === null ? null : Number(c.target_value);
    const status = km > 0 && meetsTarget(km, target) ? 'valid' : 'pending';
    must(await db.from('proofs').upsert({
      challenge_id: c.id, user_id: user.id, day, source: 'strava', storage_path: null, value: km, status, taken_at: new Date().toISOString(),
    }, { onConflict: 'challenge_id,user_id,day' }), 'Enregistrement de la preuve Strava');
    results.push({ challenge_id: c.id, km, target, status });
  }
  return json({ connected: true, results });
});
