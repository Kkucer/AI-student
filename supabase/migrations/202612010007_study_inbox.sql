create index study_group_notifications_unread on learning_private.study_group_notifications
  (recipient_id, created_at desc) where seen_at is null;

create function public.read_study_inbox(p_include_items boolean default true) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  unread bigint;
  items jsonb := '[]'::jsonb;
begin
  if uid is null then raise exception 'inbox access denied' using errcode = '42501'; end if;
  select count(*) into unread from learning_private.study_group_notifications where recipient_id = uid and seen_at is null;
  if p_include_items then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', n.id, 'group', n.group_id, 'groupName', g.name, 'kind', n.kind, 'reference', n.reference,
      'createdAt', n.created_at, 'seen', n.seen_at is not null
    ) order by n.seen_at is not null, n.created_at desc, n.id), '[]'::jsonb) into items
    from (
      select * from learning_private.study_group_notifications where recipient_id = uid
      order by seen_at is not null, created_at desc, id limit 25
    ) n join learning_private.study_groups g on g.id = n.group_id;
  end if;
  return jsonb_build_object('viewer', uid, 'unread', unread, 'items', items);
end;
$$;

revoke all on function public.read_study_inbox(boolean) from public, anon, authenticated;
grant execute on function public.read_study_inbox(boolean) to authenticated;

create function public.read_study_help_item(p_group uuid, p_help uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null or not exists (select 1 from learning_private.study_group_members where group_id = p_group and user_id = uid) then
    raise exception 'group access denied' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object('id', h.id, 'concept', h.concept_id, 'author', h.author_id,
      'question', h.question, 'accepted', h.accepted_id, 'createdAt', h.created_at,
      'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'author', n.author_id, 'text', n.note, 'createdAt', n.created_at)
        order by n.created_at) from learning_private.study_group_help_notes n where n.group_id = h.group_id and n.help_id = h.id), '[]'))
    from learning_private.study_group_help h where h.group_id = p_group and h.id = p_help
  );
end;
$$;

revoke all on function public.read_study_help_item(uuid, uuid) from public, anon, authenticated;
grant execute on function public.read_study_help_item(uuid, uuid) to authenticated;

create function public.read_study_duels(p_group uuid, p_focus uuid) returns jsonb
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
      order by (id = p_focus) desc nulls last, created_at desc, id limit 35) d
    left join learning_private.study_duel_turns a on a.duel_id = d.id and a.owner_id = uid
    left join learning_private.study_duel_turns b on b.duel_id = d.id and b.owner_id <> uid
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.read_study_duels(uuid, uuid) from public, anon, authenticated;
grant execute on function public.read_study_duels(uuid, uuid) to authenticated;

create or replace function public.read_study_duels(p_group uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select public.read_study_duels(p_group, null::uuid);
$$;
