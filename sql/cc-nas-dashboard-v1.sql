CREATE OR REPLACE FUNCTION public.cc_nas_dashboard_v1(p_q text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_tun boolean := to_regclass('public.cloud_tunnels') is not null;
begin
  perform public._central_guard('networks.view_all');
  return (
    select coalesce(jsonb_agg(x order by x.dup desc, x.network, x.name), '[]')
    from (
      select n.id, n.name, n.nas_ip, n.owner, public._cc_net_name(n.owner) network,
             n.router_id, n.coa_port, n.paused, n.updated_at,
             exists (select 1 from public.radius_nas o where o.nas_ip = n.nas_ip and o.owner <> n.owner) dup,
             case when v_tun then (
               select jsonb_build_object('tunnel_owner', t.user_id, 'mismatch', t.user_id <> n.owner, 'server', cs.name, 'public_host', t.public_host)
                 from public.cloud_tunnels t left join public.cloud_servers cs on cs.id = t.server_id
                where t.tunnel_ip = n.nas_ip limit 1
             ) end tunnel,
             (select count(*) from public.radacct a where host(a.nasipaddress) = n.nas_ip and a.acctstoptime is null
               and coalesce(a.acctupdatetime, a.acctstarttime) > now() - interval '15 minutes') online,
             (select count(*) from public.radius_auth_log l where l.owner=n.owner and l.nas_ip=n.nas_ip and l.ok and l.at >= date_trunc('day',now())) ok_today,
             (select count(*) from public.radius_auth_log l where l.owner=n.owner and l.nas_ip=n.nas_ip and not l.ok and l.at >= date_trunc('day',now())) bad_today,
             (select max(l.at) from public.radius_auth_log l where l.owner = n.owner and l.nas_ip = n.nas_ip) last_auth
        from public.radius_nas n
       where p_q is null or n.name ilike '%' || p_q || '%' or n.nas_ip ilike '%' || p_q || '%' or public._cc_net_name(n.owner) ilike '%' || p_q || '%'
    ) x
  );
end
$function$;
REVOKE ALL ON FUNCTION public.cc_nas_dashboard_v1(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cc_nas_dashboard_v1(text) TO authenticated;
