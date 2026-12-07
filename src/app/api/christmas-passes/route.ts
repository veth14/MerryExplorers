import { NextResponse } from "next/server";
import { v2 as cloudinary } from "cloudinary";
import { connectToDatabase } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth-guard";
import { hasDuplicatePaymentReference } from "@/lib/payment-reference";
import { formatPersonName, isPlausiblePersonName } from "@/lib/person-name-validation";
import { getManilaTodayIso } from "@/lib/payment-terms";
import {
  ADV3_PASS_PRICE,
  buildPassReceiptAckEmailHtml,
  CHRISTMAS_EVENT_KEY,
  CHRISTMAS_SALE_START_DATE,
  CHRISTMAS_SETTINGS_KEY,
  DEFAULT_MAX_PASSES,
  ensureChristmasPassSettings,
  findAdventure3FamilyMatch,
  generateOrderCode,
  generateTicketToken,
  MAX_PASSES_PER_ORDER,
  normalizePhoneDigits,
  type PassPaymentMethod,
  reconcilePassQuota,
  REGULAR_PASS_PRICE,
  sendChristmasPassEmail,
  SUPPORTED_PASS_METHODS,
  syncAdventure3ComplimentaryPasses,
} from "@/lib/event-passes";

export const dynamic = "force-dynamic";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// GET /api/christmas-passes
// Public: returns slot availability + pricing + event info (no PII).
// Admin (`?scope=admin` with valid admin Bearer token): returns all pass orders + metrics.
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const scope = searchParams.get("scope");

    const { db } = await connectToDatabase();

    // When admin dashboard loads, auto-sync any newly enrolled/approved Adventure 3 families (idempotent, free, excluded from quota)
    if (scope === "admin") {
      const auth = await requireAdmin(request);
      if ("response" in auth) return auth.response;
      await syncAdventure3ComplimentaryPasses(db, auth.user.email || "Admin").catch((err) =>
        console.warn("[christmas-passes GET admin sync]", err)
      );

      const settings = await ensureChristmasPassSettings(db);
      const maxPasses = Number(settings.maxPasses) || DEFAULT_MAX_PASSES;
      const adv3Price = Number(settings.adv3Price) || ADV3_PASS_PRICE;
      const regularPrice = Number(settings.regularPrice) || REGULAR_PASS_PRICE;
      const saleStartDate = settings.saleStartDate || CHRISTMAS_SALE_START_DATE;

      const allOrders = await db
        .collection("event_passes")
        .find({ eventKey: CHRISTMAS_EVENT_KEY })
        .sort({ isComplimentary: 1, submittedAt: -1, createdAt: -1 })
        .toArray();

      // Lazily ensure verified orders always carry a ticketToken
      for (const o of allOrders) {
        if (o.status === "verified" && Array.isArray(o.attendees) && o.attendees.some((a: any) => !a?.ticketToken)) {
          o.attendees = o.attendees.map((a: any) => ({
            ...a,
            ticketToken: a.ticketToken || generateTicketToken(),
          }));
          await db.collection("event_passes").updateOne(
            { _id: o._id },
            { $set: { attendees: o.attendees, updatedAt: new Date() } }
          );
        }
      }

      let takenPasses = 0;
      let verifiedPasses = 0;
      let verifiedAdditionalPasses = 0;
      let pendingPasses = 0;
      let checkedInPasses = 0;
      let verifiedRevenue = 0;
      let complimentaryPasses = 0;
      let complimentaryStudents = 0;
      let complimentaryUnsentEmails = 0;

      for (const o of allOrders) {
        const isFree = Boolean(o.isComplimentary || o.pricingTier === "adventure3_free");
        const qty = Number(o.quantity) || 0;
        const isActiveStatus = o.status === "pending_verification" || o.status === "verifying" || o.status === "verified";

        if (!isFree && isActiveStatus) {
          takenPasses += qty;
        }

        if (o.status === "verified") {
          verifiedPasses += qty;
          if (isFree) {
            complimentaryPasses += qty;
            complimentaryStudents += 1;
            if (!o.confirmationEmailSent) complimentaryUnsentEmails += 1;
          } else {
            verifiedAdditionalPasses += qty;
            verifiedRevenue += Number(o.amountPaid || o.expectedTotal || 0);
          }
          for (const a of o.attendees || []) {
            if (a?.checkedIn) checkedInPasses += 1;
          }
        } else if (!isFree && o.status === "pending_verification") {
          pendingPasses += qty;
        }
      }

      if (takenPasses !== Number(settings.reservedCount || 0)) {
        await db.collection("settings").updateOne(
          { _key: CHRISTMAS_SETTINGS_KEY },
          { $set: { reservedCount: takenPasses, updatedAt: new Date() } }
        );
      }

      const remainingPasses = Math.max(0, maxPasses - takenPasses);
      const todayIso = getManilaTodayIso();
      const isBeforeStartDate = todayIso < saleStartDate;
      const isSoldOut = remainingPasses <= 0;
      const underDevelopment = Boolean(settings.underDevelopment);
      const canPurchase = !underDevelopment && Boolean(settings.salesOpen) && !isBeforeStartDate && !isSoldOut;

      const formattedOrders = allOrders.map((o) => ({
        ...o,
        id: o._id.toString(),
        _id: undefined,
      }));

      return NextResponse.json(
        {
          success: true,
          summary: {
            eventKey: CHRISTMAS_EVENT_KEY,
            eventTitle: settings.eventTitle || "Merry Explorers Christmas Party",
            eventDate: settings.eventDate || "2026-12-19",
            eventTime: settings.eventTime || "To be announced",
            eventVenue:
              settings.eventVenue ||
              "Merry Explorers Center, 2nd floor, Starla 88 Bldg., Camarin Road, Caloocan",
            saleStartDate,
            salesOpen: Boolean(settings.salesOpen),
            underDevelopment,
            isBeforeStartDate,
            isSoldOut,
            canPurchase,
            maxPasses,
            maxPassesPerOrder: MAX_PASSES_PER_ORDER,
            takenPasses,
            remainingPasses,
            adv3Price,
            regularPrice,
            verifiedPasses,
            verifiedAdditionalPasses,
            pendingPasses,
            checkedInPasses,
            verifiedRevenue,
            complimentaryPasses,
            complimentaryStudents,
            complimentaryUnsentEmails,
            totalOrders: formattedOrders.length,
            ticketSeq: Number(settings.ticketSeq || 0),
          },
          orders: formattedOrders,
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const settings = await ensureChristmasPassSettings(db);
    const maxPasses = Number(settings.maxPasses) || DEFAULT_MAX_PASSES;
    const adv3Price = Number(settings.adv3Price) || ADV3_PASS_PRICE;
    const regularPrice = Number(settings.regularPrice) || REGULAR_PASS_PRICE;
    const saleStartDate = settings.saleStartDate || CHRISTMAS_SALE_START_DATE;

    // Live count from active additional (non-complimentary) orders ONLY
    const activeOrders = await db
      .collection("event_passes")
      .find(
        {
          eventKey: CHRISTMAS_EVENT_KEY,
          isComplimentary: { $ne: true },
          pricingTier: { $ne: "adventure3_free" },
          status: { $in: ["pending_verification", "verifying", "verified"] },
        },
        { projection: { quantity: 1 } }
      )
      .toArray();

    const takenPasses = activeOrders.reduce((sum, o) => sum + (Number(o.quantity) || 0), 0);

    if (takenPasses !== Number(settings.reservedCount || 0)) {
      await db.collection("settings").updateOne(
        { _key: CHRISTMAS_SETTINGS_KEY },
        { $set: { reservedCount: takenPasses, updatedAt: new Date() } }
      );
    }

    const remainingPasses = Math.max(0, maxPasses - takenPasses);
    const todayIso = getManilaTodayIso();
    const isBeforeStartDate = todayIso < saleStartDate;
    const isSoldOut = remainingPasses <= 0;
    const underDevelopment = Boolean(settings.underDevelopment);
    const canPurchase = !underDevelopment && Boolean(settings.salesOpen) && !isBeforeStartDate && !isSoldOut;

    const publicSummary = {
      eventKey: CHRISTMAS_EVENT_KEY,
      eventTitle: settings.eventTitle || "Merry Explorers Christmas Party",
      eventDate: settings.eventDate || "2026-12-19",
      eventTime: settings.eventTime || "To be announced",
      eventVenue:
        settings.eventVenue ||
        "Merry Explorers Center, 2nd floor, Starla 88 Bldg., Camarin Road, Caloocan",
      saleStartDate,
      salesOpen: Boolean(settings.salesOpen),
      underDevelopment,
      isBeforeStartDate,
      isSoldOut,
      canPurchase,
      maxPasses,
      maxPassesPerOrder: MAX_PASSES_PER_ORDER,
      takenPasses,
      remainingPasses,
      adv3Price,
      regularPrice,
    };

    return NextResponse.json(
      { success: true, summary: publicSummary },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error: any) {
    console.error("[christmas-passes GET]", error);
    return NextResponse.json({ error: "Failed to load Christmas pass information" }, { status: 500 });
  }
}

// POST /api/christmas-passes — Public pass purchase with inline receipt upload & atomic quota check
export async function POST(request: Request) {
  let dbRef: any = null;
  let reservedQuantity = 0;
  let uploadedPublicId = "";

  try {
    const body = await request.json().catch(() => ({}));
    const {
      attendees: rawAttendees,
      buyerContactNumber,
      buyerEmail,
      lookupChildName,
      paymentMethod,
      amountPaid,
      referenceNumber,
      receiptBase64,
      acknowledgementAccepted,
    } = body;

    const { db } = await connectToDatabase();
    dbRef = db;
    const settings = await ensureChristmasPassSettings(db);

    // 1. Check under-development mode, sale window & open status
    if (settings.underDevelopment) {
      return NextResponse.json(
        { error: "Additional Adult Pass checkout is currently under development. Please check back soon!" },
        { status: 503 }
      );
    }
    const todayIso = getManilaTodayIso();
    const saleStartDate = settings.saleStartDate || CHRISTMAS_SALE_START_DATE;
    if (todayIso < saleStartDate) {
      return NextResponse.json(
        { error: `Additional pass selling begins on ${saleStartDate}. Please check back soon!` },
        { status: 403 }
      );
    }
    if (!settings.salesOpen) {
      return NextResponse.json(
        { error: "Christmas Party adult pass selling is currently closed." },
        { status: 409 }
      );
    }

    // 2. Validate policy acknowledgement
    if (acknowledgementAccepted !== true) {
      return NextResponse.json(
        {
          error:
            "Please confirm that you understand adult passes are non-refundable, non-transferable, and require a valid ID on December 19.",
        },
        { status: 400 }
      );
    }

    // 3. Validate attendee names (1..MAX_PASSES_PER_ORDER)
    const attendeeList: string[] = Array.isArray(rawAttendees)
      ? rawAttendees.map((item) =>
          typeof item === "string" ? item : String(item?.fullName || "")
        )
      : [];

    if (attendeeList.length < 1 || attendeeList.length > MAX_PASSES_PER_ORDER) {
      return NextResponse.json(
        { error: `Please select between 1 and ${MAX_PASSES_PER_ORDER} passes per checkout.` },
        { status: 400 }
      );
    }

    const formattedAttendees: string[] = [];
    const seenNames = new Set<string>();
    for (let i = 0; i < attendeeList.length; i++) {
      const cleaned = formatPersonName(attendeeList[i]);
      if (!isPlausiblePersonName(cleaned, true)) {
        return NextResponse.json(
          {
            error: `Please enter the full name (first and last name) for Attendee #${i + 1} as shown on their valid ID.`,
          },
          { status: 400 }
        );
      }
      const key = cleaned.toLowerCase();
      if (seenNames.has(key)) {
        return NextResponse.json(
          {
            error: `Duplicate attendee name "${cleaned}" detected. Each pass must belong to a different attendee.`,
          },
          { status: 400 }
        );
      }
      seenNames.add(key);
      formattedAttendees.push(cleaned);
    }

    // 4. Validate buyer contact number & email
    const cleanEmail = String(buyerEmail || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return NextResponse.json(
        { error: "Please enter a valid email address for your Ticket confirmation." },
        { status: 400 }
      );
    }

    const cleanPhoneRaw = String(buyerContactNumber || "").trim();
    const cleanPhoneDigits = normalizePhoneDigits(cleanPhoneRaw);
    if (cleanPhoneDigits.length < 10) {
      return NextResponse.json(
        { error: "Please enter a valid contact number (at least 10 digits)." },
        { status: 400 }
      );
    }

    // 5. Validate inline payment fields
    if (!SUPPORTED_PASS_METHODS.includes(paymentMethod as PassPaymentMethod)) {
      return NextResponse.json({ error: "Please choose GCash, BPI, or Mari Bank." }, { status: 400 });
    }
    const cleanRef = String(referenceNumber || "").trim();
    if (cleanRef.length < 4) {
      return NextResponse.json(
        { error: "Please enter the payment reference number from your receipt." },
        { status: 400 }
      );
    }
    if (typeof receiptBase64 !== "string" || !/^data:image\//.test(receiptBase64)) {
      return NextResponse.json(
        { error: "Please upload your payment receipt screenshot." },
        { status: 400 }
      );
    }
    if (receiptBase64.length > 2_500_000) {
      return NextResponse.json(
        { error: "The receipt image is too large. Please upload a smaller screenshot." },
        { status: 413 }
      );
    }

    // 6. Compute authoritative price server-side (Adv 3 ₱550 vs Non-Adv 3 ₱600)
    const familyMatch = await findAdventure3FamilyMatch(db, {
      email: cleanEmail,
      phone: cleanPhoneRaw,
      childName: typeof lookupChildName === "string" ? lookupChildName : "",
    });

    const adv3Price = Number(settings.adv3Price) || ADV3_PASS_PRICE;
    const regularPrice = Number(settings.regularPrice) || REGULAR_PASS_PRICE;
    const pricingTier = familyMatch.eligible ? "adventure3" : "regular";
    const unitPrice = familyMatch.eligible ? adv3Price : regularPrice;
    const quantity = formattedAttendees.length;
    const expectedTotal = unitPrice * quantity;
    const parsedPaid = Math.round(Number(amountPaid) * 100) / 100;

    if (!Number.isFinite(parsedPaid) || parsedPaid + 0.01 < expectedTotal) {
      return NextResponse.json(
        {
          error: `Amount paid must be at least ₱${expectedTotal.toLocaleString("en-PH")} (${quantity} × ₱${unitPrice}).`,
        },
        { status: 400 }
      );
    }

    // 7. Reject duplicate reference numbers across registrations and event passes
    if (await hasDuplicatePaymentReference(db, cleanRef)) {
      return NextResponse.json(
        {
          error:
            "This reference number has already been used for another payment. Please double-check your receipt.",
        },
        { status: 409 }
      );
    }

    // 8. Atomically reserve slots against the 20-pass cap
    const reserveResult = await db.collection("settings").findOneAndUpdate(
      {
        _key: CHRISTMAS_SETTINGS_KEY,
        salesOpen: true,
        $expr: { $lte: [{ $add: ["$reservedCount", quantity] }, "$maxPasses"] },
      },
      { $inc: { reservedCount: quantity }, $set: { updatedAt: new Date() } },
      { returnDocument: "after" }
    );

    if (!reserveResult) {
      const liveTaken = await reconcilePassQuota(db);
      const maxPasses = Number(settings.maxPasses) || DEFAULT_MAX_PASSES;
      const left = Math.max(0, maxPasses - liveTaken);
      return NextResponse.json(
        {
          error:
            left === 0
              ? `Sorry, all ${maxPasses} adult passes for the December 19 Christmas Party are sold out.`
              : `Only ${left} adult pass${left === 1 ? "" : "es"} remaining. Please reduce your quantity and try again.`,
          remainingPasses: left,
        },
        { status: 409 }
      );
    }
    reservedQuantity = quantity;

    // 9. Upload receipt image to Cloudinary
    let receiptUrl = "";
    try {
      const uploaded = await cloudinary.uploader.upload(receiptBase64, {
        folder: "merry_explorers_event_passes",
        resource_type: "image",
      });
      receiptUrl = uploaded.secure_url;
      uploadedPublicId = uploaded.public_id;
    } catch (uploadErr) {
      console.error("[christmas-passes POST] Cloudinary upload error:", uploadErr);
      await db.collection("settings").updateOne(
        { _key: CHRISTMAS_SETTINGS_KEY },
        { $inc: { reservedCount: -reservedQuantity }, $set: { updatedAt: new Date() } }
      );
      reservedQuantity = 0;
      return NextResponse.json(
        { error: "Failed to upload payment receipt. Please try again." },
        { status: 502 }
      );
    }

    // 10. Save order in event_passes
    const now = new Date();
    const orderCode = generateOrderCode();
    const attendeesDocs = formattedAttendees.map((fullName) => ({
      id: crypto.randomUUID(),
      fullName,
      ticketNumber: null,
      checkedIn: false,
      checkedInAt: null,
      checkedInBy: null,
    }));

    const newOrder = {
      eventKey: CHRISTMAS_EVENT_KEY,
      orderCode,
      status: "pending_verification" as const,
      quantity,
      attendees: attendeesDocs,
      buyerEmail: cleanEmail,
      buyerContactNumber: cleanPhoneRaw,
      pricingTier: pricingTier as "adventure3" | "regular",
      unitPrice,
      expectedTotal,
      amountPaid: parsedPaid,
      paymentMethod: paymentMethod as PassPaymentMethod,
      referenceNumber: cleanRef,
      receiptUrl,
      receiptPublicId: uploadedPublicId,
      familyClaim: {
        matchedBy: familyMatch.matchedBy,
        lookupChildInput: typeof lookupChildName === "string" && lookupChildName.trim() ? lookupChildName.trim() : null,
        matchedRegistrationId: familyMatch.matchedRegistrationId,
        matchedChildName: familyMatch.matchedChildName,
        matchedParentName: familyMatch.matchedParentName,
      },
      acknowledgementAccepted: true,
      confirmationEmailSent: false,
      confirmationEmailSentAt: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      submittedAt: now,
      createdAt: now,
      updatedAt: now,
    };

    const insertRes = await db.collection("event_passes").insertOne(newOrder);
    // Clear rollback trackers once committed cleanly
    reservedQuantity = 0;
    uploadedPublicId = "";

    // 11. Notify admins
    try {
      await db.collection("notifications").insertOne({
        title: "New Christmas Party Adult Pass Order",
        message: `${formattedAttendees.join(", ")} (${quantity} pass${quantity > 1 ? "es" : ""} · ₱${expectedTotal.toLocaleString("en-PH")}) awaiting payment verification.`,
        type: "info",
        read: false,
        link: "/admin/event-passes",
        time: now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" }),
        createdAt: now,
      });
    } catch { /* non-fatal */ }

    // 12. Send initial receipt-received acknowledgment email (official Ticket # email arrives on admin verify)
    let ackEmailSent = false;
    try {
      ackEmailSent = await sendChristmasPassEmail({
        to: cleanEmail,
        subject: `Receipt Received (${orderCode}) — Merry Explorers Christmas Party Adult Pass`,
        html: buildPassReceiptAckEmailHtml({ ...newOrder, _id: insertRes.insertedId }),
      });
    } catch (mailErr) {
      console.error("[christmas-passes POST] Ack email failed:", mailErr);
    }

    return NextResponse.json(
      {
        success: true,
        order: {
          id: insertRes.insertedId.toString(),
          orderCode,
          status: newOrder.status,
          quantity,
          attendees: attendeesDocs,
          pricingTier,
          unitPrice,
          expectedTotal,
          amountPaid: parsedPaid,
          buyerEmail: cleanEmail,
          ackEmailSent,
        },
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("[christmas-passes POST]", error);
    // Roll back reserved slots & orphan Cloudinary image if an unexpected error happened mid-flight
    if (dbRef && reservedQuantity > 0) {
      await dbRef
        .collection("settings")
        .updateOne(
          { _key: CHRISTMAS_SETTINGS_KEY },
          { $inc: { reservedCount: -reservedQuantity }, $set: { updatedAt: new Date() } }
        )
        .catch(() => {});
    }
    if (uploadedPublicId) {
      await cloudinary.uploader.destroy(uploadedPublicId).catch(() => {});
    }
    return NextResponse.json(
      { error: error.message || "Failed to process your pass purchase" },
      { status: 500 }
    );
  }
}
