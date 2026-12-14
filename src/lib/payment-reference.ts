import { ObjectId, type Db } from "mongodb";

const normalizeReference = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, "");

/**
 * Checks every payment source used by Payment Tracking before a receipt is stored.
 * Whitespace and letter casing are ignored, matching the admin duplicate warning.
 */
export async function hasDuplicatePaymentReference(
  db: Db,
  value: unknown,
  excludeRegistrationId?: string | ObjectId,
  familyPaymentId?: string
): Promise<boolean> {
  const reference = normalizeReference(value);
  if (reference.length < 4) return false;

  const spacedPattern = `^${[...reference].map((character) => character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*")}$`;
  const referencePattern = new RegExp(spacedPattern, "i");
  const paymentReferenceQuery: any = {
    $or: [
      { referenceNumber: referencePattern },
      { "balancePayments.referenceNumber": referencePattern },
      { "separateCharges.referenceNumber": referencePattern },
      { "sessionPayments.referenceNumber": referencePattern },
      { "renewalStatus.downpayment.referenceNumber": referencePattern },
    ],
  };

  const regQuery: any = { ...paymentReferenceQuery };
  if (excludeRegistrationId && ObjectId.isValid(excludeRegistrationId)) {
    regQuery._id = { $ne: new ObjectId(excludeRegistrationId) };
  }

  const registrationMatches = await db.collection("student_registrations").find(regQuery, {
    projection: { familyPaymentId: 1, referenceNumber: 1, balancePayments: 1, separateCharges: 1, sessionPayments: 1, renewalStatus: 1 },
  }).toArray();
  const hasRegistrationDuplicate = registrationMatches.some((registration: any) => {
    const sameTopLevelRef = referencePattern.test(String(registration.referenceNumber || ""));
    if (sameTopLevelRef && !(familyPaymentId && registration.familyPaymentId === familyPaymentId)) return true;
    return (registration.balancePayments || []).some((payment: any) =>
      referencePattern.test(String(payment.referenceNumber || "")) && !(familyPaymentId && payment.familyPaymentId === familyPaymentId)
    ) || (registration.separateCharges || []).some((charge: any) =>
      referencePattern.test(String(charge.referenceNumber || "")) && !(familyPaymentId && charge.familyPaymentId === familyPaymentId)
    ) || (registration.sessionPayments || []).some((payment: any) => referencePattern.test(String(payment.referenceNumber || "")))
      || referencePattern.test(String(registration.renewalStatus?.downpayment?.referenceNumber || ""));
  });
  const matches = await Promise.all([
    Promise.resolve(hasRegistrationDuplicate),
    db.collection("parent_accounts").findOne(paymentReferenceQuery, { projection: { _id: 1 } }),
    db.collection("accounts").findOne(paymentReferenceQuery, { projection: { _id: 1 } }),
    db.collection("event_passes").findOne(
      {
        referenceNumber: referencePattern,
        status: { $nin: ["rejected", "voided"] },
      },
      { projection: { _id: 1 } }
    ),
  ]);

  return matches.some(Boolean);
}
