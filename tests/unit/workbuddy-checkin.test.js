// WorkBuddy daily check-in (src/lib/workbuddy/checkin.js) — port of
// FXmonkey/workbuddy_auto_checkin's run_checkin. The HTTP layer is injected,
// so these cover the status/claim state machine without touching Tencent.
import { describe, it, expect, vi } from "vitest";

vi.mock("../../src/lib/db/helpers/kvStore.js", () => ({
  makeKv: () => ({
    get: vi.fn(async () => null),
    getAll: vi.fn(async () => ({})),
    set: vi.fn(async () => {}),
  }),
}));
vi.mock("../../src/lib/db/repos/connectionsRepo.js", () => ({
  getProviderConnections: vi.fn(async () => []),
}));
vi.mock("../../src/lib/localDb.js", () => ({
  getSettings: vi.fn(async () => ({})),
}));

const { runCheckin, runAllCheckins, checkinHost, canonicalCheckinProvider } =
  await import("../../src/lib/workbuddy/checkin.js");

const silent = { log: () => {} };

function fetchQueue(responses) {
  const calls = [];
  const fn = vi.fn(async (url, opts) => {
    calls.push({ url, opts });
    const next = responses.shift();
    if (!next) throw new Error("no queued response");
    if (next.throw) throw next.throw;
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  });
  fn.calls = calls;
  return fn;
}

const STATUS = (data) => ({ code: 0, msg: "OK", data });

describe("workbuddy check-in host/provider mapping", () => {
  it("maps aliases and registry hosts", () => {
    expect(canonicalCheckinProvider("wb")).toBe("workbuddy");
    expect(canonicalCheckinProvider("wbcn")).toBe("workbuddy-cn");
    expect(canonicalCheckinProvider("cbai")).toBe("codebuddy-intl");
    expect(canonicalCheckinProvider("cb")).toBe("codebuddy-cn");
    expect(checkinHost("workbuddy")).toBe("https://www.workbuddy.ai");
    expect(checkinHost("workbuddy-cn")).toBe("https://www.workbuddy.cn");
    expect(checkinHost("codebuddy-intl")).toBe("https://www.codebuddy.ai");
    expect(checkinHost("codebuddy-cn")).toBe("https://copilot.tencent.com");
  });
});

describe("runCheckin", () => {
  it("claims when not yet checked in (CLAIMED + fresh status fields)", async () => {
    const fetchFn = fetchQueue([
      { body: STATUS({ active: true, today_checked_in: false }) },
      { body: STATUS({ credit: 50 }) },
      { body: STATUS({ active: true, today_checked_in: true, today_credit: 50, streak_days: 3, total_credits: 320, is_streak_day: true }) },
    ]);
    const r = await runCheckin({ provider: "workbuddy", token: "tok", fetchFn, logger: silent });
    expect(r.result).toBe("CLAIMED");
    expect(r.ok).toBe(true);
    expect(r.credit).toBe(50);
    expect(r.streakDays).toBe(3);
    expect(r.totalCredits).toBe(320);
    expect(r.report).toContain("Claimed 50 credits");
    expect(fetchFn.calls).toHaveLength(3);
    expect(fetchFn.calls[1].url).toContain("/v2/billing/meter/daily-checkin");
    expect(fetchFn.calls[0].opts.headers.Authorization).toBe("Bearer tok");
  });

  it("does not claim when already checked in (ALREADY, one call)", async () => {
    const fetchFn = fetchQueue([
      { body: STATUS({ active: true, today_checked_in: true, today_credit: 10, streak_days: 2, total_credits: 90 }) },
    ]);
    const r = await runCheckin({ provider: "workbuddy-cn", token: "tok", fetchFn, logger: silent });
    expect(r.result).toBe("ALREADY");
    expect(r.ok).toBe(true);
    expect(fetchFn.calls).toHaveLength(1);
    expect(fetchFn.calls[0].url).toBe("https://www.workbuddy.cn/v2/billing/meter/checkin-activity-status");
  });

  it("treats code 10001 on claim as ALREADY", async () => {
    const fetchFn = fetchQueue([
      { body: STATUS({ active: true, today_checked_in: false }) },
      { body: { code: 10001, msg: "already checked in" } },
      { body: STATUS({ active: true, today_checked_in: true, streak_days: 5, total_credits: 500 }) },
    ]);
    const r = await runCheckin({ provider: "workbuddy", token: "tok", fetchFn, logger: silent });
    expect(r.result).toBe("ALREADY");
    expect(r.totalCredits).toBe(500);
  });

  it("reports INACTIVE without claiming", async () => {
    const fetchFn = fetchQueue([{ body: STATUS({ active: false, activity_name: "Spring" }) }]);
    const r = await runCheckin({ provider: "workbuddy", token: "tok", fetchFn, logger: silent });
    expect(r.result).toBe("INACTIVE");
    expect(r.ok).toBe(true);
    expect(fetchFn.calls).toHaveLength(1);
  });

  it("maps 401/403 to AUTH and network throw to NETWORK", async () => {
    const auth = await runCheckin({
      provider: "workbuddy", token: "tok", logger: silent,
      fetchFn: fetchQueue([{ status: 401, body: { code: 401, msg: "no" } }]),
    });
    expect(auth.result).toBe("AUTH");
    expect(auth.ok).toBe(false);

    const net = await runCheckin({
      provider: "workbuddy", token: "tok", logger: silent,
      fetchFn: fetchQueue([{ throw: new TypeError("fetch failed") }]),
    });
    expect(net.result).toBe("NETWORK");
  });

  it("surfaces claim business errors instead of assuming success", async () => {
    const fetchFn = fetchQueue([
      { body: STATUS({ active: true, today_checked_in: false }) },
      { status: 200, body: { code: 500, msg: "boom" } },
    ]);
    const r = await runCheckin({ provider: "workbuddy", token: "tok", fetchFn, logger: silent });
    expect(r.result).toBe("ERROR");
    expect(r.report).toContain("boom");
  });

  it("never sends a request without a token", async () => {
    const fetchFn = fetchQueue([]);
    const r = await runCheckin({ provider: "workbuddy", token: null, fetchFn, logger: silent });
    expect(r.result).toBe("AUTH");
    expect(fetchFn.calls).toHaveLength(0);
  });
});

describe("runAllCheckins", () => {
  it("only touches active WorkBuddy/CodeBuddy OAuth connections and notifies on claim", async () => {
    const notify = vi.fn(async () => ({}));
    const fetchFn = fetchQueue([
      { body: STATUS({ active: true, today_checked_in: true, streak_days: 1 }) },
      { body: STATUS({ active: false }) },
    ]);
    const records = await runAllCheckins({
      fetchFn,
      notify,
      sleep: async () => {},
      persist: false,
      resolveCredentials: async () => ({ accessToken: "tok" }),
      loadConnections: async () => [
        { id: "1", provider: "wb", authType: "oauth", isActive: true, name: "a" },
        { id: "2", provider: "codex", authType: "oauth", isActive: true, name: "b" },
        { id: "3", provider: "workbuddy", authType: "apikey", isActive: true, name: "c" },
        { id: "4", provider: "workbuddy-cn", authType: "oauth", isActive: false, name: "d" },
        { id: "5", provider: "cbai", authType: "oauth", isActive: true, name: "e" },
      ],
    });
    expect(records).toHaveLength(2);
    expect(records[0].provider).toBe("workbuddy");
    expect(records[0].result).toBe("ALREADY");
    expect(records[1].provider).toBe("codebuddy-intl");
    expect(records[1].result).toBe("INACTIVE");
    expect(fetchFn.calls[1].url).toBe("https://www.codebuddy.ai/v2/billing/meter/checkin-activity-status");
    expect(notify).not.toHaveBeenCalled(); // ALREADY is not news
  });
});
