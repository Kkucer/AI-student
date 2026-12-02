-- Allow the scoped catalog of published concept summaries. Source files and draft criteria stay on the originating device.
create or replace function public.write_learning_workspace(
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
      'feynman-workbench.v1', 'feynman.diagnostics.v1', 'feynman-concept-reviews.v1', 'feynman-materials.v1',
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

