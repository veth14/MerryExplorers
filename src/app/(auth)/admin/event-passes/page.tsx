"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import useSWR from "swr";
import { AppShell } from "@/components/app-shell";
import { TicketQrScannerModal } from "@/components/admin/TicketQrScannerModal";
import { useAuth } from "@/lib/auth-context";
import { swrFetcher, SWR_ADMIN_CONFIG } from "@/lib/swr-fetcher";
import type { ChristmasPassOrder } from "@/lib/event-passes";

type AdminSummary = {
  eventTitle: string;
  eventDate: string;
  eventTime: string;
  eventVenue: string;
  saleStartDate: string;
  salesOpen: boolean;
  underDevelopment?: boolean;
  isBeforeStartDate: boolean;
  isSoldOut: boolean;
  maxPasses: number;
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

type FilterTab = "pending_verification" | "verified" | "adv3_free" | "all" | "archived";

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
  complimentary: "Adv 3 Free",
};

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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");

  // Review / Reject / Void inputs
  const [actionMode, setActionMode] = useState<"none" | "reject" | "void" | "delete">("none");
  const [reasonInput, setReasonInput] = useState("");
  const [notifyBuyerOnReject, setNotifyBuyerOnReject] = useState(true);

  // Edit attendee name state
  const [editingAttendeeId, setEditingAttendeeId] = useState<string | null>(null);
  const [editingAttendeeName, setEditingAttendeeName] = useState("");

  const { data, isLoading, mutate } = useSWR<{
    success: boolean;
    summary: AdminSummary;
    orders: ChristmasPassOrder[];
  }>("/api/christmas-passes?scope=admin", swrFetcher, SWR_ADMIN_CONFIG);

  const summary = data?.summary;
  const orders = useMemo(() => data?.orders ?? [], [data?.orders]);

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

  async function runComplimentaryAction(action: "sync" | "send_unsent_emails") {
    setBusy(true);
    try {
      const res = await authedFetch("/api/christmas-passes/settings", {
        method: "PATCH",
        body: JSON.stringify({
          action: action === "sync" ? "sync_complimentary" : "send_complimentary_emails",
          actorName: userProfile?.fullName || user?.email || "Admin",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        showToast(`❌ ${json.error || "Action failed"}`);
        return;
      }
      if (action === "sync") {
        showToast(
          json.createdCount > 0
            ? `🎓 Issued 2 free passes each for ${json.createdCount} Adventure 3 student(s) (not counted in paid quota)!`
            : `✅ All ${json.totalEligibleStudents} enrolled Adventure 3 student(s) already have their 2 free passes.`
        );
      } else {
        showToast(
          json.sentCount > 0
            ? `📧 Sent free pass confirmation emails to ${json.sentCount} Adventure 3 family(ies)!`
            : "ℹ️ No pending unsent Adventure 3 free pass emails."
        );
      }
      await mutate();
    } catch {
      showToast("❌ Network error running Adventure 3 pass action");
    } finally {
      setBusy(false);
    }
  }

  const counts = useMemo(() => {
    const isFree = (o: ChristmasPassOrder) => Boolean(o.isComplimentary || o.pricingTier === "adventure3_free");
    return {
      pending_verification: orders.filter((o) => o.status === "pending_verification").length,
      verified: orders.filter((o) => o.status === "verified").length,
      adv3_free: orders.filter((o) => o.status === "verified" && isFree(o)).length,
      all: orders.length,
      archived: orders.filter((o) => o.status === "rejected" || o.status === "voided").length,
    };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      const isFree = Boolean(o.isComplimentary || o.pricingTier === "adventure3_free");
      if (tab === "pending_verification" && o.status !== "pending_verification") return false;
      if (tab === "verified" && o.status !== "verified") return false;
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
      const isFree = Boolean(o.isComplimentary || o.pricingTier === "adventure3_free");
      for (const att of o.attendees) {
        rows.push([
          att.ticketNumber || "",
          att.fullName,
          att.role === "student" ? "Student" : att.role === "guardian" ? "Guardian" : "Adult Guest",
          att.checkedIn ? "Yes" : "No",
          isFree ? "Adv 3 Free (Student + Guardian)" : o.pricingTier === "adventure3" ? "Adventure 3 Family" : "Regular Guest",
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
      description="Manage Dec 19 Additional Adult Passes (20 max), verify receipts, issue Ticket #s, and check in guests."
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
            onClick={() => setScannerOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-[12.5px] font-black text-white shadow-sm cursor-pointer"
          >
            <span>📷</span>
            <span>Scan QR Ticket</span>
          </button>
          <Link
            href="/christmas-party"
            target="_blank"
            className="inline-flex items-center gap-2 rounded-xl border border-[#bfdbfe] bg-white px-3.5 py-2 text-[12.5px] font-bold text-[#0033A0] hover:bg-[#f0f6ff] shadow-2xs"
          >
            <span>🎟️</span>
            <span>Open Public Pass Page</span>
          </Link>
          <button
            type="button"
            onClick={() => {
              const url = `${window.location.origin}/christmas-party`;
              navigator.clipboard?.writeText(url);
              showToast(`📋 Copied ${url}`);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2 text-[12.5px] font-bold text-[#475569] hover:bg-slate-50 cursor-pointer"
          >
            <span>📋</span>
            <span>Copy Link</span>
          </button>
          <button
            type="button"
            onClick={exportVerifiedCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-[12.5px] font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
          >
            <span>⬇️</span>
            <span>Export Guest List (CSV)</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => runComplimentaryAction("sync")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-[12.5px] font-bold text-indigo-800 hover:bg-indigo-100 cursor-pointer disabled:opacity-50"
          >
            <span>🎓</span>
            <span>Sync Adv 3 Free Passes</span>
          </button>
          {(summary?.complimentaryUnsentEmails ?? 0) > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => runComplimentaryAction("send_unsent_emails")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0033A0] hover:bg-[#002270] px-3.5 py-2 text-[12.5px] font-bold text-white shadow-xs cursor-pointer disabled:opacity-50"
            >
              <span>✉️</span>
              <span>Email Unsent Adv 3 ({summary?.complimentaryUnsentEmails})</span>
            </button>
          )}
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
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">Free Adv 3 Passes</p>
          <p className="mt-1 text-[24px] font-black text-indigo-700">{summary?.complimentaryPasses ?? 0}</p>
          <p className="text-[11.5px] font-semibold text-[#64748b] mt-0.5">
            {summary?.complimentaryStudents ?? 0} students × 2 (Student + Guardian)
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
                { id: "adv3_free", label: `🎓 Adv 3 Free (${counts.adv3_free})` },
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

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Ticket #, Name, Email, Order Code, Ref #"
            className="w-full md:w-80 rounded-xl border border-[#cbd5e1] bg-[#f8faff] px-3.5 py-2 text-[13px] font-medium text-[#002f76] outline-none focus:border-[#0050d5] focus:bg-white"
          />
        </div>
      </div>

      {/* Orders Table */}
      <div className="rounded-2xl bg-white border border-[#dde6f5] shadow-xs overflow-hidden">
        {isLoading ? (
          <div className="p-10 text-center text-[13.5px] font-semibold text-[#64748b]">
            Loading Christmas Party pass orders…
          </div>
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
                        {order.pricingTier === "adventure3_free" || order.isComplimentary ? (
                          <div>
                            <span className="inline-block rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-800">
                              🎓 Adv 3 Free · ₱0
                            </span>
                            <p className="text-[10.5px] font-semibold text-[#64748b] mt-1">
                              Student + Guardian · Not in quota
                            </p>
                          </div>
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
                        {order.isComplimentary || order.pricingTier === "adventure3_free" ? (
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
                  {selectedOrder.isComplimentary || selectedOrder.pricingTier === "adventure3_free"
                    ? "Adventure 3 Complimentary Passes (Excluded from Paid Quota)"
                    : "Christmas Party Adult Pass Order"}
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
                      selectedOrder.pricingTier === "adventure3_free" || selectedOrder.isComplimentary
                        ? "bg-indigo-50 text-indigo-800 border-indigo-300"
                        : selectedOrder.pricingTier === "adventure3"
                        ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                        : "bg-slate-100 text-slate-700 border-slate-300"
                    }`}
                  >
                    {selectedOrder.pricingTier === "adventure3_free" || selectedOrder.isComplimentary
                      ? "Adventure 3 Free Package · ₱0 (Not in Quota)"
                      : selectedOrder.pricingTier === "adventure3"
                      ? `Adventure 3 Family Rate · ₱${selectedOrder.unitPrice}`
                      : `Standard Guest Rate · ₱${selectedOrder.unitPrice}`}
                  </span>
                </div>
                {(selectedOrder.pricingTier === "adventure3" || selectedOrder.pricingTier === "adventure3_free" || selectedOrder.isComplimentary) && (
                  <p className="text-[12.5px] text-emerald-800 font-semibold">
                    {selectedOrder.isComplimentary ? "Enrolled Adventure 3 Student" : `Matched via ${selectedOrder.familyClaim?.matchedBy}`}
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
                          <div className="rounded-xl px-3.5 py-1.5 text-[11.5px] font-black border bg-emerald-600 text-white border-emerald-700 text-right">
                            <span>🔒 Checked In (Used)</span>
                            {att.checkedInAt && (
                              <p className="text-[10px] font-bold text-emerald-100 leading-tight mt-0.5">
                                {fmtDateTime(att.checkedInAt)}
                              </p>
                            )}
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
                    onClick={() =>
                      runPatchAction(
                        selectedOrder.id!,
                        { action: "verify" },
                        (res) =>
                          `✅ Verified! Issued ${res.ticketNumbers}${res.emailSent ? " & sent Ticket # email." : " (email failed — retry Resend)"}`
                      )
                    }
                    className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 text-[13px] font-black shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    {busy ? "Verifying…" : "✅ Verify & Email Ticket #"}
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
                        (res) => (res.emailSent ? "📧 Ticket confirmation email re-sent!" : "⚠️ Failed to send email")
                      )
                    }
                    className="rounded-xl bg-[#0033A0] hover:bg-[#002270] text-white px-4 py-2.5 text-[13px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    📧{" "}
                    {(selectedOrder.isComplimentary || selectedOrder.pricingTier === "adventure3_free") &&
                    !selectedOrder.confirmationEmailSent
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
    </AppShell>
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
  const [eventTime, setEventTime] = useState(summary.eventTime || "");
  const [eventVenue, setEventVenue] = useState(summary.eventVenue || "");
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
              eventTime,
              eventVenue,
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
                Max Adult Passes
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
              <input
                type="date"
                value={saleStartDate}
                onChange={(e) => setSaleStartDate(e.target.value)}
                className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 font-bold text-[#002f76]"
              />
            </div>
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
