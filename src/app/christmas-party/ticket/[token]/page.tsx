"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { SiteHeader } from "@/components/landing/site-header";
import { InteractiveTicketBackground } from "@/components/christmas-party/InteractiveTicketBackground";
import { VirtualTicket3D, type VirtualTicketData } from "@/components/christmas-party/VirtualTicket3D";

type TicketAttendeeSummary = {
  id: string;
  fullName: string;
  role?: "student" | "guardian" | "adult_guest" | null;
  ticketNumber: string | null;
  ticketToken: string;
  passSource?: "paid" | "complimentary";
  passSourceLabel?: string;
  passOrderCode?: string;
  passPricingTier?: string;
  passUnitPrice?: number;
  passComplimentarySource?: string | null;
  checkedIn: boolean;
  checkedInAt: string | null;
};

type TicketOrderPayload = VirtualTicketData & {
  attendees?: TicketAttendeeSummary[];
  orderCodes?: string[];
};

export default function ChristmasPartyVirtualTicketPage() {
  const params = useParams();
  const initialToken = String(params?.token || "");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [ticketPayload, setTicketPayload] = useState<TicketOrderPayload | null>(null);
  const [activeToken, setActiveToken] = useState(initialToken);
  const [refreshing, setRefreshing] = useState(false);

  const loadTicket = useCallback(
    async (silent = false) => {
      const tokenToFetch = activeToken || initialToken;
      if (!tokenToFetch) return;
      if (!silent) setRefreshing(true);
      try {
        const res = await fetch(`/api/christmas-passes/ticket/${encodeURIComponent(tokenToFetch)}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          setError(json.error || "Virtual ticket not found.");
          return;
        }
        setTicketPayload(json.ticket);
        setError("");
      } catch {
        setError("Network error while loading your ticket.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeToken, initialToken]
  );

  useEffect(() => {
    loadTicket(true);
    // Live-poll every 10 seconds so scan status updates automatically at the gate
    const interval = window.setInterval(() => {
      loadTicket(true);
    }, 10_000);
    return () => window.clearInterval(interval);
  }, [loadTicket]);

  const allTickets = useMemo(() => {
    if (!ticketPayload) return [];
    if (Array.isArray(ticketPayload.attendees) && ticketPayload.attendees.length > 0) {
      return ticketPayload.attendees;
    }
    return [ticketPayload.attendee];
  }, [ticketPayload]);

  const activeIndex = useMemo(() => {
    if (allTickets.length === 0) return 0;
    const idx = allTickets.findIndex(
      (t) => t.ticketToken.toLowerCase() === (activeToken || initialToken).toLowerCase()
    );
    return idx >= 0 ? idx : 0;
  }, [allTickets, activeToken, initialToken]);

  const activeTicketData: VirtualTicketData | null = useMemo(() => {
    if (!ticketPayload) return null;
    const selectedAttendee = allTickets[activeIndex] || ticketPayload.attendee;
    return {
      ...ticketPayload,
      attendee: selectedAttendee,
      orderCode: selectedAttendee.passOrderCode || ticketPayload.orderCode,
      isComplimentary: selectedAttendee.passSource
        ? selectedAttendee.passSource === "complimentary"
        : ticketPayload.isComplimentary,
      complimentarySource: selectedAttendee.passComplimentarySource ?? ticketPayload.complimentarySource,
      pricingTier: selectedAttendee.passPricingTier || ticketPayload.pricingTier,
      unitPrice: selectedAttendee.passUnitPrice ?? ticketPayload.unitPrice,
    };
  }, [ticketPayload, allTickets, activeIndex]);

  function selectTicketToken(nextToken: string) {
    if (!nextToken) return;
    setActiveToken(nextToken);
    if (typeof window !== "undefined" && window.history?.replaceState) {
      window.history.replaceState(null, "", `/christmas-party/ticket/${nextToken}`);
    }
  }

  const hasMultiple = allTickets.length > 1;
  const hasFamilyBundle = (ticketPayload?.orderCodes?.length || 0) > 1;
  const familyFreeCount = allTickets.filter((ticket) => ticket.passSource === "complimentary").length;
  const familyPaidCount = allTickets.filter((ticket) => ticket.passSource === "paid").length;
  const scannedTimeFormatted = activeTicketData?.attendee.checkedInAt
    ? new Date(activeTicketData.attendee.checkedInAt).toLocaleString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Manila",
      })
    : null;

  return (
    <div className="min-h-screen relative overflow-x-hidden pb-16 bg-[#071b57]">
      <InteractiveTicketBackground />
      <div className="print:hidden">
        <SiteHeader />
      </div>

      <main className="relative z-10 mx-auto max-w-xl px-4 pt-28 sm:pt-32 flex flex-col items-center gap-5 print:pt-4">
        <div className="text-center space-y-2 print:hidden">
          <span className="inline-flex items-center gap-2 rounded-full bg-[#ffd23f] border-2 border-white/80 px-4 py-1 text-[11px] font-black uppercase tracking-[0.16em] text-[#002f76] shadow-[0_4px_16px_rgba(255,210,63,0.35)]">
            <span>🎄</span> Official Event Ticket
          </span>
          <h1 className="font-fredoka text-[28px] sm:text-[34px] font-bold text-white drop-shadow-[0_3px_0_rgba(4,16,56,0.8)]">
            Merry Explorers Christmas Party
          </h1>
          <p className="text-[12.5px] font-semibold text-sky-100/90 max-w-md mx-auto">
            Tilt or drag your ticket to preview · Tap Flip for venue &amp; entrance rules
          </p>
        </div>

        {loading && (
          <div className="w-full max-w-[420px] rounded-[28px] border-4 border-[#0b2a82] bg-white p-10 text-center shadow-xl">
            <div className="text-4xl animate-bounce mb-3">🎟️</div>
            <p className="font-extrabold text-[#0b2a82]">Loading your ticket…</p>
          </div>
        )}

        {!loading && error && (
          <div className="w-full max-w-[420px] rounded-[28px] border-4 border-red-400 bg-white p-8 text-center shadow-xl space-y-4">
            <div className="text-4xl">😕</div>
            <h2 className="text-[19px] font-black text-red-700">{error}</h2>
            <p className="text-[13px] text-[#3d5a99] font-medium">
              Please open the link directly from your Merry Explorers confirmation email or look it up using your Order Code.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Link
                href="/christmas-party/ticket"
                className="inline-flex items-center gap-2 rounded-2xl bg-[#ffd23f] border-3 border-[#0b2a82] px-5 py-2.5 text-[13px] font-black text-[#0b2a82]"
              >
                Find Ticket by Order Code
              </Link>
              <Link
                href="/christmas-party"
                className="inline-flex items-center gap-2 rounded-2xl bg-white border-3 border-[#0b2a82] px-5 py-2.5 text-[13px] font-black text-[#0b2a82]"
              >
                Buy Passes
              </Link>
            </div>
          </div>
        )}

        {!loading && activeTicketData && (
          <>
            {/* Live Gate Scan Status Banner */}
            <div
              className={`w-full max-w-[430px] rounded-[22px] border-3 p-4 shadow-[0_5px_0_rgba(11,42,130,0.18)] flex items-center justify-between gap-3 print:hidden ${
                activeTicketData.status === "voided" || activeTicketData.status === "rejected"
                  ? "bg-red-50 border-red-600 text-red-900"
                  : activeTicketData.attendee.checkedIn
                  ? "bg-emerald-50 border-emerald-700 text-emerald-950"
                  : "bg-white/95 border-[#0b2a82] text-[#0b2a82]"
              }`}
            >
              <div className="min-w-0">
                <p className="text-[10.5px] font-black uppercase tracking-wider opacity-75">
                  Live Gate Scan Status
                </p>
                {activeTicketData.status === "voided" || activeTicketData.status === "rejected" ? (
                  <p className="text-[14.5px] font-black">🚫 Ticket Voided / Not Valid</p>
                ) : activeTicketData.attendee.checkedIn ? (
                  <>
                    <p className="text-[15px] font-black text-emerald-800">
                      ✅ Scanned · Entry Used
                    </p>
                    <p className="text-[11.5px] font-bold text-emerald-700">
                      {scannedTimeFormatted
                        ? `Scanned on ${scannedTimeFormatted} — single-use pass already redeemed`
                        : "Single-use pass already redeemed at entrance"}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-[15px] font-black">
                      🎟️ Valid Ticket · Ready for Entry
                    </p>
                    <p className="text-[11.5px] font-semibold text-[#3d5a99]">
                      Single-entry pass · Present QR &amp; valid ID at the Dec 19 gate
                    </p>
                  </>
                )}
              </div>

              <button
                type="button"
                disabled={refreshing}
                onClick={() => loadTicket(false)}
                className="shrink-0 rounded-xl border-2 border-[#0b2a82]/25 bg-white px-3 py-1.5 text-[11.5px] font-black text-[#0b2a82] hover:bg-[#f2faff] cursor-pointer disabled:opacity-50"
              >
                {refreshing ? "Checking…" : "↻ Refresh"}
              </button>
            </div>

            {/* Multi-Ticket Wallet Switcher when order contains 2+ passes */}
            {hasMultiple && (
              <div className="w-full max-w-[430px] rounded-[24px] border-3 border-[#0b2a82] bg-white/95 p-3.5 shadow-[0_6px_0_rgba(11,42,130,0.2)] space-y-2.5 print:hidden">
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-[11px] font-black uppercase tracking-wider text-[#0b2a82]">
                    🎟️ Choose Pass ({allTickets.length} {hasFamilyBundle ? "family passes" : `in Order ${activeTicketData.orderCode}`})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={activeIndex <= 0}
                      onClick={() => selectTicketToken(allTickets[activeIndex - 1].ticketToken)}
                      className="rounded-lg border border-[#b6dcf5] bg-[#f2faff] px-2 py-0.5 text-[11px] font-black text-[#0b2a82] disabled:opacity-35 cursor-pointer"
                      aria-label="Previous ticket"
                    >
                      ← Prev
                    </button>
                    <span className="text-[11px] font-extrabold text-[#3d5a99]">
                      {activeIndex + 1}/{allTickets.length}
                    </span>
                    <button
                      type="button"
                      disabled={activeIndex >= allTickets.length - 1}
                      onClick={() => selectTicketToken(allTickets[activeIndex + 1].ticketToken)}
                      className="rounded-lg border border-[#b6dcf5] bg-[#f2faff] px-2 py-0.5 text-[11px] font-black text-[#0b2a82] disabled:opacity-35 cursor-pointer"
                      aria-label="Next ticket"
                    >
                      Next →
                    </button>
                  </div>
                </div>

                {hasFamilyBundle && (
                  <p className="px-1 text-[10px] font-extrabold text-[#3d5a99]">
                    {familyFreeCount} FREE · ADVENTURE 3 <span className="mx-1 text-slate-300">|</span> {familyPaidCount} PAID · ADDITIONAL PASSES
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {allTickets.map((item, idx) => {
                    const isSelected = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectTicketToken(item.ticketToken)}
                        className={`flex items-center justify-between gap-2 rounded-xl border-2 px-3 py-2 text-left transition-all cursor-pointer ${
                          isSelected
                            ? "bg-[#fff6cf] border-[#0b2a82] shadow-[0_3px_0_#0b2a82]"
                            : "bg-[#f8fbff] border-[#cfe6f9] hover:border-[#0b2a82]/60"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="font-mono text-[10px] font-black text-[#0033A0]">
                              {item.ticketNumber || `PASS #${idx + 1}`}
                            </p>
                            {item.role === "student" && (
                              <span className="rounded bg-indigo-100 px-1.5 py-0.2 text-[9px] font-black text-indigo-800 uppercase">
                                🎓 Student
                              </span>
                            )}
                            {item.role === "guardian" && (
                              <span className="rounded bg-sky-100 px-1.5 py-0.2 text-[9px] font-black text-sky-800 uppercase">
                                👨‍👩‍👧 Guardian
                              </span>
                            )}
                            {item.passSourceLabel && (
                              <span className={`rounded px-1.5 py-0.5 text-[8px] font-black uppercase ${
                                item.passSource === "complimentary"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-blue-100 text-blue-800"
                              }`}>
                                {item.passSourceLabel}
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[12.5px] font-extrabold text-[#0b2a82]">
                            {item.fullName}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${
                            item.checkedIn
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-[#eef4ff] text-[#0033A0]"
                          }`}
                        >
                          {item.checkedIn ? "✅ Scanned" : "Ready"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <VirtualTicket3D key={activeTicketData.attendee.ticketToken} ticket={activeTicketData} />
          </>
        )}
      </main>
    </div>
  );
}
