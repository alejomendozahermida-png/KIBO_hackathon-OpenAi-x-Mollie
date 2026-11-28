// Règlement quotidien (cron, sans JWT, protégé par l'en-tête x-cron-secret).
// 1. Hier : tout participant actif sans preuve valide (ou en attente de vote) a échoué.
//    Une preuve refusée, même après coup par vote, fait aussi échouer.
// 2. Défis finis depuis au moins un jour (laisse le temps au vote) : on paie les gagnants.
//    Une preuve encore « à relire » au moment du règlement compte comme valide.
import { admin, env, HttpError, json, must, numEnv, rows, serve, today } from '../_shared/http.ts';
import { addDays, type Participant, settleChallenge, splitPot, type Winner } from '../_shared/logic.ts';
import { credit } from '../_shared/ledger.ts';

serve(async req => {
  if (req.headers.get('x-cron-secret') !== env('CRON_SECRET')) throw new HttpError(401, 'Non autorisé.');
  const db = admin();
  const yesterday = addDays(today(), -1);
  const kiboRate = numEnv('KIBO_PER_EURO', 1);
  const rewardRate = numEnv('REWARD_RATE', 0.1);

  // 1. Jours manqués et preuves refusées
  const live = rows(await db.from('challenges').select('id, start_date, end_date').eq('status', 'active').lte('start_date', yesterday), 'Défis en cours');
  let failed = 0;
  for (const c of live) {
    const parts = rows(await db.from('challenge_participants').select('user_id').eq('challenge_id', c.id).eq('outcome', 'active'), 'Participants');
    if (!parts.length) continue;
    const proofs = rows(await db.from('proofs').select('user_id, day, status').eq('challenge_id', c.id).lte('day', yesterday), 'Preuves');
    for (const p of parts) {
      const mine = proofs.filter((x: { user_id: string }) => x.user_id === p.user_id);
      const rejected = mine.some((x: { status: string }) => x.status === 'rejected');
      const yday = mine.find((x: { day: string }) => x.day === yesterday);
      const missed = yesterday <= c.end_date && (!yday || !['valid', 'to_review'].includes(yday.status));
      if (rejected || missed) {
        must(await db.from('challenge_participants').update({ outcome: 'failed' }).eq('challenge_id', c.id).eq('user_id', p.user_id), 'Échec');
        failed++;
      }
    }
  }

  // 2. Défis à régler
  const due = rows(await db.from('challenges').select('id, mode').eq('status', 'active').lt('end_date', yesterday), 'Défis à régler');
  let soloPool = 0;
  const soloWinners: (Winner & { challengeId: string })[] = [];
  for (const c of due) {
    const claimed = rows(await db.from('challenges').update({ status: 'settled' }).eq('id', c.id).eq('status', 'active').select('id'), 'Clôture');
    if (!claimed.length) continue; // déjà réglé par un autre passage
    const parts = rows(await db.from('challenge_participants').select('user_id, stake_cents, outcome').eq('challenge_id', c.id), 'Participants');
    const list: Participant[] = parts.map((p: { user_id: string; stake_cents: number; outcome: Participant['outcome'] }) => ({ userId: p.user_id, stakeCents: p.stake_cents, outcome: p.outcome }));
    const r = settleChallenge(list, c.mode, kiboRate, rewardRate);
    for (const cr of r.credits) await credit(cr.userId, cr.kind, cr.amount, c.id);
    for (const w of r.winners) must(await db.from('challenge_participants').update({ outcome: 'succeeded' }).eq('challenge_id', c.id).eq('user_id', w.userId), 'Réussite');
    soloPool += r.leftoverPot;
    if (c.mode === 'solo') soloWinners.push(...r.winners.map(w => ({ ...w, challengeId: c.id })));
  }

  // Pot des solos : partagé entre les gagnants solo réglés aujourd'hui, au prorata des mises.
  const shares = splitPot(soloPool, soloWinners);
  for (const w of soloWinners) await credit(w.userId, 'pot_share', shares.get(w.userId) ?? 0, w.challengeId);

  return json({ day: yesterday, failed, settled: due.length, solo_pool: soloPool, solo_winners: soloWinners.length });
});
