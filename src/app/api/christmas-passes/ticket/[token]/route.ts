import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import {
  CHRISTMAS_EVENT_KEY,
  DEFAULT_CHRISTMAS_EVENT_ADDRESS,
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

    let walletOrders = [order];
    const registrationId = String(order.familyClaim?.matchedRegistrationId || "");
    const isAdventure3FreeOrder = (candidate: ChristmasPassOrder) =>
      candidate.pricingTier === "adventure3_free" || candidate.complimentarySource === "adventure3";
    const isComplimentaryOrder = (candidate: ChristmasPassOrder) => Boolean(
      candidate.isComplimentary || candidate.pricingTier === "adventure3_free" || candidate.pricingTier === "complimentary"
    );

    if (order.status === "verified" && registrationId && (!order.isComplimentary || isAdventure3FreeOrder(order))) {
      const familyOrders = (await db.collection("event_passes").find({
        eventKey: CHRISTMAS_EVENT_KEY,
        status: "verified",
        "familyClaim.matchedRegistrationId": registrationId,
      }).toArray()) as unknown as ChristmasPassOrder[];
      const eligibleOrders = familyOrders.filter((candidate) =>
        isAdventure3FreeOrder(candidate) || !isComplimentaryOrder(candidate)
      );
      if (
        eligibleOrders.some(isAdventure3FreeOrder) &&
        eligibleOrders.some((candidate) => !isComplimentaryOrder(candidate))
      ) {
        walletOrders = eligibleOrders;
      }
    }

    const mappedAttendees = walletOrders.flatMap((walletOrder) => {
      const complimentary = isComplimentaryOrder(walletOrder);
      const sourceLabel = complimentary
        ? walletOrder.complimentarySource === "adventure3" || walletOrder.pricingTier === "adventure3_free"
          ? "FREE · ADVENTURE 3"
          : walletOrder.complimentarySource === "ballet"
          ? "FREE · BALLET"
          : "FREE · COMPLIMENTARY"
        : `PAID · ADDITIONAL PASS · ₱${Number(walletOrder.unitPrice || 0).toLocaleString("en-PH")}`;
      return walletOrder.attendees.map((att) => ({
        id: att.id,
        fullName: att.fullName,
        role: att.role || null,
        ticketNumber: att.ticketNumber,
        ticketToken: att.ticketToken || "",
        checkedIn: Boolean(att.checkedIn),
        checkedInAt: att.checkedInAt || null,
        passSource: complimentary ? "complimentary" : "paid",
        passSourceLabel: sourceLabel,
        passOrderCode: walletOrder.orderCode,
        passPricingTier: walletOrder.pricingTier,
        passUnitPrice: walletOrder.unitPrice,
        passComplimentarySource: walletOrder.complimentarySource || null,
      }));
    });
    const activeAttendee = mappedAttendees.find((att) => att.ticketToken.toLowerCase() === cleanToken);
    const orderCodes = [...new Set(walletOrders.map((walletOrder) => walletOrder.orderCode))];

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
          orderCodes,
          attendee: activeAttendee || {
            id: attendee.id,
            fullName: attendee.fullName,
            role: attendee.role || null,
            ticketNumber: attendee.ticketNumber,
            ticketToken: attendee.ticketToken,
            checkedIn: Boolean(attendee.checkedIn),
            checkedInAt: attendee.checkedInAt || null,
            passSource: isComplimentaryOrder(order) ? "complimentary" : "paid",
            passSourceLabel: isComplimentaryOrder(order) ? "FREE · COMPLIMENTARY" : "PAID · ADDITIONAL PASS",
          },
          attendees: mappedAttendees,
          event: {
            eventTitle: settings.eventTitle || "Merry Explorers Christmas Party",
            eventDate: settings.eventDate || "2026-12-19",
            eventTime: settings.eventTime || "To be announced",
            eventVenue:
              settings.eventVenue ||
              "McDonald's Vicas Camarin",
            eventAddress: settings.eventAddress || DEFAULT_CHRISTMAS_EVENT_ADDRESS,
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
