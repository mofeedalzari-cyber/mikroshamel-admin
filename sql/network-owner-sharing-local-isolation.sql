-- Recovery: local authentication always uses original entrypoints. Remote admission remains disabled at the bridges and release gate.
-- Preserve historical session attribution; do not delete grants or radacct rows.
CREATE OR REPLACE FUNCTION public._radius_state(p_user text, p_nas text, p_mac text)
 RETURNS TABLE(card_id bigint, pwd text, reason text, rate text, timeout bigint, bytes_left bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o uuid := public._radius_owner(p_nas);
  c public.radius_cards; pl public.radius_plans;
  used_s bigint; used_b bigint; open_n int;
  t_valid bigint; t_up bigint; r text;
  b_mb bigint := 0; b_min bigint := 0; b_days int := 0; lim_b bigint;
  v_has_history boolean; has_win boolean; v_paused boolean := false; v_pause_in bigint;
begin
  if o is null then return; end if;
  select * into c from public.radius_cards where owner = o and username = p_user;
  if not found then return; end if;
  select * into pl from public.radius_plans where id = c.plan_id;
  select exists(select 1 from private.radius_roaming_grants_v1 g where g.username=p_user and g.bound_acctuniqueid is not null) into v_has_history;
  select coalesce(sum(acctsessiontime),0), coalesce(sum(coalesce(acctinputoctets,0)+coalesce(acctoutputoctets,0)),0)
    into used_s, used_b
    from public.radacct a where a.username = p_user
     and a.acctstarttime >= coalesce(c.reset_at, '-infinity'::timestamptz)
     and (case when v_has_history then private.roaming_session_belongs_v1(c.id,o,p_user,a.nasipaddress,a.acctuniqueid,a.class,a.callingstationid,a.acctstarttime) else host(a.nasipaddress) in (select nas_ip from public.radius_nas where owner = o) end);
  select count(distinct case when coalesce(a.callingstationid,'') = '' then a.radacctid::text else upper(a.callingstationid) end) into open_n
     from public.radacct a where a.username = p_user and a.acctstoptime is null
     and coalesce(a.acctupdatetime, a.acctstarttime) > now() - interval '3 minutes'
     and coalesce(upper(a.callingstationid),'') <> upper(coalesce(p_mac,''))
     and not (host(a.nasipaddress) = p_nas and exists (select 1 from public.radius_nas ln where ln.nas_ip = p_nas and ln.owner = o and ln.last_wins))
     and (case when v_has_history then private.roaming_session_belongs_v1(c.id,o,p_user,a.nasipaddress,a.acctuniqueid,a.class,a.callingstationid,a.acctstarttime) else host(a.nasipaddress) in (select nas_ip from public.radius_nas where owner = o) end);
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
    when c.status = 'disabled' or v_paused then 'user is disabled'
    when not pl.active then 'profile is disabled'
    when c.status = 'expired' or t_valid <= 0 then 'user has expired'
    when t_up <= 0 then 'uptime limit reached'
    when lim_b is not null and used_b >= lim_b then 'traffic limit reached'
    when c.bind and c.bind_mac is not null and coalesce(p_mac,'') <> '' and upper(p_mac) <> c.bind_mac then 'user is bound to another device'
    when open_n >= pl.shared_users then 'simultaneous session limit reached'
  end;

  return query select c.id, c.password, r,
    case when pl.rate_down is not null or pl.rate_up is not null
         then coalesce(pl.rate_up,'0') || '/' || coalesce(pl.rate_down,'0') end,
    nullif(least(coalesce(t_valid, 9223372036854775807), coalesce(t_up, 9223372036854775807), greatest(coalesce(v_pause_in, 9223372036854775807), 60)), 9223372036854775807),
    case when lim_b is not null then greatest(lim_b - used_b, 0) end;
end $function$;

CREATE OR REPLACE FUNCTION private.roaming_owner_route_v1(p_user text,p_nas text)
RETURNS TABLE(link_id uuid,card_id bigint,card_owner uuid,remote boolean,active boolean)
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
 IF NOT private.roaming_owner_ready_v1() THEN RETURN; END IF;
 RETURN QUERY SELECT r.link_id,r.card_id,r.card_owner,true,true
 FROM private.roaming_owner_remote_resolve_v1(p_user,p_nas) r;
END $$;

CREATE OR REPLACE FUNCTION private.roaming_owner_has_pending_v1(p_card_id bigint,p_owner uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(
   SELECT 1 FROM private.radius_roaming_grants_v1 g
   LEFT JOIN public.radacct a ON a.acctuniqueid=g.bound_acctuniqueid
   WHERE g.card_id=p_card_id AND g.card_owner=p_owner
   AND (
    (g.bound_acctuniqueid IS NULL AND g.authorized_at>=now()-interval '10 minutes')
    OR (g.bound_acctuniqueid IS NOT NULL AND a.acctuniqueid IS NULL AND coalesce(g.bound_at,g.authorized_at)>=now()-interval '10 minutes')
    OR (a.acctuniqueid IS NOT NULL AND a.acctstoptime IS NULL AND coalesce(a.acctupdatetime,a.acctstarttime)>now()-interval '15 minutes')
   )
 );
$$;

CREATE OR REPLACE FUNCTION private.roaming_owner_finalize_v1(p_user text, p_nas text, p_mac text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE r record; c public.radius_cards; st record; t uuid; m text:=upper(btrim(coalesce(p_mac,'')));
 o uuid; l private.radius_roaming_owner_links_v1; cid bigint;
BEGIN
 IF NOT private.roaming_owner_ready_v1() THEN RETURN 'ROAM_DENY'; END IF;
 o:=public._radius_owner(p_nas);
 IF o IS NULL OR EXISTS(SELECT 1 FROM public.radius_cards x WHERE x.owner=o AND x.username=p_user) THEN RETURN 'ROAM_DENY'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('radius-roaming-owner-control-v1',0));
 SELECT x.card_id INTO cid FROM private.roaming_owner_route_v1(p_user,p_nas) x;
 IF cid IS NULL THEN RETURN 'ROAM_DENY'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('roaming-card:'||cid::text,0));
 SELECT * INTO r FROM private.roaming_owner_route_v1(p_user,p_nas);
 IF NOT FOUND OR NOT r.remote THEN RETURN 'ROAM_DENY'; END IF;
 IF r.card_id IS DISTINCT FROM cid THEN RETURN 'ROAM_DENY'; END IF;
 SELECT * INTO c FROM public.radius_cards x WHERE x.id=r.card_id AND x.owner=r.card_owner AND x.username=p_user FOR UPDATE;
 IF NOT FOUND THEN RETURN 'ROAM_DENY'; END IF;
 SELECT * INTO st FROM private.roaming_owner_state_v1(c.id,c.owner,p_user,p_nas,m);
 IF NOT FOUND OR st.reason IS NOT NULL THEN RETURN 'ROAM_DENY'; END IF;
 SELECT * INTO l FROM private.radius_roaming_owner_links_v1 WHERE id=r.link_id FOR SHARE;
 IF NOT FOUND THEN RETURN 'ROAM_DENY'; END IF;
 IF NOT r.active OR NOT l.enabled OR NOT private.roaming_owner_ready_v1()
 OR NOT private.roaming_owner_plan_eligible_v1(c.id,c.owner)
 OR NOT private.roaming_owner_sub_eligible_v1(l.owner_a,l.owner_b)
 OR m !~ '^[0-9A-F]{2}([:-][0-9A-F]{2}){5}$'
 OR NOT EXISTS(SELECT 1 FROM public.radius_nas n WHERE n.nas_ip=p_nas AND n.owner=o AND n.paused IS FALSE
 AND (SELECT count(*) FROM public.radius_nas z WHERE z.nas_ip=p_nas)=1) THEN RETURN 'ROAM_DENY'; END IF;
 IF EXISTS(SELECT 1 FROM public.radacct a WHERE a.username=p_user AND a.acctstoptime IS NULL
 AND coalesce(a.acctupdatetime,a.acctstarttime)>now()-interval '15 minutes'
 AND private.roaming_session_belongs_v1(c.id,c.owner,p_user,a.nasipaddress,a.acctuniqueid,a.class,a.callingstationid,a.acctstarttime))
 OR private.roaming_owner_has_pending_v1(c.id,c.owner) THEN RETURN 'ROAM_DENY'; END IF;
 INSERT INTO private.radius_roaming_grants_v1(draft_id,card_id,card_owner,username,visited_nas,mac)
 VALUES(l.id,c.id,c.owner,p_user,p_nas::inet,m) RETURNING token INTO t;
 UPDATE public.radius_cards SET status=CASE WHEN status='new' THEN 'used' ELSE status END,
 first_login=coalesce(first_login,now()),bind_mac=CASE WHEN bind AND bind_mac IS NULL THEN m ELSE bind_mac END WHERE id=c.id AND owner=c.owner;
 INSERT INTO public.radius_auth_log(owner,nas_ip,username,mac,ok) VALUES(c.owner,p_nas,p_user,m,true);
 RETURN 'rr1:'||t::text;
END $function$;

CREATE OR REPLACE FUNCTION public.radius_roaming_check_bridge_v1(p_user text, p_nas text, p_mac text)
 RETURNS TABLE(id integer, username text, attribute text, value text, op text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE o uuid:=public._radius_owner(p_nas); cid bigint;
BEGIN
 SELECT c.id INTO cid FROM public.radius_cards c WHERE c.owner=o AND c.username=p_user;
 IF cid IS NOT NULL THEN
   RETURN QUERY SELECT a.* FROM public.radius_check(p_user,p_nas,p_mac) a;
   RETURN;
 END IF;
 IF private.roaming_owner_remote_known_v1(p_user,p_nas)
 OR EXISTS(SELECT 1 FROM private.radius_roaming_pilot_control_v1 p WHERE p.username=p_user AND p.visited_nas=p_nas) THEN
   RETURN QUERY SELECT 1,p_user,'Auth-Type'::text,'Reject'::text,':='::text;
   RETURN;
 END IF;
 RETURN QUERY SELECT a.* FROM public.radius_check(p_user,p_nas,p_mac) a;
END $function$;

CREATE OR REPLACE FUNCTION public.radius_roaming_reply_bridge_v1(p_user text, p_nas text, p_mac text)
 RETURNS TABLE(id integer, username text, attribute text, value text, op text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE o uuid:=public._radius_owner(p_nas); cid bigint;
BEGIN
 SELECT c.id INTO cid FROM public.radius_cards c WHERE c.owner=o AND c.username=p_user;
 IF cid IS NOT NULL THEN
   RETURN QUERY SELECT a.* FROM public.radius_reply(p_user,p_nas,p_mac) a;
   RETURN;
 END IF;
 IF private.roaming_owner_remote_known_v1(p_user,p_nas)
 OR EXISTS(SELECT 1 FROM private.radius_roaming_pilot_control_v1 p WHERE p.username=p_user AND p.visited_nas=p_nas) THEN
   RETURN QUERY SELECT 1,p_user,'Reply-Message'::text,'Roaming unavailable'::text,':='::text;
   RETURN;
 END IF;
 RETURN QUERY SELECT a.* FROM public.radius_reply(p_user,p_nas,p_mac) a;
END $function$;

CREATE OR REPLACE FUNCTION public.radius_roaming_finish_bridge_v1(p_user text, p_nas text, p_mac text, p_nas_port text, p_acct_session_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE o uuid:=public._radius_owner(p_nas); cid bigint; st record;
BEGIN
 SELECT c.id INTO cid FROM public.radius_cards c WHERE c.owner=o AND c.username=p_user;
 IF cid IS NULL THEN
   IF private.roaming_owner_remote_known_v1(p_user,p_nas)
   OR EXISTS(SELECT 1 FROM private.radius_roaming_pilot_control_v1 p WHERE p.username=p_user AND p.visited_nas=p_nas) THEN RETURN 'ROAM_DENY'; END IF;
   RETURN public.radius_post_auth(p_user,p_nas,p_mac)::text;
 END IF;
 RETURN public.radius_post_auth(p_user,p_nas,p_mac)::text;
END $function$;
