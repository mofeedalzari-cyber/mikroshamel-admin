-- Preserve existing owner-scoped RPC signatures and permissions.
-- Include roaming accounting for active links and historical grants, even after disabling a link.
CREATE OR REPLACE FUNCTION public.radius_card_usage()
 RETURNS TABLE(username text, bytes bigint, seconds bigint, last_seen timestamp with time zone, online boolean, mac text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET work_mem TO '16MB'
AS $function$
DECLARE v_owner uuid := auth.uid();
BEGIN
 IF EXISTS(SELECT 1 FROM private.radius_roaming_pilot_control_v1 g WHERE g.card_owner=v_owner)
 OR EXISTS(SELECT 1 FROM private.radius_roaming_owner_links_v1 l WHERE l.enabled AND (l.owner_a=v_owner OR l.owner_b=v_owner))
 OR EXISTS(SELECT 1 FROM private.radius_roaming_grants_v1 g WHERE g.card_owner=v_owner AND g.bound_acctuniqueid IS NOT NULL) THEN
  RETURN QUERY SELECT x.* FROM private.roaming_candidateradius_card_usage_v1() x;
 ELSE
  RETURN QUERY SELECT x.* FROM private.roaming_legacy_radius_card_usage_v1() x;
 END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.radius_active_info(p_users text[])
 RETURNS TABLE(username text, plan text, note text, bytes_left bigint, used_closed bigint, rate text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_owner uuid := auth.uid();
BEGIN
 IF EXISTS(SELECT 1 FROM private.radius_roaming_pilot_control_v1 g WHERE g.card_owner=v_owner)
 OR EXISTS(SELECT 1 FROM private.radius_roaming_owner_links_v1 l WHERE l.enabled AND (l.owner_a=v_owner OR l.owner_b=v_owner))
 OR EXISTS(SELECT 1 FROM private.radius_roaming_grants_v1 g WHERE g.card_owner=v_owner AND g.bound_acctuniqueid IS NOT NULL) THEN
  RETURN QUERY SELECT x.* FROM private.roaming_candidateradius_active_info_v1(p_users) x;
 ELSE
  RETURN QUERY SELECT x.* FROM private.roaming_legacy_radius_active_info_v1(p_users) x;
 END IF;
END $function$;
