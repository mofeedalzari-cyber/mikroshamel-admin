-- STAGED ONLY. Run after network-owner-sharing-control.sql in an isolated database.
-- Supports the existing pilot-compatible scope: single-session hotspot, no custom
-- profile/IP pool, active or trialing network subscription without a session cap.
-- Keep the owner release gate false until integration and regression tests pass.
BEGIN;
CREATE FUNCTION private.roaming_owner_plan_eligible_v1(p_card_id bigint,p_owner uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.radius_cards c JOIN public.radius_plans p ON p.id=c.plan_id AND p.owner=c.owner
 WHERE c.id=p_card_id AND c.owner=p_owner AND p.shared_users=1 AND p.service='hotspot'
 AND nullif(btrim(p.hs_profile),'') IS NULL)
 AND NOT coalesce((SELECT val::text::boolean FROM public.cc_settings WHERE key='ip_pools_enabled'),false)
$$;
CREATE FUNCTION private.roaming_owner_sub_eligible_v1(a uuid,b uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT 1 FROM (SELECT a o UNION SELECT b) q CROSS JOIN LATERAL public._rsub_current(q.o) s
 WHERE s.owner IS NOT NULL AND (public.rsub_effective_status(s) IS NULL
 OR public.rsub_effective_status(s) NOT IN ('active','trialing') OR s.max_concurrent_users IS NOT NULL))
$$;
CREATE FUNCTION private.roaming_owner_route_v1(p_user text,p_nas text)
RETURNS TABLE(link_id uuid,card_id bigint,card_owner uuid,remote boolean,active boolean)
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE o uuid; cid bigint; lid uuid; enabled_now boolean; rr record;
BEGIN
 o:=public._radius_owner(p_nas);
 IF o IS NULL OR nullif(p_user,'') IS NULL THEN RETURN; END IF;
 SELECT c.id INTO cid FROM public.radius_cards c WHERE c.owner=o AND c.username=p_user;
 IF FOUND THEN
   SELECT l.id INTO lid FROM private.radius_roaming_owner_links_v1 l
   WHERE l.enabled AND o IN(l.owner_a,l.owner_b) AND private.roaming_owner_ready_v1() ORDER BY l.id LIMIT 1;
   enabled_now:=lid IS NOT NULL;
   IF lid IS NULL THEN
     SELECT l.id INTO lid FROM private.radius_roaming_grants_v1 g
     JOIN private.radius_roaming_owner_links_v1 l ON l.id=g.draft_id
     WHERE g.card_id=cid AND g.card_owner=o AND g.username=p_user ORDER BY g.authorized_at DESC LIMIT 1;
   END IF;
   IF lid IS NOT NULL THEN RETURN QUERY SELECT lid,cid,o,false,enabled_now; END IF;
   RETURN;
 END IF;
 SELECT * INTO rr FROM private.roaming_owner_remote_resolve_v1(p_user,p_nas);
 IF FOUND THEN RETURN QUERY SELECT rr.link_id,rr.card_id,rr.card_owner,true,true; END IF;
END $$;
CREATE FUNCTION private.roaming_owner_remote_known_v1(p_user text,p_nas text)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM private.radius_roaming_owner_links_v1 l
 JOIN public.radius_cards c ON c.owner=CASE WHEN l.owner_a=public._radius_owner(p_nas) THEN l.owner_b ELSE l.owner_a END
 WHERE public._radius_owner(p_nas) IN(l.owner_a,l.owner_b) AND c.username=p_user)
 AND NOT EXISTS(SELECT 1 FROM public.radius_cards c WHERE c.owner=public._radius_owner(p_nas) AND c.username=p_user)
$$;
CREATE FUNCTION private.roaming_owner_has_pending_v1(p_card_id bigint,p_owner uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM private.radius_roaming_grants_v1 g
 WHERE g.card_id=p_card_id AND g.card_owner=p_owner
 AND (g.bound_acctuniqueid IS NULL OR NOT EXISTS(SELECT 1 FROM public.radacct a
 WHERE a.acctuniqueid=g.bound_acctuniqueid AND a.acctstoptime IS NOT NULL)))
$$;


CREATE OR REPLACE FUNCTION private.roaming_owner_state_v1(p_card_id bigint,p_owner uuid,p_user text,p_nas text,p_mac text)
 RETURNS TABLE(card_id bigint, pwd text, reason text, rate text, timeout bigint, bytes_left bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  o uuid;
  c public.radius_cards; pl public.radius_plans;
  used_s bigint; used_b bigint; open_n int;
  t_valid bigint; t_up bigint; r text;
  b_mb bigint := 0; b_min bigint := 0; b_days int := 0; lim_b bigint;
  has_win boolean; v_paused boolean := false; v_pause_in bigint;
begin
  o:=p_owner; if o is null or p_card_id is null then return; end if;
  select * into c from public.radius_cards where id=p_card_id and owner=o and username=p_user;
  if not found then return; end if;
  select * into pl from public.radius_plans where id=c.plan_id and owner=o; if not found then return; end if;
  select coalesce(sum(acctsessiontime),0), coalesce(sum(coalesce(acctinputoctets,0)+coalesce(acctoutputoctets,0)),0)
    into used_s, used_b
    from public.radacct a where a.username = p_user
     and a.acctstarttime >= coalesce(c.reset_at, '-infinity'::timestamptz)
     and private.roaming_session_belongs_v1(c.id,o,p_user,a.nasipaddress,a.acctuniqueid,a.class,a.callingstationid,a.acctstarttime);
  select count(distinct case when coalesce(a.callingstationid,'') = '' then a.radacctid::text else upper(a.callingstationid) end) into open_n
     from public.radacct a where a.username = p_user and a.acctstoptime is null
     and coalesce(a.acctupdatetime, a.acctstarttime) > now() - interval '3 minutes'
     and coalesce(upper(a.callingstationid),'') <> upper(coalesce(p_mac,''))
     and not (host(a.nasipaddress) = p_nas and exists (select 1 from public.radius_nas ln where ln.nas_ip = p_nas and ln.owner = o and ln.last_wins))
     and private.roaming_session_belongs_v1(c.id,o,p_user,a.nasipaddress,a.acctuniqueid,a.class,a.callingstationid,a.acctstarttime);
  -- _radius_bonus مضمّن (نفس الاستعلام)
  select coalesce(sum(t.add_mb),0)::bigint, coalesce(sum(t.add_minutes),0)::bigint, coalesce(sum(t.add_days),0)::int
    into b_mb, b_min, b_days
    from public.radius_topups t
   where t.owner = o and t.username = p_user
     and t.at >= coalesce(greatest(coalesce(c.reset_at,'-infinity'::timestamptz), c.created_at), '-infinity'::timestamptz);

  -- _radius_paused / _radius_pause_in لا يُرجعان شيئاً إذا لم يكن للمالك جدول «window» → نتجاوزهما عندها فقط
  has_win := exists (select 1 from public.radius_schedules s where s.owner = o and s.action = 'window');
  if has_win then
    v_paused := public._radius_paused(o, p_user);
    v_pause_in := public._radius_pause_in(o, p_user);
  end if;

  used_s := used_s + coalesce(c.prior_seconds, 0);
  used_b := used_b + coalesce(c.prior_bytes, 0);

  if pl.validity_days is not null then
    t_valid := case when c.first_login is null then (pl.validity_days + b_days)::bigint * 86400
                    else extract(epoch from (c.first_login + make_interval(days => pl.validity_days + b_days) - now()))::bigint end;
  end if;
  if pl.uptime_minutes is not null then t_up := (pl.uptime_minutes::bigint + b_min) * 60 - used_s; end if;
  if pl.data_mb is not null then lim_b := (pl.data_mb + b_mb) * 1048576; end if;

  r := case
    when c.status is null or c.status not in ('new','used','expired') or v_paused then 'user is disabled'
    when pl.active is distinct from true then 'profile is disabled'
    when c.status = 'expired' or t_valid <= 0 then 'user has expired'
    when t_up <= 0 then 'uptime limit reached'
    when lim_b is not null and used_b >= lim_b then 'traffic limit reached'
    when c.bind and c.bind_mac is not null and upper(btrim(coalesce(p_mac,''))) <> upper(btrim(c.bind_mac)) then 'user is bound to another device'
    when open_n >= pl.shared_users then 'simultaneous session limit reached'
  end;

  return query select c.id, c.password, r,
    case when pl.rate_down is not null or pl.rate_up is not null
         then coalesce(pl.rate_up,'0') || '/' || coalesce(pl.rate_down,'0') end,
    nullif(least(coalesce(t_valid, 9223372036854775807), coalesce(t_up, 9223372036854775807), greatest(coalesce(v_pause_in, 9223372036854775807), 60)), 9223372036854775807),
    case when lim_b is not null then greatest(lim_b - used_b, 0) end;
end $function$;

CREATE OR REPLACE FUNCTION private.roaming_owner_check_v1(p_card_id bigint,p_owner uuid,p_user text,p_nas text,p_mac text)
 RETURNS TABLE(id integer, username text, attribute text, value text, op text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s record;
begin
  select x.card_id, x.pwd, x.reason into s from private.roaming_owner_state_v1(p_card_id,p_owner,p_user,p_nas,p_mac) x;
  if not found then return; end if;
  return query select 1, p_user, 'Cleartext-Password'::text, s.pwd, ':='::text;
  if s.reason is not null then
    return query select 2, p_user, 'Auth-Type'::text, 'Reject'::text, ':='::text;
  end if;
  if s.reason is null and (coalesce(s.pwd,'') = '' or s.pwd = p_user) then
    return query select 3, p_user, 'Auth-Type'::text, 'Accept'::text, ':='::text;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION private.roaming_owner_reply_v1(p_card_id bigint,p_owner uuid,p_user text,p_nas text,p_mac text)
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

CREATE FUNCTION private.roaming_owner_finalize_v1(p_user text,p_nas text,p_mac text)
RETURNS text LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r record; c public.radius_cards; st record; t uuid; m text:=upper(btrim(coalesce(p_mac,'')));
 o uuid; l private.radius_roaming_owner_links_v1; cid bigint;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('radius-roaming-owner-control-v1',0));
 o:=public._radius_owner(p_nas);
 SELECT x.card_id INTO cid FROM private.roaming_owner_route_v1(p_user,p_nas) x;
 IF cid IS NULL THEN SELECT x.id INTO cid FROM public.radius_cards x WHERE x.owner=o AND x.username=p_user; END IF;
 IF cid IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('roaming-card:'||cid::text,0)); END IF;
 SELECT * INTO r FROM private.roaming_owner_route_v1(p_user,p_nas);
 IF NOT FOUND THEN
   IF private.roaming_owner_remote_known_v1(p_user,p_nas) THEN RETURN 'ROAM_DENY'; END IF;
   RETURN public.radius_post_auth(p_user,p_nas,p_mac)::text;
 END IF;
 IF r.card_id IS DISTINCT FROM cid THEN RETURN 'ROAM_DENY'; END IF;
 SELECT * INTO c FROM public.radius_cards x WHERE x.id=r.card_id AND x.owner=r.card_owner AND x.username=p_user FOR UPDATE;
 IF NOT FOUND THEN RETURN 'ROAM_DENY'; END IF;
 SELECT * INTO st FROM private.roaming_owner_state_v1(c.id,c.owner,p_user,p_nas,m);
 IF NOT FOUND OR st.reason IS NOT NULL THEN RETURN 'ROAM_DENY'; END IF;
 SELECT * INTO l FROM private.radius_roaming_owner_links_v1 WHERE id=r.link_id FOR SHARE;
 IF NOT FOUND THEN RETURN 'ROAM_DENY'; END IF;
 IF NOT r.remote AND (NOT r.active OR NOT private.roaming_owner_plan_eligible_v1(c.id,c.owner)
 OR NOT private.roaming_owner_sub_eligible_v1(l.owner_a,l.owner_b)) THEN
   IF private.roaming_owner_has_pending_v1(c.id,c.owner) THEN RETURN 'ROAM_DENY'; END IF;
   RETURN public.radius_post_auth(p_user,p_nas,p_mac)::text;
 END IF;
 IF NOT r.active OR NOT l.enabled OR NOT private.roaming_owner_ready_v1()
 OR NOT private.roaming_owner_plan_eligible_v1(c.id,c.owner)
 OR NOT private.roaming_owner_sub_eligible_v1(l.owner_a,l.owner_b)
 OR m !~ '^[0-9A-F]{2}([:-][0-9A-F]{2}){5}$'
 OR NOT EXISTS(SELECT 1 FROM public.radius_nas n WHERE n.nas_ip=p_nas AND n.owner=o AND n.paused IS FALSE
 AND (SELECT count(*) FROM public.radius_nas z WHERE z.nas_ip=p_nas)=1) THEN RETURN 'ROAM_DENY'; END IF;
 IF EXISTS(SELECT 1 FROM public.radacct a WHERE a.username=p_user AND a.acctstoptime IS NULL
 AND private.roaming_session_belongs_v1(c.id,c.owner,p_user,a.nasipaddress,a.acctuniqueid,a.class,a.callingstationid,a.acctstarttime))
 OR private.roaming_owner_has_pending_v1(c.id,c.owner) THEN RETURN 'ROAM_DENY'; END IF;
 INSERT INTO private.radius_roaming_grants_v1(draft_id,card_id,card_owner,username,visited_nas,mac)
 VALUES(l.id,c.id,c.owner,p_user,p_nas::inet,m) RETURNING token INTO t;
 UPDATE public.radius_cards SET status=CASE WHEN status='new' THEN 'used' ELSE status END,
 first_login=coalesce(first_login,now()),bind_mac=CASE WHEN bind AND bind_mac IS NULL THEN m ELSE bind_mac END WHERE id=c.id AND owner=c.owner;
 INSERT INTO public.radius_auth_log(owner,nas_ip,username,mac,ok) VALUES(c.owner,p_nas,p_user,m,true);
 RETURN 'rr1:'||t::text;
END $$;


CREATE OR REPLACE FUNCTION public.radius_roaming_check_bridge_v1(p_user text, p_nas text, p_mac text)
 RETURNS TABLE(id integer, username text, attribute text, value text, op text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE g record;
BEGIN
 SELECT * INTO g FROM private.roaming_pilot_route_v1(p_user,p_nas);
 IF FOUND THEN
  IF g.route='blocked' THEN RETURN QUERY SELECT 1,p_user,'Auth-Type'::text,'Reject'::text,':='::text;
  ELSE RETURN QUERY SELECT a.* FROM private.roaming_preview_radius_check_v1(g.draft_id,p_user,p_nas,p_mac) a;
  END IF;
  RETURN;
 END IF;
 SELECT * INTO g FROM private.roaming_owner_route_v1(p_user,p_nas);
 IF FOUND THEN
 IF g.remote AND (NOT private.roaming_owner_plan_eligible_v1(g.card_id,g.card_owner) OR NOT private.roaming_owner_sub_eligible_v1(g.card_owner,public._radius_owner(p_nas))) THEN RETURN QUERY SELECT 1,p_user,'Auth-Type'::text,'Reject'::text,':='::text;
 ELSE RETURN QUERY SELECT a.* FROM private.roaming_owner_check_v1(g.card_id,g.card_owner,p_user,p_nas,p_mac) a; END IF;
 RETURN; END IF;
 IF private.roaming_runtime_draft_v1(p_user,p_nas) IS NOT NULL THEN RETURN QUERY SELECT 1,p_user,'Auth-Type'::text,'Reject'::text,':='::text; RETURN; END IF;
 RETURN QUERY SELECT a.* FROM public.radius_check(p_user,p_nas,p_mac) a;
END $function$;

CREATE OR REPLACE FUNCTION public.radius_roaming_reply_bridge_v1(p_user text, p_nas text, p_mac text)
 RETURNS TABLE(id integer, username text, attribute text, value text, op text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE g record;
BEGIN
 SELECT * INTO g FROM private.roaming_pilot_route_v1(p_user,p_nas);
 IF FOUND THEN
  IF g.route='blocked' THEN RETURN QUERY SELECT 1,p_user,'Reply-Message'::text,'Roaming unavailable'::text,':='::text;
  ELSE RETURN QUERY SELECT a.* FROM private.roaming_preview_radius_reply_v1(g.draft_id,p_user,p_nas,p_mac) a;
  END IF;
  RETURN;
 END IF;
 SELECT * INTO g FROM private.roaming_owner_route_v1(p_user,p_nas);
 IF FOUND THEN
 IF g.remote AND (NOT private.roaming_owner_plan_eligible_v1(g.card_id,g.card_owner) OR NOT private.roaming_owner_sub_eligible_v1(g.card_owner,public._radius_owner(p_nas))) THEN RETURN QUERY SELECT 1,p_user,'Reply-Message'::text,'Roaming plan or subscription unsupported'::text,':='::text;
 ELSE RETURN QUERY SELECT a.* FROM private.roaming_owner_reply_v1(g.card_id,g.card_owner,p_user,p_nas,p_mac) a; END IF;
 RETURN; END IF;
 IF private.roaming_runtime_draft_v1(p_user,p_nas) IS NOT NULL THEN RETURN QUERY SELECT 1,p_user,'Reply-Message'::text,'Roaming admission not ready'::text,':='::text; RETURN; END IF;
 RETURN QUERY SELECT a.* FROM public.radius_reply(p_user,p_nas,p_mac) a;
END $function$;

CREATE OR REPLACE FUNCTION public.radius_roaming_quota_bridge_v1(p_user text, p_nas text, p_mac text, p_nas_port text, p_acct_session_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE g record;
BEGIN
 SELECT * INTO g FROM private.roaming_pilot_route_v1(p_user,p_nas);
 IF FOUND THEN
  -- Only the single-card finalizer can issue a grant; it rechecks both
  -- network subscriptions and denies any metered subscription or invalid state.
  IF g.route='blocked' THEN RETURN 'DENY_NOT_READY'; END IF;
  RETURN 'BYPASS';
 END IF;
 SELECT * INTO g FROM private.roaming_owner_route_v1(p_user,p_nas);
 IF FOUND AND g.remote THEN
 IF private.roaming_owner_plan_eligible_v1(g.card_id,g.card_owner) AND private.roaming_owner_sub_eligible_v1(g.card_owner,public._radius_owner(p_nas)) THEN RETURN 'BYPASS'; END IF;
 RETURN 'DENY_NOT_READY'; END IF;
 IF private.roaming_runtime_draft_v1(p_user,p_nas) IS NOT NULL THEN RETURN 'DENY_NOT_READY'; END IF;
 RETURN public.radius_quota_admit(p_user,p_nas,p_mac,p_nas_port,p_acct_session_id);
END $function$;

CREATE OR REPLACE FUNCTION public.radius_roaming_finish_bridge_v1(p_user text, p_nas text, p_mac text, p_nas_port text, p_acct_session_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE g record;
BEGIN
 -- Serialize activation, deactivation, and final admission for the pilot card,
 -- including a local login already in progress when the pilot is enabled.
 IF p_user='820174143' THEN PERFORM pg_advisory_xact_lock(hashtextextended('roaming-card:62316',0)); END IF;
 SELECT * INTO g FROM private.roaming_pilot_route_v1(p_user,p_nas);
 IF FOUND THEN
  IF g.route='blocked' THEN RETURN 'ROAM_DENY'; END IF;
  RETURN private.roaming_pilot_finalize_v1(g.draft_id,p_user,p_nas,p_mac);
 END IF;
 IF private.roaming_runtime_draft_v1(p_user,p_nas) IS NOT NULL THEN RETURN 'ROAM_DENY'; END IF;
 RETURN private.roaming_owner_finalize_v1(p_user,p_nas,p_mac);
END $function$;

REVOKE ALL ON FUNCTION private.roaming_owner_plan_eligible_v1(bigint,uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION private.roaming_owner_sub_eligible_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION private.roaming_owner_route_v1(text,text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION private.roaming_owner_remote_known_v1(text,text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION private.roaming_owner_has_pending_v1(bigint,uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION private.roaming_owner_state_v1(bigint,uuid,text,text,text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION private.roaming_owner_check_v1(bigint,uuid,text,text,text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION private.roaming_owner_reply_v1(bigint,uuid,text,text,text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION private.roaming_owner_finalize_v1(text,text,text) FROM PUBLIC, anon, authenticated;


CREATE OR REPLACE FUNCTION private.roaming_owner_preflight_v1(p_owner_a uuid,p_owner_b uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE a_count bigint; b_count bigint; a_cards bigint; b_cards bigint; conflicts bigint; occupied boolean;
BEGIN
  IF p_owner_a IS NULL OR p_owner_b IS NULL OR p_owner_a=p_owner_b THEN
    RAISE EXCEPTION 'اختر شبكتين مختلفتين';
  END IF;
  SELECT count(*) INTO a_count FROM public.radius_nas n WHERE n.owner=p_owner_a AND n.paused IS FALSE;
  SELECT count(*) INTO b_count FROM public.radius_nas n WHERE n.owner=p_owner_b AND n.paused IS FALSE;
  IF a_count=0 OR b_count=0 THEN RAISE EXCEPTION 'لا يوجد راوتر نشط في إحدى الشبكتين'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.radius_nas n
    WHERE n.owner IN(p_owner_a,p_owner_b) AND n.paused IS FALSE
      AND (n.nas_ip IS NULL OR public._radius_owner(n.nas_ip) IS DISTINCT FROM n.owner
        OR (SELECT count(*) FROM public.radius_nas z WHERE z.nas_ip=n.nas_ip)<>1)
  ) THEN RAISE EXCEPTION 'تعارض أو عدم تطابق هوية الراوتر'; END IF;
  SELECT count(*) INTO a_cards FROM public.radius_cards c WHERE c.owner=p_owner_a;
  SELECT count(*) INTO b_cards FROM public.radius_cards c WHERE c.owner=p_owner_b;
  SELECT count(*) INTO conflicts FROM (
    SELECT c.username FROM public.radius_cards c WHERE c.owner IN(p_owner_a,p_owner_b)
    GROUP BY c.username HAVING count(*)>1
  ) x;
  -- Initial scope: one active peer per owner; avoid ambiguous remote ownership.
  SELECT EXISTS (
    SELECT 1 FROM private.radius_roaming_owner_links_v1 l WHERE l.enabled
      AND (l.owner_a IN(p_owner_a,p_owner_b) OR l.owner_b IN(p_owner_a,p_owner_b))
      AND NOT (l.owner_a=least(p_owner_a,p_owner_b) AND l.owner_b=greatest(p_owner_a,p_owner_b))
  ) INTO occupied;
  -- Reject unsupported current configurations instead of advertising a
  -- working link when some of its current cards would be rejected.
  IF NOT private.roaming_owner_sub_eligible_v1(p_owner_a,p_owner_b) THEN
    RAISE EXCEPTION 'اشتراك إحدى الشبكتين لا يدعم المشاركة الحالية';
  END IF;
  IF coalesce((SELECT val::text::boolean FROM public.cc_settings WHERE key='ip_pools_enabled'),false)
    OR EXISTS(SELECT 1 FROM public.radius_cards c
       WHERE c.owner IN(p_owner_a,p_owner_b) AND c.status IN('new','used')
       AND NOT private.roaming_owner_plan_eligible_v1(c.id,c.owner)) THEN
    RAISE EXCEPTION 'توجد باقات لا يدعمها إصدار المشاركة الحالي';
  END IF;
  IF EXISTS(SELECT 1 FROM private.radius_network_share_drafts d
    JOIN private.radius_roaming_control_v1 k ON k.draft_id=d.id AND k.enabled
    WHERE d.owner_a IN(p_owner_a,p_owner_b) OR d.owner_b IN(p_owner_a,p_owner_b))
    OR EXISTS(SELECT 1 FROM private.radius_network_share_drafts d
    JOIN private.radius_roaming_pilot_control_v1 k ON k.draft_id=d.id AND k.enabled
    WHERE d.owner_a IN(p_owner_a,p_owner_b) OR d.owner_b IN(p_owner_a,p_owner_b)) THEN
    RAISE EXCEPTION 'توجد مشاركة قديمة أو تجربة مفعلة لإحدى الشبكتين';
  END IF;
  RETURN jsonb_build_object('ok',true,'routers_a',a_count,'routers_b',b_count,'cards_a',a_cards,
    'cards_b',b_cards,'duplicate_usernames',conflicts,'occupied',occupied,
    'production_ready',private.roaming_owner_ready_v1());
END $$;
COMMIT;
