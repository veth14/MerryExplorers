import crypto from "crypto";
import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { v2 as cloudinary } from "cloudinary";
import { connectToDatabase } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth-guard";
import { hasDuplicatePaymentReference } from "@/lib/payment-reference";
import { formatPersonName, isPlausiblePersonName } from "@/lib/person-name-validation";
import { getManilaTodayIso } from "@/lib/payment-terms";
import {
  ADV3_PASS_PRICE,
  buildPassConfirmationEmail,
  buildPassReceiptAckEmailHtml,
  CHRISTMAS_EVENT_KEY,
  DEFAULT_CHRISTMAS_EVENT_ADDRESS,
  CHRISTMAS_SALE_START_DATE,
  CHRISTMAS_SETTINGS_KEY,
  type ChristmasPassOrder,
  DEFAULT_MAX_PASSES,
  DEFAULT_MAX_PASSES_PER_FAMILY,
  ensureChristmasPassSettings,
  findAdventure3FamilyMatch,
  formatTicketNumber,
  generateOrderCode,
  generateTicketToken,
  getPassConfirmationEmailSubject,
  getPublicAppOrigin,
  markPassEmailBundleSent,
  MAX_PASSES_PER_ORDER,
  normalizePhoneDigits,
  preparePassEmailBundle,
  type PassAttendee,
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

interface EnrolledFamilyOption {
  id: string;
  childName: string;
  parentName: string;
  email: string;
  phone: string;
  program: string;
  adventureNumber: number | null;
}

interface EnrolledFamilyCandidate extends EnrolledFamilyOption {
  phoneDigits: string;
  dob: string;
  recencyMs: number;
  fromStudentDoc: boolean;
  tokens: string[];
}

function cleanOptionalContact(value: unknown, mode: "email" | "phone"): string {
  const s = String(value ?? "").trim();
  if (!s || /^n\/?a$/i.test(s) || s === "-") return "";
  if (mode === "email") {
    const lower = s.toLowerCase();
    return lower.includes("@") ? lower : "";
  }
  return s;
}

function normalizeChildMatchTokens(name: string): string[] {
  const tokens = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  // Strip single-letter middle initials (e.g. "J.", "E.") while keeping full tokens and multi-char suffixes ("Jr", "II")
  if (tokens.length <= 2) return tokens;
  return tokens.filter((t, idx) => idx === 0 || idx === tokens.length - 1 || t.length > 1);
}

function extractRecordRecencyMs(doc: any, fromStudentDoc: boolean): number {
  const primary = fromStudentDoc
    ? doc.enrolledAt || doc.submittedAt || doc.approvedAt || doc.updatedAt
    : doc.submittedAt || doc.approvedAt || doc.updatedAt;
  if (primary) {
    const ms = new Date(primary).getTime();
    if (!Number.isNaN(ms)) return ms;
  }
  if (doc?._id && typeof doc._id.getTimestamp === "function") {
    return doc._id.getTimestamp().getTime();
  }
  return 0;
}

function toEnrolledFamilyCandidate(doc: any, fromStudentDoc: boolean): EnrolledFamilyCandidate | null {
  const rawChild = `${doc?.childInfo?.firstName || ""} ${doc?.childInfo?.lastName || ""}`
    .trim()
    .replace(/\s+/g, " ");
  if (!rawChild) return null;

  const childName = formatPersonName(rawChild) || rawChild;
  const rawParent = String(doc?.parentInfo?.name || "").trim().replace(/\s+/g, " ");
  const parentName = rawParent ? formatPersonName(rawParent) || rawParent : "";
  const phone = cleanOptionalContact(doc?.parentInfo?.phone, "phone");

  return {
    id: fromStudentDoc ? String(doc.registrationId || doc._id.toString()) : doc._id.toString(),
    childName,
    parentName,
    email: cleanOptionalContact(doc?.parentInfo?.email, "email"),
    phone,
    phoneDigits: normalizePhoneDigits(phone),
    dob: String(doc?.childInfo?.dateOfBirth || doc?.childInfo?.dob || "").trim(),
    program: String(doc?.program || ""),
    adventureNumber: typeof doc?.adventureNumber === "number" ? doc.adventureNumber : null,
    recencyMs: extractRecordRecencyMs(doc, fromStudentDoc),
    fromStudentDoc,
    tokens: normalizeChildMatchTokens(rawChild),
  };
}

function isSameEnrolledChild(a: EnrolledFamilyCandidate, b: EnrolledFamilyCandidate): boolean {
  if (!a.tokens.length || !b.tokens.length) return false;
  if (a.tokens.length >= 2 && a.tokens.join(" ") === b.tokens.join(" ")) return true;

  const [shorter, longer] = a.tokens.length <= b.tokens.length ? [a.tokens, b.tokens] : [b.tokens, a.tokens];
  const sameFirstLast =
    shorter.length >= 2 &&
    shorter[0] === longer[0] &&
    shorter[shorter.length - 1] === longer[longer.length - 1];

  const samePhone = Boolean(a.phoneDigits.length >= 10 && a.phoneDigits === b.phoneDigits);
  const sameEmail = Boolean(a.email && a.email === b.email);
  const sameDob = Boolean(a.dob && a.dob === b.dob);

  if (shorter.length === 1) {
    return a.tokens[0] === b.tokens[0] && (samePhone || sameEmail || sameDob);
  }
  if (!sameFirstLast) return false;

  // Handle omitted middle/second given name (e.g. "Zanaia Mangalindan" vs "Zanaia Brie Mangalindan") only with family corroboration
  if (shorter.length === 2 && (samePhone || sameEmail || sameDob)) return true;
  return sameDob;
}

/** Deduplicates active/approved student records per child, keeping the single most recent enrollment while backfilling blank contact fields. */
function buildLatestEnrolledFamilies(studentDocs: any[], regDocs: any[]): EnrolledFamilyOption[] {
  const candidates: EnrolledFamilyCandidate[] = [];
  for (const s of studentDocs) {
    const c = toEnrolledFamilyCandidate(s, true);
    if (c) candidates.push(c);
  }
  for (const r of regDocs) {
    const c = toEnrolledFamilyCandidate(r, false);
    if (c) candidates.push(c);
  }

  // Sort strictly newest-first, breaking ties by higher adventureNumber then active student doc
  candidates.sort((a, b) => {
    const timeDiff = b.recencyMs - a.recencyMs;
    if (timeDiff !== 0) return timeDiff;
    const advDiff = (b.adventureNumber ?? 0) - (a.adventureNumber ?? 0);
    if (advDiff !== 0) return advDiff;
    return Number(b.fromStudentDoc) - Number(a.fromStudentDoc);
  });

  const kept: EnrolledFamilyCandidate[] = [];
  for (const cand of candidates) {
    const existing = kept.find((k) => isSameEnrolledChild(k, cand));
    if (existing) {
      if (!existing.email && cand.email) existing.email = cand.email;
      if (!existing.phone && cand.phone) {
        existing.phone = cand.phone;
        existing.phoneDigits = cand.phoneDigits;
      }
      if (!existing.parentName && cand.parentName) existing.parentName = cand.parentName;
      continue;
    }
    kept.push(cand);
  }

  return kept
    .map(({ id, childName, parentName, email, phone, program, adventureNumber }) => ({
      id,
      childName,
      parentName,
      email,
      phone,
      program,
      adventureNumber,
    }))
    .sort((a, b) => a.childName.localeCompare(b.childName));
}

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

      const [allOrders, enrolledStudents, enrolledRegs] = await Promise.all([
        db
          .collection("event_passes")
          .find({ eventKey: CHRISTMAS_EVENT_KEY })
          .sort({ isComplimentary: 1, submittedAt: -1, createdAt: -1 })
          .toArray(),
        db
          .collection("students")
          .find(
            { status: { $ne: "voided" }, archived: { $ne: true } },
            {
              projection: {
                _id: 1,
                registrationId: 1,
                program: 1,
                adventureNumber: 1,
                enrolledAt: 1,
                submittedAt: 1,
                approvedAt: 1,
                updatedAt: 1,
                "parentInfo.name": 1,
                "parentInfo.email": 1,
                "parentInfo.phone": 1,
                "childInfo.firstName": 1,
                "childInfo.lastName": 1,
                "childInfo.dateOfBirth": 1,
                "childInfo.dob": 1,
              },
            }
          )
          .sort({ enrolledAt: -1, adventureNumber: -1, updatedAt: -1 })
          .toArray(),
        db
          .collection("student_registrations")
          .find(
            { status: { $in: ["approved", "active", "reserved"] } },
            {
              projection: {
                _id: 1,
                program: 1,
                adventureNumber: 1,
                submittedAt: 1,
                approvedAt: 1,
                updatedAt: 1,
                "parentInfo.name": 1,
                "parentInfo.email": 1,
                "parentInfo.phone": 1,
                "childInfo.firstName": 1,
                "childInfo.lastName": 1,
                "childInfo.dateOfBirth": 1,
                "childInfo.dob": 1,
              },
            }
          )
          .sort({ submittedAt: -1 })
          .limit(300)
          .toArray(),
      ]);

      const enrolledFamilies = buildLatestEnrolledFamilies(enrolledStudents, enrolledRegs);

      // Older event-pass orders keep a contact snapshot from purchase time. Refresh
      // linked orders from their current registration so merged parent details show
      // consistently in the admin ticket view and future confirmation emails.
      const linkedRegistrationIds = [...new Set(
        allOrders
          .map((order: any) => String(order.familyClaim?.matchedRegistrationId || ""))
          .filter((id: string) => ObjectId.isValid(id))
      )];
      if (linkedRegistrationIds.length) {
        const linkedRegistrations = await db.collection("student_registrations")
          .find(
            { _id: { $in: linkedRegistrationIds.map((id) => new ObjectId(id)) } },
            { projection: { parentInfo: 1 } }
          )
          .toArray();
        const parentByRegistrationId = new Map(linkedRegistrations.map((registration: any) => [
          registration._id.toString(), registration.parentInfo || {},
        ]));

        for (const order of allOrders as any[]) {
          const parent = parentByRegistrationId.get(String(order.familyClaim?.matchedRegistrationId || "")) as any;
          if (!parent) continue;
          const parentName = String(parent.name || "").trim();
          const parentEmail = String(parent.email || "").trim();
          const parentPhone = String(parent.phone || "").trim();
          const previousParentName = String(order.familyClaim?.matchedParentName || "").trim().toLowerCase();
          const knownParentAttendeeIds = new Set<string>(order.familyClaim?.parentNameAttendeeIds || []);
          const attendees = parentName && Array.isArray(order.attendees)
            ? order.attendees.map((attendee: any) => {
                const attendeeName = String(attendee.fullName || "").trim().toLowerCase();
                const isParentAttendee = attendee.role === "guardian"
                  || knownParentAttendeeIds.has(String(attendee.id || ""))
                  || Boolean(previousParentName && attendeeName === previousParentName);
                if (isParentAttendee && attendee.id) knownParentAttendeeIds.add(String(attendee.id));
                return isParentAttendee ? { ...attendee, fullName: parentName } : attendee;
              })
            : order.attendees;
          const parentNameAttendeeIds = [...knownParentAttendeeIds];
          const changed =
            (parentName && order.familyClaim?.matchedParentName !== parentName) ||
            (parentEmail && order.buyerEmail !== parentEmail) ||
            (parentPhone && order.buyerContactNumber !== parentPhone) ||
            (parentName && JSON.stringify(order.attendees) !== JSON.stringify(attendees)) ||
            (parentName && JSON.stringify(order.familyClaim?.parentNameAttendeeIds || []) !== JSON.stringify(parentNameAttendeeIds));
          if (!changed) continue;

          const set: Record<string, unknown> = { updatedAt: new Date() };
          if (parentName) {
            set["familyClaim.matchedParentName"] = parentName;
            set["familyClaim.parentNameAttendeeIds"] = parentNameAttendeeIds;
            set.attendees = attendees;
            order.familyClaim = { ...order.familyClaim, matchedParentName: parentName, parentNameAttendeeIds };
            order.attendees = attendees;
          }
          if (parentEmail) {
            set.buyerEmail = parentEmail;
            order.buyerEmail = parentEmail;
          }
          if (parentPhone) {
            set.buyerContactNumber = parentPhone;
            order.buyerContactNumber = parentPhone;
          }
          order.updatedAt = set.updatedAt;
          await db.collection("event_passes").updateOne({ _id: order._id }, { $set: set });
        }
      }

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
        const isFree = Boolean(o.isComplimentary || o.pricingTier === "adventure3_free" || o.pricingTier === "complimentary");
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
              "McDonald's Vicas Camarin",
            eventAddress: settings.eventAddress || DEFAULT_CHRISTMAS_EVENT_ADDRESS,
            saleStartDate,
            salesOpen: Boolean(settings.salesOpen),
            underDevelopment,
            isBeforeStartDate,
            isSoldOut,
            canPurchase,
            maxPasses,
            maxPassesPerOrder: Number(settings.maxPassesPerFamily) || DEFAULT_MAX_PASSES_PER_FAMILY,
            maxPassesPerFamily: Number(settings.maxPassesPerFamily) || DEFAULT_MAX_PASSES_PER_FAMILY,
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
          enrolledFamilies,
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
        "McDonald's Vicas Camarin",
      eventAddress: settings.eventAddress || DEFAULT_CHRISTMAS_EVENT_ADDRESS,
      saleStartDate,
      salesOpen: Boolean(settings.salesOpen),
      underDevelopment,
      isBeforeStartDate,
      isSoldOut,
      canPurchase,
      maxPasses,
      maxPassesPerOrder: Number(settings.maxPassesPerFamily) || DEFAULT_MAX_PASSES_PER_FAMILY,
      maxPassesPerFamily: Number(settings.maxPassesPerFamily) || DEFAULT_MAX_PASSES_PER_FAMILY,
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

// POST /api/christmas-passes — Public pass purchase OR authenticated Admin manual/complimentary issuance
export async function POST(request: Request) {
  let dbRef: any = null;
  let reservedQuantity = 0;
  let uploadedPublicId = "";

  try {
    const body = await request.json().catch(() => ({}));

    // ── Authenticated Admin Manual / Complimentary Pass Issuance ───────────────
    if (body?.adminIssue === true) {
      const auth = await requireAdmin(request);
      if ("response" in auth) return auth.response;

      const { db } = await connectToDatabase();
      dbRef = db;
      const settings = await ensureChristmasPassSettings(db);
      const actorName = String(body.actorName || auth.user.email || "Admin");
      const mode: "complimentary" | "paid" = body.mode === "paid" ? "paid" : "complimentary";
      const issueVerified = body.issueVerified !== false;
      const sendEmailNow = body.sendEmail === true;
      const bypassQuota = body.bypassQuota === true;

      const rawAttendees = Array.isArray(body.attendees) ? body.attendees : [];
      if (rawAttendees.length < 1 || rawAttendees.length > MAX_PASSES_PER_ORDER) {
        return NextResponse.json(
          { error: `Please include between 1 and ${MAX_PASSES_PER_ORDER} attendees.` },
          { status: 400 }
        );
      }

      const parsedAttendees: Array<{ fullName: string; role: "student" | "guardian" | "adult_guest" }> = [];
      const seenNames = new Set<string>();
      for (let i = 0; i < rawAttendees.length; i++) {
        const item = rawAttendees[i];
        const rawName = typeof item === "string" ? item : String(item?.fullName || "");
        const cleaned = formatPersonName(rawName);
        if (cleaned.length < 2) {
          return NextResponse.json(
            { error: `Please enter the name for Pass #${i + 1}.` },
            { status: 400 }
          );
        }
        const key = cleaned.toLowerCase();
        if (seenNames.has(key)) {
          return NextResponse.json(
            { error: `Duplicate attendee name "${cleaned}" detected in this batch.` },
            { status: 400 }
          );
        }
        seenNames.add(key);
        const rawRole = typeof item === "object" && item?.role ? String(item.role) : "adult_guest";
        const role: "student" | "guardian" | "adult_guest" =
          rawRole === "student" || rawRole === "guardian" ? rawRole : "adult_guest";
        parsedAttendees.push({ fullName: cleaned, role });
      }

      const cleanEmail = String(body.buyerEmail || "").trim().toLowerCase();
      if (sendEmailNow && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return NextResponse.json(
          { error: "Please enter a valid parent/buyer email to send tickets immediately." },
          { status: 400 }
        );
      }
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return NextResponse.json(
          { error: "Enter a valid email address or leave email blank." },
          { status: 400 }
        );
      }
      const cleanPhone = String(body.buyerContactNumber || "").trim();
      const quantity = parsedAttendees.length;

      let pricingTier: ChristmasPassOrder["pricingTier"] = "complimentary";
      let isComplimentary = false;
      let complimentarySource: "adventure3" | "ballet" | "custom" | null = null;
      let unitPrice = 0;
      let expectedTotal = 0;
      let parsedPaid = 0;
      let paymentMethod: ChristmasPassOrder["paymentMethod"] = "complimentary";
      let cleanRef = "";
      let receiptUrl = "";

      if (mode === "complimentary") {
        isComplimentary = true;
        complimentarySource =
          body.complimentarySource === "adventure3" || body.complimentarySource === "custom"
            ? body.complimentarySource
            : "ballet";
        pricingTier = complimentarySource === "adventure3" ? "adventure3_free" : "complimentary";
        paymentMethod = "complimentary";
      } else {
        const adv3Price = Number(settings.adv3Price) || ADV3_PASS_PRICE;
        const regularPrice = Number(settings.regularPrice) || REGULAR_PASS_PRICE;
        if (body.pricingTier === "adventure3") {
          pricingTier = "adventure3";
          unitPrice = adv3Price;
        } else if (body.pricingTier === "custom") {
          pricingTier = "regular";
          unitPrice = Math.round(Number(body.customUnitPrice) * 100) / 100;
          if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 20_000) {
            return NextResponse.json({ error: "Enter a valid custom unit price." }, { status: 400 });
          }
        } else {
          pricingTier = "regular";
          unitPrice = regularPrice;
        }
        expectedTotal = Math.round(unitPrice * quantity * 100) / 100;
        parsedPaid = Math.round(Number(body.amountPaid ?? expectedTotal) * 100) / 100;
        if (!Number.isFinite(parsedPaid) || parsedPaid < 0 || parsedPaid > 100_000) {
          return NextResponse.json({ error: "Enter a valid amount paid." }, { status: 400 });
        }

        const rawMethod = String(body.paymentMethod || "cash");
        if (!["cash", ...SUPPORTED_PASS_METHODS].includes(rawMethod)) {
          return NextResponse.json({ error: "Invalid payment method." }, { status: 400 });
        }
        paymentMethod = rawMethod as ChristmasPassOrder["paymentMethod"];
        cleanRef = String(body.referenceNumber || "").trim();
        if (paymentMethod !== "cash" && cleanRef.length < 4) {
          return NextResponse.json(
            { error: "Enter the reference number (at least 4 characters) for non-cash payments." },
            { status: 400 }
          );
        }
        if (cleanRef.length >= 4 && (await hasDuplicatePaymentReference(db, cleanRef))) {
          return NextResponse.json(
            { error: "This reference number has already been used for another payment." },
            { status: 409 }
          );
        }

        if (typeof body.receiptBase64 === "string" && body.receiptBase64.trim()) {
          if (!/^data:image\//.test(body.receiptBase64) || body.receiptBase64.length > 2_500_000) {
            return NextResponse.json({ error: "Receipt must be a valid image under 2 MB." }, { status: 400 });
          }
          const uploaded = await cloudinary.uploader.upload(body.receiptBase64, {
            folder: "merry_explorers_event_passes",
            resource_type: "image",
          });
          receiptUrl = uploaded.secure_url;
          uploadedPublicId = uploaded.public_id;
        }

        if (!bypassQuota) {
          const reserveResult = await db.collection("settings").findOneAndUpdate(
            {
              _key: CHRISTMAS_SETTINGS_KEY,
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
                    ? `All ${maxPasses} Merry Family Celebration Passes in quota are taken. Enable "Bypass quota limit" to issue more anyway.`
                    : `Only ${left} pass${left === 1 ? "" : "es"} remaining in quota. Enable "Bypass quota limit" to issue ${quantity}.`,
              },
              { status: 409 }
            );
          }
          reservedQuantity = quantity;
        }
      }

      const now = new Date();
      let attendeesDocs: PassAttendee[];
      if (issueVerified) {
        const updatedSettings = await db.collection("settings").findOneAndUpdate(
          { _key: CHRISTMAS_SETTINGS_KEY },
          { $inc: { ticketSeq: quantity }, $set: { updatedAt: now } },
          { returnDocument: "after" }
        );
        const endSeq = Number((updatedSettings as any)?.ticketSeq || quantity);
        const startSeq = endSeq - quantity + 1;
        attendeesDocs = parsedAttendees.map((att, idx) => ({
          id: crypto.randomUUID(),
          fullName: att.fullName,
          role: att.role,
          ticketNumber: formatTicketNumber(startSeq + idx),
          ticketToken: generateTicketToken(),
          checkedIn: false,
          checkedInAt: null,
          checkedInBy: null,
        }));
      } else {
        attendeesDocs = parsedAttendees.map((att) => ({
          id: crypto.randomUUID(),
          fullName: att.fullName,
          role: att.role,
          ticketNumber: null,
          checkedIn: false,
          checkedInAt: null,
          checkedInBy: null,
        }));
      }

      const studentAttendee = parsedAttendees.find((a) => a.role === "student");
      const guardianAttendee = parsedAttendees.find((a) => a.role === "guardian");
      const matchedParentName = String(body.familyClaim?.matchedParentName || guardianAttendee?.fullName || "").trim();
      const parentNameKey = matchedParentName.toLowerCase();
      const parentNameAttendeeIds = attendeesDocs
        .filter((attendee) => attendee.role === "guardian" || (parentNameKey && attendee.fullName.trim().toLowerCase() === parentNameKey))
        .map((attendee) => attendee.id);
      const claimProgram =
        body.familyClaim?.program ||
        (complimentarySource === "ballet"
          ? "ballet"
          : complimentarySource === "adventure3"
          ? "adventure3"
          : complimentarySource === "custom"
          ? "custom"
          : null);

      const defaultReviewNote = isComplimentary
        ? complimentarySource === "ballet"
          ? "Complimentary Ballet 2 Guardian/Guest Passes — performer excluded (issued by admin, excluded from paid quota)"
          : complimentarySource === "adventure3"
          ? "Complimentary Adventure 3 Student + Guardian Package (issued by admin, excluded from paid quota)"
          : "Complimentary Christmas Party Passes (issued by admin, excluded from paid quota)"
        : String(body.note || "Issued manually by admin");

      const newOrder: Omit<ChristmasPassOrder, "_id" | "id"> = {
        eventKey: CHRISTMAS_EVENT_KEY,
        orderCode: generateOrderCode(),
        status: issueVerified ? "verified" : "pending_verification",
        isComplimentary,
        complimentarySource,
        quantity,
        attendees: attendeesDocs,
        buyerEmail: cleanEmail,
        buyerContactNumber: cleanPhone,
        pricingTier,
        unitPrice,
        expectedTotal,
        amountPaid: parsedPaid,
        paymentMethod,
        referenceNumber: cleanRef,
        receiptUrl,
        receiptPublicId: uploadedPublicId,
        familyClaim: {
          matchedBy: body.familyClaim?.matchedRegistrationId ? "email" : "none",
          lookupChildInput: null,
          matchedRegistrationId: body.familyClaim?.matchedRegistrationId || null,
          matchedChildName: body.familyClaim?.matchedChildName || studentAttendee?.fullName || null,
          matchedParentName: matchedParentName || null,
          parentNameAttendeeIds,
          program: claimProgram,
        },
        acknowledgementAccepted: true,
        confirmationEmailSent: false,
        confirmationEmailSentAt: null,
        reviewedBy: issueVerified ? actorName : null,
        reviewedAt: issueVerified ? now : null,
        reviewNote: String(body.note || "").trim() || defaultReviewNote,
        submittedAt: now,
        createdAt: now,
        updatedAt: now,
      };

      const insertRes = await db.collection("event_passes").insertOne(newOrder);
      reservedQuantity = 0;
      uploadedPublicId = "";
      if (!isComplimentary) {
        await reconcilePassQuota(db);
      }

      let emailSent = false;
      if (issueVerified && sendEmailNow && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        try {
          const orderWithId = { ...newOrder, _id: insertRes.insertedId } as ChristmasPassOrder;
          const emailOrder = await preparePassEmailBundle(db, orderWithId);
          const payload = await buildPassConfirmationEmail(emailOrder, settings, getPublicAppOrigin(request.url));
          emailSent = await sendChristmasPassEmail({
            to: cleanEmail,
            subject: getPassConfirmationEmailSubject(emailOrder),
            html: payload.html,
            attachments: payload.attachments,
          });
          if (emailSent) {
            await markPassEmailBundleSent(db, emailOrder, new Date());
          }
        } catch (mailErr) {
          console.warn("[christmas-passes adminIssue email]", mailErr);
        }
      }

      await db.collection("audit_log").insertOne({
        actorUid: auth.user.uid,
        actorName,
        actorRole: auth.user.role || "admin",
        action: "ADMIN_ISSUE_PASSES",
        category: "event_passes",
        targetId: insertRes.insertedId.toString(),
        targetTitle: `${newOrder.orderCode} (${quantity} pass${quantity > 1 ? "es" : ""})`,
        details: `${isComplimentary ? `Issued ${quantity} complimentary pass(es) [${complimentarySource}]` : `Issued ${quantity} paid pass(es) ₱${parsedPaid}`} for ${parsedAttendees.map((a) => a.fullName).join(", ")}`,
        createdAt: new Date(),
      });

      return NextResponse.json(
        {
          success: true,
          emailSent,
          order: { ...newOrder, id: insertRes.insertedId.toString() },
        },
        { status: 201 }
      );
    }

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
        { error: "Additional Merry Family Celebration Pass checkout is currently under development. Please check back soon!" },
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
        { error: "Christmas Party Merry Family Celebration Pass selling is currently closed." },
        { status: 409 }
      );
    }

    // 2. Validate policy acknowledgement
    if (acknowledgementAccepted !== true) {
      return NextResponse.json(
        {
          error:
            "Please confirm that you understand Merry Family Celebration Passes are non-refundable, non-transferable, and require a valid ID on December 19.",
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

    const maxPassesPerFamily = Number(settings.maxPassesPerFamily) || DEFAULT_MAX_PASSES_PER_FAMILY;
    if (attendeeList.length < 1 || attendeeList.length > maxPassesPerFamily) {
      return NextResponse.json(
        { error: `Please select between 1 and ${maxPassesPerFamily} passes per family.` },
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

    const existingFamilyOrders = await db.collection("event_passes").find({
      eventKey: CHRISTMAS_EVENT_KEY,
      isComplimentary: { $ne: true },
      pricingTier: { $ne: "adventure3_free" },
      status: { $in: ["pending_verification", "verifying", "verified"] },
    }, { projection: { quantity: 1, buyerEmail: 1, buyerContactNumber: 1, familyClaim: 1 } }).toArray();
    const familyEmail = cleanEmail;
    const familyPhone = normalizePhoneDigits(cleanPhoneRaw);
    const existingFamilyPasses = existingFamilyOrders.reduce((total, order: any) => {
      const sameRegistration = Boolean(familyMatch.matchedRegistrationId) &&
        order.familyClaim?.matchedRegistrationId === familyMatch.matchedRegistrationId;
      const sameEmail = String(order.buyerEmail || "").trim().toLowerCase() === familyEmail;
      const samePhone = normalizePhoneDigits(order.buyerContactNumber) === familyPhone;
      return total + (sameRegistration || sameEmail || samePhone ? Number(order.quantity) || 0 : 0);
    }, 0);
    const quantity = formattedAttendees.length;
    if (existingFamilyPasses + quantity > maxPassesPerFamily) {
      const remainingForFamily = Math.max(0, maxPassesPerFamily - existingFamilyPasses);
      return NextResponse.json({
        error: remainingForFamily === 0
          ? `Your family has reached the ${maxPassesPerFamily}-pass limit for additional passes.`
          : `Your family can buy ${remainingForFamily} more additional pass${remainingForFamily === 1 ? "" : "es"}. Please reduce your quantity and try again.`,
        remainingForFamily,
      }, { status: 409 });
    }

    const adv3Price = Number(settings.adv3Price) || ADV3_PASS_PRICE;
    const regularPrice = Number(settings.regularPrice) || REGULAR_PASS_PRICE;
    const pricingTier = familyMatch.eligible ? "adventure3" : "regular";
    const unitPrice = familyMatch.eligible ? adv3Price : regularPrice;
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
              ? `Sorry, all ${maxPasses} Merry Family Celebration Passes for the December 19 Christmas Party are sold out.`
              : `Only ${left} Merry Family Celebration Pass${left === 1 ? "" : "es"} remaining. Please reduce your quantity and try again.`,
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
    const matchedParentName = String(familyMatch.matchedParentName || "").trim();
    const parentNameKey = matchedParentName.toLowerCase();
    const parentNameAttendeeIds = parentNameKey
      ? attendeesDocs.filter((attendee) => attendee.fullName.trim().toLowerCase() === parentNameKey).map((attendee) => attendee.id)
      : [];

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
        matchedParentName: matchedParentName || null,
        parentNameAttendeeIds,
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
        title: "New Christmas Party Merry Family Celebration Pass Order",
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
        subject: `Receipt Received (${orderCode}) — Merry Explorers Merry Family Celebration Pass`,
        html: buildPassReceiptAckEmailHtml({ ...newOrder, _id: insertRes.insertedId }, settings),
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
