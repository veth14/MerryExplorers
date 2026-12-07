import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import {
  CHRISTMAS_EVENT_KEY,
  ensureChristmasPassSettings,
  type ChristmasPassOrder,
} from "@/lib/event-passes";

export const dynamic = "force-dynamic";

// GET /api/christmas-passes/ticket/[token] — Public virtual ticket lookup (privacy-safe)
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    const cleanToken = String(token || "").trim().toLowerCase();
    if (!cleanToken || cleanToken.length < 16) {
      return NextResponse.json({ error: "Invalid ticket link" }, { status: 400 });
    }

    const { db } = await connectToDatabase();
    const [order, settings] = await Promise.all([
      db.collection("event_passes").findOne({
        eventKey: CHRISTMAS_EVENT_KEY,
        "attendees.ticketToken": cleanToken,
      }) as Promise<ChristmasPassOrder | null>,
      ensureChristmasPassSettings(db),
    ]);

    if (!order) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const attendee = order.attendees.find(
      (a) => String(a.ticketToken || "").toLowerCase() === cleanToken
    );
    if (!attendee) {
      return NextResponse.json({ error: "Ticket attendee not found" }, { status: 404 });
    }

    const mappedAttendees = order.attendees.map((att) => ({
      id: att.id,
      fullName: att.fullName,
      role: att.role || null,
      ticketNumber: att.ticketNumber,
      ticketToken: att.ticketToken || "",
      checkedIn: Boolean(att.checkedIn),
      checkedInAt: att.checkedInAt || null,
    }));

    return NextResponse.json(
      {
        success: true,
        ticket: {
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
          reviewNote: order.status === "voided" || order.status === "rejected" ? order.reviewNote || null : null,
          attendee: {
            id: attendee.id,
            fullName: attendee.fullName,
            role: attendee.role || null,
            ticketNumber: attendee.ticketNumber,
            ticketToken: attendee.ticketToken,
            checkedIn: Boolean(attendee.checkedIn),
            checkedInAt: attendee.checkedInAt || null,
          },
          attendees: mappedAttendees,
          event: {
            eventTitle: settings.eventTitle || "Merry Explorers Christmas Party",
            eventDate: settings.eventDate || "2026-12-19",
            eventTime: settings.eventTime || "To be announced",
            eventVenue:
              settings.eventVenue ||
              "Merry Explorers Center, 2nd floor, Starla 88 Bldg., Camarin Road, Caloocan",
          },
        },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error: any) {
    console.error("[christmas-passes ticket GET]", error);
    return NextResponse.json({ error: "Failed to load ticket" }, { status: 500 });
  }
}
