"use client";

import { useState, useMemo, useRef } from "react";
import Link from "next/link";
import useSWR from "swr";
import { AppShell } from "@/components/app-shell";
import { TicketQrScannerModal } from "@/components/admin/TicketQrScannerModal";
import { useAuth } from "@/lib/auth-context";
import { swrFetcher, SWR_ADMIN_CONFIG } from "@/lib/swr-fetcher";
import { readReceipt } from "@/lib/receipt-ocr";
import { DatePickerField } from "@/components/ui/date-picker-field";
import type { ChristmasPassOrder } from "@/lib/event-passes";

type EnrolledFamilyOption = {
  id: string;
  childName: string;
  parentName: string;
  email: string;
  phone: string;
  program: string;
  adventureNumber: number | null;
};

type AdminSummary = {
  eventTitle: string;
  eventDate: string;
  eventTime: string;
  eventVenue: string;
  eventAddress: string;
  saleStartDate: string;
  salesOpen: boolean;
  underDevelopment?: boolean;
  isBeforeStartDate: boolean;
  isSoldOut: boolean;
  maxPasses: number;
  maxPassesPerFamily: number;
  takenPasses: number;
  remainingPasses: number;
  adv3Price: number;
  regularPrice: number;
  verifiedPasses?: number;
  verifiedAdditionalPasses?: number;
  pendingPasses?: number;
  checkedInPasses?: number;
  verifiedRevenue?: number;
  complimentaryPasses?: number;
  complimentaryStudents?: number;
  complimentaryUnsentEmails?: number;
  totalOrders?: number;
  ticketSeq?: number;
};

type FilterTab = "pending_verification" | "verified" | "checked_in" | "adv3_free" | "all" | "archived";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending_verification: { label: "⏳ Pending Review", cls: "bg-amber-50 text-amber-800 border-amber-300" },
  verifying: { label: "⏳ Verifying", cls: "bg-amber-50 text-amber-800 border-amber-300" },
  verified: { label: "✅ Verified", cls: "bg-emerald-50 text-emerald-800 border-emerald-300" },
  rejected: { label: "✕ Rejected", cls: "bg-red-50 text-red-700 border-red-200" },
  voided: { label: "🚫 Voided", cls: "bg-slate-100 text-slate-600 border-slate-300" },
};

const METHOD_LABEL: Record<string, string> = {
  gcash: "GCash",
  bpi: "BPI",
  "mari-bank": "Mari Bank",
  cash: "Cash (Admin)",
  complimentary: "Complimentary",
};

function isComplimentaryPass(o: ChristmasPassOrder): boolean {
  return Boolean(o.isComplimentary || o.pricingTier === "adventure3_free" || o.pricingTier === "complimentary");
}

function getComplimentaryBadgeText(o: ChristmasPassOrder): { pill: string; sub: string } {
  const prog = String(o.complimentarySource || o.familyClaim?.program || "").toLowerCase();
  if (prog === "ballet") {
    return { pill: "🩰 Ballet Free · ₱0", sub: "2 Guardians / Guests · Performer Free" };
  }
  if (prog === "custom") {
    return { pill: "🎁 Complimentary · ₱0", sub: `Admin Issued (${o.quantity}×) · Not in quota` };
  }
  return { pill: "🎓 Adv 3 Free · ₱0", sub: "Student + Guardian · Not in quota" };
}

function fmtDateTime(value?: string | Date | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Manila",
  });
}

export default function AdminEventPassesPage() {
  const { user, userProfile } = useAuth();
  const [tab, setTab] = useState<FilterTab>("pending_verification");
  const [search, setSearch] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<ChristmasPassOrder | null>(null);
  const [verifyEmailPreviewOpen, setVerifyEmailPreviewOpen] = useState(false);
  const [sendEmailOnVerify, setSendEmailOnVerify] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");

  // Review / Reject / Void inputs
  const [actionMode, setActionMode] = useState<"none" | "reject" | "void" | "delete">("none");
  const [reasonInput, setReasonInput] = useState("");
  const [notifyBuyerOnReject, setNotifyBuyerOnReject] = useState(true);

  // Edit attendee name state
  const [editingAttendeeId, setEditingAttendeeId] = useState<string | null>(null);
  const [editingAttendeeName, setEditingAttendeeName] = useState("");
  const [undoCheckinTarget, setUndoCheckinTarget] = useState<{ orderId: string; attendeeId: string; fullName: string } | null>(null);

  const { data, isLoading, mutate } = useSWR<{
    success: boolean;
    summary: AdminSummary;
    orders: ChristmasPassOrder[];
    enrolledFamilies?: EnrolledFamilyOption[];
  }>("/api/christmas-passes?scope=admin", swrFetcher, {
    ...SWR_ADMIN_CONFIG,
    refreshInterval: tab === "checked_in" ? 10_000 : 0,
  });

  const summary = data?.summary;
  const orders = useMemo(() => data?.orders ?? [], [data?.orders]);
  const enrolledFamilies = useMemo(() => data?.enrolledFamilies ?? [], [data?.enrolledFamilies]);
  const selectedEmailBundle = useMemo(() => {
    const registrationId = String(selectedOrder?.familyClaim?.matchedRegistrationId || "");
    if (!selectedOrder || selectedOrder.status !== "verified" || !registrationId) return null;
    const isAdventure3Free = (order: ChristmasPassOrder) =>
      order.pricingTier === "adventure3_free" || order.complimentarySource === "adventure3";
    const isPaidOrder = (order: ChristmasPassOrder) => !isComplimentaryPass(order);
    const familyOrders = orders.filter((order) =>
      order.status === "verified" && String(order.familyClaim?.matchedRegistrationId || "") === registrationId
    ).filter((order) => isAdventure3Free(order) || isPaidOrder(order));
    if (!familyOrders.some((order) => order.id === selectedOrder.id)) familyOrders.push(selectedOrder);
    const hasComplimentary = familyOrders.some(isAdventure3Free);
    const hasPaid = familyOrders.some(isPaidOrder);
    if (!hasComplimentary || !hasPaid) return null;
    return { totalPasses: familyOrders.reduce((sum, order) => sum + Number(order.quantity || order.attendees.length), 0) };
  }, [orders, selectedOrder]);
  const verifyEmailOrders = useMemo(() => {
    if (!selectedOrder) return [];
    const registrationId = String(selectedOrder.familyClaim?.matchedRegistrationId || "");
    const related = registrationId
      ? orders.filter((order) =>
          order.status === "verified" &&
          String(order.familyClaim?.matchedRegistrationId || "") === registrationId &&
          (order.pricingTier === "adventure3_free" || order.complimentarySource === "adventure3" || !isComplimentaryPass(order))
        )
      : [];
    if (!related.some((order) => order.id === selectedOrder.id)) related.push(selectedOrder);
    return related;
  }, [orders, selectedOrder]);

  const checkedInRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders
      .filter((order) => order.status === "verified")
      .flatMap((order) => order.attendees
        .filter((attendee) => attendee.checkedIn)
        .map((attendee) => ({ order, attendee })))
      .filter(({ order, attendee }) => {
        if (!q) return true;
        return [
          attendee.fullName,
          attendee.ticketNumber,
          attendee.role,
          attendee.checkedInBy,
          order.orderCode,
          order.buyerEmail,
          order.buyerContactNumber,
          order.referenceNumber,
        ].filter(Boolean).join(" ").toLowerCase().includes(q);
      })
      .sort((a, b) => new Date(b.attendee.checkedInAt || 0).getTime() - new Date(a.attendee.checkedInAt || 0).getTime());
  }, [orders, search]);

  const checkInAnalytics = useMemo(() => {
    const verifiedAttendees = orders
      .filter((order) => order.status === "verified")
      .flatMap((order) => order.attendees.map((attendee) => ({ order, attendee })));
    const checkedRows = verifiedAttendees.filter(({ attendee }) => attendee.checkedIn);
    const hourly = new Map<string, { label: string; count: number; firstAt: number }>();

    for (const { attendee } of checkedRows) {
      if (!attendee.checkedInAt) continue;
      const timestamp = new Date(attendee.checkedInAt).getTime();
      if (Number.isNaN(timestamp)) continue;
      const label = new Intl.DateTimeFormat("en-PH", {
        hour: "numeric",
        hour12: true,
        timeZone: "Asia/Manila",
      }).format(timestamp);
      const bucket = hourly.get(label);
      if (bucket) {
        bucket.count += 1;
        bucket.firstAt = Math.min(bucket.firstAt, timestamp);
      } else {
        hourly.set(label, { label, count: 1, firstAt: timestamp });
      }
    }

    const hourlyScans = Array.from(hourly.values()).sort((a, b) => a.firstAt - b.firstAt);
    const latestScan = checkedRows
      .map(({ attendee }) => attendee.checkedInAt ? new Date(attendee.checkedInAt).getTime() : 0)
      .filter((timestamp) => Number.isFinite(timestamp) && timestamp > 0)
      .sort((a, b) => b - a)[0];

    return {
      total: checkedRows.length,
      verifiedTotal: verifiedAttendees.length,
      paid: checkedRows.filter(({ order }) => !isComplimentaryPass(order)).length,
      complimentary: checkedRows.filter(({ order }) => isComplimentaryPass(order)).length,
      rate: verifiedAttendees.length ? Math.round((checkedRows.length / verifiedAttendees.length) * 100) : 0,
      latestScan: latestScan ? fmtDateTime(new Date(latestScan)) : "—",
      hourlyScans,
    };
  }, [orders]);

  async function authedFetch(url: string, init: RequestInit) {
    if (!user) throw new Error("Your session has expired. Please sign in again.");
    const token = await user.getIdToken();
    return fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
    });
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 4500);
  }

  function openOrderModal(order: ChristmasPassOrder) {
    setSelectedOrder(order);
    setActionMode("none");
    setReasonInput("");
    setEditingAttendeeId(null);
    setEditingAttendeeName("");
  }

  async function runPatchAction(orderId: string, payload: Record<string, any>, successMsg: (res: any) => string) {
    setBusy(true);
    try {
      const res = await authedFetch(`/api/christmas-passes/${orderId}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...payload,
          actorName: userProfile?.fullName || user?.email || "Admin",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        showToast(`❌ ${json.error || "Action failed"}`);
        return null;
      }
      showToast(successMsg(json));
      const refreshed = await mutate();
      if (refreshed?.orders && selectedOrder?.id === orderId) {
        const updated = refreshed.orders.find((o) => o.id === orderId) || null;
        setSelectedOrder(updated);
      }
      setActionMode("none");
      setReasonInput("");
      return json;
    } catch (err: any) {
      showToast(`❌ ${err?.message || "Network error"}`);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function confirmUndoCheckin() {
    if (!undoCheckinTarget) return;
    const target = undoCheckinTarget;
    const result = await runPatchAction(
      target.orderId,
      { action: "toggle_checkin", attendeeId: target.attendeeId, checkedIn: false },
      () => `↩️ ${target.fullName}'s check-in was undone; the ticket can be scanned again.`
    );
    if (result) setUndoCheckinTarget(null);
  }

  async function runPermanentDelete(orderId: string) {
    setBusy(true);
    try {
      const res = await authedFetch(`/api/christmas-passes/${orderId}`, {
        method: "DELETE",
        body: JSON.stringify({
          reason: reasonInput.trim() || "Deleted permanently by admin",
          actorName: userProfile?.fullName || user?.email || "Admin",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        showToast(`❌ ${json.error || "Delete failed"}`);
        return;
      }
      showToast("🗑️ Pass order and receipt permanently deleted. Quota updated.");
      setSelectedOrder(null);
      setActionMode("none");
      setReasonInput("");
      await mutate();
    } catch (err: any) {
      showToast(`❌ ${err?.message || "Network error"}`);
    } finally {
      setBusy(false);
    }
  }

  async function savePassSettings(payload: Record<string, any>, closeModal = false) {
    setBusy(true);
    try {
      const res = await authedFetch("/api/christmas-passes/settings", {
        method: "PATCH",
        body: JSON.stringify({
          ...payload,
          actorName: userProfile?.fullName || user?.email || "Admin",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        showToast(`❌ ${json.error || "Failed to update settings"}`);
        return;
      }
      showToast("✅ Event pass settings updated!");
      if (closeModal) setSettingsOpen(false);
      await mutate();
    } catch {
      showToast("❌ Network error updating settings");
    } finally {
      setBusy(false);
    }
  }

  const counts = useMemo(() => {
    return {
      pending_verification: orders.filter((o) => o.status === "pending_verification").length,
      verified: orders.filter((o) => o.status === "verified").length,
      checked_in: orders
        .filter((o) => o.status === "verified")
        .reduce((total, order) => total + order.attendees.filter((attendee) => attendee.checkedIn).length, 0),
      adv3_free: orders.filter((o) => o.status === "verified" && isComplimentaryPass(o)).length,
      all: orders.length,
      archived: orders.filter((o) => o.status === "rejected" || o.status === "voided").length,
    };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      const isFree = isComplimentaryPass(o);
      if (tab === "pending_verification" && o.status !== "pending_verification") return false;
      if (tab === "verified" && o.status !== "verified") return false;
      if (tab === "checked_in" && !(o.status === "verified" && o.attendees.some((attendee) => attendee.checkedIn))) return false;
      if (tab === "adv3_free" && !(o.status === "verified" && isFree)) return false;
      if (tab === "archived" && o.status !== "rejected" && o.status !== "voided") return false;
      if (!q) return true;
      const haystack = [
        o.orderCode,
        o.buyerEmail,
        o.buyerContactNumber,
        o.referenceNumber,
        o.familyClaim?.matchedChildName,
        o.familyClaim?.matchedParentName,
        ...o.attendees.flatMap((a) => [a.fullName, a.ticketNumber || ""]),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [orders, tab, search]);

  function exportVerifiedCsv() {
    const rows = [["Ticket #", "Attendee Name", "Pass Role", "Checked In", "Rate Tier", "Unit Price", "Counts in Quota", "Order Code", "Buyer Email", "Contact Number", "Reference No."]];
    for (const o of orders) {
      if (o.status !== "verified") continue;
      const isFree = isComplimentaryPass(o);
      for (const att of o.attendees) {
        rows.push([
          att.ticketNumber || "",
          att.fullName,
          att.role === "student" ? "Student" : att.role === "guardian" ? "Guardian" : "Adult Guest",
          att.checkedIn ? "Yes" : "No",
          isFree ? getComplimentaryBadgeText(o).pill : o.pricingTier === "adventure3" ? "Adventure 3 Family" : "Regular Guest",
          String(o.unitPrice),
          isFree ? "No" : "Yes",
          o.orderCode,
          o.buyerEmail,
          o.buyerContactNumber,
          o.referenceNumber,
        ]);
      }
    }
    const csv = rows
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "christmas-party-adult-passes-2026.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell
      title="Christmas Party Passes"
      description="Manage Dec 19 Additional Merry Family Celebration Passes, verify receipts, issue Ticket #s, and check in guests."
    >
      {toast && (
        <div className="rounded-2xl border border-[#bfdbfe] bg-white px-4 py-3 text-[13px] font-bold text-[#002f76] shadow-md">
          {toast}
        </div>
      )}

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIssueOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0033A0] hover:bg-[#002270] px-4 py-2 text-[12.5px] font-black text-white shadow-sm cursor-pointer"
          >
            <span>➕</span>
            <span>Add Tickets</span>
          </button>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-[12.5px] font-black text-white shadow-sm cursor-pointer"
          >
            <span>📷</span>
            <span>Scan QR Ticket</span>
          </button>
          <button
            type="button"
            onClick={exportVerifiedCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-[12.5px] font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
          >
            <span>⬇️</span>
            <span>Export Guest List (CSV)</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-[#002f76] px-4 py-2 text-[12.5px] font-bold text-white hover:bg-[#003ea8] shadow-sm cursor-pointer"
        >
          <span>⚙️</span>
          <span>Event Settings &amp; Quota</span>
        </button>
      </div>

      {/* Public Under Development Banner Indicator */}
      {summary?.underDevelopment && (
        <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[12.5px] font-bold text-amber-950">
            🚧 <strong>Under Development Mode Active:</strong> Public visitors on the homepage and{" "}
            <code className="bg-amber-100 px-1.5 py-0.5 rounded text-amber-900">/christmas-party</code> see the
            Under Development notice instead of live checkout.
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => savePassSettings({ underDevelopment: false })}
            className="shrink-0 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 text-[12px] font-black shadow-xs cursor-pointer disabled:opacity-50"
          >
            🚀 Go Live Now
          </button>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">Additional Pass Quota</p>
          <p className="mt-1 text-[24px] font-black text-[#002f76]">
            {summary?.takenPasses ?? 0} <span className="text-[14px] font-bold text-[#94a3b8]">/ {summary?.maxPasses ?? 20}</span>
          </p>
          <p className="text-[11.5px] font-semibold text-emerald-700 mt-0.5">
            {summary?.remainingPasses ?? 20} additional left (Free excluded)
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">Pending Verification</p>
          <p className="mt-1 text-[24px] font-black text-amber-600">{summary?.pendingPasses ?? 0}</p>
          <p className="text-[11.5px] font-semibold text-[#64748b] mt-0.5">
            {counts.pending_verification} order{counts.pending_verification === 1 ? "" : "s"} to review
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">Complimentary Passes</p>
          <p className="mt-1 text-[24px] font-black text-indigo-700">{summary?.complimentaryPasses ?? 0}</p>
          <p className="text-[11.5px] font-semibold text-[#64748b] mt-0.5">
            {summary?.complimentaryStudents ?? 0} families · Adv 3 &amp; Ballet Free
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">Party Check-Ins</p>
          <p className="mt-1 text-[24px] font-black text-[#0050d5]">
            {summary?.checkedInPasses ?? 0} <span className="text-[14px] font-bold text-[#94a3b8]">/ {summary?.verifiedPasses ?? 0}</span>
          </p>
          <p className="text-[11.5px] font-semibold text-[#64748b] mt-0.5">All paid + free tickets</p>
        </div>

        <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs col-span-2 lg:col-span-1">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">Verified Revenue</p>
          <p className="mt-1 text-[24px] font-black text-[#002f76]">
            ₱{Number(summary?.verifiedRevenue ?? 0).toLocaleString("en-PH")}
          </p>
          <p className="text-[11.5px] font-semibold text-[#64748b] mt-0.5">
            {summary?.salesOpen ? "🟢 Sales Open" : "🔴 Sales Paused"}
          </p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "pending_verification", label: `Pending Review (${counts.pending_verification})` },
                { id: "verified", label: `All Verified (${counts.verified})` },
                { id: "checked_in", label: `✅ Checked In (${counts.checked_in})` },
                { id: "adv3_free", label: `🎁 Complimentary (${counts.adv3_free})` },
                { id: "all", label: `All Orders (${counts.all})` },
                { id: "archived", label: `Rejected / Voided (${counts.archived})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3.5 py-2 rounded-xl text-[12.5px] font-bold border transition-all cursor-pointer ${
                  tab === item.id
                    ? "bg-[#002f76] text-white border-[#002f76] shadow-xs"
                    : "bg-[#f8faff] text-[#475569] border-[#e2e8f0] hover:bg-[#eef4ff]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Ticket #, Name, Email, Order Code, Ref #"
              className="w-full md:w-80 rounded-xl border border-[#cbd5e1] bg-[#f8faff] px-3.5 py-2 text-[13px] font-medium text-[#002f76] outline-none focus:border-[#0050d5] focus:bg-white"
            />
            {tab === "checked_in" && (
              <button
                type="button"
                onClick={() => mutate()}
                className="shrink-0 rounded-xl border border-[#cbd5e1] bg-white px-3.5 py-2 text-[12px] font-bold text-[#0033A0] hover:bg-[#eef4ff]"
              >
                ↻ Refresh
              </button>
            )}
          </div>
        </div>
      </div>

      {tab === "checked_in" && (
        <section className="space-y-3" aria-label="Event check-in analytics">
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">Guests Scanned</p>
              <p className="mt-1 text-[24px] font-black text-[#0050d5]">{checkInAnalytics.total}<span className="text-[14px] font-bold text-[#94a3b8]"> / {checkInAnalytics.verifiedTotal}</span></p>
              <p className="text-[11.5px] font-semibold text-[#64748b] mt-0.5">Verified tickets checked in</p>
            </div>
            <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">Attendance Rate</p>
              <p className="mt-1 text-[24px] font-black text-emerald-700">{checkInAnalytics.rate}%</p>
              <p className="text-[11.5px] font-semibold text-[#64748b] mt-0.5">Of verified tickets</p>
            </div>
            <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">Paid · Complimentary</p>
              <p className="mt-1 text-[24px] font-black text-[#002f76]">{checkInAnalytics.paid}<span className="text-[14px] font-bold text-[#94a3b8]"> · </span><span className="text-indigo-700">{checkInAnalytics.complimentary}</span></p>
              <p className="text-[11.5px] font-semibold text-[#64748b] mt-0.5">Scanned guests by pass type</p>
            </div>
            <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">Latest Scan</p>
              <p className="mt-1 text-[17px] font-black text-[#002f76]">{checkInAnalytics.latestScan}</p>
              <p className="text-[11.5px] font-semibold text-[#64748b] mt-0.5">Philippine time</p>
            </div>
          </div>

          {checkInAnalytics.hourlyScans.length > 0 && (
            <div className="rounded-2xl bg-white border border-[#dde6f5] p-4 shadow-xs">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-[13px] font-extrabold text-[#002f76]">Arrival activity</h2>
                  <p className="text-[11px] text-[#64748b]">Scans grouped by hour · Philippine time</p>
                </div>
                <span className="text-[11px] font-bold text-[#64748b]">{checkInAnalytics.hourlyScans.length} active hour{checkInAnalytics.hourlyScans.length === 1 ? "" : "s"}</span>
              </div>
              <div className="flex items-end gap-2 min-h-24 overflow-x-auto pb-1">
                {checkInAnalytics.hourlyScans.map((hour) => {
                  const maxCount = Math.max(...checkInAnalytics.hourlyScans.map((entry) => entry.count));
                  const height = Math.max(12, Math.round((hour.count / maxCount) * 64));
                  return (
                    <div key={hour.label} className="min-w-12 flex flex-col items-center gap-1.5" title={`${hour.label}: ${hour.count} scan${hour.count === 1 ? "" : "s"}`}>
                      <span className="text-[10px] font-extrabold text-[#002f76]">{hour.count}</span>
                      <div className="w-7 rounded-t-md bg-gradient-to-t from-[#0050d5] to-[#49a3ff]" style={{ height }} />
                      <span className="text-[10px] font-semibold text-[#64748b] whitespace-nowrap">{hour.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Orders Table */}
      <div className="rounded-2xl bg-white border border-[#dde6f5] shadow-xs overflow-hidden">
        {isLoading ? (
          <div className="p-10 text-center text-[13.5px] font-semibold text-[#64748b]">
            Loading Christmas Party pass orders…
          </div>
        ) : tab === "checked_in" ? (
          checkedInRows.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="text-3xl">🎟️</div>
              <p className="text-[14px] font-bold text-[#334155]">No scanned tickets match this view.</p>
              <p className="text-[12.5px] text-[#64748b]">Scanned guests will appear here as soon as their tickets are checked in.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="bg-[#f8faff] border-b border-[#e2eaf8] text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">
                    <th className="px-4 py-3">Ticket</th>
                    <th className="px-4 py-3">Attendee</th>
                    <th className="px-4 py-3">Scanned At</th>
                    <th className="px-4 py-3">Scanned By</th>
                    <th className="px-4 py-3">Order / Pass</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9]">
                  {checkedInRows.map(({ order, attendee }) => (
                    <tr key={attendee.id} className="hover:bg-[#f8faff] transition-colors">
                      <td className="px-4 py-3.5">
                        <span className="font-mono text-[11px] font-black bg-[#0033A0] text-[#ffd84d] px-2 py-1 rounded-md">{attendee.ticketNumber || "—"}</span>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-extrabold text-[#0f172a]">{attendee.fullName}</p>
                        <p className="text-[11px] text-[#64748b]">{attendee.role === "student" ? "🎓 Student" : attendee.role === "guardian" ? "👨‍👩‍👧 Guardian" : "Adult Guest"}</p>
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-emerald-800">{fmtDateTime(attendee.checkedInAt)}</td>
                      <td className="px-4 py-3.5 text-[#475569]">{attendee.checkedInBy || "—"}</td>
                      <td className="px-4 py-3.5">
                        <p className="font-mono font-bold text-[#002f76]">{order.orderCode}</p>
                        <p className="text-[11px] text-[#64748b]">{isComplimentaryPass(order) ? "Complimentary" : `Paid · ₱${Number(order.unitPrice).toLocaleString("en-PH")}`}</p>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <button type="button" onClick={() => openOrderModal(order)} className="rounded-xl bg-[#eef4ff] hover:bg-[#dbeafe] text-[#0033A0] px-3 py-1.5 text-[12px] font-bold cursor-pointer">Manage</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredOrders.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="text-3xl">🎟️</div>
            <p className="text-[14px] font-bold text-[#334155]">No pass orders in this view yet.</p>
            <p className="text-[12.5px] text-[#64748b]">
              Share <code className="bg-slate-100 px-1.5 py-0.5 rounded text-[#0033A0]">/christmas-party</code> with parents to start selling passes.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="bg-[#f8faff] border-b border-[#e2eaf8] text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">
                  <th className="px-4 py-3">Order / Tickets</th>
                  <th className="px-4 py-3">Registered Attendee(s)</th>
                  <th className="px-4 py-3">Contact &amp; Email</th>
                  <th className="px-4 py-3">Rate Tier</th>
                  <th className="px-4 py-3">Payment &amp; Ref</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f1f5f9]">
                {filteredOrders.map((order) => {
                  const badge = STATUS_BADGE[order.status] || {
                    label: order.status,
                    cls: "bg-slate-100 text-slate-600 border-slate-200",
                  };
                  return (
                    <tr
                      key={order.id}
                      onClick={() => openOrderModal(order)}
                      className="hover:bg-[#f8faff] transition-colors cursor-pointer"
                    >
                      <td className="px-4 py-3.5 align-top">
                        <p className="font-mono font-black text-[#002f76]">{order.orderCode}</p>
                        <p className="text-[11px] text-[#64748b] mt-0.5">{fmtDateTime(order.submittedAt)}</p>
                      </td>

                      <td className="px-4 py-3.5 align-top space-y-1">
                        {order.attendees.map((att) => (
                          <div key={att.id} className="flex flex-wrap items-center gap-1.5">
                            {att.ticketNumber && (
                              <span className="font-mono text-[10.5px] font-black bg-[#0033A0] text-[#ffd84d] px-2 py-0.5 rounded-md">
                                {att.ticketNumber}
                              </span>
                            )}
                            <span className="font-bold text-[#0f172a]">{att.fullName}</span>
                            {att.role === "student" && (
                              <span className="text-[10px] font-black bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded-full">
                                🎓 Student
                              </span>
                            )}
                            {att.role === "guardian" && (
                              <span className="text-[10px] font-black bg-sky-100 text-sky-800 px-1.5 py-0.5 rounded-full">
                                👨‍👩‍👧 Guardian
                              </span>
                            )}
                            {att.checkedIn && (
                              <span className="text-[10px] font-black bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded-full">
                                ID Checked In
                              </span>
                            )}
                          </div>
                        ))}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <p className="font-semibold text-[#334155]">{order.buyerEmail}</p>
                        <p className="text-[11.5px] text-[#64748b]">{order.buyerContactNumber}</p>
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        {isComplimentaryPass(order) ? (
                          (() => {
                            const comp = getComplimentaryBadgeText(order);
                            return (
                              <div>
                                <span className="inline-block rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-800">
                                  {comp.pill}
                                </span>
                                <p className="text-[10.5px] font-semibold text-[#64748b] mt-1">
                                  {comp.sub}
                                </p>
                              </div>
                            );
                          })()
                        ) : order.pricingTier === "adventure3" ? (
                          <div>
                            <span className="inline-block rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                              Adv 3 · ₱{order.unitPrice}
                            </span>
                            {order.familyClaim?.matchedChildName && (
                              <p className="text-[11px] text-[#64748b] mt-1">
                                Student: {order.familyClaim.matchedChildName}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="inline-block rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                            Guest · ₱{order.unitPrice}
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        {isComplimentaryPass(order) ? (
                          <div>
                            <p className="font-black text-indigo-700">
                              FREE (₱0){" "}
                              <span className="text-[11px] font-semibold text-[#64748b]">
                                ({order.quantity}×)
                              </span>
                            </p>
                            <p className="text-[11px] text-[#475569]">
                              {order.confirmationEmailSent ? "✉️ Ticket Emailed" : "⏳ Email Not Yet Sent"}
                            </p>
                          </div>
                        ) : (
                          <>
                            <p className="font-black text-[#002f76]">
                              ₱{Number(order.amountPaid).toLocaleString("en-PH")}{" "}
                              <span className="text-[11px] font-semibold text-[#64748b]">
                                ({order.quantity}×)
                              </span>
                            </p>
                            <p className="text-[11px] text-[#475569]">
                              {METHOD_LABEL[order.paymentMethod] || order.paymentMethod} ·{" "}
                              <span className="font-mono font-bold">{order.referenceNumber}</span>
                            </p>
                          </>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-extrabold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>

                      <td className="px-4 py-3.5 align-top text-right" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => openOrderModal(order)}
                          className="rounded-xl bg-[#eef4ff] hover:bg-[#dbeafe] text-[#0033A0] px-3 py-1.5 text-[12px] font-bold cursor-pointer"
                        >
                          {order.status === "pending_verification" ? "Review Receipt" : "Manage"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Order Review / Detail Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[92vh] rounded-3xl bg-white shadow-2xl border border-[#dbe6f6] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-gradient-to-r from-[#002f76] to-[#0050d5] text-white flex items-center justify-between">
              <div>
                <p className="text-[10.5px] font-extrabold uppercase tracking-widest text-white/75">
                  {isComplimentaryPass(selectedOrder)
                    ? `${getComplimentaryBadgeText(selectedOrder).pill} (Excluded from Paid Quota)`
                    : "Christmas Party Merry Family Celebration Pass Order"}
                </p>
                <h3 className="text-[19px] font-black flex items-center gap-2">
                  <span>{selectedOrder.orderCode}</span>
                  <span className="text-[12px] font-extrabold bg-white/20 px-2.5 py-0.5 rounded-full">
                    {selectedOrder.quantity} Pass{selectedOrder.quantity > 1 ? "es" : ""}
                  </span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Rate Verification Audit Box */}
              <div className="rounded-2xl border border-[#e2eaf8] bg-[#f8faff] p-4 space-y-2 text-[13px]">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="font-extrabold text-[#002f76]">Pricing &amp; Family Verification</span>
                  <span
                    className={`rounded-full px-3 py-0.5 text-[11px] font-black border ${
                      isComplimentaryPass(selectedOrder)
                        ? "bg-indigo-50 text-indigo-800 border-indigo-300"
                        : selectedOrder.pricingTier === "adventure3"
                        ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                        : "bg-slate-100 text-slate-700 border-slate-300"
                    }`}
                  >
                    {isComplimentaryPass(selectedOrder)
                      ? `${getComplimentaryBadgeText(selectedOrder).pill} (Not in Quota)`
                      : selectedOrder.pricingTier === "adventure3"
                      ? `Adventure 3 Family Rate · ₱${selectedOrder.unitPrice}`
                      : `Standard Guest Rate · ₱${selectedOrder.unitPrice}`}
                  </span>
                </div>
                {(selectedOrder.pricingTier === "adventure3" || isComplimentaryPass(selectedOrder)) && (
                  <p className="text-[12.5px] text-emerald-800 font-semibold">
                    {isComplimentaryPass(selectedOrder)
                      ? selectedOrder.complimentarySource === "ballet" || selectedOrder.familyClaim?.program === "ballet"
                        ? "Enrolled Ballet Performer (2 Complimentary Passes)"
                        : selectedOrder.complimentarySource === "custom"
                        ? "Admin Complimentary Issuance"
                        : "Enrolled Adventure 3 Student"
                      : `Matched via ${selectedOrder.familyClaim?.matchedBy}`}
                    {selectedOrder.familyClaim?.matchedChildName && ` · Student: ${selectedOrder.familyClaim.matchedChildName}`}
                    {selectedOrder.familyClaim?.matchedParentName && ` (Guardian: ${selectedOrder.familyClaim.matchedParentName})`}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2 pt-1 text-[12.5px]">
                  <p><strong>Email:</strong> {selectedOrder.buyerEmail}</p>
                  <p><strong>Contact:</strong> {selectedOrder.buyerContactNumber || "—"}</p>
                  <p><strong>Method:</strong> {METHOD_LABEL[selectedOrder.paymentMethod] || selectedOrder.paymentMethod}</p>
                  <p><strong>Reference:</strong> <span className="font-mono font-bold">{selectedOrder.referenceNumber || "Complimentary"}</span></p>
                  <p><strong>Expected Total:</strong> ₱{selectedOrder.expectedTotal.toLocaleString("en-PH")}</p>
                  <p><strong>Amount Paid:</strong> <strong className="text-emerald-700">₱{selectedOrder.amountPaid.toLocaleString("en-PH")}</strong></p>
                </div>
              </div>

              {/* Attendees & Party Check-In / Name Edit */}
              <div className="space-y-2">
                <p className="text-[11.5px] font-black uppercase tracking-wider text-[#64748b]">
                  Registered Attendees ({selectedOrder.attendees.length})
                </p>
                <div className="space-y-2">
                  {selectedOrder.attendees.map((att, idx) => (
                    <div
                      key={att.id}
                      className="rounded-2xl border border-[#dde6f5] bg-white p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="flex-1 min-w-0">
                        {editingAttendeeId === att.id ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={editingAttendeeName}
                              onChange={(e) => setEditingAttendeeName(e.target.value)}
                              className="flex-1 rounded-xl border border-[#0050d5] px-3 py-1.5 text-[13px] font-bold text-[#002f76]"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                const ok = await runPatchAction(
                                  selectedOrder.id!,
                                  { action: "edit_attendee", attendeeId: att.id, fullName: editingAttendeeName },
                                  () => "✓ Attendee name updated"
                                );
                                if (ok) setEditingAttendeeId(null);
                              }}
                              className="rounded-lg bg-emerald-600 text-white px-2.5 py-1.5 text-[11.5px] font-bold cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAttendeeId(null)}
                              className="rounded-lg bg-slate-100 text-slate-600 px-2.5 py-1.5 text-[11.5px] font-bold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            {att.ticketNumber ? (
                              <span className="font-mono text-[12px] font-black bg-[#0033A0] text-[#ffd84d] px-2.5 py-1 rounded-lg">
                                {att.ticketNumber}
                              </span>
                            ) : (
                              <span className="text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-md">
                                #{idx + 1} · Ticket Pending
                              </span>
                            )}
                            <span className="font-extrabold text-[14.5px] text-[#002f76]">{att.fullName}</span>
                            {att.ticketToken && (
                              <Link
                                href={`/christmas-party/ticket/${att.ticketToken}`}
                                target="_blank"
                                className="inline-flex items-center gap-1 rounded-lg bg-[#fff6cf] border border-[#0b2a82]/30 px-2 py-0.5 text-[11px] font-extrabold text-[#0b2a82] hover:bg-[#ffe066]"
                              >
                                🎟️ 3D Ticket ↗
                              </Link>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAttendeeId(att.id);
                                setEditingAttendeeName(att.fullName);
                              }}
                              className="text-[11px] font-bold text-[#0050d5] hover:underline cursor-pointer"
                            >
                              Edit Name
                            </button>
                          </div>
                        )}
                      </div>

                      {selectedOrder.status === "verified" &&
                        (att.checkedIn ? (
                          <div className="flex flex-col items-end gap-1.5">
                            <div className="rounded-xl px-3.5 py-1.5 text-[11.5px] font-black border bg-emerald-600 text-white border-emerald-700 text-right">
                              <span>🔒 Checked In (Used)</span>
                              {att.checkedInAt && (
                                <p className="text-[10px] font-bold text-emerald-100 leading-tight mt-0.5">
                                  {fmtDateTime(att.checkedInAt)}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setUndoCheckinTarget({ orderId: selectedOrder.id!, attendeeId: att.id, fullName: att.fullName })}
                              className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[10.5px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                            >
                              Undo check-in
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              runPatchAction(
                                selectedOrder.id!,
                                { action: "toggle_checkin", attendeeId: att.id, checkedIn: true },
                                () => `✅ Checked in ${att.fullName}`
                              )
                            }
                            className="rounded-xl px-3.5 py-1.5 text-[12px] font-black border bg-white text-[#002f76] border-[#cbd5e1] hover:bg-[#eef4ff] transition-all cursor-pointer"
                          >
                            Mark Checked In
                          </button>
                        ))}
                    </div>
                  ))}
                </div>
              </div>

              {/* Payment Receipt Image */}
              {selectedOrder.receiptUrl && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-[11.5px] font-black uppercase tracking-wider text-[#64748b]">
                      Uploaded Receipt Screenshot
                    </p>
                    <a
                      href={selectedOrder.receiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[12px] font-bold text-[#0050d5] hover:underline"
                    >
                      Open Full Image ↗
                    </a>
                  </div>
                  <div className="rounded-2xl border border-[#dde6f5] bg-slate-50 p-3 flex justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={selectedOrder.receiptUrl}
                      alt="Payment Receipt"
                      className="max-h-72 rounded-xl object-contain"
                    />
                  </div>
                </div>
              )}

              {/* Reject / Void / Delete Reason Box */}
              {actionMode !== "none" && (
                <div className="rounded-2xl border-2 border-rose-200 bg-rose-50 p-4 space-y-3">
                  <p className="text-[13px] font-black text-rose-900">
                    {actionMode === "reject"
                      ? "Reject Receipt & Release Slots Back to Quota"
                      : actionMode === "void"
                      ? "Void Pass Order & Release Slots"
                      : "Permanently Delete Order & Receipt Image"}
                  </p>
                  <input
                    type="text"
                    value={reasonInput}
                    onChange={(e) => setReasonInput(e.target.value)}
                    placeholder={
                      actionMode === "reject"
                        ? "Reason (e.g. Receipt unreadable / wrong amount)"
                        : "Reason (e.g. Duplicate or cancelled)"
                    }
                    className="w-full rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-[13px] text-[#0f172a]"
                  />
                  {actionMode === "reject" && (
                    <label className="flex items-center gap-2 text-[12.5px] font-semibold text-rose-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={notifyBuyerOnReject}
                        onChange={(e) => setNotifyBuyerOnReject(e.target.checked)}
                      />
                      Email the buyer explaining the rejection so they can re-submit
                    </label>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (actionMode === "delete") {
                          runPermanentDelete(selectedOrder.id!);
                        } else {
                          runPatchAction(
                            selectedOrder.id!,
                            {
                              action: actionMode,
                              reason: reasonInput.trim() || undefined,
                              notifyBuyer: notifyBuyerOnReject,
                            },
                            () =>
                              actionMode === "reject"
                                ? "Order rejected and slots returned to quota."
                                : "Order voided and slots returned to quota."
                          );
                        }
                      }}
                      className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 text-[12.5px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      {busy ? "Processing…" : "Confirm"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setActionMode("none")}
                      className="rounded-xl bg-white border border-slate-300 text-slate-700 px-4 py-2 text-[12.5px] font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Sticky Bottom Bar */}
            <div className="px-6 py-4 border-t border-[#e2eaf8] bg-[#f8faff] flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap gap-2">
                {selectedOrder.status === "pending_verification" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setSendEmailOnVerify(Boolean(selectedOrder.buyerEmail));
                      setVerifyEmailPreviewOpen(true);
                    }}
                    className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 text-[13px] font-black shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    ✅ Review &amp; Verify Ticket
                  </button>
                )}

                {selectedOrder.status === "verified" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runPatchAction(
                        selectedOrder.id!,
                        { action: "resend_email" },
                        (res) => (res.emailSent
                          ? res.combinedPassCount
                            ? `📧 One email sent with all ${res.combinedPassCount} paid + complimentary tickets!`
                            : "📧 Ticket confirmation email re-sent!"
                          : "⚠️ Failed to send email")
                      )
                    }
                    className="rounded-xl bg-[#0033A0] hover:bg-[#002270] text-white px-4 py-2.5 text-[13px] font-bold cursor-pointer disabled:opacity-50"
                    title={selectedEmailBundle ? `One email will include all ${selectedEmailBundle.totalPasses} paid and complimentary family passes.` : undefined}
                  >
                    📧{" "}
                    {selectedEmailBundle
                      ? `Send Combined Email (${selectedEmailBundle.totalPasses} Passes)`
                      : isComplimentaryPass(selectedOrder) && !selectedOrder.confirmationEmailSent
                      ? "Send Free Pass Email"
                      : "Resend Ticket Email"}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {selectedOrder.status === "pending_verification" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setActionMode("reject")}
                    className="rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 px-3.5 py-2 text-[12.5px] font-bold cursor-pointer"
                  >
                    Reject
                  </button>
                )}
                {(selectedOrder.status === "pending_verification" || selectedOrder.status === "verified") && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setActionMode("void")}
                    className="rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 px-3.5 py-2 text-[12.5px] font-bold cursor-pointer"
                  >
                    🚫 Void
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setActionMode("delete")}
                  className="rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 px-3.5 py-2 text-[12.5px] font-bold cursor-pointer"
                >
                  🗑️ Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {verifyEmailPreviewOpen && selectedOrder && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="verify-email-preview-title" className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-[#dbe6f6] bg-white shadow-2xl">
            <header className="flex items-start justify-between gap-4 bg-gradient-to-r from-[#002f76] to-[#0050d5] px-6 py-5 text-white">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-widest text-white/75">Review before sending</p>
                <h3 id="verify-email-preview-title" className="mt-1 text-lg font-black">Verify and email these tickets?</h3>
                <p className="mt-1 text-xs text-white/85">Review the exact passes, then choose whether to email them.</p>
              </div>
              <button type="button" onClick={() => setVerifyEmailPreviewOpen(false)} className="rounded-full bg-white/15 px-3 py-1.5 font-bold hover:bg-white/25" aria-label="Close preview">✕</button>
            </header>
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="rounded-2xl border border-blue-100 bg-blue-50/70 p-4 text-sm">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">Recipient</p>
                <p className="mt-1 font-bold text-[#002f76]">{selectedOrder.buyerEmail || "No email address on this order"}</p>
                <p className="mt-1 text-xs text-slate-600">Order {selectedOrder.orderCode} · {selectedOrder.quantity} paid pass{selectedOrder.quantity === 1 ? "" : "es"}</p>
              </div>
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                <input
                  type="checkbox"
                  checked={sendEmailOnVerify}
                  onChange={(event) => setSendEmailOnVerify(event.target.checked)}
                  disabled={!selectedOrder.buyerEmail}
                  className="mt-0.5 h-4 w-4 accent-[#0033A0]"
                />
                <span>
                  <span className="block text-sm font-extrabold text-[#002f76]">Email these ticket(s) after verification</span>
                  <span className="mt-0.5 block text-xs text-slate-500">{selectedOrder.buyerEmail || "No email address is saved for this order, so verification will be email-free."}</span>
                </span>
              </label>
              {verifyEmailOrders.map((order) => {
                const complimentary = isComplimentaryPass(order);
                const label = complimentary
                  ? order.complimentarySource === "adventure3" || order.pricingTier === "adventure3_free"
                    ? "FREE · Adventure 3"
                    : order.complimentarySource === "ballet"
                    ? "FREE · Ballet"
                    : "FREE · Complimentary"
                  : "PAID · Additional pass";
                return (
                  <div key={order.id || order.orderCode} className={`rounded-2xl border p-4 ${complimentary ? "border-emerald-200 bg-emerald-50/60" : "border-slate-200 bg-white"}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-extrabold text-[#002f76]">{label}</h4>
                      <span className="text-[11px] font-semibold text-slate-500">{order.orderCode} · {order.attendees.length} ticket{order.attendees.length === 1 ? "" : "s"}</span>
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {order.attendees.map((attendee, index) => (
                        <li key={attendee.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 px-3 py-2 text-[12px]">
                          <span className="font-bold text-slate-800">{attendee.fullName} <span className="font-normal capitalize text-slate-500">· {attendee.role || "guest"}</span></span>
                          <span className="font-mono text-[11px] font-bold text-[#0033A0]">
                            {attendee.ticketNumber || (order.id === selectedOrder.id
                              ? `Expected MX-XMAS-${String((Number(summary?.ticketSeq) || 0) + index + 1).padStart(2, "0")}`
                              : `Ticket ${index + 1}`)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-right text-[11px] font-bold text-slate-600">{complimentary ? "₱0 · Free" : `₱${Number(order.amountPaid || 0).toLocaleString("en-PH")} paid`}</p>
                  </div>
                );
              })}
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">The paid ticket number shown is expected from the latest sequence and is finalized when you confirm. Only verified paid passes and matching Adventure 3 free passes are combined; Ballet and custom complimentary passes are sent separately.</p>
            </div>
            <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-4">
              <button type="button" disabled={busy} onClick={() => setVerifyEmailPreviewOpen(false)} className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">Back</button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const orderId = selectedOrder.id!;
                  setVerifyEmailPreviewOpen(false);
                  void runPatchAction(
                    orderId,
                    { action: "verify", sendEmail: sendEmailOnVerify },
                    (res) => `✅ Verified! Issued ${res.ticketNumbers}${res.emailSent ? res.combinedPassCount ? ` & sent one email with all ${res.combinedPassCount} family passes.` : " & sent Ticket # email." : " (email failed — retry Resend)"}`
                  );
                }}
                className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-black text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? "Processing…" : sendEmailOnVerify ? "Confirm, Verify & Send Email" : "Confirm Verification Only"}
              </button>
            </footer>
          </section>
        </div>
      )}

      {/* QR Scanner Modal (Phone & Laptop) */}
      {scannerOpen && (
        <TicketQrScannerModal
          onClose={() => setScannerOpen(false)}
          getIdToken={async () => {
            if (!user) throw new Error("Not signed in");
            return user.getIdToken();
          }}
          actorName={userProfile?.fullName || user?.email || "Admin"}
          onCheckedIn={() => {
            mutate();
          }}
        />
      )}

      {/* Event Settings Modal */}
      {settingsOpen && summary && (
        <SettingsModal
          summary={summary}
          onClose={() => setSettingsOpen(false)}
          onSave={(payload) => savePassSettings(payload, true)}
          busy={busy}
        />
      )}

      {/* Admin Add / Issue Tickets Modal */}
      {issueOpen && (
        <IssuePassesModal
          summary={summary}
          enrolledFamilies={enrolledFamilies}
          authedFetch={authedFetch}
          actorName={userProfile?.fullName || user?.email || "Admin"}
          onClose={() => setIssueOpen(false)}
          onSuccess={async (msg) => {
            showToast(msg);
            await mutate();
          }}
        />
      )}

      {undoCheckinTarget && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#071b57]/55 p-4 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="undo-checkin-title"
            aria-describedby="undo-checkin-description"
            className="w-full max-w-md overflow-hidden rounded-3xl border-2 border-[#b6dcf5] bg-white shadow-[0_24px_80px_rgba(0,25,90,0.35)]"
          >
            <div className="flex items-start gap-4 bg-gradient-to-r from-[#002f76] to-[#0050d5] px-6 py-5 text-white">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[#ffd84d] bg-white/15 text-2xl text-[#ffd84d]">↶</div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#ffd84d]">Ticket check-in</p>
                <h2 id="undo-checkin-title" className="mt-1 text-xl font-black">Undo this check-in?</h2>
                <p className="mt-1 text-sm font-semibold text-blue-100">{undoCheckinTarget.fullName}</p>
              </div>
            </div>
            <div className="space-y-4 px-6 py-5">
              <p id="undo-checkin-description" className="text-sm leading-6 text-slate-600">
                This ticket will become ready to scan again. Use this if the guest was checked in by mistake or needs to re-enter.
              </p>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setUndoCheckinTarget(null)}
                  className="rounded-xl border-2 border-[#cbd5e1] bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Keep check-in
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={confirmUndoCheckin}
                  className="rounded-xl border-2 border-[#0b2a82] bg-[#ffd23f] px-4 py-2.5 text-sm font-black text-[#0b2a82] shadow-[0_3px_0_#0b2a82] hover:bg-[#ffe066] disabled:cursor-wait disabled:opacity-60"
                >
                  {busy ? "Undoing…" : "Yes, make ticket scannable"}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </AppShell>
  );
}

type IssueAttendeeInput = { fullName: string; role: "student" | "guardian" | "adult_guest" };

/** Builds default attendee rows for a complimentary source; Ballet excludes the performing student and grants 2 Guardian/Guest passes. */
function buildDefaultComplimentaryAttendees(
  src: "ballet" | "adventure3" | "custom",
  fam?: EnrolledFamilyOption
): IssueAttendeeInput[] {
  if (src === "ballet") {
    return [
      { fullName: fam?.parentName || "", role: "guardian" },
      { fullName: "", role: "guardian" },
    ];
  }
  if (src === "adventure3") {
    return fam
      ? [
          { fullName: fam.childName, role: "student" },
          { fullName: fam.parentName || `${fam.childName}'s Guardian`, role: "guardian" },
        ]
      : [
          { fullName: "", role: "student" },
          { fullName: "", role: "guardian" },
        ];
  }
  return [{ fullName: fam?.parentName || "", role: "adult_guest" }];
}

function IssuePassesModal({
  summary,
  enrolledFamilies,
  authedFetch,
  actorName,
  onClose,
  onSuccess,
}: {
  summary?: AdminSummary;
  enrolledFamilies: EnrolledFamilyOption[];
  authedFetch: (url: string, init: RequestInit) => Promise<Response>;
  actorName: string;
  onClose: () => void;
  onSuccess: (message: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<"complimentary" | "paid">("complimentary");
  const [complimentarySource, setComplimentarySource] = useState<"ballet" | "adventure3" | "custom">("ballet");
  const [selectedFamilyId, setSelectedFamilyId] = useState("");
  const [familySearch, setFamilySearch] = useState("");
  const [familyPickerOpen, setFamilyPickerOpen] = useState(false);
  const [attendees, setAttendees] = useState<IssueAttendeeInput[]>(() =>
    buildDefaultComplimentaryAttendees("ballet")
  );
  const [buyerEmail, setBuyerEmail] = useState("");
  const [buyerContactNumber, setBuyerContactNumber] = useState("");
  const [pricingTier, setPricingTier] = useState<"adventure3" | "regular" | "custom">("adventure3");
  const [customUnitPrice, setCustomUnitPrice] = useState("550");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "gcash" | "bpi" | "mari-bank">("cash");
  const [amountPaid, setAmountPaid] = useState(String((summary?.adv3Price ?? 550) * 2));
  const [referenceNumber, setReferenceNumber] = useState("");
  const [receiptBase64, setReceiptBase64] = useState("");
  const [receiptName, setReceiptName] = useState("");
  const [ocrScanning, setOcrScanning] = useState(false);
  const [bypassQuota, setBypassQuota] = useState(false);
  const [issueVerified, setIssueVerified] = useState(true);
  const [sendEmail, setSendEmail] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const receiptInputRef = useRef<HTMLInputElement>(null);

  const adv3Price = summary?.adv3Price ?? 550;
  const regularPrice = summary?.regularPrice ?? 600;
  const selectedFamily = enrolledFamilies.find((family) => family.id === selectedFamilyId);
  const filteredFamilies = enrolledFamilies.filter((family) => {
    const query = familySearch.trim().toLowerCase();
    if (!query) return true;
    return [family.childName, family.parentName, family.email, family.phone, family.program, family.adventureNumber ? `adventure ${family.adventureNumber}` : ""]
      .some((value) => value.toLowerCase().includes(query));
  });
  const resolvedUnitPrice =
    mode === "complimentary"
      ? 0
      : pricingTier === "adventure3"
      ? adv3Price
      : pricingTier === "regular"
      ? regularPrice
      : Math.max(0, Number(customUnitPrice) || 0);
  const expectedTotal = Math.round(resolvedUnitPrice * attendees.length * 100) / 100;

  function applyFamilyPick(familyId: string) {
    setSelectedFamilyId(familyId);
    const fam = enrolledFamilies.find((f) => f.id === familyId);
    if (!fam) {
      setFamilySearch("");
      setFamilyPickerOpen(false);
      return;
    }
    setFamilySearch(fam.childName);
    setFamilyPickerOpen(false);
    let nextSource = complimentarySource;
    if (fam.program.toLowerCase() === "ballet") {
      nextSource = "ballet";
      setComplimentarySource("ballet");
    }
    setBuyerEmail(fam.email || "");
    setBuyerContactNumber(fam.phone || "");
    if (fam.email) setSendEmail(true);
    if (mode === "complimentary") {
      setAttendees(buildDefaultComplimentaryAttendees(nextSource, fam));
    } else {
      setAttendees([{ fullName: fam.parentName || "", role: "adult_guest" }]);
      setPricingTier("adventure3");
      setAmountPaid(String(adv3Price));
    }
  }

  function handleModeSwitch(nextMode: "complimentary" | "paid") {
    setMode(nextMode);
    setError("");
    if (nextMode === "complimentary") {
      const fam = enrolledFamilies.find((f) => f.id === selectedFamilyId);
      setAttendees(buildDefaultComplimentaryAttendees(complimentarySource, fam));
    } else {
      setAttendees([{ fullName: "", role: "adult_guest" }]);
      const unit = pricingTier === "adventure3" ? adv3Price : regularPrice;
      setAmountPaid(String(unit));
    }
  }

  function handleComplimentarySourceSwitch(src: "ballet" | "adventure3" | "custom") {
    setComplimentarySource(src);
    const fam = enrolledFamilies.find((f) => f.id === selectedFamilyId);
    if (src === "ballet") {
      setAttendees((prev) => {
        const isOnlyChildOrBlank = prev.every(
          (a) => !a.fullName.trim() || (fam && a.fullName.trim() === fam.childName) || a.role === "student"
        );
        if (fam || isOnlyChildOrBlank) {
          return buildDefaultComplimentaryAttendees("ballet", fam);
        }
        return [
          { fullName: prev[0]?.role === "student" ? "" : prev[0]?.fullName || "", role: "guardian" },
          { fullName: prev[1]?.fullName || "", role: prev[1]?.role === "adult_guest" ? "adult_guest" : "guardian" },
        ];
      });
    } else if (src === "adventure3") {
      if (fam) {
        setAttendees(buildDefaultComplimentaryAttendees("adventure3", fam));
      } else {
        setAttendees((prev) =>
          prev.length >= 2
            ? prev.map((a, idx) =>
                idx === 0 ? { ...a, role: "student" } : idx === 1 ? { ...a, role: "guardian" } : a
              )
            : buildDefaultComplimentaryAttendees("adventure3")
        );
      }
    } else if (src === "custom" && attendees.every((a) => !a.fullName.trim())) {
      setAttendees(buildDefaultComplimentaryAttendees("custom", fam));
    }
  }

  function updateQuantity(delta: 1 | -1, indexToRemove?: number) {
    let next = attendees;
    if (delta === 1 && attendees.length < 5) {
      next = [...attendees, { fullName: "", role: mode === "complimentary" ? "guardian" : "adult_guest" }];
    } else if (delta === -1 && attendees.length > 1) {
      next = attendees.filter((_, idx) => idx !== (indexToRemove ?? attendees.length - 1));
    } else {
      return;
    }
    setAttendees(next);
    if (mode === "paid") {
      setAmountPaid(String(Math.round(resolvedUnitPrice * next.length * 100) / 100));
    }
  }

  async function handleReceiptPick(file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    setError("");
    const reader = new FileReader();
    reader.onload = async () => {
      const rawUrl = reader.result as string;
      const compressedUrl = await new Promise<string>((resolve) => {
        const img = new Image();
        img.onerror = () => resolve(rawUrl);
        img.onload = () => {
          const MAX_DIM = 1400;
          const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext("2d");
          resolve(ctx ? (ctx.drawImage(img, 0, 0, canvas.width, canvas.height), canvas.toDataURL("image/jpeg", 0.78)) : rawUrl);
        };
        img.src = rawUrl;
      });
      setReceiptBase64(compressedUrl);
      setReceiptName(file.name);
      setOcrScanning(true);
      try {
        const res = await readReceipt(file, compressedUrl);
        if (res.reference) setReferenceNumber(res.reference);
        if (res.amount && res.amount > 0) setAmountPaid(String(res.amount));
        if (res.method) setPaymentMethod(res.method);
      } catch {
        // non-fatal
      } finally {
        setOcrScanning(false);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      const pickedFamily = enrolledFamilies.find((f) => f.id === selectedFamilyId);
      const res = await authedFetch("/api/christmas-passes", {
        method: "POST",
        body: JSON.stringify({
          adminIssue: true,
          actorName,
          mode,
          complimentarySource: mode === "complimentary" ? complimentarySource : undefined,
          attendees,
          buyerEmail: buyerEmail.trim(),
          buyerContactNumber: buyerContactNumber.trim(),
          pricingTier: mode === "paid" ? pricingTier : undefined,
          customUnitPrice: mode === "paid" && pricingTier === "custom" ? Number(customUnitPrice) : undefined,
          paymentMethod: mode === "paid" ? paymentMethod : undefined,
          amountPaid: mode === "paid" ? Number(amountPaid) : 0,
          referenceNumber: mode === "paid" ? referenceNumber.trim() : "",
          receiptBase64: mode === "paid" && receiptBase64 ? receiptBase64 : undefined,
          bypassQuota: mode === "paid" ? bypassQuota : false,
          issueVerified,
          sendEmail: issueVerified && sendEmail,
          note: note.trim(),
          familyClaim: pickedFamily
            ? {
                matchedRegistrationId: pickedFamily.id,
                matchedChildName: pickedFamily.childName,
                matchedParentName: pickedFamily.parentName,
                program: pickedFamily.program,
              }
            : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Could not issue ticket(s).");
        return;
      }
      const order = json.order;
      const ticketList = (order?.attendees || [])
        .map((a: any) => a.ticketNumber)
        .filter(Boolean)
        .join(", ");
      await onSuccess(
        `🎟️ Added ${order?.quantity || attendees.length} ${mode === "complimentary" ? "complimentary" : "paid"} pass(es)${
          ticketList ? ` (${ticketList})` : ""
        }${json.emailSent ? " and sent confirmation email!" : "!"}`
      );
      onClose();
    } catch {
      setError("Network error while issuing tickets.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
      <div className="w-full max-w-2xl max-h-[92vh] rounded-3xl bg-white shadow-2xl border border-[#dbe6f6] flex flex-col overflow-hidden">
        <div className="px-6 py-4 bg-gradient-to-r from-[#002f76] to-[#0050d5] text-white flex items-center justify-between">
          <div>
            <p className="text-[10.5px] font-extrabold uppercase tracking-widest text-white/75">
              Admin Direct Ticket Issuance · Dec 19 Christmas Party
            </p>
            <h3 className="text-[18px] font-black">➕ Add / Issue Christmas Party Tickets</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4 text-[13px]">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-2.5 rounded-2xl bg-[#f1f5f9] p-1.5">
            <button
              type="button"
              onClick={() => handleModeSwitch("complimentary")}
              className={`rounded-xl py-2.5 px-3 text-left transition-all cursor-pointer ${
                mode === "complimentary"
                  ? "bg-white text-[#002f76] shadow-xs font-black"
                  : "text-slate-600 font-bold hover:text-slate-800"
              }`}
            >
              <span className="block text-[13px]">🎁 Complimentary Passes (₱0)</span>
              <span className="block text-[10.5px] font-semibold text-indigo-700">
                Ballet / Adv 3 · Excluded from 20 paid quota
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch("paid")}
              className={`rounded-xl py-2.5 px-3 text-left transition-all cursor-pointer ${
                mode === "paid"
                  ? "bg-white text-[#002f76] shadow-xs font-black"
                  : "text-slate-600 font-bold hover:text-slate-800"
              }`}
            >
              <span className="block text-[13px]">🎟️ Additional Paid Passes</span>
              <span className="block text-[10.5px] font-semibold text-emerald-700">
                Cash / Bank Transfer · {summary?.remainingPasses ?? 0} of {summary?.maxPasses ?? 20} left
              </span>
            </button>
          </div>

          {/* Complimentary Subtype */}
          {mode === "complimentary" && (
            <div className="space-y-2">
              <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">
                Complimentary Entitlement
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: "ballet" as const, label: "🩰 Ballet (2 Free)", desc: "2 Guardians · Student performs free" },
                  { id: "adventure3" as const, label: "🎓 Adventure 3 (2 Free)", desc: "Student + Guardian" },
                  { id: "custom" as const, label: "🎁 Custom Free", desc: "VIP / Special guest" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleComplimentarySourceSwitch(opt.id)}
                    className={`rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                      complimentarySource === opt.id
                        ? "border-[#0033A0] bg-[#eff6ff] ring-2 ring-blue-100"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <p className="font-extrabold text-[#002f76] text-[12.5px]">{opt.label}</p>
                    <p className="text-[11px] text-slate-500">{opt.desc}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Optional Searchable Student Auto-fill Picker */}
          {enrolledFamilies.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-[#f8faff] p-3">
              <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b] mb-1">
                Find an Enrolled Student (optional)
              </label>
              <div className="relative">
                <input
                  type="search"
                  value={familySearch}
                  onFocus={() => setFamilyPickerOpen(true)}
                  onChange={(event) => {
                    setFamilySearch(event.target.value);
                    setSelectedFamilyId("");
                    setFamilyPickerOpen(true);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setFamilyPickerOpen(false);
                  }}
                  placeholder="Search by student, parent, email, or program…"
                  aria-label="Search enrolled students"
                  aria-expanded={familyPickerOpen}
                  className="w-full rounded-lg border border-[#cbd5e1] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#002f76] outline-none focus:border-[#0033A0] focus:ring-2 focus:ring-blue-100"
                />
                {familyPickerOpen && (
                  <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
                    {filteredFamilies.length ? filteredFamilies.map((family) => (
                      <button
                        key={family.id}
                        type="button"
                        onClick={() => applyFamilyPick(family.id)}
                        className="flex w-full flex-col rounded-lg px-3 py-2 text-left hover:bg-blue-50 focus:bg-blue-50 focus:outline-none"
                      >
                        <span className="text-[12.5px] font-bold text-[#002f76]">{family.childName}</span>
                        <span className="text-[11px] text-slate-500">
                          {family.program || "Student"}{family.adventureNumber ? ` · Adventure ${family.adventureNumber}` : ""} · Parent: {family.parentName || "—"}{family.email ? ` · ${family.email}` : ""}
                        </span>
                      </button>
                    )) : (
                      <p className="px-3 py-4 text-center text-xs text-slate-500">No enrolled students match that search.</p>
                    )}
                  </div>
                )}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                Selecting a family links the pass to their registration. With matching verified paid passes, Adventure 3 complimentary passes appear together in the family ticket wallet and combined email; they remain a separate pass order in admin.
              </p>
              {selectedFamily && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-blue-100 bg-white px-3 py-2 text-[11px]">
                  <span className="text-slate-600">Linked family: <strong className="text-[#002f76]">{selectedFamily.childName}</strong> · {selectedFamily.parentName || "Parent not listed"}</span>
                  <button type="button" onClick={() => applyFamilyPick("")} className="shrink-0 font-bold text-blue-700 hover:underline">Clear</button>
                </div>
              )}
            </div>
          )}

          {/* Attendees */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">
                Ticket Holders ({attendees.length} / 5 max)
              </label>
              {attendees.length < 5 && (
                <button
                  type="button"
                  onClick={() => updateQuantity(1)}
                  className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-[#0033A0] hover:bg-blue-100 cursor-pointer"
                >
                  + Add Pass
                </button>
              )}
            </div>
            {mode === "complimentary" && complimentarySource === "ballet" && (
              <p className="rounded-lg bg-pink-50 border border-pink-200 px-3 py-1.5 text-[11.5px] font-semibold text-pink-900">
                🩰 Performing Ballet students enter free and do not consume a pass — enter their 2 complimentary Guardian / Adult Guest ticket holders below.
              </p>
            )}
            <div className="space-y-2">
              {attendees.map((att, idx) => (
                <div key={idx} className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                  <span className="text-[11px] font-black text-slate-400 w-7 shrink-0">#{idx + 1}</span>
                  <input
                    type="text"
                    required
                    value={att.fullName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAttendees((prev) => prev.map((a, i) => (i === idx ? { ...a, fullName: val } : a)));
                    }}
                    placeholder={
                      att.role === "student"
                        ? "Student Full Name"
                        : att.role === "guardian"
                        ? "Parent / Guardian Full Name"
                        : "Attendee Full Name (matches valid ID)"
                    }
                    className="flex-1 rounded-xl border border-[#cbd5e1] px-3 py-2 font-semibold text-[#002f76]"
                  />
                  <select
                    value={att.role}
                    onChange={(e) => {
                      const role = e.target.value as "student" | "guardian" | "adult_guest";
                      setAttendees((prev) => prev.map((a, i) => (i === idx ? { ...a, role } : a)));
                    }}
                    className="rounded-xl border border-[#cbd5e1] bg-white px-2.5 py-2 text-[12px] font-bold text-[#002f76]"
                  >
                    <option value="student">🎓 Student</option>
                    <option value="guardian">👨‍👩‍👧 Guardian</option>
                    <option value="adult_guest">🧑 Adult Guest</option>
                  </select>
                  {attendees.length > 1 && (
                    <button
                      type="button"
                      onClick={() => updateQuantity(-1, idx)}
                      className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Paid Options */}
          {mode === "paid" && (
            <div className="rounded-2xl border border-[#dde6f5] bg-[#f8faff] p-4 space-y-3">
              <div className="flex flex-wrap gap-2">
                {[
                  { id: "adventure3" as const, label: `Adv 3 / Ballet Family (₱${adv3Price})` },
                  { id: "regular" as const, label: `Regular Guest (₱${regularPrice})` },
                  { id: "custom" as const, label: "Custom Price" },
                ].map((tierOpt) => (
                  <button
                    key={tierOpt.id}
                    type="button"
                    onClick={() => {
                      setPricingTier(tierOpt.id);
                      const unit =
                        tierOpt.id === "adventure3"
                          ? adv3Price
                          : tierOpt.id === "regular"
                          ? regularPrice
                          : Number(customUnitPrice) || 0;
                      setAmountPaid(String(Math.round(unit * attendees.length * 100) / 100));
                    }}
                    className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-bold cursor-pointer ${
                      pricingTier === tierOpt.id
                        ? "border-[#0033A0] bg-[#0033A0] text-white"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    {tierOpt.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {pricingTier === "custom" && (
                  <div>
                    <label className="block text-[11px] font-extrabold text-[#64748b] mb-1">Unit Price (₱)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={customUnitPrice}
                      onChange={(e) => {
                        setCustomUnitPrice(e.target.value);
                        const unit = Math.max(0, Number(e.target.value) || 0);
                        setAmountPaid(String(Math.round(unit * attendees.length * 100) / 100));
                      }}
                      className="w-full rounded-xl border border-[#cbd5e1] bg-white px-3 py-2 font-bold text-[#002f76]"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-extrabold text-[#64748b] mb-1">
                    Amount Paid (₱{expectedTotal.toLocaleString()} expected)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={amountPaid}
                    onChange={(e) => setAmountPaid(e.target.value)}
                    className="w-full rounded-xl border border-[#cbd5e1] bg-white px-3 py-2 font-bold text-[#002f76]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-[#64748b] mb-1">Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as any)}
                    className="w-full rounded-xl border border-[#cbd5e1] bg-white px-3 py-2 font-bold text-[#002f76]"
                  >
                    <option value="cash">Cash (Admin Recorded)</option>
                    <option value="gcash">GCash</option>
                    <option value="bpi">BPI</option>
                    <option value="mari-bank">Mari Bank</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-[#64748b] mb-1">
                    Ref # {paymentMethod === "cash" ? "(optional)" : "*"}
                  </label>
                  <input
                    type="text"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    placeholder={paymentMethod === "cash" ? "Optional" : "Transaction ref #"}
                    className="w-full rounded-xl border border-[#cbd5e1] bg-white px-3 py-2 font-mono font-bold text-[#002f76]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <input
                    ref={receiptInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleReceiptPick(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    onClick={() => receiptInputRef.current?.click()}
                    className="rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11.5px] font-bold text-[#0033A0] hover:bg-blue-50 cursor-pointer"
                  >
                    {ocrScanning ? "🔍 Reading receipt…" : receiptName ? `🧾 ${receiptName}` : "📎 Attach Receipt (OCR)"}
                  </button>
                  {receiptBase64 && (
                    <button
                      type="button"
                      onClick={() => {
                        setReceiptBase64("");
                        setReceiptName("");
                      }}
                      className="text-[11px] font-bold text-rose-600 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <label className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-[#002f76] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bypassQuota}
                    onChange={(e) => setBypassQuota(e.target.checked)}
                    className="h-4 w-4 accent-[#0033A0]"
                  />
                  <span>Bypass {summary?.maxPasses ?? 20}-pass quota cap</span>
                </label>
              </div>
            </div>
          )}

          {/* Contact & Email */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b] mb-1">
                Parent / Buyer Email {sendEmail ? "*" : "(optional)"}
              </label>
              <input
                type="email"
                value={buyerEmail}
                onChange={(e) => setBuyerEmail(e.target.value)}
                placeholder="parent@email.com"
                className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 font-semibold text-[#002f76]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b] mb-1">
                Contact Number (optional)
              </label>
              <input
                type="text"
                value={buyerContactNumber}
                onChange={(e) => setBuyerContactNumber(e.target.value)}
                placeholder="09XXXXXXXXX"
                className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 font-semibold text-[#002f76]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b] mb-1">
              Admin Note (optional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={mode === "complimentary" ? "e.g. Enrolled in Ballet — 2 complimentary passes" : "Optional payment note"}
              className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 font-semibold text-[#002f76]"
            />
          </div>

          <div className="space-y-2 rounded-2xl border border-[#dde6f5] bg-[#f8faff] p-3">
            <label className="flex items-center gap-2 text-[12.5px] font-bold text-[#002f76] cursor-pointer">
              <input
                type="checkbox"
                checked={issueVerified}
                onChange={(e) => setIssueVerified(e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              <span>Verify immediately &amp; generate official Ticket #s (MX-XMAS-XX) + Gate QR</span>
            </label>
            {issueVerified && (
              <label className="flex items-center gap-2 text-[12.5px] font-bold text-[#334155] cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendEmail}
                  onChange={(e) => setSendEmail(e.target.checked)}
                  className="h-4 w-4 accent-[#0033A0]"
                />
                <span>Send ticket confirmation email with QR links right now</span>
              </label>
            )}
          </div>

          {error && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-[12.5px] font-bold text-rose-800">
              ⚠️ {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-xl border border-[#cbd5e1] px-4 py-2 font-bold text-[#475569] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || ocrScanning}
              className="rounded-xl bg-[#0033A0] hover:bg-[#002270] text-white px-5 py-2 font-black cursor-pointer disabled:opacity-50"
            >
              {saving ? "Issuing Tickets…" : `Issue ${attendees.length} Ticket${attendees.length > 1 ? "s" : ""}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function SettingsModal({
  summary,
  onClose,
  onSave,
  busy,
}: {
  summary: AdminSummary;
  onClose: () => void;
  onSave: (payload: Record<string, any>) => Promise<void>;
  busy: boolean;
}) {
  const [salesOpen, setSalesOpen] = useState(summary.salesOpen);
  const [underDevelopment, setUnderDevelopment] = useState(Boolean(summary.underDevelopment));
  const [maxPasses, setMaxPasses] = useState(String(summary.maxPasses));
  const [maxPassesPerFamily, setMaxPassesPerFamily] = useState(String(summary.maxPassesPerFamily || 2));
  const [eventTime, setEventTime] = useState(summary.eventTime || "");
  const [eventVenue, setEventVenue] = useState(summary.eventVenue || "");
  const [eventAddress, setEventAddress] = useState(summary.eventAddress || "Vicas Market, Camarin Road, Barangay 173, Caloocan City, Metro Manila");
  const [saleStartDate, setSaleStartDate] = useState(summary.saleStartDate || "2026-12-07");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-3xl bg-white shadow-2xl border border-[#dbe6f6] overflow-hidden">
        <div className="px-6 py-4 bg-[#002f76] text-white flex items-center justify-between">
          <h3 className="text-[17px] font-black">⚙️ Christmas Party Pass Settings</h3>
          <button type="button" onClick={onClose} className="text-white/80 hover:text-white font-bold cursor-pointer">
            ✕
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSave({
              salesOpen,
              underDevelopment,
              maxPasses: Number(maxPasses),
              maxPassesPerFamily: Number(maxPassesPerFamily),
              eventTime,
              eventVenue,
              eventAddress,
              saleStartDate,
            });
          }}
          className="p-6 space-y-4 text-[13px]"
        >
          <label className="flex items-center justify-between rounded-2xl border border-amber-300 bg-amber-50 p-3.5 cursor-pointer">
            <div>
              <p className="font-extrabold text-amber-950">🚧 Under Development Mode</p>
              <p className="text-[11.5px] text-amber-800">Show Under Development instead of public sales</p>
            </div>
            <input
              type="checkbox"
              checked={underDevelopment}
              onChange={(e) => setUnderDevelopment(e.target.checked)}
              className="h-5 w-5 accent-amber-600"
            />
          </label>

          <label className="flex items-center justify-between rounded-2xl border border-[#dde6f5] bg-[#f8faff] p-3.5 cursor-pointer">
            <div>
              <p className="font-extrabold text-[#002f76]">Pass Selling Open</p>
              <p className="text-[11.5px] text-[#64748b]">Toggle public checkout on /christmas-party</p>
            </div>
            <input
              type="checkbox"
              checked={salesOpen}
              onChange={(e) => setSalesOpen(e.target.checked)}
              className="h-5 w-5 accent-[#0033A0]"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b] mb-1">
                Max Available Passes
              </label>
              <input
                type="number"
                min={Math.max(1, summary.takenPasses)}
                max={500}
                value={maxPasses}
                onChange={(e) => setMaxPasses(e.target.value)}
                className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 font-bold text-[#002f76]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b] mb-1">
                Selling Start Date
              </label>
              <DatePickerField
                value={saleStartDate}
                onChange={setSaleStartDate}
                className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 font-bold text-[#002f76]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b] mb-1">
              Max Additional Passes Per Family
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={maxPassesPerFamily}
              onChange={(e) => setMaxPassesPerFamily(e.target.value)}
              className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 font-bold text-[#002f76]"
            />
            <p className="mt-1 text-[11px] text-[#64748b]">Counts pending and verified paid purchases made by the same family.</p>
          </div>

          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b] mb-1">
              Dec 19 Party Time
            </label>
            <input
              type="text"
              value={eventTime}
              onChange={(e) => setEventTime(e.target.value)}
              placeholder="e.g. 9:00 AM – 12:00 PM"
              className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 font-semibold text-[#002f76]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b] mb-1">
              Dec 19 Party Venue
            </label>
            <input
              type="text"
              value={eventVenue}
              onChange={(e) => setEventVenue(e.target.value)}
              className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 font-semibold text-[#002f76]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-[#64748b] mb-1">
              Dec 19 Party Address
            </label>
            <input
              type="text"
              value={eventAddress}
              onChange={(e) => setEventAddress(e.target.value)}
              placeholder="Street, barangay, city, and region"
              className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 font-semibold text-[#002f76]"
            />
            <p className="mt-1 text-[11px] text-[#64748b]">Printed on tickets and included in confirmation emails.</p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#cbd5e1] px-4 py-2 font-bold text-[#475569] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-[#0033A0] hover:bg-[#002270] text-white px-5 py-2 font-black cursor-pointer disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save Settings"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
