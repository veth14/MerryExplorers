"use client";

import Link from "next/link";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { m, AnimatePresence, useReducedMotion, Variants } from "framer-motion";
import {
  CalendarEvent,
  CalendarEventType,
  EVENT_TYPE_META,
  getManilaDateStr,
  addMonths,
  deduplicateCalendarEvents,
  openCalendarEvent,
} from "@/lib/calendar-events";
import { PROGRAM_SCHEDULE_CONFIGS } from "@/lib/program-sessions";
function CalendarIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
    </svg>
  );
}

function DownloadIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
    </svg>
  );
}

import { EventDetailModal } from "@/components/landing/calendar-section";
import { EventPhotoFrame } from "@/components/calendar/event-photo-frame";

interface PublicCalendarViewProps {
  initialMonth: string; // "YYYY-MM"
  initialEvents: CalendarEvent[];
  upcomingEvents: CalendarEvent[];
  siteUrl: string;
}

function formatDisplayDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatRelativeDays(dateStr: string, todayStr: string): string {
  const [y1, m1, d1] = dateStr.split("-").map(Number);
  const [y2, m2, d2] = todayStr.split("-").map(Number);
  const target = new Date(y1, m1 - 1, d1).getTime();
  const today = new Date(y2, m2 - 1, d2).getTime();
  const diffDays = Math.round((target - today) / (1000 * 60 * 60 * 24));

  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Tomorrow";
  if (diffDays === -1) return "Yesterday";
  if (diffDays > 1 && diffDays <= 7) return `In ${diffDays} days`;
  if (diffDays < -1) return `${Math.abs(diffDays)} days ago`;
  return "";
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function PublicCalendarView({
  initialMonth,
  initialEvents,
  upcomingEvents,
  siteUrl,
}: PublicCalendarViewProps) {
  const todayStr = useMemo(() => getManilaDateStr(), []);
  const todayMonthStr = useMemo(() => todayStr.slice(0, 7), [todayStr]);
  const reduceMotion = useReducedMotion();

  const [currentMonth, setCurrentMonth] = useState<string>(initialMonth);
  const [direction, setDirection] = useState<number>(0);
  const [monthCache, setMonthCache] = useState<Record<string, CalendarEvent[]>>({
    [initialMonth]: deduplicateCalendarEvents(initialEvents),
  });
  const [loading, setLoading] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [showSubscribeModal, setShowSubscribeModal] = useState<boolean>(false);
  const [copiedFeed, setCopiedFeed] = useState<boolean>(false);
  const [isClientMounted, setIsClientMounted] = useState(false);

  useEffect(() => {
    setIsClientMounted(true);
  }, []);

  const handleCopyFeed = useCallback(() => {
    const feedUrl = `${siteUrl}/api/calendar.ics`;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(feedUrl);
    }
    setCopiedFeed(true);
    setTimeout(() => setCopiedFeed(false), 2500);
  }, [siteUrl]);

  // Month metadata
  const [year, month] = currentMonth.split("-").map(Number);
  const monthDate = useMemo(() => new Date(year, month - 1, 1), [year, month]);
  const monthLabel = useMemo(
    () =>
      monthDate.toLocaleDateString("en-US", {
        month: "long",
        year: "numeric",
      }),
    [monthDate]
  );

  // Grid calculation
  const totalDays = new Date(year, month, 0).getDate();
  const firstDow = new Date(year, month - 1, 1).getDay();

  const cells = useMemo(() => {
    const list: (string | null)[] = [
      ...Array(firstDow).fill(null),
      ...Array.from(
        { length: totalDays },
        (_, i) => `${year}-${String(month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`
      ),
    ];
    while (list.length % 7 !== 0) list.push(null);
    return list;
  }, [firstDow, totalDays, year, month]);

  // Current month's events
  const currentEvents = useMemo(() => {
    return monthCache[currentMonth] || [];
  }, [monthCache, currentMonth]);

  // Map events by date
  const eventsByDate = useMemo(() => {
    const map: Record<string, CalendarEvent[]> = {};
    for (const e of currentEvents) {
      if (!map[e.startDate]) map[e.startDate] = [];
      map[e.startDate].push(e);
    }
    return map;
  }, [currentEvents]);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Fetch month data when changing months
  const loadMonthEvents = useCallback(async (targetMonth: string) => {
    if (monthCache[targetMonth]) return;

    setLoading(true);
    try {
      const res = await fetch(
        `/api/calendar-events?month=${targetMonth}&includePrograms=true&visibility=public`
      );
      if (res.ok && isMountedRef.current) {
        const data = await res.json();
        const deduplicated = deduplicateCalendarEvents(data.events || []);
        setMonthCache((prev) => ({ ...prev, [targetMonth]: deduplicated }));
      }
    } catch (err) {
      console.error("Failed to load month events:", err);
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }, [monthCache]);

  const handleMonthChange = (delta: number) => {
    const nextM = addMonths(currentMonth, delta);
    setDirection(delta);
    setCurrentMonth(nextM);
    setSelectedDate(null);
    loadMonthEvents(nextM);

    // Update browser URL silently
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("month", nextM);
      window.history.replaceState(null, "", url.toString());
    }
  };

  const handleJumpToToday = () => {
    if (currentMonth === todayMonthStr) {
      setSelectedDate(todayStr);
      return;
    }
    const delta = todayMonthStr > currentMonth ? 1 : -1;
    setDirection(delta);
    setCurrentMonth(todayMonthStr);
    setSelectedDate(todayStr);
    loadMonthEvents(todayMonthStr);

    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("month", todayMonthStr);
      window.history.replaceState(null, "", url.toString());
    }
  };

  // Close modal on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedDate(null);
        setShowSubscribeModal(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Selected date events
  const selectedDateEvents = useMemo(() => {
    if (!selectedDate) return [];
    return eventsByDate[selectedDate] || [];
  }, [selectedDate, eventsByDate]);

  // Slide animation variants
  const slideVariants: Variants = {
    enter: (dir: number) => ({
      x: dir > 0 ? 32 : dir < 0 ? -32 : 0,
      opacity: 0,
    }),
    center: {
      x: 0,
      opacity: 1,
      transition: {
        x: { type: "spring" as const, stiffness: 380, damping: 32 },
        opacity: { duration: 0.2 },
      },
    },
    exit: (dir: number) => ({
      x: dir > 0 ? -32 : dir < 0 ? 32 : 0,
      opacity: 0,
      transition: { duration: 0.18, ease: "easeIn" as const },
    }),
  };

  return (
    <div>
      {/* ── Redesigned Playful Hero (Soft, Warm, Merry Explorers Palette) ── */}
      <section className="relative pt-32 sm:pt-36 md:pt-40 pb-12 sm:pb-16 px-4 sm:px-8 overflow-hidden bg-gradient-to-b from-[#eaf3ff] via-[#f6f8fc] to-[#faf9f5]">
        {/* Soft playful background decorations */}
        <div className="absolute top-10 left-1/2 -translate-x-1/2 w-[min(1000px,90vw)] h-[340px] bg-gradient-to-r from-[#ffe082]/25 via-[#90caf9]/25 to-[#a5d6a7]/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute top-32 left-[12%] hidden lg:block h-16 w-16 rounded-3xl border border-white/80 bg-white/35 rotate-12 shadow-sm" />
        <div className="absolute top-44 right-[13%] hidden lg:block h-10 w-10 rounded-2xl border border-white/80 bg-[#fff5d8]/70 -rotate-12 shadow-sm" />

        <div className="relative mx-auto max-w-6xl text-center space-y-4">
          {/* Breadcrumb / Back Link */}
          <div className="flex items-center justify-center gap-2 mb-2">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#0033a0] hover:text-[#002270] transition-colors py-1 px-3 rounded-full hover:bg-white/80"
            >
              <span>←</span> Back to Home
            </Link>
          </div>

          {/* Badge */}
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/85 text-[#855300] border border-[#f1d98b] shadow-[0_6px_20px_rgba(31,55,96,0.08)] backdrop-blur-sm">
            <span className="text-[14px]">🗺️</span>
            <span className="text-[11.5px] font-fredoka font-bold tracking-wider uppercase">
              Adventure Calendar
            </span>
          </div>

          {/* Main Title */}
          <h1 className="font-fredoka text-[38px] sm:text-[52px] md:text-[60px] font-bold text-[#0033A0] tracking-tight leading-[1.04] drop-shadow-[0_2px_0_rgba(255,255,255,0.8)]">
            Mark Your Calendar
          </h1>

          {/* Friendly Subtitle */}
          <p className="text-[15px] sm:text-[17px] text-[#526987] max-w-2xl mx-auto font-medium leading-relaxed">
            Keep track of upcoming adventure start dates, public registration openings, renewal windows, and Philippine holidays — all in one joyful place.
          </p>

          {/* Action CTAs */}
          <div className="flex items-center justify-center gap-3 pt-3 flex-wrap">
            <a
              href={`${siteUrl}/api/calendar.ics`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white hover:bg-[#f1f6fd] text-[#0033a0] font-fredoka text-[14px] font-bold border-2 border-[#d5e3f7] shadow-sm hover:shadow-md transition-all active:scale-95"
            >
              <DownloadIcon className="w-4 h-4 text-slate-600" /><span>Download .ics</span>
            </a>
            <button
              type="button"
              onClick={() => setShowSubscribeModal(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#FFC107] hover:bg-[#ffb800] text-[#0a1835] font-fredoka text-[14px] font-bold shadow-[0_4px_14px_rgba(255,193,7,0.35)] hover:shadow-[0_6px_20px_rgba(255,193,7,0.45)] transition-all active:scale-95 hover:-translate-y-0.5 cursor-pointer"
            >
              <CalendarIcon className="w-4 h-4 text-white" /><span>Subscribe to Calendar</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 pt-1 text-[10.5px] sm:text-[11px] font-semibold text-[#71819a]">
            <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-[#35a56f]" />Public event dates</span>
            <span className="hidden sm:inline h-3 w-px bg-[#d5deeb]" />
            <span className="inline-flex items-center gap-1.5">All dates in Manila time</span>
            <span className="hidden sm:inline h-3 w-px bg-[#d5deeb]" />
            <span className="inline-flex items-center gap-1.5">Live calendar feed</span>
          </div>
        </div>
      </section>

      {/* ── Main Interactive Calendar Section ── */}
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-8 pb-16 sm:pb-24 space-y-9">
        {/* ── Upcoming Events Quick Strip ── */}
        {upcomingEvents.length > 0 && (
          <section>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-6 bg-[#FFB800] rounded-full inline-block" />
                <h2 className="font-fredoka text-[22px] sm:text-[24px] font-bold text-[#002f76]">
                  Coming Up Next
              </h2>
            </div>
            <span className="text-[12px] font-bold text-[#64748b] bg-[#eef4ff] px-3 py-1 rounded-full">
              Next 4 Events
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {upcomingEvents.slice(0, 4).map((e) => {
              const meta = EVENT_TYPE_META[e.type] ?? {
                color: "#0033a0",
                bg: "#eef4ff",
                border: "#c7d8f0",
                emoji: "📅",
                label: "Event",
              };
              const [y, mStr, dStr] = e.startDate.split("-").map(Number);
              const monthAbbr = new Date(y, mStr - 1, 1).toLocaleDateString("en-US", {
                month: "short",
              });
              const weekdayAbbr = new Date(y, mStr - 1, dStr).toLocaleDateString("en-US", {
                weekday: "short",
              });
              const isToday =
                e.startDate === todayStr ||
                Boolean(e.endDate && e.startDate <= todayStr && e.endDate >= todayStr);
              const relText = formatRelativeDays(e.startDate, todayStr);

              return (
                <button
                  type="button"
                  key={e._id}
                  onClick={() => {
                    const targetMonth = e.startDate.slice(0, 7);
                    if (targetMonth !== currentMonth) {
                      setDirection(targetMonth > currentMonth ? 1 : -1);
                      setCurrentMonth(targetMonth);
                      loadMonthEvents(targetMonth);
                    }
                    setSelectedDate(e.startDate);
                  }}
                  className={`group text-left rounded-[1.8rem] p-4.5 transition-all relative overflow-hidden min-h-[164px] flex flex-col cursor-pointer ${
                    isToday
                      ? "bg-gradient-to-b from-[#fffef5] via-white to-white border-2 border-amber-400 ring-4 ring-amber-400/30 shadow-[0_20px_45px_rgba(245,158,11,0.28)] sm:scale-[1.03] sm:-translate-y-1.5 z-10"
                      : "bg-white border border-[#e3eaf5] shadow-[0_10px_28px_rgba(20,52,100,0.06)] hover:shadow-[0_18px_38px_rgba(20,52,100,0.12)] hover:border-[#b8cbed] hover:-translate-y-1 active:translate-y-0"
                  }`}
                >
                  {/* Top Bar: Live Pulsing Banner for Today, thin line for others */}
                  {isToday ? (
                    <div className="absolute top-0 left-0 right-0 h-6 bg-[#b91c1c] text-white px-3 flex items-center justify-between text-[9px] font-bold uppercase tracking-wider z-20">
                      <span className="flex items-center gap-1.5">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-90" />
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
                        </span>
                        <span className="font-extrabold tracking-wider">Happening Today</span>
                      </span>
                      <span className="text-[8.5px] font-medium text-rose-100 uppercase tracking-widest">Active</span>
                    </div>
                  ) : (
                    <div
                      className="absolute top-0 left-0 right-0 h-1.5"
                      style={{ backgroundColor: meta.color }}
                    />
                  )}

                  <div className={`flex items-start gap-3 ${isToday ? "pt-5" : "pt-1"}`}>
                    <div
                      className={`w-[52px] h-[58px] rounded-2xl border flex flex-col items-center justify-center shrink-0 text-center shadow-inner ${
                        isToday
                          ? "border-amber-300 ring-2 ring-amber-400/35 bg-gradient-to-b from-amber-50 to-amber-100/70"
                          : "border-[#e5ebf5] bg-gradient-to-b from-[#ffffff] to-[#edf3fc]"
                      }`}
                    >
                      <span
                        className={`text-[8.5px] font-black uppercase tracking-[0.12em] leading-none mb-1 ${
                          isToday ? "text-amber-800 font-extrabold" : "text-[#7a8ba5]"
                        }`}
                      >
                        {isToday ? "TODAY" : weekdayAbbr}
                      </span>
                      <span className="font-fredoka tabular-nums text-[21px] font-bold text-[#002f76] leading-none">
                        {dStr}
                      </span>
                      <span className="mt-1 text-[8px] font-black uppercase tracking-[0.14em] text-[#7083a0]">
                        {monthAbbr}
                      </span>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1.5 flex-wrap">
                        <span
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border shadow-2xs"
                          style={{
                            color: meta.color,
                            backgroundColor: meta.bg,
                            borderColor: meta.border,
                          }}
                        >
                          {meta.label}
                        </span>
                        
                      </div>
                      <p className="font-fredoka text-[13.5px] sm:text-[14px] font-bold text-[#002f76] leading-snug line-clamp-2 mt-1.5">
                        {e.title}
                      </p>
                      {e.adventureNumber && (
                        <span className="mt-1 inline-flex items-center rounded-full border border-[#d8e2ff] bg-[#f2f5ff] px-2 py-0.5 text-[9px] font-black text-[#4f46e5]">
                          Adventure {e.adventureNumber}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 mt-auto pt-3 border-t border-[#edf1f7]">
                    {isToday ? (
                      <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-amber-900 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full shadow-2xs">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                        <span>Happening Today</span>
                      </span>
                    ) : (
                      <span className="text-[10px] font-semibold text-[#7b8aa1]">
                        {relText || weekdayAbbr}
                      </span>
                    )}

                    <span
                      className={`inline-flex items-center gap-1 text-[10.5px] font-extrabold transition-colors ${
                        isToday ? "text-[#0050d5]" : "text-[#315b9f] group-hover:text-[#0033a0]"
                      }`}
                    >
                      View date <span className="transition-transform group-hover:translate-x-0.5">→</span>
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Interactive Month Calendar ── */}
      <section className="rounded-[2rem] bg-white border border-[#dfe8f5] shadow-[0_22px_60px_rgba(20,52,100,0.08)] overflow-hidden">
        {/* Navigation Bar */}
        <div className="flex items-center justify-between px-4 sm:px-8 py-4 sm:py-5 border-b border-[#e8eef7] bg-gradient-to-r from-[#f6f9ff] via-white to-[#f8fbff]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleMonthChange(-1)}
              className="h-10 w-10 sm:h-11 sm:w-11 rounded-2xl border-2 border-[#e2eaf5] bg-white flex items-center justify-center text-[#0033a0] hover:bg-[#eef4ff] hover:border-[#0033a0] active:scale-95 transition-all font-bold text-xl shadow-xs"
              aria-label="Previous Month"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => handleMonthChange(1)}
              className="h-10 w-10 sm:h-11 sm:w-11 rounded-2xl border-2 border-[#e2eaf5] bg-white flex items-center justify-center text-[#0033a0] hover:bg-[#eef4ff] hover:border-[#0033a0] active:scale-95 transition-all font-bold text-xl shadow-xs"
              aria-label="Next Month"
            >
              ›
            </button>
          </div>

          <div className="flex items-center gap-3">
            <h2 className="font-fredoka text-[20px] sm:text-[26px] font-bold text-[#002f76] tracking-tight text-center">
              {monthLabel}
            </h2>
            {loading && (
              <span className="inline-block w-4 h-4 border-2 border-[#0033a0] border-t-transparent rounded-full animate-spin" />
            )}
          </div>

          <button
            type="button"
            onClick={handleJumpToToday}
            className="px-3.5 py-2 rounded-2xl border-2 border-[#FFC107] bg-[#FFF8E7] hover:bg-[#FFC107] text-[#855300] hover:text-[#0a1835] font-fredoka text-[13px] font-bold transition-all shadow-xs active:scale-95 flex items-center gap-1.5"
          >
            <CalendarIcon className="w-3.5 h-3.5 text-amber-800" />
            <span className="hidden sm:inline">Jump to</span> Today
          </button>
        </div>

        {/* Mobile tap hint */}
        <div className="sm:hidden px-4 py-2 bg-[#f0f6ff] text-[#0033a0] text-[11px] font-bold text-center border-b border-[#e2eaf5] flex items-center justify-center gap-1.5">
          Tap any date to view scheduled events & details
        </div>

        {/* Calendar Body with Animation */}
        <div className="p-3 sm:p-6 overflow-hidden">
          {/* Day of Week Headers */}
          <div className="grid grid-cols-7 mb-2">
            {DOW.map((d, idx) => (
              <div
                key={d}
                className={`text-center text-[11px] font-black uppercase tracking-wider py-1.5 ${
                  idx === 0 ? "text-[#dc2626]" : "text-[#718096]"
                }`}
              >
                {d}
              </div>
            ))}
          </div>

          {/* Animated Month Grid */}
          <AnimatePresence mode="wait" custom={direction} initial={false}>
            <m.div
              key={currentMonth}
              custom={direction}
              variants={reduceMotion ? undefined : slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              className="grid grid-cols-7 gap-1 sm:gap-2"
            >
              {cells.map((dateStr, idx) => {
                if (!dateStr) {
                  return (
                    <div
                      key={`empty-${idx}`}
                      className="bg-[#fafbff] rounded-2xl min-h-[72px] sm:min-h-[92px] border border-dashed border-[#edf2f7]"
                    />
                  );
                }

                const dayEvents = eventsByDate[dateStr] || [];
                const isToday = dateStr === todayStr;
                const isSelected = dateStr === selectedDate;
                const dayNum = parseInt(dateStr.split("-")[2], 10);
                const isSunday = idx % 7 === 0;
                const hasEvents = dayEvents.length > 0;

                return (
                  <button
                    type="button"
                    key={dateStr}
                    onClick={() => setSelectedDate(dateStr)}
                    className={`
                      relative flex flex-col justify-between rounded-2xl sm:rounded-3xl p-1.5 sm:p-2.5 text-left transition-all
                      min-h-[72px] sm:min-h-[92px] border-2 group cursor-pointer select-none
                      ${
                        isSelected
                          ? "bg-[#eef4ff] border-[#0033a0] shadow-md ring-2 ring-[#0033a0]/30 -translate-y-0.5"
                          : isToday
                          ? "bg-gradient-to-b from-[#fffef7] to-white border-2 border-amber-400 ring-2 ring-amber-400/30 shadow-md"
                          : hasEvents
                          ? "bg-white border-[#dbe6f6] hover:border-[#93c5fd] hover:bg-[#f8faff] hover:shadow-sm"
                          : isSunday
                          ? "bg-[#fffdfd] border-[#f0e4e4] hover:bg-[#fff7f7]"
                          : "bg-white border-[#edf2f7] hover:bg-[#f8fafc]"
                      }
                    `}
                    aria-label={`${dateStr}, ${dayEvents.length} event${dayEvents.length === 1 ? "" : "s"}`}
                  >
                    {/* Top row: day number + indicator */}
                    <div className="flex items-center justify-between w-full">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`
                            inline-flex items-center justify-center w-6 h-6 sm:w-7 sm:h-7 rounded-full text-[12px] sm:text-[13px] font-black transition-all
                            ${
                              isToday
                                ? "bg-gradient-to-r from-[#0033a0] to-[#0050d5] text-white shadow-sm ring-2 ring-amber-400/50"
                                : isSelected
                                ? "bg-[#002f76] text-white"
                                : isSunday
                                ? "text-[#dc2626]"
                                : "text-[#1e293b] group-hover:text-[#0033a0]"
                            }
                          `}
                        >
                          {dayNum}
                        </span>
                        {isToday && (
                          <span className="text-[8.5px] font-black uppercase tracking-wider text-amber-800 bg-amber-100 border border-amber-300 rounded-full px-1.5 py-0.5 shadow-2xs hidden sm:inline-block leading-none">
                            Today
                          </span>
                        )}
                      </div>

                      {/* Small badge count on mobile if multiple */}
                      {hasEvents && (
                        <span className="sm:hidden text-[9px] font-black text-[#0033a0] bg-[#eef4ff] rounded-full px-1.5 py-0.5">
                          {dayEvents.length}
                        </span>
                      )}
                    </div>

                    {/* Desktop: Event Pills */}
                    <div className="hidden sm:flex flex-col gap-1 w-full mt-1">
                      {dayEvents.slice(0, 2).map((e, i) => {
                        const meta = EVENT_TYPE_META[e.type] ?? {
                          color: "#0033a0",
                          bg: "#eef4ff",
                          emoji: "📅",
                        };
                        const pKeys = (Array.isArray(e.programKeys) && e.programKeys.length > 0)
                          ? e.programKeys
                          : (e.programKey ? [e.programKey] : []);
                        const progConfigs = pKeys.map((k) => PROGRAM_SCHEDULE_CONFIGS[k]).filter(Boolean);
                        const progEmojis = progConfigs.map((c) => c.emoji);
                        const displayEmoji = progEmojis.length > 0 ? progEmojis.join("") : meta.emoji;
                        const progNames = progConfigs.map((c) => c.shortName);
                        const progSuffix = progNames.length > 0 ? ` (${progNames.join(", ")})` : "";

                        return (
                          <div
                            key={`${e._id}-${i}`}
                            className="truncate text-[10.5px] font-bold px-1.5 py-0.5 rounded-lg border leading-tight transition-transform group-hover:translate-x-0.5"
                            style={{
                              backgroundColor: meta.bg,
                              color: meta.color,
                              borderColor: `${meta.color}25`,
                            }}
                            title={`${e.title}${progSuffix}`}
                          >
                            <span className="mr-0.5">{displayEmoji}</span> {e.title}
                          </div>
                        );
                      })}
                      {dayEvents.length > 2 && (
                        <div className="text-[9.5px] font-extrabold text-[#0033a0] px-1 bg-[#eef4ff] rounded-md self-start">
                          +{dayEvents.length - 2} more
                        </div>
                      )}
                    </div>

                    {/* Mobile: Colored dots preview */}
                    <div className="sm:hidden flex items-center gap-1 flex-wrap mt-auto pt-1">
                      {dayEvents.slice(0, 3).map((e, i) => {
                        const meta = EVENT_TYPE_META[e.type] ?? { color: "#0033a0" };
                        return (
                          <span
                            key={`dot-${i}`}
                            className="w-2 h-2 rounded-full inline-block shrink-0 shadow-xs"
                            style={{ backgroundColor: meta.color }}
                          />
                        );
                      })}
                      {dayEvents.length > 3 && (
                        <span className="text-[8px] font-bold text-[#64748b] leading-none">
                          +{dayEvents.length - 3}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </m.div>
          </AnimatePresence>
        </div>
      </section>

      {/* ── Day Detail Bottom Sheet / Modal (Portaled to document.body) ── */}
      {isClientMounted && typeof document !== "undefined" && createPortal(
        <AnimatePresence>
          {selectedDate && (
            <div className="fixed inset-0 z-[9999] flex flex-col justify-end sm:justify-center sm:items-center p-0 sm:p-4 pointer-events-none">
              {/* Backdrop */}
              <m.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setSelectedDate(null)}
                className="fixed inset-0 bg-[#07152b]/55 backdrop-blur-sm pointer-events-auto"
              />

              {/* Modal Dialog Content (Sticks 100% flush to bottom on mobile) */}
              <m.div
                initial={reduceMotion ? { opacity: 0 } : { y: "100%" }}
                animate={{ y: 0 }}
                exit={reduceMotion ? { opacity: 0 } : { y: "100%" }}
                transition={{ type: "spring", damping: 30, stiffness: 350 }}
                style={{ transformOrigin: "bottom center" }}
                role="dialog"
                aria-modal="true"
                aria-labelledby="calendar-day-modal-title"
                className="relative z-10 w-full sm:max-w-xl bg-white rounded-t-[2rem] sm:rounded-[2rem] rounded-b-none sm:rounded-b-[2rem] border-t border-x-0 border-b-0 sm:border border-white/80 shadow-[0_-16px_56px_rgba(0,30,90,0.24)] sm:shadow-[0_28px_90px_rgba(0,30,90,0.28)] max-h-[85dvh] flex flex-col overflow-hidden pointer-events-auto mb-0"
              >
              {/* Mobile grab handle */}
              <div className="sm:hidden pt-3 pb-1 flex justify-center">
                <div className="w-12 h-1.5 bg-[#cbd5e1] rounded-full" />
              </div>

              {/* Modal Header */}
              <div className="px-5 sm:px-7 py-5 border-b border-[#e8eef8] flex items-center justify-between gap-4 bg-gradient-to-r from-[#f3f7ff] via-white to-[#fff9eb]">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-14 h-14 rounded-2xl bg-white border border-[#dce7f8] shadow-[0_5px_14px_rgba(0,51,160,0.09)] flex flex-col items-center justify-center shrink-0">
                    <span className="text-[9px] font-black uppercase tracking-[0.14em] text-[#7290b8] leading-none">
                      {new Date(`${selectedDate}T12:00:00`).toLocaleDateString("en-US", { month: "short" })}
                    </span>
                    <span className="font-fredoka text-[23px] font-bold text-[#0033a0] leading-tight">
                      {Number(selectedDate.slice(-2))}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] font-black uppercase tracking-[0.1em] text-[#9a6200] bg-[#fff5d8] border border-[#f4df9a] px-2.5 py-1 rounded-full inline-block mb-1.5">
                      {formatRelativeDays(selectedDate, todayStr) || "Calendar date"}
                    </span>
                    <h3 id="calendar-day-modal-title" className="font-fredoka text-[17px] sm:text-[19px] font-bold text-[#002f76] leading-tight">
                      {formatDisplayDate(selectedDate)}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDate(null)}
                  className="w-10 h-10 rounded-full bg-white/90 hover:bg-white text-[#526987] border border-[#e4ebf5] shadow-xs flex items-center justify-center font-bold text-lg transition-all hover:shadow-sm cursor-pointer shrink-0"
                  aria-label="Close"
                >
                  ✕
                </button>
              </div>

              {/* Modal Body: Events List */}
              <div className="p-4 sm:p-6 overflow-y-auto space-y-3.5 flex-1 bg-[#f9fbff]">
                {selectedDateEvents.length === 0 ? (
                  <div className="text-center py-8 px-4">
                    <span className="text-[44px] mb-2 inline-block">☀️</span>
                    <h4 className="font-fredoka text-[18px] font-bold text-[#002f76] mb-1">
                      No Events Scheduled
                    </h4>
                    <p className="text-[13px] text-[#64748b] max-w-xs mx-auto">
                      A wonderful day for joyful play, playful discovery, and growing curious minds! ✨
                    </p>
                  </div>
                ) : (
                  selectedDateEvents.map((e) => {
                    const meta = EVENT_TYPE_META[e.type] ?? {
                      color: "#0033a0",
                      bg: "#eef4ff",
                      border: "#c7d8f0",
                      emoji: "📅",
                      label: "Event",
                    };
                    return (
                      <div
                        key={e._id}
                        className="rounded-[1.4rem] border border-[#e3eaf5] p-4 sm:p-5 bg-white shadow-[0_8px_24px_rgba(16,48,96,0.06)] transition-all flex flex-col gap-4"
                      >
                        <div className="flex items-center gap-3.5">
                          <span
                            className="w-12 h-12 rounded-2xl flex items-center justify-center text-[23px] shrink-0 border shadow-inner"
                            style={{ backgroundColor: meta.bg, borderColor: meta.border }}
                          >
                            {meta.emoji}
                          </span>
                          <div className="flex-1 min-w-0">
                            <button
                              type="button"
                              onClick={() => setSelectedEvent(e)}
                              className="font-fredoka text-left text-[16px] sm:text-[17px] font-bold text-[#002f76] leading-snug hover:text-[#0050d5] transition-colors cursor-pointer"
                            >
                              {e.title}
                            </button>
                            {e.description && (
                              <p className="mt-1.5 text-[11px] sm:text-[12px] leading-relaxed text-[#71819a] line-clamp-2">
                                {e.description}
                              </p>
                            )}
                            <div className="flex flex-wrap gap-1.5 items-center mt-2">
                                <span
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-wider border"
                                  style={{
                                    color: meta.color,
                                    backgroundColor: meta.bg,
                                    borderColor: meta.border,
                                  }}
                                >
                                  {meta.emoji} {meta.label}
                                </span>
                                {(() => {
                                  const pKeys = (Array.isArray(e.programKeys) && e.programKeys.length > 0)
                                    ? e.programKeys
                                    : (e.programKey ? [e.programKey] : []);
                                  return pKeys.map((k) => {
                                    const cfg = PROGRAM_SCHEDULE_CONFIGS[k];
                                    return (
                                      <span
                                        key={k}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[9px] font-black border bg-[#f0f5ff] text-[#0033a0] border-[#c7d8f0]"
                                      >
                                        {cfg?.emoji || "🎒"} {cfg?.shortName || k}
                                      </span>
                                    );
                                  });
                                })()}
                            </div>
                          </div>
                          {e.imageUrl ? (
                            <div className="relative w-[88px] h-[72px] sm:w-[104px] sm:h-[82px] rounded-xl overflow-hidden border border-[#e5ebf5] shrink-0">
                              <EventPhotoFrame src={e.imageUrl} alt={e.title} />
                            </div>
                          ) : (
                            <div className="w-[88px] h-[72px] sm:w-[104px] sm:h-[82px] rounded-xl flex items-center justify-center text-3xl bg-gradient-to-br from-[#f3f7ff] to-[#fff7e4] border border-[#e5ebf5] shrink-0">
                              {meta.emoji}
                            </div>
                          )}
                        </div>
                        <div className="pt-3 border-t border-[#edf1f7] flex items-center justify-between gap-2 flex-wrap">
                          {e.actionUrl && (
                            <Link
                              href={e.actionUrl}
                              className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FFC107] hover:bg-[#ffb300] text-[#002f76] border-2 border-[#002f76] text-[11.5px] font-black shadow-xs transition-all active:scale-95"
                            >
                              <span>{e.actionLabel || "🎟️ Get Merry Family Celebration Pass"}</span>
                              <span aria-hidden="true">→</span>
                            </Link>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedEvent(e)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0033a0] hover:bg-[#002779] text-white text-[11px] font-bold shadow-sm hover:shadow-md transition-all cursor-pointer"
                          >
                            View Details <span aria-hidden="true">→</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openCalendarEvent(e)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-[#f5f8ff] text-[#244c8b] text-[11px] font-bold border border-[#dbe5f4] shadow-xs transition-all active:scale-95 cursor-pointer"
                          >
                            <CalendarIcon className="w-4 h-4 text-[#0033a0]" /><span>Add to Calendar</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Modal Footer - Extra bottom padding on mobile for safe area and zero cut-off */}
              <div className="px-5 sm:px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-4 bg-white border-t border-[#edf1f7] flex items-center justify-between shrink-0">
                <span className="inline-flex items-center gap-2 text-[12px] text-[#64748b] font-semibold">
                  <span className="w-2 h-2 rounded-full bg-[#4f7ee8]" />
                  {selectedDateEvents.length} event{selectedDateEvents.length === 1 ? "" : "s"}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedDate(null)}
                  className="px-5 py-2.5 rounded-xl bg-[#f2f5fa] hover:bg-[#e8eef7] border border-[#dfe7f2] text-[#28456f] text-[12px] font-bold transition-all cursor-pointer active:scale-95"
                >
                  Done
                </button>
              </div>
            </m.div>
          </div>
        )}
      </AnimatePresence>,
      document.body
    )}

      {/* ── Month Event Agenda List ── */}
      {currentEvents.length > 0 && (
        <section>
          <div className="flex items-end justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5">
              <span className="w-2.5 h-6 bg-[#0033a0] rounded-full inline-block" />
              <div>
                <h2 className="font-fredoka text-[22px] sm:text-[24px] font-bold text-[#002f76] leading-tight">
                  All Events in {monthLabel}
                </h2>
                <p className="mt-1 text-[11px] text-[#7b8aa1]">A quick look at every date this month</p>
              </div>
            </div>
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-[#e1e9f4] bg-white px-3 py-1.5 text-[10px] font-bold text-[#71819a] shadow-xs">
              {currentEvents.length} listed
            </span>
          </div>

          <div className="space-y-3">
            {currentEvents.map((e) => {
              const meta = EVENT_TYPE_META[e.type] ?? {
                color: "#0033a0",
                bg: "#eef4ff",
                border: "#c7d8f0",
                emoji: "📅",
                label: "Event",
              };
              const isSelected = e.startDate === selectedDate;
              const [, monthNumber, dayNumber] = e.startDate.split("-").map(Number);
              const eventMonth = new Date(2000, monthNumber - 1, 1).toLocaleDateString("en-US", { month: "short" });

              return (
                <button
                  type="button"
                  key={e._id}
                  onClick={() => setSelectedDate(e.startDate)}
                  className={`
                    group w-full text-left flex items-center justify-between gap-4 p-3 sm:p-4 rounded-[1.4rem] border transition-all cursor-pointer
                    ${
                      isSelected
                        ? "bg-[#f3f7ff] border-[#7da5e8] shadow-[0_8px_24px_rgba(0,51,160,0.08)]"
                        : "bg-white border-[#e4ebf5] hover:border-[#b8cbed] hover:shadow-[0_10px_28px_rgba(20,52,100,0.07)] hover:-translate-y-0.5"
                    }
                  `}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className="w-14 h-14 rounded-2xl flex flex-col items-center justify-center shrink-0 border bg-gradient-to-b from-white to-[#f4f7fc] shadow-inner"
                      style={{ borderColor: isSelected ? "#bdd0f0" : "#e7edf5" }}
                    >
                      <span className="font-fredoka text-[20px] font-bold text-[#0033a0] leading-none">{dayNumber}</span>
                      <span className="mt-1 text-[9px] font-black uppercase tracking-widest text-[#71819a]">{eventMonth}</span>
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-0.5">
                        <h4 className="font-fredoka text-[15px] font-semibold text-[#002f76] truncate">
                          {e.title}
                        </h4>
                        {e.adventureNumber && (
                          <span className="inline-flex items-center rounded-full border border-[#d8e2ff] bg-[#f2f5ff] px-2 py-0.5 text-[9px] font-black text-[#4f46e5]">
                            Adventure {e.adventureNumber}
                          </span>
                        )}
                        <span
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border"
                          style={{
                            color: meta.color,
                            backgroundColor: meta.bg,
                            borderColor: meta.border,
                          }}
                        >
                          {meta.emoji} {meta.label}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] sm:text-[12px] font-medium text-[#71819a]">
                        {formatDisplayDate(e.startDate)}
                        {e.endDate && e.endDate !== e.startDate && ` · through ${formatDisplayDate(e.endDate)}`}
                      </p>
                    </div>
                  </div>

                  <span className="w-9 h-9 rounded-full bg-[#f4f7fc] border border-[#e5ebf4] text-[#40659c] flex items-center justify-center text-lg group-hover:bg-[#0033a0] group-hover:border-[#0033a0] group-hover:text-white transition-all shrink-0">
                    ›
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Event Types Legend ── */}
      <section className="rounded-[1.7rem] border border-[#e1e9f4] bg-white p-5 sm:p-6 shadow-[0_10px_30px_rgba(20,52,100,0.05)]">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-1 mb-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#8291a8] mb-1">Explore the calendar</p>
            <h3 className="font-fredoka text-[17px] font-bold text-[#002f76]">Event Categories</h3>
          </div>
          <p className="text-[11px] text-[#8291a8]">Color-coded dates make each event easy to spot.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(Object.entries(EVENT_TYPE_META) as [CalendarEventType, typeof EVENT_TYPE_META[CalendarEventType]][])
            .filter(([t]) => t !== "suspension")
            .map(([type, meta]) => (
              <span
                key={type}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold border transition-transform hover:scale-105"
                style={{ color: meta.color, backgroundColor: meta.bg, borderColor: meta.border }}
              >
                <span>{meta.emoji}</span> {meta.label}
              </span>
            ))}
        </div>
      </section>

      {/* ── Subscribable .ics Banner ── */}
      <section className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#00265f] via-[#0033a0] to-[#1454b8] text-white p-6 sm:p-9 shadow-[0_22px_55px_rgba(0,44,125,0.2)] flex flex-col sm:flex-row items-center justify-between gap-6">
        <div className="absolute -right-12 -top-24 h-64 w-64 rounded-full bg-white/10 blur-3xl pointer-events-none" />
        <div className="absolute -left-20 -bottom-36 h-64 w-64 rounded-full bg-[#69a7ff]/15 blur-3xl pointer-events-none" />
        <div className="relative space-y-1.5 text-center sm:text-left">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-[#FFC107] text-[11px] font-black uppercase tracking-wider">
            Live Calendar Feed
          </div>
          <h3 className="font-fredoka text-[22px] sm:text-[26px] font-bold">
            Sync Directly to Your Phone
          </h3>
          <p className="text-[13px] text-blue-100 max-w-md">
            Subscribe once and automatically see playgroup events, adventure start dates, and holiday closures in Apple Calendar, Google Calendar, or Outlook.
          </p>
        </div>

        <div className="relative flex flex-col sm:flex-row items-center gap-3 shrink-0 w-full sm:w-auto">
          <a
            href={`${siteUrl}/api/calendar.ics`}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-white hover:bg-blue-50 text-[#0033a0] font-fredoka text-[14px] font-bold shadow-md hover:shadow-lg transition-all active:scale-95"
          >
            <DownloadIcon className="w-4 h-4 text-slate-600" /><span>Download .ics</span>
          </a>
          <button
            type="button"
            onClick={() => setShowSubscribeModal(true)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-[#FFC107] hover:bg-[#ffb800] text-[#0a1835] font-fredoka text-[14px] font-bold shadow-md hover:shadow-lg transition-all active:scale-95 cursor-pointer"
          >
            <span>Subscribe Feed</span>
          </button>
        </div>
      </section>
      </div>

      {/* ── Custom Subscribe to Calendar Modal (Merry Explorers Branded) ── */}
      {isClientMounted && createPortal(
        <AnimatePresence>
          {showSubscribeModal && (
            <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
              {/* Backdrop */}
              <m.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setShowSubscribeModal(false)}
                className="fixed inset-0 bg-black/50 backdrop-blur-xs transition-opacity"
              />

              {/* Modal Window */}
              <m.div
                initial={reduceMotion ? { opacity: 0 } : { scale: 0.95, opacity: 0, y: 12 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={reduceMotion ? { opacity: 0 } : { scale: 0.95, opacity: 0, y: 12 }}
                transition={{ type: "spring", damping: 25, stiffness: 350 }}
                className="relative z-10 w-full max-w-lg bg-white rounded-3xl border-2 border-[#dbe6f6] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
              >
                {/* Header */}
                <div className="px-6 py-5 bg-gradient-to-r from-[#002f76] to-[#0033a0] text-white flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <span className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center text-2xl shadow-inner border border-white/20">
                      📆
                    </span>
                    <div>
                      <h3 className="font-fredoka text-[20px] font-bold text-white leading-tight">
                        Subscribe to Calendar
                      </h3>
                      <p className="text-[12px] text-blue-100 font-medium mt-0.5">
                        Keep Merry Explorers events auto-synced with your schedule
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowSubscribeModal(false)}
                    className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center font-bold text-sm transition-colors cursor-pointer"
                    aria-label="Close"
                  >
                    ✕
                  </button>
                </div>

                {/* Options Content */}
                <div className="p-6 overflow-y-auto space-y-4">
                  <p className="text-[13px] text-[#4a5f82] font-medium leading-relaxed">
                    Choose your favorite calendar service below to automatically sync adventure starts, renewals, and holiday closures:
                  </p>

                  {/* Quick 1-Click Calendar Options */}
                  <div className="space-y-2.5">
                    {/* Google Calendar Web */}
                    <a
                      href={`https://calendar.google.com/calendar/render?cid=${encodeURIComponent(siteUrl + "/api/calendar.ics")}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-center justify-between p-3.5 rounded-2xl border-2 border-[#e2e8f0] hover:border-[#4285F4] bg-[#f8fafc] hover:bg-[#f0f6ff] transition-all"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-white shadow-xs border border-slate-200 flex items-center justify-center text-xl">
                          🌐
                        </div>
                        <div className="text-left">
                          <p className="font-fredoka text-[14px] font-bold text-[#002f76] group-hover:text-[#4285F4]">
                            Google Calendar (Web)
                          </p>
                          <p className="text-[11.5px] text-[#64748b]">
                            Opens Google Calendar directly to subscribe with zero popups
                          </p>
                        </div>
                      </div>
                      <span className="text-[12px] font-bold text-[#4285F4] px-2.5 py-1 rounded-lg bg-white border border-[#4285F4]/30 shadow-xs">
                        Connect →
                      </span>
                    </a>

                    {/* Apple Calendar / iOS / Mac */}
                    <a
                      href={`${siteUrl}/api/calendar.ics`.replace(/^https?:\/\//, "webcal://")}
                      className="group flex items-center justify-between p-3.5 rounded-2xl border-2 border-[#e2e8f0] hover:border-[#1e293b] bg-[#f8fafc] hover:bg-[#f8fafc] transition-all"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-white shadow-xs border border-slate-200 flex items-center justify-center text-xl">
                          🍎
                        </div>
                        <div className="text-left">
                          <p className="font-fredoka text-[14px] font-bold text-[#002f76] group-hover:text-[#000]">
                            Apple Calendar (iPhone & Mac)
                          </p>
                          <p className="text-[11.5px] text-[#64748b]">
                            Directly syncs with Apple Calendar app on iOS & macOS
                          </p>
                        </div>
                      </div>
                      <span className="text-[12px] font-bold text-[#1e293b] px-2.5 py-1 rounded-lg bg-white border border-slate-300 shadow-xs">
                        Subscribe →
                      </span>
                    </a>

                    {/* Outlook Web */}
                    <a
                      href={`https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(siteUrl + "/api/calendar.ics")}&name=Merry%20Explorers%20Calendar`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-center justify-between p-3.5 rounded-2xl border-2 border-[#e2e8f0] hover:border-[#0078D4] bg-[#f8fafc] hover:bg-[#f0f8ff] transition-all"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-white shadow-xs border border-slate-200 flex items-center justify-center text-xl">
                          📧
                        </div>
                        <div className="text-left">
                          <p className="font-fredoka text-[14px] font-bold text-[#002f76] group-hover:text-[#0078D4]">
                            Outlook / Microsoft 365
                          </p>
                          <p className="text-[11.5px] text-[#64748b]">
                            Adds live subscription feed into Outlook Web
                          </p>
                        </div>
                      </div>
                      <span className="text-[12px] font-bold text-[#0078D4] px-2.5 py-1 rounded-lg bg-white border border-[#0078D4]/30 shadow-xs">
                        Connect →
                      </span>
                    </a>
                  </div>

                  {/* Manual Feed URL with 1-click Copy */}
                  <div className="pt-2 border-t border-[#edf2f7] space-y-2">
                    <label className="block text-[11px] font-black uppercase tracking-wider text-[#64748b]">
                      Or Copy Calendar Feed URL (.ics):
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={`${siteUrl}/api/calendar.ics`}
                        className="flex-1 px-3 py-2 text-[12px] font-mono text-[#1e293b] bg-[#f1f5f9] rounded-xl border border-[#cbd5e1] focus:outline-none select-all"
                        onClick={(e) => (e.target as HTMLInputElement).select()}
                      />
                      <button
                        type="button"
                        onClick={handleCopyFeed}
                        className={`px-4 py-2 rounded-xl text-[12px] font-bold transition-all shadow-xs shrink-0 cursor-pointer ${
                          copiedFeed
                            ? "bg-[#16a34a] text-white"
                            : "bg-[#0033a0] hover:bg-[#002f76] text-white active:scale-95"
                        }`}
                      >
                        {copiedFeed ? "Copied!" : "Copy Link"}
                      </button>
                    </div>
                    <p className="text-[11px] text-[#94a3b8] leading-tight">
                      Paste this URL into any calendar app (Google, Apple, Outlook, etc.) that supports URL feeds.
                    </p>
                  </div>
                </div>

                {/* Footer */}
                <div className="px-6 py-3.5 bg-[#f8fafc] border-t border-[#eef2f8] flex items-center justify-between">
                  <a
                    href={`${siteUrl}/api/calendar.ics`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[12px] font-bold text-[#0033a0] hover:underline inline-flex items-center gap-1"
                  >
                    <DownloadIcon className="w-4 h-4 text-slate-600" /><span>Download .ics file</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowSubscribeModal(false)}
                    className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-[#1e293b] text-[12px] font-bold transition-colors cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </m.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}
      {selectedEvent && (
        <EventDetailModal
          event={selectedEvent}
          onClose={() => setSelectedEvent(null)}
        />
      )}
    </div>
  );
}
