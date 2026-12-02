create table learning_private.github_credentials (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  repository_id bigint not null check (repository_id > 0),
  profile jsonb not null check (jsonb_typeof(profile) = 'object'),
  encrypted_token text not null check (char_length(encrypted_token) between 50 and 400),
  updated_at timestamptz not null default now()
);

alter table learning_private.github_credentials enable row level security;
revoke all on learning_private.github_credentials from public, anon, authenticated;

create function public.read_github_credentials(p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('profile', profile, 'repository_id', repository_id, 'encrypted_token', encrypted_token)
  from learning_private.github_credentials where owner_id = p_owner;
$$;

create function public.write_github_credentials(
  p_owner uuid, p_profile jsonb, p_repository_id bigint, p_encrypted_token text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_owner is null or p_repository_id is null or p_repository_id <= 0 or
     p_encrypted_token is null or char_length(p_encrypted_token) not between 50 and 400 or
     jsonb_typeof(p_profile) is distinct from 'object' or octet_length(p_profile::text) > 4096 or
     jsonb_typeof(p_profile->'repository') is distinct from 'string' or
     jsonb_typeof(p_profile->'branch') is distinct from 'string' or
     jsonb_typeof(p_profile->'codeDirectory') is distinct from 'string' or
     jsonb_typeof(p_profile->'notesDirectory') is distinct from 'string' or
     jsonb_typeof(p_profile->'allowWrite') is distinct from 'boolean' or
     p_profile - array['repository', 'branch', 'codeDirectory', 'notesDirectory', 'allowWrite'] <> '{}'::jsonb then
    raise exception 'invalid GitHub credentials' using errcode = '22023';
  end if;
  insert into learning_private.github_credentials (owner_id, repository_id, profile, encrypted_token)
  values (p_owner, p_repository_id, p_profile, p_encrypted_token)
  on conflict (owner_id) do update set repository_id = excluded.repository_id, profile = excluded.profile,
    encrypted_token = excluded.encrypted_token, updated_at = now();
end;
$$;

create function public.delete_github_credentials(p_owner uuid) returns void
language sql security definer set search_path = '' as $$
  delete from learning_private.github_credentials where owner_id = p_owner;
$$;

revoke all on function public.read_github_credentials(uuid) from public, anon, authenticated;
revoke all on function public.write_github_credentials(uuid, jsonb, bigint, text) from public, anon, authenticated;
revoke all on function public.delete_github_credentials(uuid) from public, anon, authenticated;
grant execute on function public.read_github_credentials(uuid) to service_role;
grant execute on function public.write_github_credentials(uuid, jsonb, bigint, text) to service_role;
grant execute on function public.delete_github_credentials(uuid) to service_role;
