import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { PROGRAM_SLOTS } from "@/data/landing";
import { getAdventureCycleRegistrationQuery, getTargetRegistrationAdventureNumber, getTargetRegistrationAdventureYear, getRegistrationAdventureStartDate, getProgramAdventureSetting, getUpcomingAdventureNumber, getUpcomingAdventureYear } from "@/lib/adventure-cycle";
import { activeRegistrationSlotQuery, countUniqueActiveRegistrationSlots } from "@/lib/registration-slots";

export const dynamic = "force-dynamic";

// GET /api/registrations/slots — Public, shows slot availability per program/class
export async function GET(request: Request) {
  try {
    const upcomingCycle = new URL(request.url).searchParams.get("target") === "upcoming";
    const { db } = await connectToDatabase();
    const settingsDoc = await db.collection("settings").findOne({ _key: "renewal_settings_v2" });
    const settings = settingsDoc?.programs || [];
    // classSlots override: { [programId]: { [className]: { time?, maxSlots? } } }
    const classSlots: Record<string, Record<string, { time?: string; maxSlots?: number }>> =
      settingsDoc?.classSlots && typeof settingsDoc.classSlots === "object" ? settingsDoc.classSlots : {};
    const now = new Date();

    const result: Record<string, Record<string, { maxSlots: number; taken: number; available: number; closed?: boolean; time?: string }>> = {};

    for (const [programId, config] of Object.entries(PROGRAM_SLOTS)) {
      result[programId] = {};
      for (const cls of config.classes) {
        // Apply DB override if present, fall back to hardcoded defaults
        const override = classSlots[programId]?.[cls.name] ?? {};
        const effectiveMaxSlots = typeof override.maxSlots === "number" ? override.maxSlots : cls.maxSlots;
        const effectiveTime = typeof override.time === "string" && override.time ? override.time : cls.time;

        const adventureSetting = getProgramAdventureSetting(programId, settings);
        const masterSetting = settings.find((entry: any) => entry.programKey === "Discovery Club: Curious Explorer");
        const upcomingStartDate = adventureSetting?.nextAdventureStart || masterSetting?.nextAdventureStart || null;
        const adventureNumber = adventureSetting
          ? upcomingCycle
            ? getUpcomingAdventureNumber(programId, settings)
            : getTargetRegistrationAdventureNumber(programId, settings, now)
          : null;
        const adventureStartDate = adventureSetting
          ? upcomingCycle
            ? upcomingStartDate ? String(upcomingStartDate).slice(0, 10) : null
            : getRegistrationAdventureStartDate(programId, settings, now)
          : null;
        const adventureYear = upcomingCycle
          ? getUpcomingAdventureYear(programId, settings)
          : adventureStartDate
            ? Number(adventureStartDate.slice(0, 4))
            : getTargetRegistrationAdventureYear(programId, settings, now);
        const cycleQuery = adventureNumber === null
          ? []
          : getAdventureCycleRegistrationQuery(adventureNumber, adventureStartDate, adventureYear);
        // Keep public availability aligned with admin tracking and submission validation.
        const taken = await countUniqueActiveRegistrationSlots(
          db.collection("student_registrations"),
          activeRegistrationSlotQuery({ program: programId, classTime: cls.name, cycleQuery, now })
        );

        const isClassClosed = Array.isArray((adventureSetting as any)?.closedClasses) && (adventureSetting as any).closedClasses.includes(cls.name);
        result[programId][cls.name] = {
          maxSlots: effectiveMaxSlots,
          taken,
          available: isClassClosed ? 0 : Math.max(0, effectiveMaxSlots - taken),
          closed: isClassClosed,
          time: effectiveTime,
        };
      }
    }

    return NextResponse.json({ success: true, data: result });
  } catch (error: any) {
    console.error("[slots GET]", error);
    return NextResponse.json({ error: "Failed to fetch slots" }, { status: 500 });
  }
}

