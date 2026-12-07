import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth-guard";
import {
  CHRISTMAS_EVENT_KEY,
  type ChristmasPassOrder,
  parseScannedPassCode,
} from "@/lib/event-passes";

export const dynamic = "force-dynamic";

// POST /api/christmas-passes/scan — Admin/EA/Developer QR scanner lookup & atomic door check-in
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const rawCode = String(body.code || "");
    const action = body.action === "checkin" || body.autoCheckIn === true ? "checkin" : "lookup";
    const actorName = String(body.actorName || auth.user.email || "Admin");

    const parsed = parseScannedPassCode(rawCode);
    if (parsed.type === "unknown" || !parsed.value) {
      return NextResponse.json(
        {
          success: true,
          verdict: "not_found",
          message: "QR code or ticket number was not recognized as a Merry Explorers pass.",
        },
        { status: 200 }
      );
    }

    const { db } = await connectToDatabase();
    const matchField =
      parsed.type === "token"
        ? { "attendees.ticketToken": parsed.value }
        : { "attendees.ticketNumber": { $regex: `^${parsed.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } };

    const order = (await db.collection("event_passes").findOne({
      eventKey: CHRISTMAS_EVENT_KEY,
      ...matchField,
    })) as ChristmasPassOrder | null;

    if (!order) {
      return NextResponse.json({
        success: true,
        verdict: "not_found",
        message: "No Christmas Party pass matches this QR code or Ticket #.",
      });
    }

    const attendee = order.attendees.find((att) =>
      parsed.type === "token"
        ? String(att.ticketToken || "").toLowerCase() === parsed.value
        : String(att.ticketNumber || "").toUpperCase() === parsed.value
    );

    if (!attendee) {
      return NextResponse.json({
        success: true,
        verdict: "not_found",
        message: "Matching pass attendee could not be resolved.",
      });
    }

    const basePayload = {
      orderId: order._id?.toString() || "",
      orderCode: order.orderCode,
      status: order.status,
      isComplimentary: Boolean(
        order.isComplimentary ||
          order.pricingTier === "adventure3_free" ||
          order.pricingTier === "complimentary"
      ),
      complimentarySource: order.complimentarySource || null,
      pricingTier: order.pricingTier,
      unitPrice: order.unitPrice,
      matchedChildName: order.familyClaim?.matchedChildName || null,
      matchedParentName: order.familyClaim?.matchedParentName || null,
      reviewNote: order.reviewNote || null,
      attendee: {
        id: attendee.id,
        fullName: attendee.fullName,
        role: attendee.role || null,
        ticketNumber: attendee.ticketNumber,
        ticketToken: attendee.ticketToken || null,
        checkedIn: Boolean(attendee.checkedIn),
        checkedInAt: attendee.checkedInAt || null,
        checkedInBy: attendee.checkedInBy || null,
      },
    };

    if (order.status === "voided" || order.status === "rejected") {
      return NextResponse.json({
        success: true,
        verdict: "voided",
        message: `Pass is ${order.status.toUpperCase()}${order.reviewNote ? `: ${order.reviewNote}` : "."}`,
        ...basePayload,
      });
    }

    if (order.status !== "verified") {
      return NextResponse.json({
        success: true,
        verdict: "not_verified",
        message: "This pass payment has not been verified by admin yet.",
        ...basePayload,
      });
    }

    if (attendee.checkedIn) {
      const whenLabel = attendee.checkedInAt
        ? new Date(attendee.checkedInAt).toLocaleString("en-PH", {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            timeZone: "Asia/Manila",
          })
        : null;
      const byLabel = attendee.checkedInBy || null;
      const nowAttempt = new Date();

      await Promise.all([
        db.collection("event_passes").updateOne(
          { _id: order._id as any, "attendees.id": attendee.id },
          {
            $inc: { "attendees.$.duplicateScanAttempts": 1 },
            $set: { "attendees.$.lastDuplicateScanAt": nowAttempt },
          }
        ),
        db.collection("audit_log").insertOne({
          actorUid: auth.user.uid,
          actorName,
          actorRole: auth.user.role || "admin",
          action: "DUPLICATE_SCAN_BLOCKED",
          category: "event_passes",
          targetId: order._id?.toString() || "",
          targetTitle: attendee.ticketNumber || order.orderCode,
          details: `Blocked repeat scan attempt (${action}) for ${attendee.fullName} (${attendee.ticketNumber || order.orderCode})${whenLabel ? ` — originally scanned ${whenLabel}` : ""}`,
          createdAt: nowAttempt,
        }),
      ]).catch(() => {});

      return NextResponse.json({
        success: true,
        verdict: "already_checked_in",
        justCheckedIn: false,
        message: `${attendee.fullName} (${attendee.ticketNumber || order.orderCode}) was ALREADY scanned${whenLabel ? ` on ${whenLabel}` : ""}${byLabel ? ` by ${byLabel}` : ""}. Tickets can only be scanned once.`,
        ...basePayload,
      });
    }

    // If lookup-only, return valid pass waiting for admin visual ID confirmation
    if (action === "lookup") {
      return NextResponse.json({
        success: true,
        verdict: "valid",
        justCheckedIn: false,
        message: "Valid pass. Check physical ID matches name below before admitting.",
        ...basePayload,
      });
    }

    // Atomic check-in guard prevents duplicate admit if two phones scan simultaneously
    const now = new Date();
    const atomicCheckin = await db.collection("event_passes").findOneAndUpdate(
      {
        _id: order._id as any,
        status: "verified",
        attendees: {
          $elemMatch: {
            id: attendee.id,
            checkedIn: { $ne: true },
          },
        },
      },
      {
        $set: {
          "attendees.$.checkedIn": true,
          "attendees.$.checkedInAt": now,
          "attendees.$.checkedInBy": actorName,
          updatedAt: now,
        },
      },
      { returnDocument: "after" }
    );

    if (!atomicCheckin) {
      // Another scanner already checked them in milliseconds ago
      const fresh = (await db.collection("event_passes").findOne({ _id: order._id as any })) as ChristmasPassOrder | null;
      const freshAtt = fresh?.attendees.find((a) => a.id === attendee.id) || attendee;
      return NextResponse.json({
        success: true,
        verdict: "already_checked_in",
        justCheckedIn: false,
        message: `${freshAtt.fullName} (${freshAtt.ticketNumber}) was just checked in!`,
        ...basePayload,
        attendee: {
          ...basePayload.attendee,
          checkedIn: Boolean(freshAtt.checkedIn),
          checkedInAt: freshAtt.checkedInAt || null,
          checkedInBy: freshAtt.checkedInBy || null,
        },
      });
    }

    await db.collection("audit_log").insertOne({
      actorUid: auth.user.uid,
      actorName,
      actorRole: auth.user.role || "admin",
      action: "CHECKIN_EVENT_PASS",
      category: "event_passes",
      targetId: order._id?.toString() || "",
      targetTitle: attendee.ticketNumber || order.orderCode,
      details: `QR door check-in: ${attendee.fullName} (${attendee.ticketNumber})`,
      createdAt: now,
    });

    return NextResponse.json({
      success: true,
      verdict: "valid",
      justCheckedIn: true,
      message: `${attendee.fullName} (${attendee.ticketNumber}) checked in successfully!`,
      ...basePayload,
      attendee: {
        ...basePayload.attendee,
        checkedIn: true,
        checkedInAt: now,
        checkedInBy: actorName,
      },
    });
  } catch (error: any) {
    console.error("[christmas-passes scan POST]", error);
    return NextResponse.json({ error: error.message || "Scan failed" }, { status: 500 });
  }
}
