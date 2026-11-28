// Webhook Mollie (sans JWT). Mollie n'envoie que l'id : on relit toujours le paiement chez Mollie
// avant de créditer, et on ne crédite qu'une fois par dépôt.
import { kiboFromCents } from '../_shared/logic.ts';
import { admin, env, json, must, numEnv, serve } from '../_shared/http.ts';

const STATUS: Record<string, string> = { paid: 'paid', failed: 'failed', expired: 'expired', canceled: 'failed' };

serve(async req => {
  const form = await req.formData().catch(() => null);
  const id = form?.get('id');
  if (typeof id !== 'string' || !id.startsWith('tr_')) return json({ ok: true }); // on ne dit rien de plus à un appel inconnu

  const res = await fetch(`https://api.mollie.com/v2/payments/${id}`, { headers: { Authorization: `Bearer ${env('MOLLIE_API_KEY')}` } });
  if (!res.ok) throw new Error(`Mollie ${res.status} sur ${id}`);
  const payment = await res.json();

  const db = admin();
  const deposit = must(await db.from('deposits').select('id, user_id, amount_cents, status').eq('mollie_payment_id', id).maybeSingle(), 'Lecture du dépôt');
  if (!deposit) return json({ ok: true });

  const status = STATUS[payment.status];
  if (!status || deposit.status === 'paid') return json({ ok: true });

  must(await db.from('deposits').update({ status, paid_at: status === 'paid' ? new Date().toISOString() : null }).eq('id', deposit.id), 'Mise à jour du dépôt');

  if (status === 'paid') {
    const already = must(await db.from('token_ledger').select('id').eq('deposit_id', deposit.id).eq('kind', 'deposit_credit').maybeSingle(), 'Lecture du grand livre');
    if (!already) {
      must(await db.from('token_ledger').insert({
        user_id: deposit.user_id,
        kind: 'deposit_credit',
        amount_kibo: kiboFromCents(deposit.amount_cents, numEnv('KIBO_PER_EURO', 1)),
        deposit_id: deposit.id,
        status: 'confirmed', // grand livre d'abord ; mint-kibo inscrira on-chain plus tard
      }), 'Crédit des KIBO');
    }
  }
  return json({ ok: true });
});
