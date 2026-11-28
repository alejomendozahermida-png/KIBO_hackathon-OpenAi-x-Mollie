// Règles de KIBO sans accès réseau ni base : testées dans logic_test.ts.

export type ProofStatus = 'valid' | 'rejected' | 'to_review';

export interface AiVerdict {
  valide: boolean;
  confiance: number;
  raison: string;
  valeur: number | null;
}

export interface Winner {
  userId: string;
  stakeCents: number;
}

/** Jour calendaire (AAAA-MM-JJ) d'un instant dans un fuseau donné. */
export function dayInZone(date: Date, timeZone = 'Europe/Paris'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Décale un jour AAAA-MM-JJ de n jours. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Verdict de l'IA → statut de la preuve. Sous le seuil de confiance, le groupe ou une nouvelle photo tranche. */
export function verdictStatus(v: Pick<AiVerdict, 'valide' | 'confiance'>, minConfidence: number): ProofStatus {
  if (!Number.isFinite(v.confiance) || v.confiance < minConfidence) return 'to_review';
  return v.valide ? 'valid' : 'rejected';
}

/** Une preuve à chiffre (pas, km) n'est valide que si la valeur lue atteint la cible. */
export function meetsTarget(value: number | null, target: number | null): boolean {
  if (target === null) return true;
  return value !== null && value >= target;
}

export function kiboFromCents(cents: number, kiboPerEuro: number): number {
  return round6((cents / 100) * kiboPerEuro);
}

export function validateStake(cents: number, min: number, max: number): string | null {
  if (!Number.isInteger(cents)) return 'La mise doit être un nombre entier de centimes.';
  if (cents < min) return `Mise minimum : ${min / 100} €.`;
  if (cents > max) return `Mise maximum : ${max / 100} €.`;
  return null;
}

/** Partage le pot au prorata des mises des gagnants. */
export function splitPot(potKibo: number, winners: Winner[]): Map<string, number> {
  const shares = new Map<string, number>();
  const total = winners.reduce((s, w) => s + w.stakeCents, 0);
  if (potKibo <= 0 || total <= 0) return shares;
  for (const w of winners) shares.set(w.userId, round6((potKibo * w.stakeCents) / total));
  return shares;
}

/** Issue d'un vote de groupe : majorité des votants possibles (tous les membres sauf l'auteur). */
export function voteOutcome(approvals: number, rejections: number, eligibleVoters: number): 'valid' | 'rejected' | null {
  if (eligibleVoters <= 0) return null;
  if (approvals * 2 > eligibleVoters) return 'valid';
  if (rejections * 2 >= eligibleVoters) return 'rejected';
  return null;
}

export interface StravaActivity {
  type: string;
  sport_type?: string;
  distance: number; // mètres
  start_date_local: string; // ex. 2026-11-28T07:12:00Z (heure locale de l'athlète)
}

const RUN_TYPES = new Set(['Run', 'TrailRun', 'VirtualRun']);

/** Kilomètres courus un jour donné (heure locale de l'athlète). */
export function stravaRunKm(activities: StravaActivity[], day: string): number {
  const meters = activities
    .filter(a => a.start_date_local.startsWith(day) && RUN_TYPES.has(a.sport_type ?? a.type))
    .reduce((s, a) => s + a.distance, 0);
  return Math.round(meters / 10) / 100;
}

export interface Participant {
  userId: string;
  stakeCents: number;
  outcome: 'active' | 'succeeded' | 'failed';
}

export interface Credit {
  userId: string;
  kind: 'stake_refund' | 'reward' | 'pot_share';
  amount: number;
}

/**
 * Fin d'un défi. Ceux qui sont encore « active » ont tenu jusqu'au bout.
 * Gagnant : mise rendue + reward (pourcentage de la mise). Groupe : le pot des échoués est partagé
 * entre les gagnants du groupe. Solo, ou groupe sans gagnant : le pot remonte dans `leftoverPot`,
 * partagé ensuite entre tous les gagnants solo du jour.
 */
export function settleChallenge(
  participants: Participant[], mode: 'solo' | 'group', kiboPerEuro: number, rewardRate: number,
): { credits: Credit[]; winners: Winner[]; losers: string[]; leftoverPot: number } {
  const winners = participants.filter(p => p.outcome === 'active').map(p => ({ userId: p.userId, stakeCents: p.stakeCents }));
  const losers = participants.filter(p => p.outcome !== 'active').map(p => p.userId);
  const pot = round6(participants.filter(p => p.outcome !== 'active').reduce((s, p) => s + kiboFromCents(p.stakeCents, kiboPerEuro), 0));
  const credits: Credit[] = [];
  for (const w of winners) {
    const stake = kiboFromCents(w.stakeCents, kiboPerEuro);
    credits.push({ userId: w.userId, kind: 'stake_refund', amount: stake });
    if (rewardRate > 0) credits.push({ userId: w.userId, kind: 'reward', amount: round6(stake * rewardRate) });
  }
  if (mode === 'group' && winners.length) {
    for (const [userId, amount] of splitPot(pot, winners)) credits.push({ userId, kind: 'pot_share', amount });
    return { credits, winners, losers, leftoverPot: 0 };
  }
  return { credits, winners, losers, leftoverPot: pot };
}

export function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
