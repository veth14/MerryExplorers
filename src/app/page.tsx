import type { Metadata } from "next";
import nextDynamic from "next/dynamic";
import { SiteHeader } from "@/components/landing/site-header";
import { HeroSection } from "@/components/landing/hero";

// Lazy-loaded components (Below the fold)
const HighlightsSection = nextDynamic(() => import("@/components/landing/highlights").then(mod => mod.HighlightsSection));
const MissionVisionSection = nextDynamic(() => import("@/components/landing/mission-vision").then(mod => mod.MissionVisionSection));
const ProgramsSection = nextDynamic(() => import("@/components/landing/programs").then(mod => mod.ProgramsSection));
const DiscoverFitSection = nextDynamic(() => import("@/components/landing/discover-fit").then(mod => mod.DiscoverFitSection));
const UniformSection = nextDynamic(() => import("@/components/landing/uniform").then(mod => mod.UniformSection));
const AboutSection = nextDynamic(() => import("@/components/landing/about").then(mod => mod.AboutSection));
const CalendarSection = nextDynamic(() => import("@/components/landing/calendar-section").then(mod => mod.CalendarSection));
const ChristmasPassBanner = nextDynamic(() => import("@/components/landing/christmas-pass-banner").then(mod => mod.ChristmasPassBanner));
const ParentPortalCTA = nextDynamic(() => import("@/components/landing/parent-portal-cta").then(mod => mod.ParentPortalCTA));
const SiteFooter = nextDynamic(() => import("@/components/landing/site-footer").then(mod => mod.SiteFooter));

import { connectToDatabase } from "@/lib/mongodb";
import { computeAdventureBadge } from "@/lib/adventure-badge";
import { ProgramRenewalEntry } from "@/app/api/renewal-settings/route";
import {
  ADV3_PASS_PRICE,
  CHRISTMAS_EVENT_KEY,
  CHRISTMAS_SALE_START_DATE,
  DEFAULT_MAX_PASSES,
  ensureChristmasPassSettings,
  REGULAR_PASS_PRICE,
} from "@/lib/event-passes";
import type { ChristmasPassBannerSummary } from "@/components/landing/christmas-pass-banner";
import {
  CalendarEvent,
  CalendarEventType,
  getManilaDateStr,
  deriveProgramEvents,
  deduplicateCalendarEvents,
  getEnglishCalendarEventTitle,
} from "@/lib/calendar-events";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Merry Explorers — The Next Merry Adventure is Here!",
  description:
    "Explore joyful playgroup programs, updated policies, and adventure schedules. Dream. Discover. Explore. — Merry Explorers Playgroup & Learning Center, North Caloocan.",
};

async function getHeroBadge() {
  try {
    const { db } = await connectToDatabase();
    const doc = await db.collection("settings").findOne({ _key: "renewal_settings_v2" });
    if (doc?.programs) {
      return computeAdventureBadge(doc.programs as ProgramRenewalEntry[], doc.heroBadgeOverride);
    }
  } catch {
    // fallback to computed default
  }
  return computeAdventureBadge();
}

const MAJOR_EVENT_TYPES: CalendarEventType[] = [
  "adventure_start",
  "merry_event",
  "main_event",
  "renewal",
  "registration_open",
];

async function getUpcomingCalendarEvents(): Promise<CalendarEvent[]> {
  try {
    const { db } = await connectToDatabase();
    const todayStr = getManilaDateStr();
    const docs = await db
      .collection("calendar_events")
      .find({
        visibility: "public",
        hidden: { $ne: true },
        type: { $in: MAJOR_EVENT_TYPES },
        startDate: { $gte: todayStr },
      })
      .sort({ startDate: 1 })
      .limit(6)
      .toArray();

    const events: CalendarEvent[] = docs.map((d) => {
      const pKeys = Array.isArray(d.programKeys)
        ? d.programKeys.map((k) => String(k).trim()).filter(Boolean)
        : (d.programKey ? [String(d.programKey).trim()] : []);
      return {
        _id: d._id.toString(),
        title: getEnglishCalendarEventTitle(String(d.title || ""), d.type),
        type: d.type,
        startDate: d.startDate,
        endDate: d.endDate,
        visibility: "public" as const,
        source: d.source,
        programKey: pKeys[0] || null,
        programKeys: pKeys,
        description: d.description || undefined,
        instructions: d.instructions || undefined,
        actionUrl: d.actionUrl || undefined,
        actionLabel: d.actionLabel || undefined,
        notes: d.notes || undefined,
        imageUrl: d.imageUrl || undefined,
        autoAdded: d.autoAdded,
      };
    });

    // Merge live program events
    try {
      const settingsDoc = await db
        .collection("settings")
        .findOne({ _key: "renewal_settings_v2" });
      if (settingsDoc?.programs) {
        const progEvents = deriveProgramEvents(settingsDoc.programs)
          .filter(
            (e) =>
              e.visibility === "public" &&
              MAJOR_EVENT_TYPES.includes(e.type) &&
              e.startDate >= todayStr
          );
        return deduplicateCalendarEvents([...events, ...progEvents])
          .sort((a, b) => a.startDate.localeCompare(b.startDate))
          .slice(0, 3);
      }
    } catch { /* non-fatal */ }

    return deduplicateCalendarEvents(events)
      .filter((e) => MAJOR_EVENT_TYPES.includes(e.type))
      .slice(0, 3);
  } catch {
    return [];
  }
}

async function getChristmasPassSummary(): Promise<ChristmasPassBannerSummary | null> {
  try {
    const { db } = await connectToDatabase();
    const settings = await ensureChristmasPassSettings(db);
    const maxPasses = Number(settings.maxPasses) || DEFAULT_MAX_PASSES;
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
    const remainingPasses = Math.max(0, maxPasses - takenPasses);
    const todayStr = getManilaDateStr();
    const saleStartDate = settings.saleStartDate || CHRISTMAS_SALE_START_DATE;
    const isBeforeStartDate = todayStr < saleStartDate;
    const isSoldOut = remainingPasses <= 0;
    const salesOpen = Boolean(settings.salesOpen);
    const underDevelopment = Boolean(settings.underDevelopment);

    return {
      eventTitle: settings.eventTitle || "Merry Explorers Christmas Party",
      eventDate: settings.eventDate || "2026-12-19",
      salesOpen,
      underDevelopment,
      isBeforeStartDate,
      isSoldOut,
      canPurchase: !underDevelopment && salesOpen && !isBeforeStartDate && !isSoldOut,
      maxPasses,
      remainingPasses,
      adv3Price: Number(settings.adv3Price) || ADV3_PASS_PRICE,
      regularPrice: Number(settings.regularPrice) || REGULAR_PASS_PRICE,
    };
  } catch {
    return null;
  }
}

export default async function LandingPage() {
  const [initialBadge, upcomingCalendarEvents, christmasPassSummary] = await Promise.all([
    getHeroBadge(),
    getUpcomingCalendarEvents(),
    getChristmasPassSummary(),
  ]);

  return (
    <main className="min-h-screen bg-[#fdfdfd] relative flex flex-col">
      <SiteHeader />
      <div className="relative z-10 flex flex-col">
        <HeroSection initialBadge={initialBadge} />
        <ChristmasPassBanner initialSummary={christmasPassSummary} />
        <HighlightsSection />
        <MissionVisionSection />
        <ProgramsSection />
        <DiscoverFitSection />
        <UniformSection />
        <AboutSection />
        <CalendarSection events={upcomingCalendarEvents} />
        <ParentPortalCTA />
        <SiteFooter />
      </div>
    </main>
  );
}
