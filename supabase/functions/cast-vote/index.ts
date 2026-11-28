// Vote du groupe sur une preuve « to_review ». Corps : { proof_id, approve }.
// Dès qu'une majorité des membres (hors auteur) est atteinte, la preuve devient valide ou refusée.
import { admin, HttpError, json, must, readJson, requireUser, rows, serve } from '../_shared/http.ts';
import { voteOutcome } from '../_shared/logic.ts';

serve(async req => {
  const user = await requireUser(req);
  const { proof_id, approve } = await readJson<{ proof_id: string; approve: boolean }>(req);
  if (typeof approve !== 'boolean') throw new HttpError(400, 'Vote manquant.');
  const db = admin();

  const proof = must(await db.from('proofs').select('id, user_id, status, challenge_id, challenges(group_id, mode)').eq('id', proof_id).maybeSingle(), 'Lecture de la preuve');
  // deno-lint-ignore no-explicit-any
  const challenge = (proof as any)?.challenges;
  if (!proof || challenge?.mode !== 'group') throw new HttpError(404, 'Preuve introuvable.');
  if (proof.status !== 'to_review') throw new HttpError(409, 'Le vote est déjà clos.');
  if (proof.user_id === user.id) throw new HttpError(403, 'Tu ne votes pas sur ta propre preuve.');

  const members = rows(await db.from('group_members').select('user_id').eq('group_id', challenge.group_id), 'Lecture du groupe');
  if (!members.some((m: { user_id: string }) => m.user_id === user.id)) throw new HttpError(403, 'Tu n\'es pas dans ce groupe.');

  must(await db.from('proof_votes').upsert({ proof_id, voter_id: user.id, approve }), 'Enregistrement du vote');

  const votes = rows(await db.from('proof_votes').select('approve').eq('proof_id', proof_id), 'Lecture des votes');
  const yes = votes.filter((v: { approve: boolean }) => v.approve).length;
  const outcome = voteOutcome(yes, votes.length - yes, members.length - 1);
  if (outcome) must(await db.from('proofs').update({ status: outcome }).eq('id', proof_id).eq('status', 'to_review'), 'Clôture du vote');

  return json({ status: outcome ?? 'to_review', votes: votes.length, eligible: members.length - 1 });
});
