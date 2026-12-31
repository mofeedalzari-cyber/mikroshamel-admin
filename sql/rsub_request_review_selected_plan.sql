-- Candidate migration: apply only to MikroAdmin after integration tests.
-- Existing approval RPC and its permissions remain unchanged.
begin;
create or replace function public.rsub_request_review_selected_plan(
  p_id uuid, p_plan_code text, p_expected_price numeric,
  p_pay_status text, p_pay_method text default null,
  p_pay_ref text default null, p_pay_amount numeric default null,
  p_waive_reason text default null
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare
  me uuid := auth.uid();
  r public.rsub_requests;
  pl public.rsub_plans;
  original_plan public.rsub_plans;
  cur public.rsub_subscriptions;
  eff text;
  chosen_kind text;
  result jsonb;
  tiers text[] := array['trial','basic','growth','pro','enterprise','starter','standard','advanced','professional','business'];
  cur_tier text;
begin
  if me is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not public.rsub_has_perm('subscription_requests.review')
     or not public.rsub_has_perm('subscription_requests.approve')
     or not public.rsub_has_perm('subscriptions.create') then
    return public._rsub_fail('request.approve', null, 'forbidden', 'لا تملك صلاحية تغيير الباقة عند قبول الطلب');
  end if;
  select * into r from public.rsub_requests where id = p_id for update;
  if r.id is null then
    return public._rsub_fail('request.approve', null, 'not_found', 'الطلب غير موجود', 'failed');
  end if;
  select * into original_plan from public.rsub_plans where id = r.plan_id;
  if r.status = 'approved' and original_plan.code = p_plan_code
     and r.price_sar is not distinct from p_expected_price then
    return jsonb_build_object('ok',true,'deduped',true,'subscription_id',r.subscription_id);
  end if;
  if r.status <> 'pending' then
    return public._rsub_fail('request.approve', r.owner, 'not_pending', 'الطلب ليس قيد المراجعة', 'failed');
  end if;
  if original_plan.code = p_plan_code then
    if r.price_sar is distinct from p_expected_price then
      return public._rsub_fail('request.approve', r.owner, 'price_changed', 'تغير سعر الطلب؛ حدّث الصفحة', 'failed');
    end if;
    return public.rsub_request_review(p_id,true,null,p_pay_status,p_pay_method,p_pay_ref,p_pay_amount,p_waive_reason);
  end if;
  select * into pl from public.rsub_plans where code = p_plan_code and active for share;
  if pl.id is null or pl.billing = 'trial' then
    return public._rsub_fail('request.approve', r.owner, 'plan_unavailable', 'اختر باقة مدفوعة نشطة؛ لا تُمنح تجربة جديدة من هذه النافذة', 'failed');
  end if;
  if p_expected_price is distinct from pl.price_sar then
    return public._rsub_fail('request.approve', r.owner, 'price_changed', 'تغير سعر الباقة؛ حدّث الصفحة', 'failed');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('rsub:' || r.owner::text, 7));
  cur := public._rsub_current(r.owner);
  eff := case when cur.id is null then null else public.rsub_effective_status(cur) end;
  chosen_kind := case when cur.id is null then 'new' else 'renew' end;
  if cur.id is not null and eff in ('active','trialing','suspended') then
    select tier into cur_tier from public.rsub_plans where id=cur.plan_id;
    if pl.tier is distinct from cur_tier then
      if coalesce(array_position(tiers,pl.tier) > array_position(tiers,cur_tier),false) then
        chosen_kind := 'upgrade';
      else
        return public._rsub_fail('request.approve',r.owner,'downgrade_blocked','لا يمكن تخفيض باقة اشتراك ساري','failed');
      end if;
    end if;
  end if;
  -- Change the pending request within this transaction only. Existing approval
  -- performs payment authorization, activation, accounting and notifications.
  update public.rsub_requests set plan_id=pl.id, price_sar=pl.price_sar, kind=chosen_kind where id=r.id;
  result := public.rsub_request_review(p_id,true,null,p_pay_status,p_pay_method,p_pay_ref,p_pay_amount,p_waive_reason);
  if not coalesce((result->>'ok')::boolean,false) then
    update public.rsub_requests set plan_id=r.plan_id, price_sar=r.price_sar, kind=r.kind where id=r.id;
    return result;
  end if;
  perform public._rsub_audit('request.plan_override',r.owner,'rsub_requests',r.id::text,
    jsonb_build_object('plan',original_plan.code,'price',r.price_sar,'kind',r.kind),
    jsonb_build_object('plan',pl.code,'price',pl.price_sar,'kind',chosen_kind),'success');
  return result;
end
$function$;
revoke all on function public.rsub_request_review_selected_plan(uuid,text,numeric,text,text,text,numeric,text) from public, anon;
grant execute on function public.rsub_request_review_selected_plan(uuid,text,numeric,text,text,text,numeric,text) to authenticated, service_role;
commit;
