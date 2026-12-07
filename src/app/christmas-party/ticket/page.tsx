"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SiteHeader } from "@/components/landing/site-header";
import { DreamBanner } from "@/components/DreamBanner";
import { InteractiveTicketBackground } from "@/components/christmas-party/InteractiveTicketBackground";

export default function FindVirtualTicketPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/christmas-passes/ticket/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), code: code.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success || !json.ticketToken) {
        setError(json.error || "Could not locate your virtual ticket.");
        return;
      }
      router.push(`/christmas-party/ticket/${json.ticketToken}`);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen relative overflow-x-hidden pb-16 bg-[#071b57]">
      <InteractiveTicketBackground />
      <SiteHeader />

      <main className="relative z-10 mx-auto max-w-lg px-4 pt-32 space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#ffd23f] border-2 border-white/80 shadow-[0_4px_16px_rgba(255,210,63,0.35)] px-4 py-1 text-[11.5px] font-black text-[#0b2a82]">
            <span>🎄</span> DECEMBER 19 CHRISTMAS PARTY
          </div>
          <h1 className="font-fredoka text-[30px] sm:text-[36px] font-bold text-white leading-tight drop-shadow-[0_3px_0_rgba(4,16,56,0.85)]">
            Find Your Christmas Party Ticket
          </h1>
          <p className="text-[14px] font-medium text-sky-100/90">
            View your official QR ticket and check whether it has already been scanned at the entrance.
          </p>
        </div>

        <form
          onSubmit={handleLookup}
          className="rounded-[28px] border-4 border-[#0b2a82] bg-white p-6 sm:p-8 shadow-[0_0_0_6px_#fff,0_12px_0_6px_rgba(11,42,130,0.18)] space-y-4"
        >
          <div>
            <label className="block text-[12px] font-black uppercase tracking-wider text-[#0b2a82] mb-1.5">
              Registered Email Address *
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. parent@email.com"
              className="w-full rounded-xl border-3 border-[#b6dcf5] bg-[#f2faff] px-4 py-3 text-[14px] font-extrabold text-[#0b2a82] focus:border-[#0b2a82] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[12px] font-black uppercase tracking-wider text-[#0b2a82] mb-1.5">
              Order Code or Ticket # *
            </label>
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. XMAS-8F3K2P or MX-XMAS-01"
              className="w-full rounded-xl border-3 border-[#b6dcf5] bg-[#f2faff] px-4 py-3 text-[14px] font-mono font-extrabold text-[#0b2a82] uppercase focus:border-[#0b2a82] focus:bg-white focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-2xl border-2 border-red-300 bg-red-50 px-4 py-3 text-[13px] font-bold text-red-700">
              ⚠️ {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-2xl bg-[#ffd23f] hover:bg-[#ffe066] border-3 border-[#0b2a82] py-3.5 text-[15px] font-black text-[#0b2a82] shadow-[0_5px_0_#0b2a82] active:translate-y-0.5 transition-all cursor-pointer disabled:opacity-50"
          >
            {loading ? "Looking up ticket…" : "🎟️ View My Ticket →"}
          </button>

          <div className="pt-2 border-t border-[#e2f0fb] text-center">
            <Link
              href="/christmas-party"
              className="text-[13px] font-extrabold text-[#0050d5] hover:underline"
            >
              Need to buy an Additional Merry Family Celebration Pass? Purchase here →
            </Link>
          </div>
        </form>

        <div className="[&_.me-copy]:!text-sky-100/85">
          <DreamBanner />
        </div>
      </main>
    </div>
  );
}
