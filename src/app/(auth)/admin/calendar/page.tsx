"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { AppShell } from "@/components/app-shell";
import { useAuth } from "@/lib/auth-context";
import dynamic from "next/dynamic";
import {
  CalendarEvent,
  CalendarEventType,
  CalendarVisibility,
  EVENT_TYPE_META,
  getManilaDateStr,
  addMonths,
} from "@/lib/calendar-events";
import { ProgramSessionsCalendar } from "@/components/calendar/program-sessions-calendar";
import { EventPhotoFrame } from "@/components/calendar/event-photo-frame";
import {
  PROGRAM_SCHEDULE_CONFIGS,
  ProgramSessionItem,
} from "@/lib/program-sessions";

const EmojiPicker = dynamic(() => import("emoji-picker-react"), { ssr: false });

// Programs shown as session chips on the Playgroup Calendar grid (subset only)
const SESSION_CHIP_KEYS = new Set([
  "Discovery Club: Curious Explorer",
  "Discovery Club: Creative Explorer",
  "Discovery Club: Everyday Explorer",
  "Trailblazer: Brave Explorer",
]);

function getProgramChipName(programKey: string): string {
  if (programKey.includes("Curious")) return "Curious";
  if (programKey.includes("Creative")) return "Creative";
  if (programKey.includes("Everyday")) return "Everyday";
  if (programKey.includes("Brave") || programKey.includes("Trailblazer")) return "Trailblazer";
  if (programKey.includes("Playdate")) return "Playdate";
  if (programKey.includes("Ballet")) return "Ballet";
  return programKey.replace(/^Discovery Club:\s*/, "");
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getManilaMonthStr(): string {
  return getManilaDateStr().slice(0, 7);
}

function formatDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function firstDayOfMonth(year: number, month: number): number {
  return new Date(year, month - 1, 1).getDay(); // 0=Sun
}

type EventsByDate = Record<string, CalendarEvent[]>;

function buildEventsByDate(events: CalendarEvent[]): EventsByDate {
  const map: EventsByDate = {};
  for (const e of events) {
    if (!map[e.startDate]) map[e.startDate] = [];
    map[e.startDate].push(e);
    // If multi-day, also add to intermediate dates
    if (e.endDate && e.endDate > e.startDate) {
      let cur = e.startDate;
      while (cur < e.endDate) {
        const [y, m, d] = cur.split("-").map(Number);
        const next = new Date(y, m - 1, d + 1);
        cur = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
        if (!map[cur]) map[cur] = [];
        map[cur].push(e);
      }
    }
  }
  return map;
}

// ─── Type Chip ────────────────────────────────────────────────────────────────

function TypeChip({ type }: { type: CalendarEventType }) {
  const meta = EVENT_TYPE_META[type];
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border"
      style={{ color: meta.color, backgroundColor: meta.bg, borderColor: meta.border }}
    >
      {meta.emoji} {meta.label}
    </span>
  );
}

// ─── Source Lock Badge ────────────────────────────────────────────────────────

function SourceLock({ source, sourceRef }: { source: string; sourceRef?: string }) {
  if (source === "programs") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
        🔒 Programs
        {sourceRef && (
          <a
            href="/admin/programs"
            className="ml-1 underline text-[#005cc8] hover:text-[#002f76]"
            onClick={(e) => e.stopPropagation()}
          >
            Edit
          </a>
        )}
      </span>
    );
  }
  if (source === "holiday_auto") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
        🤖 Auto-Holiday
      </span>
    );
  }
  return null;
}

// ─── Month Grid Calendar ──────────────────────────────────────────────────────

function MonthGrid({
  yearMonth,
  eventsByDate,
  today,
  onDayClick,
  sessionsByDate,
  showSessions,
}: {
  yearMonth: string;
  eventsByDate: EventsByDate;
  today: string;
  onDayClick: (dateStr: string, events: CalendarEvent[]) => void;
  sessionsByDate?: Record<string, ProgramSessionItem[]>;
  showSessions?: boolean;
}) {
  const [year, month] = yearMonth.split("-").map(Number);
  const days = daysInMonth(year, month);
  const firstDay = firstDayOfMonth(year, month);

  const cells: (string | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: days }, (_, i) =>
      `${year}-${String(month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`
    ),
  ];

  // Pad to complete rows
  while (cells.length % 7 !== 0) cells.push(null);

  const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  return (
    <div>
      {/* Day of week headers */}
      <div className="grid grid-cols-7 mb-1">
        {DOW.map((d) => (
          <div key={d} className="text-center text-[10px] font-black uppercase tracking-wider text-[#9aa3b2] py-1">
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-px bg-[#e8edf5] rounded-2xl overflow-hidden border border-[#e8edf5]">
        {cells.map((dateStr, idx) => {
          if (!dateStr) {
            return <div key={`empty-${idx}`} className="bg-[#f8faff] min-h-[92px] sm:min-h-[112px]" />;
          }

          const dayEvents = eventsByDate[dateStr] || [];
          const isToday = dateStr === today;
          const dayNum = parseInt(dateStr.split("-")[2], 10);
          const isSunday = idx % 7 === 0;

          // Session chips (only the 4 target programs)
          const daySessions = showSessions && sessionsByDate
            ? (sessionsByDate[dateStr] || []).filter((s) => SESSION_CHIP_KEYS.has(s.programKey))
            : [];

          return (
            <button
              key={dateStr}
              onClick={() => onDayClick(dateStr, dayEvents)}
              className={`
                relative bg-white min-h-[92px] sm:min-h-[112px] p-2 text-left
                hover:bg-[#f0f5ff] transition-colors group
                ${isSunday ? "bg-[#fafafa]" : ""}
              `}
            >
              <span
                className={`
                  inline-flex items-center justify-center w-6 h-6 rounded-full text-[12px] font-black mb-1
                  ${isToday ? "bg-[#0033a0] text-white" : "text-[#002f76]"}
                  ${isSunday && !isToday ? "text-[#dc2626]" : ""}
                `}
              >
                {dayNum}
              </span>

              {/* Event dots / chips */}
              <div className="flex flex-col gap-0.5">
                {dayEvents.slice(0, 2).map((e, i) => {
                  const meta = EVENT_TYPE_META[e.type];
                  const pKeys = (Array.isArray(e.programKeys) && e.programKeys.length > 0)
                    ? e.programKeys
                    : (e.programKey ? [e.programKey] : []);
                  const progConfigs = pKeys.map((k) => PROGRAM_SCHEDULE_CONFIGS[k]).filter(Boolean);
                  const emojis = progConfigs.map((c) => c.emoji);
                  const displayEmoji = emojis.length > 0 ? emojis.join("") : meta.emoji;
                  const progNames = progConfigs.map((c) => c.shortName);
                  const progSuffix = progNames.length > 0 ? ` (${progNames.join(", ")})` : "";
                  return (
                    <div
                      key={`${e._id}-${i}`}
                      className="truncate text-[9.5px] sm:text-[10px] font-bold px-1.5 py-1 rounded-md"
                      style={{ backgroundColor: meta.bg, color: meta.color }}
                      title={`${e.title}${e.adventureNumber ? ` · Adventure ${e.adventureNumber} · ${String(e.startDate).slice(0, 4)}` : ""}${progSuffix}`}
                    >
                      {displayEmoji} {e.title}{e.adventureNumber ? ` · Adv ${e.adventureNumber} · ${String(e.startDate).slice(0, 4)}` : ""}
                    </div>
                  );
                })}
                {dayEvents.length > 2 && (
                  <div className="text-[9px] font-bold text-[#5a6e8c] px-1">
                    +{dayEvents.length - 2} more events
                  </div>
                )}

                {/* Program session chips - bold, high-contrast session badge */}
                {daySessions.slice(0, 2).map((s, i) => {
                  const cfg = PROGRAM_SCHEDULE_CONFIGS[s.programKey];
                  const chipName = getProgramChipName(s.programKey);
                  return (
                    <div
                      key={`sess-${s.programKey}-adv${s.adventureNumber}-${s.sessionNumber}-${i}`}
                      className="flex items-center justify-between gap-1 px-1.5 py-0.5 rounded-md border shadow-2xs transition-all hover:scale-[1.01]"
                      style={{
                        backgroundColor: cfg?.bg ?? "#f0f5ff",
                        color: cfg?.color ?? "#0033a0",
                        borderColor: cfg?.border ?? "#c7d8f0",
                      }}
                      title={`${s.programShortName} · Adventure ${s.adventureNumber} · ${s.dateStr.slice(0, 4)} · Session ${s.sessionNumber} of ${s.totalSessions}`}
                    >
                      <div className="flex items-center gap-1 min-w-0 truncate">
                        <span className="text-[10px] shrink-0 leading-none">{cfg?.emoji || "🎒"}</span>
                        <span className="truncate font-black text-[9px] sm:text-[10px] tracking-tight">{chipName}</span>
                        {s.isMakeUp && (
                          <span
                            className="shrink-0 text-[8.5px]"
                            title={`Make-Up Session${s.makeUpReason ? `: ${s.makeUpReason}` : ""}`}
                          >
                            🔄
                          </span>
                        )}
                      </div>
                      <span
                        className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded font-black bg-white/95 border shadow-2xs"
                        style={{ borderColor: cfg?.border ?? "#cbd5e1" }}
                      >
                        {s.adventureNumber ? (
                          <span className="text-[7.5px] font-black text-indigo-700 tracking-tight mr-0.5">
                            Adv {s.adventureNumber} · {s.dateStr.slice(0, 4)} ·
                          </span>
                        ) : null}
                        <span className="text-[7.5px] font-extrabold uppercase opacity-60">S</span>
                        <span
                          className="text-[11px] sm:text-[12px] font-black leading-none"
                          style={{ color: cfg?.color ?? "#0033a0" }}
                        >
                          {s.sessionNumber}
                        </span>
                        <span className="text-[8px] font-bold text-slate-400">/{s.totalSessions}</span>
                      </span>
                    </div>
                  );
                })}
                {daySessions.length > 2 && (
                  <div className="text-[9px] font-bold text-[#5a6e8c] px-1">
                    +{daySessions.length - 2} more sessions
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ─── Event Form Modal ─────────────────────────────────────────────────────────

const AVAILABLE_PROGRAMS: { value: string; label: string; short: string; emoji: string; schedule: string }[] = [
  { value: "Discovery Club: Curious Explorer", label: "Curious Explorer", short: "Curious", emoji: "🔎", schedule: "Mon & Wed" },
  { value: "Discovery Club: Creative Explorer", label: "Creative Explorer", short: "Creative", emoji: "🎨", schedule: "Tue, Thu, Fri" },
  { value: "Discovery Club: Everyday Explorer", label: "Everyday Explorer", short: "Everyday", emoji: "🌈", schedule: "Mon–Fri" },
  { value: "Trailblazer: Brave Explorer", label: "Trailblazer: Brave Explorer", short: "Trailblazer", emoji: "🏕️", schedule: "Mon–Fri" },
  { value: "Saturday Playdate", label: "Saturday Playdate", short: "Playdate", emoji: "🛝", schedule: "Saturdays" },
  { value: "Ballet", label: "Ballet", short: "Ballet", emoji: "🩰", schedule: "Saturdays" },
  { value: "Virtual Tutorial", label: "Virtual Tutorial", short: "Virtual", emoji: "💻", schedule: "Flexible" },
];

const PROGRAM_EVENT_OPTIONS = [
  { value: "", label: "🎈 All Programs (Playgroup-Wide)", emoji: "🎒" },
  ...AVAILABLE_PROGRAMS.map((p) => ({ value: p.value, label: `${p.emoji} ${p.label} (${p.schedule})`, emoji: p.emoji })),
];

const ADVENTURE_PROGRAM_KEYS = new Set([
  "Discovery Club: Curious Explorer",
  "Discovery Club: Creative Explorer",
  "Discovery Club: Everyday Explorer",
  "Trailblazer: Brave Explorer",
]);

const EVENT_TYPE_OPTIONS: { value: CalendarEventType; label: string; emoji: string }[] = [
  { value: "holiday", label: "Holiday", emoji: "🎉" },
  { value: "suspension", label: "Class Suspension", emoji: "🚫" },
  { value: "merry_event", label: "Merry Event (Parents invited)", emoji: "🌟" },
  { value: "main_event", label: "Main Event (Staff only)", emoji: "🏫" },
  { value: "registration_open", label: "Registration Opens", emoji: "📝" },
  { value: "renewal", label: "Renewal Window", emoji: "🔄" },
  { value: "adventure_start", label: "Adventure Start", emoji: "🗺️" },
];

function EventFormModal({
  initial,
  onClose,
  onSave,
  saving,
}: {
  initial?: Partial<CalendarEvent> & { defaultDate?: string };
  onClose: () => void;
  onSave: (data: Partial<CalendarEvent>) => Promise<void>;
  saving: boolean;
}) {
  const { user } = useAuth();
  const [title, setTitle] = useState(initial?.title || "");
  const [type, setType] = useState<CalendarEventType>(initial?.type || "merry_event");
  const initialKeys = useMemo(() => {
    if (Array.isArray(initial?.programKeys) && initial.programKeys.length > 0) {
      return initial.programKeys.filter(Boolean);
    }
    if (initial?.programKey && typeof initial.programKey === "string" && initial.programKey.trim()) {
      return [initial.programKey.trim()];
    }
    return [];
  }, [initial]);
  const [programKeys, setProgramKeys] = useState<string[]>(initialKeys);
  const [programAdventures, setProgramAdventures] = useState<Record<string, number>>({});
  const [isProgramDropdownOpen, setIsProgramDropdownOpen] = useState(false);
  const programDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/renewal-settings")
      .then((response) => response.json())
      .then((data) => {
        if (!active || !Array.isArray(data.programs)) return;
        const adventures: Record<string, number> = {};
        for (const program of data.programs) {
          if (ADVENTURE_PROGRAM_KEYS.has(program.programKey) && Number.isInteger(program.currentAdventure)) {
            adventures[program.programKey] = program.currentAdventure;
          }
        }
        setProgramAdventures(adventures);
      })
      .catch((err) => console.error("[calendar] load program adventure links:", err));
    return () => { active = false; };
  }, []);

  const selectedAdventureNumber = useMemo(() => {
    const linkedProgram = programKeys.find((key) => ADVENTURE_PROGRAM_KEYS.has(key));
    if (linkedProgram) return programAdventures[linkedProgram] ?? null;
    if (programKeys.length > 0) return null;
    return programAdventures["Discovery Club: Curious Explorer"] ?? null;
  }, [programAdventures, programKeys]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (programDropdownRef.current && !programDropdownRef.current.contains(event.target as Node)) {
        setIsProgramDropdownOpen(false);
      }
    }
    if (isProgramDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [isProgramDropdownOpen]);

  const toggleProgram = (progValue: string) => {
    if (programKeys.includes(progValue)) {
      setProgramKeys(programKeys.filter((k) => k !== progValue));
    } else {
      setProgramKeys([...programKeys, progValue]);
    }
  };

  const selectAllPrograms = () => {
    setProgramKeys(AVAILABLE_PROGRAMS.map((p) => p.value));
  };

  const resetToPlaygroupWide = () => {
    setProgramKeys([]);
  };

  const [startDate, setStartDate] = useState(initial?.startDate || initial?.defaultDate || "");
  const [endDate, setEndDate] = useState(initial?.endDate || "");
  const [visibility, setVisibility] = useState<CalendarVisibility>(initial?.visibility || "public");
  const [description, setDescription] = useState(initial?.description || "");
  const [showDescriptionEmojiPicker, setShowDescriptionEmojiPicker] = useState(false);
  const descriptionInputRef = useRef<HTMLTextAreaElement>(null);
  const descriptionSelectionRef = useRef({ start: 0, end: 0 });
  const [instructions, setInstructions] = useState(initial?.instructions || "");
  const [actionUrl, setActionUrl] = useState(initial?.actionUrl || "");
  const [actionLabel, setActionLabel] = useState(initial?.actionLabel || "");
  const [notes, setNotes] = useState(initial?.notes || "");
  const [imageUrl, setImageUrl] = useState(initial?.imageUrl || "");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [error, setError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setError("Please select an image file (PNG, JPG, WebP)");
      return;
    }

    if (file.size > 8 * 1024 * 1024) {
      setError("Image size must be under 8MB");
      return;
    }

    setUploadingImage(true);
    setError("");

    try {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64 = reader.result as string;
          const token = await user?.getIdToken();
          const res = await fetch("/api/upload-photo", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ base64 }),
          });

          const data = await res.json();
          if (data.url) {
            setImageUrl(data.url);
          } else {
            setError(data.error || "Failed to upload image");
          }
        } catch {
          setError("Failed to upload image");
        } finally {
          setUploadingImage(false);
        }
      };
      reader.readAsDataURL(file);
    } catch {
      setError("Error reading file");
      setUploadingImage(false);
    }
  };

  const insertDescriptionEmoji = (emoji: string) => {
    const { start, end } = descriptionSelectionRef.current;
    const nextDescription = `${description.slice(0, start)}${emoji}${description.slice(end)}`;
    const nextPosition = start + emoji.length;
    setDescription(nextDescription);
    descriptionSelectionRef.current = { start: nextPosition, end: nextPosition };
    setShowDescriptionEmojiPicker(false);
    requestAnimationFrame(() => {
      descriptionInputRef.current?.focus();
      descriptionInputRef.current?.setSelectionRange(nextPosition, nextPosition);
    });
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) { setError("Event title is required"); return; }
    if (!startDate) { setError("Start date is required"); return; }
    setError("");
    await onSave({
      title: title.trim(),
      type,
      startDate,
      endDate: endDate || undefined,
      visibility,
      programKeys: programKeys.length > 0 ? programKeys : [],
      programKey: programKeys.length > 0 ? programKeys[0] : null,
      adventureNumber: selectedAdventureNumber ?? undefined,
      description: description.trim() || undefined,
      instructions: instructions.trim() || undefined,
      actionUrl: actionUrl.trim() || undefined,
      actionLabel: actionLabel.trim() || undefined,
      notes: notes.trim() || undefined,
      imageUrl: imageUrl.trim() || undefined,
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-xs transition-opacity"
        onClick={() => !saving && onClose()}
      />

      {/* Modal Dialog */}
      <div className="relative bg-white rounded-t-[2rem] rounded-b-none sm:rounded-3xl shadow-[0_-8px_40px_rgba(0,0,0,0.15)] sm:shadow-2xl w-full sm:max-w-2xl z-10 max-h-[94dvh] sm:max-h-[92vh] flex flex-col overflow-hidden border-t border-[#dbe6f6] sm:border">
        {/* Header */}
        <div className="px-4 sm:px-8 py-4 sm:py-5 border-b border-[#edf2f7] flex items-center justify-between shrink-0 bg-gradient-to-r from-white via-white to-[#fbfdff]">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#eef4ff] text-[#0033a0] flex items-center justify-center text-xl font-bold border border-[#d6e7ff] shadow-xs">
              🗓️
            </div>
            <div>
              <h2 className="text-[19px] sm:text-[20px] font-black text-[#002f76] leading-tight">
                {initial?._id ? "Edit Calendar Event" : "Add Calendar Event"}
              </h2>
              <p className="text-[12px] font-medium text-[#64748b]">
                Set dates, add photos, write public event details, or save internal notes.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            disabled={saving}
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-[#5a6e8c] hover:text-[#002f76] flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Close"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} id="calendar-event-form" className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-8 py-5 sm:py-6 space-y-6">
          {/* Section 1: Title & Category */}
          <div className="space-y-4">
            <div>
              <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#002f76] mb-1.5">
                Event Title <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Adventure 3 Starts, Christmas Playdate, Family Sports Day..."
                className="w-full rounded-2xl border-2 border-[#e2e8f0] bg-[#f8faff] px-4 py-3 text-[14px] font-bold text-[#002f76] outline-none focus:border-[#0050d5] focus:bg-white transition-all shadow-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#002f76] mb-2">
                Event Type <span className="text-red-500">*</span>
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {EVENT_TYPE_OPTIONS.map((opt) => {
                  const meta = EVENT_TYPE_META[opt.value];
                  const isSelected = type === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setType(opt.value)}
                      className={`flex items-center gap-2 px-3.5 py-2.5 rounded-2xl border-2 text-[12px] font-bold transition-all text-left cursor-pointer ${
                        isSelected
                          ? "border-[#0050d5] bg-[#eef4ff] text-[#002f76] shadow-sm ring-2 ring-[#0050d5]/15"
                          : "border-[#e2e8f0] bg-white text-[#5a6e8c] hover:border-[#c7d8f0] hover:bg-[#fafcff]"
                      }`}
                    >
                      <span className="text-base">{opt.emoji}</span>
                      <span className="truncate flex-1">{meta.label}</span>
                      {isSelected && <span className="text-[#0050d5] text-xs font-black">✓</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Applicable Programs Multi-Select */}
            <div className="pt-2 border-t border-[#edf2f7]" ref={programDropdownRef}>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#002f76]">
                  Applicable Programs <span className="font-normal text-[#64748b] normal-case tracking-normal">(optional)</span>
                </label>
                <span className={`text-[10.5px] font-bold px-2.5 py-0.5 rounded-full border transition-all ${
                  programKeys.length === 0
                    ? "bg-slate-50 text-slate-600 border-slate-200"
                    : "bg-[#eef4ff] text-[#0033a0] border-[#c7d8f0]"
                }`}>
                  {programKeys.length === 0
                    ? "🎈 Playgroup-Wide"
                    : programKeys.length === 1
                    ? "🎯 1 Program Selected"
                    : `🎯 ${programKeys.length} Programs Selected`}
                </span>
              </div>

              {/* Multi-Select Trigger Button */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsProgramDropdownOpen(!isProgramDropdownOpen)}
                  className="w-full rounded-2xl border-2 border-[#e2e8f0] bg-[#f8faff] px-4 py-3 text-[13px] font-bold text-[#002f76] outline-none hover:border-[#c7d8f0] focus:border-[#0050d5] focus:bg-white transition-all shadow-xs flex items-center justify-between cursor-pointer text-left"
                >
                  <div className="flex items-center gap-2 truncate pr-2">
                    {programKeys.length === 0 ? (
                      <span className="flex items-center gap-2 text-[#002f76]">
                        <span className="text-base">🎈</span>
                        <span>All Programs (Playgroup-Wide)</span>
                      </span>
                    ) : programKeys.length === 1 ? (
                      (() => {
                        const p = AVAILABLE_PROGRAMS.find((o) => o.value === programKeys[0]);
                        return (
                          <span className="flex items-center gap-2 text-[#002f76] truncate">
                            <span className="text-base">{p?.emoji || "🎯"}</span>
                            <span className="truncate">{p?.label || programKeys[0]} ({p?.schedule})</span>
                          </span>
                        );
                      })()
                    ) : (
                      <span className="flex items-center gap-2 text-[#002f76] truncate">
                        <span className="text-base shrink-0">
                          {programKeys.map((k) => AVAILABLE_PROGRAMS.find((p) => p.value === k)?.emoji || "🎯").slice(0, 4).join(" ")}
                          {programKeys.length > 4 ? "..." : ""}
                        </span>
                        <span className="font-black text-[#0050d5] shrink-0">
                          {programKeys.length} programs selected
                        </span>
                        <span className="text-slate-400 font-normal text-xs truncate">
                          ({programKeys.map((k) => AVAILABLE_PROGRAMS.find((p) => p.value === k)?.short || k).join(", ")})
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="text-[#002f76] text-xs font-black shrink-0 ml-2">
                    {isProgramDropdownOpen ? "▲" : "▼"}
                  </div>
                </button>

                {/* Dropdown Menu (Multi-select popup) */}
                {isProgramDropdownOpen && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white rounded-2xl border-2 border-[#c7d8f0] shadow-2xl p-2.5 max-h-72 overflow-y-auto animate-in fade-in slide-in-from-top-1 duration-150">
                    {/* Option: Playgroup-Wide */}
                    <button
                      type="button"
                      onClick={() => {
                        resetToPlaygroupWide();
                        setIsProgramDropdownOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer ${
                        programKeys.length === 0
                          ? "bg-[#eef4ff] text-[#002f76] font-black border border-[#c7d8f0]"
                          : "hover:bg-slate-50 text-[#5a6e8c] font-bold"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="text-base">🎈</span>
                        <div>
                          <div className="text-[12.5px] leading-tight font-black text-[#002f76]">
                            All Programs (Playgroup-Wide)
                          </div>
                          <div className="text-[10px] text-[#8ca0ba] font-medium">
                            Applies center-wide to all children &amp; programs
                          </div>
                        </div>
                      </div>
                      {programKeys.length === 0 && (
                        <span className="w-5 h-5 rounded-full bg-[#0050d5] text-white flex items-center justify-center text-[10px] font-black shrink-0">
                          ✓
                        </span>
                      )}
                    </button>

                    {/* Quick Action Bar */}
                    <div className="flex items-center justify-between px-2 pt-2.5 pb-1 border-t border-[#edf2f7] mt-1.5">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#8ca0ba]">
                        Select specific programs ({programKeys.length}/7):
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={selectAllPrograms}
                          className="text-[10.5px] font-bold text-[#0050d5] hover:underline cursor-pointer"
                        >
                          Select All
                        </button>
                        <span className="text-[#cbd5e1] text-[10px]">·</span>
                        <button
                          type="button"
                          onClick={resetToPlaygroupWide}
                          className="text-[10.5px] font-bold text-[#64748b] hover:text-red-500 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    {/* Checkbox Rows */}
                    <div className="space-y-1">
                      {AVAILABLE_PROGRAMS.map((prog) => {
                        const isChecked = programKeys.includes(prog.value);
                        return (
                          <button
                            key={prog.value}
                            type="button"
                            onClick={() => toggleProgram(prog.value)}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-left transition-all cursor-pointer ${
                              isChecked
                                ? "bg-[#f0f7ff] text-[#002f76] font-bold border border-[#bae0fd]"
                                : "hover:bg-slate-50 text-[#475569] font-medium"
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                  isChecked
                                    ? "bg-[#0050d5] border-[#0050d5] text-white"
                                    : "border-[#cbd5e1] bg-white"
                                }`}
                              >
                                {isChecked && <span className="text-[10px] font-black leading-none">✓</span>}
                              </div>
                              <span className="text-base shrink-0">{prog.emoji}</span>
                              <div className="truncate">
                                <span className="text-[12px] font-bold text-[#002f76] mr-1.5">{prog.label}</span>
                                <span className="text-[10.5px] text-[#64748b] font-medium">({prog.schedule})</span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Done button footer */}
                    <div className="pt-2 border-t border-[#edf2f7] mt-1.5 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setIsProgramDropdownOpen(false)}
                        className="px-3.5 py-1.5 rounded-xl bg-[#0050d5] hover:bg-[#003ea8] text-white text-[11.5px] font-bold shadow-xs cursor-pointer"
                      >
                        ✓ Done
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Active Program Pills with remove button */}
              {programKeys.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  <span className="text-[10px] font-extrabold text-[#8ca0ba] uppercase tracking-wider">Active:</span>
                  {programKeys.map((pk) => {
                    const prog = AVAILABLE_PROGRAMS.find((p) => p.value === pk);
                    return (
                      <span
                        key={pk}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-bold border bg-[#eef4ff] text-[#002f76] border-[#c7d8f0] shadow-xs"
                      >
                        <span>{prog?.emoji || "🎒"}</span>
                        <span>{prog?.short || pk}</span>
                        <button
                          type="button"
                          onClick={() => toggleProgram(pk)}
                          className="w-3.5 h-3.5 rounded-full hover:bg-[#d6e7ff] text-[#0050d5] flex items-center justify-center font-black text-xs leading-none transition-colors ml-0.5 cursor-pointer"
                          title="Remove this program"
                        >
                          ×
                        </button>
                      </span>
                    );
                  })}
                  <button
                    type="button"
                    onClick={resetToPlaygroupWide}
                    className="text-[10.5px] font-bold text-[#64748b] hover:text-red-500 underline ml-1 cursor-pointer"
                  >
                    Reset to Playgroup-Wide
                  </button>
                </div>
              ) : (
                <p className="text-[10.5px] text-[#9aa3b2] mt-1">
                  Applies to the entire playgroup. Click above to select one or multiple specific programs.
                </p>
              )}

              {selectedAdventureNumber ? (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#d9e5ff] bg-gradient-to-r from-[#f5f8ff] to-white px-3 py-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-base shadow-xs">🗺️</span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#8191aa]">Linked adventure</p>
                    <p className="text-[12px] font-black text-[#0033a0]">Adventure {selectedAdventureNumber} <span className="font-medium text-[#718096]">· from Programs settings</span></p>
                  </div>
                  <span className="ml-auto rounded-full border border-[#c7d8f0] bg-white px-2 py-1 text-[9.5px] font-bold text-[#536782]">
                    {programKeys.length ? "Selected program" : "Playgroup cycle"}
                  </span>
                </div>
              ) : programKeys.length > 0 ? (
                <p className="mt-2 text-[10.5px] text-[#8a98ad]">The selected program does not use adventure cycles.</p>
              ) : null}
            </div>
          </div>

          {/* Section 2: Dates & Audience */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#edf2f7]">
            {/* Dates */}
            <div className="space-y-3">
              <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#002f76]">
                Schedule &amp; Dates <span className="text-red-500">*</span>
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <span className="text-[10px] font-bold text-[#718096] uppercase mb-1 block">Start Date</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-xl border-2 border-[#e2e8f0] bg-[#f8faff] px-3 py-2 text-[12.5px] font-bold text-[#002f76] outline-none focus:border-[#0050d5] focus:bg-white transition-all"
                  />
                </div>
                <div>
                  <span className="text-[10px] font-bold text-[#718096] uppercase mb-1 block">End Date (opt)</span>
                  <input
                    type="date"
                    value={endDate}
                    min={startDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full rounded-xl border-2 border-[#e2e8f0] bg-[#f8faff] px-3 py-2 text-[12.5px] font-bold text-[#002f76] outline-none focus:border-[#0050d5] focus:bg-white transition-all"
                  />
                </div>
              </div>
              <p className="text-[10.5px] text-[#9aa3b2]">Leave end date empty for 1-day events.</p>
            </div>

            {/* Visibility */}
            <div className="space-y-3">
              <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#002f76]">
                Audience Visibility <span className="text-red-500">*</span>
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setVisibility("public")}
                  className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    visibility === "public"
                      ? "border-[#0050d5] bg-[#eef4ff] text-[#002f76] ring-2 ring-[#0050d5]/15"
                      : "border-[#e2e8f0] bg-white text-[#5a6e8c] hover:border-[#c7d8f0]"
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-black text-[12px] mb-0.5">
                    <span>🌐</span> Public
                  </div>
                  <p className="text-[10px] text-[#718096] leading-tight">Shown to parents on website</p>
                </button>

                <button
                  type="button"
                  onClick={() => setVisibility("internal")}
                  className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    visibility === "internal"
                      ? "border-[#0050d5] bg-[#eef4ff] text-[#002f76] ring-2 ring-[#0050d5]/15"
                      : "border-[#e2e8f0] bg-white text-[#5a6e8c] hover:border-[#c7d8f0]"
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-black text-[12px] mb-0.5">
                    <span>🔒</span> Internal
                  </div>
                  <p className="text-[10px] text-[#718096] leading-tight">Staff and admin eyes only</p>
                </button>
              </div>
              <p className="text-[10.5px] text-[#9aa3b2]">
                {visibility === "public" ? "Visible on landing page & calendar feed." : "Hidden from public website."}
              </p>
            </div>
          </div>

          {/* Section 3: Public Event Description (NEW!) */}
          <div className="pt-2 border-t border-[#edf2f7] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#002f76]">
                Event Description <span className="font-normal text-[#64748b] normal-case tracking-normal">(shown to parents)</span>
              </label>
              <div className="flex items-center gap-2 shrink-0">
                <span className="hidden sm:inline text-[10px] font-bold text-[#0050d5] bg-[#eef4ff] px-2 py-0.5 rounded-md border border-[#c7d8f0]">
                  📢 Appears in Event Details Modal
                </span>
              </div>
            </div>
            <div className="relative">
              <textarea
                ref={descriptionInputRef}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  descriptionSelectionRef.current = {
                    start: e.currentTarget.selectionStart,
                    end: e.currentTarget.selectionEnd,
                  };
                }}
                onSelect={(e) => {
                  descriptionSelectionRef.current = {
                    start: e.currentTarget.selectionStart,
                    end: e.currentTarget.selectionEnd,
                  };
                }}
                rows={3}
                placeholder="e.g. Join us for a fun-filled morning of interactive storytelling, music, and playful exploration! All curious explorers and families are warmly invited."
                className="w-full rounded-2xl border-2 border-[#e2e8f0] bg-[#f8faff] px-4 py-3 pb-12 text-[13px] font-medium text-[#002f76] outline-none focus:border-[#0050d5] focus:bg-white transition-all resize-none shadow-xs"
              />
              <div className="absolute bottom-2.5 right-2.5 z-10">
                <button
                  type="button"
                  onClick={() => setShowDescriptionEmojiPicker((open) => !open)}
                  aria-label="Pick an emoji for the event description"
                  aria-expanded={showDescriptionEmojiPicker}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#c7d8f0] bg-white/95 px-2.5 py-1 text-[11px] font-bold text-[#0050d5] shadow-xs hover:bg-[#eef4ff] transition-colors"
                >
                  😊 <span className="hidden sm:inline">Add emoji</span>
                </button>
                {showDescriptionEmojiPicker && (
                  <div className="absolute right-0 bottom-full mb-2 z-[60]">
                    <EmojiPicker
                      onEmojiClick={(emojiData) => insertDescriptionEmoji(emojiData.emoji)}
                      width={300}
                      height={350}
                    />
                  </div>
                )}
              </div>
            </div>
            <p className="text-[10.5px] text-[#9aa3b2]">
              Parents see this when they click the event card on the homepage to read details.
            </p>
          </div>

          <div className="pt-2 border-t border-[#edf2f7] space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#002f76]">
                Event Instructions <span className="font-normal text-[#64748b] normal-case tracking-normal">(shown on both calendars)</span>
              </label>
              <span className="text-[10px] font-bold text-[#0050d5] bg-[#eef4ff] px-2 py-0.5 rounded-md border border-[#c7d8f0]">
                📌 Public event details
              </span>
            </div>
            <textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              rows={3}
              placeholder="e.g. Please bring a water bottle, arrive 10 minutes early, or wear comfortable clothes."
              className="w-full rounded-2xl border-2 border-[#e2e8f0] bg-[#f8faff] px-4 py-3 text-[13px] font-medium text-[#002f76] outline-none focus:border-[#0050d5] focus:bg-white transition-all resize-y shadow-xs"
            />
            <p className="text-[10.5px] text-[#9aa3b2]">Parents can read these instructions from the event details on the public calendar.</p>
          </div>

          <div className="pt-2 border-t border-[#edf2f7] grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#002f76] mb-1">
                Action Button Link <span className="font-normal text-[#64748b] normal-case">(optional)</span>
              </label>
              <input
                type="text"
                value={actionUrl}
                onChange={(e) => setActionUrl(e.target.value)}
                placeholder="e.g. /christmas-party"
                className="w-full rounded-xl border-2 border-[#e2e8f0] bg-[#f8faff] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#002f76] outline-none focus:border-[#0050d5] focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#002f76] mb-1">
                Action Button Label <span className="font-normal text-[#64748b] normal-case">(optional)</span>
              </label>
              <input
                type="text"
                value={actionLabel}
                onChange={(e) => setActionLabel(e.target.value)}
                placeholder="e.g. Get Merry Family Celebration Pass 🎟️"
                className="w-full rounded-xl border-2 border-[#e2e8f0] bg-[#f8faff] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#002f76] outline-none focus:border-[#0050d5] focus:bg-white"
              />
            </div>
          </div>

          {/* Section 4: Event Photo / Banner (Optional) */}
          <div className="pt-2 border-t border-[#edf2f7] space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#002f76]">
                📸 Event Photo <span className="font-normal text-[#9aa3b2] normal-case tracking-normal">(optional)</span>
              </label>
              <span className="text-[10px] font-bold text-[#64748b] bg-[#f1f5f9] px-2 py-0.5 rounded-md border border-[#e2e8f0]">
                Square (1080×1080) or Presentation (1920×1080)
              </span>
            </div>

            {imageUrl ? (
              <div className="rounded-2xl border-2 border-[#c7d8f0] bg-[#f8faff] p-3 space-y-2">
                <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shadow-sm">
                  <EventPhotoFrame src={imageUrl} alt="Event Preview" />
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setImageUrl("")}
                      className="px-3 py-1 rounded-lg bg-black/70 hover:bg-red-600 text-white text-[11px] font-bold backdrop-blur-xs transition-colors cursor-pointer"
                    >
                      ✕ Remove Photo
                    </button>
                  </div>
                  <div className="absolute bottom-2.5 left-2.5 bg-black/60 backdrop-blur-xs text-white text-[10.5px] font-bold px-2.5 py-1 rounded-lg">
                    ✨ Photo Attached
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border-2 border-dashed border-[#cbd5e1] bg-[#f8faff] p-4 space-y-3">
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleImageFileChange}
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                />
                <div className="flex flex-col sm:flex-row items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingImage}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-[#eef4ff] text-[#0033a0] text-[12.5px] font-bold border-2 border-[#c7d8f0] shadow-xs transition-all active:scale-95 cursor-pointer"
                  >
                    {uploadingImage ? (
                      <>
                        <span className="h-3.5 w-3.5 rounded-full border-2 border-[#0033a0]/30 border-t-[#0033a0] animate-spin" />
                        Uploading...
                      </>
                    ) : (
                      <>
                        <span>📁</span> Upload Photo
                      </>
                    )}
                  </button>

                  <span className="text-[11px] text-[#94a3b8] font-bold">or</span>

                  <input
                    type="url"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="Paste image URL (https://...)"
                    className="flex-1 w-full px-3.5 py-2.5 text-[12px] font-medium text-[#002f76] bg-white rounded-xl border border-[#cbd5e1] outline-none focus:border-[#0050d5]"
                  />
                </div>
                <p className="text-[10.5px] text-[#9aa3b2] leading-tight">
                  Supports social square posts (1080×1080) and widescreen presentation banners (1920×1080). If left empty, our default playful event illustration is automatically used.
                </p>
              </div>
            )}
          </div>

          {/* Section 5: Internal Staff Notes (Optional) */}
          <div className="pt-2 border-t border-[#edf2f7] space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-[11px] font-extrabold uppercase tracking-widest text-[#5a6e8c]">
                Internal Notes <span className="font-normal text-[#9aa3b2] normal-case tracking-normal">(admin only)</span>
              </label>
              <span className="text-[10px] font-bold text-[#64748b]">🔒 Not visible to parents</span>
            </div>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="Teacher rosters, materials to prepare, or internal reminders."
              className="w-full rounded-2xl border-2 border-[#e2e8f0] bg-[#f8faff] px-4 py-2.5 text-[12.5px] font-medium text-[#002f76] outline-none focus:border-[#0050d5] focus:bg-white transition-all resize-none"
            />
          </div>
        </form>

        {/* Footer Actions (Sticky at bottom, never cut off) */}
        <div className="shrink-0 px-4 sm:px-8 py-3 sm:py-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-4 bg-[#f8faff] border-t border-[#e2e8f0] flex items-center justify-between gap-3">
          <div>
            {error ? (
              <p className="text-[12px] font-bold text-red-600 bg-red-50 rounded-xl px-3 py-1.5 border border-red-200">
                ⚠️ {error}
              </p>
            ) : (
              <span className="text-[11px] text-[#94a3b8] hidden sm:inline">
                Changes will sync across the calendar.
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-5 py-2.5 rounded-xl border-2 border-[#e2e8f0] bg-white text-[13px] font-bold text-[#5a6e8c] hover:bg-[#f0f4f9] hover:text-[#002f76] transition-all disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="calendar-event-form"
              disabled={saving}
              className="px-6 py-2.5 rounded-xl bg-[#0033a0] hover:bg-[#002270] text-[13px] font-bold text-white transition-all disabled:opacity-60 flex items-center justify-center gap-2 shadow-md hover:shadow-lg active:scale-95 cursor-pointer"
            >
              {saving ? (
                <>
                  <span className="h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                  Saving...
                </>
              ) : (
                <>{initial?._id ? "Save Changes" : "✚ Add Event"}</>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Day Detail Drawer ────────────────────────────────────────────────────────

function DayDrawer({
  dateStr,
  events,
  onClose,
  onAdd,
  onEdit,
  onDelete,
  onHide,
  sessionsByDate,
  showSessions,
  onRefreshSessions,
  getAuthHeader,
  onDateChange,
}: {
  dateStr: string;
  events: CalendarEvent[];
  onClose: () => void;
  onAdd: () => void;
  onEdit: (e: CalendarEvent) => void;
  onDelete: (e: CalendarEvent) => void;
  onHide: (e: CalendarEvent) => void;
  sessionsByDate?: Record<string, ProgramSessionItem[]>;
  showSessions?: boolean;
  onRefreshSessions?: () => Promise<void>;
  getAuthHeader?: () => Promise<Record<string, string>>;
  onDateChange?: (newDateStr: string) => void;
}) {
  const daySessions = showSessions && sessionsByDate
    ? (sessionsByDate[dateStr] || []).filter((s) => SESSION_CHIP_KEYS.has(s.programKey))
    : [];

  // Reschedule state inside modal
  const [movingSessionKey, setMovingSessionKey] = useState<string | null>(null);
  const [targetDateStr, setTargetDateStr] = useState<string>("");
  const [isMakeUp, setIsMakeUp] = useState<boolean>(false);
  const [makeUpReason, setMakeUpReason] = useState<string>("");
  const [cascade, setCascade] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [successMsg, setSuccessMsg] = useState<string>("");
  const [resettingKey, setResettingKey] = useState<string | null>(null);

  // Helper: Find earliest allowed date (after previous session)
  const getMinAllowedDate = (s: ProgramSessionItem): string => {
    if (!sessionsByDate || s.sessionNumber <= 1) return "";
    for (const [dStr, list] of Object.entries(sessionsByDate)) {
      const found = list.find(
        (item) => item.programKey === s.programKey && item.adventureNumber === s.adventureNumber && item.sessionNumber === s.sessionNumber - 1
      );
      if (found) {
        const [y, m, d] = dStr.split("-").map(Number);
        const nextDay = new Date(y, m - 1, d + 1);
        const yy = nextDay.getFullYear();
        const mm = String(nextDay.getMonth() + 1).padStart(2, "0");
        const dd = String(nextDay.getDate()).padStart(2, "0");
        return `${yy}-${mm}-${dd}`;
      }
    }
    return "";
  };

  const applyDateOffset = (days: number) => {
    const base = targetDateStr || dateStr;
    const [y, m, d] = base.split("-").map(Number);
    const next = new Date(y, m - 1, d + days);
    const yy = next.getFullYear();
    const mm = String(next.getMonth() + 1).padStart(2, "0");
    const dd = String(next.getDate()).padStart(2, "0");
    setTargetDateStr(`${yy}-${mm}-${dd}`);
  };

  const setNextSaturday = () => {
    const base = targetDateStr || dateStr;
    const [y, m, d] = base.split("-").map(Number);
    const cur = new Date(y, m - 1, d);
    const day = cur.getDay(); // 0 = Sun, 6 = Sat
    const diff = (6 - day + 7) % 7 || 7; // Next Saturday
    cur.setDate(cur.getDate() + diff);
    const yy = cur.getFullYear();
    const mm = String(cur.getMonth() + 1).padStart(2, "0");
    const dd = String(cur.getDate()).padStart(2, "0");
    setTargetDateStr(`${yy}-${mm}-${dd}`);
    setIsMakeUp(true);
    if (!makeUpReason) {
      setMakeUpReason("Saturday Make-Up Session");
    }
  };

  const handleConfirmMove = async (s: ProgramSessionItem) => {
    if (!targetDateStr) {
      setErrorMsg("Please select a valid target date.");
      return;
    }
    setErrorMsg("");
    setSuccessMsg("");
    setIsSubmitting(true);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(getAuthHeader ? await getAuthHeader() : {}),
      };

      const res = await fetch("/api/programs/reschedule-session", {
        method: "POST",
        headers,
        body: JSON.stringify({
          programKey: s.programKey,
          adventureNumber: s.adventureNumber,
          sessionNumber: s.sessionNumber,
          targetDateStr,
          isMakeUp,
          makeUpReason: makeUpReason.trim(),
          cascade,
          action: "move",
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to move session.");
      }

      setSuccessMsg(
        `Session ${s.sessionNumber} moved to ${targetDateStr} successfully!${
          isMakeUp ? " (Make-Up Session)" : ""
        }`
      );

      if (onRefreshSessions) {
        await onRefreshSessions();
      }

      setTimeout(() => {
        setMovingSessionKey(null);
        setSuccessMsg("");
        if (onDateChange && targetDateStr !== dateStr) {
          onDateChange(targetDateStr);
        }
      }, 1000);
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to move session.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetSchedule = async (programKey: string, progShortName: string) => {
    if (!confirm(`Reset schedule for ${progShortName} back to default automatic calculation? Any manual date shifts will be cleared.`)) {
      return;
    }
    setResettingKey(programKey);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(getAuthHeader ? await getAuthHeader() : {}),
      };

      const res = await fetch("/api/programs/reschedule-session", {
        method: "POST",
        headers,
        body: JSON.stringify({
          programKey,
          action: "reset",
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to reset schedule.");
      }

      if (onRefreshSessions) {
        await onRefreshSessions();
      }
      setSuccessMsg(`Reset ${progShortName} back to automatic schedule.`);
      setTimeout(() => setSuccessMsg(""), 3000);
    } catch (err: any) {
      alert(err.message || "Failed to reset schedule.");
    } finally {
      setResettingKey(null);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white w-[calc(100%-1rem)] sm:w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-[0_24px_70px_rgba(0,30,90,0.22)] p-4 sm:p-5 z-10 max-h-[min(86dvh,780px)] overflow-x-hidden overflow-y-auto overscroll-contain">
          <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-[16px] font-black text-[#002f76]">{formatDate(dateStr)}</h3>
            <p className="text-[11px] text-[#9aa3b2] font-medium">
              {events.length === 0 && daySessions.length === 0
                ? "No events or sessions"
                : [
                    events.length > 0 && `${events.length} event${events.length > 1 ? "s" : ""}`,
                    daySessions.length > 0 && `${daySessions.length} program session${daySessions.length > 1 ? "s" : ""}`,
                  ].filter(Boolean).join(" · ")}
            </p>
          </div>
          <button
            onClick={onAdd}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0033a0] text-white text-[12px] font-black hover:bg-[#002270] transition-all"
          >
            ✚ Add Event
          </button>
        </div>

        {/* Program sessions for this day - prominent session cards */}
        {daySessions.length > 0 && (
          <div className="mb-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase tracking-widest text-[#4f46e5]">
                🎒 Program Sessions Today ({daySessions.length})
              </p>
              <span className="text-[10.5px] font-bold text-slate-400">
                Active Adventure
              </span>
            </div>
            <div className="space-y-2">
              {daySessions.map((s, i) => {
                const cfg = PROGRAM_SCHEDULE_CONFIGS[s.programKey];
                const pct = Math.min(100, Math.round((s.sessionNumber / s.totalSessions) * 100));
                return (
                  <div
                    key={i}
                    className="rounded-2xl p-3 border-2 shadow-xs transition-all bg-white"
                    style={{
                      borderColor: cfg?.border ?? "#c7d8f0",
                    }}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-base">{cfg?.emoji || "🎒"}</span>
                          <span
                            className="text-[14px] font-black"
                            style={{ color: cfg?.color ?? "#0033a0" }}
                          >
                            {cfg?.shortName ?? s.programShortName}
                          </span>
                        </div>
                        <p className="text-[11px] font-bold text-slate-500 mt-0.5">
                          Adventure {s.adventureNumber} · {s.dateStr.slice(0, 4)} · {cfg?.scheduleLabel || s.programKey}
                        </p>
                      </div>

                      {/* Prominent Session Badge */}
                      <div
                        className="shrink-0 flex flex-col items-center justify-center px-3.5 py-1.5 rounded-xl border-2 shadow-xs"
                        style={{
                          backgroundColor: cfg?.bg ?? "#f8faff",
                          borderColor: cfg?.border ?? "#cbd5e1",
                        }}
                      >
                        <span className="text-[9px] font-black uppercase tracking-wider text-indigo-700">
                          {s.adventureNumber ? `ADV ${s.adventureNumber} · ${s.dateStr.slice(0, 4)} · SESSION` : "SESSION"}
                        </span>
                        <div className="flex items-baseline gap-0.5">
                          <span
                            className="text-[22px] font-black leading-none"
                            style={{ color: cfg?.color ?? "#0033a0" }}
                          >
                            {s.sessionNumber}
                          </span>
                          <span className="text-[11px] font-extrabold text-slate-400">
                            /{s.totalSessions}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Progress bar */}
                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center gap-2">
                      <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: cfg?.color ?? "#0033a0",
                          }}
                        />
                      </div>
                      <span className="text-[10px] font-black text-slate-500 shrink-0">
                        {pct}% Complete
                      </span>
                    </div>

                    {/* Make-Up & Rescheduled Badges */}
                    {s.isMakeUp && (
                      <div className="mt-2 flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-purple-50 border border-purple-200 text-purple-900 text-[11px] font-black">
                        <span>🔄</span>
                        <span>MAKE-UP SESSION</span>
                        {s.makeUpReason && (
                          <span className="font-normal text-purple-700">· {s.makeUpReason}</span>
                        )}
                      </div>
                    )}
                    {s.isRescheduled && !s.isMakeUp && (
                      <div className="mt-2 flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-black">
                        <span>📅</span>
                        <span>Rescheduled</span>
                        {s.originalDateStr && (
                          <span className="font-normal text-blue-700">
                            (originally {s.originalDateStr})
                          </span>
                        )}
                      </div>
                    )}

                    {/* Action buttons: Move / Reschedule Session */}
                    <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => {
                          const sKey = `${s.programKey}-s${s.sessionNumber}`;
                          if (movingSessionKey === sKey) {
                            setMovingSessionKey(null);
                          } else {
                            setMovingSessionKey(sKey);
                            setTargetDateStr(s.dateStr);
                            setIsMakeUp(Boolean(s.isMakeUp));
                            setMakeUpReason(s.makeUpReason || "");
                            setCascade(true);
                            setErrorMsg("");
                            setSuccessMsg("");
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0033a0] hover:bg-[#002270] text-white text-[11.5px] font-black shadow-xs transition-all cursor-pointer"
                      >
                        <span>📅</span>
                        <span>
                          {movingSessionKey === `${s.programKey}-s${s.sessionNumber}`
                            ? "✕ Close Move Form"
                            : "Move / Reschedule Date"}
                        </span>
                      </button>

                      {(s.isMakeUp || s.isRescheduled) && (
                        <button
                          type="button"
                          onClick={() =>
                            handleResetSchedule(s.programKey, cfg?.shortName ?? s.programShortName)
                          }
                          disabled={resettingKey === s.programKey}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition-all disabled:opacity-50 cursor-pointer"
                          title="Reset program schedule back to default automatic calculation"
                        >
                          <span>↺</span>
                          <span>
                            {resettingKey === s.programKey ? "Resetting…" : "Reset to Default"}
                          </span>
                        </button>
                      )}
                    </div>

                    {/* Inline Reschedule Form */}
                    {movingSessionKey === `${s.programKey}-s${s.sessionNumber}` && (
                      <div className="mt-3 rounded-2xl bg-[#f0f5ff] border-2 border-[#0033a0]/30 p-3.5 space-y-3">
                        <div className="flex items-center justify-between pb-1.5 border-b border-blue-200/60">
                          <span className="text-[12px] font-black text-[#002f76]">
                            📅 Reschedule Session {s.sessionNumber} of {s.totalSessions}
                          </span>
                          <span className="text-[10px] font-bold text-slate-500 uppercase">
                            Current: {s.dateStr}
                          </span>
                        </div>

                        {/* Date Input & Quick Shortcuts */}
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-black uppercase tracking-wider text-slate-600">
                            Select New Date
                          </label>
                          <input
                            type="date"
                            value={targetDateStr}
                            min={getMinAllowedDate(s)}
                            onChange={(e) => setTargetDateStr(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-[13px] font-bold text-[#002f76] focus:outline-none focus:ring-2 focus:ring-[#0033a0]/30"
                          />
                          {getMinAllowedDate(s) && (
                            <p className="text-[10px] text-slate-500">
                              Must be on or after {getMinAllowedDate(s)} (after Session {s.sessionNumber - 1}).
                            </p>
                          )}

                          {/* Quick suggestion chips */}
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <span className="text-[10px] font-bold text-slate-400">Quick:</span>
                            <button
                              type="button"
                              onClick={() => applyDateOffset(1)}
                              className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 text-[10.5px] font-bold"
                            >
                              +1 Day
                            </button>
                            <button
                              type="button"
                              onClick={() => applyDateOffset(2)}
                              className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 text-[10.5px] font-bold"
                            >
                              +2 Days
                            </button>
                            <button
                              type="button"
                              onClick={() => applyDateOffset(7)}
                              className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 text-[10.5px] font-bold"
                            >
                              +1 Week
                            </button>
                            <button
                              type="button"
                              onClick={setNextSaturday}
                              className="px-2 py-0.5 rounded-lg bg-purple-100 border border-purple-300 text-purple-900 hover:bg-purple-200 text-[10.5px] font-black"
                              title="Pick upcoming Saturday and mark as Make-Up session"
                            >
                              🔄 Saturday Make-Up
                            </button>
                          </div>
                        </div>

                        {/* Make-Up Toggle & Reason */}
                        <div className="rounded-xl bg-white p-2.5 border border-slate-200 space-y-2">
                          <label className="flex items-center gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={isMakeUp}
                              onChange={(e) => setIsMakeUp(e.target.checked)}
                              className="w-4 h-4 rounded text-[#0033a0] accent-[#0033a0]"
                            />
                            <span className="text-[12px] font-black text-[#002f76]">
                              🔄 Mark as Make-Up Session
                            </span>
                          </label>
                          {isMakeUp && (
                            <div className="pt-1">
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">
                                Reason for Make-Up (optional)
                              </label>
                              <input
                                type="text"
                                placeholder="e.g. Typhoon Kristine suspension make-up, Nov 24 Holiday"
                                value={makeUpReason}
                                onChange={(e) => setMakeUpReason(e.target.value)}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11.5px] font-medium text-slate-800 focus:outline-none focus:border-[#0033a0]"
                              />
                            </div>
                          )}
                        </div>

                        {/* Cascade Toggle */}
                        <div className="rounded-xl bg-white p-2.5 border border-slate-200">
                          <label className="flex items-start gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={cascade}
                              onChange={(e) => setCascade(e.target.checked)}
                              className="w-4 h-4 rounded text-[#0033a0] accent-[#0033a0] mt-0.5"
                            />
                            <div className="text-[11.5px]">
                              <span className="font-black text-[#002f76] block">
                                ⏭️ Shift subsequent sessions forward
                              </span>
                              <span className="text-slate-500 font-medium text-[10px] block mt-0.5">
                                {s.sessionNumber < s.totalSessions
                                  ? `Automatically shifts Sessions ${s.sessionNumber + 1} to ${s.totalSessions} to subsequent class days, skipping holidays and suspensions.`
                                  : `This is the final session (Session ${s.sessionNumber}/${s.totalSessions}). No subsequent sessions to shift.`}
                              </span>
                            </div>
                          </label>
                        </div>

                        {/* Error and Success alerts */}
                        {errorMsg && (
                          <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-[11.5px] font-bold text-red-700">
                            ⚠️ {errorMsg}
                          </div>
                        )}
                        {successMsg && (
                          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11.5px] font-bold text-emerald-800">
                            ✓ {successMsg}
                          </div>
                        )}

                        {/* Action buttons */}
                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setMovingSessionKey(null)}
                            disabled={isSubmitting}
                            className="px-3 py-1.5 rounded-xl text-[11.5px] font-bold text-slate-600 hover:bg-slate-200 transition-all disabled:opacity-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleConfirmMove(s)}
                            disabled={isSubmitting || !targetDateStr}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0033a0] hover:bg-[#002270] text-white text-[12px] font-black shadow-sm transition-all disabled:opacity-50 cursor-pointer"
                          >
                            {isSubmitting ? (
                              <>
                                <span className="inline-block w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                <span>Moving Session…</span>
                              </>
                            ) : (
                              <>
                                <span>✓</span>
                                <span>Confirm &amp; Move Date</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Inactive programs for this day (e.g. Curious on Tuesdays) */}
            {(() => {
              const activeKeys = new Set(daySessions.map((s) => s.programKey));
              const inactive = Array.from(SESSION_CHIP_KEYS)
                .filter((k) => !activeKeys.has(k))
                .map((k) => PROGRAM_SCHEDULE_CONFIGS[k])
                .filter(Boolean);
              if (inactive.length === 0) return null;
              return (
                <div className="mt-2 rounded-xl bg-slate-50 p-2.5 border border-slate-200/80 text-[11px]">
                  <p className="font-extrabold text-slate-500 uppercase text-[9px] tracking-wider mb-1">
                    No session scheduled today for:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {inactive.map((cfg) => (
                      <span
                        key={cfg.programKey}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-600 font-bold text-[10px]"
                      >
                        <span>{cfg.emoji}</span>
                        <span>{cfg.shortName}</span>
                        <span className="text-slate-400 font-normal">({cfg.scheduleLabel})</span>
                      </span>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {events.length === 0 && daySessions.length === 0 ? (
          <div className="text-center py-8">
            <div className="text-4xl mb-2">📅</div>
            <p className="text-[13px] font-bold text-[#9aa3b2]">No events on this day</p>
            <button onClick={onAdd} className="mt-3 text-[12px] font-bold text-[#0050d5] underline">
              Add one
            </button>
          </div>
        ) : events.length === 0 ? (
          <div className="text-center py-4">
            <p className="text-[12px] font-bold text-[#9aa3b2]">No calendar events on this day</p>
          </div>
        ) : (
          <div className="space-y-2">
            {events.map((e) => {
              const isLocked = e.source === "programs";
              return (
                <div
                  key={e._id}
                  className="rounded-2xl border border-[#e8edf5] bg-[#f8faff] p-4"
                >
                  <div className="flex flex-col gap-2 mb-2 min-w-0">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start gap-2 flex-wrap">
                        <p className="text-[14px] font-black text-[#002f76] leading-snug break-words">{e.title}</p>
                        {e.adventureNumber && <span className="inline-flex items-center rounded-full border border-[#d8e2ff] bg-[#f2f5ff] px-2 py-0.5 text-[9px] font-black text-[#4f46e5]">🗺️ Adventure {e.adventureNumber} · {String(e.startDate).slice(0, 4)}</span>}
                      </div>
                      {e.endDate && e.endDate !== e.startDate && (
                        <p className="text-[10.5px] font-medium text-[#9aa3b2] mt-0.5">
                          Until {formatDate(e.endDate)}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-1.5 items-center flex-wrap min-w-0">
                      {(() => {
                        const pKeys = (Array.isArray(e.programKeys) && e.programKeys.length > 0)
                          ? e.programKeys
                          : (e.programKey ? [e.programKey] : []);
                        if (pKeys.length === 0) return null;
                        return pKeys.map((k) => (
                          <span
                            key={k}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[9.5px] font-black border bg-[#f0f5ff] text-[#0033a0] border-[#c7d8f0] max-w-full"
                          >
                            {PROGRAM_SCHEDULE_CONFIGS[k]?.emoji || "🎒"} {PROGRAM_SCHEDULE_CONFIGS[k]?.shortName || k}
                          </span>
                        ));
                      })()}
                      <TypeChip type={e.type} />
                    </div>
                  </div>

                  {e.imageUrl && (
                    <div className="mb-3 relative w-full h-40 sm:h-48 rounded-2xl overflow-hidden bg-slate-100 border border-slate-200">
                      <EventPhotoFrame src={e.imageUrl} alt={e.title} />
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <SourceLock source={e.source} sourceRef={e.sourceRef} />

                    {!isLocked && (
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => onEdit(e)}
                          className="text-[11px] font-bold text-[#0050d5] hover:text-[#002f76] px-2 py-1 rounded-lg hover:bg-[#eef4ff] transition-all"
                        >
                          Edit
                        </button>
                        {e.source === "holiday_auto" ? (
                          <button
                            onClick={() => onHide(e)}
                            className="text-[11px] font-bold text-[#9aa3b2] hover:text-[#5a6e8c] px-2 py-1 rounded-lg hover:bg-slate-100 transition-all"
                          >
                            Hide
                          </button>
                        ) : (
                          <button
                            onClick={() => onDelete(e)}
                            className="text-[11px] font-bold text-red-500 hover:text-red-700 px-2 py-1 rounded-lg hover:bg-red-50 transition-all"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {e.description && (
                    <p className="text-[12px] font-medium text-[#2d4367] mt-2 border-t border-[#e8edf5] pt-2 leading-relaxed break-words">
                      📢 <span className="font-bold text-[#0033a0]">Public Description:</span> {e.description}
                    </p>
                  )}

                  {e.instructions && (
                    <p className="text-[12px] font-medium text-[#2d4367] mt-2 border-t border-[#e8edf5] pt-2 leading-relaxed break-words">
                      📌 <span className="font-bold text-[#0033a0]">Public Instructions:</span> {e.instructions}
                    </p>
                  )}

                  {e.notes && (
                    <p className="text-[11px] font-medium text-[#9aa3b2] mt-1.5 border-t border-dashed border-[#e8edf5] pt-1.5 break-words">
                      🔒 <span className="font-bold">Staff notes:</span> {e.notes}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <button
          onClick={onClose}
          className="mt-4 w-full rounded-xl border-2 border-[#e2e8f0] py-2.5 text-[13px] font-bold text-[#5a6e8c] hover:bg-[#f0f4f9] transition-all"
        >
          Close
        </button>
      </div>
    </div>
  );
}

// ─── Share Modal ──────────────────────────────────────────────────────────────

function ShareModal({ onClose }: { onClose: () => void }) {
  const base = typeof window !== "undefined" ? window.location.origin : "";
  const publicUrl = `${base}/calendar`;
  const icsUrl = `${base}/api/calendar.ics`;
  const webcalUrl = icsUrl.replace(/^https?:\/\//, "webcal://");
  const [copied, setCopied] = useState<string | null>(null);

  function copy(text: string, key: string) {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-3xl shadow-2xl p-6 w-full max-w-md mx-4 z-10">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-[18px] font-black text-[#002f76]">🔗 Share Calendar</h2>
          <button onClick={onClose} className="text-[#5a6e8c] hover:text-[#002f76]">
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="space-y-3">
          {[
            { label: "Public Calendar Page", url: publicUrl, key: "public" },
            { label: "Subscribe (.ics feed)", url: icsUrl, key: "ics" },
            { label: "Subscribe (webcal://)", url: webcalUrl, key: "webcal" },
          ].map(({ label, url, key }) => (
            <div key={key} className="rounded-2xl border border-[#e2e8f0] bg-[#f8faff] p-4">
              <p className="text-[10.5px] font-extrabold uppercase tracking-widest text-[#5a6e8c] mb-1.5">{label}</p>
              <div className="flex items-center gap-2">
                <p className="flex-1 text-[11.5px] font-mono text-[#002f76] truncate">{url}</p>
                <button
                  onClick={() => copy(url, key)}
                  className="shrink-0 px-3 py-1.5 rounded-xl bg-[#0033a0] text-white text-[11px] font-black hover:bg-[#002270] transition-all"
                >
                  {copied === key ? "✓ Copied!" : "Copy"}
                </button>
              </div>
            </div>
          ))}
        </div>

        <p className="text-[10.5px] text-[#9aa3b2] font-medium text-center mt-4">
          Paste the webcal:// link in Google Calendar, Apple Calendar, or Outlook to subscribe.
        </p>
      </div>
    </div>
  );
}

// ─── Main Admin Calendar Page ─────────────────────────────────────────────────

type HolidaySyncState = { syncing: boolean; synced: boolean; count: number; syncedAt: string | null };

export default function AdminAdventureCalendarPage() {
  const { user, userProfile } = useAuth();
  const today = getManilaDateStr();
  const [currentMonth, setCurrentMonth] = useState(getManilaMonthStr());
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [calendarTab, setCalendarTab] = useState<"school" | "programs">("school");
  const [showSessionChips, setShowSessionChips] = useState(true);
  const [sessionsByDate, setSessionsByDate] = useState<Record<string, ProgramSessionItem[]>>({});
  const [selectedProgramQuery, setSelectedProgramQuery] = useState<string>("all");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("tab") === "programs") {
        setCalendarTab("programs");
      }
      if (params.get("program")) {
        setSelectedProgramQuery(params.get("program")!);
      }
    }
  }, []);

  // Holiday sync state (for current year + next year)
  const currentYear = parseInt(today.slice(0, 4), 10);
  const [holidaySync, setHolidaySync] = useState<Record<number, HolidaySyncState>>({});

  // Modals
  const [showForm, setShowForm] = useState(false);
  const [editEvent, setEditEvent] = useState<CalendarEvent | null>(null);
  const [formDefaultDate, setFormDefaultDate] = useState<string>("");
  const [savingForm, setSavingForm] = useState(false);

  const [dayDrawer, setDayDrawer] = useState<{ date: string; events: CalendarEvent[] } | null>(null);
  const [showShare, setShowShare] = useState(false);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Typed auth header helper
  const getAuthHeader = async (): Promise<Record<string, string>> => {
    const token = await user?.getIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  // Load events for current month
  const loadEvents = useCallback(async (month: string) => {
    if (!isMountedRef.current) return;
    setLoading(true);
    try {
      const token = await user?.getIdToken();
      const headers: Record<string, string> = token
        ? { Authorization: `Bearer ${token}` }
        : {};
      const res = await fetch(
        `/api/calendar-events?month=${month}&includePrograms=true`,
        { headers }
      );
      if (!isMountedRef.current) return;
      const data = await res.json();
      if (data.events && isMountedRef.current) setEvents(data.events);
    } catch (err) {
      console.error("[admin calendar] load events:", err);
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }, [user]);

  useEffect(() => {
    loadEvents(currentMonth);
  }, [currentMonth, loadEvents]);

  const loadProgramSessions = useCallback(async () => {
    try {
      const res = await fetch("/api/programs/schedules");
      const data = await res.json();
      if (!isMountedRef.current || (!data?.success && !data?.ok) || !Array.isArray(data.schedules)) return;
      const map: Record<string, ProgramSessionItem[]> = {};
      for (const sched of data.schedules) {
        if (!SESSION_CHIP_KEYS.has(sched.programKey)) continue;
        for (const session of sched.sessions) {
          if (!map[session.dateStr]) map[session.dateStr] = [];
          map[session.dateStr].push(session);
        }
      }
      if (isMountedRef.current) setSessionsByDate(map);
    } catch (err) {
      console.error("[calendar] load sessions:", err);
    }
  }, []);

  // Fetch program sessions for chips on the School Calendar grid
  useEffect(() => {
    loadProgramSessions();
  }, [loadProgramSessions]);

  const triggerHolidaySync = useCallback(async (year: number) => {
    if (!isMountedRef.current) return;
    setHolidaySync((prev) => ({ ...prev, [year]: { ...(prev[year] || {}), syncing: true, synced: false, count: 0, syncedAt: null } }));
    try {
      const headers = await getAuthHeader();
      const res = await fetch(`/api/calendar-events/sync-holidays?year=${year}`, {
        method: "POST",
        headers,
      });
      if (!isMountedRef.current) return;
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Holiday sync failed");
      if (isMountedRef.current) {
        setHolidaySync((prev) => ({
          ...prev,
          [year]: { syncing: false, synced: true, count: data.synced || 0, syncedAt: new Date().toISOString() },
        }));
        loadEvents(currentMonth);
        loadProgramSessions();
      }
    } catch {
      if (isMountedRef.current) {
        setHolidaySync((prev) => ({ ...prev, [year]: { ...(prev[year] || {}), syncing: false, synced: false, count: 0, syncedAt: null } }));
      }
    }
  }, [currentMonth, loadEvents, loadProgramSessions]);

  // Check holiday sync status on mount
  useEffect(() => {
    async function checkSync(year: number) {
      try {
        const res = await fetch(`/api/calendar-events/sync-holidays?year=${year}`);
        if (!isMountedRef.current) return;
        const data = await res.json();
        if (isMountedRef.current) {
          setHolidaySync((prev) => ({
            ...prev,
            [year]: { syncing: false, synced: data.synced, count: data.count, syncedAt: data.syncedAt },
          }));
          // Auto-sync if this year hasn't been synced yet
          if (!data.synced) {
            triggerHolidaySync(year);
          }
        }
      } catch { /* non-fatal */ }
    }
    checkSync(currentYear);
    checkSync(currentYear + 1);
  }, [currentYear, triggerHolidaySync]);

  // Month navigation
  const prevMonth = () => setCurrentMonth(addMonths(currentMonth, -1));
  const nextMonth = () => setCurrentMonth(addMonths(currentMonth, 1));
  const goToday = () => setCurrentMonth(getManilaMonthStr());

  const [year, month] = currentMonth.split("-").map(Number);
  const monthLabel = new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });

  // Upcoming events (next 30 days from today)
  const upcoming = useMemo(() => {
    const next30 = new Date();
    next30.setDate(next30.getDate() + 30);
    const next30Str = next30.toISOString().slice(0, 10);
    return events
      .filter((e) => e.startDate >= today && e.startDate <= next30Str)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .slice(0, 10);
  }, [events, today]);

  // Month summary
  const thisMonthStr = getManilaMonthStr();
  const nextMonthStr = addMonths(thisMonthStr, 1);
  const thisMonthEvents = useMemo(() => events.filter((e) => e.startDate.startsWith(thisMonthStr)), [events, thisMonthStr]);
  const nextMonthEvents = useMemo(() => events.filter((e) => e.startDate.startsWith(nextMonthStr)), [events, nextMonthStr]);

  const eventsByDate = useMemo(() => buildEventsByDate(events), [events]);

  // CRUD handlers
  async function handleSaveEvent(data: Partial<CalendarEvent>) {
    setSavingForm(true);
    try {
      const base = await getAuthHeader();
      const headers: Record<string, string> = { "Content-Type": "application/json", ...base };

      if (editEvent?._id) {
        await fetch(`/api/calendar-events?id=${editEvent._id}`, {
          method: "PUT",
          headers,
          body: JSON.stringify(data),
        });
      } else {
        await fetch("/api/calendar-events", {
          method: "POST",
          headers,
          body: JSON.stringify(data),
        });
      }

      setShowForm(false);
      setEditEvent(null);
      await loadEvents(currentMonth);
    } catch (err) {
      console.error("save event:", err);
    } finally {
      setSavingForm(false);
    }
  }

  async function handleDeleteEvent(e: CalendarEvent) {
    if (!confirm(`Delete "${e.title}"? This cannot be undone.`)) return;
    try {
      const headers = await getAuthHeader();
      await fetch(`/api/calendar-events?id=${e._id}`, { method: "DELETE", headers });
      setDayDrawer(null);
      await loadEvents(currentMonth);
    } catch (err) {
      console.error("delete event:", err);
    }
  }

  async function handleHideEvent(e: CalendarEvent) {
    if (!confirm(`Hide "${e.title}"? It won't be shown on the public calendar. You can re-sync holidays to reveal it.`)) return;
    try {
      const base = await getAuthHeader();
      const headers: Record<string, string> = { "Content-Type": "application/json", ...base };
      await fetch(`/api/calendar-events?id=${e._id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ hidden: true }),
      });
      setDayDrawer(null);
      await loadEvents(currentMonth);
    } catch (err) {
      console.error("hide event:", err);
    }
  }

  function openAddFromDay(dateStr: string) {
    setFormDefaultDate(dateStr);
    setEditEvent(null);
    setShowForm(true);
    setDayDrawer(null);
  }

  function openEdit(e: CalendarEvent) {
    setEditEvent(e);
    setShowForm(true);
    setDayDrawer(null);
  }

  return (
    <AppShell title="Adventure Calendar" description="Manage events, holidays, and adventure dates.">
      <div className="flex flex-col gap-6 w-full pb-12">

        {/* ── Top Header ── */}
        <div className="rounded-3xl bg-gradient-to-r from-[#002f76] via-[#0033a0] to-[#1e40af] p-6 sm:p-8 text-white shadow-lg relative overflow-hidden">
          <div className="absolute -right-8 -bottom-8 opacity-10 text-[160px] select-none pointer-events-none">🗓️</div>
          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5 min-w-0">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 text-[11px] font-black uppercase tracking-wider text-amber-300 mb-2">
                🗺️ Adventure Calendar
              </div>
              <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
                Merry Explorers Calendar
              </h1>
              <p className="text-[13px] text-blue-100 mt-1 max-w-xl">
                Manage holidays, events, adventure starts, and registration dates. Events marked{" "}
                <strong>Public</strong> appear on the parent-facing calendar and .ics feed.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => { setEditEvent(null); setFormDefaultDate(today); setShowForm(true); }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-[#002f76] text-[13px] font-black transition-all shadow-md"
              >
                ✚ Add Event
              </button>
              <button
                onClick={() => setShowShare(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white/15 hover:bg-white/25 text-white text-[13px] font-black transition-all border border-white/20"
              >
                🔗 Share
              </button>
            </div>
          </div>
        </div>

        {/* ── View Switcher Tabs ── */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-2.5 rounded-2xl border border-[#e2e8f0] shadow-xs">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCalendarTab("school")}
              className={`px-4 py-2.5 rounded-xl text-[13px] font-black transition-all flex items-center gap-2 cursor-pointer ${
                calendarTab === "school"
                  ? "bg-[#003399] text-white shadow-sm"
                  : "bg-transparent text-[#5a6e8c] hover:bg-[#f0f4f9]"
              }`}
            >
              <span>🗓️</span> Playgroup Calendar
            </button>
            <button
              onClick={() => setCalendarTab("programs")}
              className={`px-4 py-2.5 rounded-xl text-[13px] font-black transition-all flex items-center gap-2 cursor-pointer ${
                calendarTab === "programs"
                  ? "bg-[#003399] text-white shadow-sm"
                  : "bg-transparent text-[#5a6e8c] hover:bg-[#f0f4f9]"
              }`}
            >
              <span>🎒</span> Program Sessions Calendar
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                calendarTab === "programs" ? "bg-amber-400 text-[#002f76]" : "bg-blue-100 text-[#005cc8]"
              }`}>
                Per Program
              </span>
            </button>
          </div>

          <div className="text-[12px] font-bold text-[#5a6e8c] px-3">
            {calendarTab === "school"
              ? "Playgroup events, holidays & center closures"
              : "Session dates, adventure start/end & automatic holiday skip"}
          </div>
        </div>

        {calendarTab === "programs" ? (
          <ProgramSessionsCalendar
            initialProgramKey={selectedProgramQuery}
            onRefresh={loadProgramSessions}
          />
        ) : (
          <>
        {/* ── Holiday Sync Notice ── */}
        <div className="rounded-2xl border border-amber-200/90 bg-amber-50/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="text-2xl mt-0.5">🤖</span>
            <div>
              <p className="text-[13px] font-black text-amber-900">Philippine Holidays Auto-Sync</p>
              <p className="text-[11.5px] font-medium text-amber-800 leading-relaxed max-w-xl">
                Holidays are auto-generated from official PH data. Please verify special non-working days and moveable holidays against official DOLE proclamations.
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-1.5 shrink-0">
            {[currentYear, currentYear + 1].map((yr) => {
              const s = holidaySync[yr];
              return (
                <button
                  key={yr}
                  onClick={() => triggerHolidaySync(yr)}
                  disabled={s?.syncing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-black transition-all disabled:opacity-60"
                >
                  {s?.syncing ? (
                    <><span className="h-3 w-3 rounded-full border-2 border-white/30 border-t-white animate-spin" /> Syncing {yr}...</>
                  ) : (
                    <>🔄 Re-sync {yr} ({s?.count || 0} holidays)</>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* ── Month Summary Cards ── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 items-start gap-4">
          {[
            { label: "This Month", monthStr: thisMonthStr, evts: thisMonthEvents },
            { label: "Next Month", monthStr: nextMonthStr, evts: nextMonthEvents },
          ].map(({ label, monthStr, evts }) => {
            const [y, m] = monthStr.split("-").map(Number);
            const mLabel = new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
            return (
              <div key={monthStr} className="rounded-3xl bg-white border border-[#e2e8f0] shadow-sm p-5 min-h-[190px]">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <p className="text-[10.5px] font-extrabold uppercase tracking-widest text-[#9aa3b2]">{label}</p>
                    <p className="text-[16px] font-black text-[#002f76]">{mLabel}</p>
                  </div>
                  <div className="w-10 h-10 rounded-2xl bg-[#f3f7ff] border border-[#e4ebf5] flex items-center justify-center text-[19px]">📅</div>
                </div>
                {evts.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#e1e8f2] bg-[#fafcff] px-3.5 py-3">
                    <p className="text-[12px] font-bold text-[#7b8aa1]">Nothing scheduled yet</p>
                    <p className="mt-0.5 text-[10.5px] text-[#a0adbf]">Events added for this month will appear here.</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {evts.slice(0, 5).map((e) => (
                      <div key={e._id} className="flex items-center gap-2">
                        <span className="text-[11px] font-black text-[#5a6e8c] w-12 shrink-0">
                          {formatDate(e.startDate).slice(0, 6)}
                        </span>
                        <TypeChip type={e.type} />
                        <span className="text-[11.5px] font-bold text-[#002f76] truncate">{e.title}{e.adventureNumber ? ` · Adventure ${e.adventureNumber} · ${String(e.startDate).slice(0, 4)}` : ""}</span>
                      </div>
                    ))}
                    {evts.length > 5 && (
                      <p className="text-[11px] text-[#9aa3b2] font-medium">+{evts.length - 5} more</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* ── Month Grid Calendar ── */}
        <div className="rounded-3xl bg-white border border-[#e2e8f0] shadow-sm p-5 sm:p-6">
          {/* Navigation */}
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-center gap-2">
              <button
                onClick={prevMonth}
                className="h-9 w-9 rounded-xl border-2 border-[#e2e8f0] flex items-center justify-center text-[#5a6e8c] hover:bg-[#f0f4f9] transition-all"
              >
                ‹
              </button>
              <h2 className="text-[16px] font-black text-[#002f76] w-44 text-center">{monthLabel}</h2>
              <button
                onClick={nextMonth}
                className="h-9 w-9 rounded-xl border-2 border-[#e2e8f0] flex items-center justify-center text-[#5a6e8c] hover:bg-[#f0f4f9] transition-all"
              >
                ›
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={goToday}
                className="px-3 py-1.5 rounded-xl border-2 border-[#e2e8f0] text-[11px] font-black text-[#5a6e8c] hover:bg-[#f0f4f9] transition-all"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setShowSessionChips((v) => !v)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition-all inline-flex items-center gap-1 border ${
                  showSessionChips
                    ? "bg-[#eef4ff] text-[#0033a0] border-[#0033a0]/30"
                    : "bg-slate-50 text-slate-500 border-slate-200"
                }`}
                title="Toggle program session numbers on calendar"
              >
                🎒 {showSessionChips ? "Sessions ON" : "Sessions OFF"}
              </button>
              <button
                onClick={() => { setEditEvent(null); setFormDefaultDate(today); setShowForm(true); }}
                className="px-3 py-1.5 rounded-xl bg-[#0033a0] text-white text-[11px] font-black hover:bg-[#002270] transition-all hidden sm:inline-flex items-center gap-1"
              >
                ✚ Event
              </button>
            </div>
          </div>

          {loading ? (
            <div className="h-[400px] flex items-center justify-center">
              <div className="h-10 w-10 rounded-full border-4 border-[#e2e8f0] border-t-[#0033a0] animate-spin" />
            </div>
          ) : (
            <MonthGrid
              yearMonth={currentMonth}
              eventsByDate={eventsByDate}
              today={today}
              onDayClick={(dateStr, evts) => setDayDrawer({ date: dateStr, events: evts })}
              sessionsByDate={sessionsByDate}
              showSessions={showSessionChips}
            />
          )}
        </div>

        {/* ── Upcoming Events List ── */}
        <div className="rounded-3xl bg-white border border-[#e2e8f0] shadow-sm p-5 sm:p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-8 h-[3px] bg-[#ffb800]" />
            <h2 className="text-[14px] font-black uppercase tracking-[0.1em] text-[#002f76]">
              Upcoming (Next 30 Days)
            </h2>
          </div>
          {upcoming.length === 0 ? (
            <p className="text-[13px] text-[#9aa3b2] font-medium">No upcoming events in the next 30 days.</p>
          ) : (
            <div className="space-y-2">
              {upcoming.map((e) => (
                <div
                  key={e._id}
                  className="flex items-center gap-3 p-3 rounded-2xl border border-[#e8edf5] hover:bg-[#f8faff] transition-all cursor-pointer"
                  onClick={() => openEdit(e)}
                >
                  <div className="text-center w-12 shrink-0">
                    <p className="text-[10px] font-black uppercase tracking-wider text-[#9aa3b2]">
                      {new Date(parseInt(e.startDate.slice(0,4)), parseInt(e.startDate.slice(5,7))-1, 1).toLocaleDateString("en-US", { month: "short" })}
                    </p>
                    <p className="text-[20px] font-black text-[#002f76] leading-none">
                      {parseInt(e.startDate.slice(8, 10), 10)}
                    </p>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-[13px] font-black text-[#002f76]">{e.title}</p>
                      {e.adventureNumber && <span className="rounded-full border border-[#d8e2ff] bg-[#f2f5ff] px-2 py-0.5 text-[9px] font-black text-[#4f46e5]">🗺️ Adventure {e.adventureNumber} · {String(e.startDate).slice(0, 4)}</span>}
                      <TypeChip type={e.type} />
                      {e.source !== "manual" && <SourceLock source={e.source} />}
                    </div>
                    {e.endDate && <p className="text-[10.5px] text-[#9aa3b2] font-medium">Until {formatDate(e.endDate)}</p>}
                  </div>
                  <div className={`w-2 h-2 rounded-full shrink-0 ${e.visibility === "public" ? "bg-emerald-400" : "bg-slate-300"}`} title={e.visibility} />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── Legend ── */}
        <div className="rounded-2xl border border-[#e2e8f0] bg-white p-4">
          <p className="text-[10.5px] font-extrabold uppercase tracking-widest text-[#9aa3b2] mb-3">Legend</p>
          <div className="flex flex-wrap gap-2">
            {(Object.entries(EVENT_TYPE_META) as [CalendarEventType, typeof EVENT_TYPE_META[CalendarEventType]][]).map(([type, meta]) => (
              <span
                key={type}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10.5px] font-bold border"
                style={{ color: meta.color, backgroundColor: meta.bg, borderColor: meta.border }}
              >
                {meta.emoji} {meta.label}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-bold border bg-slate-100 text-slate-600 border-slate-200">
              🟢 Public &nbsp;&nbsp; ⚪ Internal
            </span>
          </div>
        </div>
        </>
        )}
      </div>

      {/* ── Modals ── */}
      {showForm && (
        <EventFormModal
          initial={editEvent ? editEvent : { defaultDate: formDefaultDate }}
          onClose={() => { setShowForm(false); setEditEvent(null); }}
          onSave={handleSaveEvent}
          saving={savingForm}
        />
      )}

      {dayDrawer && (
        <DayDrawer
          dateStr={dayDrawer.date}
          events={dayDrawer.events}
          onClose={() => setDayDrawer(null)}
          onAdd={() => openAddFromDay(dayDrawer.date)}
          onEdit={openEdit}
          onDelete={handleDeleteEvent}
          onHide={handleHideEvent}
          sessionsByDate={sessionsByDate}
          showSessions={showSessionChips}
          onRefreshSessions={async () => {
            await Promise.all([loadProgramSessions(), loadEvents(currentMonth)]);
          }}
          getAuthHeader={getAuthHeader}
          onDateChange={(newDateStr) => {
            const evts = eventsByDate[newDateStr] || [];
            setDayDrawer({ date: newDateStr, events: evts });
          }}
        />
      )}

      {showShare && <ShareModal onClose={() => setShowShare(false)} />}
    </AppShell>
  );
}
