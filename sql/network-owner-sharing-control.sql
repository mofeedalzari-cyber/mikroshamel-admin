-- STAGED ONLY: owner-level roaming control; not a production release.
-- No networks are enabled by this script. Runtime adapters must be completed
-- before release readiness may be certified. Apply via a reviewed migration.
BEGIN;

CREATE TABLE private.radius_roaming_owner_release_v1 (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  production_ready boolean NOT NULL DEFAULT false
);
INSERT INTO private.radius_roaming_owner_release_v1(singleton) VALUES (true);
ALTER TABLE private.radius_roaming_owner_release_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.radius_roaming_owner_release_v1 FROM PUBLIC, anon, authenticated;

CREATE TABLE private.radius_roaming_owner_links_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_a uuid NOT NULL,
  owner_b uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  changed_at timestamptz NOT NULL DEFAULT now(),
  changed_by uuid NOT NULL,
  CONSTRAINT canonical_owner_pair CHECK (owner_a < owner_b),
  UNIQUE(owner_a,owner_b)
);
ALTER TABLE private.radius_roaming_owner_links_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.radius_roaming_owner_links_v1 FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.roaming_owner_ready_v1()
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce((SELECT production_ready FROM private.radius_roaming_owner_release_v1 WHERE singleton),false)
$$;

CREATE FUNCTION private.roaming_owner_preflight_v1(p_owner_a uuid,p_owner_b uuid)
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
  RETURN jsonb_build_object('ok',true,'routers_a',a_count,'routers_b',b_count,'cards_a',a_cards,
    'cards_b',b_cards,'duplicate_usernames',conflicts,'occupied',occupied,
    'production_ready',private.roaming_owner_ready_v1());
END $$;

CREATE FUNCTION public.radius_share_owner_preflight_v1(p_owner_a uuid,p_owner_b uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_admin(),false) THEN
    RAISE EXCEPTION 'central administrator only' USING ERRCODE='42501';
  END IF;
  RETURN private.roaming_owner_preflight_v1(p_owner_a,p_owner_b);
END $$;

CREATE FUNCTION public.radius_share_owner_status_v1()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_admin(),false) THEN
    RAISE EXCEPTION 'central administrator only' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object('production_ready',private.roaming_owner_ready_v1(),
    'links',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'owner_a',l.owner_a,
      'owner_b',l.owner_b,'name_a',public._cc_net_name(l.owner_a),'name_b',public._cc_net_name(l.owner_b),
      'enabled',l.enabled,'changed_at',l.changed_at) ORDER BY l.changed_at DESC)
      FROM private.radius_roaming_owner_links_v1 l),'[]'::jsonb));
END $$;

CREATE FUNCTION public.radius_share_owner_set_v1(p_owner_a uuid,p_owner_b uuid,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid:=least(p_owner_a,p_owner_b); b uuid:=greatest(p_owner_a,p_owner_b);
  chk jsonb; link_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_admin(),false) THEN
    RAISE EXCEPTION 'central administrator only' USING ERRCODE='42501';
  END IF;
  IF p_owner_a IS NULL OR p_owner_b IS NULL OR a=b OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'invalid network pair or state';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('radius-roaming-owner-control-v1',0));
  IF NOT p_enabled THEN
    UPDATE private.radius_roaming_owner_links_v1 SET enabled=false,changed_at=now(),changed_by=auth.uid()
      WHERE owner_a=a AND owner_b=b RETURNING id INTO link_id;
    RETURN jsonb_build_object('ok',true,'id',link_id,'enabled',false);
  END IF;
  IF NOT private.roaming_owner_ready_v1() THEN RAISE EXCEPTION 'ROAMING_OWNER_RELEASE_NOT_READY'; END IF;
  chk:=private.roaming_owner_preflight_v1(p_owner_a,p_owner_b);
  IF (chk->>'duplicate_usernames')::bigint IS DISTINCT FROM 0::bigint THEN
    RAISE EXCEPTION 'توجد أرقام كروت متعارضة';
  END IF;
  IF (chk->>'occupied')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'إحدى الشبكتين مرتبطة بشبكة أخرى';
  END IF;
  INSERT INTO private.radius_roaming_owner_links_v1(owner_a,owner_b,enabled,changed_by)
    VALUES(a,b,true,auth.uid())
    ON CONFLICT(owner_a,owner_b) DO UPDATE SET enabled=true,changed_at=now(),changed_by=auth.uid()
    RETURNING id INTO link_id;
  RETURN jsonb_build_object('ok',true,'id',link_id,'enabled',true);
END $$;

-- Read-only resolver for the future FreeRADIUS adapters. No bridge is replaced
-- here: original authentication and accounting paths remain untouched.
CREATE FUNCTION private.roaming_owner_remote_resolve_v1(p_user text,p_nas text)
RETURNS TABLE(link_id uuid,card_id bigint,card_owner uuid)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH local_nas AS (
    SELECT n.owner FROM public.radius_nas n
    WHERE n.nas_ip=p_nas AND n.paused IS FALSE
      AND public._radius_owner(p_nas)=n.owner
      AND (SELECT count(*) FROM public.radius_nas z WHERE z.nas_ip=p_nas)=1
  ), candidates AS (
    SELECT l.id,c.id AS cid,c.owner
    FROM local_nas n
    JOIN private.radius_roaming_owner_links_v1 l ON l.enabled AND n.owner IN(l.owner_a,l.owner_b)
    JOIN public.radius_cards c ON c.owner=CASE WHEN n.owner=l.owner_a THEN l.owner_b ELSE l.owner_a END
      AND c.username=p_user
    WHERE private.roaming_owner_ready_v1()
      AND nullif(p_user,'') IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM public.radius_cards own WHERE own.owner=n.owner AND own.username=p_user)
  )
  SELECT id,cid,owner FROM candidates WHERE (SELECT count(*) FROM candidates)=1
$$;

REVOKE ALL ON FUNCTION private.roaming_owner_ready_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.roaming_owner_preflight_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.roaming_owner_remote_resolve_v1(text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.radius_share_owner_preflight_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.radius_share_owner_status_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.radius_share_owner_set_v1(uuid,uuid,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radius_share_owner_preflight_v1(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.radius_share_owner_status_v1() TO authenticated;
GRANT EXECUTE ON FUNCTION public.radius_share_owner_set_v1(uuid,uuid,boolean) TO authenticated;
COMMIT;
