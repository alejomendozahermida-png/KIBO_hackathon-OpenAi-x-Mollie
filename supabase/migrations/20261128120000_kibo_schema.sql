-- KIBO : schéma (KIBO.md §7) + ajouts pour les sources Strava/Santé, la mise bloquée et Strava OAuth.
-- Écritures sensibles (défis, preuves, votes, grand livre, dépôts) : uniquement par les Edge Functions (service role).

create extension if not exists pgcrypto;

-- ---------- Tables ----------
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username text unique not null,
  created_at timestamptz not null default now()
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 40),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid references public.groups(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table public.challenges (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('solo', 'group')),
  owner_id uuid not null references public.profiles(id),
  group_id uuid references public.groups(id),
  title text not null check (char_length(title) between 2 and 60),
  proof_source text not null default 'photo' check (proof_source in ('photo', 'strava', 'health')),
  proof_rule text not null,
  target_value numeric,
  unit text,
  stake_cents integer not null check (stake_cents > 0),
  start_date date not null,
  end_date date not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'success', 'failed', 'settled')),
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  check ((mode = 'group') = (group_id is not null)),
  check (end_date >= start_date)
);

create table public.challenge_participants (
  challenge_id uuid references public.challenges(id) on delete cascade,
  user_id uuid references public.profiles(id),
  stake_cents integer not null check (stake_cents > 0),
  outcome text not null default 'active' check (outcome in ('active', 'succeeded', 'failed')),
  joined_at timestamptz not null default now(),
  primary key (challenge_id, user_id)
);

create table public.proofs (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  day date not null,
  source text not null default 'photo' check (source in ('photo', 'strava', 'health')),
  storage_path text,                 -- {user_id}/{challenge_id}/{day}.jpg ; vide pour Strava
  value numeric,                     -- km, pas, heures lus
  ai_verdict jsonb,
  ai_confidence numeric(3,2),
  status text not null default 'pending' check (status in ('pending', 'valid', 'rejected', 'to_review')),
  taken_at timestamptz not null default now(),
  unique (challenge_id, user_id, day)
);

create table public.proof_votes (
  proof_id uuid references public.proofs(id) on delete cascade,
  voter_id uuid references public.profiles(id),
  approve boolean not null,
  created_at timestamptz not null default now(),
  primary key (proof_id, voter_id)
);

create table public.deposits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  mollie_payment_id text unique not null,
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'open' check (status in ('open', 'paid', 'failed', 'expired', 'refunded')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

-- Grand livre : le solde est la somme des lignes confirmées. « stake » est négatif.
create table public.token_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('deposit_credit', 'stake', 'stake_refund', 'reward', 'pot_share')),
  amount_kibo numeric(18, 6) not null,
  challenge_id uuid references public.challenges(id),
  deposit_id uuid references public.deposits(id),
  chain_tx_hash text,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'failed')),
  created_at timestamptz not null default now()
);
create unique index token_ledger_one_credit_per_deposit on public.token_ledger (deposit_id) where kind = 'deposit_credit';

create table public.strava_connections (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  athlete_id bigint unique,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create index on public.group_members (user_id);
create index on public.challenges (group_id);
create index on public.challenges (status, end_date);
create index on public.challenge_participants (user_id);
create index on public.proofs (challenge_id, day);
create index on public.token_ledger (user_id, status);
create index on public.deposits (user_id);

-- ---------- Vue Wallet ----------
create view public.wallet_summary with (security_invoker = true) as
select
  p.id as user_id,
  coalesce((select sum(amount_kibo) from public.token_ledger l where l.user_id = p.id and l.status = 'confirmed'), 0) as balance_kibo,
  coalesce((select sum(amount_cents) from public.deposits d where d.user_id = p.id and d.status = 'paid'), 0) as total_deposited_cents
from public.profiles p;

-- ---------- Fonctions d'aide (security definer : évitent la récursion des règles RLS) ----------
create function public.is_group_member(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = g and user_id = auth.uid());
$$;

create function public.can_see_challenge(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from challenges ch
    where ch.id = c
      and (ch.owner_id = auth.uid()
        or (ch.group_id is not null and exists (select 1 from group_members m where m.group_id = ch.group_id and m.user_id = auth.uid()))
        or exists (select 1 from challenge_participants cp where cp.challenge_id = ch.id and cp.user_id = auth.uid()))
  );
$$;

create function public.strava_connected() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from strava_connections where user_id = auth.uid());
$$;

-- Profil créé à l'inscription
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, username)
  values (new.id, coalesce(nullif(new.raw_user_meta_data->>'username', ''), split_part(coalesce(new.email, 'kibo'), '@', 1)) || '-' || substr(new.id::text, 1, 4))
  on conflict (id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Le créateur d'un groupe en est membre
create function public.add_group_creator() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into group_members (group_id, user_id) values (new.id, new.created_by) on conflict do nothing;
  return new;
end;
$$;
create trigger on_group_created after insert on public.groups for each row execute function public.add_group_creator();

-- ---------- RLS ----------
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.challenges enable row level security;
alter table public.challenge_participants enable row level security;
alter table public.proofs enable row level security;
alter table public.proof_votes enable row level security;
alter table public.deposits enable row level security;
alter table public.token_ledger enable row level security;
alter table public.strava_connections enable row level security;  -- aucune règle : serveur seulement

create policy "profil : le sien et ceux de ses groupes" on public.profiles for select to authenticated
  using (id = auth.uid() or exists (
    select 1 from public.group_members a join public.group_members b on a.group_id = b.group_id
    where a.user_id = auth.uid() and b.user_id = profiles.id));
create policy "profil : modifier le sien" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy "groupe : visible par ses membres" on public.groups for select to authenticated
  using (created_by = auth.uid() or public.is_group_member(id));
create policy "groupe : création" on public.groups for insert to authenticated
  with check (created_by = auth.uid());

create policy "membres : visibles dans ses groupes" on public.group_members for select to authenticated
  using (public.is_group_member(group_id));
create policy "membres : rejoindre soi-même" on public.group_members for insert to authenticated
  with check (user_id = auth.uid());
create policy "membres : partir tant qu'aucun défi n'est verrouillé" on public.group_members for delete to authenticated
  using (user_id = auth.uid() and not exists (
    select 1 from public.challenges ch
    where ch.group_id = group_members.group_id and ch.locked_at is not null and ch.status = 'active'));

create policy "défis : visibles par le créateur et le groupe" on public.challenges for select to authenticated
  using (public.can_see_challenge(id));
create policy "participants : visibles avec le défi" on public.challenge_participants for select to authenticated
  using (public.can_see_challenge(challenge_id));
create policy "preuves : les siennes et celles du groupe" on public.proofs for select to authenticated
  using (user_id = auth.uid() or public.can_see_challenge(challenge_id));
create policy "votes : visibles avec la preuve" on public.proof_votes for select to authenticated
  using (exists (select 1 from public.proofs p where p.id = proof_id and public.can_see_challenge(p.challenge_id)));
create policy "dépôts : les siens" on public.deposits for select to authenticated
  using (user_id = auth.uid());
create policy "grand livre : le sien" on public.token_ledger for select to authenticated
  using (user_id = auth.uid());

-- ---------- Photos : bucket privé « proofs », chemin {user_id}/{challenge_id}/{jour}.jpg ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proofs', 'proofs', false, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "photos : déposer dans son dossier" on storage.objects for insert to authenticated
  with check (bucket_id = 'proofs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "photos : remplacer dans son dossier" on storage.objects for update to authenticated
  using (bucket_id = 'proofs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "photos : voir les siennes et celles du groupe" on storage.objects for select to authenticated
  using (bucket_id = 'proofs' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from public.proofs p where p.storage_path = objects.name and public.can_see_challenge(p.challenge_id))));
