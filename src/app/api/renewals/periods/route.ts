import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

const RENEWAL_SETTINGS_KEY = "renewal_settings_v2";
const MASTER_ADVENTURE_PROGRAM = "Discovery Club: Curious Explorer";

function getConfiguredRenewalTarget(programs: any[]) {
  const master = programs.find((program) => program.programKey === MASTER_ADVENTURE_PROGRAM);
  const currentAdventure = Number(master?.currentAdventure) || 2;
  const currentAdventureYear = Number(master?.currentAdventureYear) || Number(String(master?.adventureStartDate || "").slice(0, 4)) || 2026;
  const nextAdventureStart = String(master?.nextAdventureStart || "").slice(0, 10) || null;
  const targetAdventureYear = nextAdventureStart ? Number(nextAdventureStart.slice(0, 4)) || currentAdventureYear : currentAdventureYear;
  const targetAdventure = nextAdventureStart
    ? targetAdventureYear > currentAdventureYear ? 1 : currentAdventure + 1
    : currentAdventure + 1;

  return {
    currentAdventure,
    currentAdventureYear,
    targetAdventure,
    targetAdventureYear,
    nextAdventureStart,
  };
}

// GET /api/renewals/periods
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  try {
    const { db } = await connectToDatabase();
    const settings = await db.collection("settings").findOne({ _key: RENEWAL_SETTINGS_KEY });
    const configuredTarget = getConfiguredRenewalTarget(settings?.programs || []);
    const periods = await db
      .collection("renewal_periods")
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    return NextResponse.json({
      success: true,
      configuredTarget,
      data: periods.map((p) => {
        const targetAdventureFromName = Number((String(p.targetProgram || "").match(/adventure\s*(\d+)/i) || [])[1]);
        const legacyPreviousAdventure = Number((String(p.slug || "").match(/^adventure-(\d+)-renewal$/i) || [])[1]);
        const targetAdventure = Number(p.targetAdventure) || targetAdventureFromName || (legacyPreviousAdventure ? legacyPreviousAdventure + 1 : null);
        const storedTargetAdventureYear = Number(p.targetAdventureYear || p.adventureYear) || null;
        const targetAdventureYear = storedTargetAdventureYear || (
          targetAdventure === configuredTarget.currentAdventure
            ? configuredTarget.currentAdventureYear
            : targetAdventure === configuredTarget.targetAdventure
              ? configuredTarget.targetAdventureYear
              : null
        );
        return {
          ...p,
          targetAdventure,
          targetAdventureYear,
          _id: p._id.toString(),
        };
      }),
    });
  } catch (error: any) {
    console.error("[renewal_periods GET]", error);
    return NextResponse.json({ error: error.message || "Failed to fetch renewal periods" }, { status: 500 });
  }
}

// POST /api/renewals/periods - Create new renewal period
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  try {
    const { db } = await connectToDatabase();
    const settings = await db.collection("settings").findOne({ _key: RENEWAL_SETTINGS_KEY });
    const configuredTarget = getConfiguredRenewalTarget(settings?.programs || []);
    if (!configuredTarget.nextAdventureStart) {
      return NextResponse.json(
        { error: "Set the next Adventure start date in Programs before creating its renewal period." },
        { status: 409 }
      );
    }
    const { targetAdventure, targetAdventureYear } = configuredTarget;
    const cleanName = `Adventure ${targetAdventure} Renewal · ${targetAdventureYear}`;
    const slug = `adventure-${targetAdventure}-renewal-${targetAdventureYear}`;

    const existingPeriod = await db.collection("renewal_periods").findOne({
      $or: [
        { slug },
        { targetAdventure, targetAdventureYear },
      ],
    });
    if (existingPeriod) {
      return NextResponse.json({ error: `A renewal period already exists for Adventure ${targetAdventure} · ${targetAdventureYear}.` }, { status: 409 });
    }

    await db.collection("renewal_periods").updateMany({ isActive: true }, { $set: { isActive: false } });

    const newPeriod = {
      name: cleanName,
      slug,
      targetProgram: `Adventure ${targetAdventure}`,
      targetAdventure,
      targetAdventureYear,
      previousProgram: "",
      createdAt: new Date(),
      isDefault: false,
      isActive: true,
    };

    const res = await db.collection("renewal_periods").insertOne(newPeriod);

    return NextResponse.json({
      success: true,
      data: { ...newPeriod, _id: res.insertedId.toString() },
    });
  } catch (error: any) {
    console.error("[renewal_periods POST]", error);
    return NextResponse.json({ error: error.message || "Failed to create renewal period" }, { status: 500 });
  }
}
