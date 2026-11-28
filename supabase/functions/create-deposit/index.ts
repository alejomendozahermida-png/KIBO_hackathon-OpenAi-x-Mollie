// Crée un paiement Mollie (checkout hébergé) et l'enregistre dans deposits.
// Corps : { amount_cents: number }. Réponse : { checkout_url, deposit_id }.
import { admin, env, HttpError, json, must, numEnv, readJson, requireUser, serve } from '../_shared/http.ts';

const MIN_CENTS = 500;
const MAX_CENTS = 50000;

serve(async req => {
  const user = await requireUser(req);
  const { amount_cents } = await readJson<{ amount_cents: number }>(req);
  if (!Number.isInteger(amount_cents) || amount_cents < MIN_CENTS || amount_cents > MAX_CENTS) {
    throw new HttpError(400, `Montant entre ${MIN_CENTS / 100} € et ${MAX_CENTS / 100} €.`);
  }

  const appUrl = env('APP_URL');
  const res = await fetch('https://api.mollie.com/v2/payments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('MOLLIE_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: { currency: 'EUR', value: (amount_cents / 100).toFixed(2) },
      description: `KIBO · dépôt de ${(amount_cents / 100).toFixed(2)} €`,
      redirectUrl: `${appUrl}/?depot=retour`,
      webhookUrl: `${env('SUPABASE_URL')}/functions/v1/mollie-webhook`,
      metadata: { user_id: user.id, kibo_per_euro: numEnv('KIBO_PER_EURO', 1) },
    }),
  });
  const payment = await res.json();
  if (!res.ok) {
    console.error('Mollie', res.status, payment);
    throw new HttpError(502, 'Le paiement n\'a pas pu démarrer. Réessaie.');
  }

  const deposit = must(
    await admin().from('deposits')
      .insert({ user_id: user.id, mollie_payment_id: payment.id, amount_cents, status: 'open' })
      .select('id').single(),
    'Insertion du dépôt',
  );
  if (!deposit) throw new Error('Insertion du dépôt : aucune ligne renvoyée');
  return json({ checkout_url: payment._links.checkout.href, deposit_id: deposit.id });
});
