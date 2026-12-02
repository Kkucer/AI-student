create table learning_private.tutor_credentials (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  provider text not null check (provider in ('openai', 'deepseek', 'anthropic')),
  model text not null check (model ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$'),
  encrypted_key text not null check (
    char_length(encrypted_key) between 54 and 1409 and encrypted_key ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$'
  ),
  updated_at timestamptz not null default now()
);
alter table learning_private.tutor_credentials enable row level security;
revoke all on learning_private.tutor_credentials from public, anon, authenticated;

create function public.read_tutor_credentials(p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('provider', provider, 'model', model, 'encrypted_key', encrypted_key)
  from learning_private.tutor_credentials where owner_id = p_owner;
$$;

create function public.write_tutor_credentials(
  p_owner uuid, p_provider text, p_model text, p_encrypted_key text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  credential learning_private.tutor_credentials%rowtype;
begin
  if p_owner is null or p_provider is null or p_model is null or
    p_provider not in ('openai', 'deepseek', 'anthropic') or p_model !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$' then
    raise exception 'invalid tutor credentials' using errcode = '22023';
  end if;

  if p_encrypted_key is null then
    update learning_private.tutor_credentials set model = p_model, updated_at = now()
      where owner_id = p_owner and provider = p_provider returning * into credential;
    if not found then return null; end if;
  else
    insert into learning_private.tutor_credentials (owner_id, provider, model, encrypted_key)
      values (p_owner, p_provider, p_model, p_encrypted_key)
      on conflict (owner_id) do update set provider = excluded.provider, model = excluded.model,
        encrypted_key = excluded.encrypted_key, updated_at = now()
      returning * into credential;
  end if;
  return jsonb_build_object('provider', credential.provider, 'model', credential.model, 'encrypted_key', credential.encrypted_key);
end;
$$;

create function public.delete_tutor_credentials(p_owner uuid) returns void
language sql security definer set search_path = '' as $$
  delete from learning_private.tutor_credentials where owner_id = p_owner;
$$;

revoke all on function public.read_tutor_credentials(uuid) from public, anon, authenticated;
revoke all on function public.write_tutor_credentials(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.delete_tutor_credentials(uuid) from public, anon, authenticated;
grant execute on function public.read_tutor_credentials(uuid) to service_role;
grant execute on function public.write_tutor_credentials(uuid, text, text, text) to service_role;
grant execute on function public.delete_tutor_credentials(uuid) to service_role;

