import { admin, HttpError, must, rows } from './http.ts';
import { round6 } from './logic.ts';

/** Solde = somme des lignes confirmées du grand livre. */
export async function balanceKibo(userId: string): Promise<number> {
  const lines = rows(await admin().from('token_ledger').select('amount_kibo').eq('user_id', userId).eq('status', 'confirmed'), 'Lecture du solde');
  return round6(lines.reduce((s: number, r: { amount_kibo: number | string }) => s + Number(r.amount_kibo), 0));
}

/** Bloque la mise : ligne négative « stake » dans le grand livre, après contrôle du solde. */
export async function lockStake(userId: string, challengeId: string, stakeKibo: number): Promise<void> {
  const balance = await balanceKibo(userId);
  if (balance < stakeKibo) throw new HttpError(402, `Solde insuffisant : ${balance} KIBO pour une mise de ${stakeKibo}.`);
  must(await admin().from('token_ledger').insert({
    user_id: userId, kind: 'stake', amount_kibo: -stakeKibo, challenge_id: challengeId, status: 'confirmed',
  }), 'Blocage de la mise');
}

export async function credit(userId: string, kind: 'stake_refund' | 'reward' | 'pot_share', amount: number, challengeId: string): Promise<void> {
  if (amount <= 0) return;
  must(await admin().from('token_ledger').insert({
    user_id: userId, kind, amount_kibo: round6(amount), challenge_id: challengeId, status: 'confirmed',
  }), `Crédit ${kind}`);
}
