CREATE OR REPLACE FUNCTION private.roaming_owner_reply_v1(p_card_id bigint, p_owner uuid, p_user text, p_nas text, p_mac text)
 RETURNS TABLE(id integer, username text, attribute text, value text, op text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  s record;
  o uuid;
  v_plan_id uuid;
begin
  select x.card_id, x.reason, x.rate, x.timeout, x.bytes_left
    into s
    from private.roaming_owner_state_v1(p_card_id,p_owner,p_user,p_nas,p_mac) x;
  if not found then return; end if;

  if s.reason is not null then
    return query select 1, p_user, 'Reply-Message'::text, s.reason, ':='::text;
    return;
  end if;
  if s.rate is not null then return query select 2, p_user, 'Mikrotik-Rate-Limit'::text, s.rate, ':='::text; end if;
  if s.timeout is not null then return query select 3, p_user, 'Session-Timeout'::text, s.timeout::text, ':='::text; end if;
  if s.bytes_left is not null then
    return query select 4, p_user, 'Mikrotik-Total-Limit'::text, (s.bytes_left % 4294967296)::text, ':='::text;
    return query select 5, p_user, 'Mikrotik-Total-Limit-Gigawords'::text, (s.bytes_left / 4294967296)::text, ':='::text;
    -- Display-only metadata; leave the actual session quota unchanged.
    return query
      select 9, p_user, 'Reply-Message'::text,
        'ZARI-PLAN-BYTES:' || ((p.data_mb::bigint + bn.mb) * 1048576::bigint)::text, ':='::text
      from public.radius_cards c
      join public.radius_plans p on p.id=c.plan_id and p.owner=c.owner
      cross join lateral public._radius_bonus(c.owner,c.username,greatest(coalesce(c.reset_at,'-infinity'::timestamptz),c.created_at)) bn
      where c.id=p_card_id and c.owner=p_owner and p.data_mb is not null
        and (p.data_mb::bigint + bn.mb)>0;

  end if;
  return query select 6, p_user, 'Acct-Interim-Interval'::text, '120'::text, ':='::text;
  return query
    select 7, p_user, 'Mikrotik-Group'::text, p.hs_profile, ':='::text
      from public.radius_cards c join public.radius_plans p on p.id = c.plan_id
     where c.id = s.card_id and nullif(btrim(p.hs_profile), '') is not null;

  if coalesce((select (val)::text::boolean from public.cc_settings where key = 'ip_pools_enabled'), false) then
    select c.owner, c.plan_id into o, v_plan_id from public.radius_cards c where c.id = s.card_id;
    return query
      select 8, p_user, 'Framed-Pool'::text, pool.name, ':='::text
        from public.cc_ip_pools pool
       where pool.enabled
         and pool.router_verified_at is not null
         and (pool.owner = o or pool.owner is null)
         and (pool.plan_id = v_plan_id or pool.plan_id is null)
       order by (pool.plan_id is null), (pool.owner is null), pool.id
       limit 1;
  end if;
end
$function$;
