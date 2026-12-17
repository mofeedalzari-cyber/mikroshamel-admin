-- Synthetic integration assertions. Run ONLY after roaming-fixture.sql.
BEGIN;
SELECT set_config('test.admin','00000000-0000-4000-8000-000000000099',true);
INSERT INTO public.radius_nas(id,owner,nas_ip) VALUES
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','192.0.2.1'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000002','192.0.2.2'),
 ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000003','192.0.2.3');
INSERT INTO public.radius_plans(id,owner,shared_users,service,active,rate_down,rate_up,uptime_minutes,data_mb) VALUES
 ('20000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001',1,'hotspot',true,'4M','1M',60,100),
 ('20000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000002',1,'hotspot',true,'2M','1M',30,50);
INSERT INTO public.radius_cards(id,owner,username,password,plan_id) VALUES
 (1,'00000000-0000-4000-8000-000000000001','fixture-a','fixture-password-a','20000000-0000-4000-8000-000000000001'),
 (2,'00000000-0000-4000-8000-000000000002','fixture-b','fixture-password-b','20000000-0000-4000-8000-000000000002');
DO $$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; b uuid:='00000000-0000-4000-8000-000000000002'; rejected boolean:=false; x jsonb; token text; m text:='02:00:00:00:00:01'; remain bigint;
BEGIN
 IF private.roaming_owner_ready_v1() THEN RAISE EXCEPTION 'release not closed'; END IF;
 BEGIN
  PERFORM public.radius_share_owner_set_v1(a,b,true);
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE '%ROAMING_OWNER_RELEASE_NOT_READY%' THEN RAISE; END IF;
  rejected:=true;
 END;
 IF NOT rejected THEN RAISE EXCEPTION 'activation before release'; END IF;
 -- This flag is changed ONLY inside the disposable CI fixture transaction.
 UPDATE private.radius_roaming_owner_release_v1 SET production_ready=true WHERE singleton;
 x:=public.radius_share_owner_set_v1(a,b,true);
 IF x->>'enabled' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'enable failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.radius_roaming_check_bridge_v1('fixture-a','192.0.2.2',m) WHERE attribute='Cleartext-Password' AND value='fixture-password-a') THEN RAISE EXCEPTION 'A to B'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.radius_roaming_check_bridge_v1('fixture-b','192.0.2.1',m) WHERE attribute='Cleartext-Password' AND value='fixture-password-b') THEN RAISE EXCEPTION 'B to A'; END IF;
 IF EXISTS(SELECT 1 FROM public.radius_roaming_check_bridge_v1('fixture-a','192.0.2.3',m)) THEN RAISE EXCEPTION 'unrelated network leak'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.radius_roaming_reply_bridge_v1('fixture-a','192.0.2.2',m) WHERE attribute='Mikrotik-Rate-Limit' AND value='1M/4M') THEN RAISE EXCEPTION 'rate'; END IF;
 token:=public.radius_roaming_finish_bridge_v1('fixture-a','192.0.2.2',m,'1','fixture-session');
 IF token NOT LIKE 'rr1:%' THEN RAISE EXCEPTION 'grant failed: %',token; END IF;
 IF public.radius_roaming_finish_bridge_v1('fixture-a','192.0.2.1',m,'2','other') LIKE 'rr1:%' THEN RAISE EXCEPTION 'duplicate session'; END IF;
 IF public.radius_roaming_accounting_gate_v1('fixture-a','192.0.2.2',m,token,'fixture-unique','fixture-session','Start')<>1 THEN RAISE EXCEPTION 'account start'; END IF;
 INSERT INTO public.radacct(username,nasipaddress,acctuniqueid,acctsessiontime,acctinputoctets,acctoutputoctets,acctstarttime,acctupdatetime,acctstoptime,class,callingstationid)
 VALUES('fixture-a','192.0.2.2','fixture-unique',180,1048576,2097152,now(),now(),now(),token,m);
 SELECT bytes_left INTO remain FROM private.roaming_owner_state_v1(1,a,'fixture-a','192.0.2.1',m);
 IF remain IS DISTINCT FROM 97*1048576::bigint THEN RAISE EXCEPTION 'original owner usage: %',remain; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.radius_roaming_reply_bridge_v1('fixture-a','192.0.2.1',m) WHERE attribute='Session-Timeout' AND value='3420') THEN RAISE EXCEPTION 'time usage'; END IF;
 x:=public.radius_share_owner_set_v1(a,b,false);
 IF x->>'enabled' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'disable failed'; END IF;
 IF EXISTS(SELECT 1 FROM public.radius_roaming_check_bridge_v1('fixture-a','192.0.2.2',m)) THEN RAISE EXCEPTION 'remote after disable'; END IF;
 IF public.radius_roaming_accounting_gate_v1('fixture-a','192.0.2.2',m,token,'fixture-unique','fixture-session','Stop')<>1 THEN RAISE EXCEPTION 'account stop after disable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.radius_roaming_check_bridge_v1('fixture-a','192.0.2.1',m) WHERE attribute='Cleartext-Password') THEN RAISE EXCEPTION 'home login'; END IF;
END $$;
ROLLBACK;
