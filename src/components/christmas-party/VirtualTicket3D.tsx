"use client";

import { useEffect, useState, useRef } from "react";
import Image from "next/image";
import QRCode from "qrcode";

export type VirtualTicketData = {
  orderId: string;
  orderCode: string;
  status: string;
  isComplimentary?: boolean;
  complimentarySource?: string | null;
  pricingTier: "adventure3" | "regular" | "adventure3_free" | "complimentary" | string;
  unitPrice: number;
  reviewNote?: string | null;
  attendee: {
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
  orderCodes?: string[];
  event: {
    eventTitle: string;
    eventDate: string;
    eventTime: string;
    eventVenue: string;
    eventAddress: string;
  };
};

export function VirtualTicket3D({ ticket, animateOnArrival = false, kioskMode = false }: { ticket: VirtualTicketData; animateOnArrival?: boolean; kioskMode?: boolean }) {
  const [isFlipped, setIsFlipped] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 35, active: false });
  const cardWrapRef = useRef<HTMLDivElement>(null);
  const frontFaceRef = useRef<HTMLDivElement>(null);
  const ticketHeaderRef = useRef<HTMLDivElement>(null);
  const perforationRef = useRef<HTMLDivElement>(null);
  const ripLineRef = useRef<SVGSVGElement>(null);
  const ticketBodyRef = useRef<HTMLDivElement>(null);
  const scannedStampRef = useRef<HTMLSpanElement>(null);

  const isVoided = ticket.status === "voided" || ticket.status === "rejected";
  const isVerified = ticket.status === "verified";
  const isCheckedIn = Boolean(ticket.attendee.checkedIn);

  useEffect(() => {
    let active = true;
    const origin =
      typeof window !== "undefined" ? window.location.origin : "https://merry-explorers.vercel.app";
    const qrPayloadUrl = `${origin}/christmas-party/ticket/${ticket.attendee.ticketToken}`;

    QRCode.toDataURL(qrPayloadUrl, {
      width: 340,
      margin: 2,
      errorCorrectionLevel: "H",
      color: { dark: "#002f76", light: "#ffffff" },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [ticket.attendee.ticketToken]);

  useEffect(() => {
    if (!animateOnArrival || !ticket.attendee.checkedIn || !cardWrapRef.current) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const cardAnimation = cardWrapRef.current.animate(
      [
        { transform: "translateY(26px) rotateX(12deg) rotateY(-24deg) scale(0.92)", opacity: 0 },
        { transform: "translateY(-5px) rotateX(-5deg) rotateY(7deg) scale(1.02)", opacity: 1, offset: 0.68 },
        { transform: "translateY(0) rotateX(0deg) rotateY(0deg) scale(1)", opacity: 1 },
      ],
      { duration: 640, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
    );
    const tearOptions: KeyframeAnimationOptions = {
      duration: 520,
      delay: 120,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    };
    const tearAnimations = [
      frontFaceRef.current?.animate(
        [
          { backgroundColor: "#ffffff" },
          { backgroundColor: "#0b2a82", offset: 0.48 },
          { backgroundColor: "#ffffff" },
        ],
        tearOptions
      ),
      ticketHeaderRef.current?.animate(
        [
          { transform: "translateY(0) rotate(0deg)" },
          { transform: "translateY(-17px) rotate(-1deg)", offset: 0.45 },
          { transform: "translateY(-5px) rotate(-0.25deg)", offset: 0.7 },
          { transform: "translateY(0) rotate(0deg)" },
        ],
        tearOptions
      ),
      ticketBodyRef.current?.animate(
        [
          { transform: "translateY(0) rotate(0deg)" },
          { transform: "translateY(18px) rotate(1deg)", offset: 0.45 },
          { transform: "translateY(5px) rotate(0.25deg)", offset: 0.7 },
          { transform: "translateY(0) rotate(0deg)" },
        ],
        tearOptions
      ),
      perforationRef.current?.animate(
        [
          { transform: "scaleX(1)", opacity: 1 },
          { transform: "scaleX(0.88)", opacity: 0.3, offset: 0.45 },
          { transform: "scaleX(1.03)", opacity: 1, offset: 0.7 },
          { transform: "scaleX(1)", opacity: 1 },
        ],
        tearOptions
      ),
      ripLineRef.current?.animate(
        [
          { transform: "scaleX(0)", opacity: 0 },
          { transform: "scaleX(0.72)", opacity: 1, offset: 0.34 },
          { transform: "scaleX(1)", opacity: 0.95, offset: 0.58 },
          { transform: "scaleX(0.25)", opacity: 0 },
        ],
        tearOptions
      ),
    ].filter((animation): animation is Animation => Boolean(animation));
    const stampAnimation = scannedStampRef.current?.animate(
      [
        { transform: "rotate(-12deg) scale(2.2)", opacity: 0 },
        { transform: "rotate(-12deg) scale(0.88)", opacity: 1, offset: 0.7 },
        { transform: "rotate(-12deg) scale(1)", opacity: 1 },
      ],
      { duration: 360, delay: 560, easing: "cubic-bezier(0.18, 0.89, 0.32, 1.3)" }
    );

    return () => {
      cardAnimation.cancel();
      tearAnimations.forEach((animation) => animation.cancel());
      stampAnimation?.cancel();
    };
  }, [animateOnArrival, ticket.attendee.checkedIn, ticket.attendee.ticketToken]);

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (kioskMode) return;
    if (!cardWrapRef.current) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const rect = cardWrapRef.current.getBoundingClientRect();
    const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    // Smooth +/- 15 deg tilt on cursor hover & touch drag
    const ry = (px - 0.5) * 30;
    const rx = (0.5 - py) * 24;
    setTilt({
      rx,
      ry,
      gx: Math.round(px * 100),
      gy: Math.round(py * 100),
      active: true,
    });
  }

  function handlePointerLeave() {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 35, active: false });
  }

  const checkedInFormatted = ticket.attendee.checkedInAt
    ? new Date(ticket.attendee.checkedInAt).toLocaleString("en-PH", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Manila",
      })
    : null;

  return (
    <div className="w-full max-w-[430px] mx-auto space-y-5">
      {/* 3D Perspective Model Stage */}
      <div
        ref={cardWrapRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className="relative w-full select-none print:shadow-none"
        style={{ perspective: "1300px", touchAction: "pan-y" }}
      >
        {/* Outer Tilt Shell with subtle idle float when not actively hovered */}
        <div
          className={!tilt.active ? "ticket-3d-float" : ""}
          style={{
            transform: tilt.active
              ? `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) scale3d(1.015,1.015,1.015)`
              : `rotateX(0deg) rotateY(0deg)`,
            transformStyle: "preserve-3d",
            transition: tilt.active
              ? "transform 0.08s ease-out"
              : "transform 0.6s cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          {/* Extruded 3D Foil Edge / Depth Backing Slab + Festive Aura */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-2 rounded-[36px] blur-xl opacity-55 print:hidden"
            style={{
              background: isCheckedIn
                ? "radial-gradient(circle, rgba(52,211,153,0.45), rgba(103,232,249,0.22) 60%, transparent 78%)"
                : "radial-gradient(circle, rgba(255,210,63,0.48), rgba(92,200,255,0.28) 60%, transparent 78%)",
              transform: "translateZ(-24px)",
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[30px] bg-gradient-to-br from-[#06184c] via-[#0b2a82] to-[#fbbf24] print:hidden"
            style={{
              transform: "translateZ(-12px) translateY(6px)",
              boxShadow: "0 28px 56px rgba(2, 10, 36, 0.65)",
            }}
          />

          {/* Inner Flip Shell (Y-axis 180 deg flip) */}
          <div
            className="relative w-full min-h-[605px]"
            style={{
              transform: `rotateY(${isFlipped ? 180 : 0}deg)`,
              transformStyle: "preserve-3d",
              transition: "transform 0.68s cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            {/* ═══════════════════ FRONT FACE (PASS + QR) ═══════════════════ */}
            <div
              ref={frontFaceRef}
              className="absolute inset-0 w-full h-full rounded-[30px] border-4 border-[#0b2a82] bg-white overflow-hidden flex flex-col justify-between"
              style={{
                backfaceVisibility: "hidden",
                WebkitBackfaceVisibility: "hidden",
                transform: "rotateY(0deg) translateZ(2px)",
              }}
            >
              {/* Holographic Metallic Glare */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-20 transition-opacity duration-300"
                style={{
                  opacity: tilt.active ? 0.95 : 0.38,
                  background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.5) 0%, rgba(255,216,77,0.2) 30%, rgba(31,122,224,0.08) 52%, transparent 70%)`,
                  mixBlendMode: "overlay",
                }}
              />

              {/* Header Foil */}
              <div ref={ticketHeaderRef} className="relative bg-gradient-to-br from-[#002f76] via-[#0044b4] to-[#1f7ae0] px-5 pt-5 pb-4 text-white">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="relative h-10 w-10 rounded-xl bg-white p-1 border-2 border-[#ffd84d] shrink-0 overflow-hidden">
                      <Image src="/LOGO-noBG.png" alt="Merry Explorers" fill sizes="40px" className="object-contain p-0.5" />
                    </div>
                    <div className="leading-tight">
                      <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#ffd84d]">
                        Christmas Party Pass
                      </p>
                      <p className="text-[15px] font-black text-white">Merry Explorers</p>
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#ffd84d] px-3 py-1.5 text-center text-[#002f76] border-2 border-white shadow-xs">
                    <p className="text-[9px] font-black uppercase leading-none">Dec</p>
                    <p className="text-[18px] font-black leading-none mt-0.5">19</p>
                  </div>
                </div>

                {/* Scan & Validity Status Stamp */}
                <div className="mt-3.5 flex items-center justify-between gap-2 flex-wrap">
                  {isVoided ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 border border-white/60 px-3 py-1 text-[11px] font-black uppercase tracking-wider text-white">
                      🚫 {ticket.status.toUpperCase()} PASS
                    </span>
                  ) : !isVerified ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 border border-white/60 px-3 py-1 text-[11px] font-black uppercase tracking-wider text-[#002f76]">
                      ⏳ Pending Verification
                    </span>
                  ) : isCheckedIn ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-cyan-300 border-2 border-white px-3 py-1 text-[11px] font-black uppercase tracking-wider text-[#002f76] shadow-xs">
                      ✅ SCANNED{checkedInFormatted ? ` · ${checkedInFormatted}` : ""}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400 border border-white px-3 py-1 text-[11px] font-black uppercase tracking-wider text-[#052e16]">
                      🎟️ Ready · Not Yet Scanned
                    </span>
                  )}

                  <span className="rounded-full bg-white/15 border border-white/25 px-2.5 py-0.5 text-[10.5px] font-extrabold text-white">
                    {ticket.attendee.passSourceLabel || (ticket.pricingTier === "adventure3_free" || ticket.pricingTier === "complimentary" || ticket.isComplimentary
                      ? ticket.attendee.role === "student"
                        ? "🎓 Student · Free"
                        : ticket.attendee.role === "guardian"
                        ? "👨‍👩‍👧 Guardian · Free"
                        : "🎁 Complimentary · Free"
                      : ticket.pricingTier === "adventure3"
                      ? `Adv 3 Family · ₱${ticket.unitPrice}`
                      : `Guest Pass · ₱${ticket.unitPrice}`)}
                  </span>
                </div>
              </div>

              {/* Ticket Stub Perforation Divider */}
              <div ref={perforationRef} className="relative flex items-center bg-white">
                <span className="-ml-3.5 h-6 w-6 rounded-full bg-[#09215f] border-r-3 border-[#0b2a82] shrink-0" />
                <div className="flex-1 border-b-2 border-dashed border-[#b6dcf5] mx-1" />
                <span className="-mr-3.5 h-6 w-6 rounded-full bg-[#09215f] border-l-3 border-[#0b2a82] shrink-0" />
                <svg ref={ripLineRef} aria-hidden="true" viewBox="0 0 400 24" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-6 top-1/2 h-6 w-[calc(100%-3rem)] -translate-y-1/2 opacity-0">
                  <path d="M0 12 L12 7 L22 16 L34 8 L46 15 L58 6 L70 16 L82 8 L94 15 L106 7 L118 17 L130 8 L142 15 L154 6 L166 16 L178 8 L190 15 L202 7 L214 17 L226 8 L238 15 L250 6 L262 16 L274 8 L286 15 L298 7 L310 17 L322 8 L334 15 L346 6 L358 16 L370 8 L382 15 L400 11" fill="none" stroke="#ffd84d" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M0 12 L12 7 L22 16 L34 8 L46 15 L58 6 L70 16 L82 8 L94 15 L106 7 L118 17 L130 8 L142 15 L154 6 L166 16 L178 8 L190 15 L202 7 L214 17 L226 8 L238 15 L250 6 L262 16 L274 8 L286 15 L298 7 L310 17 L322 8 L334 15 L346 6 L358 16 L370 8 L382 15 L400 11" fill="none" stroke="white" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" opacity="0.8" />
                </svg>
              </div>

              {/* Attendee & QR Section */}
              <div ref={ticketBodyRef} className="px-6 py-4 flex-1 flex flex-col items-center justify-between text-center gap-3">
                <div className="w-full space-y-1">
                  <p className="text-[10.5px] font-black uppercase tracking-[0.14em] text-[#3d5a99]">
                    {ticket.attendee.passSource === "complimentary"
                      ? ticket.attendee.passComplimentarySource === "ballet"
                        ? ticket.attendee.role === "guardian" ? "Complimentary Ballet Guardian" : "Complimentary Ballet Guest"
                        : ticket.attendee.passComplimentarySource === "custom"
                        ? "Complimentary Guest Pass"
                        : ticket.attendee.role === "student"
                        ? "Complimentary Adventure 3 Student"
                        : ticket.attendee.role === "guardian"
                        ? "Complimentary Adventure 3 Guardian"
                        : "Complimentary Adventure 3 Guest"
                      : ticket.attendee.role === "student"
                      ? "Enrolled Adventure 3 Student"
                      : ticket.attendee.role === "guardian"
                      ? ticket.complimentarySource === "ballet"
                        ? "Ballet Complimentary Guardian"
                        : ticket.complimentarySource === "custom"
                        ? "Complimentary Guardian"
                        : "Registered Adventure 3 Guardian"
                      : ticket.complimentarySource === "ballet"
                      ? "Ballet Complimentary Guest"
                      : ticket.isComplimentary || ticket.pricingTier === "complimentary"
                      ? "Complimentary Adult Guest"
                      : "Registered Adult Attendee"}
                  </p>
                  <h2 className="font-fredoka text-[25px] sm:text-[27px] font-bold text-[#0b2a82] leading-tight break-words">
                    {ticket.attendee.fullName}
                  </h2>
                  <div className="pt-1 flex items-center justify-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#0b2a82] px-3.5 py-1.5 font-mono text-[15px] font-black tracking-wider text-[#ffd84d] shadow-xs">
                      {ticket.attendee.ticketNumber || "PENDING"}
                    </span>
                  </div>
                </div>

                {/* High-Contrast QR Box (with subtle SCANNED watermark overlay once checked in) */}
                {isVoided ? (
                  <div className="w-full rounded-2xl border-3 border-red-400 bg-red-50 p-5 text-red-800 space-y-1.5">
                    <p className="text-[28px]">🚫</p>
                    <p className="font-black text-[15px] uppercase">Pass No Longer Valid</p>
                    {ticket.reviewNote && (
                      <p className="text-[12px] font-semibold">{ticket.reviewNote}</p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5 flex flex-col items-center">
                    <div className="relative rounded-2xl border-3 border-[#0b2a82] bg-white p-3 shadow-[0_6px_0_#0b2a82]">
                      {qrDataUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={qrDataUrl}
                          alt={`QR Code for ${ticket.attendee.ticketNumber || ticket.attendee.fullName}`}
                          className={`w-[180px] h-[180px] sm:w-[196px] sm:h-[196px] object-contain ${
                            isCheckedIn ? "opacity-55" : ""
                          }`}
                        />
                      ) : (
                        <div className="w-[180px] h-[180px] flex items-center justify-center text-[12px] font-bold text-[#3d5a99]">
                          Generating QR…
                        </div>
                      )}
                      {isCheckedIn && (
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                          <span ref={scannedStampRef} className="rotate-[-12deg] rounded-xl border-3 border-emerald-700 bg-white/95 px-3 py-1 text-[12px] font-black uppercase tracking-widest text-emerald-700 shadow-md text-center">
                            ✓ SCANNED · ENTRY USED
                          </span>
                        </div>
                      )}
                    </div>
                    <p className="text-[11px] font-bold text-[#3d5a99]">
                      {isCheckedIn ? (
                        <span className="text-emerald-700 font-extrabold">
                          Ticket already redeemed · Single-use entry completed
                        </span>
                      ) : (
                        <>
                          Present this QR &amp; a <strong>valid ID</strong> at entrance
                        </>
                      )}
                    </p>
                  </div>
                )}
              </div>

              {/* Front Card Bottom Footer */}
              <div className="bg-[#f2faff] border-t-2 border-[#b6dcf5] px-5 py-3 flex items-center justify-between text-[11px] font-extrabold text-[#0b2a82]">
                <span>Non-refundable · Non-transferable</span>
                  {!kioskMode && (
                    <button
                      type="button"
                      onClick={() => setIsFlipped(true)}
                      className="text-[#0050d5] hover:underline font-black cursor-pointer print:hidden"
                    >
                      Flip Pass ↻
                    </button>
                  )}
              </div>
            </div>

            {/* ═══════════════════ BACK FACE (EVENT + ID RULES) ═══════════════════ */}
            <div
              className="absolute inset-0 w-full h-full rounded-[30px] border-4 border-[#0b2a82] bg-gradient-to-b from-[#fffdf5] to-[#ffffff] overflow-hidden flex flex-col justify-between"
              style={{
                backfaceVisibility: "hidden",
                WebkitBackfaceVisibility: "hidden",
                transform: "rotateY(180deg) translateZ(2px)",
              }}
            >
              {/* Back Glare */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-20 transition-opacity duration-300"
                style={{
                  opacity: tilt.active ? 0.85 : 0.25,
                  background: `radial-gradient(circle at ${100 - tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.45) 0%, rgba(31,122,224,0.12) 32%, transparent 62%)`,
                  mixBlendMode: "overlay",
                }}
              />

              {/* Back Header */}
              <div className="bg-[#ffd23f] border-b-3 border-[#0b2a82] px-6 py-4 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-[#0b2a82]/75">
                    Pass Details &amp; Gate Rules
                  </p>
                  <p className="text-[16px] font-black text-[#0b2a82]">
                    {ticket.attendee.ticketNumber || ticket.attendee.passOrderCode || ticket.orderCode}
                  </p>
                </div>
                <span className="text-2xl">🎄</span>
              </div>

              {/* Back Body */}
              <div className="p-6 flex-1 flex flex-col justify-between gap-4 text-left overflow-y-auto">
                <div className="space-y-3 text-[13px]">
                  <div className="rounded-2xl bg-[#f2faff] border-2 border-[#b6dcf5] p-3.5 space-y-1.5">
                    <p className="text-[10.5px] font-black uppercase tracking-wider text-[#3d5a99]">
                      Event Schedule &amp; Venue
                    </p>
                    <p className="font-black text-[#0b2a82] text-[15px]">{ticket.event.eventTitle}</p>
                    <p className="font-bold text-[#0b2a82]">📅 Saturday, December 19, 2026</p>
                    <p className="font-semibold text-[#3d5a99]">⏰ {ticket.event.eventTime}</p>
                    <p className="font-semibold text-[#3d5a99] leading-snug">📍 {ticket.event.eventVenue}</p>
                    <p className="font-medium text-[#3d5a99] leading-snug pl-5">{ticket.event.eventAddress}</p>
                  </div>

                  <div className="rounded-2xl bg-rose-50 border-2 border-rose-300 p-4 space-y-1.5 text-rose-900">
                    <p className="text-[11px] font-black uppercase tracking-wider text-rose-700">
                      ⚠️ Mandatory Gate Rules
                    </p>
                    <p className="font-extrabold">• Strictly NON-REFUNDABLE</p>
                    <p className="font-extrabold">• Strictly NON-TRANSFERABLE</p>
                    <p className="font-extrabold">• ONE-TIME SCAN ONLY at entrance</p>
                    <p className="font-semibold leading-snug">
                      {ticket.attendee.role === "student" ? (
                        <>
                          • Student pass is valid alongside their accompanying Guardian&apos;s{" "}
                          <strong>valid Photo ID</strong> upon entry.
                        </>
                      ) : (
                        <>
                          • Please present a <strong>valid Photo ID</strong> matching{" "}
                          <strong>{ticket.attendee.fullName}</strong> upon entry.
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center justify-between text-[12px] font-bold text-[#3d5a99] px-1">
                    <span>Order Code:</span>
                    <span className="font-mono text-[#0b2a82]">{ticket.attendee.passOrderCode || ticket.orderCode}</span>
                  </div>
                </div>
              </div>

              {/* Back Footer */}
              <div className="bg-[#0b2a82] px-5 py-3.5 flex items-center justify-between text-white">
                <span className="text-[11px] font-bold text-white/80">Merry Explorers Center</span>
                <button
                  type="button"
                  onClick={() => setIsFlipped(false)}
                  className="text-[12px] font-black text-[#ffd84d] hover:underline cursor-pointer print:hidden"
                >
                  ← Flip to QR Code ↻
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Controls Below 3D Card */}
      {!kioskMode && <div className="flex flex-wrap items-center justify-center gap-2.5 print:hidden">
        <button
          type="button"
          onClick={() => setIsFlipped((f) => !f)}
          className="inline-flex items-center gap-2 rounded-2xl bg-white border-3 border-[#0b2a82] px-4 py-2.5 text-[13px] font-black text-[#0b2a82] shadow-[0_4px_0_#0b2a82] hover:bg-[#fff6cf] active:translate-y-0.5 transition-all cursor-pointer"
        >
          <span>↻</span>
          <span>{isFlipped ? "Show Front QR Pass" : "Flip Card (Policy & Venue)"}</span>
        </button>

        {qrDataUrl && !isVoided && (
          <a
            href={qrDataUrl}
            download={`${ticket.attendee.ticketNumber || ticket.attendee.passOrderCode || ticket.orderCode}-QR.png`}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#ffd23f] border-3 border-[#0b2a82] px-4 py-2.5 text-[13px] font-black text-[#0b2a82] shadow-[0_4px_0_#0b2a82] hover:bg-[#ffe066] active:translate-y-0.5 transition-all"
          >
            <span>⬇️</span>
            <span>Save QR</span>
          </a>
        )}
      </div>}
    </div>
  );
}
