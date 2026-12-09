"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import imageCompression from "browser-image-compression";
import { SiteHeader } from "@/components/landing/site-header";
import { DreamBanner } from "@/components/DreamBanner";
import { UnderDevelopmentView } from "@/components/UnderDevelopmentView";
import { readReceipt } from "@/lib/receipt-ocr";
import { isPlausiblePersonName } from "@/lib/person-name-validation";

type PassSummary = {
  eventKey: string;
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
  canPurchase: boolean;
  maxPasses: number;
  maxPassesPerFamily: number;
  maxPassesPerOrder: number;
  takenPasses: number;
  remainingPasses: number;
  adv3Price: number;
  regularPrice: number;
};

type SubmittedOrder = {
  id: string;
  orderCode: string;
  status: string;
  quantity: number;
  attendees: { id: string; fullName: string; ticketNumber: string | null }[];
  pricingTier: "adventure3" | "regular";
  unitPrice: number;
  expectedTotal: number;
  amountPaid: number;
  buyerEmail: string;
  ackEmailSent: boolean;
};

const NAVY = "#0b2a82";
const BLUE = "#1f7ae0";
const SUN = "#ffd23f";
const SUN_LIGHT = "#ffe066";
const SUN_DEEP = "#ffb82e";
const TEXT_2 = "#3d5a99";
const CHRISTMAS_PARTY_MESSENGER_URL = "https://m.me/61588889372224";

const inputCls =
  "w-full bg-[#f2faff] border-3 border-[#b6dcf5] rounded-xl px-4 py-3 text-[14px] font-extrabold text-[#0b2a82] placeholder:text-[#3d5a99]/50 placeholder:font-semibold focus:outline-none focus:border-[#0b2a82] focus:bg-white transition-all";
const labelCls = "block text-[12px] font-black uppercase tracking-wider text-[#0b2a82] mb-1.5";

function Cloud({ className }: { className: string }) {
  return (
    <svg className={`vp-cloud vp-sticker ${className}`} viewBox="-4 -16 124 78" aria-hidden="true">
      <path d="M26 52a18 18 0 0 1-2-35 24 24 0 0 1 46-6 20 20 0 0 1 28 18 14 14 0 0 1-4 23z" fill="#fff" stroke="#cfeaff" strokeWidth="3" />
    </svg>
  );
}

function Star({ style, far = false }: { style: React.CSSProperties; far?: boolean }) {
  return (
    <svg className={`vp-star vp-sticker ${far ? "far" : ""}`} style={style} viewBox="0 0 24 24" aria-hidden="true">
      <path d="m12 2 3 6.5 7 .9-5.2 4.8 1.4 7L12 17.7 5.8 21.2l1.4-7L2 9.4l7-.9z" fill={SUN} stroke={SUN_DEEP} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function PortalScene() {
  return (
    <div className="vp-scene" aria-hidden="true">
      <svg className="vp-sun vp-sticker" viewBox="0 0 140 140">
        <g className="vp-rays">
          {Array.from({ length: 12 }).map((_, i) => (
            <ellipse key={i} cx="70" cy="16" rx="6" ry="12" fill={SUN} stroke={SUN_DEEP} strokeWidth="2" transform={`rotate(${i * 30} 70 70)`} />
          ))}
        </g>
        <circle cx="70" cy="70" r="36" fill={SUN_LIGHT} stroke={SUN_DEEP} strokeWidth="5" />
        <circle cx="52" cy="77" r="6" fill="#ffa9c4" opacity=".85" />
        <circle cx="88" cy="77" r="6" fill="#ffa9c4" opacity=".85" />
        <circle cx="58" cy="64" r="3.5" fill={NAVY} />
        <circle cx="82" cy="64" r="3.5" fill={NAVY} />
        <path d="M58 76q12 11 24 0" fill="none" stroke={NAVY} strokeWidth="3.5" strokeLinecap="round" />
      </svg>
      <Cloud className="c1" />
      <Cloud className="c2" />
      <Cloud className="c3" />
      <Star style={{ top: "18%", left: "5%" }} />
      <Star far style={{ top: "10%", left: "68%" }} />
      <Star style={{ top: "45%", left: "92%" }} />
      <Star far style={{ top: "68%", left: "6%" }} />
    </div>
  );
}

function fileToDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

export default function ChristmasPartyPassPage() {
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<PassSummary | null>(null);
  const [loadError, setLoadError] = useState("");

  // Form fields
  const [buyerEmail, setBuyerEmail] = useState("");
  const [buyerContactNumber, setBuyerContactNumber] = useState("");
  const [showChildLookup, setShowChildLookup] = useState(false);
  const [lookupChildName, setLookupChildName] = useState("");

  // Eligibility / Pricing
  const [checkingEligibility, setCheckingEligibility] = useState(false);
  const [eligibleForDiscount, setEligibleForDiscount] = useState(false);
  const [matchedLabel, setMatchedLabel] = useState<string | null>(null);
  const [matchedBy, setMatchedBy] = useState<string>("none");
  const autoFilledChildName = useRef("");
  const autoFilledBuyerEmail = useRef("");

  // Quantity + Attendees
  const [quantity, setQuantity] = useState(1);
  const [attendeeNames, setAttendeeNames] = useState<string[]>([""]);

  // Inline Payment
  const [paymentMethod, setPaymentMethod] = useState("gcash");
  const [receiptPreview, setReceiptPreview] = useState("");
  const [receiptBase64, setReceiptBase64] = useState("");
  const [amountPaid, setAmountPaid] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrDone, setOcrDone] = useState(false);

  // Terms & Submission
  const [acknowledgementAccepted, setAcknowledgementAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [submittedOrder, setSubmittedOrder] = useState<SubmittedOrder | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchSummary = useCallback(async () => {
    try {
      const res = await fetch("/api/christmas-passes", { cache: "no-store" });
      const data = await res.json();
      if (data.success && data.summary) {
        setSummary(data.summary);
        setLoadError("");
      } else {
        setLoadError(data.error || "Unable to load pass availability.");
      }
    } catch {
      setLoadError("Network error while loading pass availability.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    fetchSummary();
  }, [fetchSummary]);

  // Sync attendee input slots when quantity changes
  useEffect(() => {
    setAttendeeNames((prev) => {
      const next = [...prev];
      while (next.length < quantity) next.push("");
      if (next.length > quantity) next.length = quantity;
      return next;
    });
  }, [quantity]);

  // Cap quantity if live remaining passes decreases
  useEffect(() => {
    if (!summary) return;
    const maxOrder = Math.max(1, Math.min(summary.maxPassesPerOrder || 5, summary.remainingPasses || 1));
    if (quantity > maxOrder) setQuantity(maxOrder);
  }, [summary, quantity]);

  const checkEligibility = useCallback(async (email: string, phone: string, childName: string) => {
    const cleanEmail = email.trim();
    const cleanPhoneDigits = phone.replace(/\D/g, "");
    const cleanChild = childName.trim();
    if (!cleanEmail && cleanPhoneDigits.length < 10 && cleanChild.split(/\s+/).length < 2) {
      setEligibleForDiscount(false);
      setMatchedLabel(null);
      setMatchedBy("none");
      return;
    }

    setCheckingEligibility(true);
    try {
      const res = await fetch("/api/christmas-passes/eligibility", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, phone, childName: cleanChild }),
      });
      const data = await res.json();
      if (data.success) {
        setEligibleForDiscount(Boolean(data.eligibleForDiscount));
        setMatchedLabel(data.matchedLabel || null);
        setMatchedBy(data.matchedBy || "none");
        if (data.eligibleForDiscount && data.matchedChildName && (!cleanChild || cleanChild === autoFilledChildName.current)) {
          autoFilledChildName.current = data.matchedChildName;
          setLookupChildName(data.matchedChildName);
        }
        if (data.eligibleForDiscount && data.matchedParentEmail && (!cleanEmail || cleanEmail === autoFilledBuyerEmail.current)) {
          autoFilledBuyerEmail.current = data.matchedParentEmail;
          setBuyerEmail(data.matchedParentEmail);
        }
      }
    } catch {
      // keep previous state silently
    } finally {
      setCheckingEligibility(false);
    }
  }, []);

  // Debounced auto-check when email / phone / optional child name changes
  useEffect(() => {
    const timer = setTimeout(() => {
      checkEligibility(buyerEmail, buyerContactNumber, lookupChildName);
    }, 450);
    return () => clearTimeout(timer);
  }, [buyerEmail, buyerContactNumber, lookupChildName, checkEligibility]);

  const adv3Price = summary?.adv3Price ?? 550;
  const regularPrice = summary?.regularPrice ?? 600;
  const unitPrice = eligibleForDiscount ? adv3Price : regularPrice;
  const expectedTotal = unitPrice * quantity;
  const parsedAmountPaid = parseFloat(amountPaid.replace(/,/g, "")) || 0;
  const maxAllowedQty = summary
    ? Math.max(0, Math.min(summary.maxPassesPerOrder || 5, summary.remainingPasses))
    : 5;

  const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    e.target.value = "";
    if (!rawFile) return;

    setError("");
    setOcrDone(false);
    setOcrLoading(true);

    try {
      let processedFile: File | Blob = rawFile;
      if (rawFile.size > 900_000) {
        try {
          processedFile = await imageCompression(rawFile, {
            maxSizeMB: 0.9,
            maxWidthOrHeight: 1600,
            useWebWorker: true,
          });
        } catch {
          processedFile = rawFile;
        }
      }

      const dataUrl = await fileToDataUrl(processedFile);
      if (dataUrl.length > 2_450_000) {
        setError("Receipt image is still too large after compression. Please crop or use a smaller screenshot.");
        setOcrLoading(false);
        return;
      }

      setReceiptPreview(dataUrl);
      setReceiptBase64(dataUrl);

      const parsed = await readReceipt(rawFile, dataUrl);
      if (parsed.reference) setReferenceNumber(parsed.reference);
      if (parsed.amount && parsed.amount > 0) setAmountPaid(String(parsed.amount));
      if (parsed.method) setPaymentMethod(parsed.method);
    } catch {
      // Allow manual entry fallback
    } finally {
      setOcrLoading(false);
      setOcrDone(true);
    }
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    for (let i = 0; i < attendeeNames.length; i++) {
      if (!isPlausiblePersonName(attendeeNames[i], true)) {
        setError(`Please enter the real full name (first and last name) for Attendee #${i + 1} as shown on their valid ID.`);
        return;
      }
    }

    const phoneDigits = buyerContactNumber.replace(/\D/g, "");
    if (phoneDigits.length < 10) {
      setError("Please enter a valid 10-digit or 11-digit contact number.");
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail.trim())) {
      setError("Please enter a valid email address so we can send your Ticket # confirmation.");
      return;
    }

    if (!receiptBase64) {
      setError("Please upload your payment receipt screenshot.");
      return;
    }

    if (referenceNumber.trim().length < 4) {
      setError("Please enter the payment reference number from your receipt.");
      return;
    }

    if (!Number.isFinite(parsedAmountPaid) || parsedAmountPaid + 0.01 < expectedTotal) {
      setError(`Amount paid must cover the total of ₱${expectedTotal.toLocaleString("en-PH")} (${quantity} × ₱${unitPrice}).`);
      return;
    }

    if (!acknowledgementAccepted) {
      setError("Please check the acknowledgment confirming passes are non-refundable, non-transferable, and require a valid ID on Dec 19.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/christmas-passes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attendees: attendeeNames.map((name) => name.trim()),
          buyerContactNumber: buyerContactNumber.trim(),
          buyerEmail: buyerEmail.trim(),
          lookupChildName: lookupChildName.trim(),
          paymentMethod,
          amountPaid: parsedAmountPaid,
          referenceNumber: referenceNumber.trim(),
          receiptBase64,
          acknowledgementAccepted,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Unable to complete purchase. Please try again.");
        if (res.status === 409) {
          await fetchSummary();
        }
        return;
      }

      setSubmittedOrder(data.order);
      await fetchSummary();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setError("Network error while submitting. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!mounted) return null;

  if (!loading && summary?.underDevelopment) {
    return <UnderDevelopmentView />;
  }

  const progressPct = summary
    ? Math.min(100, Math.round((summary.takenPasses / Math.max(1, summary.maxPasses)) * 100))
    : 0;

  return (
    <div className="vp-root min-h-screen relative overflow-x-hidden">
      <PortalScene />
      <SiteHeader />

      <main className="vp-main">
        {/* Hero Header */}
        <div className="text-center flex flex-col items-center gap-2">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#fff6cf] border-2 border-[#0b2a82] shadow-[0_4px_0_#0b2a82] text-[12px] font-black text-[#0b2a82] mb-1">
            <span>🎄</span> DECEMBER 19, 2026 CHRISTMAS PARTY
          </div>
          <h1 className="vp-title text-[30px] sm:text-[42px]">
            Additional Merry Family Celebration Pass
          </h1>
          <p className="vp-sub text-[15px] max-w-xl mx-auto">
            Limited to <strong>{summary?.maxPassesPerFamily ?? summary?.maxPassesPerOrder ?? 2} additional passes per family</strong> ({summary?.maxPasses ?? 20} available overall). Complete your payment inline below and receive your verified <strong>Ticket #</strong> by email.
          </p>
          <div className="pt-1">
            <Link
              href="/christmas-party/ticket"
              className="inline-flex items-center gap-2 rounded-full bg-white/95 hover:bg-[#fff6cf] border-2 border-[#0b2a82] px-4 py-1.5 text-[12px] font-black text-[#0b2a82] shadow-[0_3px_0_#0b2a82] transition-all hover:-translate-y-0.5"
            >
              <span>🎫</span>
              <span>Already bought a pass? View Your Ticket →</span>
            </Link>
          </div>
        </div>

        {/* Loading State */}
        {loading && (
          <div className="vp-card text-center py-12">
            <div className="text-4xl animate-bounce mb-3">🎟️</div>
            <p className="font-extrabold text-[#0b2a82]">Checking live pass availability…</p>
          </div>
        )}

        {/* Network Error */}
        {!loading && loadError && (
          <div className="vp-card text-center py-10 space-y-4">
            <div className="text-4xl">😕</div>
            <p className="font-extrabold text-[#b3261e]">{loadError}</p>
            <button type="button" onClick={fetchSummary} className="vp-btn small">
              Retry
            </button>
          </div>
        )}

        {/* Submitted Confirmation Screen */}
        {!loading && submittedOrder && (
          <div className="vp-card space-y-6">
            <div className="vp-tape" />
            <div className="text-center space-y-2 pt-2">
              <div className="inline-flex items-center gap-2 rounded-full bg-emerald-100 border-2 border-emerald-600 px-4 py-1.5 text-[12px] font-black text-emerald-900">
                <span>⏳</span> ORDER SUBMITTED · AWAITING VERIFICATION
              </div>
              <h2 className="vp-h2 text-[24px] sm:text-[28px]">Receipt Received!</h2>
              <p className="text-[14px] text-[#3d5a99] font-medium max-w-lg mx-auto">
                Your {submittedOrder.quantity} Merry Family Celebration Pass slot{submittedOrder.quantity > 1 ? "s are" : " is"} now reserved while our admin team checks your payment receipt. Once verified, your official <strong>Ticket #</strong> confirmation email will be sent to <strong className="text-[#0b2a82]">{submittedOrder.buyerEmail}</strong>.
              </p>
            </div>

            <div className="rounded-2xl bg-[#f2faff] border-3 border-[#b6dcf5] p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-[#b6dcf5] pb-2">
                <span className="text-[12px] font-black uppercase tracking-wider text-[#3d5a99]">Order Code</span>
                <span className="font-mono text-[16px] font-black text-[#0b2a82]">{submittedOrder.orderCode}</span>
              </div>
              <div className="flex items-center justify-between border-b border-[#b6dcf5] pb-2">
                <span className="text-[12px] font-black uppercase tracking-wider text-[#3d5a99]">Rate Applied</span>
                <span className="text-[13.5px] font-extrabold text-[#0b2a82]">
                  {submittedOrder.pricingTier === "adventure3"
                    ? `Adventure 3 Family Rate (₱${submittedOrder.unitPrice}/pass)`
                    : `Standard Guest Rate (₱${submittedOrder.unitPrice}/pass)`}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-[#b6dcf5] pb-2">
                <span className="text-[12px] font-black uppercase tracking-wider text-[#3d5a99]">Total Paid</span>
                <span className="text-[15px] font-black text-emerald-700">
                  ₱{submittedOrder.amountPaid.toLocaleString("en-PH")}
                </span>
              </div>
              <div>
                <span className="text-[12px] font-black uppercase tracking-wider text-[#3d5a99] block mb-2">
                  Registered Attendee{submittedOrder.attendees.length > 1 ? "s" : ""} (Pending Ticket #)
                </span>
                <ul className="space-y-1.5">
                  {submittedOrder.attendees.map((att, idx) => (
                    <li
                      key={att.id}
                      className="flex items-center justify-between rounded-xl bg-white border-2 border-[#b6dcf5] px-3.5 py-2 text-[14px] font-extrabold text-[#0b2a82]"
                    >
                      <span>#{idx + 1} · {att.fullName}</span>
                      <span className="text-[11px] font-black uppercase tracking-wide text-amber-700 bg-amber-50 border border-amber-300 rounded-full px-2.5 py-0.5">
                        Ticket # Pending
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="rounded-2xl bg-rose-50 border-2 border-rose-300 p-4 text-[13px] font-bold text-rose-900 space-y-1">
              <p>📌 Reminder for December 19, 2026:</p>
              <p className="font-semibold">
                Passes are <strong>non-refundable</strong> and <strong>non-transferable</strong>. Every attendee must present a <strong>valid ID</strong> on party day for verification at the entrance.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link href="/christmas-party/ticket" className="vp-btn small">
                🎫 View Your Ticket
              </Link>
              {summary && summary.canPurchase && (
                <button
                  type="button"
                  onClick={() => {
                    setSubmittedOrder(null);
                    setAttendeeNames([""]);
                    setQuantity(1);
                    setReceiptBase64("");
                    setReceiptPreview("");
                    setReferenceNumber("");
                    setAmountPaid("");
                    setOcrDone(false);
                    setAcknowledgementAccepted(false);
                  }}
                  className="vp-btn small"
                >
                  Buy Another Pass
                </button>
              )}
              <Link href="/" className="vp-btn ghost small">
                ← Back to Home
              </Link>
            </div>
          </div>
        )}

        {/* Main Checkout Flow */}
        {!loading && summary && !submittedOrder && (
          <>
            {/* Live Quota & Rate Banner Card */}
            <div className="vp-card space-y-4">
              <div className="vp-tape" />
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-[11px] font-black uppercase tracking-widest text-[#3d5a99]">
                    Live Pass Quota
                  </p>
                  <h2 className="vp-h2 text-[22px] sm:text-[25px] flex items-center gap-2">
                    <span>🎟️</span>
                    {summary.isSoldOut ? (
                      <span className="text-red-600">Sold Out (20 / 20 Claimed)</span>
                    ) : (
                      <span>
                        {summary.remainingPasses} of {summary.maxPasses} Passes Remaining
                      </span>
                    )}
                  </h2>
                  <p className="text-[12.5px] font-semibold text-[#3d5a99] mt-0.5">
                    📅 Saturday, December 19, 2026 · ⏰ {summary.eventTime}
                  </p>
                  <p className="text-[12px] font-medium text-[#3d5a99]">
                    📍 {summary.eventVenue}
                  </p>
                  <p className="text-[12px] font-medium text-[#3d5a99] pl-5">
                    {summary.eventAddress}
                  </p>
                </div>

                {/* Price Tiers Mini Grid */}
                <div className="grid grid-cols-2 gap-2.5 shrink-0">
                  <div
                    className={`rounded-2xl border-3 p-3 text-center transition-all ${
                      eligibleForDiscount
                        ? "bg-emerald-50 border-emerald-600 shadow-[0_3px_0_#059669]"
                        : "bg-[#f2faff] border-[#b6dcf5]"
                    }`}
                  >
                    <p className="text-[10px] font-black uppercase tracking-wider text-emerald-800">
                      Adventure 3 Family
                    </p>
                    <p className="text-[22px] font-black text-[#0b2a82]">₱{adv3Price}</p>
                  </div>
                  <div
                    className={`rounded-2xl border-3 p-3 text-center transition-all ${
                      !eligibleForDiscount
                        ? "bg-[#fff6cf] border-[#0b2a82] shadow-[0_3px_0_#0b2a82]"
                        : "bg-[#f2faff] border-[#b6dcf5] opacity-75"
                    }`}
                  >
                    <p className="text-[10px] font-black uppercase tracking-wider text-[#3d5a99]">
                      Non-Adventure 3
                    </p>
                    <p className="text-[22px] font-black text-[#0b2a82]">₱{regularPrice}</p>
                  </div>
                </div>
              </div>

              {/* Progress Bar */}
              <div>
                <div className="h-3.5 w-full rounded-full bg-[#e2f0fb] border-2 border-[#0b2a82] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-500 ${
                      summary.isSoldOut
                        ? "bg-red-500"
                        : summary.remainingPasses <= 5
                        ? "bg-amber-400"
                        : "bg-emerald-500"
                    }`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] font-extrabold text-[#3d5a99] mt-1">
                  <span>{summary.takenPasses} claimed</span>
                  <span>{summary.maxPasses} max capacity</span>
                </div>
              </div>
            </div>

            {/* Closed / Pre-sale / Sold Out State */}
            {!summary.canPurchase ? (
              <div className="vp-card text-center py-10 space-y-4">
                <div className="text-5xl">
                  {summary.isSoldOut ? "🎟️" : summary.isBeforeStartDate ? "🗓️" : "🔒"}
                </div>
                <h2 className="vp-h2 text-[24px]">
                  {summary.isSoldOut
                    ? `All ${summary.maxPasses} Merry Family Celebration Passes Are Sold Out`
                    : summary.isBeforeStartDate
                    ? `Selling Opens on ${summary.saleStartDate}`
                    : "Merry Family Celebration Pass Selling Is Currently Closed"}
                </h2>
                <p className="text-[14px] text-[#3d5a99] font-medium max-w-md mx-auto">
                  {summary.isSoldOut
                    ? `Thank you for the overwhelming response! All ${summary.maxPasses} Merry Family Celebration Passes for the December 19 Christmas Party have been reserved or confirmed.`
                    : <>Please check back when pass selling opens or <a href={CHRISTMAS_PARTY_MESSENGER_URL} target="_blank" rel="noopener noreferrer" className="font-bold text-[#0050d5] underline">message us on Facebook</a> if you have urgent questions.</>}
                </p>
                <div className="pt-2">
                  <Link href="/" className="vp-btn ghost small">
                    ← Back to Merry Explorers Home
                  </Link>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-6">
                {/* Step 1: Buyer Contact & Rate Check */}
                <div className="vp-card space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="vp-h3 mb-0">
                      <span>1️⃣</span> Contact Details &amp; Family Rate Check
                    </h3>
                    {checkingEligibility ? (
                      <span className="text-[11px] font-extrabold text-[#3d5a99] animate-pulse">
                        Checking Adventure 3 rate…
                      </span>
                    ) : eligibleForDiscount ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 border-2 border-emerald-600 px-3 py-1 text-[11.5px] font-black text-emerald-900">
                        ✓ {matchedLabel || "Adventure 3 Family Rate"} (₱{adv3Price}/pass)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fff6cf] border-2 border-[#0b2a82] px-3 py-1 text-[11.5px] font-black text-[#0b2a82]">
                        Guest Rate: ₱{regularPrice}/pass
                      </span>
                    )}
                  </div>

                  <p className="text-[13px] font-medium text-[#3d5a99]">
                    Enter your email &amp; contact number to receive your Ticket # confirmation. If you are a registered <strong>Adventure 3 family</strong>, we automatically apply the <strong>₱{adv3Price}</strong> rate!
                  </p>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Email for Ticket Confirmation *</label>
                      <input
                        type="email"
                        required
                        className={inputCls}
                        value={buyerEmail}
                        onChange={(e) => {
                          if (e.target.value.trim().toLowerCase() !== autoFilledBuyerEmail.current.toLowerCase()) {
                            autoFilledBuyerEmail.current = "";
                          }
                          setBuyerEmail(e.target.value);
                        }}
                        placeholder="e.g. parent@email.com"
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Contact Number *</label>
                      <input
                        type="tel"
                        required
                        className={inputCls}
                        value={buyerContactNumber}
                        onChange={(e) => setBuyerContactNumber(e.target.value)}
                        placeholder="e.g. 0917 123 4567"
                      />
                    </div>
                  </div>

                  {/* Relative / different-email Adventure 3 lookup */}
                  <div className="rounded-2xl bg-[#f2faff] border-2 border-[#b6dcf5] p-3.5">
                    <button
                      type="button"
                      onClick={() => setShowChildLookup((prev) => !prev)}
                      className="text-[12.5px] font-black text-[#0b2a82] flex items-center gap-2 cursor-pointer"
                    >
                      <span>{showChildLookup ? "▾" : "▸"}</span>
                      <span>
                        Registered in Adventure 3 under a different email/number? Check by enrolled child&apos;s full name
                      </span>
                    </button>

                    {showChildLookup && (
                      <div className="mt-3 flex flex-col sm:flex-row gap-2.5">
                        <div className="flex-1 space-y-1.5">
                          <input
                            type="text"
                            className={inputCls}
                            value={lookupChildName}
                            onChange={(e) => {
                              if (e.target.value.trim().toLowerCase() !== autoFilledChildName.current.toLowerCase()) {
                                autoFilledChildName.current = "";
                              }
                              setLookupChildName(e.target.value);
                            }}
                            placeholder="Enrolled Adventure 3 student's First & Last Name"
                          />
                          <p className="px-1 text-[11px] leading-relaxed text-[#3d5a99]">
                            Enter the name as registered; a middle name is optional. If the spelling differs, use the registered family email or contact number above and we’ll fill in the child’s registered name.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => checkEligibility(buyerEmail, buyerContactNumber, lookupChildName)}
                          className="vp-btn small shrink-0 self-start"
                        >
                          Verify Child
                        </button>
                      </div>
                    )}

                    {matchedBy === "child_lookup" && eligibleForDiscount && (
                      <p className="mt-2 text-[12px] font-extrabold text-emerald-700">
                        ✅ Verified! ₱{adv3Price} Adventure 3 family rate applied ({matchedLabel}).
                      </p>
                    )}
                  </div>
                </div>

                {/* Step 2: Pass Quantity & Attendee Names */}
                <div className="vp-card space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="vp-h3 mb-0">
                    <span>2️⃣</span> Celebration Pass Attendee Full Name(s)
                    </h3>
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-black uppercase tracking-wider text-[#3d5a99]">
                        Passes:
                      </span>
                      <div className="inline-flex items-center gap-1 rounded-xl bg-[#f2faff] border-2 border-[#0b2a82] p-1">
                        <button
                          type="button"
                          onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                          disabled={quantity <= 1}
                          className="w-8 h-8 rounded-lg bg-white border border-[#b6dcf5] font-black text-[#0b2a82] disabled:opacity-40 cursor-pointer"
                          aria-label="Decrease pass quantity"
                        >
                          −
                        </button>
                        <span className="w-8 text-center font-black text-[15px] text-[#0b2a82]">
                          {quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => setQuantity((q) => Math.min(maxAllowedQty, q + 1))}
                          disabled={quantity >= maxAllowedQty}
                          className="w-8 h-8 rounded-lg bg-white border border-[#b6dcf5] font-black text-[#0b2a82] disabled:opacity-40 cursor-pointer"
                          aria-label="Increase pass quantity"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>

                  <p className="text-[12.5px] font-semibold text-[#3d5a99]">
                    Enter the <strong>legal full name</strong> (First &amp; Last Name) of each attendee. Names will appear on the Ticket # email and must match their <strong>valid ID on December 19</strong>.
                  </p>

                  <div className="space-y-3">
                    {attendeeNames.map((name, index) => (
                      <div key={index}>
                        <label className={labelCls}>
                          Attendee {attendeeNames.length > 1 ? `#${index + 1} ` : ""}Full Name *
                        </label>
                        <input
                          type="text"
                          required
                          className={inputCls}
                          value={name}
                          onChange={(e) => {
                            const val = e.target.value;
                            setAttendeeNames((prev) => prev.map((item, i) => (i === index ? val : item)));
                          }}
                          placeholder="e.g. Maria Clara Santos"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Step 3: Inline Payment & Receipt Upload */}
                <div className="vp-card space-y-5">
                  <h3 className="vp-h3 mb-0">
                    <span>3️⃣</span> Pay &amp; Upload Receipt
                  </h3>

                  {/* Total Due Card */}
                  <div className="vp-due flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-widest text-white/80">
                        Total Payment Due Now
                      </p>
                      <p className="text-[13.5px] font-bold text-white">
                        {quantity} Celebration Pass{quantity > 1 ? "es" : ""} × ₱{unitPrice.toLocaleString("en-PH")} ({eligibleForDiscount ? "Adv 3 Rate" : "Regular Rate"})
                      </p>
                    </div>
                    <p className="text-[28px] font-black text-[#ffd23f] leading-none">
                      ₱{expectedTotal.toLocaleString("en-PH")}
                    </p>
                  </div>

                  {/* Method Selector */}
                  <div className="rounded-[22px] bg-[#f2faff] border-3 border-[#b6dcf5] p-4 sm:p-5">
                    <p className="text-[13px] font-black uppercase tracking-wider text-[#0b2a82] mb-3">
                      Select Payment Method
                    </p>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {[
                        { id: "gcash", label: "GCash", logo: "/gcash-logo.svg" },
                        { id: "bpi", label: "BPI", logo: "/bpi-logo.svg" },
                        { id: "mari-bank", label: "Mari Bank", logo: "/maribank-logo.svg" },
                      ].map((method) => (
                        <button
                          key={method.id}
                          type="button"
                          onClick={() => setPaymentMethod(method.id)}
                          className={`flex flex-col items-center justify-center gap-2 rounded-2xl border-3 py-3.5 px-3 transition-all cursor-pointer ${
                            paymentMethod === method.id
                              ? "bg-[#fff6cf] border-[#0b2a82] shadow-[0_5px_0_#0b2a82]"
                              : "bg-white border-[#b6dcf5] hover:border-[#0b2a82]"
                          }`}
                        >
                          <div className="relative h-7 w-20">
                            <Image src={method.logo} alt={method.label} fill sizes="80px" className="object-contain" />
                          </div>
                          <span className="text-[13px] font-extrabold text-[#0b2a82]">{method.label}</span>
                        </button>
                      ))}
                    </div>

                    {/* QR Box */}
                    {[
                      { id: "gcash", label: "GCash", qr: "/GCASHQRONLY.png" },
                      { id: "bpi", label: "BPI", qr: "/BPIQRONLY.png" },
                      { id: "mari-bank", label: "Mari Bank", qr: "/MARIBANKQRONLY.png" },
                    ]
                      .filter((pm) => pm.id === paymentMethod)
                      .map((pm) => (
                        <div
                          key={pm.id}
                          className="mt-4 rounded-2xl border-2 border-[#b6dcf5] bg-white p-5 flex flex-col items-center text-center gap-3.5"
                        >
                          <div className="relative w-full max-w-[260px] aspect-square rounded-2xl border-3 border-[#0b2a82] bg-white shadow-[0_4px_0_#0b2a82] overflow-hidden">
                            <Image src={pm.qr} alt={`${pm.label} QR Code`} fill sizes="260px" className="object-contain p-3" />
                          </div>
                          <div className="max-w-sm space-y-1.5">
                            <p className="text-[15px] font-black text-[#0b2a82]">
                              📲 Scan QR to Pay via {pm.label}
                            </p>
                            <a
                              href={pm.qr}
                              download={`${pm.label}QR.png`}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#f2faff] border-2 border-[#0b2a82] px-3.5 py-1.5 text-[12px] font-black text-[#0b2a82] shadow-[0_2px_0_#0b2a82] hover:bg-[#ffe066] transition-colors"
                            >
                              ⬇️ Download QR Code
                            </a>
                            <p className="text-[12px] font-medium text-[#3d5a99]">
                              Transfer exact amount <strong>₱{expectedTotal.toLocaleString("en-PH")}</strong>, then upload your receipt screenshot below.
                            </p>
                          </div>
                        </div>
                      ))}
                  </div>

                  {/* Receipt Upload + OCR */}
                  <div className="rounded-[22px] bg-[#f2faff] border-3 border-[#b6dcf5] p-4 sm:p-5 space-y-4">
                    <div>
                      <p className="text-[14px] font-black text-[#0b2a82]">Upload Payment Receipt *</p>
                      <p className="text-[12px] font-medium text-[#3d5a99]">
                        Our automatic receipt reader will detect your Reference Number and Amount sent.
                      </p>
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleFileSelect}
                    />

                    {receiptPreview ? (
                      <div className="text-center space-y-2">
                        <div className="relative aspect-[4/3] w-full max-w-sm mx-auto rounded-2xl border-3 border-[#0b2a82] bg-white shadow-[0_4px_0_#0b2a82] overflow-hidden">
                          <Image src={receiptPreview} alt="Receipt Preview" fill sizes="384px" className="object-contain" />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setReceiptPreview("");
                            setReceiptBase64("");
                            setReferenceNumber("");
                            setAmountPaid("");
                            setOcrDone(false);
                          }}
                          className="text-[12.5px] font-black text-red-600 hover:text-red-700 cursor-pointer"
                        >
                          ✕ Remove &amp; Re-upload
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="flex w-full flex-col items-center gap-2.5 rounded-2xl border-3 border-dashed border-[#0b2a82] bg-white py-8 px-6 text-center hover:bg-[#fff6cf] transition-all cursor-pointer"
                      >
                        <span className="text-4xl">📸</span>
                        <div>
                          <p className="text-[15px] font-black text-[#0b2a82]">Click to upload payment screenshot</p>
                          <p className="text-[12px] font-medium text-[#3d5a99]">JPG, PNG, or GCash / Banking screenshot</p>
                        </div>
                      </button>
                    )}

                    {ocrLoading && (
                      <div className="flex items-center gap-2 rounded-xl bg-[#fff6cf] border-2 border-[#0b2a82] p-3 text-[12px] font-extrabold text-[#0b2a82] animate-pulse">
                        <span>🔍</span> Scanning receipt details with OCR…
                      </div>
                    )}
                    {ocrDone && !ocrLoading && (
                      <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border-2 border-emerald-400 p-2.5 text-[12px] font-extrabold text-emerald-800">
                        <span>✓</span> Receipt attached! Please verify your reference number and amount below.
                      </div>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2 pt-1">
                      <div>
                        <label className={labelCls}>Reference Number *</label>
                        <input
                          type="text"
                          required
                          className={inputCls}
                          value={referenceNumber}
                          onChange={(e) => setReferenceNumber(e.target.value)}
                          placeholder="e.g. 100234857291"
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Amount Paid (₱) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min={expectedTotal}
                          required
                          className={inputCls}
                          value={amountPaid}
                          onChange={(e) => setAmountPaid(e.target.value)}
                          placeholder={String(expectedTotal)}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Terms & Non-refundable Notice */}
                  <div className="rounded-2xl bg-rose-50 border-2 border-rose-300 p-4 space-y-3">
                    <div className="text-[13px] font-bold text-rose-900 space-y-1">
                      <p className="font-black uppercase tracking-wider text-[11.5px] text-rose-700">
                        ⚠️ Pass Policy &amp; Party Day Verification
                      </p>
                      <p>
                        • All Merry Family Celebration Passes are <strong>non-refundable</strong> and <strong>non-transferable</strong>.
                      </p>
                      <p>
                        • Each attendee must present a <strong>valid ID</strong> on December 19, 2026 matching their registered Ticket name.
                      </p>
                      <p>
                        • <strong>Disclaimer:</strong> When demand exceeds availability, we may limit purchases to <strong>2 additional passes per family</strong>. If you need more, <a href={CHRISTMAS_PARTY_MESSENGER_URL} target="_blank" rel="noopener noreferrer" className="font-extrabold text-[#0050d5] underline">message us on Facebook</a> to join the waitlist.
                      </p>
                    </div>
                    <label className="flex items-start gap-3 cursor-pointer select-none pt-1">
                      <input
                        type="checkbox"
                        checked={acknowledgementAccepted}
                        onChange={(e) => setAcknowledgementAccepted(e.target.checked)}
                        className="mt-1 h-5 w-5 rounded border-2 border-[#0b2a82] accent-[#0b2a82] shrink-0"
                      />
                      <span className="text-[13px] font-extrabold text-[#0b2a82] leading-snug">
                        I understand and agree that this pass is non-refundable, non-transferable, and requires a valid ID on December 19 for verification.
                      </span>
                    </label>
                  </div>

                  {error && <div className="vp-error">⚠️ {error}</div>}

                  <button
                    type="submit"
                    disabled={submitting || ocrLoading}
                    className="w-full vp-btn text-[16px]"
                    style={{ minHeight: 56 }}
                  >
                    {submitting
                      ? "Submitting Payment & Reserving Pass…"
                      : `Submit Payment (₱${expectedTotal.toLocaleString("en-PH")}) & Reserve ${quantity} Pass${quantity > 1 ? "es" : ""}`}
                  </button>
                </div>
              </form>
            )}
          </>
        )}

        <DreamBanner />
      </main>

      <style jsx global>{`
        .vp-root {
          color: ${NAVY};
          font-family: inherit;
          background: radial-gradient(ellipse at 50% 0%, #b9e5fb 0%, #8fd3f7 55%, #74c3f1 100%);
          background-attachment: fixed;
        }
        .vp-root * { box-sizing: border-box; }
        .vp-main {
          position: relative;
          z-index: 1;
          width: 100%;
          max-width: 900px;
          margin: 0 auto;
          padding: 140px 20px 100px;
          display: flex;
          flex-direction: column;
          gap: 24px;
        }
        @media(max-width: 640px) {
          .vp-main { padding-top: 118px; }
        }
        .vp-sub { margin: 4px 0 0; font-size: 14px; color: ${TEXT_2}; font-weight: 500; line-height: 1.5; text-wrap: balance; }
        .vp-h2 { margin: 0; font-size: 22px; font-weight: 800; color: ${NAVY}; }
        .vp-h3 { margin: 0 0 10px; font-size: 17px; font-weight: 800; color: ${NAVY}; display: flex; align-items: center; gap: 8px; }
        .vp-title {
          margin: 0;
          font-size: 38px;
          font-weight: 800;
          line-height: 1.15;
          color: ${BLUE};
          -webkit-text-stroke: 6px ${NAVY};
          paint-order: stroke fill;
          text-shadow: 0 4px 0 ${NAVY};
          filter: drop-shadow(2px 0 0 #fff) drop-shadow(-2px 0 0 #fff) drop-shadow(0 2px 0 #fff) drop-shadow(0 -2px 0 #fff);
        }
        .vp-sticker {
          filter: drop-shadow(3px 0 0 #fff) drop-shadow(-3px 0 0 #fff) drop-shadow(0 3px 0 #fff) drop-shadow(0 -3px 0 #fff);
        }
        .vp-scene { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
        .vp-sun { position: absolute; top: 12px; right: 24px; width: 130px; animation: vp-bob 5s ease-in-out infinite; }
        .vp-rays { transform-origin: 70px 70px; animation: vp-rot 40s linear infinite; }
        .vp-cloud { position: absolute; left: 0; width: 130px; overflow: visible; animation: vp-drift linear infinite; }
        .vp-cloud.c1 { top: 16%; animation-duration: 70s; }
        .vp-cloud.c2 { top: 46%; width: 104px; animation-duration: 90s; animation-delay: -40s; }
        .vp-cloud.c3 { top: 72%; width: 140px; animation-duration: 60s; animation-delay: -20s; }
        .vp-star { position: absolute; width: 26px; animation: vp-twinkle 2.6s ease-in-out infinite; }
        @keyframes vp-bob { 50% { transform: translateY(10px); } }
        @keyframes vp-rot { to { transform: rotate(360deg); } }
        @keyframes vp-drift { from { transform: translateX(-200px); } to { transform: translateX(110vw); } }
        @keyframes vp-twinkle { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(0.6); opacity: 0.5; } }
        .vp-card {
          position: relative;
          background: #fff;
          border: 4px solid ${NAVY};
          border-radius: 28px;
          padding: 28px;
          box-shadow: 0 0 0 6px #fff, 0 12px 0 6px rgba(11,42,130,0.18);
        }
        @media(max-width: 640px) {
          .vp-card { padding: 20px 16px; border-radius: 24px; }
        }
        .vp-tape {
          position: absolute;
          top: -16px;
          left: 50%;
          width: 92px;
          height: 26px;
          margin-left: -46px;
          transform: rotate(4deg);
          background: repeating-linear-gradient(45deg, ${SUN} 0 9px, ${SUN_LIGHT} 9px 18px);
          border: 2px solid rgba(11,42,130,0.25);
          border-radius: 4px;
          pointer-events: none;
        }
        .vp-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
          min-height: 48px;
          padding: 0 24px;
          font: inherit;
          font-size: 16px;
          font-weight: 800;
          color: ${NAVY};
          text-decoration: none;
          cursor: pointer;
          background: linear-gradient(${SUN_LIGHT}, ${SUN} 50%, ${SUN_DEEP});
          border: 3px solid ${NAVY};
          border-radius: 18px;
          box-shadow: 0 6px 0 ${NAVY};
          transition: transform 0.1s, box-shadow 0.1s;
        }
        .vp-btn:hover:not(:disabled) { transform: translateY(-2px); box-shadow: 0 8px 0 ${NAVY}; }
        .vp-btn:active:not(:disabled) { transform: translateY(4px); box-shadow: 0 1px 0 ${NAVY}; }
        .vp-btn:disabled {
          background: #fff3c4;
          color: #8c9bc9;
          border-color: #8c9bc9;
          box-shadow: 0 5px 0 #c3cce6;
          cursor: not-allowed;
        }
        .vp-btn.ghost { background: #fff; }
        .vp-btn.small { min-height: 42px; font-size: 14px; padding: 0 16px; box-shadow: 0 4px 0 ${NAVY}; }
        .vp-due {
          background: linear-gradient(135deg, ${BLUE}, #2f8bf0);
          border: 3px solid ${NAVY};
          border-radius: 20px;
          padding: 16px 20px;
          color: #fff;
          box-shadow: 0 5px 0 ${NAVY};
        }
        .vp-error {
          margin: 12px 0;
          padding: 12px 16px;
          border: 3px solid #ff6b57;
          background: #fff1ee;
          color: #b3261e;
          border-radius: 16px;
          font-weight: 700;
          font-size: 14px;
        }
      `}</style>
    </div>
  );
}
