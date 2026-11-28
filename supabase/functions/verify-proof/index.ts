// Vérifie la photo du jour avec OpenAI Vision.
// L'app envoie d'abord la photo dans le bucket privé « proofs » à {user_id}/{challenge_id}/{jour}.jpg,
// puis appelle cette fonction avec { challenge_id }. Le jour est fixé ici, côté serveur.
// Source « health » : pas de lecture d'Apple Santé depuis une PWA, on photographie le compteur et l'IA lit le chiffre.
import { admin, env, HttpError, json, must, numEnv, readJson, requireUser, serve, today } from '../_shared/http.ts';
import { type AiVerdict, meetsTarget, verdictStatus } from '../_shared/logic.ts';

const SCHEMA = {
  name: 'verdict',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['valide', 'confiance', 'raison', 'valeur'],
    properties: {
      valide: { type: 'boolean' },
      confiance: { type: 'number' },
      raison: { type: 'string' },
      valeur: { type: ['number', 'null'] },
    },
  },
};

serve(async req => {
  const user = await requireUser(req);
  const { challenge_id } = await readJson<{ challenge_id: string }>(req);
  const db = admin();
  const day = today();

  const c = must(await db.from('challenges').select('id, mode, title, proof_source, proof_rule, target_value, unit, status, start_date, end_date').eq('id', challenge_id).maybeSingle(), 'Lecture du défi');
  if (!c || c.status !== 'active') throw new HttpError(404, 'Ce défi n\'est pas en cours.');
  if (day < c.start_date || day > c.end_date) throw new HttpError(409, 'Pas de preuve attendue aujourd\'hui.');
  if (c.proof_source === 'strava') throw new HttpError(409, 'Ce défi se vérifie avec Strava.');

  const p = must(await db.from('challenge_participants').select('outcome').eq('challenge_id', c.id).eq('user_id', user.id).maybeSingle(), 'Lecture du participant');
  if (!p || p.outcome !== 'active') throw new HttpError(403, 'Tu ne participes plus à ce défi.');

  const existing = must(await db.from('proofs').select('id, status').eq('challenge_id', c.id).eq('user_id', user.id).eq('day', day).maybeSingle(), 'Lecture de la preuve');
  if (existing?.status === 'valid') throw new HttpError(409, 'Preuve du jour déjà validée.');
  if (existing?.status === 'to_review' && c.mode === 'group') throw new HttpError(409, 'Ton groupe vote sur ta preuve.');

  const path = `${user.id}/${c.id}/${day}.jpg`;
  const signed = await db.storage.from('proofs').createSignedUrl(path, 120);
  if (signed.error || !signed.data) throw new HttpError(400, 'Photo introuvable. Reprends-la.');

  const verdict = await askVision(signed.data.signedUrl, c.proof_rule, c.target_value, c.unit);
  let status = verdictStatus(verdict, numEnv('AI_CONFIDENCE_MIN', 0.7));
  if (status === 'valid' && c.target_value !== null && !meetsTarget(verdict.valeur, Number(c.target_value))) status = 'rejected';

  const row = {
    challenge_id: c.id, user_id: user.id, day, source: c.proof_source, storage_path: path,
    ai_verdict: verdict, ai_confidence: Math.max(0, Math.min(1, Number(verdict.confiance.toFixed(2)))),
    status, taken_at: new Date().toISOString(),
  };
  must(existing
    ? await db.from('proofs').update(row).eq('id', existing.id)
    : await db.from('proofs').insert(row), 'Enregistrement de la preuve');

  return json({ status, confiance: row.ai_confidence, raison: verdict.raison, valeur: verdict.valeur });
});

async function askVision(imageUrl: string, rule: string, target: number | null, unit: string | null): Promise<AiVerdict> {
  const goal = target !== null ? ` Lis aussi la valeur affichée (${unit ?? 'nombre'}) dans « valeur » ; la cible est ${target}.` : ' Mets « valeur » à null.';
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('OPENAI_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: env('OPENAI_MODEL', 'gpt-4o-mini'),
      temperature: 0,
      response_format: { type: 'json_schema', json_schema: SCHEMA },
      messages: [
        { role: 'system', content: 'Tu vérifies des preuves photo pour une app de défis. Réponds strictement au schéma. « confiance » va de 0 à 1. « raison » : une phrase courte en français. Refuse une capture d\'écran d\'une autre photo, une image floue ou hors sujet.' },
        { role: 'user', content: [
          { type: 'text', text: `Règle du défi : ${rule}.${goal} La photo respecte-t-elle la règle ?` },
          { type: 'image_url', image_url: { url: imageUrl, detail: 'low' } },
        ] },
      ],
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    console.error('OpenAI', res.status, data);
    throw new HttpError(502, 'La vérification n\'a pas répondu. Réessaie.');
  }
  const parsed = JSON.parse(data.choices[0].message.content) as AiVerdict;
  return { ...parsed, confiance: Number(parsed.confiance) };
}
