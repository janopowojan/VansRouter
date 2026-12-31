// Agentastic usage (ported from ZamRouter): GET /v1/usage?days=30 reports
// real token/request counts but no cap fields, so rows are unlimited
// with real usage numbers (30d).

// Agentastic free account: GET /v1/usage?days=30 reports real token/request
// counts but no cap/limit fields (guest-usage is guest-session only, 403 for
// signed-in accounts), so the row is unlimited with real usage numbers.
export async function getAgentasticUsage(c) {
  if (!c.accessToken) return { plan: "Agentastic", message: "No Agentastic token available" };
  try {
    const res = await fetch("https://api.agentastic.ai/v1/usage?days=30", {
      headers: { Authorization: `Bearer ${c.accessToken}`, Accept: "application/json" },
    });
    if (res.status === 401 || res.status === 403) {
      return { plan: "Agentastic Free", message: "Agentastic session expired. Reconnect the provider." };
    }
    if (!res.ok) return { plan: "Agentastic Free", message: "Agentastic usage unavailable." };
    const e = await res.json().catch(() => ({}));
    const tokens = Number(e.total_tokens_used) || 0;
    const requests = Number(e.total_requests) || 0;
    const okReq = Number(e.successful_requests) || 0;
    const avg = Number(e.average_daily_requests);
    const cost = Number(e.total_cost) || 0;
    const avgCost = Number(e.average_daily_cost);
    const fmtUsd = (v) => `$${v > 0 && v < 0.01 ? v.toFixed(4) : v.toFixed(2)}`;
    const row = (extra) => ({
      total: 0,
      unlimited: true,
      showFullBar: true,
      emptyMessage: "\u221e Unlimited",
      ...extra,
    });
    return {
      plan: "Agentastic Free",
      quotas: {
        "Requests (30d)": row({
          used: requests,
          detailLeft: `${okReq.toLocaleString()} ok`,
          detailRight: Number.isFinite(avg) ? `avg ${avg.toFixed(2)}/day` : null,
        }),
        "Tokens (30d)": row({ used: tokens }),
        "Estimated Value (30d)": row({
          used: cost,
          usedDisplay: fmtUsd(cost),
          detailLeft: "total_cost reported by Agentastic",
          detailRight: Number.isFinite(avgCost) ? `avg ${fmtUsd(avgCost)}/day` : null,
        }),
      },
    };
  } catch {
    return { plan: "Agentastic Free", message: "Agentastic usage unavailable." };
  }
}
