// app/api/registrations/[id]/balance-payment/route.ts
// Admin-only: records a payment against the REMAINING BALANCE of an already-approved registration.
// (The existing /payment route only accepts the first payment, and /approve must not run again.)
import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { v2 as cloudinary } from "cloudinary";
import { connectToDatabase } from "@/lib/mongodb";
import { requireInternalAuth } from "@/lib/auth-guard";
import { calcRegistrationTerms, FALLBACK_PIONEER_RATES, getManilaTodayIso, getRegistrationAdventureStart, getStudentSessionInfo, isRegistrationVerified } from "@/lib/payment-terms";
import { getHolidaySkipSet } from "@/lib/get-holiday-skip-set";
import { allocateBalancePayment } from "@/lib/balance-payment";
import { pioneerEmailQuery } from "@/lib/pioneer-families";
import { hasDuplicatePaymentReference } from "@/lib/payment-reference";

export const dynamic = "force-dynamic";

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
});

const METHODS = ["gcash", "bpi", "mari-bank"];
const SETTLEABLE_STATUSES = ["approved", "active"];
const MAX_RECEIPT_CHARS = 3_800_000; // combined base64 text for up to 4 compressed receipts

const r2 = (n: number) => Math.round(n * 100) / 100;
const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function statusMessage(status: string): string {
    switch (status) {
        case "reserved":
            return "This registration has no payment yet. Encode it as a first payment instead.";
        case "pending":
            return "The first payment of this registration is still waiting to be verified. Verify it first, then encode the balance payment.";
        case "rejected":
            return "This registration's payment was rejected. Fix that first.";
        case "expired":
            return "This slot reservation has expired.";
        default:
            return `A balance payment can't be recorded while the registration status is "${status}".`;
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    const deny = await requireInternalAuth(request);
    if (deny) return deny;

    const { id } = await params;
    if (!id || !ObjectId.isValid(id)) {
        return NextResponse.json({ error: "Invalid registration ID" }, { status: 400 });
    }

    const uploadedPublicIds: string[] = [];

    try {
        const body = await request.json();
        const {
            paymentMethod,
            receiptBase64,
            receiptBase64List,
            referenceNumber,
            amountPaid,
            paidOn,
            adminNote,
            waiveInterest,
            expectedTotalPayable,
            expectedBalance,
            expectedInterest,
            expectedPaidVerified,
            familyPaymentId,
            interestOverrideAmount,
            interestBeforeOverride,
            interestOverrideReason,
            actorUid,
            actorName,
        } = body;

        // ── basic validation ──
        const amount = r2(Number(amountPaid));
        const reference = String(referenceNumber ?? "").trim();
        const paidOnDate = paidOn ? new Date(paidOn) : null;
        const receiptInputs = Array.isArray(receiptBase64List)
            ? receiptBase64List.filter((value: unknown): value is string => typeof value === "string" && value.trim().length > 0)
            : typeof receiptBase64 === "string" && receiptBase64.trim() ? [receiptBase64] : [];

        if (!METHODS.includes(paymentMethod)) {
            return NextResponse.json({ error: "Invalid payment method." }, { status: 400 });
        }
        if (!Number.isFinite(amount) || amount <= 0) {
            return NextResponse.json({ error: "Amount paid must be more than ₱0." }, { status: 400 });
        }
        if (!reference) {
            return NextResponse.json({ error: "Reference number is required." }, { status: 400 });
        }
        if (!receiptInputs.length || receiptInputs.length > 4 || receiptInputs.some((value) => !/^data:(image\/|application\/pdf)/.test(value))) {
            return NextResponse.json({ error: "A receipt image or PDF is required." }, { status: 400 });
        }
        if (receiptInputs.reduce((sum, value) => sum + value.length, 0) > MAX_RECEIPT_CHARS) {
            return NextResponse.json({ error: "The combined receipt files are too large. Upload fewer or smaller files." }, { status: 413 });
        }
        if (!paidOnDate || isNaN(paidOnDate.getTime())) {
            return NextResponse.json({ error: "A valid date paid is required." }, { status: 400 });
        }
        if (paidOnDate.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
            return NextResponse.json({ error: "The date paid can't be in the future." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const regs = db.collection("student_registrations");

        const reg = await regs.findOne({ _id: new ObjectId(id) });
        if (!reg) {
            return NextResponse.json({ error: "Registration not found" }, { status: 404 });
        }
        if (typeof familyPaymentId === "string" && familyPaymentId && (reg.balancePayments || []).some((payment: any) => payment?.familyPaymentId === familyPaymentId)) {
            return NextResponse.json({ error: "This registration allocation was already saved for the family transfer." }, { status: 409 });
        }
        if (!SETTLEABLE_STATUSES.includes(reg.status)) {
            return NextResponse.json({ error: statusMessage(String(reg.status)) }, { status: 409 });
        }
        if ((reg.balancePayments || []).some((payment: any) => payment?.verified !== true && payment?.rejected !== true)) {
            return NextResponse.json(
                { error: "A parent balance payment is waiting for review. Review it before encoding another payment." },
                { status: 409 }
            );
        }

        // Reject a reused reference across all Adventures and payment types before uploading the receipt.
        if (await hasDuplicatePaymentReference(db, reference, undefined, typeof familyPaymentId === "string" ? familyPaymentId : undefined)) {
            return NextResponse.json(
                { error: "This reference number has already been used for another payment. Please check the receipt and enter the correct one." },
                { status: 409 }
            );
        }

        // ── compute the balance on the server with the SAME rules as the UI ──
        // Always cross-check pioneer status from the DB so families added to the pioneer
        // list after their initial registration still get the correct discounted rate.
        const parentEmail = String(reg.parentInfo?.email || "").trim().toLowerCase();
        const escapedEmail = parentEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const [parentAcc, pioneerFamily, pioneerSettings, renewalSettings] = await Promise.all([
            parentEmail
                ? db.collection("accounts").findOne({ email: { $regex: `^${escapedEmail}$`, $options: "i" } })
                : Promise.resolve(null),
            parentEmail
                ? db.collection("pioneer_families").findOne(pioneerEmailQuery(parentEmail))
                : Promise.resolve(null),
            db.collection("settings").findOne({ _key: "pioneer_settings_v1" }),
            db.collection("settings").findOne({ _key: "renewal_settings_v2" }),
        ]);
        const isPioneer = Boolean(reg.isPioneer || pioneerFamily);
        // A saved customRate is the price this registration was actually approved at.
        // Do not replace it with a newer Pioneer price when encoding a later balance payment;
        // Payment Tracking uses the registration's saved rate for its displayed balance.
        const pioneerRate = Number(reg.customRate)
            || Number(pioneerSettings?.pioneerPrices?.[reg.program])
            || FALLBACK_PIONEER_RATES[reg.program];
        const pricedReg = {
            ...reg,
            isPioneer,
            ...(isPioneer && pioneerRate ? { customRate: pioneerRate } : {}),
        };
        // Match Payment Tracking's session calculation by anchoring enrollment
        // to the registration's Adventure start date. Without it, old approvedAt
        // dates can move the sixth-session due date and change interest by a week.
        const adventureStart = getRegistrationAdventureStart(
            renewalSettings?.programs || [],
            reg,
            getManilaTodayIso()
        );
        const student = getStudentSessionInfo(pricedReg, parentAcc, adventureStart);
        const paidVerified = isRegistrationVerified(reg.status) ? reg.amountPaid || reg.amountDue || 0 : 0;
        const skipDates = await getHolidaySkipSet(db);
        const terms = calcRegistrationTerms(pricedReg, student, paidVerified, reg.amountDue, new Date(), skipDates, renewalSettings?.programs || []);

        const hasInterestOverride = interestOverrideAmount !== undefined && interestOverrideAmount !== null;
        let interestAdjustment: { calculatedInterest: number; chargedInterest: number; reason: string } | null = null;
        if (hasInterestOverride) {
            const chargedInterest = r2(Number(interestOverrideAmount));
            const calculatedInterest = r2(Number(interestBeforeOverride));
            const reason = String(interestOverrideReason || "").trim();
            if (
                !familyPaymentId
                || !Number.isFinite(chargedInterest) || chargedInterest < 0
                || !Number.isFinite(calculatedInterest) || calculatedInterest < chargedInterest
                || expectedInterest == null || Math.abs(Number(expectedInterest) - chargedInterest) > 0.01
                || !reason
            ) {
                return NextResponse.json({ error: "The one-time interest adjustment is invalid. Refresh the payment form and try again." }, { status: 400 });
            }
            interestAdjustment = { calculatedInterest, chargedInterest, reason };
        }

        // Use the exact breakdown the admin reviewed. The page and the API can
        // resolve legacy Adventure/Pioneer data differently, so independently
        // recalculating it here can reject a receipt for the amount shown on screen.
        // Still reject if the verified amount changed since the page was loaded.
        let allocationTerms = terms;
        if (expectedTotalPayable != null && expectedBalance != null && expectedInterest != null) {
            const displayedTotal = r2(Number(expectedBalance) + Number(expectedInterest));
            if (
                !Number.isFinite(Number(expectedBalance)) || Number(expectedBalance) < 0
                || !Number.isFinite(Number(expectedInterest)) || Number(expectedInterest) < 0
                || !Number.isFinite(Number(expectedTotalPayable))
                || Math.abs(displayedTotal - Number(expectedTotalPayable)) > 0.01
            ) {
                return NextResponse.json({ error: "The balance breakdown is invalid. Refresh the payment screen and try again." }, { status: 400 });
            }
            if (expectedPaidVerified != null && Math.abs(Number(expectedPaidVerified) - Number(paidVerified)) > 0.01) {
                return NextResponse.json(
                    { error: "A payment was recorded after this screen was opened. Refresh the registration balance before saving this receipt." },
                    { status: 409 }
                );
            }
            allocationTerms = {
                ...terms,
                balance: Number(expectedBalance),
                interest: Number(expectedInterest),
                totalPayable: Number(expectedTotalPayable),
            };
        }

        const alloc = allocateBalancePayment(allocationTerms, amount, !!waiveInterest);
        if (!alloc.ok) {
            return NextResponse.json({ error: alloc.error || "This payment can't be applied." }, { status: 400 });
        }

        // ── upload the receipt (Cloudinary, same folder as parent receipts) ──
        const receiptUploads: Array<{ url: string; publicId: string }> = [];
        try {
            for (const receiptData of receiptInputs) {
                const up = await cloudinary.uploader.upload(receiptData, {
                    folder: "merry_explorers_receipts",
                    resource_type: "auto",
                });
                receiptUploads.push({ url: up.secure_url, publicId: up.public_id });
                uploadedPublicIds.push(up.public_id);
            }
        } catch (err) {
            console.error("[balance-payment] Cloudinary upload failed:", err);
            await Promise.all(uploadedPublicIds.map((publicId) => cloudinary.uploader.destroy(publicId).catch(() => {})));
            uploadedPublicIds.length = 0;
            return NextResponse.json({ error: "Failed to upload the receipt. Please try again." }, { status: 502 });
        }
        const receiptUrl = receiptUploads[0]?.url || "";
        const receiptPublicId = receiptUploads[0]?.publicId || "";
        const receiptUrls = receiptUploads.map((uploaded) => uploaded.url);
        const receiptPublicIds = receiptUploads.map((uploaded) => uploaded.publicId);

        // ── save atomically ──
        const now = new Date();
        const entry = {
            id: new ObjectId().toString(),
            amountPaid: amount,
            paymentMethod,
            referenceNumber: reference,
            receiptUrl,
            receiptPublicId,
            receiptUrls,
            receiptPublicIds,
            paidOn: paidOnDate,
            recordedAt: now,
            verified: true, // the admin has the receipt in hand
            encodedByAdmin: true,
            ...(typeof familyPaymentId === "string" && familyPaymentId ? { familyPaymentId } : {}),
            encodedBy: { uid: actorUid || null, name: actorName || "Admin" }, // NOTE: from the request body, not verified
            adminNote: [String(adminNote ?? "").trim(), interestAdjustment
                ? `One-time interest adjustment: ${peso(interestAdjustment.calculatedInterest)} calculated; ${peso(interestAdjustment.chargedInterest)} charged. ${interestAdjustment.reason}`
                : ""].filter(Boolean).join(" · "),
            balanceBefore: alloc.balanceBefore,
            interestAtTime: alloc.interest,
            totalPayableAtTime: alloc.totalPayable,
            ...(interestAdjustment ? { interestAdjustment } : {}),
            balanceAfter: alloc.balanceAfter,
            interestWaived: alloc.interestWaived,
            creditAdded: alloc.creditAdded,
        };

        const newAmountPaid = r2(paidVerified + amount);
        const $set: Record<string, unknown> = { amountPaid: newAmountPaid, lastBalancePaymentAt: now };
        if (alloc.creditAdded > 0) $set.creditBalance = r2((Number(reg.creditBalance) || 0) + alloc.creditAdded);

        // The filter makes sure nobody changed the registration between our read and this write
        const res = await regs.updateOne(
            {
                _id: new ObjectId(id),
                status: reg.status,
                amountPaid: reg.amountPaid ?? null,
                balancePayments: { $not: { $elemMatch: { verified: { $ne: true }, rejected: { $ne: true } } } },
            },
            { $set, $push: { balancePayments: entry } } as any
        );

        if (res.matchedCount === 0) {
            await Promise.all(uploadedPublicIds.map((publicId) => cloudinary.uploader.destroy(publicId).catch(() => { })));
            uploadedPublicIds.length = 0;
            return NextResponse.json(
                { error: "This registration was changed by someone else while saving. Nothing was recorded. Please try again." },
                { status: 409 }
            );
        }
        uploadedPublicIds.length = 0; // saved, keep all receipts

        // ── audit log ──
        const childName = `${reg.childInfo?.firstName ?? ""} ${reg.childInfo?.lastName ?? ""}`.trim() || "student";
        await db.collection("audit_log").insertOne({
            actorUid: actorUid || null,
            actorName: actorName || "Admin",
            actorRole: "admin",
            action: "BALANCE_PAYMENT",
            category: "payments",
            targetId: id,
            details:
                `Encoded balance payment of ${peso(amount)} (${paymentMethod}, ref ${reference}) for ${childName}. ` +
                `Balance ${peso(alloc.balanceBefore)} → ${peso(alloc.balanceAfter)}` +
                (alloc.interestWaived > 0 ? `, interest waived ${peso(alloc.interestWaived)}` : "") +
                (alloc.creditAdded > 0 ? `, credit added ${peso(alloc.creditAdded)}` : ""),
            createdAt: now,
        });

        return NextResponse.json({
            success: true,
            paymentId: entry.id,
            receiptUrl,
            amountPaidTotal: newAmountPaid,
            balanceBefore: alloc.balanceBefore,
            interest: alloc.interest,
            totalPayable: alloc.totalPayable,
            balanceAfter: alloc.balanceAfter,
            interestWaived: alloc.interestWaived,
            creditAdded: alloc.creditAdded,
            fullySettled: alloc.fullySettled,
        });
    } catch (error: any) {
        await Promise.all(uploadedPublicIds.map((publicId) => cloudinary.uploader.destroy(publicId).catch(() => { })));
        console.error("[balance-payment POST]", error);
        return NextResponse.json({ error: error.message || "Failed to record the payment" }, { status: 500 });
    }
}
