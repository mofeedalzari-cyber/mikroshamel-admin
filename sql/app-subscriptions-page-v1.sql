-- Additive read-only RPC for the central Android application subscription page.
-- Original Android API, subscription mutations, RADIUS authentication and accounting are unchanged.
-- Authentication and authorization mirror the existing admin_search_subscriptions RPC.
create function public.admin_app_subscriptions_page_v1(
  p_query text default '',
  p_status text default null,
  p_order text default 'updated',
  p_limit integer default 50,
  p_offset integer default 0
) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $function$
declare
  q text := lower(btrim(coalesce(p_query, '')));
  st text := upper(nullif(btrim(coalesce(p_status, '')), ''));
  ord text := coalesce(p_order, 'updated');
  lim integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  off integer := greatest(coalesce(p_offset, 0), 0);
  t timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  perform public._require_admin();
  if length(q) > 200 then
    raise exception 'البحث طويل جداً' using errcode = '22023';
  end if;
  if st = 'TRIALING' then st := 'TRIAL'; end if;
  if st is not null and st not in ('ACTIVE','TRIAL','EXPIRED','SUSPENDED','EXPIRING') then
    raise exception 'حالة اشتراك غير صالحة' using errcode = '22023';
  end if;
  if ord not in ('updated','expiry','email','last_seen') then
    raise exception 'ترتيب غير صالح' using errcode = '22023';
  end if;

  return (
    with scope as materialized (
      select s as subscription, s.id, s.user_id, s.updated_at, s.last_seen_at,
             u.email, d.device_name, d.claimed_at as device_since,
             d.user_id is not null as device_locked,
             public._sub_effective_status(s,t) as effective_status
      from public.subscriptions s
      left join auth.users u on u.id = s.user_id
      left join public.account_devices d on d.user_id = s.user_id
      where not s.hidden and (
        q = '' or strpos(lower(coalesce(s.public_id,'')),q)>0
        or strpos(lower(coalesce(s.user_id::text,'')),q)>0
        or strpos(lower(coalesce(u.email,'')),q)>0
        or strpos(lower(coalesce(d.device_name,'')),q)>0
      )
    ), effective as materialized (
      select scope.*,
        case effective_status
          when 'ACTIVE' then (subscription).subscription_ends_at
          when 'TRIAL' then (subscription).trial_ends_at
          else coalesce((subscription).subscription_ends_at,(subscription).trial_ends_at)
        end as ends_at
      from scope
    ), classified as materialized (
      select effective.*,
        (effective_status in ('ACTIVE','TRIAL') and ends_at > t and ends_at <= t + interval '7 days') as expiring
      from effective
    ), matched as materialized (
      select * from classified
      where st is null or effective_status=st or (st='EXPIRING' and expiring)
    ), ranked as (
      select matched.*, row_number() over (order by
        case when ord='updated' then updated_at end desc nulls last,
        case when ord='expiry' then ends_at end asc nulls last,
        case when ord='email' then lower(email) end asc nulls last,
        case when ord='last_seen' then last_seen_at end desc nulls last,
        id asc
      ) as rn from matched
    ), page as (
      select * from ranked where rn > off::bigint and rn <= off::bigint+lim
    ), enriched as (
      select p.rn, public._sub_json(p.subscription) || jsonb_build_object(
        'id',p.id,'user_id',p.user_id,'email',p.email,
        'created_at',(p.subscription).created_at,'last_seen_at',p.last_seen_at,
        'device_name',p.device_name,'device_since',p.device_since,'device_locked',p.device_locked,
        'rt_n',case when p.user_id is null then null else (select count(*) from public.routers r where r.user_id=p.user_id) end,
        'rt_max',x.lim,'rt_src',x.src,'rt_custom',l.max_routers,'rt_note',l.note,
        'is_self',coalesce(p.user_id=auth.uid(),false)
      ) as item
      from page p
      left join lateral public._router_limit_of(p.user_id) x on p.user_id is not null
      left join public.app_router_limits l on l.user_id=p.user_id
    )
    select jsonb_build_object(
      'rows',coalesce((select jsonb_agg(item order by rn) from enriched),'[]'::jsonb),
      'matched',(select count(*) from matched),
      'counts',(select jsonb_build_object(
        'all',count(*),'ACTIVE',count(*) filter(where effective_status='ACTIVE'),
        'TRIAL',count(*) filter(where effective_status='TRIAL'),
        'EXPIRED',count(*) filter(where effective_status='EXPIRED'),
        'SUSPENDED',count(*) filter(where effective_status='SUSPENDED'),
        'EXPIRING',count(*) filter(where expiring)
      ) from classified),
      'server_time',t
    )
  );
end
$function$;

revoke all on function public.admin_app_subscriptions_page_v1(text,text,text,integer,integer) from public, anon, authenticated;
grant execute on function public.admin_app_subscriptions_page_v1(text,text,text,integer,integer) to authenticated;
comment on function public.admin_app_subscriptions_page_v1(text,text,text,integer,integer)
is 'Admin-only read-only paginated list, effective status counts and literal email/device/identifier search; no subscription or RADIUS mutations.';
