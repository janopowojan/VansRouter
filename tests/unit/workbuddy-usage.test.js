// WorkBuddy (intl `workbuddy` + China `workbuddy-cn`) quota tracking.
// The billing endpoint is Tencent's CodeBuddy shape on WorkBuddy hosts:
// data.Response.Data.Accounts[] mixes recurring refill packs with one-shot
// bonus packs, which must be surfaced separately (recurring flag drives the
// "Reset in" vs "Expires in" wording in the dashboard).
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: vi.fn(),
}));

import { proxyAwareFetch } from "../../open-sse/utils/proxyFetch.js";
import { getUsageForProvider } from "../../open-sse/services/usage.js";
import { USAGE_SUPPORTED_PROVIDERS, USAGE_APIKEY_PROVIDERS } from "../../src/shared/constants/providers.js";
import { PROVIDERS } from "../../open-sse/providers/index.js";
import { parseQuotaData } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/utils.js";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Refill pack: cycle ends 2026-12-10, resource valid until 2034 → recurring.
// Bonus pack: cycle ends 2026-11-20, validity ends 2026-11-20 → one-shot.
const BILLING = {
  code: 0,
  msg: "OK",
  data: {
    Response: {
      Data: {
        Accounts: [
          {
            PackageName: "Free Plan Subscription",
            SubProductName: "Tencent Cloud CodeBuddy（IDE）",
            CycleStartTime: "2026-11-01 00:00:00",
            CycleEndTime: "2026-12-01 00:00:00",
            DeductionEndTime: 2060000000000,
            CycleCapacitySizePrecise: "100",
            CycleCapacityUsedPrecise: "12.5",
            CapacitySizePrecise: "100",
            CapacityUsedPrecise: "12.5",
          },
          {
            PackageName: "Bonus Pack",
            SubProductName: "Tencent Cloud CodeBuddy （IDE）",
            CycleStartTime: "2026-11-10 00:00:00",
            CycleEndTime: "2026-11-20 14:18:41",
            DeductionEndTime: 1795155521000,
            CycleCapacitySizePrecise: "250",
            CycleCapacityUsedPrecise: "235.66999991",
            CapacitySizePrecise: "250",
            CapacityUsedPrecise: "235.66999991",
          },
        ],
      },
    },
  },
};

describe.each([
  ["workbuddy", "https://www.workbuddy.ai/v2/billing/meter/get-user-resource", "WorkBuddy", "www.workbuddy.ai"],
  ["workbuddy-cn", "https://www.workbuddy.cn/v2/billing/meter/get-user-resource", "WorkBuddy CN", "www.workbuddy.cn"],
])("getUsageForProvider(%s)", (provider, usageUrl, label, host) => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("is advertised as usage-capable in the registry", () => {
    expect(USAGE_SUPPORTED_PROVIDERS).toContain(provider);
    expect(USAGE_APIKEY_PROVIDERS).toContain(provider);
    expect(PROVIDERS[provider].usage.url).toBe(usageUrl);
  });

  it("queries the provider's own billing host with its client fingerprint", async () => {
    proxyAwareFetch.mockResolvedValueOnce(jsonResponse(BILLING));

    await getUsageForProvider({ provider, accessToken: "token-123" });

    const [url, init] = proxyAwareFetch.mock.calls[0];
    expect(url).toBe(usageUrl);
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer token-123");
    // Registry fingerprint must follow the host, not the sibling edition.
    expect(init.headers["X-Domain"]).toBe(host);
    expect(init.headers["X-IDE-Type"]).toBe("WorkBuddy");
  });

  it("splits refill packs from bonus packs and labels them", async () => {
    proxyAwareFetch.mockResolvedValueOnce(jsonResponse(BILLING));

    const usage = await getUsageForProvider({ provider, accessToken: "token-123" });

    expect(usage.plan).toBe("Free Plan Subscription");
    expect(usage.quotas.Monthly).toMatchObject({
      used: 12.5,
      total: 100,
      recurring: true,
    });
    expect(usage.quotas["Bonus Pack 1"]).toMatchObject({
      used: 235.66999991,
      total: 250,
      recurring: false,
    });
  });

  it("falls back to the api key when there is no access token", async () => {
    proxyAwareFetch.mockResolvedValueOnce(jsonResponse(BILLING));

    await getUsageForProvider({ provider, apiKey: "key-9" });

    expect(proxyAwareFetch.mock.calls[0][1].headers.Authorization).toBe("Bearer key-9");
  });

  it("reports missing credentials with the provider's own label", async () => {
    const usage = await getUsageForProvider({ provider });
    expect(usage.message).toBe(`${label} credential not available.`);
  });

  it("surfaces an expired credential instead of throwing", async () => {
    proxyAwareFetch.mockResolvedValueOnce(jsonResponse({}, 401));
    const usage = await getUsageForProvider({ provider, accessToken: "t" });
    expect(usage.message).toBe(`${label} credential invalid or expired.`);
  });

  it("forwards the recurring flag through parseQuotaData", () => {
    const rows = parseQuotaData(provider, {
      quotas: {
        Monthly: { used: 12.5, total: 100, resetAt: "2026-12-01T00:00:00.000Z", recurring: true },
        "Bonus Pack 1": { used: 235.67, total: 250, resetAt: "2026-11-20T06:18:41.000Z", recurring: false },
      },
    });
    const byName = Object.fromEntries(rows.map((q) => [q.name, q]));
    expect(byName.Monthly.recurring).toBe(true);
    expect(byName["Bonus Pack 1"].recurring).toBe(false);
  });
});

describe("WorkBuddy billing edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps multiple refill packs distinct", async () => {
    proxyAwareFetch.mockResolvedValueOnce(jsonResponse({
      ...BILLING,
      data: {
        Response: {
          Data: {
            Accounts: [
              { ...BILLING.data.Response.Data.Accounts[0] },
              {
                ...BILLING.data.Response.Data.Accounts[0],
                PackageName: "Weekly Booster",
                CycleStartTime: "2026-11-10 00:00:00",
                CycleEndTime: "2026-11-17 00:00:00",
              },
            ],
          },
        },
      },
    }));

    const usage = await getUsageForProvider({ provider: "workbuddy", accessToken: "t" });
    expect(Object.keys(usage.quotas).sort()).toEqual(["Monthly", "Weekly"]);
  });

  it("reports a connected account with no credit package", async () => {
    proxyAwareFetch.mockResolvedValueOnce(jsonResponse({ code: 0, data: { Response: { Data: { Accounts: [] } } } }));
    const usage = await getUsageForProvider({ provider: "workbuddy-cn", accessToken: "t" });
    expect(usage.message).toBe("WorkBuddy CN connected. No credit package found.");
  });

  it("reports a non-zero billing code", async () => {
    proxyAwareFetch.mockResolvedValueOnce(jsonResponse({ code: 12153, msg: "bad token" }));
    const usage = await getUsageForProvider({ provider: "workbuddy", accessToken: "t" });
    expect(usage.message).toBe("WorkBuddy quota error: bad token");
  });
});
