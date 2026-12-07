"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import jsQR from "jsqr";

type ScanResult = {
  verdict: "valid" | "already_checked_in" | "not_verified" | "voided" | "not_found";
  justCheckedIn?: boolean;
  message: string;
  orderId?: string;
  orderCode?: string;
  status?: string;
  isComplimentary?: boolean;
  pricingTier?: string;
  unitPrice?: number;
  matchedChildName?: string | null;
  matchedParentName?: string | null;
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
  const resultTimerRef = useRef<number | null>(null);
  const busyRef = useRef(false);
  const hasResultRef = useRef(false);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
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

  useEffect(() => {
    hasResultRef.current = Boolean(result);
    if (resultTimerRef.current) {
      window.clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
    if (result?.justCheckedIn) {
      resultTimerRef.current = window.setTimeout(() => {
        setResult((current) => current?.justCheckedIn ? null : current);
        resultTimerRef.current = null;
      }, 3000);
    }
    return () => {
      if (resultTimerRef.current) {
        window.clearTimeout(resultTimerRef.current);
        resultTimerRef.current = null;
      }
    };
  }, [result]);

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
          const nowMs = Date.now();
          const isRecentSame =
            lastScanRef.current.code === decodedValue && nowMs - lastScanRef.current.at < 3000;
          if (!isRecentSame) {
            lastScanRef.current = { code: decodedValue, at: nowMs };
            await verifyCode(decodedValue, autoCheckIn ? "checkin" : "lookup");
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs">
      <div className="w-full max-w-xl max-h-[94vh] rounded-3xl bg-white shadow-2xl border border-[#dbe6f6] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#002f76] to-[#0050d5] text-white flex items-center justify-between gap-3">
          <div>
            <p className="text-[10.5px] font-extrabold uppercase tracking-widest text-[#ffd84d]">
              Christmas Party Entrance Gate
            </p>
            <h3 className="text-[18px] font-black">📷 Scan Guest QR Ticket</h3>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center font-bold cursor-pointer"
            aria-label="Close scanner"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Controls Strip: Camera Switcher & Auto-Check-In */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex items-center gap-2 flex-wrap">
              {cameras.length > 1 ? (
                <select
                  value={selectedDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  className="rounded-xl border border-[#cbd5e1] bg-[#f8faff] px-3 py-1.5 font-bold text-[#002f76] max-w-[200px]"
                >
                  <option value="">Default Camera ({facingMode === "environment" ? "Back" : "Front"})</option>
                  {cameras.map((cam, idx) => (
                    <option key={cam.deviceId || idx} value={cam.deviceId}>
                      {cam.label || `Camera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDeviceId("");
                    setFacingMode((m) => (m === "environment" ? "user" : "environment"));
                  }}
                  className="rounded-xl border border-[#cbd5e1] bg-[#f8faff] hover:bg-[#eef4ff] px-3 py-1.5 font-bold text-[#002f76] cursor-pointer"
                >
                  🔄 Flip Camera ({facingMode === "environment" ? "Back" : "Front"})
                </button>
              )}

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-xl border border-[#cbd5e1] bg-white hover:bg-slate-50 px-3 py-1.5 font-bold text-[#475569] cursor-pointer"
              >
                🖼️ Scan Screenshot
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleImageUpload}
              />
            </div>

            <label className="inline-flex items-center gap-2 font-bold text-[#002f76] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoCheckIn}
                onChange={(e) => setAutoCheckIn(e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              <span>⚡ Auto check-in on first scan</span>
            </label>
          </div>

          {/* Live Camera Viewfinder */}
          <div className="relative rounded-2xl overflow-hidden bg-slate-900 border-2 border-[#002f76] aspect-[4/3] sm:aspect-video flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover"
            />
            <canvas ref={canvasRef} className="hidden" />

            {/* Scanning Reticle Frame */}
            {cameraReady && !cameraError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-48 h-48 sm:w-56 sm:h-56 rounded-2xl border-3 border-[#ffd84d] shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-white bg-slate-900/95 space-y-2">
                <span className="text-3xl">📷</span>
                <p className="text-[13px] font-bold max-w-sm leading-relaxed text-amber-200">{cameraError}</p>
              </div>
            )}

            {checking && (
              <div className="absolute bottom-3 inset-x-0 flex justify-center">
                <span className="rounded-full bg-[#002f76] text-white px-4 py-1 text-[12px] font-black shadow-lg">
                  Checking Ticket…
                </span>
              </div>
            )}

            {result?.justCheckedIn && result.attendee && (
              <div role="status" aria-live="assertive" className="absolute inset-0 z-20 flex items-center justify-center bg-emerald-950/90 p-4">
                <div className="relative w-full max-w-sm rounded-3xl border-2 border-emerald-300 bg-white p-6 text-center shadow-2xl">
                  <button
                    type="button"
                    aria-label="Dismiss check-in confirmation"
                    onClick={() => setResult(null)}
                    className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-lg font-bold text-slate-600 hover:bg-slate-200"
                  >
                    ×
                  </button>
                  <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-3xl text-emerald-700">✓</div>
                  <p className="text-[11px] font-black uppercase tracking-[0.18em] text-emerald-700">Checked In</p>
                  <h2 className="mt-1 text-2xl font-black leading-tight text-[#002f76]">{result.attendee.fullName}</h2>
                  {result.attendee.ticketNumber && (
                    <p className="mt-2 inline-flex rounded-lg bg-[#0033A0] px-3 py-1 font-mono text-sm font-black text-[#ffd84d]">
                      {result.attendee.ticketNumber}
                    </p>
                  )}
                  <p className="mt-3 text-xs font-semibold text-slate-500">Ready for the next guest in 3 seconds</p>
                </div>
              </div>
            )}
          </div>

          {/* Scan Result Card */}
          {result && !result.justCheckedIn && (
            <div
              className={`rounded-2xl border-3 p-4 space-y-3 ${
                result.verdict === "valid"
                  ? "bg-emerald-50 border-emerald-500"
                  : result.verdict === "already_checked_in"
                  ? "bg-rose-50 border-rose-500"
                  : "bg-rose-50 border-rose-400"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p
                    className={`text-[11px] font-black uppercase tracking-wider ${
                      result.verdict === "valid"
                        ? "text-emerald-700"
                        : "text-rose-700"
                    }`}
                  >
                    {result.verdict === "valid"
                      ? result.justCheckedIn
                        ? "🎉 CHECKED IN — VERIFY ID"
                        : "✅ VALID PASS — CHECK ID"
                      : result.verdict === "already_checked_in"
                      ? "🚫 ALREADY SCANNED — ENTRY USED"
                      : result.verdict === "voided"
                      ? "🚫 VOIDED / REJECTED PASS"
                      : result.verdict === "not_verified"
                      ? "⏳ PAYMENT NOT YET VERIFIED"
                      : "❌ INVALID / NOT FOUND"}
                  </p>
                  {result.attendee && (
                    <h4 className="text-[22px] font-black text-[#002f76] leading-tight mt-0.5">
                      {result.attendee.fullName}
                    </h4>
                  )}
                </div>

                {result.attendee?.ticketNumber && (
                  <span className="font-mono text-[13px] font-black bg-[#0033A0] text-[#ffd84d] px-3 py-1 rounded-xl shrink-0">
                    {result.attendee.ticketNumber}
                  </span>
                )}
              </div>

              <p className="text-[13px] font-bold text-[#334155]">{result.message}</p>

              {result.attendee && (
                <div className="flex flex-wrap gap-2 text-[11.5px] font-bold text-[#475569]">
                  {result.orderCode && <span>Order: {result.orderCode}</span>}
                  {result.pricingTier && (
                    <span>
                      ·{" "}
                      {result.pricingTier === "adventure3_free" || result.pricingTier === "complimentary" || result.isComplimentary
                        ? result.attendee?.role === "student"
                          ? "🎓 Student Pass · Complimentary (₱0)"
                          : result.attendee?.role === "guardian"
                          ? "👨‍👩‍👧 Guardian Pass · Complimentary (₱0)"
                          : "🎁 Complimentary Pass (₱0)"
                        : result.pricingTier === "adventure3"
                        ? `Adventure 3 Family (₱${result.unitPrice})`
                        : `Regular Guest (₱${result.unitPrice})`}
                    </span>
                  )}
                  {result.matchedChildName && <span>· Student: {result.matchedChildName}</span>}
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                {result.verdict === "valid" && !result.attendee?.checkedIn && result.attendee?.ticketToken && (
                  <button
                    type="button"
                    disabled={checking}
                    onClick={() => verifyCode(result.attendee!.ticketToken!, "checkin")}
                    className="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 px-4 text-[13.5px] font-black shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    ✅ ID Matches — Confirm Check-In
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    lastScanRef.current = { code: "", at: 0 };
                  }}
                  className="flex-1 rounded-xl border-2 border-[#002f76] bg-[#002f76] hover:bg-[#003ea8] text-white px-4 py-2.5 text-[13px] font-black cursor-pointer"
                >
                  📷 Scan Next Ticket
                </button>
              </div>
            </div>
          )}

          {/* Manual Fallback Code Lookup */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              verifyCode(manualCode, autoCheckIn ? "checkin" : "lookup");
            }}
            className="flex gap-2 pt-1 border-t border-[#edf2f7]"
          >
            <input
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Or type Ticket # (e.g. MX-XMAS-01) or paste ticket URL"
              className="flex-1 rounded-xl border border-[#cbd5e1] bg-[#f8faff] px-3.5 py-2 text-[13px] font-semibold text-[#002f76] outline-none focus:border-[#0050d5]"
            />
            <button
              type="submit"
              disabled={checking || !manualCode.trim()}
              className="rounded-xl bg-[#002f76] hover:bg-[#003ea8] text-white px-4 py-2 text-[12.5px] font-bold cursor-pointer disabled:opacity-50"
            >
              Check
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
