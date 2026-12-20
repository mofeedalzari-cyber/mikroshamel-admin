"""Run against local static assets only; all remote API requests are mocked.
Requires Python playwright and a Chromium binary (CHROMIUM env override).
"""
import asyncio
import functools
import http.server
import json
import os
from pathlib import Path
import threading
import time
from urllib.parse import urlsplit
from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
OWNER = "00000000-0000-4000-8000-000000000001"
PLAN = "00000000-0000-4000-8000-000000000002"

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

async def main():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT / "public")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(executable_path=os.environ.get("CHROMIUM", "/usr/bin/chromium"), args=["--no-sandbox"])
            context = await browser.new_context(service_workers="block")
            page = await context.new_page()
            failures, calls = [], []
            page.on("pageerror", lambda error: failures.append(str(error)))
            async def mock(route):
                req=route.request
                if req.method=="OPTIONS":
                    return await route.fulfill(status=204,headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"*","Access-Control-Allow-Methods":"POST,GET,OPTIONS"})
                path=urlsplit(req.url).path
                if req.url.startswith(base):
                    return await route.continue_()
                if not (path.startswith("/rest/v1/rpc/") or path=="/auth/v1/token"):
                    return await route.abort()
                method=path.rsplit("/",1)[-1]
                payload=req.post_data_json or {}
                calls.append((method,payload))
                if method=="token":
                    await asyncio.sleep(.2)
                    response={"access_token":"fresh","refresh_token":"rotated","expires_in":3600,"user":{"email":"fixture@example.invalid"}}
                elif method=="rsub_my_perms":
                    response={"role":"super_admin","central_perms":["fixture"]}
                elif method=="cc_overview":
                    response={"nodes":[{"age":0,"info":{"radius":"active"}}]}
                elif method=="rsub_notifications_list":
                    response=[]
                elif method=="radius_super_sessions":
                    if payload["p_stale"]:
                        await asyncio.sleep(.35)
                        response=[{"id":2,"username":"stale-fixture","network":"fixture","bytes_in":100,"bytes_out":200}]
                    else:
                        response=[{"id":1,"username":"active","network":"fixture","bytes_in":10,"bytes_out":20}]
                elif method=="rsub_payments_list":
                    response=[{"email":"fixture@example.invalid","status":"paid","amount_sar":10,"recorded_at":"2026-12-20"}]
                elif method=="rsub_subscriptions_list":
                    await asyncio.sleep(.35)
                    response=[{"email":"other@example.invalid","status":"active","ends_at":"2027-01-01","plan_name":"fixture"}]
                elif method=="rsub_owner_radius":
                    response={"cards":{}}
                elif method=="cc_networks":
                    response=[{"owner":OWNER,"name":"fixture"}]
                elif method=="rsub_owner_plans":
                    response=[{"id":PLAN,"name":"fixture","active":True}]
                elif method=="rsub_owner_cards2":
                    q=payload.get("p_q")
                    if q=="slow":
                        await asyncio.sleep(.45)
                    response={"rows":[{"username":q or "active","plan_name":"fixture", "status":"new","price":10}],"total":1}
                elif method=="cc_nas":
                    response=[{"owner":OWNER,"network":"fixture","paused":False},{"owner":PLAN,"network":"second","paused":False}]
                elif method=="radius_share_owner_status_v1":
                    response={"production_ready":False,"links":[]}
                else:
                    response={}
                await route.fulfill(json=response,headers={"Access-Control-Allow-Origin":"*"})
            await page.route("**/*", mock)
            await page.add_init_script("if(window.top===window)sessionStorage.setItem('ms_session', JSON.stringify({at:'old',rt:'refresh',exp:Date.now()-1000,email:'fixture@example.invalid'})); window.print=()=>{}")
            await page.goto(base+"/radius/index.html#/sessions")
            await expect(page.locator("#osRows")).to_contain_text("active")
            # A username matching a translated enum must stay unchanged.
            await page.wait_for_timeout(100)
            await expect(page.locator("#osRows b")).to_have_text("active")
            assert sum(method=="token" for method,_ in calls)==1
            # Switch active to stale; controls must not redisplay old rows.
            await page.select_option("#osKind","stale")
            await page.fill("#osQ","active")
            await expect(page.locator("#osRows")).to_contain_text("جارٍ تحميل")
            await expect(page.locator("#osExport")).to_be_disabled()
            await page.fill("#osQ","")
            await expect(page.locator("#osRows")).to_contain_text("stale-fixture")
            await expect(page.locator("[data-os-action]")).to_have_count(0)
            # Report type changes may not export old rows under the new report schema.
            await page.evaluate("location.hash='#/reports'")
            await expect(page.locator("#orRows")).to_contain_text("fixture@example.invalid")
            await page.select_option("#orKind","subscriptions")
            await page.fill("#orQ","fixture")
            await expect(page.locator("#orExport")).to_be_disabled()
            await page.fill("#orQ","")
            await expect(page.locator("#orRows")).to_contain_text("other@example.invalid")
            await page.fill("#orFrom","2028-01-01")
            await page.fill("#orTo","2027-01-01")
            await expect(page.locator("#orExport")).to_be_disabled()
            await expect(page.locator("#orSummary")).to_have_text("")
            # Rapid owner-card queries must leave the latest result visible.
            await page.evaluate(f"location.hash='#/net/{OWNER}'")
            await expect(page.locator("#ct")).to_contain_text("active")
            await page.fill("#cq","slow");await page.press("#cq","Enter")
            await page.fill("#cq","newest");await page.press("#cq","Enter")
            await expect(page.locator("#ct")).to_contain_text("newest")
            await page.wait_for_timeout(550)
            await expect(page.locator("#ct")).not_to_contain_text("slow")
            await page.locator("[data-ck]").check()
            await expect(page.locator("#cPrint")).to_be_enabled()
            await page.click("#cPrint")
            frame=page.frame_locator(".ops-print-frame")
            await expect(frame.locator(".print-grid")).to_contain_text("newest")
            await expect(frame.locator(".print-grid")).to_contain_text("غير متاحة")
            assert await frame.locator(".print-grid").evaluate("(e)=>getComputedStyle(e).display")=="grid"
            # Production gate closed, even with eligible networks.
            await page.evaluate("location.hash='#/shares'")
            await expect(page.locator("#shareActivate")).to_be_disabled()
            await page.select_option("#shareA",OWNER)
            await page.select_option("#shareB",PLAN)
            await expect(page.locator("#shareActivate")).to_be_disabled()
            # Logout removes sensitive DOM and disables old routing.
            await page.click("#logout")
            await expect(page.locator("#login")).to_be_visible()
            await expect(page.locator("#view")).to_be_empty()
            await page.evaluate("location.hash='#/net/other'")
            await page.wait_for_timeout(100)
            await expect(page.locator("#view")).to_be_empty()
            assert await page.evaluate("sessionStorage.getItem('ms_session')") is None
            assert not failures, failures
            # Exercise new login after logging out.
            await page.fill("#lemail","fixture@example.invalid")
            await page.fill("#lpass","example-password")
            await page.evaluate("location.hash='#/sessions'")
            await page.click("#lgo")
            await expect(page.locator("#app")).to_be_visible()
            await expect(page.locator("#osRows")).to_contain_text("active")
            assert not failures, failures
            await browser.close()
            print("Browser regression: refresh, session filters, reports, card races, print stylesheet, release gate, logout and login passed.")
    finally:
        server.shutdown()
if __name__=="__main__":
    asyncio.run(main())
