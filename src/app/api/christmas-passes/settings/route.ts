import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth-guard";
import {
  CHRISTMAS_SETTINGS_KEY,
  ensureChristmasPassSettings,
  reconcilePassQuota,
} from "@/lib/event-passes";

export const dynamic = "force-dynamic";

// PATCH /api/christmas-passes/settings — Admin update sale toggle, quota, time, or venue
export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const { db } = await connectToDatabase();
    const current = await ensureChristmasPassSettings(db);
    const liveTaken = await reconcilePassQuota(db);

    const updates: Record<string, any> = { updatedAt: new Date() };
    if (typeof body.salesOpen === "boolean") updates.salesOpen = body.salesOpen;
    if (typeof body.underDevelopment === "boolean") updates.underDevelopment = body.underDevelopment;
    if (typeof body.eventTime === "string") updates.eventTime = body.eventTime.trim() || "To be announced";
    if (typeof body.eventVenue === "string" && body.eventVenue.trim()) {
      updates.eventVenue = body.eventVenue.trim();
    }
    if (typeof body.saleStartDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.saleStartDate)) {
      updates.saleStartDate = body.saleStartDate;
    }
    if (body.maxPasses !== undefined) {
      const nextMax = Number(body.maxPasses);
      if (!Number.isInteger(nextMax) || nextMax < liveTaken || nextMax > 500) {
        return NextResponse.json(
          {
            error: `Max passes must be a whole number between ${Math.max(1, liveTaken)} (currently issued/pending) and 500.`,
          },
          { status: 400 }
        );
      }
      updates.maxPasses = nextMax;
    }

    await db.collection("settings").updateOne(
      { _key: CHRISTMAS_SETTINGS_KEY },
      { $set: updates }
    );

    await db.collection("audit_log").insertOne({
      actorUid: auth.user.uid,
      actorName: String(body.actorName || auth.user.email || "Admin"),
      actorRole: auth.user.role || "admin",
      action: "UPDATE_EVENT_PASS_SETTINGS",
      category: "event_passes",
      targetId: current._key,
      details: `Updated Christmas Party pass settings (${Object.keys(updates).filter((k) => k !== "updatedAt").join(", ")})`,
      createdAt: new Date(),
    });

    const refreshed = await ensureChristmasPassSettings(db);
    return NextResponse.json({ success: true, settings: refreshed });
  } catch (error: any) {
    console.error("[christmas-passes settings PATCH]", error);
    return NextResponse.json({ error: "Failed to update settings" }, { status: 500 });
  }
}
