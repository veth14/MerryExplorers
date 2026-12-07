import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import {
  ADV3_PASS_PRICE,
  ensureChristmasPassSettings,
  findAdventure3FamilyMatch,
  REGULAR_PASS_PRICE,
} from "@/lib/event-passes";

export const dynamic = "force-dynamic";

// POST /api/christmas-passes/eligibility — Public check for Adventure 3 ₱550 discount
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const email = typeof body.email === "string" ? body.email : "";
    const phone = typeof body.phone === "string" ? body.phone : "";
    const childName = typeof body.childName === "string" ? body.childName : "";

    const { db } = await connectToDatabase();
    const [settings, match] = await Promise.all([
      ensureChristmasPassSettings(db),
      findAdventure3FamilyMatch(db, { email, phone, childName }),
    ]);

    const adv3Price = Number(settings.adv3Price) || ADV3_PASS_PRICE;
    const regularPrice = Number(settings.regularPrice) || REGULAR_PASS_PRICE;

    let matchedLabel: string | null = null;
    if (match.eligible) {
      matchedLabel =
        match.matchedBy === "child_lookup" && match.matchedChildName
          ? `Adventure 3 Family Verified (${match.matchedChildName})`
          : "Adventure 3 Registered Family Verified";
    }

    return NextResponse.json({
      success: true,
      eligibleForDiscount: match.eligible,
      rate: match.eligible ? adv3Price : regularPrice,
      matchedBy: match.matchedBy,
      matchedLabel,
      matchedChildName: match.matchedChildName,
      matchedParentEmail: match.matchedParentEmail,
    });
  } catch (error: any) {
    console.error("[christmas-passes eligibility POST]", error);
    return NextResponse.json(
      { success: false, error: "Failed to check Adventure 3 eligibility" },
      { status: 500 }
    );
  }
}
