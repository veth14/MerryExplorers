import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import {
  CHRISTMAS_EVENT_KEY,
  type ChristmasPassOrder,
  generateTicketToken,
} from "@/lib/event-passes";

export const dynamic = "force-dynamic";

// POST /api/christmas-passes/ticket/lookup — Public lookup using buyerEmail + (orderCode OR ticketNumber)
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    const code = String(body.code || "").trim().toUpperCase().replace(/\s+/g, "");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Please enter the email address used when purchasing the pass." },
        { status: 400 }
      );
    }
    if (!code || code.length < 4) {
      return NextResponse.json(
        { error: "Please enter your Order Code (e.g. XMAS-XXXXXX) or Ticket # (e.g. MX-XMAS-01)." },
        { status: 400 }
      );
    }

    const { db } = await connectToDatabase();
    const escapedCode = code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const order = (await db.collection("event_passes").findOne({
      eventKey: CHRISTMAS_EVENT_KEY,
      buyerEmail: email,
      $or: [
        { orderCode: { $regex: `^${escapedCode}$`, $options: "i" } },
        { "attendees.ticketNumber": { $regex: `^${escapedCode}$`, $options: "i" } },
      ],
    })) as ChristmasPassOrder | null;

    if (!order) {
      return NextResponse.json(
        {
          error:
            "No matching ticket found for that email and Order Code / Ticket #. Note that tickets are issued after payment verification.",
        },
        { status: 404 }
      );
    }

    if (order.status === "pending_verification") {
      return NextResponse.json(
        {
          error:
            "Your payment receipt is still being verified by our admin team. Once verified, your event ticket will be activated and emailed!",
          pending: true,
        },
        { status: 409 }
      );
    }

    // Lazily ensure tokens exist if an attendee was verified prior to ticketToken support
    let attendees = order.attendees || [];
    if (attendees.some((a) => !a.ticketToken)) {
      attendees = attendees.map((a) => ({
        ...a,
        ticketToken: a.ticketToken || generateTicketToken(),
      }));
      await db.collection("event_passes").updateOne(
        { _id: order._id as any },
        { $set: { attendees, updatedAt: new Date() } }
      );
    }

    const matchingAttendee =
      attendees.find((a) => String(a.ticketNumber || "").toUpperCase() === code) || attendees[0];

    if (!matchingAttendee?.ticketToken) {
      return NextResponse.json(
        { error: "No virtual ticket token found for this order." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      ticketToken: matchingAttendee.ticketToken,
    });
  } catch (error: any) {
    console.error("[christmas-passes ticket lookup POST]", error);
    return NextResponse.json({ error: "Unable to look up virtual ticket." }, { status: 500 });
  }
}
