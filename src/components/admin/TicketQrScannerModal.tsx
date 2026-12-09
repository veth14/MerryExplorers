"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import jsQR from "jsqr";
import NextImage from "next/image";
import { InteractiveTicketBackground } from "@/components/christmas-party/InteractiveTicketBackground";
import { VirtualTicket3D, type VirtualTicketData } from "@/components/christmas-party/VirtualTicket3D";

type ScanResult = {
  verdict: "valid" | "already_checked_in" | "not_verified" | "voided" | "not_found";
  justCheckedIn?: boolean;
  message: string;
  orderId?: string;
  orderCode?: string;
  status?: string;
  isComplimentary?: boolean;
  complimentarySource?: string | null;
  pricingTier?: string;
  unitPrice?: number;
  matchedChildName?: string | null;
  matchedParentName?: string | null;
  reviewNote?: string | null;
  attendee?: {
    id: string;
    fullName: string;
    role?: "student" | "guardian" | "adult_guest" | null;
    ticketNumber: string | null;
    ticketToken?: string | null;
    checkedIn: boolean;
    checkedInAt?: string | null;
    checkedInBy?: string | null;
  };
};

function playScanBeep(positive: boolean) {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(positive ? 880 : 320, ctx.currentTime);
    if (positive) {
      osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.08);
    }
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.23);
  } catch {
    // Audio feedback is best-effort only
  }
}

export function TicketQrScannerModal({
  onClose,
  getIdToken,
  actorName,
  onCheckedIn,
}: {
  onClose: () => void;
  getIdToken: () => Promise<string>;
  actorName: string;
  onCheckedIn: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const busyRef = useRef(false);
  const hasResultRef = useRef(false);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const blockedScanCodeRef = useRef("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraError, setCameraError] = useState("");
  const [cameraReady, setCameraReady] = useState(false);

  const [autoCheckIn, setAutoCheckIn] = useState(true);
  const [manualCode, setManualCode] = useState("");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [scannedTicket, setScannedTicket] = useState<VirtualTicketData | null>(null);
  const [scannedTicketLoading, setScannedTicketLoading] = useState(false);
  const [nextScanSeconds, setNextScanSeconds] = useState<number | null>(null);

  useEffect(() => {
    hasResultRef.current = Boolean(result);
  }, [result]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const stopCamera = useCallback(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const verifyCode = useCallback(
    async (rawCode: string, action: "lookup" | "checkin") => {
      const cleaned = rawCode.trim();
      if (!cleaned || busyRef.current) return;
      busyRef.current = true;
      setChecking(true);
      setScannedTicket(null);
      setScannedTicketLoading(false);

      try {
        const token = await getIdToken();
        const res = await fetch("/api/christmas-passes/scan", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            code: cleaned,
            action,
            actorName,
          }),
        });
        const json = (await res.json()) as ScanResult & { error?: string; success?: boolean };
        if (!res.ok) {
          setResult({
            verdict: "not_found",
            message: json.error || "Unable to verify ticket code.",
          });
          playScanBeep(false);
          return;
        }
        setResult(json);
        const ticketToken = json.attendee?.ticketToken;
        if (ticketToken) {
          setScannedTicketLoading(true);
          try {
            const ticketResponse = await fetch(`/api/christmas-passes/ticket/${encodeURIComponent(ticketToken)}`, { cache: "no-store" });
            const ticketPayload = await ticketResponse.json();
            if (ticketResponse.ok && ticketPayload.success && ticketPayload.ticket) {
              setScannedTicket(ticketPayload.ticket as VirtualTicketData);
            }
          } catch {
            // The scan result remains usable if the public ticket preview cannot load.
          } finally {
            setScannedTicketLoading(false);
          }
        }
        const positive = json.verdict === "valid";
        playScanBeep(positive);
        if (typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate(positive ? 80 : [60, 40, 60]);
        }
        if (json.justCheckedIn) {
          onCheckedIn();
        }
      } catch {
        setResult({
          verdict: "not_found",
          message: "Network error while checking QR code.",
        });
        playScanBeep(false);
      } finally {
        busyRef.current = false;
        setChecking(false);
      }
    },
    [actorName, getIdToken, onCheckedIn]
  );

  // Start / restart camera when device or facingMode changes
  useEffect(() => {
    let cancelled = false;

    async function initCamera() {
      stopCamera();
      setCameraError("");

      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          "Camera is not available in this browser context. Use HTTPS/localhost or type a Ticket # / upload a QR photo below."
        );
        return;
      }

      try {
        const videoConstraint: MediaTrackConstraints = selectedDeviceId
          ? { deviceId: { exact: selectedDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
          setCameraReady(true);
        }

        // Populate camera dropdown cleanly after permission is granted
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (!cancelled) {
          const videoDevices = devices.filter((d) => d.kind === "videoinput");
          setCameras(videoDevices);
        }
      } catch (err: any) {
        if (!cancelled) {
          const msg =
            err?.name === "NotAllowedError"
              ? "Camera permission denied. Allow camera access in your browser settings or type the Ticket # below."
              : "Could not start camera. Ensure no other app is using it or type the Ticket # below.";
          setCameraError(msg);
        }
      }
    }

    initCamera();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [selectedDeviceId, facingMode, stopCamera]);

  // Continuous QR scanning loop (native BarcodeDetector with jsQR fallback for Safari/Desktop/Mobile)
  useEffect(() => {
    if (!cameraReady) return;
    let active = true;

    const DetectorClass =
      typeof window !== "undefined" && "BarcodeDetector" in window
        ? (window as any).BarcodeDetector
        : null;
    let detector: any = null;
    if (DetectorClass) {
      try {
        detector = new DetectorClass({ formats: ["qr_code"] });
      } catch {
        detector = null;
      }
    }

    async function scanFrame() {
      if (!active) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 && !busyRef.current && !hasResultRef.current) {
        let decodedValue = "";

        if (detector) {
          try {
            const barcodes = await detector.detect(video);
            if (barcodes?.[0]?.rawValue) {
              decodedValue = String(barcodes[0].rawValue);
            }
          } catch {
            detector = null; // Fallback seamlessly to jsQR
          }
        }

        if (!decodedValue && canvas) {
          const targetW = Math.min(720, video.videoWidth);
          const scale = targetW / video.videoWidth;
          const targetH = Math.round(video.videoHeight * scale);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, targetW, targetH);
            const img = ctx.getImageData(0, 0, targetW, targetH);
            const qr = jsQR(img.data, targetW, targetH, { inversionAttempts: "attemptBoth" });
            if (qr?.data) decodedValue = qr.data;
          }
        }

        if (decodedValue) {
          if (blockedScanCodeRef.current !== decodedValue) {
            if (blockedScanCodeRef.current) blockedScanCodeRef.current = "";
            const nowMs = Date.now();
            const isRecentSame =
              lastScanRef.current.code === decodedValue && nowMs - lastScanRef.current.at < 3000;
            if (!isRecentSame) {
              lastScanRef.current = { code: decodedValue, at: nowMs };
              await verifyCode(decodedValue, autoCheckIn ? "checkin" : "lookup");
            }
          }
        }
      }

      if (active) {
        timerRef.current = window.setTimeout(scanFrame, 150);
      }
    }

    timerRef.current = window.setTimeout(scanFrame, 200);
    return () => {
      active = false;
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [cameraReady, autoCheckIn, verifyCode]);

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const canvas = document.createElement("canvas");
      const maxDim = 1000;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const qr = jsQR(data.data, canvas.width, canvas.height, { inversionAttempts: "attemptBoth" });
      if (!qr?.data) {
        setResult({
          verdict: "not_found",
          message: "No QR code found in that image. Try cropping closer or type the Ticket #.",
        });
        playScanBeep(false);
        return;
      }
      await verifyCode(qr.data, autoCheckIn ? "checkin" : "lookup");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const scanNextTicket = useCallback(() => {
    if (lastScanRef.current.code) blockedScanCodeRef.current = lastScanRef.current.code;
    setResult(null);
    setScannedTicket(null);
    setScannedTicketLoading(false);
    setNextScanSeconds(null);
  }, []);

  useEffect(() => {
    if (!scannedTicket || !result?.justCheckedIn) {
      setNextScanSeconds(null);
      return;
    }

    let secondsLeft = 5;
    setNextScanSeconds(secondsLeft);
    const timer = window.setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft <= 0) {
        window.clearInterval(timer);
        scanNextTicket();
      } else {
        setNextScanSeconds(secondsLeft);
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [result?.justCheckedIn, scannedTicket, scanNextTicket]);

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="ticket-scanner-title" className="fixed inset-0 z-[100] flex flex-col overflow-hidden bg-[#071b57] text-slate-900">
      <InteractiveTicketBackground />
      <header className="relative z-10 flex shrink-0 items-center justify-between gap-4 border-b-4 border-[#ffd84d] bg-gradient-to-br from-[#002f76] via-[#0044b4] to-[#1f7ae0] px-4 py-3.5 text-white shadow-lg sm:px-7">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border-2 border-[#ffd84d] bg-white p-1 sm:h-16 sm:w-16">
            <NextImage src="/LOGO-noBG.png" alt="Merry Explorers" fill sizes="64px" className="object-contain p-0.5" />
          </div>
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-white/80 bg-[#ffd23f] px-3 py-0.5 text-[9px] font-black uppercase tracking-[0.15em] text-[#002f76]">🎄 Official Event Ticket</span>
            <h1 id="ticket-scanner-title" className="mt-1 truncate font-fredoka text-xl font-bold text-white drop-shadow-[0_2px_0_rgba(4,16,56,0.65)] sm:text-2xl">Merry Explorers Christmas Party</h1>
            <p className="mt-0.5 text-xs font-semibold text-sky-100">Welcome! Show your QR ticket for entry.</p>
          </div>
        </div>
        <span className="shrink-0 rounded-xl border-2 border-white bg-[#ffd84d] px-3 py-1.5 text-center text-[#002f76] shadow-sm"><span className="block text-[9px] font-black uppercase leading-none">Dec</span><span className="mt-0.5 block text-lg font-black leading-none">19</span></span>
      </header>

      <main className="relative z-10 grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 sm:gap-5 sm:p-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(360px,0.9fr)] lg:overflow-hidden">
        <section className="flex min-h-[390px] flex-col rounded-[28px] border-4 border-[#0b2a82] bg-white p-4 shadow-[0_0_0_4px_#fff,0_10px_0_4px_rgba(11,42,130,0.22)] sm:min-h-[430px] sm:p-5 lg:min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-fredoka text-base font-bold text-[#0b2a82] sm:text-lg">Scan your ticket</h2>
              <p className="mt-0.5 text-xs text-slate-500">Hold the QR code steady in front of the camera.</p>
            </div>
          </div>

          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />

          <div className="relative mx-auto mt-4 aspect-video w-full max-w-[760px] flex-none overflow-hidden rounded-[24px] border-4 border-[#0b2a82] bg-slate-950 lg:my-auto">
            <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" />
            <canvas ref={canvasRef} className="hidden" />
            {cameraReady && !cameraError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-48 w-48 rounded-2xl border-4 border-[#ffd84d] shadow-[0_0_0_9999px_rgba(0,0,0,0.34)] sm:h-56 sm:w-56" />
              </div>
            )}
            {!cameraReady && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950 p-6 text-center text-white">
                <span className="text-4xl">📷</span>
                <p className="mt-3 text-sm font-black">Starting camera…</p>
                <p className="mt-1 text-xs text-slate-300">Camera preview will appear here.</p>
              </div>
            )}
            {cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center space-y-2 bg-slate-950 p-6 text-center text-white">
                <span className="text-4xl">📷</span>
                <p className="max-w-lg text-sm font-bold leading-relaxed text-amber-200">{cameraError}</p>
              </div>
            )}
            {checking && (
              <div className="absolute bottom-4 inset-x-0 flex justify-center">
                <span className="rounded-full border-2 border-white bg-[#002f76] px-5 py-2 text-sm font-black text-[#ffd84d] shadow-lg">Checking ticket…</span>
              </div>
            )}
            {result && <div className="absolute left-4 top-4 rounded-full border-2 border-white bg-[#ffd23f] px-3 py-1.5 text-xs font-black text-[#002f76] shadow">Scan complete · see ticket details →</div>}
          </div>
        </section>

        <aside className="flex min-h-[390px] flex-col overflow-y-auto rounded-[28px] border-4 border-[#0b2a82] bg-white p-5 shadow-[0_0_0_4px_#fff,0_10px_0_4px_rgba(11,42,130,0.22)] sm:min-h-[430px] sm:p-6 lg:min-h-0">
          {scannedTicket ? (
            <div className="flex min-h-full flex-col items-center">
              <p className="mb-3 text-center font-fredoka text-lg font-bold text-[#0b2a82]">Your scanned ticket</p>
              <VirtualTicket3D ticket={scannedTicket} animateOnArrival={Boolean(result?.justCheckedIn)} kioskMode />
              <div className="mt-4 flex w-full max-w-[430px] flex-col gap-2 pb-2">
                {result?.verdict === "valid" && !scannedTicket.attendee.checkedIn && scannedTicket.attendee.ticketToken && (
                  <button type="button" disabled={checking} onClick={() => verifyCode(scannedTicket.attendee.ticketToken, "checkin")} className="w-full rounded-2xl border-2 border-emerald-800 bg-emerald-500 px-4 py-3 text-sm font-black text-white shadow-[0_4px_0_#065f46] hover:bg-emerald-600 disabled:opacity-50">
                    ✓ Confirm check-in
                  </button>
                )}
                {nextScanSeconds !== null && (
                  <p className="rounded-xl bg-[#f2faff] px-4 py-2.5 text-center text-sm font-bold text-[#0b2a82]" aria-live="polite">
                    Ready for the next guest in {nextScanSeconds}…
                  </p>
                )}
              </div>
            </div>
          ) : scannedTicketLoading && result ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center text-center">
              <div className="h-12 w-12 animate-spin rounded-full border-4 border-[#b6dcf5] border-t-[#0b2a82]" />
              <h2 className="mt-5 font-fredoka text-2xl font-bold text-[#0b2a82]">Preparing your ticket…</h2>
              <p className="mt-2 text-sm text-[#3d5a99]">We’re bringing up your scanned pass.</p>
            </div>
          ) : !result ? (
            <div className="flex h-full min-h-[350px] flex-col justify-center px-1 sm:px-3">
              <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-2xl border-2 border-[#b6dcf5] bg-[#f2faff] text-4xl" aria-hidden="true">🎟️</div>
              <p className="mt-5 text-center text-[10px] font-black uppercase tracking-[0.17em] text-[#0033A0]">Official Event Ticket</p>
              <h2 className="mt-2 text-center font-fredoka text-2xl font-bold leading-tight text-[#0b2a82] sm:text-3xl">Have your ticket ready</h2>
              <p className="mx-auto mt-3 max-w-md text-center text-sm leading-6 text-[#3d5a99]">Hold your QR code in front of the camera. We’ll confirm your entry as soon as it scans.</p>
              <div className="mx-auto mt-6 flex items-center gap-3 rounded-2xl border-2 border-[#b6dcf5] bg-[#f2faff] px-4 py-3 text-sm font-semibold text-[#0b2a82]">
                <span className="text-xl" aria-hidden="true">❄️</span>
                <span>Can’t find your ticket? Please ask our welcome team.</span>
              </div>
            </div>
          ) : (
                    <div className="flex min-h-full flex-col">
              <div className={`rounded-[22px] border-3 p-5 ${result.verdict === "valid" ? "border-emerald-700 bg-emerald-50" : "border-red-500 bg-red-50"}`}>
                <p className={`text-[10px] font-black uppercase tracking-[0.16em] ${result.verdict === "valid" ? "text-emerald-800" : "text-red-700"}`}>
                  {result.verdict === "valid"
                    ? result.justCheckedIn ? "You’re checked in" : "Ticket confirmed"
                    : result.verdict === "already_checked_in" ? "This ticket was already used"
                    : result.verdict === "voided" ? "Please see the welcome team"
                    : result.verdict === "not_verified" ? "Please see the welcome team"
                    : "We couldn’t find that ticket"}
                </p>
                <h2 className="mt-2 break-words font-fredoka text-3xl font-bold leading-tight text-[#0b2a82]">{result.attendee?.fullName || "Let’s get you sorted"}</h2>
                <p className="mt-2 text-sm font-semibold leading-relaxed text-[#3d5a99]">
                  {result.verdict === "valid" && result.justCheckedIn
                    ? "Welcome! You’re all set. Enjoy the party."
                    : result.verdict === "valid"
                    ? "Your ticket is ready. Please wait for the host to confirm your entry."
                    : result.message}
                </p>
              </div>

              {result.attendee && <div className="mt-5 space-y-2.5">
                {[
                  ["Ticket number", result.attendee?.ticketNumber || "—"],
                  ["Pass type", result.isComplimentary ? "Complimentary pass" : result.pricingTier === "adventure3" ? "Adventure 3 family pass" : "Guest pass"],
                  ["Entry", result.attendee?.checkedIn ? "Checked in" : result.verdict === "valid" ? "Ready to enter" : "Please ask the welcome team"],
                ].map(([label, value]) => (
                  <div key={label} className="flex items-center justify-between gap-4 rounded-xl border-2 border-[#cfe6f9] bg-[#f8fbff] px-4 py-3">
                    <span className="text-xs font-bold text-[#3d5a99]">{label}</span>
                    <span className="break-words text-right text-sm font-black text-[#0b2a82]">{value}</span>
                  </div>
                ))}
              </div>}

              <div className="mt-auto flex flex-col gap-2 pt-5">
                {result.verdict === "valid" && !result.attendee?.checkedIn && !result.justCheckedIn && result.attendee?.ticketToken && (
                  <button type="button" disabled={checking} onClick={() => verifyCode(result.attendee!.ticketToken!, "checkin")} className="w-full rounded-2xl border-2 border-emerald-800 bg-emerald-500 px-4 py-3 text-sm font-black text-white shadow-[0_4px_0_#065f46] hover:bg-emerald-600 disabled:opacity-50">
                    ✓ Confirm check-in
                  </button>
                )}
                <button type="button" onClick={scanNextTicket} className="w-full rounded-2xl border-3 border-[#0b2a82] bg-[#ffd23f] px-4 py-3 text-sm font-black text-[#0b2a82] shadow-[0_4px_0_#0b2a82] transition-all hover:bg-[#ffe066] active:translate-y-0.5">
                  Scan next ticket
                </button>
              </div>
            </div>
          )}
        </aside>
      </main>

      <footer className="relative z-10 shrink-0 border-t border-white/15 bg-[#071b57]/90 px-4 py-2.5 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-sky-100">Need a hand? Our welcome team is happy to help.</p>
          <details className="group relative">
            <summary className="cursor-pointer list-none rounded-lg px-3 py-2 text-xs font-bold text-sky-100 hover:bg-white/10 hover:text-[#ffd84d]">Staff controls</summary>
            <div className="absolute bottom-full right-0 z-20 w-[min(92vw,1050px)] rounded-t-2xl border-2 border-[#0b2a82] bg-white p-4 shadow-[0_-8px_24px_rgba(15,23,42,0.3)]">
              <div className="mx-auto grid max-w-6xl gap-3 md:grid-cols-[auto_auto_minmax(300px,1fr)] md:items-center">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-[#0b2a82]">
                  <input type="checkbox" checked={autoCheckIn} onChange={(e) => setAutoCheckIn(e.target.checked)} className="h-4 w-4 accent-[#0033A0]" />
                  Check in automatically
                </label>
                {cameras.length > 1 ? (
                  <select value={selectedDeviceId} onChange={(e) => setSelectedDeviceId(e.target.value)} className="rounded-lg border-2 border-[#b6dcf5] bg-[#f2faff] px-3 py-2 text-xs font-bold text-[#0b2a82]" aria-label="Choose camera">
                    <option value="">Default camera ({facingMode === "environment" ? "back" : "front"})</option>
                    {cameras.map((cam, idx) => <option key={cam.deviceId || idx} value={cam.deviceId}>{cam.label || `Camera ${idx + 1}`}</option>)}
                  </select>
                ) : (
                  <button type="button" onClick={() => { setSelectedDeviceId(""); setFacingMode((m) => m === "environment" ? "user" : "environment"); }} className="rounded-lg border-2 border-[#b6dcf5] px-3 py-2 text-xs font-bold text-[#0b2a82] hover:bg-[#f2faff]">
                    Flip camera
                  </button>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => fileInputRef.current?.click()} className="rounded-lg border-2 border-[#b6dcf5] px-3 py-2 text-xs font-bold text-[#0b2a82] hover:bg-[#f2faff]">Scan a ticket screenshot</button>
                  <form onSubmit={(e) => { e.preventDefault(); verifyCode(manualCode, autoCheckIn ? "checkin" : "lookup"); }} className="flex min-w-[280px] flex-1 gap-2">
                    <input type="text" value={manualCode} onChange={(e) => setManualCode(e.target.value)} placeholder="Ticket number or ticket URL" aria-label="Ticket number or ticket URL" className="min-w-0 flex-1 rounded-lg border-2 border-[#b6dcf5] bg-[#f2faff] px-3 py-2 text-xs font-bold text-[#0b2a82] outline-none focus:border-[#0b2a82]" />
                    <button type="submit" disabled={checking || !manualCode.trim()} className="rounded-xl border-2 border-[#0b2a82] bg-[#ffd23f] px-4 py-2 text-xs font-black text-[#0b2a82] disabled:opacity-50">{checking ? "Checking…" : "Check"}</button>
                  </form>
                  <button type="button" onClick={() => { stopCamera(); onClose(); }} className="rounded-lg px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50">Exit scanner</button>
                </div>
              </div>
            </div>
          </details>
        </div>
      </footer>
    </div>
  );
}
