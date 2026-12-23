-- Keep existing keys readable. A custom key is authenticated against the complete
-- target in the application and may only be reused for that exact target.
alter table learning_private.tutor_credentials
  add column target jsonb,
  drop constraint tutor_credentials_provider_check,
  drop constraint tutor_credentials_model_check,
  add constraint tutor_credentials_target_check check (
    (provider in ('openai','deepseek','anthropic') and target is null) or
    (provider = 'custom' and target is not null and jsonb_typeof(target) = 'object'
      and coalesce(target->>'protocol','') in ('chat','responses','messages')
      and coalesce(target->>'baseUrl','') like 'https://%'
      and char_length(coalesce(target->>'providerName','')) between 1 and 64)
  ),
  add constraint tutor_credentials_model_check check (
    char_length(model) between 1 and 160 and model !~ '[[:space:][:cntrl:]]'
  );

create or replace function public.read_tutor_credentials(p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('provider',provider,'model',model,'target',target,'encrypted_key',encrypted_key)
  from learning_private.tutor_credentials where owner_id = p_owner;
$$;

drop function public.write_tutor_credentials(uuid,text,text,text);
create function public.write_tutor_credentials(
  p_owner uuid, p_provider text, p_model text, p_encrypted_key text default null, p_target jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_encrypted_key is null then
    update learning_private.tutor_credentials set model=p_model, updated_at=now()
      where owner_id=p_owner and provider=p_provider and target is not distinct from p_target;
    if not found then return null; end if;
  else
    insert into learning_private.tutor_credentials (owner_id,provider,model,encrypted_key,target)
      values (p_owner,p_provider,p_model,p_encrypted_key,p_target)
      on conflict (owner_id) do update set provider=excluded.provider,model=excluded.model,
        encrypted_key=excluded.encrypted_key,target=excluded.target,updated_at=now();
  end if;
  return public.read_tutor_credentials(p_owner);
end;
$$;

revoke all on function public.write_tutor_credentials(uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.write_tutor_credentials(uuid,text,text,text,jsonb) to service_role;
