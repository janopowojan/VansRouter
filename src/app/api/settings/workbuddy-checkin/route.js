import { NextResponse } from "next/server";
import { getSettings } from "@/lib/localDb";
import { getProviderConnectionById } from "@/lib/db/repos/connectionsRepo.js";
import {
  getCheckinResults,
  runAllCheckins,
  runCheckinForConnection,
  canonicalCheckinProvider,
  CHECKIN_PROVIDERS,
} from "@/lib/workbuddy/checkin.js";
// VansRouter has no shared apiError helper; keep the {error:{code,message}}
// shape inline (same contract as 9router-pro's apiErrorResponse).

export const dynamic = "force-dynamic";
export const revalidate = 0;

const HEADERS = { "Cache-Control": "no-store" };

function publicRecord(r) {
  if (!r || typeof r !== "object") return r;
  const { connectionId, provider, name, at, result, ok, report, credit, todayCredit, streakDays, totalCredits } = r;
  return { connectionId, provider, name, at, result, ok, report, credit, todayCredit, streakDays, totalCredits };
}

// GET /api/settings/workbuddy-checkin — toggle state + last result per connection.
export async function GET() {
  try {
    const [settings, all] = await Promise.all([getSettings(), getCheckinResults()]);
    const { __lastRunAt, ...byConnection } = all || {};
    return NextResponse.json({
      enabled: settings.workbuddyCheckinEnabled === true,
      lastRunAt: __lastRunAt || null,
      results: Object.values(byConnection).map(publicRecord),
    }, { headers: HEADERS });
  } catch (error) {
    console.error("WorkBuddy check-in status failed:", error);
    return NextResponse.json({ error: { code: "workbuddy_checkin_status_failed", message: "Failed to load WorkBuddy check-in status." } }, { status: 500, headers: HEADERS });
  }
}

// POST /api/settings/workbuddy-checkin — run now. Body {} = all connections,
// { connectionId } = just that one (must be a WorkBuddy OAuth connection).
export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const connectionId = typeof body?.connectionId === "string" ? body.connectionId : null;

    if (connectionId) {
      const conn = await getProviderConnectionById(connectionId);
      if (!conn) {
        return NextResponse.json({ error: { code: "not_found", message: "Connection not found." } }, { status: 404, headers: HEADERS });
      }
      if (!CHECKIN_PROVIDERS.includes(canonicalCheckinProvider(conn.provider))) {
        return NextResponse.json({ error: { code: "unsupported_provider", message: "Check-in is only available for WorkBuddy/CodeBuddy connections." } }, { status: 400, headers: HEADERS });
      }
      const record = await runCheckinForConnection(conn);
      return NextResponse.json({ success: true, results: [publicRecord(record)] }, { headers: HEADERS });
    }

    const records = await runAllCheckins();
    return NextResponse.json({ success: true, results: records.map(publicRecord) }, { headers: HEADERS });
  } catch (error) {
    console.error("WorkBuddy check-in run failed:", error);
    return NextResponse.json({ error: { code: "workbuddy_checkin_run_failed", message: "WorkBuddy check-in run failed. Please try again." } }, { status: 500, headers: HEADERS });
  }
}
