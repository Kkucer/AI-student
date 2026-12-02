create schema if not exists learning_private;
revoke all on schema learning_private from public, anon, authenticated;

create table learning_private.workspaces (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision integer not null default 0 check (revision >= 0),
  parts jsonb not null default '{}'::jsonb check (jsonb_typeof(parts) = 'object'),
  updated_at timestamptz not null default now()
);
create table learning_private.workspace_writes (
  owner_id uuid not null references learning_private.workspaces(owner_id) on delete cascade,
  request_id uuid not null,
  body_hash bytea not null,
  revision integer not null,
  primary key (owner_id, request_id)
);
create table learning_private.guest_imports (
  owner_id uuid not null references learning_private.workspaces(owner_id) on delete cascade,
  source_hash text not null,
  primary key (owner_id, source_hash)
);

alter table learning_private.workspaces enable row level security;
alter table learning_private.workspace_writes enable row level security;
alter table learning_private.guest_imports enable row level security;

create table public.course_lessons (
  id text primary key,
  chapter text not null,
  title text not null,
  summary text not null
);
alter table public.course_lessons enable row level security;
create policy course_lessons_read on public.course_lessons for select using (true);
revoke all on public.course_lessons from public, anon, authenticated;
grant select on public.course_lessons to anon, authenticated;

create table learning_private.assessment_points (
  lesson_id text not null references public.course_lessons(id) on delete cascade,
  id text not null,
  criteria text not null,
  primary key (lesson_id, id)
);
create table learning_private.lesson_materials (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  source text not null
);
create table learning_private.shared_resources (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null
);
alter table learning_private.assessment_points enable row level security;
alter table learning_private.lesson_materials enable row level security;
alter table learning_private.shared_resources enable row level security;

create function public.read_learning_workspace(p_expected_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  current_workspace learning_private.workspaces%rowtype;
begin
  if uid is null or uid is distinct from p_expected_user then
    raise exception 'workspace access denied' using errcode = '42501';
  end if;
  select * into current_workspace from learning_private.workspaces where owner_id = uid;
  return jsonb_build_object('revision', coalesce(current_workspace.revision, 0), 'parts', coalesce(current_workspace.parts, '{}'::jsonb));
end;
$$;

create function public.write_learning_workspace(
  p_expected_user uuid, p_base_revision integer, p_request_id uuid, p_parts jsonb, p_import_hash text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  current_workspace learning_private.workspaces%rowtype;
  past_write learning_private.workspace_writes%rowtype;
  request_hash bytea;
  next_revision integer;
begin
  if uid is null or uid is distinct from p_expected_user then
    raise exception 'workspace access denied' using errcode = '42501';
  end if;
  if p_request_id is null or p_base_revision is null or p_base_revision < 0 or
    jsonb_typeof(p_parts) is distinct from 'object' or octet_length(p_parts::text) > 2097152 or
    (p_import_hash is not null and p_import_hash !~ '^[0-9a-f]{64}$') or
    exists (select 1 from jsonb_each(p_parts) part where jsonb_typeof(part.value) <> 'string' or part.key not in (
      'feynman-workbench.v1', 'feynman.diagnostics.v1', 'feynman-concept-reviews.v1',
      'feynman-notes.v1:work', 'feynman-notes.v1:kinetic-energy', 'feynman-notes.v1:kinetic-energy-theorem', 'feynman-notes.v1:mechanical-energy'
    )) then
    raise exception 'invalid workspace write' using errcode = '22023';
  end if;
  request_hash := sha256(convert_to(jsonb_build_array(p_base_revision, p_parts, p_import_hash)::text, 'UTF8'));
  insert into learning_private.workspaces (owner_id) values (uid) on conflict do nothing;
  select * into strict current_workspace from learning_private.workspaces where owner_id = uid for update;
  select * into past_write from learning_private.workspace_writes where owner_id = uid and request_id = p_request_id;
  if found then
    if past_write.body_hash is distinct from request_hash then
      raise exception 'request ID reused with different content' using errcode = '22023';
    end if;
    return jsonb_build_object('kind', 'replay', 'writtenRevision', past_write.revision, 'revision', current_workspace.revision, 'parts', current_workspace.parts);
  end if;
  if p_import_hash is not null and exists (
    select 1 from learning_private.guest_imports where owner_id = uid and source_hash = p_import_hash
  ) then
    return jsonb_build_object('kind', 'duplicate-import', 'revision', current_workspace.revision, 'parts', current_workspace.parts);
  end if;
  if current_workspace.revision <> p_base_revision then
    return jsonb_build_object('kind', 'conflict', 'revision', current_workspace.revision, 'parts', current_workspace.parts);
  end if;
  next_revision := current_workspace.revision + 1;
  update learning_private.workspaces set parts = p_parts, revision = next_revision, updated_at = now() where owner_id = uid;
  insert into learning_private.workspace_writes values (uid, p_request_id, request_hash, next_revision);
  if p_import_hash is not null then
    insert into learning_private.guest_imports values (uid, p_import_hash);
  end if;
  return jsonb_build_object('kind', 'saved', 'writtenRevision', next_revision, 'revision', next_revision, 'parts', p_parts);
end;
$$;

revoke all on function public.read_learning_workspace(uuid) from public, anon, authenticated;
revoke all on function public.write_learning_workspace(uuid, integer, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.read_learning_workspace(uuid) to authenticated;
grant execute on function public.write_learning_workspace(uuid, integer, uuid, jsonb, text) to authenticated;
