import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { requireInternalAuth } from "@/lib/auth-guard";
import { hasDuplicatePaymentReference } from "@/lib/payment-reference";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const deny = await requireInternalAuth(request);
  if (deny) return deny;

  const { id } = await params;
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "Invalid registration ID" }, { status: 400 });

  try {
    const body = await request.json();
    const amount = Math.round(Number(body.amount) * 100) / 100;
    const referenceNumber = String(body.referenceNumber || "").trim();
    const paidOn = new Date(body.paidOn);
    const familyPaymentId = String(body.familyPaymentId || "").trim();
    const receiptUrls = Array.isArray(body.receiptUrls) ? body.receiptUrls.filter((url: unknown) => typeof url === "string") : [];
    if (body.chargeType !== "ballet-recital-kit" || amount <= 0 || !Number.isFinite(amount)) {
      return NextResponse.json({ error: "Enter a valid separate Ballet kit charge." }, { status: 400 });
    }
    if (!referenceNumber || !familyPaymentId || !Number.isFinite(paidOn.getTime()) || !receiptUrls.length) {
      return NextResponse.json({ error: "Payment reference, date, family payment ID, and receipt are required." }, { status: 400 });
    }
    if (!receiptUrls.every((url: string) => /^https:\/\//.test(url))) {
      return NextResponse.json({ error: "Invalid receipt URL." }, { status: 400 });
    }

    const { db } = await connectToDatabase();
    if (await hasDuplicatePaymentReference(db, referenceNumber, id, familyPaymentId)) {
      return NextResponse.json({ error: "This reference number has already been used for another payment." }, { status: 409 });
    }
    const registration = await db.collection("student_registrations").findOne({ _id: new ObjectId(id) });
    if (!registration) return NextResponse.json({ error: "Registration not found." }, { status: 404 });
    const normalizedReference = referenceNumber.toLowerCase().replace(/\s+/g, "");
    const existingCharge = (registration.separateCharges || []).some((charge: any) =>
      String(charge.referenceNumber || "").toLowerCase().replace(/\s+/g, "") === normalizedReference && charge.familyPaymentId !== familyPaymentId
    );
    const sameRegistrationDuplicate =
      (String(registration.referenceNumber || "").toLowerCase().replace(/\s+/g, "") === normalizedReference && registration.familyPaymentId !== familyPaymentId) ||
      (registration.balancePayments || []).some((payment: any) =>
        String(payment.referenceNumber || "").toLowerCase().replace(/\s+/g, "") === normalizedReference && payment.familyPaymentId !== familyPaymentId
      );
    if (existingCharge || sameRegistrationDuplicate) return NextResponse.json({ error: "This reference number is already recorded on this student." }, { status: 409 });
    if (!["gcash", "bpi", "mari-bank"].includes(String(body.paymentMethod || ""))) {
      return NextResponse.json({ error: "Invalid payment method." }, { status: 400 });
    }
    if (!receiptUrls.length || receiptUrls.length > 4) return NextResponse.json({ error: "Upload one to four receipt files." }, { status: 400 });
    const charge = {
      id: new ObjectId().toString(),
      chargeType: "ballet-recital-kit",
      label: "Ballet Main Recital Kit",
      amount,
      paymentMethod: String(body.paymentMethod || ""),
      referenceNumber,
      receiptUrls,
      paidOn,
      recordedAt: new Date(),
      verified: true,
      familyPaymentId,
      encodedByAdmin: true,
      adminNote: String(body.adminNote || "").trim(),
    };
    const saved = await db.collection("student_registrations").updateOne(
      { _id: new ObjectId(id), separateCharges: { $not: { $elemMatch: { familyPaymentId } } } },
      { $push: { separateCharges: charge } as any }
    );
    if (!saved.matchedCount) return NextResponse.json({ error: "This Ballet kit charge was already recorded for the family payment." }, { status: 409 });
    await db.collection("audit_log").insertOne({
      actorUid: body.actorUid || null,
      actorName: body.actorName || "Admin",
      actorRole: "admin",
      action: "SEPARATE_PROGRAM_CHARGE",
      category: "payments",
      targetId: id,
      details: `Recorded ${charge.label} charge ₱${amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} for ${registration.childInfo?.firstName || "student"} (ref ${referenceNumber}).`,
      createdAt: new Date(),
    });
    return NextResponse.json({ success: true, charge });
  } catch (error: any) {
    console.error("[separate-charge POST]", error);
    return NextResponse.json({ error: error.message || "Failed to record the separate charge." }, { status: 500 });
  }
}
