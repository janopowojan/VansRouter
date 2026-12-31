// WorkBuddy daily check-in — port of FXmonkey/workbuddy_auto_checkin's
// `run_checkin` (wb_auto.py) onto 9Router's own WorkBuddy connections.
//
// Why this is a thin port: 9Router already owns the hard parts the upstream
// script works around — device-code OAuth, background token refresh and
// at-rest encrypted credentials for the `workbuddy` / `workbuddy-cn`
// providers. The check-in itself is two POSTs on the same host the quota
// tracker already talks to (/v2/billing/meter/*):
//   POST /v2/billing/meter/checkin-activity-status  → today's state
//   POST /v2/billing/meter/daily-checkin            → claim (idempotent)
//
// The upstream script targets copilot.tencent.com (CodeBuddy CN host); here
// the host comes from each provider's registry entry, like the usage
// handler in open-sse/services/usage/workbuddy.js. CodeBuddy intl/CN speak
// the same billing-meter protocol, so they are covered by the same port.
//
// Scheduler shape mirrors autoBackup: one timer chain per process, a
// startup delay, hourly checks, unref'd timers. The upstream runs 3 slots a
// day as cron backup; here the check-in is idempotent server-side, so one
// run per ~5h window (plus a catch-up pass shortly after boot) is enough —
// every run re-reads status first and never double-claims.

import { getProviderConnections } from "@/lib/db/repos/connectionsRepo.js";
import { getSettings } from "@/lib/localDb";
import { makeKv } from "@/lib/db/helpers/kvStore.js";
import { PROVIDERS } from "open-sse/providers/index.js";

const kv = makeKv("workbuddy-checkin");

// WorkBuddy and CodeBuddy (intl + CN) share Tencent's billing-meter API;
// the check-in endpoints exist on all four hosts (verified: unauthenticated
// POST → 401 invalid_token vs 404 for unknown routes). Whether the daily
// activity is active for a given account is reported per connection
// (INACTIVE is a normal result, not an error).
export const CHECKIN_PROVIDERS = ["workbuddy", "workbuddy-cn", "codebuddy-intl", "codebuddy-cn"];
const PROVIDER_ALIASES = { wb: "workbuddy", wbcn: "workbuddy-cn", cbai: "codebuddy-intl", cb: "codebuddy-cn" };
const FALLBACK_HOSTS = {
  workbuddy: "https://www.workbuddy.ai",
  "workbuddy-cn": "https://www.workbuddy.cn",
  "codebuddy-intl": "https://www.codebuddy.ai",
  "codebuddy-cn": "https://copilot.tencent.com",
};

const REQUEST_TIMEOUT_MS = 20_000;
const SLOT_MS = 5 * 60 * 60 * 1000; // upstream uses 3 slots/day; 5h ≈ same cadence
const TICK_MS = 60 * 60 * 1000;
const STARTUP_DELAY_MS = 120 * 1000;
const ACCOUNT_GAP_MS = 1500;

export function canonicalCheckinProvider(provider) {
  const p = String(provider || "").toLowerCase();
  return PROVIDER_ALIASES[p] || p;
}

export function checkinHost(provider) {
  const canonical = canonicalCheckinProvider(provider);
  const base = PROVIDERS[canonical]?.oauth?.baseUrl || PROVIDERS[canonical]?.usage?.url;
  if (base) {
    try { return new URL(base).origin; } catch { /* fall through */ }
  }
  return FALLBACK_HOSTS[canonical] || null;
}

function providerHeaders(canonical) {
  return { ...(PROVIDERS[canonical]?.headers || {}), "User-Agent": PROVIDERS[canonical]?.headers?.["User-Agent"] || "WorkBuddy" };
}

// Tencent wraps every response in {code, msg, data}; business fields live in
// `data`. Same unwrap as the upstream script.
export function unwrap(body) {
  if (body && typeof body === "object" && body.data && typeof body.data === "object") return body.data;
  return body && typeof body === "object" ? body : {};
}

function alreadyCheckedInBody(body) {
  if (!body || typeof body !== "object") return false;
  return body.code === 10001 || String(body.msg || "").includes("已签");
}

function fmtAlready(status, via = "Today already checked in") {
  const parts = [];
  if (status.today_credit != null) parts.push(`today +${status.today_credit}`);
  if (status.streak_days != null) parts.push(`streak ${status.streak_days}d`);
  if (status.total_credits != null) parts.push(`total ${status.total_credits} credits`);
  return parts.length ? `${via} (${parts.join(", ")})` : via;
}

async function postJson(fetchFn, url, headers) {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", Accept: "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

/**
 * Daily check-in for one access token. Pure HTTP: injectable fetchFn for
 * tests. Returns a result object — never throws for upstream/network
 * failures (those are results, like the upstream `NETWORK`/`AUTH` codes).
 */
export async function runCheckin({ provider, token, fetchFn = fetch, logger = console } = {}) {
  const canonical = canonicalCheckinProvider(provider);
  const host = checkinHost(canonical);
  if (!host) return { result: "ERROR", ok: false, report: `Unknown check-in provider: ${provider}` };
  if (!token) return { result: "AUTH", ok: false, report: "No access token available for this connection" };

  const headers = { ...providerHeaders(canonical), Authorization: `Bearer ${token}` };
  const log = (m) => { try { logger.log?.(m); } catch { /* logging must never break check-in */ } };

  let statusRes;
  try {
    statusRes = await postJson(fetchFn, `${host}/v2/billing/meter/checkin-activity-status`, headers);
  } catch (e) {
    log(`[workbuddy-checkin] status request failed: ${e?.name || "Error"}`);
    return { result: "NETWORK", ok: false, report: "Network unreachable, check-in not completed" };
  }

  if (statusRes.status === 401 || statusRes.status === 403) {
    return { result: "AUTH", ok: false, report: `Auth rejected (HTTP ${statusRes.status}); reconnect the provider` };
  }
  if (statusRes.status < 200 || statusRes.status >= 300) {
    return { result: "ERROR", ok: false, report: `Status endpoint error (HTTP ${statusRes.status})` };
  }

  const status = unwrap(statusRes.body);
  if (status.active === false) {
    const name = status.activity_name ? ` (${status.activity_name})` : "";
    return { result: "INACTIVE", ok: true, report: `Check-in activity not active${name}` };
  }
  if (status.today_checked_in === true || status.today_checked_in === 1) {
    return { result: "ALREADY", ok: true, report: fmtAlready(status), ...creditFields(status) };
  }

  let claimRes;
  try {
    claimRes = await postJson(fetchFn, `${host}/v2/billing/meter/daily-checkin`, headers);
  } catch {
    return { result: "NETWORK", ok: false, report: "Claim request did not reach the server" };
  }

  if (claimRes.status === 401 || claimRes.status === 403) {
    return { result: "AUTH", ok: false, report: `Auth rejected (HTTP ${claimRes.status}); reconnect the provider` };
  }

  if (alreadyCheckedInBody(claimRes.body)) {
    const fresh = await refetchStatus(fetchFn, host, headers).catch(() => null);
    return { result: "ALREADY", ok: true, report: fmtAlready(unwrap(fresh?.body), "Already claimed today (server)"), ...creditFields(unwrap(fresh?.body)) };
  }

  const credit = unwrap(claimRes.body).credit;
  if (credit != null) {
    const fresh = await refetchStatus(fetchFn, host, headers).catch(() => null);
    const s = unwrap(fresh?.body);
    const bonus = s.is_streak_day ? ", streak bonus day" : "";
    const tail = s.streak_days != null
      ? ` (streak ${s.streak_days}d${s.total_credits != null ? `, ${s.total_credits} credits total` : ""})`
      : "";
    return { result: "CLAIMED", ok: true, credit, report: `Claimed ${credit} credits${bonus}${tail}`, ...creditFields(s) };
  }

  if (claimRes.body && typeof claimRes.body === "object" && ("code" in claimRes.body || "msg" in claimRes.body)) {
    return { result: "ERROR", ok: false, report: `Claim failed: ${claimRes.body.msg || claimRes.body.code} (HTTP ${claimRes.status})` };
  }
  return { result: "UNKNOWN", ok: false, report: "Unrecognized claim response" };
}

function creditFields(status) {
  if (!status || typeof status !== "object") return {};
  const out = {};
  if (status.today_credit != null) out.todayCredit = status.today_credit;
  if (status.streak_days != null) out.streakDays = status.streak_days;
  if (status.total_credits != null) out.totalCredits = status.total_credits;
  return out;
}

async function refetchStatus(fetchFn, host, headers) {
  return postJson(fetchFn, `${host}/v2/billing/meter/checkin-activity-status`, headers);
}

// ---- per-connection / fleet runs -------------------------------------------

async function resolveCredentials(provider, conn, deps) {
  if (deps.resolveCredentials) return deps.resolveCredentials(provider, conn);
  const { checkAndRefreshToken } = await import("@/sse/services/tokenRefresh.js");
  return checkAndRefreshToken(provider, conn);
}

export async function runCheckinForConnection(conn, deps = {}) {
  const provider = canonicalCheckinProvider(conn?.provider);
  const startedAt = new Date().toISOString();
  let result;
  try {
    const creds = await resolveCredentials(provider, conn, deps);
    const token = creds?.accessToken || creds?.apiKey || conn?.accessToken || conn?.apiKey || null;
    result = await runCheckin({ provider, token, fetchFn: deps.fetchFn || fetch, logger: deps.logger });
  } catch (e) {
    result = { result: "ERROR", ok: false, report: `Check-in failed: ${String(e?.message || e).slice(0, 200)}` };
  }
  const record = {
    connectionId: conn?.id || null,
    provider,
    name: conn?.name || conn?.email || null,
    at: startedAt,
    ...result,
  };
  if (deps.persist !== false) {
    try { await kv.set(conn?.id || `${provider}:unknown`, record); } catch { /* status persistence is best-effort */ }
  }
  return record;
}

function isCheckinConnection(conn) {
  return conn?.isActive !== false
    && CHECKIN_PROVIDERS.includes(canonicalCheckinProvider(conn?.provider))
    && String(conn?.authType || "").toLowerCase() === "oauth";
}

export async function getCheckinResults() {
  try { return (await kv.getAll()) || {}; } catch { return {}; }
}

/**
 * Run check-in for every active WorkBuddy OAuth connection. Sequential with
 * a small gap between accounts (same anti-burst shape as the background
 * token refresh). Fail-open per connection; notifies on claims and
 * failures (a silent ALREADY is not news).
 */
export async function runAllCheckins(deps = {}) {
  const loadConnections = deps.loadConnections
    || (async () => getProviderConnections({ isActive: true }));
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  // VansRouter has no notification module (9router-pro imports @/lib/notify.js
  // here). A dynamic import() still gets statically resolved by webpack, so
  // importing a non-existent module would break the production build — the
  // default is a no-op and claims/failures are still recorded (kv + logs).
  const notify = deps.notify || (async () => {});

  const connections = (await loadConnections()).filter(isCheckinConnection);
  const records = [];
  for (let i = 0; i < connections.length; i++) {
    const conn = connections[i];
    let record;
    try {
      record = await runCheckinForConnection(conn, deps);
    } catch (e) {
      record = { connectionId: conn?.id || null, provider: canonicalCheckinProvider(conn?.provider), result: "ERROR", ok: false, report: String(e?.message || e).slice(0, 200) };
    }
    records.push(record);
    if (record.result === "CLAIMED" || record.ok === false) {
      try {
        await notify("workbuddy-checkin", {
          title: `WorkBuddy check-in: ${record.result}`,
          detail: `${record.name || record.provider} — ${record.report}`,
        });
      } catch { /* notifications are fail-open */ }
    }
    if (i < connections.length - 1) await sleep(ACCOUNT_GAP_MS);
  }
  try { await kv.set("__lastRunAt", new Date().toISOString()); } catch { /* best-effort */ }
  return records;
}

// ---- scheduler ---------------------------------------------------------------

let timer = null;
let startupTimer = null;
let running = false;

async function schedulerTick(reason) {
  if (running) return;
  try {
    const settings = await getSettings();
    if (settings.workbuddyCheckinEnabled !== true) return;

    const lastRunAt = await kv.get("__lastRunAt", null);
    const lastMs = lastRunAt ? new Date(lastRunAt).getTime() : NaN;
    const due = reason === "startup" || !Number.isFinite(lastMs) || Date.now() - lastMs >= SLOT_MS;
    if (!due) return;

    running = true;
    try {
      const records = await runAllCheckins();
      if (records.length) {
        console.log(`[workbuddy-checkin] ${reason} run: ${records.map((r) => `${r.provider}=${r.result}`).join(", ")}`);
      }
    } finally {
      running = false;
    }
  } catch (e) {
    console.warn(`[workbuddy-checkin] tick failed (swallowed): ${e?.message || e}`);
  }
}

export function startWorkbuddyCheckinScheduler() {
  if (timer) return;
  if (String(process.env.WORKBUDDY_CHECKIN || "").toLowerCase() === "off") return;

  startupTimer = setTimeout(() => schedulerTick("startup").catch(() => {}), STARTUP_DELAY_MS);
  if (startupTimer.unref) startupTimer.unref();
  timer = setInterval(() => schedulerTick("interval").catch(() => {}), TICK_MS);
  if (timer.unref) timer.unref();
}

export function stopWorkbuddyCheckinScheduler() {
  if (startupTimer) clearTimeout(startupTimer);
  if (timer) clearInterval(timer);
  startupTimer = null;
  timer = null;
}
