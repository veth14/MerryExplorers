import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { v2 as cloudinary } from "cloudinary";
import { connectToDatabase } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth-guard";
import { formatPersonName, isPlausiblePersonName } from "@/lib/person-name-validation";
import {
  buildPassConfirmationEmail,
  CHRISTMAS_PARTY_MESSENGER_URL,
  CHRISTMAS_SETTINGS_KEY,
  type ChristmasPassOrder,
  ensureChristmasPassSettings,
  formatTicketNumber,
  generateTicketToken,
  getPassConfirmationEmailSubject,
  getPublicAppOrigin,
  markPassEmailBundleSent,
  preparePassEmailBundle,
  reconcilePassQuota,
  sendChristmasPassEmail,
} from "@/lib/event-passes";

export const dynamic = "force-dynamic";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

function extractCloudinaryPublicId(url?: string | null): string | null {
  if (!url || typeof url !== "string" || !url.includes("res.cloudinary.com")) return null;
  const match = url.match(/\/upload\/(?:v\d+\/)?(.+?)(?:\.[a-zA-Z0-9]+)?$/);
  return match?.[1] || null;
}

// PATCH /api/christmas-passes/[id] — Admin verify, reject, void, resend email, edit name, or door check-in
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  try {
    const { id } = await params;
    if (!id || !ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid pass order ID" }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "").trim();
    const { db } = await connectToDatabase();

    const order = (await db
      .collection("event_passes")
      .findOne({ _id: new ObjectId(id) })) as ChristmasPassOrder | null;
    if (!order) {
      return NextResponse.json({ error: "Pass order not found" }, { status: 404 });
    }

    const settings = await ensureChristmasPassSettings(db);
    const actorUid = auth.user.uid;
    const actorName = String(body.actorName || auth.user.email || "Admin");
    const now = new Date();

    if (action === "verify") {
      const sendEmailRequested = body.sendEmail !== false;
      // Atomically claim the order first so simultaneous clicks never waste ticket sequence numbers
      const lockResult = await db.collection("event_passes").findOneAndUpdate(
        { _id: new ObjectId(id), status: "pending_verification" },
        { $set: { status: "verifying", updatedAt: now } },
        { returnDocument: "after" }
      );
      if (!lockResult) {
        return NextResponse.json(
          { error: `Only pending orders can be verified (current status: ${order.status}).` },
          { status: 409 }
        );
      }

      try {
        const qty = order.attendees.length;
        const updatedSettings = await db.collection("settings").findOneAndUpdate(
          { _key: CHRISTMAS_SETTINGS_KEY },
          { $inc: { ticketSeq: qty }, $set: { updatedAt: now } },
          { returnDocument: "after" }
        );
        const endSeq = Number((updatedSettings as any)?.ticketSeq || qty);
        const startSeq = endSeq - qty + 1;

        const ticketedAttendees = order.attendees.map((att, idx) => ({
          ...att,
          ticketNumber: att.ticketNumber || formatTicketNumber(startSeq + idx),
          ticketToken: att.ticketToken || generateTicketToken(),
        }));

        const verifiedResult = await db.collection("event_passes").findOneAndUpdate(
          { _id: new ObjectId(id), status: "verifying" },
          {
            $set: {
              status: "verified",
              attendees: ticketedAttendees,
              reviewedBy: actorName,
              reviewedAt: now,
              updatedAt: new Date(),
            },
          },
          { returnDocument: "after" }
        );

        const ticketNumbers = ticketedAttendees.map((a) => a.ticketNumber).filter(Boolean).join(", ");
        const verifiedOrder = (verifiedResult || { ...order, status: "verified", attendees: ticketedAttendees }) as unknown as ChristmasPassOrder;

        let emailSent = false;
        let combinedPassCount = 0;
        if (sendEmailRequested) {
          try {
            const emailOrder = await preparePassEmailBundle(db, verifiedOrder);
            combinedPassCount = emailOrder.emailBundle ? emailOrder.quantity : 0;
            const emailPayload = await buildPassConfirmationEmail(
              emailOrder,
              settings,
              getPublicAppOrigin(request.url)
            );
            emailSent = await sendChristmasPassEmail({
              to: verifiedOrder.buyerEmail,
              subject: getPassConfirmationEmailSubject(emailOrder),
              html: emailPayload.html,
              attachments: emailPayload.attachments,
            });
            if (emailSent) {
              await markPassEmailBundleSent(db, emailOrder, new Date());
            }
          } catch (emailErr) {
            console.error("[christmas-passes verify] Email error:", emailErr);
          }
        }

        await db.collection("audit_log").insertOne({
          actorUid,
          actorName,
          actorRole: auth.user.role || "admin",
          action: "VERIFY_EVENT_PASS",
          category: "event_passes",
          targetId: id,
          targetTitle: verifiedOrder.orderCode,
          details: `Verified ${qty} Christmas Party Merry Family Celebration Pass(es) (${ticketNumbers}) for ${ticketedAttendees.map((a) => a.fullName).join(", ")}. Confirmation email sent: ${emailSent ? "yes" : "no"}`,
          createdAt: now,
        });

        return NextResponse.json({
          success: true,
          emailSent,
          combinedPassCount,
          ticketNumbers,
          order: { ...verifiedOrder, id, _id: undefined, confirmationEmailSent: emailSent },
        });
      } catch (verifyErr) {
        // Restore pending_verification if sequence assignment or update failed
        await db.collection("event_passes").updateOne(
          { _id: new ObjectId(id), status: "verifying" },
          { $set: { status: "pending_verification", updatedAt: new Date() } }
        ).catch(() => {});
        throw verifyErr;
      }
    }

    if (action === "resend_email") {
      if (order.status !== "verified") {
        return NextResponse.json(
          { error: "Official ticket confirmation can only be emailed for verified passes." },
          { status: 409 }
        );
      }
      // Ensure every attendee has a ticketToken before encoding QR links
      let attendeesForEmail = order.attendees;
      if (attendeesForEmail.some((a) => !a.ticketToken)) {
        attendeesForEmail = attendeesForEmail.map((a) => ({
          ...a,
          ticketToken: a.ticketToken || generateTicketToken(),
        }));
        await db.collection("event_passes").updateOne(
          { _id: new ObjectId(id) },
          { $set: { attendees: attendeesForEmail, updatedAt: now } }
        );
      }
      const orderWithTokens: ChristmasPassOrder = { ...order, attendees: attendeesForEmail };
      const ticketNumbers = attendeesForEmail.map((a) => a.ticketNumber).filter(Boolean).join(", ");
      const emailOrder = await preparePassEmailBundle(db, orderWithTokens, true);
      const emailPayload = await buildPassConfirmationEmail(
        emailOrder,
        settings,
        getPublicAppOrigin(request.url)
      );
      const emailSent = await sendChristmasPassEmail({
        to: order.buyerEmail,
        subject: getPassConfirmationEmailSubject(emailOrder),
        html: emailPayload.html,
        attachments: emailPayload.attachments,
      });
      if (emailSent) await markPassEmailBundleSent(db, emailOrder, now);
      await db.collection("audit_log").insertOne({
        actorUid,
        actorName,
        actorRole: auth.user.role || "admin",
        action: "RESEND_EVENT_PASS_EMAIL",
        category: "event_passes",
        targetId: id,
        targetTitle: order.orderCode,
        details: `${emailOrder.emailBundle ? "Sent combined complimentary + purchased" : "Resent"} Ticket # email (${emailOrder.attendees.map((a) => a.ticketNumber).filter(Boolean).join(", ") || ticketNumbers}) to ${order.buyerEmail}`,
        createdAt: now,
      });
      return NextResponse.json({
        success: true,
        emailSent,
        combinedPassCount: emailOrder.emailBundle ? emailOrder.quantity : 0,
      });
    }

    if (action === "reject" || action === "void") {
      const targetStatus = action === "reject" ? "rejected" : "voided";
      if (order.status === targetStatus) {
        return NextResponse.json({ error: `Order is already ${targetStatus}.` }, { status: 409 });
      }
      const reason = String(body.reason || (action === "reject" ? "Receipt could not be verified" : "Voided by admin")).trim();

      await db.collection("event_passes").updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            status: targetStatus,
            reviewNote: reason,
            reviewedBy: actorName,
            reviewedAt: now,
            updatedAt: now,
          },
        }
      );

      const remainingTaken = await reconcilePassQuota(db);

      if (action === "reject" && body.notifyBuyer === true) {
        try {
          await sendChristmasPassEmail({
            to: order.buyerEmail,
            subject: `Action Needed: Christmas Party Pass Order (${order.orderCode}) — Merry Explorers`,
            html: `<p style="font-family:Arial,sans-serif;font-size:14px;color:#334155;">Hi there,</p>
              <p style="font-family:Arial,sans-serif;font-size:14px;color:#334155;">We reviewed your Additional Merry Family Celebration Pass payment for order <strong>${order.orderCode}</strong>, but could not verify it yet:</p>
              <blockquote style="border-left:4px solid #ef4444;padding:8px 14px;margin:12px 0;background:#fef2f2;color:#991b1b;">${reason.replace(/[<>&]/g, "")}</blockquote>
              <p style="font-family:Arial,sans-serif;font-size:14px;color:#334155;">Your slots have been released. If you believe this was a mistake or would like to submit a clearer receipt, <a href="${CHRISTMAS_PARTY_MESSENGER_URL}" target="_blank" rel="noopener noreferrer">message us on Facebook</a> or re-submit on our website while passes are still available.</p>`,
          });
        } catch (err) {
          console.error("[christmas-passes reject] Notification email failed:", err);
        }
      }

      await db.collection("audit_log").insertOne({
        actorUid,
        actorName,
        actorRole: auth.user.role || "admin",
        action: action === "reject" ? "REJECT_EVENT_PASS" : "VOID_EVENT_PASS",
        category: "event_passes",
        targetId: id,
        targetTitle: order.orderCode,
        details: `${action === "reject" ? "Rejected" : "Voided"} ${order.quantity} pass(es) for ${order.attendees.map((a) => a.fullName).join(", ")}. Reason: ${reason}`,
        createdAt: now,
      });

      return NextResponse.json({ success: true, status: targetStatus, takenPasses: remainingTaken });
    }

    if (action === "toggle_checkin") {
      if (order.status !== "verified") {
        return NextResponse.json(
          { error: "Only verified passes can be checked in at the entrance." },
          { status: 409 }
        );
      }
      const attendeeId = String(body.attendeeId || "");
      const checkedIn = Boolean(body.checkedIn);
      if (!attendeeId) {
        return NextResponse.json({ error: "Missing attendeeId" }, { status: 400 });
      }
      if (!checkedIn) {
        const updateRes = await db.collection("event_passes").updateOne(
          {
            _id: new ObjectId(id),
            status: "verified",
            attendees: {
              $elemMatch: {
                id: attendeeId,
                checkedIn: true,
              },
            },
          },
          {
            $set: {
              "attendees.$.checkedIn": false,
              "attendees.$.checkedInAt": null,
              "attendees.$.checkedInBy": null,
              updatedAt: now,
            },
          }
        );

        const att = order.attendees.find((a) => a.id === attendeeId);
        if (!updateRes.matchedCount) {
          return NextResponse.json(
            { error: att ? `${att.fullName} is not currently checked in.` : "Attendee not found in this order" },
            { status: att ? 409 : 404 }
          );
        }

        await db.collection("audit_log").insertOne({
          actorUid,
          actorName,
          actorRole: auth.user.role || "admin",
          action: "RESET_CHECKIN_EVENT_PASS",
          category: "event_passes",
          targetId: id,
          targetTitle: att?.ticketNumber || order.orderCode,
          details: `Check-in reversed for ${att?.fullName || "Attendee"} (${att?.ticketNumber || order.orderCode}); pass is ready to scan again.`,
          createdAt: now,
        });

        return NextResponse.json({ success: true, checkedIn: false });
      }

      const updateRes = await db.collection("event_passes").updateOne(
        {
          _id: new ObjectId(id),
          status: "verified",
          attendees: {
            $elemMatch: {
              id: attendeeId,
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
        }
      );

      const att = order.attendees.find((a) => a.id === attendeeId);
      if (!updateRes.matchedCount) {
        if (att?.checkedIn) {
          return NextResponse.json(
            {
              error: `${att.fullName} (${att.ticketNumber || order.orderCode}) has already been scanned/checked in and can only be scanned once.`,
            },
            { status: 409 }
          );
        }
        return NextResponse.json({ error: "Attendee not found in this order" }, { status: 404 });
      }

      await db.collection("audit_log").insertOne({
        actorUid,
        actorName,
        actorRole: auth.user.role || "admin",
        action: "CHECKIN_EVENT_PASS",
        category: "event_passes",
        targetId: id,
        targetTitle: att?.ticketNumber || order.orderCode,
        details: `One-time entrance check-in for ${att?.fullName || "Attendee"} (${att?.ticketNumber || order.orderCode})`,
        createdAt: now,
      });

      return NextResponse.json({ success: true, checkedIn: true });
    }

    if (action === "edit_attendee") {
      const attendeeId = String(body.attendeeId || "");
      const formattedName = formatPersonName(body.fullName);
      if (!attendeeId || !isPlausiblePersonName(formattedName, true)) {
        return NextResponse.json(
          { error: "Please provide a valid full name (first and last name)." },
          { status: 400 }
        );
      }

      const updateRes = await db.collection("event_passes").updateOne(
        { _id: new ObjectId(id), "attendees.id": attendeeId },
        {
          $set: {
            "attendees.$.fullName": formattedName,
            updatedAt: now,
          },
        }
      );
      if (!updateRes.matchedCount) {
        return NextResponse.json({ error: "Attendee not found in this order" }, { status: 404 });
      }

      await db.collection("audit_log").insertOne({
        actorUid,
        actorName,
        actorRole: auth.user.role || "admin",
        action: "EDIT_EVENT_PASS_ATTENDEE",
        category: "event_passes",
        targetId: id,
        targetTitle: order.orderCode,
        details: `Updated attendee name to "${formattedName}" on order ${order.orderCode}`,
        createdAt: now,
      });

      return NextResponse.json({ success: true, fullName: formattedName });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error: any) {
    console.error("[christmas-passes PATCH]", error);
    return NextResponse.json({ error: error.message || "Failed to update pass order" }, { status: 500 });
  }
}

// DELETE /api/christmas-passes/[id] — Permanently delete order & destroy Cloudinary receipt
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  try {
    const { id } = await params;
    if (!id || !ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid pass order ID" }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const reason = String(body.reason || "Deleted permanently by admin").trim();
    const actorName = String(body.actorName || auth.user.email || "Admin");

    const { db } = await connectToDatabase();
    const order = (await db
      .collection("event_passes")
      .findOne({ _id: new ObjectId(id) })) as ChristmasPassOrder | null;
    if (!order) {
      return NextResponse.json({ error: "Pass order not found" }, { status: 404 });
    }

    // Destroy Cloudinary receipt asset safely if not referenced elsewhere
    const publicId = order.receiptPublicId || extractCloudinaryPublicId(order.receiptUrl);
    if (publicId) {
      try {
        const sharedRef = await db.collection("event_passes").findOne({
          _id: { $ne: new ObjectId(id) },
          receiptPublicId: publicId,
        });
        if (!sharedRef) {
          await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
        }
      } catch (cloudErr) {
        console.warn("[christmas-passes DELETE] Cloudinary cleanup warning:", publicId, cloudErr);
      }
    }

    await db.collection("event_passes").deleteOne({ _id: new ObjectId(id) });
    const takenPasses = await reconcilePassQuota(db);

    await db.collection("audit_log").insertOne({
      actorUid: auth.user.uid,
      actorName,
      actorRole: auth.user.role || "admin",
      action: "DELETE_EVENT_PASS",
      category: "event_passes",
      targetId: id,
      targetTitle: order.orderCode,
      details: `Permanently deleted order ${order.orderCode} (${order.attendees.map((a) => a.fullName).join(", ")}). Reason: ${reason}`,
      createdAt: new Date(),
    });

    return NextResponse.json({ success: true, takenPasses });
  } catch (error: any) {
    console.error("[christmas-passes DELETE]", error);
    return NextResponse.json({ error: error.message || "Failed to delete pass order" }, { status: 500 });
  }
}
