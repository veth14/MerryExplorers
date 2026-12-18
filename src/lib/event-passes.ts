import crypto from "crypto";
import { ObjectId, type Db } from "mongodb";
import nodemailer from "nodemailer";
import { getAdventureCycleRegistrationQuery } from "@/lib/adventure-cycle";

export const CHRISTMAS_EVENT_KEY = "christmas-party-2026";
export const CHRISTMAS_SETTINGS_KEY = "christmas_party_passes_2026";
export const DEFAULT_MAX_PASSES = 20;
export const MAX_PASSES_PER_ORDER = 5;
export const DEFAULT_MAX_PASSES_PER_FAMILY = 2;
export const ADV3_PASS_PRICE = 550;
export const REGULAR_PASS_PRICE = 600;
export const CHRISTMAS_SALE_START_DATE = "2026-12-07";
export const CHRISTMAS_EVENT_DATE = "2026-12-19";
export const DEFAULT_CHRISTMAS_EVENT_ADDRESS = "Vicas Market, Camarin Road, Barangay 173, Caloocan City, Metro Manila";
export const CHRISTMAS_PARTY_MESSENGER_URL = "https://m.me/61588889372224";

export const SUPPORTED_PASS_METHODS = ["gcash", "bpi", "mari-bank"] as const;
export type PassPaymentMethod = (typeof SUPPORTED_PASS_METHODS)[number];

export type PassStatus = "pending_verification" | "verified" | "rejected" | "voided";

export interface PassAttendee {
  id: string;
  fullName: string;
  role?: "student" | "guardian" | "adult_guest";
  ticketNumber: string | null;
  ticketToken?: string | null;
  checkedIn: boolean;
  checkedInAt: string | Date | null;
  checkedInBy: string | null;
}

export interface FamilyClaimInfo {
  matchedBy: "email" | "phone" | "child_lookup" | "none";
  lookupChildInput: string | null;
  matchedRegistrationId: string | null;
  matchedChildName: string | null;
  matchedParentName: string | null;
  parentNameAttendeeIds?: string[];
  program?: string | null;
}

export interface ChristmasPassSettings {
  _key: string;
  eventKey: string;
  eventTitle: string;
  eventDate: string;
  eventTime: string;
  eventVenue: string;
  eventAddress: string;
  saleStartDate: string;
  salesOpen: boolean;
  underDevelopment?: boolean;
  maxPasses: number;
  maxPassesPerFamily: number;
  reservedCount: number;
  ticketSeq: number;
  adv3Price: number;
  regularPrice: number;
  updatedAt?: Date | string;
}

export interface ChristmasPassOrder {
  _id?: ObjectId | string;
  id?: string;
  eventKey: string;
  orderCode: string;
  status: PassStatus;
  isComplimentary?: boolean;
  complimentarySource?: "adventure3" | "ballet" | "custom" | null;
  quantity: number;
  attendees: PassAttendee[];
  buyerEmail: string;
  buyerContactNumber: string;
  pricingTier: "adventure3" | "regular" | "adventure3_free" | "complimentary";
  unitPrice: number;
  expectedTotal: number;
  amountPaid: number;
  paymentMethod: PassPaymentMethod | "cash" | "complimentary";
  referenceNumber: string;
  receiptUrl: string;
  receiptPublicId: string;
  familyClaim: FamilyClaimInfo;
  acknowledgementAccepted: boolean;
  confirmationEmailSent: boolean;
  confirmationEmailSentAt: Date | string | null;
  reviewedBy: string | null;
  reviewedAt: Date | string | null;
  reviewNote: string | null;
  submittedAt: Date | string;
  createdAt: Date | string;
  updatedAt: Date | string;
  /** Transient data used only while rendering a combined paid + complimentary email. */
  emailBundle?: {
    paidCount: number;
    complimentaryCount: number;
    paidOrderCodes: string[];
    complimentaryOrderCodes: string[];
    complimentaryTicketNumbers: string[];
    totalPaid: number;
    paymentMethods: string[];
    referenceNumbers: string[];
    orderIds: string[];
  };
}

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const peso = (n: number) =>
  `₱${Number(n || 0).toLocaleString("en-PH", {
    minimumFractionDigits: Number.isInteger(Number(n || 0)) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

const METHOD_LABELS: Record<string, string> = {
  gcash: "GCash",
  bpi: "BPI",
  "mari-bank": "Mari Bank",
  cash: "Cash (Admin Recorded)",
  complimentary: "Complimentary (Free)",
};

export function normalizePhoneDigits(phone: unknown): string {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

export function formatTicketNumber(seq: number): string {
  return `MX-XMAS-${String(seq).padStart(2, "0")}`;
}

export function generateTicketToken(): string {
  return crypto.randomBytes(16).toString("hex");
}

export function getPublicAppOrigin(requestUrl?: string): string {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_BASE_URL;
  if (configured) return configured.replace(/\/$/, "");
  if (requestUrl) {
    try {
      const origin = new URL(requestUrl).origin;
      if (origin && !origin.includes("localhost") && !origin.includes("127.0.0.1")) {
        return origin;
      }
    } catch { /* ignore */ }
  }
  return "https://merry-explorers.vercel.app";
}

/**
 * Parses a scanned QR string or typed ticket code into a token or ticket number.
 * Supports: full ticket URL, path fragment, raw 32-char hex token, or "MX-XMAS-XX".
 */
export function parseScannedPassCode(raw: unknown): {
  type: "token" | "ticketNumber" | "unknown";
  value: string;
} {
  const text = String(raw ?? "").trim();
  if (!text) return { type: "unknown", value: "" };

  const urlMatch = text.match(/\/christmas-party\/ticket\/([a-f0-9]{16,64})/i);
  if (urlMatch?.[1]) {
    return { type: "token", value: urlMatch[1].toLowerCase() };
  }

  if (/^[a-f0-9]{16,64}$/i.test(text)) {
    return { type: "token", value: text.toLowerCase() };
  }

  const normalizedCode = text.toUpperCase().replace(/\s+/g, "");
  if (/^MX-XMAS-\d+$/i.test(normalizedCode)) {
    return { type: "ticketNumber", value: normalizedCode };
  }

  return { type: "unknown", value: text };
}

export function generateOrderCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return `XMAS-${code}`;
}

/**
 * Ensures the singleton settings/quota document for the 2026 Christmas Party exists.
 */
export async function ensureChristmasPassSettings(db: Db): Promise<ChristmasPassSettings> {
  const now = new Date();
  const res = await db.collection("settings").findOneAndUpdate(
    { _key: CHRISTMAS_SETTINGS_KEY },
    {
      $setOnInsert: {
        _key: CHRISTMAS_SETTINGS_KEY,
        eventKey: CHRISTMAS_EVENT_KEY,
        eventTitle: "Merry Explorers Christmas Party",
        eventDate: CHRISTMAS_EVENT_DATE,
        eventTime: "To be announced",
        eventVenue: "McDonald's Vicas Camarin",
        eventAddress: DEFAULT_CHRISTMAS_EVENT_ADDRESS,
        saleStartDate: CHRISTMAS_SALE_START_DATE,
        salesOpen: true,
        underDevelopment: true,
        maxPasses: DEFAULT_MAX_PASSES,
        maxPassesPerFamily: DEFAULT_MAX_PASSES_PER_FAMILY,
        reservedCount: 0,
        ticketSeq: 0,
        adv3Price: ADV3_PASS_PRICE,
        regularPrice: REGULAR_PASS_PRICE,
        createdAt: now,
        updatedAt: now,
      },
    },
    { upsert: true, returnDocument: "after" }
  );
  return (res as unknown as ChristmasPassSettings);
}

/**
 * Recalculates occupied pass count from live pending_verification + verified orders
 * so rejected/voided/deleted orders always return slots cleanly to the 20-pass quota.
 */
export async function reconcilePassQuota(db: Db, eventKey = CHRISTMAS_EVENT_KEY): Promise<number> {
  const agg = await db
    .collection("event_passes")
    .aggregate([
      {
        $match: {
          eventKey,
          isComplimentary: { $ne: true },
          pricingTier: { $ne: "adventure3_free" },
          status: { $in: ["pending_verification", "verifying", "verified"] },
        },
      },
      {
        $group: {
          _id: null,
          totalQuantity: { $sum: "$quantity" },
        },
      },
    ])
    .toArray();

  const total = Number(agg[0]?.totalQuantity || 0);
  await db.collection("settings").updateOne(
    { _key: CHRISTMAS_SETTINGS_KEY },
    { $set: { reservedCount: total, updatedAt: new Date() } }
  );
  return total;
}

function cleanDisplayName(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Ensures every active/approved Adventure 3 enrolled student has 2 complimentary
 * Christmas Party tickets (1 Student + 1 Guardian) issued in `event_passes`.
 * Complimentary passes carry `isComplimentary: true` and are NEVER counted toward `reservedCount`.
 */
export async function syncAdventure3ComplimentaryPasses(
  db: Db,
  actorName = "System",
  opts?: { autoEmail?: boolean; appOrigin?: string }
): Promise<{ createdCount: number; totalEligibleStudents: number; skippedExistingCount: number; emailedCount: number }> {
  const settings = await ensureChristmasPassSettings(db);

  const renewalSettings = await db.collection("settings").findOne({ _key: "renewal_settings_v2" });
  const curSetting = (renewalSettings?.programs || []).find((p: any) =>
    String(p?.programKey || "").toLowerCase().includes("curious")
  );
  const adv3StartDate =
    curSetting?.currentAdventure === 3
      ? curSetting?.adventureStartDate
      : curSetting?.nextAdventureStart || null;
  const cycleOr = getAdventureCycleRegistrationQuery(3, adv3StartDate);

  const [adv3Students, adv3Regs, existingComplimentary] = await Promise.all([
    db
      .collection("students")
      .find(
        {
          $or: [{ adventureNumber: 3 }, { program: "ballet" }],
          status: { $ne: "voided" },
          archived: { $ne: true },
        },
        {
          projection: {
            _id: 1,
            registrationId: 1,
            program: 1,
            "parentInfo.name": 1,
            "parentInfo.email": 1,
            "parentInfo.phone": 1,
            "childInfo.firstName": 1,
            "childInfo.lastName": 1,
          },
        }
      )
      .toArray(),
    db
      .collection("student_registrations")
      .find(
        {
          status: { $in: ["approved", "active"] },
          $or: [
            ...cycleOr,
            { program: "ballet", submittedAt: { $gte: new Date("2026-09-01T00:00:00+08:00") } },
          ],
        },
        {
          projection: {
            _id: 1,
            program: 1,
            "parentInfo.name": 1,
            "parentInfo.email": 1,
            "parentInfo.phone": 1,
            "childInfo.firstName": 1,
            "childInfo.lastName": 1,
          },
        }
      )
      .toArray(),
    db
      .collection("event_passes")
      .find(
        {
          eventKey: CHRISTMAS_EVENT_KEY,
          $or: [{ isComplimentary: true }, { pricingTier: "adventure3_free" }],
          status: { $in: ["verified", "pending_verification", "verifying", "voided"] },
        },
        { projection: { "familyClaim.matchedRegistrationId": 1 } }
      )
      .toArray(),
  ]);

  // Deduplicate active Adventure 3 students by registrationId
  const studentMap = new Map<
    string,
    {
      regId: string;
      studentName: string;
      parentName: string;
      email: string;
      phone: string;
      program: string | null;
    }
  >();

  for (const r of adv3Regs) {
    const regId = r._id.toString();
    const studentName = cleanDisplayName(`${r.childInfo?.firstName || ""} ${r.childInfo?.lastName || ""}`);
    const parentName = cleanDisplayName(r.parentInfo?.name || "");
    if (!studentName) continue;
    studentMap.set(regId, {
      regId,
      studentName,
      parentName: parentName || `${studentName}'s Guardian`,
      email: String(r.parentInfo?.email || "").trim().toLowerCase(),
      phone: String(r.parentInfo?.phone || "").trim(),
      program: r.program || null,
    });
  }

  for (const s of adv3Students) {
    const regId = String(s.registrationId || s._id.toString());
    const studentName = cleanDisplayName(`${s.childInfo?.firstName || ""} ${s.childInfo?.lastName || ""}`);
    const parentName = cleanDisplayName(s.parentInfo?.name || "");
    if (!studentName) continue;
    studentMap.set(regId, {
      regId,
      studentName,
      parentName: parentName || `${studentName}'s Guardian`,
      email: String(s.parentInfo?.email || "").trim().toLowerCase(),
      phone: String(s.parentInfo?.phone || "").trim(),
      program: s.program || null,
    });
  }

  const alreadyIssuedIds = new Set(
    existingComplimentary
      .map((o: any) => String(o?.familyClaim?.matchedRegistrationId || ""))
      .filter(Boolean)
  );

  const missing = [...studentMap.values()].filter((s) => !alreadyIssuedIds.has(s.regId));
  let createdCount = 0;
  let emailedCount = 0;
  const shouldAutoEmail = Boolean(opts?.autoEmail && !settings.underDevelopment);
  const origin = opts?.appOrigin || getPublicAppOrigin();

  for (const entry of missing) {
    const now = new Date();
    const updatedSettings = await db.collection("settings").findOneAndUpdate(
      { _key: CHRISTMAS_SETTINGS_KEY },
      { $inc: { ticketSeq: 2 }, $set: { updatedAt: now } },
      { returnDocument: "after" }
    );
    const endSeq = Number((updatedSettings as any)?.ticketSeq || 2);
    const studentSeq = endSeq - 1;
    const guardianSeq = endSeq;

    const isBalletEntry = String(entry.program || "").toLowerCase() === "ballet";
    // Ballet performers enter free because they perform; their 2 complimentary passes go to Guardians / Adult Guests.
    const defaultAttendeeRows: Array<{ fullName: string; role: "student" | "guardian" | "adult_guest"; seq: number }> =
      isBalletEntry
        ? [
            { fullName: entry.parentName, role: "guardian", seq: studentSeq },
            { fullName: `${entry.studentName}'s 2nd Guardian`, role: "adult_guest", seq: guardianSeq },
          ]
        : [
            { fullName: entry.studentName, role: "student", seq: studentSeq },
            { fullName: entry.parentName, role: "guardian", seq: guardianSeq },
          ];
    const orderDoc: Omit<ChristmasPassOrder, "_id" | "id"> = {
      eventKey: CHRISTMAS_EVENT_KEY,
      orderCode: generateOrderCode(),
      status: "verified",
      isComplimentary: true,
      complimentarySource: isBalletEntry ? "ballet" : "adventure3",
      quantity: 2,
      attendees: defaultAttendeeRows.map((row) => ({
        id: crypto.randomUUID(),
        fullName: row.fullName,
        role: row.role,
        ticketNumber: formatTicketNumber(row.seq),
        ticketToken: generateTicketToken(),
        checkedIn: false,
        checkedInAt: null,
        checkedInBy: null,
      })),
      buyerEmail: entry.email,
      buyerContactNumber: entry.phone,
      pricingTier: isBalletEntry ? "complimentary" : "adventure3_free",
      unitPrice: 0,
      expectedTotal: 0,
      amountPaid: 0,
      paymentMethod: "complimentary",
      referenceNumber: "",
      receiptUrl: "",
      receiptPublicId: "",
      familyClaim: {
        matchedBy: "email",
        lookupChildInput: null,
        matchedRegistrationId: entry.regId,
        matchedChildName: entry.studentName,
        matchedParentName: entry.parentName,
        program: entry.program,
      },
      acknowledgementAccepted: true,
      confirmationEmailSent: false,
      confirmationEmailSentAt: null,
      reviewedBy: actorName,
      reviewedAt: now,
      reviewNote: isBalletEntry
        ? "Complimentary Ballet 2 Guardian/Guest Passes — performing student excluded (excluded from additional pass quota)"
        : "Complimentary Adventure 3 Student + Guardian Package (excluded from additional pass quota)",
      submittedAt: now,
      createdAt: now,
      updatedAt: now,
    };

    const insertRes = await db.collection("event_passes").insertOne(orderDoc);
    createdCount += 1;

    // Keep Adventure 3 complimentary passes queued so a later paid additional-pass order
    // can deliver all of the family's tickets together in one confirmation email.
    if (shouldAutoEmail && isBalletEntry && entry.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.email)) {
      try {
        const orderForEmail = { ...orderDoc, _id: insertRes.insertedId } as ChristmasPassOrder;
        const emailPayload = await buildPassConfirmationEmail(orderForEmail, settings, origin);
        const sent = await sendChristmasPassEmail({
          to: entry.email,
          subject: getPassConfirmationEmailSubject(orderForEmail),
          html: emailPayload.html,
          attachments: emailPayload.attachments,
        });
        if (sent) {
          emailedCount += 1;
          await db.collection("event_passes").updateOne(
            { _id: insertRes.insertedId },
            { $set: { confirmationEmailSent: true, confirmationEmailSentAt: new Date(), updatedAt: new Date() } }
          );
        }
      } catch (emailErr) {
        console.warn("[syncAdventure3ComplimentaryPasses autoEmail]", emailErr);
      }
    }
  }

  if (createdCount > 0) {
    await db.collection("audit_log").insertOne({
      actorName,
      action: "SYNC_ADV3_COMPLIMENTARY_PASSES",
      category: "event_passes",
      targetTitle: "Adventure 3 Free Tickets",
      details: `Issued 2 free passes (Student + Guardian) for ${createdCount} Adventure 3 student(s) (${createdCount * 2} tickets, excluded from additional pass quota${emailedCount > 0 ? `, auto-emailed ${emailedCount}` : ""})`,
      createdAt: new Date(),
    });
  }

  return {
    createdCount,
    totalEligibleStudents: studentMap.size,
    skippedExistingCount: studentMap.size - createdCount,
    emailedCount,
  };
}

function normalizeNameTokens(value: unknown): string[] {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function childNamesMatch(inputName: string, firstName: string, lastName: string): boolean {
  const inputTokens = normalizeNameTokens(inputName);
  // Require at least first & last name so callers cannot enumerate students by a single first name
  if (inputTokens.length < 2) return false;

  const firstTokens = normalizeNameTokens(firstName);
  const lastTokens = normalizeNameTokens(lastName);
  const fullTokens = [...firstTokens, ...lastTokens];
  if (fullTokens.length < 2) return false;

  // Exact normalized full match
  if (inputTokens.join(" ") === fullTokens.join(" ")) return true;

  // First word + last name match (handles omitted middle name/initial)
  const inputFirst = inputTokens[0];
  const inputLast = inputTokens[inputTokens.length - 1];
  const regFirst = firstTokens[0];
  const regLast = lastTokens[lastTokens.length - 1];
  return Boolean(
    inputFirst.length >= 2 &&
    inputLast.length >= 2 &&
    inputFirst === regFirst &&
    inputLast === regLast
  );
}

export interface Adventure3MatchResult {
  eligible: boolean;
  matchedBy: "email" | "phone" | "child_lookup" | "none";
  matchedRegistrationId: string | null;
  matchedChildName: string | null;
  matchedParentName: string | null;
  matchedParentEmail: string | null;
}

/**
 * Checks whether a buyer belongs to a registered (approved/active) Adventure 3 family.
 * Loads only minimal projected fields from approved/active Adventure 3 records so
 * spaced phone numbers (e.g. "0929 330 1248") and multi-part names normalize cleanly.
 */
export async function findAdventure3FamilyMatch(
  db: Db,
  input: { email?: string; phone?: string; childName?: string }
): Promise<Adventure3MatchResult> {
  const cleanEmail = String(input.email || "").trim().toLowerCase();
  const cleanPhone = normalizePhoneDigits(input.phone);
  const cleanChildInput = String(input.childName || "").trim();

  if (!cleanEmail && cleanPhone.length < 10 && !cleanChildInput) {
    return {
      eligible: false,
      matchedBy: "none",
      matchedRegistrationId: null,
      matchedChildName: null,
      matchedParentName: null,
      matchedParentEmail: null,
    };
  }

  const renewalSettings = await db.collection("settings").findOne({ _key: "renewal_settings_v2" });
  const curSetting = (renewalSettings?.programs || []).find((p: any) =>
    String(p?.programKey || "").toLowerCase().includes("curious")
  );
  const adv3StartDate =
    curSetting?.currentAdventure === 3
      ? curSetting?.adventureStartDate
      : curSetting?.nextAdventureStart || null;
  const cycleOr = getAdventureCycleRegistrationQuery(3, adv3StartDate);

  const [adv3Regs, adv3Students] = await Promise.all([
    db
      .collection("student_registrations")
      .find(
        {
          status: { $in: ["approved", "active"] },
          $or: [
            ...cycleOr,
            { program: "ballet", submittedAt: { $gte: new Date("2026-09-01T00:00:00+08:00") } },
          ],
        },
        {
          projection: {
            _id: 1,
            "parentInfo.name": 1,
            "parentInfo.email": 1,
            "parentInfo.phone": 1,
            "emergencyContact.phone": 1,
            "childInfo.firstName": 1,
            "childInfo.lastName": 1,
          },
        }
      )
      .toArray(),
    db
      .collection("students")
      .find(
        {
          $or: [{ adventureNumber: 3 }, { program: "ballet" }],
          status: { $ne: "voided" },
        },
        {
          projection: {
            _id: 1,
            registrationId: 1,
            "parentInfo.name": 1,
            "parentInfo.email": 1,
            "parentInfo.phone": 1,
            "emergencyContact.phone": 1,
            "childInfo.firstName": 1,
            "childInfo.lastName": 1,
          },
        }
      )
      .toArray(),
  ]);

  const candidates = [
    ...adv3Regs.map((r) => ({
      regId: r._id.toString(),
      parentEmail: String(r.parentInfo?.email || "").trim().toLowerCase(),
      parentPhone: normalizePhoneDigits(r.parentInfo?.phone),
      emergencyPhone: normalizePhoneDigits(r.emergencyContact?.phone),
      parentName: String(r.parentInfo?.name || "").trim(),
      firstName: String(r.childInfo?.firstName || "").trim(),
      lastName: String(r.childInfo?.lastName || "").trim(),
    })),
    ...adv3Students.map((s) => ({
      regId: String(s.registrationId || s._id.toString()),
      parentEmail: String(s.parentInfo?.email || "").trim().toLowerCase(),
      parentPhone: normalizePhoneDigits(s.parentInfo?.phone),
      emergencyPhone: normalizePhoneDigits(s.emergencyContact?.phone),
      parentName: String(s.parentInfo?.name || "").trim(),
      firstName: String(s.childInfo?.firstName || "").trim(),
      lastName: String(s.childInfo?.lastName || "").trim(),
    })),
  ];

  // 1. Priority: exact parent email match
  if (cleanEmail) {
    const match = candidates.find((c) => c.parentEmail && c.parentEmail === cleanEmail);
    if (match) {
      return {
        eligible: true,
        matchedBy: "email",
        matchedRegistrationId: match.regId,
        matchedChildName: `${match.firstName} ${match.lastName}`.trim(),
        matchedParentName: match.parentName || null,
        matchedParentEmail: match.parentEmail || null,
      };
    }
  }

  // 2. Priority: contact number match (10-digit suffix)
  if (cleanPhone.length >= 10) {
    const match = candidates.find(
      (c) =>
        (c.parentPhone.length >= 10 && c.parentPhone === cleanPhone) ||
        (c.emergencyPhone.length >= 10 && c.emergencyPhone === cleanPhone)
    );
    if (match) {
      return {
        eligible: true,
        matchedBy: "phone",
        matchedRegistrationId: match.regId,
        matchedChildName: `${match.firstName} ${match.lastName}`.trim(),
        matchedParentName: match.parentName || null,
        matchedParentEmail: match.parentEmail || null,
      };
    }
  }

  // 3. Fallback: enrolled child's full name match (for relatives buying with a different email/phone)
  if (cleanChildInput) {
    const match = candidates.find((c) => childNamesMatch(cleanChildInput, c.firstName, c.lastName));
    if (match) {
      return {
        eligible: true,
        matchedBy: "child_lookup",
        matchedRegistrationId: match.regId,
        matchedChildName: `${match.firstName} ${match.lastName}`.trim(),
        matchedParentName: match.parentName || null,
        matchedParentEmail: match.parentEmail || null,
      };
    }
  }

  return {
    eligible: false,
    matchedBy: "none",
    matchedRegistrationId: null,
    matchedChildName: null,
    matchedParentName: null,
    matchedParentEmail: null,
  };
}

export async function buildPassConfirmationEmail(
  order: ChristmasPassOrder,
  settings: ChristmasPassSettings,
  baseUrl?: string
): Promise<{
  html: string;
  attachments: NonNullable<nodemailer.SendMailOptions["attachments"]>;
}> {
  const appOrigin = (baseUrl || getPublicAppOrigin()).replace(/\/$/, "");
  const html = buildPassConfirmationEmailHtml(order, settings, appOrigin);
  return { html, attachments: [] };
}

/** Combines an Adventure 3 family's verified paid and complimentary tickets for a single email. */
export async function preparePassEmailBundle(
  db: Db,
  order: ChristmasPassOrder,
  includeAlreadyEmailedCompanions = false
): Promise<ChristmasPassOrder> {
  const registrationId = String(order.familyClaim?.matchedRegistrationId || "").trim();
  const orderId = order._id?.toString();
  if (!registrationId || !orderId || order.status !== "verified") return order;

  const familyOrders = (await db.collection("event_passes").find({
    eventKey: CHRISTMAS_EVENT_KEY,
    status: "verified",
    "familyClaim.matchedRegistrationId": registrationId,
  }).toArray()) as unknown as ChristmasPassOrder[];
  const current = familyOrders.some((candidate) => candidate._id?.toString() === orderId)
    ? familyOrders.map((candidate) => candidate._id?.toString() === orderId ? order : candidate)
    : [...familyOrders, order];
  const isAdventure3FreeOrder = (candidate: ChristmasPassOrder) => Boolean(
    candidate.pricingTier === "adventure3_free" || candidate.complimentarySource === "adventure3"
  );
  if (order.isComplimentary && !isAdventure3FreeOrder(order)) return order;
  const baseIsComplimentary = isAdventure3FreeOrder(order);
  const eligible = current.filter((candidate) => {
    if (candidate._id?.toString() === orderId) return true;
    if (isAdventure3FreeOrder(candidate) === baseIsComplimentary) return false;
    return includeAlreadyEmailedCompanions || candidate.confirmationEmailSent !== true;
  });
  const paidOrders = eligible.filter((candidate) => !isAdventure3FreeOrder(candidate));
  const complimentaryOrders = eligible.filter(isAdventure3FreeOrder);
  if (!paidOrders.length || !complimentaryOrders.length) return order;

  const uniqueAttendees = new Map<string, PassAttendee>();
  for (const candidate of eligible) {
    for (const attendee of candidate.attendees || []) {
      const key = String(attendee.ticketToken || attendee.ticketNumber || attendee.id);
      if (!uniqueAttendees.has(key)) uniqueAttendees.set(key, attendee);
    }
  }
  const attendees = [...uniqueAttendees.values()];
  const totalPaid = paidOrders.reduce((sum, candidate) => sum + (Number(candidate.amountPaid) || 0), 0);
  const emailBundle = {
    paidCount: paidOrders.reduce((sum, candidate) => sum + (Number(candidate.quantity) || candidate.attendees.length), 0),
    complimentaryCount: complimentaryOrders.reduce((sum, candidate) => sum + (Number(candidate.quantity) || candidate.attendees.length), 0),
    paidOrderCodes: paidOrders.map((candidate) => candidate.orderCode),
    complimentaryOrderCodes: complimentaryOrders.map((candidate) => candidate.orderCode),
    complimentaryTicketNumbers: complimentaryOrders.flatMap((candidate) => candidate.attendees.map((attendee) => attendee.ticketNumber).filter((number): number is string => Boolean(number))),
    totalPaid,
    paymentMethods: [...new Set(paidOrders.map((candidate) => candidate.paymentMethod).filter(Boolean))],
    referenceNumbers: [...new Set(paidOrders.map((candidate) => candidate.referenceNumber).filter(Boolean))],
    orderIds: eligible.map((candidate) => candidate._id?.toString()).filter((id): id is string => Boolean(id)),
  };
  const paidOrder = paidOrders[0];

  return {
    ...paidOrder,
    quantity: attendees.length,
    attendees,
    amountPaid: totalPaid,
    expectedTotal: paidOrders.reduce((sum, candidate) => sum + (Number(candidate.expectedTotal) || 0), 0),
    emailBundle,
  };
}

export async function markPassEmailBundleSent(db: Db, order: ChristmasPassOrder, sentAt = new Date()): Promise<void> {
  const ids = order.emailBundle?.orderIds || (order._id ? [order._id.toString()] : []);
  const objectIds = ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  if (!objectIds.length) return;
  await db.collection("event_passes").updateMany(
    { _id: { $in: objectIds } },
    { $set: { confirmationEmailSent: true, confirmationEmailSentAt: sentAt, updatedAt: sentAt } }
  );
}

export function getPassConfirmationEmailSubject(order: ChristmasPassOrder): string {
  const ticketNumbers = order.attendees.map((a) => a.ticketNumber).filter(Boolean).join(", ");
  if (order.emailBundle) {
    return `🎟️ Your ${order.emailBundle.paidCount + order.emailBundle.complimentaryCount} Christmas Party Tickets (${ticketNumbers}) — Merry Explorers`;
  }
  if (order.isComplimentary || order.pricingTier === "adventure3_free" || order.pricingTier === "complimentary") {
    const child =
      order.familyClaim?.matchedChildName ||
      order.attendees[0]?.fullName ||
      "Complimentary Guest";
    return `🎟️ Free Christmas Party Passes for ${child} (${ticketNumbers}) — Dec 19 · Merry Explorers`;
  }
  return `🎟️ Confirmed Merry Family Celebration Pass (${ticketNumbers}) — December 19 · Merry Explorers`;
}

export function buildPassConfirmationEmailHtml(
  order: ChristmasPassOrder,
  settings: ChristmasPassSettings,
  appOrigin?: string
): string {
  const origin = (appOrigin || getPublicAppOrigin()).replace(/\/$/, "");
  const eventTitle = settings.eventTitle || "Merry Explorers Christmas Party";
  const eventTime = settings.eventTime || "To be announced";
  const eventVenue = settings.eventVenue || "McDonald's Vicas Camarin";
  const eventAddress = settings.eventAddress || DEFAULT_CHRISTMAS_EVENT_ADDRESS;
  const emailBundle = order.emailBundle;
  const isComplimentary = Boolean(
    order.isComplimentary || order.pricingTier === "adventure3_free" || order.pricingTier === "complimentary"
  );
  const compProgram = String(order.complimentarySource || order.familyClaim?.program || "").toLowerCase();
  const isBallet = compProgram === "ballet";
  const isCustomComp = compProgram === "custom";
  const enrollmentName = isBallet ? "Ballet" : isCustomComp ? "Merry Explorers" : "Adventure 3";
  const tierLabel = emailBundle
    ? `${emailBundle.paidCount} Purchased + ${emailBundle.complimentaryCount} Complimentary Passes`
    : isComplimentary
    ? isBallet
      ? "Ballet Complimentary Package (Free — 2 Guardian / Guest Passes · Performer Excluded)"
      : isCustomComp
      ? `Complimentary Pass Package (Free · ${order.quantity} Pass${order.quantity > 1 ? "es" : ""})`
      : "Adventure 3 Complimentary Package (Free — 1 Student + 1 Guardian)"
    : order.pricingTier === "adventure3"
    ? `Adventure 3 / Enrolled Family Rate (${peso(order.unitPrice)}/pass)`
    : `Standard Guest Rate (${peso(order.unitPrice)}/pass)`;

  const primaryToken = order.attendees.find((a) => a.ticketToken)?.ticketToken || "";
  const virtualTicketWalletUrl = primaryToken
    ? `${origin}/christmas-party/ticket/${primaryToken}`
    : `${origin}/christmas-party/ticket`;
  const lookupPageUrl = `${origin}/christmas-party/ticket`;

  const passListRows = order.attendees
    .map((att, idx) => {
      const individualUrl = att.ticketToken
        ? `${origin}/christmas-party/ticket/${att.ticketToken}`
        : "";
      const roleLabel =
        att.role === "student"
          ? "🎓 Student Pass"
          : att.role === "guardian"
          ? "👨‍👩‍👧 Guardian Pass"
          : "Registered Attendee";
      const sourceLabel = emailBundle
        ? emailBundle.complimentaryTicketNumbers.includes(String(att.ticketNumber || ""))
          ? `<span style="display:inline-block;margin-top:5px;padding:3px 8px;border-radius:20px;background:#dcfce7;color:#166534;font-size:10px;font-weight:900;letter-spacing:0.04em;">🎁 FREE · ADVENTURE 3</span>`
          : emailBundle.paidOrderCodes.length
          ? `<span style="display:inline-block;margin-top:5px;padding:3px 8px;border-radius:20px;background:#dbeafe;color:#1d4ed8;font-size:10px;font-weight:900;letter-spacing:0.04em;">💳 PAID · ADDITIONAL PASS</span>`
          : ""
        : "";
      return `
      <tr style="background:${idx % 2 === 0 ? "#fffef5" : "#ffffff"};">
        <td style="padding:12px 14px;border-bottom:1px solid #fde68a;vertical-align:middle;">
          <span style="display:inline-block;background:#0033A0;color:#FFD84D;border-radius:8px;padding:4px 10px;font-family:Consolas,Monaco,monospace;font-size:13px;font-weight:900;letter-spacing:0.04em;">
            ${esc(att.ticketNumber || "PENDING")}
          </span>
        </td>
        <td style="padding:12px 14px;border-bottom:1px solid #fde68a;vertical-align:middle;">
          <p style="margin:0;font-size:15px;font-weight:900;color:#002f76;">${esc(att.fullName)}</p>
          <p style="margin:2px 0 0;font-size:11px;color:#64748b;font-weight:700;">${esc(roleLabel)}</p>
          ${sourceLabel}
        </td>
        ${
          individualUrl && order.attendees.length > 1
            ? `<td align="right" style="padding:12px 14px;border-bottom:1px solid #fde68a;vertical-align:middle;">
                <a href="${esc(individualUrl)}" target="_blank" style="font-size:12px;font-weight:800;color:#0050d5;text-decoration:none;">View Pass →</a>
              </td>`
            : ""
        }
      </tr>`;
    })
    .join("");

  const ticketCards = `
    <table width="100%" cellpadding="0" cellspacing="0" style="border:2px solid #0033A0;border-radius:16px;overflow:hidden;margin-bottom:18px;">
      <tr style="background:#0033A0;">
        <td colspan="${order.attendees.length > 1 ? 3 : 2}" style="padding:10px 14px;font-size:11px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:#FFD84D;">
          🎟️ Registered Pass${order.attendees.length > 1 ? "es" : ""} (${order.attendees.length})
        </td>
      </tr>
      ${passListRows}
    </table>

    <div style="background:linear-gradient(135deg,#fff9dc 0%,#fff3c4 100%);border:2px solid #f59e0b;border-radius:16px;padding:20px;text-align:center;">
      <p style="margin:0 0 6px;font-size:12px;font-weight:900;letter-spacing:0.08em;text-transform:uppercase;color:#92400e;">
        Your Official Event Ticket &amp; Gate QR
      </p>
      <p style="margin:0 0 14px;font-size:13px;color:#475569;line-height:1.5;">
        ${emailBundle
          ? `Use the individual “View Pass” links above to open each of your <strong>${order.attendees.length} tickets</strong> and its Gate QR. All paid and complimentary passes are listed in this email.`
          : `Open your ticket page on our website to view your <strong>Event Ticket &amp; Gate QR</strong> and check live entrance scan status${order.attendees.length > 1 ? " for all attendees in this order" : ""}.`}
      </p>
      <a href="${esc(virtualTicketWalletUrl)}" target="_blank" style="display:inline-block;background:#0033A0;color:#FFD84D;border:2px solid #002f76;border-radius:12px;padding:13px 24px;font-size:14.5px;font-weight:900;text-decoration:none;">
        🎟️ ${emailBundle ? "View First Ticket QR" : order.attendees.length > 1 ? `Your ${order.attendees.length} Tickets` : "Your Ticket"} →
      </a>
      <p style="margin:12px 0 0;font-size:11px;color:#64748b;word-break:break-all;">
        Direct link: <a href="${esc(virtualTicketWalletUrl)}" style="color:#0050d5;">${esc(virtualTicketWalletUrl)}</a>
      </p>
      <p style="margin:6px 0 0;font-size:11px;color:#64748b;">
        Or visit <a href="${esc(lookupPageUrl)}" style="color:#0050d5;">${esc(lookupPageUrl)}</a> anytime with your email &amp; Order Code (<strong>${esc(order.orderCode)}</strong>).
      </p>
    </div>`;

  const detailRows: [string, string][] = emailBundle
    ? [
        ["Paid Order Code(s)", emailBundle.paidOrderCodes.join(", ")],
        ["Complimentary Order Code(s)", emailBundle.complimentaryOrderCodes.join(", ")],
        ["Event", `${eventTitle} (December 19, 2026)`],
        ["Time", eventTime],
        ["Venue", eventVenue],
        ["Address", eventAddress],
        ["Passes Included", `${emailBundle.paidCount} purchased + ${emailBundle.complimentaryCount} complimentary (${order.attendees.length} total)`],
        ["Payment Method", emailBundle.paymentMethods.map((method) => METHOD_LABELS[method] || method.toUpperCase()).join(", ") || "—"],
        ["Reference No.", emailBundle.referenceNumbers.join(", ") || "—"],
        ["Total Paid", peso(emailBundle.totalPaid)],
      ]
    : isComplimentary
    ? [
        ["Order Code", order.orderCode],
        ["Event", `${eventTitle} (December 19, 2026)`],
        ["Time", eventTime],
        ["Venue", eventVenue],
        ["Address", eventAddress],
        ["Pass Package", tierLabel],
        ["Included Passes", `${order.quantity} Pass${order.quantity > 1 ? "es" : ""}`],
        ["Fee", isCustomComp ? "FREE (Complimentary)" : `FREE (Included with ${enrollmentName} Enrollment)`],
      ]
    : [
        ["Order Code", order.orderCode],
        ["Event", `${eventTitle} (December 19, 2026)`],
        ["Time", eventTime],
        ["Venue", eventVenue],
        ["Address", eventAddress],
        ["Pass Rate", tierLabel],
        ["Passes Issued", `${order.quantity} Merry Family Celebration Pass${order.quantity > 1 ? "es" : ""}`],
        ["Payment Method", METHOD_LABELS[order.paymentMethod] || order.paymentMethod.toUpperCase()],
        ["Reference No.", order.referenceNumber || "—"],
        ["Total Paid", peso(order.amountPaid)],
      ];

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Christmas Party Merry Family Celebration Pass Confirmed — Merry Explorers</title>
</head>
<body style="margin:0;padding:0;background:#eef5ff;font-family:'Segoe UI',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#eef5ff;padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border-radius:24px;overflow:hidden;border:3px solid #ffd84d;box-shadow:0 10px 35px rgba(0,51,160,0.12);">

          <!-- Top Banner -->
          <tr>
            <td style="background:#ffd84d;padding:12px 24px;text-align:center;">
              <p style="margin:0;font-size:12px;font-weight:900;letter-spacing:0.12em;text-transform:uppercase;color:#002f76;">
                🎄 Official Merry Family Celebration Pass Confirmation 🎟️
              </p>
            </td>
          </tr>

          <!-- Hero Header -->
          <tr>
            <td style="background:linear-gradient(135deg,#0033A0 0%,#0055cc 65%,#1a75ff 100%);padding:32px 36px 26px;text-align:center;">
              <p style="margin:0 0 6px;font-size:11px;font-weight:800;letter-spacing:0.16em;text-transform:uppercase;color:rgba(255,255,255,0.72);">
                Merry Explorers Playgroup &amp; Learning Center
              </p>
              <h1 style="margin:0;font-size:26px;font-weight:900;color:#ffffff;line-height:1.2;">
                You&apos;re Confirmed for the Christmas Party!
              </h1>
              <p style="margin:8px 0 0;font-size:14px;color:rgba(255,255,255,0.88);font-weight:600;">
                Saturday, December 19, 2026
              </p>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:32px 32px 28px;">
              <p style="margin:0 0 18px;font-size:14.5px;color:#334155;line-height:1.65;">
                ${
                  emailBundle
                    ? `Your ${emailBundle.paidCount} purchased additional pass${emailBundle.paidCount === 1 ? " is" : "es are"} confirmed, and your ${emailBundle.complimentaryCount} complimentary Adventure 3 pass${emailBundle.complimentaryCount === 1 ? " is" : "es are"} included. All <strong>${order.attendees.length} tickets</strong> are together below.`
                    : isComplimentary
                    ? isCustomComp
                      ? `Here ${order.quantity === 1 ? "is your" : "are your"} <strong>${order.quantity} complimentary Christmas Party pass${order.quantity > 1 ? "es" : ""}</strong>!`
                      : isBallet
                      ? order.familyClaim?.matchedChildName
                        ? `Hooray! Because <strong>${esc(order.familyClaim.matchedChildName)}</strong> is performing in <strong>Ballet</strong>, here ${order.quantity === 1 ? "is your" : "are your"} <strong>${order.quantity} complimentary Guardian / Guest Christmas Party pass${order.quantity > 1 ? "es" : ""}</strong> (your Ballet performer enters free for the show).`
                        : `Hooray! Included with <strong>Ballet</strong>, here ${order.quantity === 1 ? "is your" : "are your"} <strong>${order.quantity} complimentary Guardian / Guest Christmas Party pass${order.quantity > 1 ? "es" : ""}</strong> (your Ballet performer enters free for the show).`
                      : `Hooray! Because <strong>${esc(order.familyClaim?.matchedChildName || "your child")}</strong> is enrolled in <strong>${esc(enrollmentName)}</strong>, here are your <strong>${order.quantity} complimentary Christmas Party ticket${order.quantity > 1 ? "s" : ""} (Student + Guardian)</strong>.`
                    : `Thank you for completing your payment! Your Additional Merry Family Celebration Pass${order.quantity > 1 ? "es are" : " is"} now <strong>verified and confirmed</strong>.`
                } Please save this email and present your Ticket # below on December 19.
              </p>

              <!-- Ticket Cards -->
              <div style="margin:0 0 22px;">
                ${ticketCards}
              </div>

              <!-- Mandatory Terms & ID Verification Notice -->
              <div style="background:#fff1f2;border:2px solid #fda4af;border-radius:16px;padding:18px 20px;margin:0 0 24px;">
                <p style="margin:0 0 8px;font-size:12px;font-weight:900;letter-spacing:0.08em;text-transform:uppercase;color:#be123c;">
                  ⚠️ Important Reminders &amp; Gate Verification
                </p>
                <ul style="margin:0;padding-left:18px;font-size:13.5px;color:#881337;line-height:1.7;font-weight:700;">
                  <li>This pass is <strong>NON-REFUNDABLE</strong> and <strong>NON-TRANSFERABLE</strong>.</li>
                  <li>Each QR pass is strictly valid for <strong>ONE-TIME SCAN ONLY</strong> at the entrance.</li>
                  <li><strong>Please bring a valid ID on the day (December 19, 2026)</strong> for verification at the entrance. Only the registered attendee name printed on the ticket will be admitted.</li>
                </ul>
              </div>

              <!-- Summary Table -->
              <p style="margin:0 0 8px;font-size:11px;font-weight:800;letter-spacing:0.1em;color:#0033A0;text-transform:uppercase;">
                Pass &amp; Payment Summary
              </p>
              <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2eaf8;border-radius:12px;overflow:hidden;font-size:13.5px;">
                ${detailRows
      .map(
        ([label, val], i) => `
                  <tr style="background:${i % 2 === 0 ? "#f8faff" : "#ffffff"};">
                    <td style="padding:10px 14px;color:#64748b;font-weight:600;">${esc(label)}</td>
                    <td style="padding:10px 14px;text-align:right;color:#0f172a;font-weight:700;">${esc(val)}</td>
                  </tr>`
      )
      .join("")}
              </table>

              <p style="margin:22px 0 0;font-size:13.5px;color:#475569;text-align:center;line-height:1.6;">
                See you at the Christmas Party! For questions, <a href="${CHRISTMAS_PARTY_MESSENGER_URL}" target="_blank" rel="noopener noreferrer" style="color:#0050d5;font-weight:700;">message us on Facebook</a>. 🎄💛
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#f8faff;border-top:2px dashed #ffd84d;padding:18px 28px;text-align:center;">
              <p style="margin:0;font-size:12px;color:#64748b;line-height:1.6;">
                <strong style="color:#0033A0;">Merry Explorers Playgroup &amp; Learning Center</strong><br/>
                📍 ${esc(eventVenue)}<br/>${esc(eventAddress)}
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildPassReceiptAckEmailHtml(
  order: ChristmasPassOrder,
  settings?: ChristmasPassSettings
): string {
  const names = order.attendees.map((a) => esc(a.fullName)).join(", ");
  const eventVenue = settings?.eventVenue || "McDonald's Vicas Camarin";
  const eventAddress = settings?.eventAddress || DEFAULT_CHRISTMAS_EVENT_ADDRESS;
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background:#eef5ff;font-family:'Segoe UI',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#eef5ff;padding:28px 16px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:20px;overflow:hidden;border:2px solid #bfdbfe;">
        <tr><td style="background:#0033A0;padding:24px 28px;text-align:center;">
          <p style="margin:0 0 4px;font-size:11px;font-weight:800;letter-spacing:0.14em;color:#ffd84d;text-transform:uppercase;">Merry Explorers Christmas Party · Dec 19</p>
          <h1 style="margin:0;font-size:22px;font-weight:900;color:#ffffff;">Payment Receipt Received ⏳</h1>
        </td></tr>
        <tr><td style="padding:28px;">
          <p style="margin:0 0 14px;font-size:14.5px;color:#334155;line-height:1.65;">
            Hi there! We have received your Additional Merry Family Celebration Pass order (<strong>${esc(order.orderCode)}</strong>) for <strong>${order.quantity} pass${order.quantity > 1 ? "es" : ""}</strong> (${names}).
          </p>
          <div style="background:#fffbeb;border:1.5px solid #fde68a;border-radius:12px;padding:14px 16px;margin-bottom:18px;font-size:13.5px;color:#92400e;">
            Your slot${order.quantity > 1 ? "s are" : " is"} currently reserved while our admin team verifies your receipt (${esc(METHOD_LABELS[order.paymentMethod] || order.paymentMethod)} · Ref: <strong>${esc(order.referenceNumber)}</strong>). Once verified, your official <strong>Ticket # confirmation</strong> will be sent to this email.
          </div>
          <p style="margin:0;font-size:12.5px;color:#64748b;line-height:1.6;">
            Reminder: All Christmas Party passes are <strong>non-refundable</strong> and <strong>non-transferable</strong>. Valid ID matching the registered name will be required at the venue on December 19, 2026.
          </p>
          <p style="margin:12px 0 0;font-size:12.5px;color:#334155;line-height:1.6;text-align:center;">
            <strong>Venue:</strong> ${esc(eventVenue)}<br/><strong>Address:</strong> ${esc(eventAddress)}
          </p>
          <p style="margin:18px 0 0;text-align:center;">
            <a href="${CHRISTMAS_PARTY_MESSENGER_URL}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#0866ff;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;">Message us on Facebook</a>
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function createMailerTransporter() {
  if (process.env.GMAIL_CLIENT_ID) {
    return nodemailer.createTransport({
      service: "gmail",
      auth: {
        type: "OAuth2",
        user: process.env.EMAIL_USER || "merryexplorerscenter@gmail.com",
        clientId: process.env.GMAIL_CLIENT_ID,
        clientSecret: process.env.GMAIL_CLIENT_SECRET,
        refreshToken: process.env.GMAIL_REFRESH_TOKEN,
      } as any,
    });
  }
  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
  });
}

export async function sendChristmasPassEmail(opts: {
  to: string;
  subject: string;
  html: string;
  attachments?: nodemailer.SendMailOptions["attachments"];
}): Promise<boolean> {
  if (!opts.to || (!process.env.EMAIL_USER && !process.env.GMAIL_CLIENT_ID)) {
    return false;
  }
  const fromAddress = process.env.EMAIL_USER || "merryexplorerscenter@gmail.com";
  const transporter = createMailerTransporter();
  await transporter.sendMail({
    from: `"Merry Explorers" <${fromAddress}>`,
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
  });
  return true;
}
