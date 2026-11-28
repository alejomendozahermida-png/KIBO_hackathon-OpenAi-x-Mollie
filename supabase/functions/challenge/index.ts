// Cycle de vie d'un défi, côté serveur pour que la mise et le solde restent fiables.
// { action: 'create', mode, title, proof_source, proof_rule, target_value?, unit?, stake_cents, days, group_id? }
// { action: 'join', challenge_id }   un membre du groupe rejoint un défi encore en brouillon
// { action: 'lock', challenge_id }   le créateur lance le défi de groupe : plus personne ne peut partir
import { admin, HttpError, json, must, numEnv, readJson, requireUser, serve, today } from '../_shared/http.ts';
import { addDays, kiboFromCents, validateStake } from '../_shared/logic.ts';
import { lockStake } from '../_shared/ledger.ts';

type Source = 'photo' | 'strava' | 'health';
interface CreateBody {
  action: 'create';
  mode: 'solo' | 'group';
  title: string;
  proof_source: Source;
  proof_rule: string;
  target_value?: number | null;
  unit?: string | null;
  stake_cents: number;
  days: number;
  group_id?: string | null;
}
type Body = CreateBody | { action: 'join' | 'lock'; challenge_id: string };

const SOURCES: Source[] = ['photo', 'strava', 'health'];
const DAYS = [7, 14, 21, 30];

serve(async req => {
  const user = await requireUser(req);
  const body = await readJson<Body>(req);
  if (body.action === 'create') return json(await create(user.id, body));
  if (body.action === 'join') return json(await join(user.id, body.challenge_id));
  if (body.action === 'lock') return json(await lock(user.id, body.challenge_id));
  throw new HttpError(400, 'Action inconnue.');
});

const kibo = (cents: number) => kiboFromCents(cents, numEnv('KIBO_PER_EURO', 1));

async function isMember(groupId: string, userId: string): Promise<boolean> {
  const row = must(await admin().from('group_members').select('user_id').eq('group_id', groupId).eq('user_id', userId).maybeSingle(), 'Lecture des membres');
  return !!row;
}

async function create(userId: string, b: CreateBody) {
  const title = (b.title ?? '').trim();
  if (title.length < 2 || title.length > 60) throw new HttpError(400, 'Donne un titre de 2 à 60 caractères.');
  if (!SOURCES.includes(b.proof_source)) throw new HttpError(400, 'Source de preuve inconnue.');
  if (!(b.proof_rule ?? '').trim()) throw new HttpError(400, 'Dis ce que la preuve doit montrer.');
  if (!DAYS.includes(b.days)) throw new HttpError(400, 'Durée : 7, 14, 21 ou 30 jours.');
  const stakeError = validateStake(b.stake_cents, numEnv('MIN_STAKE_CENTS', 500), numEnv('MAX_STAKE_CENTS', 10000));
  if (stakeError) throw new HttpError(400, stakeError);
  if (b.mode === 'group' && (!b.group_id || !(await isMember(b.group_id, userId)))) throw new HttpError(403, 'Tu n\'es pas membre de ce groupe.');

  const start = today();
  const challenge = must(await admin().from('challenges').insert({
    mode: b.mode,
    owner_id: userId,
    group_id: b.mode === 'group' ? b.group_id : null,
    title,
    proof_source: b.proof_source,
    proof_rule: b.proof_rule.trim(),
    target_value: b.target_value ?? null,
    unit: b.unit ?? null,
    stake_cents: b.stake_cents,
    start_date: start,
    end_date: addDays(start, b.days - 1),
    status: b.mode === 'solo' ? 'active' : 'draft',
    locked_at: b.mode === 'solo' ? new Date().toISOString() : null,
  }).select('id').single(), 'Création du défi');
  if (!challenge) throw new Error('Création du défi : aucune ligne renvoyée');

  try {
    await lockStake(userId, challenge.id, kibo(b.stake_cents));
  } catch (err) {
    await admin().from('challenges').delete().eq('id', challenge.id); // pas de défi sans mise
    throw err;
  }
  must(await admin().from('challenge_participants').insert({ challenge_id: challenge.id, user_id: userId, stake_cents: b.stake_cents }), 'Ajout du participant');
  return { challenge_id: challenge.id };
}

async function loadDraft(challengeId: string) {
  const c = must(await admin().from('challenges').select('id, owner_id, group_id, stake_cents, status, end_date, start_date').eq('id', challengeId).maybeSingle(), 'Lecture du défi');
  if (!c) throw new HttpError(404, 'Défi introuvable.');
  if (c.status !== 'draft') throw new HttpError(409, 'Ce défi a déjà commencé.');
  return c;
}

async function join(userId: string, challengeId: string) {
  const c = await loadDraft(challengeId);
  if (!(await isMember(c.group_id, userId))) throw new HttpError(403, 'Rejoins d\'abord le groupe.');
  const already = must(await admin().from('challenge_participants').select('user_id').eq('challenge_id', c.id).eq('user_id', userId).maybeSingle(), 'Lecture des participants');
  if (already) return { joined: true };
  await lockStake(userId, c.id, kibo(c.stake_cents)); // même mise pour tous
  must(await admin().from('challenge_participants').insert({ challenge_id: c.id, user_id: userId, stake_cents: c.stake_cents }), 'Ajout du participant');
  return { joined: true };
}

async function lock(userId: string, challengeId: string) {
  const c = await loadDraft(challengeId);
  if (c.owner_id !== userId) throw new HttpError(403, 'Seul le créateur lance le défi.');
  const days = Math.round((Date.parse(c.end_date) - Date.parse(c.start_date)) / 86400000) + 1;
  const start = today();
  must(await admin().from('challenges').update({
    status: 'active', locked_at: new Date().toISOString(), start_date: start, end_date: addDays(start, days - 1),
  }).eq('id', c.id), 'Lancement du défi');
  return { locked: true };
}
