import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth-guard";
import { getUpcomingAdventureNumber, getUpcomingAdventureYear, getCurrentAdventureYear } from "@/lib/adventure-cycle";

export const dynamic = "force-dynamic";

// GET /api/renewals/families
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const period = searchParams.get("period");
    const status = searchParams.get("status");
    const search = searchParams.get("search");

    const { db } = await connectToDatabase();

    const query: Record<string, any> = {};
    if (status && status !== "all") {
      query.renewalStatus = status;
    }
    // General families contact list is persistent across renewal cycles
    // (A family is a master contact record, not locked to only one period)
    if (period && period !== "all" && period !== "all-periods") {
      query.$or = [
        { renewalPeriod: period },
        { lastRenewalPeriod: period },
        { renewalPeriod: { $exists: false } },
        { renewalPeriod: null },
        { _id: { $exists: true } }, // Keep families available across cycles
      ];
    }
    if (search) {
      const reg = new RegExp(search.trim(), "i");
      query.$or = [
        { parentName: reg },
        { parentEmail: reg },
        { childName: reg },
        { phone: reg },
        { notes: reg },
      ];
    }

    // Exclude testing accounts from families list
    const TESTING_EMAILS = ["iangelovalmores@gmail.com", "ian.valmores@gmail.com"];
    const TESTING_NAMES = ["ian angelo valmores"];

    const allFamilies = await db
      .collection("renewal_families")
      .find(query)
      .sort({ createdAt: -1 })
      .toArray();

    const families = allFamilies.filter((f) => {
      const emailLower = (f.parentEmail || "").toLowerCase().trim();
      const nameLower = (f.parentName || "").toLowerCase().trim();
      return (
        !TESTING_EMAILS.includes(emailLower) &&
        !TESTING_NAMES.some((n) => nameLower.includes(n))
      );
    });

    // Resolve target adventure from requested period
    const selectedPeriodDoc = period && period !== "all" && period !== "all-periods"
      ? await db.collection("renewal_periods").findOne({ slug: period })
      : await db.collection("renewal_periods").findOne({ isActive: true }) || await db.collection("renewal_periods").findOne({ isDefault: true });

    // Cutoff: only show email history entries sent after this period was created.
    // Emails before this date are from a previous adventure cycle and should be hidden.
    const periodStartCutoff: Date = selectedPeriodDoc?.createdAt
      ? new Date(selectedPeriodDoc.createdAt)
      : new Date(0);

    const legacyAdventureMatch = period ? period.match(/^adventure-(\d+)-renewal$/i) : null;
    const targetAdventure =
      Number(selectedPeriodDoc?.targetAdventure) ||
      Number((String(selectedPeriodDoc?.targetProgram || "").match(/adventure\s*(\d+)/i) || [])[1]) ||
      (legacyAdventureMatch ? Number(legacyAdventureMatch[1]) + 1 : 2);
    const renewalSettingsDoc = await db.collection("settings").findOne({ _key: "renewal_settings_v2" });
    const adventureSettings = renewalSettingsDoc?.programs || [];
    const nextCycleNumber = getUpcomingAdventureNumber("Discovery Club: Curious Explorer", adventureSettings);
    const nextCycleYear = getUpcomingAdventureYear("Discovery Club: Curious Explorer", adventureSettings);
    const targetAdventureYear = Number(selectedPeriodDoc?.targetAdventureYear || selectedPeriodDoc?.adventureYear) ||
      Number((String(period || "").match(/(?:adventure|renewal)[-_ ]?(\d{4})/i) || [])[1]) ||
      (targetAdventure === nextCycleNumber ? nextCycleYear : getCurrentAdventureYear("Discovery Club: Curious Explorer", adventureSettings));
    // Adventure numbers restart each calendar year. The first target Adventure
    // of a new year renews the previous year's Adventure 3 families.
    const prevAdventure = targetAdventure > 1 ? targetAdventure - 1 : 3;
    const prevAdventureYear = targetAdventure > 1 ? targetAdventureYear : targetAdventureYear - 1;

    const PROGRAM_DISPLAY_MAP: Record<string, string> = {
      "curious-explorer": "Curious Explorer",
      "creative-explorer": "Creative Explorer",
      "everyday-curious": "Everyday Explorer",
      "brave-explorer": "Brave Explorer",
      "ballet": "Ballet",
      "saturday-playdate": "Saturday Playdate",
      "virtual-session": "Virtual Tutorial",
    };

    // Load pioneer families, registrations targeting current cycle, and all historical approved registrations
    const targetAdvPattern = new RegExp(`^adventure[-_ ]?(?:${targetAdventureYear}[-_ ]?)?${targetAdventure}$`, "i");
    const legacyTargetYear = {
      adventureYear: { $exists: false },
      adventureStartDate: { $gte: `${targetAdventureYear}-01-01`, $lt: `${targetAdventureYear + 1}-01-01` },
    };
    const [pioneerDocs, targetRegistrations, allApprovedRegistrations] = await Promise.all([
      db.collection("pioneer_families").find({}).toArray(),
      db.collection("student_registrations").find({
        status: { $in: ["approved", "active", "reserved"] },
        $or: [
          { adventureNumber: targetAdventure, adventureYear: targetAdventureYear },
          { adventureNumber: targetAdventure, ...legacyTargetYear },
          { period: targetAdventure, ...legacyTargetYear },
          { period: targetAdvPattern, $or: [{ adventureYear: targetAdventureYear }, legacyTargetYear] },
          ...(period && period !== "all" ? [{ renewalPeriod: period }] : []),
        ],
      }).toArray(),
      db.collection("student_registrations").find({
        status: { $in: ["approved", "active"] },
      }).sort({ submittedAt: 1 }).toArray(),
    ]);

    const pioneerEmails = new Set(pioneerDocs.flatMap((p) => [p.email, p.email2].map((email) => (email || "").toLowerCase().trim()).filter(Boolean)));
    const pioneerChildFirsts = new Set(
      pioneerDocs
        .map((p) => (p.childName || "").toLowerCase().trim().split(/\s+/)[0])
        .filter(Boolean)
    );

    const emailToPioneerMap = new Map<string, any>();
    for (const p of pioneerDocs) {
      if (p.email) emailToPioneerMap.set(p.email.toLowerCase().trim(), p);
      if (p.email2) emailToPioneerMap.set(p.email2.toLowerCase().trim(), p);
    }

    const previousAdventureRegistrations = allApprovedRegistrations.filter((r: any) => {
      const regPeriodStr = String(r.period || "");
      const periodMatch = regPeriodStr.match(/adventure\s*[-_]?(?:(\d{4})[-_])?(\d+)/i);
      const regAdvNum = Number(r.adventureNumber) || (periodMatch ? Number(periodMatch[2]) : null);
      const regAdvYear = Number(r.adventureYear) ||
        (periodMatch?.[1] ? Number(periodMatch[1]) : null) ||
        Number(String(r.adventureStartDate || "").slice(0, 4)) ||
        Number(r.submittedAt ? new Date(r.submittedAt).getFullYear() : null);
      return regAdvNum === prevAdventure && regAdvYear === prevAdventureYear;
    });

    const familyMatchesRegistration = (f: any, r: any) => {
      const familyEmail = (f.parentEmail || "").toLowerCase().trim();
      const familySecondaryEmail = (f.secondaryEmail || "").toLowerCase().trim();
      const regEmail = (r.parentInfo?.email || "").toLowerCase().trim();
      const familyNameParts = (f.childName || "").toLowerCase().trim().split(/\s+/).filter(Boolean);
      const familyFirst = familyNameParts[0] || "";
      const familyLast = familyNameParts[familyNameParts.length - 1] || "";
      const registrationFirst = (r.childInfo?.firstName || "").toLowerCase().trim().split(/\s+/)[0] || "";
      const registrationLast = (r.childInfo?.lastName || "").toLowerCase().trim();
      const nameMatches = Boolean(familyFirst && registrationFirst && familyFirst === registrationFirst && (!familyLast || !registrationLast || familyLast === registrationLast));
      const registrationIdMatches = f.registrationId && (r._id?.toString() === f.registrationId || r._id?.equals?.(f.registrationId));
      return Boolean(registrationIdMatches || (regEmail && (regEmail === familyEmail || regEmail === familySecondaryEmail) && nameMatches));
    };

    // Keep this cycle's outreach list focused on families who actually have an
    // approved/active registration in the Adventure immediately before it.
    const eligibleFamilies = families.filter((f) =>
      previousAdventureRegistrations.some((r: any) => familyMatchesRegistration(f, r))
    );

    const mappedFamilies = eligibleFamilies.map((f) => {
      const emailLower = (f.parentEmail || "").toLowerCase().trim();
      const secondaryLower = (f.secondaryEmail || "").toLowerCase().trim();
      const childFirst = (f.childName || "").toLowerCase().trim().split(/\s+/)[0];
      const childLast = (f.childName || "").toLowerCase().trim().split(/\s+/).slice(-1)[0];
      const pioneer = emailToPioneerMap.get(emailLower) || (secondaryLower ? emailToPioneerMap.get(secondaryLower) : null);
      const isPioneer = Boolean(
        f.isPioneer ||
        pioneerEmails.has(emailLower) ||
        (secondaryLower && pioneerEmails.has(secondaryLower)) ||
        (childFirst && pioneerChildFirsts.has(childFirst))
      );

        // Helper to test if a registration matches this family
        const isRegMatch = (r: any) => {
          if (f.registrationId && (r._id?.toString() === f.registrationId || (r._id?.equals && r._id.equals(f.registrationId)))) {
            return true;
          }
          const regEmail = (r.parentInfo?.email || "").toLowerCase().trim();
          const rFirst = (r.childInfo?.firstName || "").toLowerCase().trim().split(/\s+/)[0];
          const rLast = (r.childInfo?.lastName || "").toLowerCase().trim();

          const emailMatches =
            regEmail === emailLower ||
            (secondaryLower && regEmail === secondaryLower) ||
            (pioneer && (regEmail === pioneer.email?.toLowerCase().trim() || regEmail === pioneer.email2?.toLowerCase().trim()));

          const nameMatches = Boolean(rFirst && childFirst && rFirst === childFirst && (!rLast || !childLast || rLast === childLast));
          return emailMatches && nameMatches;
        };

        // 1. Build comprehensive past adventure history from confirmed registrations
        const historyAdventures: Array<{ adventure: string; program: string; classTime?: string; status?: string }> = Array.isArray(f.adventures)
          ? [...f.adventures]
          : [];

        for (const reg of allApprovedRegistrations) {
          if (!isRegMatch(reg)) continue;

          // Determine adventure number of this registration
          const regPeriodStr = String(reg.period || "");
          const periodMatch = regPeriodStr.match(/adventure\s*[-_]?(?:(\d{4})[-_])?(\d+)/i);
          const regAdvNum = Number(reg.adventureNumber) || (periodMatch ? Number(periodMatch[2]) : null);
          const regAdvYear = Number(reg.adventureYear) ||
            (periodMatch?.[1] ? Number(periodMatch[1]) : null) ||
            Number(String(reg.adventureStartDate || "").slice(0, 4)) ||
            Number(reg.submittedAt ? new Date(reg.submittedAt).getFullYear() : null);
          const beforeTarget = regAdvYear
            ? regAdvYear < targetAdventureYear || (regAdvYear === targetAdventureYear && Number(regAdvNum) < targetAdventure)
            : Number(regAdvNum) < targetAdventure;

          if (regAdvNum && beforeTarget) {
            const advLabel = `Adventure ${regAdvNum}${regAdvYear ? ` · ${regAdvYear}` : ""}`;
            const progDisplayName = PROGRAM_DISPLAY_MAP[reg.program] || reg.program || "Explorer";
            const alreadyInHistory = historyAdventures.some((h) => {
              const existingNumber = Number((h.adventure.match(/\d+/) || [])[0]);
              const existingYear = Number((h.adventure.match(/(?:·|\s)(\d{4})/) || [])[1]);
              return existingNumber === regAdvNum && (!regAdvYear || !existingYear || existingYear === regAdvYear);
            });
            if (!alreadyInHistory) {
              historyAdventures.push({
                adventure: advLabel,
                program: progDisplayName,
                classTime: reg.classTime || "",
                status: "approved",
              });
            }
          }
        }

        // Sort history by adventure number ascending
        historyAdventures.sort((a, b) => {
          const numA = Number((a.adventure.match(/\d+/) || [])[0]) || 0;
          const numB = Number((b.adventure.match(/\d+/) || [])[0]) || 0;
          return numA - numB;
        });

        // 2. Check if a submitted/confirmed registration exists for the TARGET adventure
        const matchedTargetReg = targetRegistrations.find(isRegMatch);

        let effectiveStatus: "not_yet_submitted" | "reserved" | "confirmed" | "released" = "not_yet_submitted";
        let linkedRegistrationId: string | null = null;

        if (matchedTargetReg) {
          linkedRegistrationId = matchedTargetReg._id.toString();
          effectiveStatus = (matchedTargetReg.status === "approved" || Number(matchedTargetReg.amountPaid) > 0)
            ? "confirmed"
            : "reserved";
        } else if (f.renewalPeriod === period && f.renewalStatus) {
          effectiveStatus = f.renewalStatus;
          linkedRegistrationId = f.registrationId || null;
        }

        // Filter email history to this renewal cycle only (entries sent after periodStartCutoff).
        // This prevents Adventure 2 promo-code emails from leaking into Adventure 3's view.
        const cycleEmailHistory = Array.isArray(f.emailHistory)
          ? f.emailHistory.filter((e: any) => {
              const sentAt = e.sentAt ? new Date(e.sentAt) : null;
              return sentAt && sentAt >= periodStartCutoff;
            })
          : [];

        // Derive last email fields from cycle-scoped history
        const lastCycleEmail = cycleEmailHistory.length > 0
          ? cycleEmailHistory[cycleEmailHistory.length - 1]
          : null;

        // Map internal email type to human-readable label
        const EMAIL_TYPE_LABELS: Record<string, string> = {
          payment_reminder: "Payment Reminder Sent",
          release_notice: "Release Notice Sent",
          renewal_invite: "Renewal Invite Sent",
          confirmation: "Confirmation Sent",
          custom: "Custom Email Sent",
          self_renewed: "Self-submitted (Renewal Form)",
          self_registered: "Self-registered (Public Form)",
          admin_encoded: "Admin Encoded (Renewal)",
        };
        const derivedLastEmailSent = lastCycleEmail
          ? (EMAIL_TYPE_LABELS[lastCycleEmail.type] || lastCycleEmail.subject || "Email Sent")
          : null;
        const derivedLastEmailDate = lastCycleEmail?.sentAt || null;
        const derivedLastEmailType = lastCycleEmail?.type || null;

        const matchingRegs = allApprovedRegistrations.filter((r) => isRegMatch(r) || (f.registrationId && r._id?.toString() === f.registrationId));
        const latestReg = matchingRegs[matchingRegs.length - 1];

        const cleanPhone = (val?: string) => {
          if (!val) return "";
          const t = String(val).trim();
          if (/^(n\/?a|none|null|undefined|-)$/i.test(t)) return "";
          return t;
        };

        const resolvedPhone =
          cleanPhone(f.phone) ||
          cleanPhone(latestReg?.parentInfo?.phone) ||
          cleanPhone(latestReg?.emergencyContact?.phone) ||
          cleanPhone(f.emergencyPhone) ||
          f.phone ||
          "";

        const resolvedNickname =
          latestReg?.childInfo?.nickname ||
          f.childNickname ||
          f.nickname ||
          null;

        const lastAdv = historyAdventures[historyAdventures.length - 1];
        const derivedClassTime =
          f.previousClassTime ||
          f.classTime ||
          f.targetSession ||
          latestReg?.classTime ||
          lastAdv?.classTime ||
          null;
        const derivedProgram =
          f.renewingTo ||
          f.previousProgram ||
          latestReg?.program ||
          lastAdv?.program ||
          null;

        return {
          ...f,
          _id: f._id.toString(),
          phone: resolvedPhone,
          childNickname: resolvedNickname,
          adventures: historyAdventures,
          registrationId: linkedRegistrationId,
          renewalStatus: effectiveStatus,
          isPioneer,
          previousClassTime: derivedClassTime,
          previousProgram: derivedProgram,
          // Override with cycle-scoped email data so old adventure emails don't bleed through
          emailHistory: cycleEmailHistory,
          lastEmailSent: derivedLastEmailSent,
          lastEmailDate: derivedLastEmailDate,
          lastEmailType: derivedLastEmailType,
        };
      });

    // ── Synthetic entries: approved prev-adventure students with no renewal_families record ──
    // These are students who registered directly (not via renewal flow) so they never got a
    // renewal_families doc. Build a minimal synthetic entry so they appear in Quick Encode.
    const prevAdventureApproved = previousAdventureRegistrations;

    // Build a set of identity keys already covered by mappedFamilies
    const coveredKeys = new Set<string>();
    for (const f of eligibleFamilies) {
      const email = (f.parentEmail || "").toLowerCase().trim();
      const child = (f.childName || "").toLowerCase().trim();
      if (email) coveredKeys.add(`email:${email}`);
      if (child) coveredKeys.add(`child:${child}`);
    }

    const syntheticFamilies: any[] = [];
    for (const r of prevAdventureApproved) {
      const regEmail = (r.parentInfo?.email || "").toLowerCase().trim();
      const firstName = (r.childInfo?.firstName || "").trim();
      const lastName = (r.childInfo?.lastName || "").trim();
      const childFull = `${firstName} ${lastName}`.trim().toLowerCase();
      const childKey = `child:${childFull}`;
      const emailKey = regEmail ? `email:${regEmail}` : null;

      // Skip if already covered by an existing renewal_families record
      if (coveredKeys.has(childKey) || (emailKey && coveredKeys.has(emailKey))) continue;

      // Skip testing accounts
      const TESTING_EMAILS_SET = new Set(["iangelovalmores@gmail.com", "ian.valmores@gmail.com"]);
      if (regEmail && TESTING_EMAILS_SET.has(regEmail)) continue;

      // Mark as covered so we don't double-add if matched by both email and child name
      if (emailKey) coveredKeys.add(emailKey);
      coveredKeys.add(childKey);

      const parentNameRaw = (r.parentInfo?.name || "").trim();
      const childDisplayName = `${firstName} ${lastName}`.trim();
      const progDisplay = PROGRAM_DISPLAY_MAP[r.program] || r.program || "Explorer";

      // Check if this student already has a confirmed target-adventure registration
      const alreadyRegisteredForTarget = targetRegistrations.some((tr: any) => {
        const trEmail = (tr.parentInfo?.email || "").toLowerCase().trim();
        const trFirst = (tr.childInfo?.firstName || "").toLowerCase().trim().split(/\s+/)[0];
        const rFirst = firstName.toLowerCase().split(/\s+/)[0];
        return (regEmail && trEmail === regEmail && trFirst === rFirst);
      });

      const resolvedPhone =
        (r.parentInfo?.phone || "").trim() ||
        (r.emergencyContact?.phone || "").trim() || "";

      const isPioneerSyn = Boolean(regEmail && pioneerEmails.has(regEmail));

      syntheticFamilies.push({
        _id: `synthetic-${r._id.toString()}`,
        isSynthetic: true,
        parentName: parentNameRaw,
        parentEmail: regEmail,
        phone: resolvedPhone,
        childName: childDisplayName,
        childNickname: r.childInfo?.nickname || null,
        isPioneer: isPioneerSyn,
        previousProgram: progDisplay,
        previousClassTime: r.classTime || null,
        renewingTo: null,
        adventures: [{ adventure: `Adventure ${prevAdventure} · ${prevAdventureYear}`, program: progDisplay, classTime: r.classTime || "", status: "approved" }],
        renewalStatus: alreadyRegisteredForTarget ? "confirmed" : "not_yet_submitted",
        registrationId: alreadyRegisteredForTarget
          ? (targetRegistrations.find((tr: any) => {
              const trEmail = (tr.parentInfo?.email || "").toLowerCase().trim();
              const trFirst = (tr.childInfo?.firstName || "").toLowerCase().trim().split(/\s+/)[0];
              const rFirst = firstName.toLowerCase().split(/\s+/)[0];
              return (regEmail && trEmail === regEmail && trFirst === rFirst);
            })?._id?.toString() || null)
          : null,
        emailHistory: [],
        lastEmailSent: null,
        lastEmailDate: null,
        lastEmailType: null,
        notes: "",
        renewalPeriod: null,
        createdAt: r.submittedAt || null,
        updatedAt: r.submittedAt || null,
      });
    }

    const allFamiliesResult = [...mappedFamilies, ...syntheticFamilies];

    return NextResponse.json({
      success: true,
      targetAdventure,
      prevAdventure,
      data: allFamiliesResult,
      families: allFamiliesResult,
    });
  } catch (error: any) {
    console.error("[renewal_families GET]", error);
    return NextResponse.json({ error: error.message || "Failed to fetch families" }, { status: 500 });
  }
}

// POST /api/renewals/families - Create single or bulk import
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  try {
    const body = await request.json();
    const { db } = await connectToDatabase();

    // Case 1: Bulk import array
    if (Array.isArray(body.families)) {
      const inputList = body.families;
      const results = {
        inserted: 0,
        duplicates: [] as string[],
        errors: [] as string[],
      };

      for (const item of inputList) {
        const parentEmail = (item.parentEmail || "").trim().toLowerCase();
        const childName = (item.childName || "").trim();
        const parentName = (item.parentName || "").trim();
        const phone = (item.phone || item.phoneNumber || "").trim();
        const previousProgram = (item.previousProgram || "Adventure 1").trim();
        const renewingTo = (item.renewingTo || "Adventure 2").trim();
        const notes = (item.notes || "").trim();

        if (!parentEmail || !childName) {
          results.errors.push(`Missing email or child name for entry: ${parentName || "Unknown"}`);
          continue;
        }

        // Email validation
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parentEmail)) {
          results.errors.push(`Invalid email format: ${parentEmail}`);
          continue;
        }

        // Duplicate check: same email + same child name
        const existing = await db.collection("renewal_families").findOne({
          parentEmail: parentEmail,
          childName: { $regex: new RegExp(`^${childName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") },
        });

        if (existing) {
          results.duplicates.push(`${parentEmail} (${childName})`);
          continue;
        }

        await db.collection("renewal_families").insertOne({
          parentName,
          parentEmail,
          phone,
          childName,
          previousProgram,
          renewingTo,
          renewalStatus: item.renewalStatus || "not_yet_submitted", // not_yet_submitted, reserved, confirmed, released
          lastEmailSent: null,
          lastEmailDate: null,
          emailHistory: [],
          notes,
          renewalPeriod: item.renewalPeriod || "adventure-1-renewal",
          registrationId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        results.inserted++;
      }

      return NextResponse.json({ success: true, data: results });
    }

    // Case 2: Single family entry
    const {
      parentName,
      parentEmail,
      phone,
      childName,
      previousProgram,
      renewingTo,
      renewalStatus,
      notes,
      renewalPeriod,
    } = body;

    const cleanEmail = (parentEmail || "").trim().toLowerCase();
    const cleanChild = (childName || "").trim();

    if (!cleanEmail || !cleanChild) {
      return NextResponse.json({ error: "Parent email and child's name are required." }, { status: 400 });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }

    // Duplicate check
    const existing = await db.collection("renewal_families").findOne({
      parentEmail: cleanEmail,
      childName: { $regex: new RegExp(`^${cleanChild.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") },
    });

    if (existing) {
      return NextResponse.json(
        { error: `A record for ${cleanEmail} with child ${cleanChild} already exists.` },
        { status: 409 }
      );
    }

    const isPioneer = Boolean(body.isPioneer);

    const newFamily = {
      parentName: (parentName || "").trim(),
      parentEmail: cleanEmail,
      phone: (phone || "").trim(),
      childName: cleanChild,
      previousProgram: (previousProgram || "Adventure 1").trim(),
      renewingTo: (renewingTo || "Adventure 2").trim(),
      renewalStatus: renewalStatus || "not_yet_submitted",
      isPioneer,
      lastEmailSent: null,
      lastEmailDate: null,
      emailHistory: [],
      notes: (notes || "").trim(),
      renewalPeriod: renewalPeriod || "adventure-1-renewal",
      registrationId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const res = await db.collection("renewal_families").insertOne(newFamily);

    if (isPioneer) {
      await db.collection("pioneer_families").updateOne(
        { email: cleanEmail },
        {
          $set: {
            parentName: (parentName || "").trim(),
            childName: cleanChild,
            email: cleanEmail,
            updatedAt: new Date().toISOString(),
          },
          $setOnInsert: {
            createdAt: new Date().toISOString(),
          },
        },
        { upsert: true }
      );
    }

    return NextResponse.json({
      success: true,
      data: { ...newFamily, _id: res.insertedId.toString() },
    });
  } catch (error: any) {
    console.error("[renewal_families POST]", error);
    return NextResponse.json({ error: error.message || "Failed to add family" }, { status: 500 });
  }
}
