"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { m, useReducedMotion } from "framer-motion";

export type ChristmasPassBannerSummary = {
  eventTitle: string;
  eventDate: string;
  salesOpen: boolean;
  underDevelopment?: boolean;
  isBeforeStartDate: boolean;
  isSoldOut: boolean;
  canPurchase: boolean;
  maxPasses: number;
  remainingPasses: number;
  adv3Price: number;
  regularPrice: number;
};

export function ChristmasPassBanner({
  initialSummary,
}: {
  initialSummary: ChristmasPassBannerSummary | null;
}) {
  const [summary, setSummary] = useState<ChristmasPassBannerSummary | null>(initialSummary);
  const reduce = useReducedMotion();

  useEffect(() => {
    let active = true;
    fetch("/api/christmas-passes", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (active && data?.success && data?.summary) {
          setSummary(data.summary);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!summary) {
    return null;
  }

  const isUnderDev = Boolean(summary.underDevelopment);
  if (!isUnderDev && (summary.isBeforeStartDate || !summary.salesOpen)) {
    return null;
  }

  return (
    <section className="relative z-10 px-4 sm:px-8 -mt-4 pb-8">
      <m.div
        initial={reduce ? false : { opacity: 0, y: 18 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-20px" }}
        transition={{ duration: 0.45, ease: "easeOut" }}
        className="mx-auto max-w-[1140px] rounded-[2rem] border-3 border-[#0b2a82] bg-gradient-to-r from-[#fff8d6] via-[#ffffff] to-[#eef6ff] p-5 sm:p-7 shadow-[0_12px_36px_rgba(0,51,160,0.12)] flex flex-col md:flex-row items-start md:items-center justify-between gap-5"
      >
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0033A0] px-3 py-1 text-[11px] font-black uppercase tracking-wider text-[#FFC107]">
              🎄 Dec 19 Christmas Party
            </span>
            {isUnderDev ? (
              <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-black border bg-amber-50 text-amber-800 border-amber-300">
                🚧 Under Development · Coming Soon
              </span>
            ) : (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-black border ${
                  summary.isSoldOut
                    ? "bg-red-50 text-red-700 border-red-300"
                    : summary.remainingPasses <= 5
                    ? "bg-amber-50 text-amber-800 border-amber-300"
                    : "bg-emerald-50 text-emerald-800 border-emerald-300"
                }`}
              >
                {summary.isSoldOut
                  ? `Sold Out (${summary.maxPasses}/${summary.maxPasses} Claimed)`
                  : `🎟️ Only ${summary.remainingPasses} of ${summary.maxPasses} Merry Family Celebration Passes Left`}
              </span>
            )}
          </div>

          <h2 className="font-fredoka text-[22px] sm:text-[26px] font-bold text-[#0b2a82] leading-tight">
            {isUnderDev
              ? "Additional Merry Family Celebration Passes — Under Development"
              : "Additional Merry Family Celebration Passes Are Now Available!"}
          </h2>
          <p className="text-[13.5px] sm:text-[14.5px] font-medium text-[#3d5a99]">
            {isUnderDev ? (
              <>
                We&apos;re putting the finishing touches on online Merry Family Celebration Pass reservations and QR admission tickets for December 19. Check back soon!
              </>
            ) : (
              <>
                <strong className="text-[#0b2a82]">₱{summary.adv3Price}</strong> for registered Adventure 3 families ·{" "}
                <strong className="text-[#0b2a82]">₱{summary.regularPrice}</strong> for non-Adventure 3 guests. Instant receipt upload &amp; email ticket confirmation.
              </>
            )}
          </p>
        </div>

        <Link
          href={isUnderDev ? "/under-development" : "/christmas-party"}
          className="shrink-0 w-full md:w-auto inline-flex items-center justify-center gap-2.5 rounded-2xl bg-[#FFC107] hover:bg-[#ffb300] text-[#002f76] border-3 border-[#002f76] px-6 py-3.5 text-[15px] font-black shadow-[0_5px_0_#002f76] hover:-translate-y-0.5 active:translate-y-0.5 transition-all"
        >
          <span>
            {isUnderDev
              ? "🚧 Under Development"
              : summary.isSoldOut
              ? "View Pass Status"
              : "Get Merry Family Celebration Pass 🎟️"}
          </span>
          <span aria-hidden="true">→</span>
        </Link>
      </m.div>
    </section>
  );
}
