create table learning_private.study_groups (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 60),
  invite_key uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create table learning_private.study_group_members (
  group_id uuid references learning_private.study_groups(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 2 and 28),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index study_group_members_user on learning_private.study_group_members(user_id, group_id);
create table learning_private.study_group_claims (
  group_id uuid references learning_private.study_groups(id) on delete cascade,
  concept_id text,
  author_id uuid not null,
  explanation text check (explanation is null or char_length(explanation) between 8 and 5000),
  revision integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (group_id, concept_id),
  foreign key (group_id, author_id) references learning_private.study_group_members(group_id, user_id) on delete cascade
);
create table learning_private.study_group_reviews (
  group_id uuid,
  concept_id text,
  review_id uuid default gen_random_uuid(),
  reviewer_id uuid not null,
  revision integer not null,
  verdict text not null check (verdict in ('clear', 'gap')),
  feedback text not null check (char_length(feedback) between 8 and 2000),
  created_at timestamptz not null default now(),
  primary key (group_id, review_id),
  unique (group_id, concept_id, reviewer_id, revision),
  foreign key (group_id, concept_id) references learning_private.study_group_claims on delete cascade,
  foreign key (group_id, reviewer_id) references learning_private.study_group_members(group_id, user_id) on delete cascade
);
create table learning_private.study_group_explanations (
  group_id uuid,
  concept_id text,
  revision integer,
  explanation text not null,
  created_at timestamptz not null default now(),
  primary key (group_id, concept_id, revision),
  foreign key (group_id, concept_id) references learning_private.study_group_claims on delete cascade
);
create table learning_private.study_group_help (
  group_id uuid,
  id uuid default gen_random_uuid(),
  author_id uuid not null,
  concept_id text not null,
  question text not null check (char_length(question) between 8 and 2000),
  accepted_id uuid,
  created_at timestamptz not null default now(),
  primary key (group_id, id),
  foreign key (group_id, author_id) references learning_private.study_group_members(group_id, user_id) on delete cascade
);
create table learning_private.study_group_help_notes (
  group_id uuid,
  help_id uuid,
  id uuid default gen_random_uuid(),
  author_id uuid not null,
  note text not null check (char_length(note) between 8 and 5000),
  created_at timestamptz not null default now(),
  primary key (group_id, help_id, id),
  foreign key (group_id, help_id) references learning_private.study_group_help(group_id, id) on delete cascade,
  foreign key (group_id, author_id) references learning_private.study_group_members(group_id, user_id) on delete cascade
);
create table learning_private.study_group_rewards (
  group_id uuid,
  help_id uuid,
  recipient_id uuid not null,
  points integer not null check (points > 0),
  created_at timestamptz not null default now(),
  primary key (group_id, help_id),
  foreign key (group_id, help_id) references learning_private.study_group_help(group_id, id) on delete cascade,
  foreign key (group_id, recipient_id) references learning_private.study_group_members(group_id, user_id) on delete cascade
);
create table learning_private.study_group_writes (
  owner_id uuid references auth.users(id) on delete cascade,
  request_id uuid,
  request_hash bytea not null,
  group_id uuid not null references learning_private.study_groups on delete cascade,
  primary key (owner_id, request_id)
);
create table learning_private.study_group_notifications (
  group_id uuid,
  recipient_id uuid,
  id uuid default gen_random_uuid(),
  kind text not null check (kind in ('review', 'ask', 'help-note', 'accept')),
  reference text not null,
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  primary key (group_id, recipient_id, id),
  foreign key (group_id, recipient_id) references learning_private.study_group_members(group_id, user_id) on delete cascade
);
create index study_group_notifications_recent on learning_private.study_group_notifications(group_id, recipient_id, created_at desc);

alter table learning_private.study_groups enable row level security;
alter table learning_private.study_group_members enable row level security;
alter table learning_private.study_group_claims enable row level security;
alter table learning_private.study_group_reviews enable row level security;
alter table learning_private.study_group_explanations enable row level security;
alter table learning_private.study_group_help enable row level security;
alter table learning_private.study_group_help_notes enable row level security;
alter table learning_private.study_group_rewards enable row level security;
alter table learning_private.study_group_writes enable row level security;
alter table learning_private.study_group_notifications enable row level security;

create function public.read_study_groups(p_group uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  items jsonb;
  detail jsonb;
begin
  if uid is null then raise exception 'group access denied' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'owner', g.owner_id = uid) order by m.joined_at), '[]') into items
    from learning_private.study_groups g join learning_private.study_group_members m on m.group_id = g.id where m.user_id = uid;
  if p_group is not null then
    if not exists (select 1 from learning_private.study_group_members where group_id = p_group and user_id = uid) then
      raise exception 'group access denied' using errcode = '42501';
    end if;
    select jsonb_build_object(
      'id', g.id, 'name', g.name, 'viewer', uid, 'invite', case when g.owner_id = uid then g.invite_key else null end,
      'members', (select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', m.nickname, 'owner', m.user_id = g.owner_id, 'points',
        coalesce((select sum(points) from learning_private.study_group_rewards where group_id = p_group and recipient_id = m.user_id),0))
        order by m.joined_at) from learning_private.study_group_members m where m.group_id = p_group),
      'notifications', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind,
        'reference', n.reference, 'createdAt', n.created_at, 'seen', n.seen_at is not null) order by n.created_at desc)
        from (select * from learning_private.study_group_notifications where group_id = p_group and recipient_id = uid
        order by created_at desc limit 25) n), '[]'),
      'claims', coalesce((select jsonb_agg(jsonb_build_object('concept', c.concept_id, 'author', c.author_id,
        'explanation', c.explanation, 'revision', c.revision, 'updatedAt', c.updated_at,
        'reviews', coalesce((select jsonb_agg(jsonb_build_object('id', r.review_id, 'author', r.reviewer_id, 'revision', r.revision,
          'verdict', r.verdict, 'text', r.feedback, 'createdAt', r.created_at, 'source', e.explanation) order by r.created_at desc)
          from learning_private.study_group_reviews r join learning_private.study_group_explanations e
          on e.group_id = r.group_id and e.concept_id = r.concept_id and e.revision = r.revision
          where r.group_id = c.group_id and r.concept_id = c.concept_id), '[]')))
        from learning_private.study_group_claims c where c.group_id = p_group), '[]'),
      'help', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'concept', h.concept_id, 'author', h.author_id,
        'question', h.question, 'accepted', h.accepted_id, 'createdAt', h.created_at,
        'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'author', n.author_id, 'text', n.note, 'createdAt', n.created_at)
          order by n.created_at) from learning_private.study_group_help_notes n where n.group_id = p_group and n.help_id = h.id), '[]'))
        order by h.created_at desc) from (select * from learning_private.study_group_help where group_id = p_group order by created_at desc limit 40) h), '[]')
      ) into detail from learning_private.study_groups g where g.id = p_group;
  end if;
  return jsonb_build_object('groups', items, 'group', detail);
end;
$$;

create function public.write_study_group(p_group uuid, p_request uuid, p_action text, p_input jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  group_key uuid := p_group;
  entry uuid;
  target uuid;
  digest bytea;
  previous learning_private.study_group_writes%rowtype;
  body text := btrim(p_input->>'text');
  concept text := p_input->>'concept';
  nickname text := btrim(p_input->>'nickname');
  target_revision integer;
  owner uuid;
begin
  if uid is null then raise exception 'group access denied' using errcode = '42501'; end if;
  if p_request is null or p_action is null or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text) > 24000 then
    raise exception 'invalid input' using errcode = '22023';
  end if;
  digest := sha256(convert_to(jsonb_build_array(p_group,p_action,p_input)::text, 'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended(uid::text || p_request::text, 0));
  select * into previous from learning_private.study_group_writes where owner_id = uid and request_id = p_request;
  if found then
    if previous.request_hash <> digest then raise exception 'request differs' using errcode = '23505'; end if;
    return previous.group_id;
  end if;
  if p_action in ('create','join') and (nickname is null or char_length(nickname) not between 2 and 28) then
    raise exception 'invalid nickname' using errcode = '22023';
  end if;
  if p_action = 'create' then
    if char_length(btrim(p_input->>'name')) not between 2 and 60 or p_input->>'name' is null then
      raise exception 'invalid name' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(uid::text, 1));
    if (select count(*) from learning_private.study_groups where owner_id = uid) >= 12 then
      raise exception 'group limit' using errcode = '54000';
    end if;
    insert into learning_private.study_groups(owner_id,name) values(uid,btrim(p_input->>'name')) returning id into group_key;
    insert into learning_private.study_group_members(group_id,user_id,nickname) values(group_key,uid,nickname);
  elsif p_action = 'join' then
    select id into group_key from learning_private.study_groups where invite_key = (p_input->>'invite')::uuid for update;
    if group_key is null then raise exception 'invalid invitation' using errcode = '42501'; end if;
    if (select count(*) from learning_private.study_group_members where group_id = group_key) >= 30 and
      not exists (select 1 from learning_private.study_group_members where group_id = group_key and user_id = uid) then
      raise exception 'group member limit' using errcode = '54000';
    end if;
    insert into learning_private.study_group_members(group_id,user_id,nickname) values(group_key,uid,nickname) on conflict do nothing;
  else
    if not exists (select 1 from learning_private.study_group_members where group_id = group_key and user_id = uid) then
      raise exception 'group access denied' using errcode = '42501';
    end if;
    select owner_id into owner from learning_private.study_groups where id = group_key for update;
    if owner is null then raise exception 'group access denied' using errcode = '42501'; end if;
    if p_action in ('claim','release','explain','review','ask') and (concept is null or concept not in
      ('force','work','kinetic-energy','kinetic-energy-theorem','mechanical-energy','potential','substitution','integration','chain-rule','definite-integral')) then
      raise exception 'invalid concept' using errcode = '22023';
    end if;
    if p_action = 'rotate' then
      if owner <> uid then raise exception 'owner required' using errcode = '42501'; end if;
      update learning_private.study_groups set invite_key = gen_random_uuid() where id = group_key;
    elsif p_action = 'claim' then
      insert into learning_private.study_group_claims(group_id,concept_id,author_id) values(group_key,concept,uid)
        on conflict do nothing;
      if not exists (select 1 from learning_private.study_group_claims where group_id = group_key and concept_id = concept and author_id = uid) then
        raise exception 'already claimed' using errcode = '23505';
      end if;
    elsif p_action = 'release' then
      delete from learning_private.study_group_claims where group_id = group_key and concept_id = concept and author_id = uid and explanation is null;
      if not found then raise exception 'cannot release' using errcode = '23505'; end if;
    elsif p_action = 'explain' then
      if body is null or char_length(body) not between 8 and 5000 then raise exception 'invalid explanation' using errcode = '22023'; end if;
      update learning_private.study_group_claims c set explanation = body, revision = c.revision + 1, updated_at = now()
        where c.group_id = group_key and c.concept_id = concept and c.author_id = uid and c.revision = (p_input->>'revision')::integer
        returning c.revision into target_revision;
      if not found then raise exception 'changed version' using errcode = '23505'; end if;
      insert into learning_private.study_group_explanations(group_id,concept_id,revision,explanation) values(group_key,concept,target_revision,body);
    elsif p_action = 'review' then
      target_revision := (p_input->>'revision')::integer;
      if not exists (select 1 from learning_private.study_group_claims c where c.group_id = group_key and c.concept_id = concept
          and c.author_id <> uid and c.explanation is not null and c.revision = target_revision) then
        raise exception 'changed version or own explanation' using errcode = '23505';
      end if;
      insert into learning_private.study_group_reviews(group_id,concept_id,reviewer_id,revision,verdict,feedback)
        values(group_key,concept,uid,target_revision,p_input->>'verdict',body);
      insert into learning_private.study_group_notifications(group_id,recipient_id,kind,reference)
        select group_key, author_id, 'review', concept from learning_private.study_group_claims where group_id = group_key and concept_id = concept;
    elsif p_action = 'ask' then
      if (select count(*) from learning_private.study_group_help where group_id = group_key and accepted_id is null) >= 40 then
        raise exception 'open request limit' using errcode = '54000';
      end if;
      insert into learning_private.study_group_help(group_id,author_id,concept_id,question) values(group_key,uid,concept,body) returning id into entry;
      insert into learning_private.study_group_notifications(group_id,recipient_id,kind,reference)
        select group_key, user_id, 'ask', entry::text from learning_private.study_group_members where group_id = group_key and user_id <> uid;
    elsif p_action in ('help-note','accept') then
      entry := (p_input->>'help')::uuid;
      select author_id into target from learning_private.study_group_help where group_id = group_key and id = entry and accepted_id is null;
      if target is null or (p_action = 'accept' and target <> uid) or (p_action = 'help-note' and target = uid) then
        raise exception 'help action denied' using errcode = '42501';
      end if;
      if p_action = 'help-note' then
        if (select count(*) from learning_private.study_group_help_notes where group_id = group_key and help_id = entry) >= 30 then
          raise exception 'help reply limit' using errcode = '54000';
        end if;
        insert into learning_private.study_group_help_notes(group_id,help_id,author_id,note) values(group_key,entry,uid,body);
        insert into learning_private.study_group_notifications(group_id,recipient_id,kind,reference) values(group_key,target,'help-note',entry::text);
      else
        select author_id into target from learning_private.study_group_help_notes where group_id = group_key and help_id = entry and id = (p_input->>'note')::uuid;
        if target is null or target = uid then raise exception 'note not found' using errcode = '22023'; end if;
        update learning_private.study_group_help set accepted_id = (p_input->>'note')::uuid where group_id = group_key and id = entry;
        insert into learning_private.study_group_rewards(group_id,help_id,recipient_id,points) values(group_key,entry,target,10);
        insert into learning_private.study_group_notifications(group_id,recipient_id,kind,reference) values(group_key,target,'accept',entry::text);
      end if;
    elsif p_action = 'seen' then
      update learning_private.study_group_notifications set seen_at = coalesce(seen_at, now())
        where group_id = group_key and recipient_id = uid and id = (p_input->>'notification')::uuid;
      if not found then raise exception 'notification not found' using errcode = '42501'; end if;
    else
      raise exception 'invalid action' using errcode = '22023';
    end if;
  end if;
  insert into learning_private.study_group_writes(owner_id,request_id,request_hash,group_id) values (uid,p_request,digest,group_key);
  return group_key;
end;
$$;

revoke all on function public.read_study_groups(uuid) from public, anon, authenticated;
revoke all on function public.write_study_group(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.read_study_groups(uuid) to authenticated;
grant execute on function public.write_study_group(uuid, uuid, text, jsonb) to authenticated;
