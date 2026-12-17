-- Synthetic fixture ONLY. Never run in a production database.
-- This deliberately small schema tests the owner adapters, not the full application.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.admin',true),'')::uuid $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='00000000-0000-4000-8000-000000000099'::uuid $$;
CREATE TABLE public.radius_nas(id uuid PRIMARY KEY,owner uuid NOT NULL,nas_ip text NOT NULL,paused boolean DEFAULT false,last_wins boolean DEFAULT false);
CREATE TABLE public.radius_plans(id uuid PRIMARY KEY,owner uuid,shared_users integer,service text,hs_profile text,active boolean,rate_down text,rate_up text,validity_days integer,uptime_minutes integer,data_mb bigint);
CREATE TABLE public.radius_cards(id bigint PRIMARY KEY,owner uuid,username text,password text,plan_id uuid,status text DEFAULT 'new',created_at timestamptz DEFAULT now(),reset_at timestamptz,first_login timestamptz,prior_seconds bigint DEFAULT 0,prior_bytes bigint DEFAULT 0,bind boolean DEFAULT false,bind_mac text,UNIQUE(owner,username));
CREATE TABLE public.radacct(radacctid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,username text,nasipaddress inet,acctuniqueid text UNIQUE,acctsessiontime bigint,acctinputoctets bigint,acctoutputoctets bigint,acctstarttime timestamptz,acctupdatetime timestamptz,acctstoptime timestamptz,class text,callingstationid text);
CREATE TABLE public.radius_topups(owner uuid,username text,at timestamptz,add_mb bigint,add_minutes bigint,add_days integer);
CREATE TABLE public.radius_schedules(owner uuid,action text);
CREATE TABLE public.cc_settings(key text PRIMARY KEY,val jsonb);
CREATE TABLE public.cc_ip_pools(id bigint,owner uuid,plan_id uuid,enabled boolean,router_verified_at timestamptz,name text);
CREATE TABLE public.rsub_subscriptions(owner uuid,max_concurrent_users int,status text);
CREATE TABLE public.radius_auth_log(owner uuid,nas_ip text,username text,mac text,ok boolean);
CREATE TABLE private.radius_network_share_drafts(id uuid PRIMARY KEY,owner_a uuid,owner_b uuid);
CREATE TABLE private.radius_roaming_control_v1(draft_id uuid,enabled boolean);
CREATE TABLE private.radius_roaming_pilot_control_v1(draft_id uuid,enabled boolean);
CREATE TABLE private.radius_roaming_grants_v1(token uuid PRIMARY KEY DEFAULT gen_random_uuid(),draft_id uuid NOT NULL,card_id bigint NOT NULL,card_owner uuid NOT NULL,username text NOT NULL,visited_nas inet NOT NULL,mac text NOT NULL,authorized_at timestamptz DEFAULT now(),bound_acctuniqueid text UNIQUE,bound_acctsessionid text,bound_at timestamptz);
CREATE FUNCTION public._radius_owner(p_nas text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT owner FROM public.radius_nas WHERE nas_ip=p_nas AND NOT paused LIMIT 1 $$;
CREATE FUNCTION public._cc_net_name(p_owner uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT p_owner::text $$;
CREATE FUNCTION public._rsub_current(p_owner uuid) RETURNS public.rsub_subscriptions LANGUAGE sql STABLE AS $$ SELECT s FROM public.rsub_subscriptions s WHERE s.owner=p_owner LIMIT 1 $$;
CREATE FUNCTION public.rsub_effective_status(s public.rsub_subscriptions) RETURNS text LANGUAGE sql STABLE AS $$ SELECT s.status $$;
CREATE FUNCTION public._radius_paused(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._radius_pause_in(uuid,text) RETURNS bigint LANGUAGE sql STABLE AS $$ SELECT NULL::bigint $$;
CREATE FUNCTION private.roaming_pilot_route_v1(text,text) RETURNS TABLE(card_id bigint,draft_id uuid,route text) LANGUAGE sql STABLE AS $$ SELECT NULL::bigint,NULL::uuid,NULL::text WHERE false $$;
CREATE FUNCTION private.roaming_runtime_draft_v1(text,text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION private.roaming_pilot_finalize_v1(uuid,text,text,text) RETURNS text LANGUAGE sql AS $$ SELECT 'ROAM_DENY'::text $$;
CREATE FUNCTION public.radius_check(p_user text,p_nas text,p_mac text) RETURNS TABLE(id int,username text,attribute text,value text,op text) LANGUAGE sql STABLE AS $$ SELECT 1,p_user,'Cleartext-Password'::text,c.password,':='::text FROM public.radius_cards c WHERE c.owner=public._radius_owner(p_nas) AND c.username=p_user $$;
CREATE FUNCTION public.radius_reply(p_user text,p_nas text,p_mac text) RETURNS TABLE(id int,username text,attribute text,value text,op text) LANGUAGE sql STABLE AS $$ SELECT 1,p_user,'Legacy'::text,'1'::text,':='::text WHERE public._radius_owner(p_nas) IS NOT NULL $$;
CREATE FUNCTION private.roaming_preview_radius_check_v1(uuid,text,text,text) RETURNS TABLE(id int,username text,attribute text,value text,op text) LANGUAGE sql STABLE AS $$ SELECT 1,'fixture','Auth-Type','Reject',':=' WHERE false $$;
CREATE FUNCTION private.roaming_preview_radius_reply_v1(uuid,text,text,text) RETURNS TABLE(id int,username text,attribute text,value text,op text) LANGUAGE sql STABLE AS $$ SELECT 1,'fixture','Reply-Message','Reject',':=' WHERE false $$;
CREATE FUNCTION public.radius_quota_admit(text,text,text,text,text) RETURNS text LANGUAGE sql AS $$ SELECT 'BYPASS'::text $$;
CREATE FUNCTION public.radius_post_auth(p_user text,p_nas text,p_mac text) RETURNS integer LANGUAGE sql AS $$ WITH u AS (UPDATE public.radius_cards SET status='used',first_login=coalesce(first_login,now()) WHERE username=p_user AND owner=public._radius_owner(p_nas) RETURNING 1) SELECT count(*)::int FROM u $$;
CREATE FUNCTION public.radius_is_ours(p_user text,p_nas text) RETURNS int LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.radius_cards c WHERE c.owner=public._radius_owner(p_nas) AND c.username=p_user)::int $$;

CREATE OR REPLACE FUNCTION private.radius_roaming_class_token_v1(p_class text)
 RETURNS uuid
 LANGUAGE plpgsql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
DECLARE v text:=p_class;
BEGIN
 IF v ~* '^0x7272313a[0-9a-f]{72}$' THEN
  BEGIN v:=convert_from(decode(substring(v from 3),'hex'),'UTF8');
  EXCEPTION WHEN data_exception THEN RETURN NULL; END;
 END IF;
 IF v ~ '^rr1:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN substring(v from 5)::uuid; END IF;
 RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION private.radius_roaming_account_matches_bound_v1(p_card_id bigint, p_owner uuid, p_user text, p_nas inet, p_unique text, p_mac text, p_start timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT EXISTS(
  SELECT 1 FROM private.radius_roaming_grants_v1 g
  WHERE g.bound_acctuniqueid=p_unique AND g.card_id=p_card_id AND g.card_owner=p_owner
    AND g.username=p_user AND g.visited_nas=p_nas
    AND g.mac=upper(btrim(coalesce(p_mac,'')))
    AND p_start>=g.authorized_at-interval '2 minutes'
 )
$function$;

CREATE OR REPLACE FUNCTION private.roaming_session_belongs_v1(p_card_id bigint, p_owner uuid, p_user text, p_nas inet, p_unique text, p_class text, p_mac text, p_start timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT private.radius_roaming_account_matches_bound_v1(p_card_id,p_owner,p_user,p_nas,p_unique,p_mac,p_start)
 OR (NOT EXISTS (SELECT 1 FROM private.radius_roaming_grants_v1 g WHERE g.bound_acctuniqueid=p_unique)
 AND NOT coalesce(p_class ~* '^(rr1:|0x7272313a)',false)
 AND EXISTS (SELECT 1 FROM public.radius_nas n WHERE n.nas_ip=host(p_nas) AND n.owner=p_owner))
$function$;

CREATE OR REPLACE FUNCTION public.radius_roaming_accounting_gate_v1(p_user text, p_nas text, p_mac text, p_class text, p_unique text, p_session text, p_status text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 t uuid:=private.radius_roaming_class_token_v1(p_class);
 g private.radius_roaming_grants_v1;
 v_nas inet;
 v_mac text:=upper(btrim(coalesce(p_mac,'')));
 v_status text:=upper(btrim(coalesce(p_status,'')));
 reserved_tag boolean:=coalesce(p_class ~* '^(rr1:|0x7272313a)',false);
BEGIN
 -- Preserve legacy accounting when no roaming token or binding exists.
 IF t IS NULL AND NOT reserved_tag THEN
   IF nullif(p_unique,'') IS NOT NULL THEN
     SELECT * INTO g FROM private.radius_roaming_grants_v1 WHERE bound_acctuniqueid=p_unique;
   END IF;
   IF g.token IS NULL THEN RETURN public.radius_is_ours(p_user,p_nas); END IF;
   -- Existing session attribution remains valid after sharing is disabled.
   t:=g.token;
 ELSIF t IS NULL THEN
   RETURN 0;
 END IF;
 IF p_user IS NULL OR p_user='' OR v_mac='' OR nullif(p_unique,'') IS NULL
    OR nullif(p_session,'') IS NULL OR v_status NOT IN ('START','INTERIM-UPDATE','STOP') THEN RETURN 0; END IF;
 BEGIN v_nas:=p_nas::inet; EXCEPTION WHEN data_exception THEN RETURN 0; END;
 IF v_nas IS NULL THEN RETURN 0; END IF;
 SELECT * INTO g FROM private.radius_roaming_grants_v1 WHERE token=t FOR UPDATE;
 IF NOT FOUND OR g.username IS DISTINCT FROM p_user OR g.visited_nas IS DISTINCT FROM v_nas
    OR g.mac IS DISTINCT FROM v_mac THEN RETURN 0; END IF;
 IF g.bound_acctuniqueid IS NOT NULL THEN
   IF g.bound_acctuniqueid=p_unique AND g.bound_acctsessionid=p_session THEN RETURN 1; END IF;
   RETURN 0;
 END IF;
 IF g.authorized_at>now()+interval '2 minutes' OR g.authorized_at<now()-interval '10 minutes' THEN RETURN 0; END IF;
 BEGIN
   UPDATE private.radius_roaming_grants_v1 SET bound_acctuniqueid=p_unique,bound_acctsessionid=p_session,bound_at=now()
   WHERE token=t AND bound_acctuniqueid IS NULL;
 EXCEPTION WHEN unique_violation THEN RETURN 0; END;
 IF NOT FOUND THEN RETURN 0; END IF;
 RETURN 1;
END $function$;
