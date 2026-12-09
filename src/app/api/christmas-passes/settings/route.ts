import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth-guard";
import {
  buildPassConfirmationEmail,
  CHRISTMAS_EVENT_KEY,
  CHRISTMAS_SETTINGS_KEY,
  type ChristmasPassOrder,
  ensureChristmasPassSettings,
  getPassConfirmationEmailSubject,
  getPublicAppOrigin,
  markPassEmailBundleSent,
  preparePassEmailBundle,
  reconcilePassQuota,
  sendChristmasPassEmail,
  syncAdventure3ComplimentaryPasses,
} from "@/lib/event-passes";

export const dynamic = "force-dynamic";

// PATCH /api/christmas-passes/settings — Admin update settings or manage complimentary Adv 3 passes
export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const { db } = await connectToDatabase();
    const actorName = String(body.actorName || auth.user.email || "Admin");

    if (body.action === "sync_complimentary") {
      const result = await syncAdventure3ComplimentaryPasses(db, actorName);
      return NextResponse.json({ success: true, ...result });
    }

    if (body.action === "send_complimentary_emails") {
      const settings = await ensureChristmasPassSettings(db);
      const unsentOrders = (await db
        .collection("event_passes")
        .find({
          eventKey: CHRISTMAS_EVENT_KEY,
          status: "verified",
          $or: [{ isComplimentary: true }, { pricingTier: "adventure3_free" }],
          confirmationEmailSent: { $ne: true },
        })
        .toArray()) as unknown as ChristmasPassOrder[];

      const appOrigin = getPublicAppOrigin(request.url);
      let sentCount = 0;
      let failedCount = 0;
      let skippedNoEmailCount = 0;

      for (const order of unsentOrders) {
        if (!order.buyerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.buyerEmail)) {
          skippedNoEmailCount += 1;
          continue;
        }
        try {
          const emailOrder = await preparePassEmailBundle(db, order, true);
          const emailPayload = await buildPassConfirmationEmail(emailOrder, settings, appOrigin);
          const ok = await sendChristmasPassEmail({
            to: order.buyerEmail,
            subject: getPassConfirmationEmailSubject(emailOrder),
            html: emailPayload.html,
            attachments: emailPayload.attachments,
          });
          if (ok) {
            sentCount += 1;
            await markPassEmailBundleSent(db, emailOrder, new Date());
          } else {
            failedCount += 1;
          }
        } catch (err) {
          failedCount += 1;
          console.error(`[settings send_complimentary_emails] Failed for ${order.orderCode}:`, err);
        }
      }

      if (sentCount > 0) {
        await db.collection("audit_log").insertOne({
          actorUid: auth.user.uid,
          actorName,
          actorRole: auth.user.role || "admin",
          action: "EMAIL_ADV3_COMPLIMENTARY_PASSES",
          category: "event_passes",
          targetTitle: "Adventure 3 Free Tickets",
          details: `Sent complimentary Christmas Party ticket emails to ${sentCount} Adventure 3 family(ies)`,
          createdAt: new Date(),
        });
      }

      return NextResponse.json({
        success: true,
        sentCount,
        failedCount,
        skippedNoEmailCount,
      });
    }

    const current = await ensureChristmasPassSettings(db);
    const liveTaken = await reconcilePassQuota(db);

    const updates: Record<string, any> = { updatedAt: new Date() };
    if (typeof body.salesOpen === "boolean") updates.salesOpen = body.salesOpen;
    if (typeof body.underDevelopment === "boolean") updates.underDevelopment = body.underDevelopment;
    if (typeof body.eventTime === "string") updates.eventTime = body.eventTime.trim() || "To be announced";
    if (typeof body.eventVenue === "string" && body.eventVenue.trim()) {
      updates.eventVenue = body.eventVenue.trim();
    }
    if (typeof body.eventAddress === "string") {
      updates.eventAddress = body.eventAddress.trim();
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
    if (body.maxPassesPerFamily !== undefined) {
      const nextLimit = Number(body.maxPassesPerFamily);
      if (!Number.isInteger(nextLimit) || nextLimit < 1 || nextLimit > 100) {
        return NextResponse.json(
          { error: "Max additional passes per family must be a whole number between 1 and 100." },
          { status: 400 }
        );
      }
      updates.maxPassesPerFamily = nextLimit;
    }

    await db.collection("settings").updateOne(
      { _key: CHRISTMAS_SETTINGS_KEY },
      { $set: updates }
    );

    await db.collection("audit_log").insertOne({
      actorUid: auth.user.uid,
      actorName,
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
