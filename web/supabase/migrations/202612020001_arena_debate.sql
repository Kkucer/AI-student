-- 擂台结算后，双方都能看到对方 AI 在论证中引用的原话（只含评分点和引文，不含步骤、对话或笔记全文）。
-- 只重写读取函数，新增 otherCitations 字段；表结构、权限和其他字段保持不变。
-- 交卷前的确认框已改为明确告知这一点（components/study-arena.tsx）。
create or replace function public.read_study_duels(p_group uuid, p_focus uuid) returns jsonb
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
      'otherScore', case when d.status = 'finished' then b.result->'score' else null end,
      'otherCitations', case when d.status = 'finished' and jsonb_typeof(b.result->'citations') = 'array' then (
        select coalesce(jsonb_agg(jsonb_build_object('criterion', c->>'criterion', 'quote', c->>'quote')), '[]'::jsonb)
        from jsonb_array_elements(b.result->'citations') c
      ) else null end) order by d.created_at desc)
    from (select * from learning_private.study_duels where group_id = p_group and uid in (challenger_id, opponent_id)
      order by (id = p_focus) desc nulls last, created_at desc, id limit 35) d
    left join learning_private.study_duel_turns a on a.duel_id = d.id and a.owner_id = uid
    left join learning_private.study_duel_turns b on b.duel_id = d.id and b.owner_id <> uid
  ), '[]'::jsonb);
end;
$$;
