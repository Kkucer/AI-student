create schema if not exists extensions;
create extension if not exists vector with schema extensions;

alter table learning_private.study_group_notifications drop constraint study_group_notifications_kind_check;
alter table learning_private.study_group_notifications add constraint study_group_notifications_kind_check
  check (kind in ('review', 'ask', 'help-note', 'accept', 'duel-invite', 'duel-result'));

create table learning_private.study_duels (
  id uuid primary key,
  group_id uuid not null references learning_private.study_groups on delete cascade,
  challenger_id uuid not null,
  opponent_id uuid not null,
  lesson_id text not null check (lesson_id in ('work', 'kinetic-energy', 'kinetic-energy-theorem', 'mechanical-energy')),
  variant integer not null check (variant in (0, 1)),
  mode text not null check (mode in ('local', 'model')),
  status text not null default 'invited' check (status in ('invited', 'active', 'declined', 'finished')),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check (challenger_id <> opponent_id),
  foreign key (group_id, challenger_id) references learning_private.study_group_members(group_id, user_id) on delete cascade,
  foreign key (group_id, opponent_id) references learning_private.study_group_members(group_id, user_id) on delete cascade
);

create table learning_private.study_duel_turns (
  duel_id uuid references learning_private.study_duels on delete cascade,
  owner_id uuid references auth.users on delete cascade,
  snapshot jsonb,
  lease uuid,
  leased_until timestamptz,
  attempts integer not null default 0,
  last_failure timestamptz,
  result jsonb,
  submitted_at timestamptz not null default now(),
  primary key (duel_id, owner_id)
);

create table learning_private.study_duel_evidence (
  duel_id uuid,
  owner_id uuid,
  id uuid,
  chunk jsonb not null,
  embedding extensions.vector(128) not null,
  primary key (duel_id, owner_id, id),
  foreign key (duel_id, owner_id) references learning_private.study_duel_turns on delete cascade
);

create index study_duel_group_history on learning_private.study_duels(group_id, created_at desc);
alter table learning_private.study_duels enable row level security;
alter table learning_private.study_duel_turns enable row level security;
alter table learning_private.study_duel_evidence enable row level security;

create function public.read_study_duels(p_group uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null or not exists (select 1 from learning_private.study_group_members where group_id = p_group and user_id = uid) then
    raise exception 'duel access denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id, 'challenger', d.challenger_id, 'opponent', d.opponent_id, 'lesson', d.lesson_id,
      'variant', d.variant, 'mode', d.mode, 'status', d.status, 'createdAt', d.created_at,
      'turn', case when a.duel_id is null then 'empty' when a.result is not null then 'ready'
        when a.leased_until > now() then 'running' else 'queued' end,
      'otherReady', b.result is not null,
      'error', a.last_failure is not null and a.result is null and (a.leased_until is null or a.leased_until <= now()),
      'result', case when d.status = 'finished' then a.result else null end,
      'otherScore', case when d.status = 'finished' then b.result->'score' else null end) order by d.created_at desc)
    from (select * from learning_private.study_duels where group_id = p_group and uid in (challenger_id, opponent_id)
      order by created_at desc limit 35) d
    left join learning_private.study_duel_turns a on a.duel_id = d.id and a.owner_id = uid
    left join learning_private.study_duel_turns b on b.duel_id = d.id and b.owner_id <> uid
  ), '[]'::jsonb);
end;
$$;

create function public.create_study_duel(p_actor uuid, p_group uuid, p_opponent uuid, p_request uuid, p_lesson text, p_variant integer, p_mode text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  existing learning_private.study_duels%rowtype;
begin
  perform 1 from learning_private.study_groups where id = p_group for update;
  if p_actor is null or p_opponent is null or p_actor = p_opponent or
    (select count(*) from learning_private.study_group_members where group_id = p_group and user_id in (p_actor,p_opponent)) <> 2 then
    raise exception 'duel access denied' using errcode = '42501';
  end if;
  select * into existing from learning_private.study_duels where id = p_request;
  if found then
    if existing.group_id is distinct from p_group or existing.challenger_id is distinct from p_actor or
       existing.opponent_id is distinct from p_opponent or existing.lesson_id is distinct from p_lesson or existing.mode is distinct from p_mode then
      raise exception 'duel request changed' using errcode = '23505';
    end if;
    return;
  end if;
  if (select count(*) from learning_private.study_duels where group_id = p_group and p_actor in (challenger_id,opponent_id)
    and status in ('invited','active')) >= 12 then
    raise exception 'duel limit' using errcode = '54000';
  end if;
  insert into learning_private.study_duels(id,group_id,challenger_id,opponent_id,lesson_id,variant,mode)
    values(p_request,p_group,p_actor,p_opponent,p_lesson,p_variant,p_mode);
  insert into learning_private.study_group_notifications(group_id,recipient_id,kind,reference)
    values(p_group,p_opponent,'duel-invite',p_request::text);
end;
$$;

create function public.plan_study_duel_turn(p_duel uuid, p_action text, p_revision integer default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  duel learning_private.study_duels%rowtype;
  lesson_snapshot jsonb;
  workspace_revision integer;
begin
  select * into duel from learning_private.study_duels where id = p_duel for update;
  if uid is null or duel.id is null or uid not in (duel.challenger_id,duel.opponent_id) or not exists (
    select 1 from learning_private.study_group_members where group_id = duel.group_id and user_id = uid
  ) then raise exception 'duel access denied' using errcode = '42501'; end if;
  if p_action in ('accept','decline') then
    if uid <> duel.opponent_id then raise exception 'duel response denied' using errcode = '42501'; end if;
    if duel.status = 'invited' then
      update learning_private.study_duels set status = case when p_action = 'accept' then 'active' else 'declined' end where id = p_duel;
    elsif not ((p_action = 'accept' and duel.status in ('active','finished')) or (p_action = 'decline' and duel.status = 'declined')) then
      raise exception 'duel already decided' using errcode = '23505';
    end if;
  elsif p_action = 'submit' then
    if duel.status not in ('active','finished') then raise exception 'duel not active' using errcode = '23505'; end if;
    if not exists (select 1 from learning_private.study_duel_turns where duel_id = p_duel and owner_id = uid) then
      select ((parts->>'feynman-workbench.v1')::jsonb->'sessions')->duel.lesson_id, revision into lesson_snapshot, workspace_revision
        from learning_private.workspaces where owner_id = uid;
      if p_revision is distinct from coalesce(workspace_revision,0) then
        raise exception 'workspace changed; sync before submit' using errcode = '40001';
      end if;
      insert into learning_private.study_duel_turns(duel_id,owner_id,snapshot) values (p_duel,uid,coalesce(lesson_snapshot,'{}'));
    end if;
  else raise exception 'invalid duel action' using errcode = '22023';
  end if;
  return duel.group_id;
end;
$$;

create function public.claim_study_duel_turn(p_duel uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  token uuid := gen_random_uuid();
  source jsonb;
begin
  update learning_private.study_duel_turns set lease = token, leased_until = now() + interval '55 seconds', attempts = attempts + 1
    where duel_id = p_duel and owner_id = p_actor and result is null and (leased_until is null or leased_until <= now())
    and (last_failure is null or last_failure <= now() - interval '5 seconds')
    returning snapshot into source;
  if not found then return null; end if;
  return (select jsonb_build_object('lease',token,'snapshot',source,'lesson',lesson_id,'mode',mode,'variant',variant)
    from learning_private.study_duels where id = p_duel);
end;
$$;

create function public.rank_study_duel_evidence(p_duel uuid, p_actor uuid, p_lease uuid, p_chunks jsonb, p_query text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from learning_private.study_duel_turns where duel_id = p_duel and owner_id = p_actor
    and lease = p_lease and leased_until > now() and result is null for update;
  if not found then raise exception 'duel lease expired' using errcode = '42501'; end if;
  if jsonb_typeof(p_chunks) is distinct from 'array' or jsonb_array_length(p_chunks) > 45 or octet_length(p_chunks::text) > 200000 then
    raise exception 'invalid arena chunks' using errcode = '22023';
  end if;
  delete from learning_private.study_duel_evidence where duel_id = p_duel and owner_id = p_actor;
  insert into learning_private.study_duel_evidence(duel_id,owner_id,id,chunk,embedding)
    select p_duel,p_actor,(item->>'id')::uuid,item-'embedding',(item->>'embedding')::extensions.vector(128)
    from jsonb_array_elements(p_chunks) as item on conflict do nothing;
  return coalesce((select jsonb_agg(e.chunk order by e.distance,e.id) from (
    select id,chunk,embedding operator(extensions.<=>) p_query::extensions.vector(128) as distance
    from learning_private.study_duel_evidence where duel_id = p_duel and owner_id = p_actor
    order by distance,id limit 18
  ) e), '[]'::jsonb);
end;
$$;

create function public.finish_study_duel_turn(p_duel uuid, p_actor uuid, p_lease uuid, p_result jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  duel learning_private.study_duels%rowtype;
begin
  select * into duel from learning_private.study_duels where id = p_duel for update;
  if duel.id is null or duel.status <> 'active' then return; end if;
  if p_result is not null and (jsonb_typeof(p_result) is distinct from 'object' or octet_length(p_result::text) > 14000
    or jsonb_typeof(p_result->'score') is distinct from 'number' or (p_result->>'score')::integer not between 0 and 100) then
    raise exception 'invalid score' using errcode = '22023';
  end if;
  update learning_private.study_duel_turns set result = p_result, lease = null, leased_until = null,
    last_failure = case when p_result is null then now() else null end,
    snapshot = case when p_result is null then snapshot else null end
    where duel_id = p_duel and owner_id = p_actor and lease = p_lease and leased_until > now() and result is null;
  if not found or p_result is null then return; end if;
  delete from learning_private.study_duel_evidence where duel_id = p_duel and owner_id = p_actor;
  if (select count(*) from learning_private.study_duel_turns where duel_id = p_duel and result is not null) = 2 then
    update learning_private.study_duels set status = 'finished', finished_at = now() where id = p_duel;
    insert into learning_private.study_group_notifications(group_id,recipient_id,kind,reference)
      values(duel.group_id,duel.challenger_id,'duel-result',p_duel::text),
            (duel.group_id,duel.opponent_id,'duel-result',p_duel::text);
  end if;
end;
$$;

create function public.list_study_duel_retries() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('duel',t.duel_id,'owner',t.owner_id)), '[]'::jsonb)
  from (select duel_id,owner_id from learning_private.study_duel_turns where result is null and attempts < 8 and
    (leased_until is null or leased_until <= now()) and (last_failure is null or last_failure <= now() - interval '30 seconds')
    order by submitted_at limit 6) t;
$$;

revoke all on function public.read_study_duels(uuid) from public, anon, authenticated;
revoke all on function public.plan_study_duel_turn(uuid,text,integer) from public, anon, authenticated;
revoke all on function public.create_study_duel(uuid,uuid,uuid,uuid,text,integer,text) from public, anon, authenticated;
revoke all on function public.claim_study_duel_turn(uuid,uuid) from public, anon, authenticated;
revoke all on function public.rank_study_duel_evidence(uuid,uuid,uuid,jsonb,text) from public, anon, authenticated;
revoke all on function public.finish_study_duel_turn(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
revoke all on function public.list_study_duel_retries() from public, anon, authenticated;
grant execute on function public.read_study_duels(uuid) to authenticated;
grant execute on function public.plan_study_duel_turn(uuid,text,integer) to authenticated;
grant execute on function public.create_study_duel(uuid,uuid,uuid,uuid,text,integer,text) to service_role;
grant execute on function public.claim_study_duel_turn(uuid,uuid) to service_role;
grant execute on function public.rank_study_duel_evidence(uuid,uuid,uuid,jsonb,text) to service_role;
grant execute on function public.finish_study_duel_turn(uuid,uuid,uuid,jsonb) to service_role;
grant execute on function public.list_study_duel_retries() to service_role;
