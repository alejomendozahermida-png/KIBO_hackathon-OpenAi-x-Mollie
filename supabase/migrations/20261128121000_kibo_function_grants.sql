-- Les fonctions de déclencheur ne s'appellent jamais par l'API.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.add_group_creator() from public, anon, authenticated;

-- Les fonctions d'aide servent aux règles RLS et à l'app : réservées aux utilisateurs connectés.
-- Elles ne répondent que pour auth.uid().
revoke execute on function public.is_group_member(uuid) from public, anon;
revoke execute on function public.can_see_challenge(uuid) from public, anon;
revoke execute on function public.strava_connected() from public, anon;
grant execute on function public.is_group_member(uuid) to authenticated;
grant execute on function public.can_see_challenge(uuid) to authenticated;
grant execute on function public.strava_connected() to authenticated;
