/**
 * WorkBuddy usage handlers (international `workbuddy` + China `workbuddy-cn`)
 *
 * WorkBuddy is Tencent's sibling of CodeBuddy and bills through the same
 * endpoint shape as codebuddy-cn / codebuddy-intl — only the host differs.
 * The quota comes from POST /v2/billing/meter/get-user-resource on the
 * provider's own host (see `transport.usage.url` in the registry); the payload
 * is wrapped twice under data.Response.Data.Accounts[].
 *
 * Two credit types must NOT be merged (same split as codebuddy-cn.js):
 *
 *  - Refill / base ("Free Plan Subscription", "个人体验版"): a recurring
 *    allowance whose cycle resets long before the resource itself expires
 *    (CycleEndTime << DeductionEndTime). The live numbers are the *Cycle* fields
 *    and resetAt is the next refresh.
 *  - Bonus ("活动赠送包"): one-shot credits that run a single cycle and then
 *    expire for good (CycleEndTime ≈ DeductionEndTime). Numbers live in the
 *    plain Capacity fields.
 *
 * We surface one quota row per package — a cadence label (Monthly/Weekly/Daily)
 * for refill packs, "Bonus Pack N" for bonus packs (soonest-expiring first).
 */

import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import { PROVIDERS } from "../../providers/index.js";
import { U, parseResetTime } from "./shared.js";

const LABELS = {
  workbuddy: "WorkBuddy",
  "workbuddy-cn": "WorkBuddy CN",
};

// Prefer the *Precise string fields (exact), fall back to the numeric ones.
function num(precise, plain) {
  const n = Number(precise ?? plain);
  return Number.isFinite(n) ? n : 0;
}

// Label a refill pack by its cycle length (Monthly is the common case).
function refillCadence(acc) {
  const start = parseResetTime(acc.CycleStartTime);
  const end = parseResetTime(acc.CycleEndTime);
  if (start && end) {
    const days = (new Date(end).getTime() - new Date(start).getTime()) / 86400000;
    if (days <= 1.5) return "Daily";
    if (days <= 10) return "Weekly";
  }
  return "Monthly";
}

async function getWorkbuddyBillingUsage(providerId, accessToken, apiKey, proxyOptions = null) {
  const label = LABELS[providerId] || "WorkBuddy";
  const token = accessToken || apiKey;
  if (!token) {
    return { message: `${label} credential not available.` };
  }

  try {
    const response = await proxyAwareFetch(U(providerId).url, {
      method: "POST",
      headers: {
        ...(PROVIDERS[providerId]?.headers || {}),
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: "{}",
    }, proxyOptions);

    if (response.status === 401 || response.status === 403) {
      return { message: `${label} credential invalid or expired.` };
    }
    if (!response.ok) {
      return { message: `${label} quota API error (${response.status}).` };
    }

    const json = await response.json();
    if (json?.code !== 0) {
      return { message: `${label} quota error: ${json?.msg || "unknown"}` };
    }

    const data = json?.data?.Response?.Data || {};
    const accounts = Array.isArray(data.Accounts) ? data.Accounts : [];
    if (accounts.length === 0) {
      return { message: `${label} connected. No credit package found.` };
    }

    const cycleEndMs = (acc) => {
      const r = parseResetTime(acc.CycleEndTime);
      return r ? new Date(r).getTime() : Number.POSITIVE_INFINITY;
    };
    // Refill packs roll into a new cycle before the resource expires; bonus packs
    // end exactly at expiry. >2d gap between cycle end and validity end = refill.
    const REFILL_GAP_MS = 2 * 24 * 60 * 60 * 1000;
    const deductionEndMs = (acc) => {
      const v = acc.DeductionEndTime;
      if (typeof v === "number") return v < 1e12 ? v * 1000 : v;
      if (typeof v === "string" && /^\d+$/.test(v)) {
        const n = Number(v);
        return n < 1e12 ? n * 1000 : n;
      }
      const r = parseResetTime(v);
      return r ? new Date(r).getTime() : Number.NaN;
    };
    const isRefill = (acc) => {
      const ce = cycleEndMs(acc);
      const de = deductionEndMs(acc);
      return Number.isFinite(ce) && Number.isFinite(de) && de - ce > REFILL_GAP_MS;
    };
    const byExpiry = (a, b) => cycleEndMs(a) - cycleEndMs(b);

    const refills = accounts.filter(isRefill).sort(byExpiry);
    const bonuses = accounts.filter((a) => !isRefill(a)).sort(byExpiry);

    const quotas = {};
    // Refill packs first: cadence-labelled, using the *Cycle* balance and
    // resetting at the next refresh.
    const seenRefill = {};
    refills.forEach((acc) => {
      const base = refillCadence(acc);
      seenRefill[base] = (seenRefill[base] || 0) + 1;
      const name = seenRefill[base] > 1 ? `${base} ${seenRefill[base]}` : base;
      quotas[name] = {
        used: num(acc.CycleCapacityUsedPrecise, acc.CycleCapacityUsed),
        total: num(acc.CycleCapacitySizePrecise, acc.CycleCapacitySize),
        resetAt: parseResetTime(acc.CycleEndTime),
        unlimited: false,
        // Recurring allowance: CycleEndTime is the next refresh, not a final
        // expiry, so the UI must show "Resets in".
        recurring: true,
      };
    });
    // Bonus packs: one-shot credits; the expiry is a hard end, not a refill.
    bonuses.forEach((acc, i) => {
      quotas[`Bonus Pack ${i + 1}`] = {
        used: num(acc.CapacityUsedPrecise, acc.CapacityUsed),
        total: num(acc.CapacitySizePrecise, acc.CapacitySize),
        resetAt: parseResetTime(acc.CycleEndTime),
        unlimited: false,
        recurring: false,
      };
    });

    const basePkg = refills[0] || accounts[0] || {};
    const plan = basePkg.PackageName || basePkg.SubProductName || label;

    return { plan, quotas };
  } catch (error) {
    return { message: `${label} error: ${error.message}` };
  }
}

export async function getWorkbuddyUsage(accessToken, apiKey, providerSpecificData, proxyOptions = null) {
  return getWorkbuddyBillingUsage("workbuddy", accessToken, apiKey, proxyOptions);
}

export async function getWorkbuddyCnUsage(accessToken, apiKey, providerSpecificData, proxyOptions = null) {
  return getWorkbuddyBillingUsage("workbuddy-cn", accessToken, apiKey, proxyOptions);
}
