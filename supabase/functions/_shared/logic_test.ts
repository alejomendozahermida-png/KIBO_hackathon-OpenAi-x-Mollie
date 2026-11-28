import { assertEquals } from 'jsr:@std/assert@1';
import {
  addDays, dayInZone, kiboFromCents, meetsTarget, settleChallenge, splitPot, stravaRunKm, validateStake, verdictStatus, voteOutcome,
} from './logic.ts';

Deno.test('settleChallenge groupe : mise rendue, reward et pot partagé entre gagnants', () => {
  const r = settleChallenge([
    { userId: 'a', stakeCents: 3000, outcome: 'active' },
    { userId: 'b', stakeCents: 3000, outcome: 'active' },
    { userId: 'c', stakeCents: 3000, outcome: 'failed' },
  ], 'group', 1, 0.1);
  const sum = (u: string, k: string) => r.credits.filter(c => c.userId === u && c.kind === k).reduce((s, c) => s + c.amount, 0);
  assertEquals(sum('a', 'stake_refund'), 30);
  assertEquals(sum('a', 'reward'), 3);
  assertEquals(sum('a', 'pot_share'), 15);
  assertEquals(sum('c', 'stake_refund'), 0);
  assertEquals(r.losers, ['c']);
  assertEquals(r.leftoverPot, 0);
});

Deno.test('settleChallenge solo raté : la mise part dans le pot des solos', () => {
  const r = settleChallenge([{ userId: 'a', stakeCents: 2500, outcome: 'failed' }], 'solo', 1, 0.1);
  assertEquals(r.credits.length, 0);
  assertEquals(r.leftoverPot, 25);
});

Deno.test('settleChallenge groupe sans gagnant : le pot remonte', () => {
  const r = settleChallenge([{ userId: 'a', stakeCents: 1000, outcome: 'failed' }, { userId: 'b', stakeCents: 1000, outcome: 'failed' }], 'group', 1, 0.1);
  assertEquals(r.leftoverPot, 20);
  assertEquals(r.winners.length, 0);
});

Deno.test('dayInZone : 23h30 UTC le 28 nov. est déjà le 29 à Paris', () => {
  assertEquals(dayInZone(new Date('2026-11-28T23:30:00Z')), '2026-11-29');
  assertEquals(dayInZone(new Date('2026-11-28T22:30:00Z')), '2026-11-28');
});

Deno.test('addDays passe les fins de mois', () => {
  assertEquals(addDays('2026-11-30', 1), '2026-12-01');
  assertEquals(addDays('2026-03-01', -1), '2026-02-28');
});

Deno.test('verdictStatus : seuil de confiance', () => {
  assertEquals(verdictStatus({ valide: true, confiance: 0.92 }, 0.7), 'valid');
  assertEquals(verdictStatus({ valide: false, confiance: 0.9 }, 0.7), 'rejected');
  assertEquals(verdictStatus({ valide: true, confiance: 0.58 }, 0.7), 'to_review');
  assertEquals(verdictStatus({ valide: true, confiance: Number.NaN }, 0.7), 'to_review');
});

Deno.test('meetsTarget', () => {
  assertEquals(meetsTarget(10200, 10000), true);
  assertEquals(meetsTarget(6240, 10000), false);
  assertEquals(meetsTarget(null, 10000), false);
  assertEquals(meetsTarget(null, null), true);
});

Deno.test('kiboFromCents', () => {
  assertEquals(kiboFromCents(5000, 1), 50);
  assertEquals(kiboFromCents(1999, 1.5), 29.985);
});

Deno.test('validateStake', () => {
  assertEquals(validateStake(2000, 500, 10000), null);
  assertEquals(validateStake(100, 500, 10000), 'Mise minimum : 5 €.');
  assertEquals(validateStake(20000, 500, 10000), 'Mise maximum : 100 €.');
  assertEquals(validateStake(12.5, 500, 10000), 'La mise doit être un nombre entier de centimes.');
});

Deno.test('splitPot au prorata des mises', () => {
  const s = splitPot(30, [{ userId: 'a', stakeCents: 1000 }, { userId: 'b', stakeCents: 2000 }]);
  assertEquals(s.get('a'), 10);
  assertEquals(s.get('b'), 20);
  assertEquals(splitPot(30, []).size, 0);
  assertEquals(splitPot(0, [{ userId: 'a', stakeCents: 1000 }]).size, 0);
});

Deno.test('voteOutcome : majorité des membres éligibles', () => {
  assertEquals(voteOutcome(3, 0, 5), 'valid');
  assertEquals(voteOutcome(2, 0, 5), null);
  assertEquals(voteOutcome(1, 3, 5), 'rejected');
  assertEquals(voteOutcome(1, 1, 2), 'rejected');
  assertEquals(voteOutcome(0, 0, 0), null);
});

Deno.test('stravaRunKm : seulement la course du jour', () => {
  const acts = [
    { type: 'Run', distance: 5400, start_date_local: '2026-11-28T07:12:00Z' },
    { type: 'Ride', distance: 20000, start_date_local: '2026-11-28T09:00:00Z' },
    { type: 'Run', sport_type: 'TrailRun', distance: 1000, start_date_local: '2026-11-28T18:00:00Z' },
    { type: 'Run', distance: 8000, start_date_local: '2026-11-27T18:00:00Z' },
  ];
  assertEquals(stravaRunKm(acts, '2026-11-28'), 6.4);
});
