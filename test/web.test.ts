import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { writeLog } from "../src/activity";
import { addBlock } from "../src/blocklist";
import { clearConfigCache, listVersions, loadConfig } from "../src/store";
import { makeToken } from "../src/token";
import { clearKv, testEnv } from "./helpers";

const env = testEnv();
const BASE = "https://api.vmd1.dev/v1/mail";
const get = (path: string, init?: RequestInit) => worker.fetch(new Request(`${BASE}${path}`, init), env);

async function login() {
  const res = await get("/admin/login", {
    method: "POST",
    body: new URLSearchParams({ password: "hunter2" }),
    headers: { "cf-connecting-ip": "1.1.1.1" },
  });
  expect(res.status).toBe(303);
  const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
  const page = await (await get("/admin/rules", { headers: { cookie } })).text();
  const csrf = page.match(/name="csrf" value="([0-9a-f]+)"/)![1]!;
  return { cookie, csrf };
}
const post = (path: string, s: { cookie: string; csrf: string }, fields: Record<string, string>, csrf = s.csrf) =>
  get(path, { method: "POST", headers: { cookie: s.cookie }, body: new URLSearchParams({ csrf, ...fields }) });

beforeEach(async () => {
  await clearKv(env.DB);
  clearConfigCache();
});

describe("public links", () => {
  it("serves Active at the root", async () => expect(await (await get("/")).text()).toBe("Active"));
  it("unsub blocks the sender with a valid token and offers undo", async () => {
    const token = await makeToken(env.ADMIN_SECRET, "unsub", "a@x.com");
    const res = await get(`/unsub?sender=a%40x.com&token=${token}`);
    expect(res.status).toBe(200);
    expect(await env.DB.get("block:a@x.com")).toBeTruthy();
    const body = await res.text();
    expect(body).toContain("/unblock?sender=a%40x.com");
    const undo = body.match(/href="([^"]+)"/)![1]!.replaceAll("&amp;", "&");
    await worker.fetch(new Request(`https://api.vmd1.dev${undo}`), env);
    expect(await env.DB.get("block:a@x.com")).toBeNull();
  });
  it("rejects bad tokens", async () => {
    expect((await get("/unsub?sender=a%40x.com&token=nope")).status).toBe(403);
    expect((await get("/view-failed?id=1&token=nope")).status).toBe(403);
  });
  it("shows stored failed emails, escaped", async () => {
    await env.DB.put("failed-email:1", JSON.stringify({ subject: "<script>x</script>", raw: "<b>" }));
    const token = await makeToken(env.ADMIN_SECRET, "view-failed", "1");
    const text = await (await get(`/view-failed?id=1&token=${token}`)).text();
    expect(text).toContain("&lt;script&gt;");
    expect(text).not.toContain("<script>x");
    const missing = await makeToken(env.ADMIN_SECRET, "view-failed", "2");
    expect((await get(`/view-failed?id=2&token=${missing}`)).status).toBe(404);
  });
});

describe("admin auth", () => {
  it("shows login when unauthenticated and blocks pages and posts", async () => {
    expect((await get("/admin/rules")).status).toBe(401);
    expect((await get("/admin/rules/save", { method: "POST", body: new URLSearchParams() })).status).toBe(401);
  });
  it("rejects wrong password and rate limits after 5 failures", async () => {
    const attempt = () => get("/admin/login", { method: "POST", body: new URLSearchParams({ password: "bad" }), headers: { "cf-connecting-ip": "9.9.9.9" } });
    for (let i = 0; i < 5; i++) expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
  });
  it("sets a hardened cookie and CSP", async () => {
    const res = await get("/admin/login", { method: "POST", body: new URLSearchParams({ password: "hunter2" }) });
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    const s = await login();
    const page = await get("/admin/rules", { headers: { cookie: s.cookie } });
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
  });
  it("rejects POSTs with a bad CSRF token and forged cookies", async () => {
    const s = await login();
    expect((await post("/admin/blocklist/add", s, { target: "x.com" }, "wrong")).status).toBe(403);
    expect((await get("/admin/rules", { headers: { cookie: "vmd1_session=abc.def" } })).status).toBe(401);
  });
});

describe("admin actions", () => {
  it("creates, toggles, moves and deletes rules with versioning and rollback", async () => {
    const s = await login();
    const mk = (name: string) => post("/admin/rules/save", s, { id: "", name, enabled: "on", recipient_type: "glob", recipient_value: `${name}@*`, forward: "a@example.com", ntfy: "" });
    expect((await mk("one")).headers.get("location")).toContain("ok=");
    await mk("two");
    let cfg = await loadConfig(env.DB, { fresh: true });
    expect(cfg.rules.map((r) => r.name)).toEqual(["one", "two"]);
    await post("/admin/rules/move", s, { id: cfg.rules[1]!.id, dir: "up" });
    await post("/admin/rules/toggle", s, { id: cfg.rules[0]!.id });
    cfg = await loadConfig(env.DB, { fresh: true });
    expect(cfg.rules.map((r) => r.name)).toEqual(["two", "one"]);
    expect(cfg.rules.find((r) => r.name === "one")!.enabled).toBe(false);
    expect((await listVersions(env.DB)).length).toBe(4);
    await post("/admin/history/rollback", s, { version: "2" });
    cfg = await loadConfig(env.DB, { fresh: true });
    expect(cfg.rules.map((r) => r.name)).toEqual(["one", "two"]);
    await post("/admin/rules/delete", s, { id: cfg.rules[0]!.id });
    expect((await loadConfig(env.DB, { fresh: true })).rules).toHaveLength(1);
  });
  it("refuses invalid rules without saving", async () => {
    const s = await login();
    const res = await post("/admin/rules/save", s, { id: "", name: "bad", enabled: "on", recipient_type: "regex", recipient_value: "(a+)+", forward: "a@example.com" });
    expect(res.headers.get("location")).toContain("err=");
    expect((await loadConfig(env.DB, { fresh: true })).rules).toHaveLength(0);
  });
  it("manages the blocklist, aliases, internal settings and import", async () => {
    const s = await login();
    await post("/admin/blocklist/add", s, { target: "Spam.com", reason: "r" });
    expect(await env.DB.get("block:*@spam.com")).toBeTruthy();
    expect(await (await get("/admin/blocklist", { headers: { cookie: s.cookie } })).text()).toContain("spam.com");
    await post("/admin/blocklist/remove", s, { target: "spam.com" });
    expect(await env.DB.get("block:*@spam.com")).toBeNull();

    await addBlock(env.DB, "z@z.com", "r", "t");
    await post("/admin/aliases/kill", s, { address: "A+max.1@vmd1.dev" });
    expect(await env.DB.get("kill:a+max.1@vmd1.dev")).toBeTruthy();
    await post("/admin/aliases/revive", s, { address: "a+max.1@vmd1.dev" });
    expect(await env.DB.get("kill:a+max.1@vmd1.dev")).toBeNull();

    await post("/admin/internal/save", s, { enabled: "on", prefix: "internal", kinds: "fwds, cc", inbox: "me@example.com", auth: "strict", ownSenders: "Me@Work.com\nb@c.com" });
    const cfg = await loadConfig(env.DB, { fresh: true });
    expect(cfg.internal).toMatchObject({ enabled: true, kinds: ["fwds", "cc"], auth: "strict", ownSenders: ["me@work.com", "b@c.com"] });

    await post("/admin/addresses/save", s, { map: "1009 = me@example.com\nbad line" });
    expect((await loadConfig(env.DB, { fresh: true })).addressMap).toEqual({ "1009": "me@example.com" });

    const bad = await post("/admin/config/import", s, { json: "{" });
    expect(bad.headers.get("location")).toContain("err=");
  });
  it("renders every page including tester and alias builder", async () => {
    const s = await login();
    for (const p of ["activity", "rules", "rules/edit", "addresses", "internal", "blocklist", "aliases", "history", "config", "tester"]) {
      const res = await get(`/admin/${p}`, { headers: { cookie: s.cookie } });
      expect(res.status, p).toBe(200);
    }
    const alias = await (await get("/admin/aliases?local=shop&domain=vmd1.dev&max=3&exp=2027-01-02", { headers: { cookie: s.cookie } })).text();
    expect(alias).toContain("shop+exp.02012027_max.3@vmd1.dev");
    const t = await (await get("/admin/tester?sender=a@b.com&recipient=x%2Bexp.01012020@vmd1.dev", { headers: { cookie: s.cookie } })).text();
    expect(t).toContain("expired");
    expect((await get("/admin/nope", { headers: { cookie: s.cookie } })).status).toBe(404);
  });
});

describe("userscript api", () => {
  const api = (path: string, init: RequestInit & { token?: string } = {}) =>
    get(path, { ...init, headers: { authorization: `Bearer ${init.token ?? "api-token"}`, origin: "https://mail.google.com", "content-type": "application/json" } });
  it("requires the bearer token and answers CORS preflight only for Gmail", async () => {
    expect((await api("/api/status", { token: "nope" })).status).toBe(401);
    const ok = await get("/api/block", { method: "OPTIONS", headers: { origin: "https://mail.google.com" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://mail.google.com");
    const evil = await get("/api/block", { method: "OPTIONS", headers: { origin: "https://evil.com" } });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });
  it("blocks, reports status, unblocks and kills aliases", async () => {
    await api("/api/block", { method: "POST", body: JSON.stringify({ target: "News@x.com" }) });
    const st = await (await api("/api/status?sender=news%40x.com&recipient=a%40vmd1.dev")).json<{ blocked: string | null; killed: boolean }>();
    expect(st.blocked).toBe("block:news@x.com");
    await api("/api/block", { method: "POST", body: JSON.stringify({ target: "x.com" }) });
    expect(await env.DB.get("block:*@x.com")).toBeTruthy();
    await api("/api/unblock", { method: "POST", body: JSON.stringify({ target: "news@x.com" }) });
    await api("/api/kill", { method: "POST", body: JSON.stringify({ recipient: "a@vmd1.dev" }) });
    expect((await (await api("/api/status?recipient=a%40vmd1.dev")).json<{ killed: boolean }>()).killed).toBe(true);
    await api("/api/revive", { method: "POST", body: JSON.stringify({ recipient: "a@vmd1.dev" }) });
    expect(await env.DB.get("kill:a@vmd1.dev")).toBeNull();
    expect((await api("/api/nothing", { method: "POST", body: "{}" })).status).toBe(404);
  });
  it("reports sender history and alias details in /api/status", async () => {
    const to = "shop+fwd.1009_exp.01012099_max.3_only.amazon.com@vmd1.dev";
    const base = { subject: "s", targets: [] as string[] };
    await writeLog(env.DB, { ...base, at: "2026-12-14T10:00:00.000Z", sender: "n@amazon.com", recipient: to, outcome: "forwarded" });
    await writeLog(env.DB, { ...base, at: "2026-12-15T10:00:00.000Z", sender: "n@amazon.com", recipient: to, outcome: "rejected", reason: "x" });
    await env.DB.put(`count:${to}`, "2");
    const res = await api(`/api/status?sender=n%40amazon.com&recipient=${encodeURIComponent(to)}`);
    const body = await res.json<{
      senderStats: { delivered: number; rejected: number; failed: number; last: string | null };
      aliasStats: { uses: number; maxUses: number; expires: string; onlyDomain: string; messages: number };
    }>();
    expect(body.senderStats).toMatchObject({ delivered: 1, rejected: 1, failed: 0 });
    expect(body.senderStats.last).toBeTruthy();
    expect(body.aliasStats).toMatchObject({ uses: 2, maxUses: 3, onlyDomain: "amazon.com", messages: 2 });
    expect(body.aliasStats.expires).toBe("2099-01-01T23:59:59.000Z");
    const none = await (await api("/api/status")).json<{ senderStats: unknown; aliasStats: unknown }>();
    expect(none.senderStats).toBeNull();
    expect(none.aliasStats).toBeNull();
  });
  it("counts sender history by From address as well as envelope sender", async () => {
    const base = { subject: "s", targets: [] as string[], recipient: "n@vmd1.dev", outcome: "forwarded" as const };
    await writeLog(env.DB, { ...base, at: "2026-12-15T10:00:00.000Z", sender: "x1@bounce.shop.com", from: "noreply@shop.com" });
    const res = await api("/api/status?sender=noreply%40shop.com");
    const body = await res.json<{ senderStats: { delivered: number } }>();
    expect(body.senderStats.delivered).toBe(1);
  });
  it("is disabled when no API_TOKEN is configured", async () => {
    const res = await worker.fetch(new Request(`${BASE}/api/status`, { headers: { authorization: "Bearer undefined" } }), { ...env, API_TOKEN: undefined });
    expect(res.status).toBe(401);
  });
});
