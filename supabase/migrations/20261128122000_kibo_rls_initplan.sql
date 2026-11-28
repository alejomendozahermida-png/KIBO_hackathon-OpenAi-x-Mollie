-- auth.uid() évalué une fois par requête, pas une fois par ligne.
alter policy "profil : le sien et ceux de ses groupes" on public.profiles
  using (id = (select auth.uid()) or exists (
    select 1 from public.group_members a join public.group_members b on a.group_id = b.group_id
    where a.user_id = (select auth.uid()) and b.user_id = profiles.id));
alter policy "profil : modifier le sien" on public.profiles
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

alter policy "groupe : visible par ses membres" on public.groups
  using (created_by = (select auth.uid()) or public.is_group_member(id));
alter policy "groupe : création" on public.groups
  with check (created_by = (select auth.uid()));

alter policy "membres : rejoindre soi-même" on public.group_members
  with check (user_id = (select auth.uid()));
alter policy "membres : partir tant qu'aucun défi n'est verrouillé" on public.group_members
  using (user_id = (select auth.uid()) and not exists (
    select 1 from public.challenges ch
    where ch.group_id = group_members.group_id and ch.locked_at is not null and ch.status = 'active'));

alter policy "preuves : les siennes et celles du groupe" on public.proofs
  using (user_id = (select auth.uid()) or public.can_see_challenge(challenge_id));
alter policy "dépôts : les siens" on public.deposits
  using (user_id = (select auth.uid()));
alter policy "grand livre : le sien" on public.token_ledger
  using (user_id = (select auth.uid()));
