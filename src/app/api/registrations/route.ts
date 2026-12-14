import { NextResponse } from "next/server";
import { ObjectId } from "mongodb"; // NEW
import { connectToDatabase } from "@/lib/mongodb";
import { requireAdmin, requireInternalAuth } from "@/lib/auth-guard";
import { getAdventureCycleRegistrationQuery, getTargetRegistrationAdventureNumber, getTargetRegistrationAdventureYear, getRegistrationAdventureStartDate, getProgramAdventureSetting } from "@/lib/adventure-cycle";
import { BALLET, PROGRAM_SLOTS } from "@/data/landing";
import { FALLBACK_PIONEER_RATES, getManilaTodayIso } from "@/lib/payment-terms";
import { v2 as cloudinary } from "cloudinary";
import nodemailer from "nodemailer";
import { isReturningFamilyRecord, findReturningFamilyMatch } from "@/lib/returning-family";
import { pioneerEmailQuery } from "@/lib/pioneer-families";
import { activeRegistrationSlotQuery, countUniqueActiveRegistrationSlots } from "@/lib/registration-slots";
import { isPlausiblePersonName, formatPersonName } from "@/lib/person-name-validation";
import { getPublicAppOrigin, syncAdventure3ComplimentaryPasses } from "@/lib/event-passes";

export const dynamic = "force-dynamic";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// GET /api/registrations — Admin only, lists all registrations
export async function GET(request: Request) {
  const t0 = Date.now();
  const deny = await requireInternalAuth(request);
  if (deny) return deny;
  const tAuth = Date.now();

  try {
    const { db } = await connectToDatabase();
    const url = new URL(request.url);
    const status = url.searchParams.get("status");

    const query = status && status !== "all" ? { status } : {};

    // Run all DB reads in parallel instead of sequentially
    const [registrations, knownStudents, existingRenewalFamilies, pioneerDocs, pioneerSettingsDoc] = await Promise.all([
      db
        .collection("student_registrations")
        .find(query, {
          projection: {
            status: 1, program: 1, classTime: 1, submittedAt: 1,
            adventureNumber: 1, adventureYear: 1, period: 1, adventureStartDate: 1,
            parentInfo: 1, childInfo: 1, emergencyContact: 1,
            paymentMethod: 1, paymentType: 1, amountDue: 1, amountPaid: 1,
            balancePayments: 1,
            creditBalance: 1, previousAdventureBalance: 1, referenceNumber: 1,
            receiptUrl: 1, receiptUrls: 1, receiptEntries: 1, processingFee: 1, signatureUrl: 1, photoConsent: 1,
            uniformOrdered: 1, welcomeKitOrdered: 1, isPioneer: 1,
            customRate: 1, isNewFamily: 1, familyTypeOverride: 1, customDueDate: 1,
            reservedUntil: 1, paymentDeadline: 1, approvedAt: 1, approvedBy: 1,
            rejectionReason: 1, confirmationEmailSent: 1, earlyBirdAt: 1, earlyBirdBy: 1,
            paymentPortalOpen: 1, paymentPortalOpenedAt: 1,
            selfDeclaredPreviousAdventure: 1, detectedPreviousAdventure: 1,
            unmatchedFamily: 1, familyId: 1, encodedBy: 1,
          },
        })
        .sort({ submittedAt: -1 })
        .toArray(),
      db.collection("students").find({}, {
        projection: { "childInfo.firstName": 1, "childInfo.lastName": 1, "parentInfo.name": 1, "parentInfo.phone": 1, registrationId: 1 },
      }).toArray(),
      db.collection("renewal_families").find({
        renewalStatus: { $in: ["submitted", "reserved", "confirmed", "paid"] },
      }, {
        projection: { parentName: 1, phone: 1, parentEmail: 1 },
      }).toArray(),
      db.collection("pioneer_families").find({}).toArray(),
      db.collection("settings").findOne({ _key: "pioneer_settings_v1" }),
    ]);
    const tDb = Date.now();

    const pioneerEmailMap = new Map<string, any>();
    for (const p of pioneerDocs) {
      if (p.email) pioneerEmailMap.set(String(p.email).toLowerCase().trim(), p);
      if (p.email2) pioneerEmailMap.set(String(p.email2).toLowerCase().trim(), p);
    }
    const pioneerPrices: Record<string, number> = pioneerSettingsDoc?.pioneerPrices || {};

    const familyIdentityKeys = (parentInfo: any, childInfo: any) => {
      const parentName = String(parentInfo?.name || "").trim().toLowerCase().replace(/\s+/g, " ");
      const phone = String(parentInfo?.phone || "").replace(/\D/g, "");
      const childName = `${childInfo?.firstName || ""} ${childInfo?.lastName || ""}`.trim().toLowerCase().replace(/\s+/g, " ");
      return [parentName ? `name:${parentName}` : "", phone ? `phone:${phone}` : "", childName ? `child:${childName}` : ""].filter(Boolean);
    };
    const returningStudentRegistrations = new Map<string, Set<string>>();
    for (const student of knownStudents) {
      for (const key of familyIdentityKeys(student.parentInfo, student.childInfo)) {
        const registrationIds = returningStudentRegistrations.get(key) || new Set<string>();
        if (student.registrationId) registrationIds.add(String(student.registrationId));
        returningStudentRegistrations.set(key, registrationIds);
      }
    }

    const formatted = registrations.map((r) => {
      const identityKeys = familyIdentityKeys(r.parentInfo, r.childInfo);
      const hasDifferentStudentRegistration = identityKeys.some((key) => {
        const linkedStudentRegistrations = returningStudentRegistrations.get(key);
        return Boolean(linkedStudentRegistrations?.size && !linkedStudentRegistrations.has(r._id.toString()));
      });
      const parentName = String(r.parentInfo?.name || "").trim().toLowerCase();
      const parentPhone = String(r.parentInfo?.phone || "").replace(/\D/g, "");
      const submittedAt = new Date(r.submittedAt || 0).getTime();
      const hasPriorFamilyRegistration = registrations.some((previous) => {
        if (previous._id.toString() === r._id.toString() || !["approved", "active", "early-bird", "scholar"].includes(previous.status)) return false;
        if (new Date(previous.submittedAt || 0).getTime() >= submittedAt) return false;
        const previousParentName = String(previous.parentInfo?.name || "").trim().toLowerCase();
        const previousPhone = String(previous.parentInfo?.phone || "").replace(/\D/g, "");
        const sameParent = (parentName && parentName === previousParentName) || (parentPhone && parentPhone === previousPhone);
        return Boolean(sameParent);
      });
      const hasRenewalFamilyMatch = existingRenewalFamilies.some((family) => {
        const familyParentName = String(family.parentName || "").trim().toLowerCase();
        const familyPhone = String(family.phone || "").replace(/\D/g, "");
        const sameParent = (parentName && parentName === familyParentName) || (parentPhone && parentPhone === familyPhone);
        return Boolean(sameParent);
      });
      const parentEmailClean = String(r.parentInfo?.email || "").toLowerCase().trim();
      const isPioneerFromList = Boolean(parentEmailClean && pioneerEmailMap.has(parentEmailClean));
      const isPioneer = Boolean(r.isPioneer || isPioneerFromList);
      const configuredPioneerPrice = pioneerPrices[r.program] || (FALLBACK_PIONEER_RATES as any)[r.program];
      const customRate = isPioneer
        ? (r.customRate || configuredPioneerPrice || null)
        : (r.customRate || null);

      const inferredReturningFamily = r.isNewFamily === false || Boolean(isPioneer || r.parentInfo?.isRenewal) || hasDifferentStudentRegistration || hasPriorFamilyRegistration || hasRenewalFamilyMatch;
      const isNewFamily = typeof r.familyTypeOverride === "boolean" ? r.familyTypeOverride : !inferredReturningFamily;
      return {
        ...r,
        isPioneer,
        customRate,
        isNewFamily,
        welcomeKitOrdered: isPioneer ? false : r.welcomeKitOrdered,
        id: r._id.toString(),
        _id: undefined,
      };
    });

    const tTotal = Date.now();
    console.log(`[perf] GET /api/registrations — auth:${tAuth - t0}ms db:${tDb - tAuth}ms total:${tTotal - t0}ms count:${registrations.length}`);

    return NextResponse.json({ success: true, data: formatted }, {
      headers: {
        // Payment ledger changes need to appear immediately after an encode/reload.
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error: any) {
    console.error("[registrations GET]", error);
    return NextResponse.json({ error: "Failed to fetch registrations" }, { status: 500 });
  }
}

// POST /api/registrations — Public registration, plus authenticated admin encoding
export async function POST(request: Request) {
  try {
    const data = await request.json();
    const {
      program,
      classTime,
      parentInfo,
      childInfo,
      emergencyContact,
      paymentMethod,
      receiptBase64,
      receiptBase64List,
      receiptEntries,
      photoConsent,
      signatureBase64,
      uniformOrdered,
      lanyardOrdered,
      welcomeKitOrdered,
      paymentType,
      amountDue,
      amountPaid,
      processingFee,
      creditBalance,
      referenceNumber,
      leadId, // NEW — sent by the register page after the Details step
      isRenewal,
      promoCode,
      selfDeclaredPreviousAdventure,
      encodedBy,       // "admin" when staff encodes via Quick Encode modal
      encodedFamilyId, // renewal_families._id to directly link (skips email-match lookup)
      paidOn,
      paymentDate,
      allowDuplicate,
      notes: staffNotes,
      submittedAt: clientSubmittedAt,
    } = data;

    // Validate required fields
    // Admin-encoded registrations (encodedBy === "admin") skip the signature requirement
    const isAdminEncoded = encodedBy === "admin";
    const isManualAdminEntry = isAdminEncoded && data.manualAdminEntry === true;
    if (isAdminEncoded) {
      const auth = await requireAdmin(request);
      if ("response" in auth) return auth.response;
    }
    const missingBaseFields: string[] = [];
    if (!program) missingBaseFields.push("Program");
    if (!classTime) missingBaseFields.push("Class / session");
    if (!parentInfo?.email && !isManualAdminEntry) missingBaseFields.push("Parent email");
    if (!parentInfo?.name) missingBaseFields.push("Parent / Guardian full name");
    if (!childInfo?.firstName) missingBaseFields.push("Child first name");
    if (!isAdminEncoded && program !== "brave-explorer" && !signatureBase64) missingBaseFields.push("Parent signature");
    if (missingBaseFields.length > 0) {
      return NextResponse.json(
        { error: `Missing required fields: ${missingBaseFields.join(", ")}`, missingFields: missingBaseFields },
        { status: 400 }
      );
    }
    if (isManualAdminEntry && data.manualFormsReceived !== true) {
      return NextResponse.json({ error: "Confirm that the signed registration and consent forms have been received." }, { status: 400 });
    }
    if (isManualAdminEntry) {
      const missingManualFields: string[] = [];
      if (!parentInfo?.phone) missingManualFields.push("Phone number");
      if (!childInfo?.lastName) missingManualFields.push("Child last name");
      if (!childInfo?.dateOfBirth) missingManualFields.push("Date of birth");
      if (!childInfo?.gender) missingManualFields.push("Gender");
      if (!emergencyContact?.name) missingManualFields.push("Emergency contact name");
      if (!emergencyContact?.phone) missingManualFields.push("Emergency contact phone");
      if (missingManualFields.length > 0) {
        return NextResponse.json(
          { error: `Missing required fields: ${missingManualFields.join(", ")}`, missingFields: missingManualFields },
          { status: 400 }
        );
      }
    }
    if (isManualAdminEntry && parentInfo?.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(parentInfo.email).trim())) {
      return NextResponse.json({ error: "Enter a valid email address or leave it blank." }, { status: 400 });
    }
    if (isManualAdminEntry) {
      const manualAmount = Number(amountPaid) || 0;
      const manualTotal = Number(amountDue) || 0;
      const manualProcessingFee = Number(processingFee) || 0;
      if (!Number.isFinite(manualTotal) || manualTotal <= 0 || manualAmount < 0 || manualAmount > manualTotal) {
        return NextResponse.json({ error: "The recorded payment must be between zero and the registration total." }, { status: 400 });
      }
      if (!Number.isFinite(manualProcessingFee) || manualProcessingFee < 0 || manualProcessingFee > 10_000) {
        return NextResponse.json({ error: "Processing fee must be between ₱0 and ₱10,000." }, { status: 400 });
      }
      if (manualAmount > 0 && (!paymentMethod || !paymentDate || (paymentMethod !== "Cash" && !String(referenceNumber || "").trim()))) {
        return NextResponse.json({ error: "Payment method and date are required, and electronic payments need a reference number." }, { status: 400 });
      }
    }

    // Automatically format names into clean Title Case (prevents ALL CAPS or all-lowercase)
    if (parentInfo?.name) parentInfo.name = formatPersonName(parentInfo.name);
    if (childInfo?.firstName) childInfo.firstName = formatPersonName(childInfo.firstName);
    if (childInfo?.lastName) childInfo.lastName = formatPersonName(childInfo.lastName);
    if (childInfo?.nickname) childInfo.nickname = formatPersonName(childInfo.nickname);
    if (emergencyContact?.name) emergencyContact.name = formatPersonName(emergencyContact.name);

    if (!isPlausiblePersonName(parentInfo.name, true)) {
      return NextResponse.json({ error: "Please enter the parent or guardian’s real full name." }, { status: 400 });
    }
    if (!isPlausiblePersonName(childInfo.firstName) || !isPlausiblePersonName(childInfo.lastName)) {
      return NextResponse.json({ error: "Please enter the child’s real first and last name." }, { status: 400 });
    }
    if (emergencyContact?.name && !isPlausiblePersonName(emergencyContact.name, true)) {
      return NextResponse.json({ error: "Please enter the emergency contact’s real full name." }, { status: 400 });
    }

    const submittedPromoCode = String(promoCode || "").trim().replace(/^[“"']+|[”"':]+$/g, "");
    if (!isAdminEncoded && submittedPromoCode.toUpperCase() === "A1RENEWAL2026" && Date.now() > new Date("2026-10-16T13:00:00+08:00").getTime()) {
      return NextResponse.json({
        error: "A1RENEWAL2026 expired on October 16, 2026 at 1:00 PM (Manila time). If you already registered, open your existing payment page to renew your reservation for 24 hours if a slot is available.",
      }, { status: 410 });
    }

    // Upload optional manual-entry receipt picture(s) (up to 2)
    const rawReceiptInputs: string[] = [];
    if (isManualAdminEntry) {
      if (Array.isArray(receiptBase64List)) {
        for (const item of receiptBase64List) {
          if (typeof item === "string" && item.trim()) rawReceiptInputs.push(item.trim());
        }
      } else if (typeof receiptBase64 === "string" && receiptBase64.trim()) {
        rawReceiptInputs.push(receiptBase64.trim());
      }
      if (rawReceiptInputs.length > 2) {
        return NextResponse.json({ error: "You can attach at most 2 payment receipts." }, { status: 400 });
      }
      for (const img of rawReceiptInputs) {
        if (!/^data:image\//i.test(img) || img.length > 2_500_000) {
          return NextResponse.json({ error: "Each payment receipt must be a valid image under 2 MB." }, { status: 400 });
        }
      }
    }

    const uploadedReceipts: Array<{ url: string; publicId: string }> = [];
    if (rawReceiptInputs.length > 0) {
      try {
        const uploads = await Promise.all(
          rawReceiptInputs.map((img) =>
            cloudinary.uploader.upload(img, {
              folder: "merry_explorers_receipts",
              resource_type: "image",
            })
          )
        );
        for (const uploaded of uploads) {
          uploadedReceipts.push({ url: uploaded.secure_url, publicId: uploaded.public_id });
        }
      } catch (err: any) {
        console.error("[registrations POST] Cloudinary receipt upload failed:", err);
        return NextResponse.json({ error: "Failed to upload payment receipt image(s). Please try again." }, { status: 500 });
      }
    }

    const normalizedReceiptEntries =
      isManualAdminEntry && uploadedReceipts.length > 0
        ? uploadedReceipts.map((uploaded, index) => {
            const rawEntry = Array.isArray(receiptEntries) ? receiptEntries[index] : null;
            return {
              url: uploaded.url,
              publicId: uploaded.publicId,
              method: rawEntry?.method ? String(rawEntry.method) : String(paymentMethod || ""),
              amount: typeof rawEntry?.amount === "number" && rawEntry.amount > 0 ? rawEntry.amount : null,
              referenceNumber: rawEntry?.referenceNumber ? String(rawEntry.referenceNumber).trim() : "",
              paymentDate: rawEntry?.paymentDate ? String(rawEntry.paymentDate) : null,
            };
          })
        : [];

    const receiptUrl = uploadedReceipts[0]?.url || "";
    const receiptPublicId = uploadedReceipts[0]?.publicId || "";

    // Upload signature to Cloudinary
    let signatureUrl = "";
    let signaturePublicId = "";
    if (signatureBase64) {
      try {
        const uploadResult = await cloudinary.uploader.upload(signatureBase64, {
          folder: "merry_explorers_signatures",
          resource_type: "image",
        });
        signatureUrl = uploadResult.secure_url;
        signaturePublicId = uploadResult.public_id;
      } catch (err: any) {
        console.error("[registrations POST] Cloudinary signature upload failed:", err);
        return NextResponse.json({ error: "Failed to upload signature. Please try again." }, { status: 500 });
      }
    }


    const { db } = await connectToDatabase();

    const renewalSettingsDoc = await db.collection("settings").findOne({ _key: "renewal_settings_v2" });
    const adventureSettings = (renewalSettingsDoc?.programs || []) as Array<{
      programKey: string;
      currentAdventure?: number;
      adventureStartDate?: string | null;
      nextAdventureStart?: string | null;
      registrationOpen?: boolean;
      registrationAutoCloseDays?: number | null;
      newFamilyRegistrationOpenDate?: string | null;
    }>;
    const adventureSetting = getProgramAdventureSetting(program, adventureSettings);
    // Determine target adventure for registration (check isRenewal & active renewal period first)
    let targetAdventureNumber: number | null = null;
    let activePeriodTargetYear: number | null = null;
    if (isRenewal) {
      if (typeof data.targetAdventure === "number") {
        targetAdventureNumber = data.targetAdventure;
      } else {
        const activePeriod = await db.collection("renewal_periods").findOne(
          { isActive: true, targetAdventure: { $exists: true } },
          { sort: { createdAt: -1 } }
        );
        if (activePeriod?.targetAdventure) {
          targetAdventureNumber = Number(activePeriod.targetAdventure);
          activePeriodTargetYear = Number(activePeriod.targetAdventureYear) || null;
        } else if (adventureSetting) {
          targetAdventureNumber = (adventureSetting.currentAdventure ?? 2) + 1;
        }
      }
    }
    const adventureNumber = targetAdventureNumber
      || (adventureSetting ? getTargetRegistrationAdventureNumber(program, adventureSettings) : null);
    const explicitTargetYear = (isRenewal && activePeriodTargetYear) || Number(data.targetAdventureYear) || null;
    const configuredCurrentYear = Number(adventureSetting?.currentAdventureYear) || Number(adventureSetting?.adventureStartDate?.slice(0, 4)) || 2026;
    const adventureStartDate = targetAdventureNumber && adventureSetting?.nextAdventureStart
      ? adventureSetting.nextAdventureStart
      : targetAdventureNumber && explicitTargetYear && explicitTargetYear > configuredCurrentYear
        ? null
        : (adventureSetting ? getRegistrationAdventureStartDate(program, adventureSettings) : null);
    const adventureYear = explicitTargetYear || (adventureStartDate
      ? Number(adventureStartDate.slice(0, 4))
      : adventureSetting ? getTargetRegistrationAdventureYear(program, adventureSettings) : null);
    const autoCloseDays = Number(adventureSetting?.registrationAutoCloseDays ?? 7);
    const todayManila = getManilaTodayIso();
    const manualOpenDate = adventureSetting?.newFamilyRegistrationOpenDate?.slice(0, 10) || null;
    const manualOpenDateIsFuture = Boolean(manualOpenDate && manualOpenDate > todayManila);
    const explicitRegistrationOpen = Boolean(manualOpenDate && manualOpenDate <= todayManila);
    if (!isAdminEncoded && !isRenewal && manualOpenDateIsFuture) {
      return NextResponse.json({ error: `Registration opens on ${manualOpenDate}.` }, { status: 409 });
    }
    if (!isAdminEncoded && !isRenewal && adventureSetting?.registrationOpen !== false && !explicitRegistrationOpen && adventureStartDate && autoCloseDays > 0) {
      const closesAt = new Date(`${adventureStartDate.slice(0, 10)}T00:00:00+08:00`).getTime() + autoCloseDays * 86400000;
      if (Date.now() >= closesAt) {
        return NextResponse.json({ error: `Registration for Adventure ${adventureNumber}${adventureYear ? ` · ${adventureYear}` : ""} has closed.` }, { status: 409 });
      }
    }
    const cycleQuery: Record<string, unknown>[] = adventureNumber === null
      ? []
      : getAdventureCycleRegistrationQuery(adventureNumber, adventureStartDate, adventureYear ?? undefined);

    // Build slot config dynamically from PROGRAM_SLOTS + DB classSlots overrides.
    // This means changing max slots in the Programs UI is immediately enforced here too.
    const dbClassSlots: Record<string, Record<string, { maxSlots?: number }>> =
      renewalSettingsDoc?.classSlots && typeof renewalSettingsDoc.classSlots === "object"
        ? renewalSettingsDoc.classSlots
        : {};

    const programConfig: Record<string, { classes: Record<string, number> }> = {};
    for (const [progId, config] of Object.entries(PROGRAM_SLOTS)) {
      const classes: Record<string, number> = {};
      for (const cls of (config as any).classes) {
        const dbOverride = dbClassSlots[progId]?.[cls.name];
        classes[cls.name] = typeof dbOverride?.maxSlots === "number" ? dbOverride.maxSlots : cls.maxSlots;
      }
      programConfig[progId] = { classes };
    }

    // Check if the specific class or program is closed by admin (admins can bypass for manual entries)
    if (!isAdminEncoded && adventureSetting?.registrationOpen === false) {
      return NextResponse.json({ error: `Registration for this program is currently closed.` }, { status: 409 });
    }
    if (!isAdminEncoded && Array.isArray((adventureSetting as any)?.closedClasses) && (adventureSetting as any).closedClasses.includes(classTime)) {
      return NextResponse.json({ error: `Sorry, registration for ${classTime} is currently closed.` }, { status: 409 });
    }

    const maxSlots = programConfig[program]?.classes[classTime];
    if (!isAdminEncoded && maxSlots !== undefined) {
      const now = new Date();
      const takenSlots = await countUniqueActiveRegistrationSlots(
        db.collection("student_registrations"),
        activeRegistrationSlotQuery({ program, classTime, cycleQuery, now })
      );
      if (takenSlots >= maxSlots) {
        return NextResponse.json({ error: `Sorry, ${classTime} for this program is now full.` }, { status: 409 });
      }
    }

    // ── Duplicate registration guard ──────────────────────────────────────────
    // Prevent the same child from being registered twice in this cycle, even
    // when a second parent uses a different email address.
    const emailForDupe = (parentInfo?.email || "").toLowerCase().trim();
    const childFirstForDupe = (childInfo?.firstName || "").trim();
    if (childFirstForDupe) {
      const childLastForDupe = (childInfo?.lastName || "").trim();
      const childDobForDupe = (childInfo?.dateOfBirth || "").trim();
      const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const identityQuery = childLastForDupe
        ? {
          "childInfo.firstName": { $regex: new RegExp(`^${escapeRegex(childFirstForDupe)}$`, "i") },
          "childInfo.lastName": { $regex: new RegExp(`^${escapeRegex(childLastForDupe)}$`, "i") },
          ...(childDobForDupe ? { "childInfo.dateOfBirth": childDobForDupe } : {}),
        }
        : emailForDupe ? {
          "parentInfo.email": { $regex: new RegExp(`^${escapeRegex(emailForDupe)}$`, "i") },
          "childInfo.firstName": { $regex: new RegExp(`^${escapeRegex(childFirstForDupe)}$`, "i") },
        } : {
          "parentInfo.phone": parentInfo?.phone || "",
          "childInfo.firstName": { $regex: new RegExp(`^${escapeRegex(childFirstForDupe)}$`, "i") },
        };
      const cycleConditions: Record<string, unknown>[] = [
        ...(cycleQuery.length ? cycleQuery : []),
        ...(adventureNumber !== null ? [
          { adventureNumber, ...(adventureYear ? { adventureYear } : {}) },
          { period: adventureYear ? `adventure-${adventureYear}-${adventureNumber}` : `adventure-${adventureNumber}` },
        ] : []),
      ];
      const existing = (!allowDuplicate) ? await db.collection("student_registrations").findOne({
        ...identityQuery,
        ...(cycleConditions.length ? { $or: cycleConditions } : {}),
        status: { $in: ["pending", "approved", "reserved", "active"] },
      }, { sort: { submittedAt: -1 } }) : null;
      if (existing) {
        const existingId = existing._id.toString();
        return NextResponse.json({
          error: `A registration for ${childFirstForDupe} was already found for Adventure ${adventureNumber ?? 2}${adventureYear ? ` · ${adventureYear}` : ""}. (${String(existing.status).toUpperCase()}) — continue from its payment page: /register/payment/${existingId}`,
          duplicateRegistrationId: existingId,
          duplicateRegistrationSubmittedAt: existing.submittedAt || null,
          duplicateRegistrationExpired: existing.status === "expired" || Boolean(existing.reservedUntil && new Date(existing.reservedUntil).getTime() <= Date.now()),
          duplicateRegistrationPromoCode: existing.promoCode || null,
        }, { status: 409 });
      }
    }
    // ─────────────────────────────────────────────────────────────────────────

    const rawPromoCode = (promoCode || "").trim();
    const cleanPromoCode = rawPromoCode.replace(/^[“"']+|[”"':]+$/g, "").trim();
    const isScholar =
      cleanPromoCode === "A1JesusLovesMe2026" ||
      rawPromoCode === "A1JesusLovesMe2026" ||
      rawPromoCode === "A1JesusLovesMe2026:”" ||
      rawPromoCode === 'A1JesusLovesMe2026:"';
    const isPriorityReservation = cleanPromoCode.toUpperCase() === "A1RENEWAL2026";
    // Trailblazer-at-Creative-Explorer-pioneer-price promo
    const isTrailblazerCreativePioneer = cleanPromoCode.toUpperCase() === "TRAILBLAZER2CREATIVE";
    // downpaymentStartDate applies ONLY to renewals — never carry it over to new-family registrations.
    const downpaymentStartDate = isRenewal
      ? (data.downpaymentStartDate || (adventureSetting as any)?.downpaymentStartDate)
      : null;
    const isDownpaymentDeferred = isRenewal && Boolean(
      downpaymentStartDate && new Date(downpaymentStartDate).getTime() > Date.now()
    );
    const reservedUntil = isScholar
      ? new Date("2099-12-31T23:59:59+08:00")
      : isDownpaymentDeferred && downpaymentStartDate
      ? new Date(new Date(downpaymentStartDate).getTime() + 7 * 86400000)
      : new Date(Date.now() + 24 * 60 * 60 * 1000);

    // Auto-detect pioneer status if not explicitly passed
    let isPioneer = Boolean(data.isPioneer);
    let customRate = data.customRate ? Number(data.customRate) : undefined;
    // TRAILBLAZER2CREATIVE: force customRate to 4820 (Creative Explorer pioneer price)
    if (isTrailblazerCreativePioneer && !customRate) {
      customRate = 4820;
      isPioneer = true;
    }
    const parentEmailClean = (parentInfo?.email || "").toLowerCase().trim();
    if (!isPioneer && parentEmailClean) {
      const pioneerCheck = await db.collection("pioneer_families").findOne(pioneerEmailQuery(parentEmailClean));
      if (pioneerCheck) {
        isPioneer = true;
      }
    }
    if (isPioneer && !customRate) {
      const pioneerSettingsDoc = await db.collection("settings").findOne({ _key: "pioneer_settings_v1" });
      const activePioneerRate = Number(pioneerSettingsDoc?.pioneerPrices?.[program]) || 0;
      const upcomingPioneerRate = Number(pioneerSettingsDoc?.upcomingPioneerPrices?.[program]) || 0;
      const currentAdventureYear = Number(adventureSetting?.currentAdventureYear)
        || Number(adventureSetting?.adventureStartDate?.slice(0, 4))
        || 2026;
      const isUpcomingAdventureRegistration = isRenewal || Boolean(
        adventureSetting && adventureNumber !== null && (
          Number(adventureYear) > currentAdventureYear ||
          adventureNumber > (Number(adventureSetting.currentAdventure) || 2)
        )
      );
      customRate = (isUpcomingAdventureRegistration ? upcomingPioneerRate : 0)
        || activePioneerRate
        || Number(pioneerSettingsDoc?.pioneerPrice)
        || undefined;
    }

    const isNoUniformProgram = ["ballet", "saturday-playdate", "virtual-session", "virtual-tutorial"].includes(program);

    // Existing students remain returning families when a parent registers with a new email.
    const returningMatch = await findReturningFamilyMatch(db, { childInfo, parentInfo });
    const existingStudent = returningMatch.isReturning;
    const isReturningFamily = Boolean(isPioneer || isRenewal || data.isNewFamily === false || existingStudent || selfDeclaredPreviousAdventure);

    const newRegistration = {
      status: isScholar ? "approved" : "reserved",
      reservedUntil,
      program,
      classTime,
      parentInfo: isRenewal ? { ...parentInfo, isRenewal: true } : parentInfo,
      childInfo,
      emergencyContact: emergencyContact || {},
      paymentMethod: isScholar ? "Scholarship (A1JesusLovesMe2026)" : (paymentMethod || ""),
      paymentType: isScholar ? "full" : (paymentType || "downpayment"),
      amountDue: isScholar ? 0 : (amountDue || 0),
      amountPaid: isScholar ? 0 : (amountPaid || 0),
      processingFee: isManualAdminEntry && Number(processingFee) > 0 ? Number(processingFee) : 0,
      creditBalance: creditBalance || 0,
      referenceNumber: isScholar ? "SCHOLAR-A1JesusLovesMe2026" : (referenceNumber || ""),
      receiptUrl,
      receiptPublicId,
      ...(uploadedReceipts.length > 0
        ? {
            receiptUrls: uploadedReceipts.map((r) => r.url),
            receiptPublicIds: uploadedReceipts.map((r) => r.publicId),
          }
        : {}),
      ...(normalizedReceiptEntries.length > 0 ? { receiptEntries: normalizedReceiptEntries } : {}),
      signatureUrl,
      signaturePublicId,
      photoConsent,
      uniformOrdered: isNoUniformProgram ? false : (uniformOrdered || false),
      lanyardOrdered: isNoUniformProgram ? false : (lanyardOrdered || false),
      welcomeKitOrdered: (isReturningFamily || isNoUniformProgram) ? false : (welcomeKitOrdered || false),
      isNewFamily: !isReturningFamily,
      isPioneer,
      customRate: isScholar ? 0 : (customRate || null),
      downpaymentDeferred: isDownpaymentDeferred,
      downpaymentStartDate: downpaymentStartDate || null,
      notes: isScholar
        ? "Scholar Registration (Promo code: A1JesusLovesMe2026 — 100% tuition sponsored, no payment needed)"
        : isTrailblazerCreativePioneer
        ? "Special Rate (Promo code: TRAILBLAZER2CREATIVE — Trailblazer slot at Creative Explorer Pioneer Price ₱4,820)"
        : isDownpaymentDeferred
        ? `Priority Renewal for Adventure ${adventureNumber ?? 3} (Slot reserved — Downpayment collection starts ${new Date(downpaymentStartDate).toLocaleDateString("en-PH")})`
        : isManualAdminEntry && typeof staffNotes === "string"
        ? staffNotes.trim()
        : "",
      submittedAt: (() => {
        const raw = paidOn || paymentDate || clientSubmittedAt;
        if (!raw) return new Date();
        const d = new Date(typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00+08:00` : raw);
        return Number.isNaN(d.getTime()) ? new Date() : d;
      })(),
      paidOn: (amountPaid > 0)
        ? (() => {
            const raw = paidOn || paymentDate || clientSubmittedAt;
            if (!raw) return new Date();
            const d = new Date(typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00+08:00` : raw);
            return Number.isNaN(d.getTime()) ? new Date() : d;
          })()
        : null,
      ...(adventureNumber !== null ? {
        adventureNumber,
        ...(adventureYear ? { adventureYear } : {}),
        period: adventureYear ? `adventure-${adventureYear}-${adventureNumber}` : `adventure-${adventureNumber}`,
        adventureStartDate,
      } : {}),
      approvedAt: isScholar ? new Date() : null,
      approvedBy: isScholar ? "system (scholar code: A1JesusLovesMe2026)" : null,
      confirmationEmailSent: false,
      leadId: leadId || null,
      promoCode: isScholar ? "A1JesusLovesMe2026" : isPriorityReservation ? "A1RENEWAL2026" : isTrailblazerCreativePioneer ? "TRAILBLAZER2CREATIVE" : null,
      isPromoRegistration: isScholar || isPriorityReservation || isTrailblazerCreativePioneer,
      isScholar,
      selfDeclaredPreviousAdventure: Boolean(selfDeclaredPreviousAdventure || returningMatch.isReturning),
      detectedPreviousAdventure: returningMatch.previousAdventureNumber || null,
      previousProgram: returningMatch.previousProgram || null,
      encodedBy: encodedBy || null,
      manualAdminEntry: isManualAdminEntry,
      manualFormsReceived: isManualAdminEntry ? true : false,
      familyId: encodedFamilyId || null,
    };

    const result = await db.collection("student_registrations").insertOne(newRegistration);

    // NEW — mark the lead as converted. Never block the registration if this fails.
    if (leadId && ObjectId.isValid(leadId)) {
      try {
        await db.collection("leads").updateOne(
          { _id: new ObjectId(leadId) },
          {
            $set: {
              status: "converted",
              registrationId: result.insertedId.toString(),
              program,
              classTime,
              updatedAt: new Date(),
            },
          }
        );
      } catch (err) {
        console.error("[registrations POST] Failed to mark lead as converted:", err);
      }
    }

    // Match against renewal_families list (Task 5: Auto-match email + child's name, or direct encodedFamilyId)
    try {
      const parentEmailClean = (parentInfo?.email || "").toLowerCase().trim();
      const childNameClean = `${childInfo?.firstName || ""} ${childInfo?.lastName || ""}`.trim();
      let familyMatch = null;
      if (encodedFamilyId && ObjectId.isValid(encodedFamilyId)) {
        familyMatch = await db.collection("renewal_families").findOne({ _id: new ObjectId(encodedFamilyId) });
      }
      if (!familyMatch && parentEmailClean && childNameClean) {
        familyMatch = await db.collection("renewal_families").findOne({
          parentEmail: parentEmailClean,
          childName: { $regex: new RegExp(`^${childNameClean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") },
        });
      }

      if (familyMatch) {
        // Determine the registration source: admin quick encode vs renewal form (/renew) vs public register form (/register)
        const registeredViaRenewalForm = Boolean(isRenewal);
        const activityLog = {
          type: isAdminEncoded ? "admin_encoded" : registeredViaRenewalForm ? "self_renewed" : "self_registered",
          subject: isAdminEncoded
            ? `Admin Quick Encoded (Adventure ${adventureNumber ?? "?"})`
            : registeredViaRenewalForm
            ? `Self-submitted via Renewal Form (Adventure ${adventureNumber ?? "?"})`
            : `Self-registered via Public Form (Adventure ${adventureNumber ?? "?"})`,
          sentAt: new Date(),
          sentBy: isAdminEncoded ? "Admin" : "System",
          recipient: (parentInfo?.email || "").toLowerCase().trim(),
        };

        await db.collection("renewal_families").updateOne(
          { _id: familyMatch._id },
          {
            $set: {
              renewalStatus: amountPaid > 0 ? "confirmed" : "reserved",
              registrationId: result.insertedId.toString(),
              targetAdventure: adventureNumber,
              updatedAt: new Date(),
            },
            $push: {
              emailHistory: activityLog as any,
            },
          }
        );
      } else if (!isAdminEncoded && parentEmailClean && childNameClean) {
        // Flag registration as unmatched so admin can review and link
        await db.collection("student_registrations").updateOne(
          { _id: result.insertedId },
          { $set: { unmatchedFamily: true } }
        );
      }
    } catch (familyMatchErr) {
      console.error("[registrations POST] Failed to match renewal family:", familyMatchErr);
    }

    // Send instant confirmation and payment reminder email to returning / reserving families
    if (parentInfo?.email) {
      try {
        // Fetch program configuration & adventure start date
        const storedPrograms: Array<{
          programKey: string;
          currentAdventure: number;
          currentAdventureYear?: number;
          adventureStartDate?: string | null;
          nextAdventureStart: string | null;
          totalSessions?: number | null;
          nextTotalSessions?: number | null;
        }> = renewalSettingsDoc?.programs || [];

        const programKeyMap: Record<string, string> = {
          "curious-explorer": "Discovery Club: Curious Explorer",
          "creative-explorer": "Discovery Club: Creative Explorer",
          "everyday-curious": "Discovery Club: Everyday Explorer",
          "brave-explorer": "Trailblazer: Brave Explorer",
          "ballet": "Ballet",
          "saturday-playdate": "Saturday Playdate",
          "virtual-session": "Virtual Tutorial",
        };

        const readableProgramName = programKeyMap[program] || program;
        const matchedProg = storedPrograms.find((p) =>
          p.programKey.toLowerCase().includes(readableProgramName.toLowerCase()) ||
          readableProgramName.toLowerCase().includes(p.programKey.toLowerCase())
        ) || storedPrograms[0];

        const isAdvProg = !["ballet", "virtual-session"].includes(program);
        const advNum = adventureNumber ?? 2;
        const advLabel = isAdvProg ? `Adventure ${advNum}${adventureYear ? ` · ${adventureYear}` : ""}` : readableProgramName;
        const currentAdvYear = Number(matchedProg?.currentAdventureYear) || Number(matchedProg?.adventureStartDate?.slice(0, 4)) || 2026;
        const isNextAdventure = Boolean(matchedProg && adventureYear && (
          adventureYear > currentAdvYear || adventureYear === currentAdvYear && advNum > (matchedProg.currentAdventure ?? 2)
        ));
        const totalSessionsDisplay = isNextAdventure
          ? (matchedProg?.nextTotalSessions || matchedProg?.totalSessions || (PROGRAM_SLOTS as any)?.[program]?.sessions || null)
          : (matchedProg?.totalSessions || (PROGRAM_SLOTS as any)?.[program]?.sessions || null);
        const targetDate = isNextAdventure
          ? (matchedProg?.nextAdventureStart || matchedProg?.adventureStartDate)
          : (matchedProg?.adventureStartDate || matchedProg?.nextAdventureStart);
        const advStartDateStr = targetDate
          ? new Date(targetDate).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })
          : null;

        const auth = process.env.GMAIL_CLIENT_ID
          ? {
            type: "OAuth2",
            user: "merryexplorerscenter@gmail.com",
            clientId: process.env.GMAIL_CLIENT_ID,
            clientSecret: process.env.GMAIL_CLIENT_SECRET,
            refreshToken: process.env.GMAIL_REFRESH_TOKEN,
          }
          : {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_PASS,
          };

        const transporter = nodemailer.createTransport({
          service: "gmail",
          auth: auth as any,
        });

        const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_BASE_URL || "https://merry-explorers.vercel.app";
        const paymentUrl = `${baseUrl}/register/payment/${result.insertedId.toString()}`;
        const reservationDeadlineText = !isScholar && reservedUntil > new Date()
          ? reservedUntil.toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "long", timeStyle: "short" })
          : null;
        const parentName = parentInfo.name || "Parent / Guardian";
        const childName = childInfo?.firstName || "Explorer";

        const emailSubject = isScholar
          ? `Scholarship Slot Confirmed: ${readableProgramName} for ${childName} 🎓✨`
          : isAdvProg
            ? `Payment Reminder & Slot Confirmation: ${readableProgramName} (${advLabel}) for ${childName} 🌈`
            : program === "ballet"
              ? `Payment Reminder & Slot Confirmation: Ballet (${classTime || "Saturday"}) for ${childName} 🩰`
              : program === "saturday-playdate"
                ? `Payment Reminder & Slot Confirmation: Saturday Playdate for ${childName} 🛝`
                : `Payment Reminder & Slot Confirmation: Virtual Tutorial for ${childName} 💻`;

        await transporter.sendMail({
          from: `"Merry Explorers" <merryexplorerscenter@gmail.com>`,
          to: parentInfo.email,
          subject: emailSubject,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1e293b; line-height: 1.6; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden;">
              <div style="background-color: #002f76; padding: 24px; text-align: center; color: white;">
                <h1 style="margin: 0; font-size: 20px; font-weight: bold;">Merry Explorers Playgroup Learning Center</h1>
                <p style="margin: 4px 0 0; font-size: 13px; color: #ffb800; font-weight: bold;">${isScholar ? "🎓 Scholarship Slot Confirmed" : `Slot Reservation & Payment Confirmation · ${isAdvProg ? advLabel : readableProgramName}`}</p>
              </div>
              <div style="padding: 28px;">
                <p>Dear <strong>${parentName}</strong>,</p>
                <p>${isScholar
              ? `We are delighted to confirm that <strong>${childName}</strong> is registered under our <strong>Scholarship Program</strong>! 100% of the tuition fee is sponsored, and your slot is officially secured.`
              : `Thank you for submitting your registration for <strong>${childName}</strong>! Your slot has been received and is currently held on reservation.`
            }</p>

                <!-- Specific Program & Schedule Details Box -->
                <div style="background-color: #eff6ff; border: 1.5px solid #bfdbfe; border-radius: 14px; padding: 18px 20px; margin: 20px 0;">
                  <p style="margin: 0 0 10px; font-size: 12px; font-weight: 800; color: #1e40af; text-transform: uppercase; letter-spacing: 0.5px;">📋 Confirmed Registration Details</p>
                  <table width="100%" cellpadding="0" cellspacing="0" style="font-size: 13.5px; color: #1e293b;">
                    <tr>
                      <td style="padding: 4px 0; color: #64748b; width: 140px;"><strong>Explorer:</strong></td>
                      <td style="padding: 4px 0; font-weight: bold; color: #002f76;">${childName} ${childInfo?.lastName || ""}</td>
                    </tr>
                    <tr>
                      <td style="padding: 4px 0; color: #64748b;"><strong>Program:</strong></td>
                      <td style="padding: 4px 0; font-weight: bold; color: #002f76;">${readableProgramName}</td>
                    </tr>
                    ${classTime ? `
                    <tr>
                      <td style="padding: 4px 0; color: #64748b;"><strong>Class / Session:</strong></td>
                      <td style="padding: 4px 0; font-weight: bold; color: #002f76;">${classTime}</td>
                    </tr>
                    ` : ""}
                    ${totalSessionsDisplay ? `
                    <tr>
                      <td style="padding: 4px 0; color: #64748b;"><strong>Sessions:</strong></td>
                      <td style="padding: 4px 0; font-weight: bold; color: #002f76;">${totalSessionsDisplay} Sessions</td>
                    </tr>
                    ` : ""}
                    ${isAdvProg ? `
                    <tr>
                      <td style="padding: 4px 0; color: #64748b;"><strong>Adventure Cycle:</strong></td>
                      <td style="padding: 4px 0; font-weight: bold; color: #059669;">${advLabel}</td>
                    </tr>
                    ` : ""}
                    ${advStartDateStr ? `
                    <tr>
                      <td style="padding: 4px 0; color: #64748b;"><strong>${isAdvProg ? "Adventure Starts:" : "Program Starts:"}</strong></td>
                      <td style="padding: 4px 0; font-weight: 800; color: #d97706;">🚀 ${advStartDateStr}</td>
                    </tr>
                    ` : ""}
                  </table>
                </div>

                ${isScholar ? `
                <div style="background-color: #ecfdf5; border: 1.5px solid #a7f3d0; border-radius: 14px; padding: 20px; text-align: center; margin: 24px 0;">
                  <p style="margin: 0; font-size: 16px; color: #065f46; font-weight: bold;">🎓 Full Scholarship Confirmed!</p>
                  <p style="margin: 8px 0 16px; font-size: 13.5px; color: #047857;">Your child's slot is 100% sponsored. No payment is needed.</p>
                  <a href="${baseUrl}/parent/dashboard" style="background-color: #059669; color: white; padding: 13px 28px; text-decoration: none; border-radius: 12px; font-weight: bold; display: inline-block;">
                    Go to Parent Dashboard →
                  </a>
                </div>
                ` : `
                <div style="background-color: #eff6ff; border: 1.5px solid #bfdbfe; border-radius: 14px; padding: 20px; text-align: center; margin: 24px 0;">
                  <p style="margin: 0; font-size: 14px; color: #1e40af; font-weight: bold;">Ready to complete your payment?</p>
                  <p style="margin: 8px 0 16px; font-size: 13px; color: #3b82f6;">Click the button below to upload your payment receipt and confirm your child's slot:</p>
                  <a href="${paymentUrl}" style="background-color: #0033a0; color: white; padding: 13px 28px; text-decoration: none; border-radius: 12px; font-weight: bold; display: inline-block;">
                    Proceed to Payment Page →
                  </a>
                </div>
                `}

                ${isAdvProg ? `
                <div style="background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 12px; padding: 16px; margin: 20px 0; font-size: 13px; color: #92400e;">
                  <p style="margin: 0 0 6px; font-weight: bold;">⚠️ RETURNING FAMILY BALANCE REMINDER:</p>
                  <p style="margin: 0 0 8px;">Please ensure any outstanding account balance from previous cycles (Adventure 1) has been settled.</p>
                  <p style="margin: 0; font-style: italic;">
                    "In the event that a family has an unsettled Adventure 1 balance, any payment submitted for ${advLabel} will be credited toward that previous balance first."
                  </p>
                </div>
                ` : program === "ballet" ? `
                <div style="background-color: #fdf2f8; border: 1.5px solid #fbcfe8; border-radius: 12px; padding: 16px; margin: 20px 0; font-size: 13px; color: #831843;">
                  <p style="margin: 0 0 6px; font-weight: bold; font-size: 14px;">🩰 ${BALLET.recital.title.toUpperCase()}</p>
                  <p style="margin: 0 0 8px; font-weight: 600;">${BALLET.recital.note}</p>
                  <div style="background-color: white; border: 1px solid #fbcfe8; border-radius: 10px; padding: 12px; margin: 10px 0;">
                    <p style="margin: 0 0 4px; font-weight: bold; color: #be185d;">Recital Kit · ${BALLET.recital.kitPrice}</p>
                    <p style="margin: 0 0 6px; font-size: 12.5px; color: #475569;">${BALLET.recital.kitDetails}</p>
                    <p style="margin: 0; font-size: 12.5px; color: #1e293b;">${BALLET.recital.kitDetails.replace(/^Includes\s*/i, "")}</p>
                  </div>
                  <ul style="margin: 8px 0 0; padding-left: 20px; font-size: 12.5px; color: #475569;">
                    <li>${BALLET.rate.downpaymentNote}</li>
                    <li>${(PROGRAM_SLOTS as any).ballet.notes[3]}</li>
                    <li>${(PROGRAM_SLOTS as any).ballet.notes[4]}</li>
                  </ul>
                </div>
                ` : program === "virtual-session" ? `
                <div style="background-color: #f5f3ff; border: 1.5px solid #ddd6fe; border-radius: 12px; padding: 16px; margin: 20px 0; font-size: 13px; color: #5b21b6;">
                  <p style="margin: 0 0 6px; font-weight: bold;">💻 VIRTUAL TUTORIAL INFORMATION:</p>
                  <p style="margin: 0;">Online classroom links and schedules will be coordinated directly with your teacher prior to your first class.</p>
                </div>
                ` : `
                <div style="background-color: #f0f9ff; border: 1.5px solid #bae6fd; border-radius: 12px; padding: 16px; margin: 20px 0; font-size: 13px; color: #0369a1;">
                  <p style="margin: 0 0 6px; font-weight: bold;">🛝 SATURDAY PLAYDATE REMINDERS:</p>
                  <p style="margin: 0;">Please wear comfortable play clothes and socks. A parent or guardian is welcome to accompany little explorers!</p>
                </div>
                `}

                ${reservationDeadlineText ? `<div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; margin-top: 20px; font-size: 12.5px; color: #475569;">
                  <p style="margin: 0 0 4px; font-weight: bold;">⏰ Deadline Reminder:</p>
                  <p style="margin: 0;">Your reservation is held until <strong>${reservationDeadlineText}</strong>.</p>
                </div>` : ""}

                <p style="font-size: 13px; color: #64748b; margin-top: 24px;">
                  Need help? Feel free to approach Teacher Angel onsite, or reply directly to this email.
                </p>
                
                <p style="margin-top: 24px; font-size: 14px; color: #002f76; font-weight: bold;">
                  Warm regards,<br />
                  The Merry Explorers Team 💛
                </p>
              </div>
            </div>
          `,
        });
      } catch (emailErr) {
        console.error("[registrations POST] Failed to send instant payment reminder email:", emailErr);
      }
    }

    if (isScholar && adventureNumber === 3) {
      await syncAdventure3ComplimentaryPasses(db, "Scholar Auto-Approval", {
        autoEmail: true,
        appOrigin: getPublicAppOrigin(request.url),
      }).catch((err) => console.warn("[registrations POST] Failed to issue Adv 3 complimentary passes:", err));
    }

    return NextResponse.json({ success: true, data: { id: result.insertedId.toString(), isScholar } });
  } catch (error: any) {
    console.error("[registrations POST]", error);
    return NextResponse.json({ error: error.message || "Registration failed" }, { status: 500 });
  }
}
