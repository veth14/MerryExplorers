"use client";

import { useEffect, useRef } from "react";

type ParticleKind = "snow" | "star" | "bokeh" | "burst";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  phaseSpeed: number;
  color: string;
  kind: ParticleKind;
  life?: number;
  maxLife?: number;
  depth: number;
}

const FESTIVE_COLORS = ["#ffffff", "#ffd23f", "#67e8f9", "#fde68a", "#5eead4", "#fda4af"];

const STRING_BULBS = [
  { x: 6, y: 12, color: "#ffd23f", delay: "0s" },
  { x: 14, y: 20, color: "#67e8f9", delay: "0.4s" },
  { x: 22, y: 24, color: "#fb7185", delay: "0.8s" },
  { x: 31, y: 21, color: "#34d399", delay: "1.2s" },
  { x: 40, y: 14, color: "#ffd23f", delay: "0.3s" },
  { x: 50, y: 10, color: "#67e8f9", delay: "0.9s" },
  { x: 60, y: 14, color: "#fb7185", delay: "1.5s" },
  { x: 69, y: 21, color: "#ffd23f", delay: "0.2s" },
  { x: 78, y: 24, color: "#34d399", delay: "1.1s" },
  { x: 86, y: 19, color: "#67e8f9", delay: "0.6s" },
  { x: 94, y: 12, color: "#ffd23f", delay: "1.4s" },
];

export function InteractiveTicketBackground() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const targetPointer = { x: width * 0.5, y: height * 0.38, active: false };
    const smoothPointer = { x: width * 0.5, y: height * 0.38 };

    const count = width < 640 ? 55 : 92;
    const particles: Particle[] = [];

    function spawnAmbientParticle(randomY = true): Particle {
      const r = Math.random();
      const kind: ParticleKind = r < 0.45 ? "snow" : r < 0.78 ? "star" : "bokeh";
      const depth = 0.4 + Math.random() * 0.9;
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -16,
        vx: (Math.random() - 0.5) * 0.32 * depth,
        vy: (kind === "bokeh" ? 0.16 : 0.36 + Math.random() * 0.45) * depth,
        size:
          kind === "bokeh"
            ? 8 + Math.random() * 14
            : kind === "star"
            ? 2.2 + Math.random() * 3.4
            : 1.8 + Math.random() * 2.8,
        alpha: kind === "bokeh" ? 0.08 + Math.random() * 0.14 : 0.45 + Math.random() * 0.5,
        phase: Math.random() * Math.PI * 2,
        phaseSpeed: 0.015 + Math.random() * 0.035,
        color:
          kind === "snow"
            ? "#ffffff"
            : FESTIVE_COLORS[Math.floor(Math.random() * FESTIVE_COLORS.length)],
        kind,
        depth,
      };
    }

    for (let i = 0; i < count; i++) {
      particles.push(spawnAmbientParticle(true));
    }

    function spawnBurst(bx: number, by: number, amount = 14) {
      if (prefersReduced) return;
      for (let i = 0; i < amount; i++) {
        const angle = (Math.PI * 2 * i) / amount + (Math.random() - 0.5) * 0.45;
        const speed = 1.6 + Math.random() * 3.8;
        particles.push({
          x: bx,
          y: by,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.9,
          size: 2.5 + Math.random() * 3.6,
          alpha: 0.95,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 0.12,
          color: FESTIVE_COLORS[Math.floor(Math.random() * FESTIVE_COLORS.length)],
          kind: "burst",
          life: 0,
          maxLife: 38 + Math.floor(Math.random() * 24),
          depth: 1,
        });
      }
      // Keep array bounded
      if (particles.length > count + 120) {
        particles.splice(count, particles.length - (count + 120));
      }
    }

    let lastTrailAt = 0;
    const onPointerMove = (e: PointerEvent) => {
      targetPointer.x = e.clientX;
      targetPointer.y = e.clientY;
      targetPointer.active = true;
      const now = performance.now();
      if (!prefersReduced && now - lastTrailAt > 70) {
        lastTrailAt = now;
        particles.push({
          x: e.clientX + (Math.random() - 0.5) * 14,
          y: e.clientY + (Math.random() - 0.5) * 14,
          vx: (Math.random() - 0.5) * 0.9,
          vy: -0.4 - Math.random() * 0.7,
          size: 2 + Math.random() * 2.5,
          alpha: 0.8,
          phase: 0,
          phaseSpeed: 0.08,
          color: Math.random() > 0.45 ? "#ffd23f" : "#67e8f9",
          kind: "burst",
          life: 0,
          maxLife: 24,
          depth: 1,
        });
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      targetPointer.x = e.clientX;
      targetPointer.y = e.clientY;
      targetPointer.active = true;
      spawnBurst(e.clientX, e.clientY, 15);
    };

    const onPointerLeave = () => {
      targetPointer.active = false;
    };

    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave);

    let rafId = 0;
    let time = 0;

    function drawFourPointStar(x: number, y: number, radius: number, color: string, alpha: number) {
      ctx!.save();
      ctx!.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx!.fillStyle = color;
      ctx!.beginPath();
      ctx!.moveTo(x, y - radius * 1.9);
      ctx!.quadraticCurveTo(x + radius * 0.25, y - radius * 0.25, x + radius * 1.9, y);
      ctx!.quadraticCurveTo(x + radius * 0.25, y + radius * 0.25, x, y + radius * 1.9);
      ctx!.quadraticCurveTo(x - radius * 0.25, y + radius * 0.25, x - radius * 1.9, y);
      ctx!.quadraticCurveTo(x - radius * 0.25, y - radius * 0.25, x, y - radius * 1.9);
      ctx!.closePath();
      ctx!.fill();
      ctx!.restore();
    }

    function tick() {
      time += 0.016;
      ctx!.clearRect(0, 0, width, height);

      // Gentle ambient figure-8 drift when cursor/finger isn't actively moving
      const idleTargetX = width * (0.5 + Math.sin(time * 0.45) * 0.16);
      const idleTargetY = height * (0.38 + Math.cos(time * 0.35) * 0.1);
      const tx = targetPointer.active ? targetPointer.x : idleTargetX;
      const ty = targetPointer.active ? targetPointer.y : idleTargetY;

      smoothPointer.x += (tx - smoothPointer.x) * 0.08;
      smoothPointer.y += (ty - smoothPointer.y) * 0.08;

      if (root) {
        const nx = (smoothPointer.x / Math.max(1, width) - 0.5) * 2;
        const ny = (smoothPointer.y / Math.max(1, height) - 0.5) * 2;
        root.style.setProperty("--mx", `${Math.round(smoothPointer.x)}px`);
        root.style.setProperty("--my", `${Math.round(smoothPointer.y)}px`);
        root.style.setProperty("--px", nx.toFixed(3));
        root.style.setProperty("--py", ny.toFixed(3));
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.phase += p.phaseSpeed;

        if (p.kind === "burst") {
          p.life = (p.life || 0) + 1;
          p.vy += 0.06; // Gentle festive sparkle gravity
          p.x += p.vx;
          p.y += p.vy;
          const progress = p.life / (p.maxLife || 36);
          if (progress >= 1) {
            particles.splice(i, 1);
            continue;
          }
          drawFourPointStar(p.x, p.y, p.size * (1 - progress * 0.45), p.color, (1 - progress) * p.alpha);
          continue;
        }

        if (!prefersReduced) {
          // Gentle magnetic swirl / parting force around cursor/touch
          const dx = p.x - smoothPointer.x;
          const dy = p.y - smoothPointer.y;
          const distSq = dx * dx + dy * dy;
          const radius = 145;
          if (targetPointer.active && distSq > 4 && distSq < radius * radius) {
            const dist = Math.sqrt(distSq);
            const force = ((radius - dist) / radius) * 0.55 * p.depth;
            p.x += (dx / dist) * force;
            p.y += (dy / dist) * force * 0.7;
          }

          p.x += p.vx + Math.sin(p.phase) * 0.18 * p.depth;
          p.y += p.vy;

          if (p.y > height + 24) {
            Object.assign(p, spawnAmbientParticle(false));
          } else if (p.x < -24) {
            p.x = width + 20;
          } else if (p.x > width + 24) {
            p.x = -20;
          }
        }

        const pulse = 0.68 + 0.32 * Math.sin(p.phase);

        if (p.kind === "bokeh") {
          ctx!.save();
          ctx!.globalAlpha = p.alpha * pulse;
          const grad = ctx!.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size);
          grad.addColorStop(0, p.color);
          grad.addColorStop(1, "transparent");
          ctx!.fillStyle = grad;
          ctx!.beginPath();
          ctx!.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx!.fill();
          ctx!.restore();
        } else if (p.kind === "star") {
          drawFourPointStar(p.x, p.y, p.size, p.color, p.alpha * pulse);
        } else {
          ctx!.save();
          ctx!.globalAlpha = p.alpha * (0.75 + 0.25 * pulse);
          ctx!.fillStyle = p.color;
          ctx!.beginPath();
          ctx!.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx!.fill();
          ctx!.restore();
        }
      }

      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden select-none print:hidden"
      style={
        {
          "--mx": "50%",
          "--my": "38%",
          "--px": "0",
          "--py": "0",
          background:
            "radial-gradient(ellipse at 50% -10%, #1d5ed6 0%, #0b2a82 42%, #071b57 78%, #040f36 100%)",
        } as React.CSSProperties
      }
    >
      {/* Parallax Festive Aurora Ribbons */}
      <div
        className="absolute -top-28 -left-24 w-[62vw] max-w-[680px] aspect-square rounded-full blur-[95px] opacity-45 aurora-drift-a"
        style={{
          background: "radial-gradient(circle, rgba(56, 239, 198, 0.55), rgba(31, 122, 224, 0.1) 65%, transparent 80%)",
          transform: "translate3d(calc(var(--px) * -28px), calc(var(--py) * -22px), 0)",
        }}
      />
      <div
        className="absolute top-[18%] -right-24 w-[58vw] max-w-[640px] aspect-square rounded-full blur-[100px] opacity-40 aurora-drift-b"
        style={{
          background: "radial-gradient(circle, rgba(255, 210, 63, 0.45), rgba(251, 113, 133, 0.16) 55%, transparent 78%)",
          transform: "translate3d(calc(var(--px) * 32px), calc(var(--py) * 24px), 0)",
        }}
      />
      <div
        className="absolute -bottom-32 left-1/2 -translate-x-1/2 w-[90vw] max-w-[920px] h-[340px] rounded-full blur-[90px] opacity-45"
        style={{
          background: "radial-gradient(circle, rgba(92, 200, 255, 0.5), rgba(255, 210, 63, 0.16) 55%, transparent 75%)",
        }}
      />

      {/* Interactive Pointer / Finger Spotlight Halo */}
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          background:
            "radial-gradient(480px circle at var(--mx) var(--my), rgba(103, 232, 249, 0.18), rgba(255, 210, 63, 0.08) 42%, transparent 72%)",
        }}
      />

      {/* Twinkling Top Festive String Lights */}
      <svg
        viewBox="0 0 100 28"
        preserveAspectRatio="none"
        className="absolute top-[74px] md:top-[84px] left-0 w-full h-14 sm:h-16 opacity-90"
      >
        <path
          d="M 0 8 Q 25 28 50 10 T 100 8"
          fill="none"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="0.35"
        />
        {STRING_BULBS.map((bulb, i) => (
          <g key={i} className="festive-bulb" style={{ animationDelay: bulb.delay }}>
            <circle cx={bulb.x} cy={bulb.y} r="1.45" fill={bulb.color} opacity="0.28" />
            <circle cx={bulb.x} cy={bulb.y} r="0.65" fill={bulb.color} />
          </g>
        ))}
      </svg>

      {/* Parallax Floating Ornament Stickers on Stage Margins */}
      <div
        className="hidden sm:block absolute top-[24%] left-[5%] md:left-[9%] opacity-85"
        style={{
          transform: "translate3d(calc(var(--px) * -36px), calc(var(--py) * -28px), 0)",
          transition: "transform 0.2s ease-out",
        }}
      >
        <div className="ornament-sway relative flex flex-col items-center">
          <span className="h-10 w-0.5 bg-gradient-to-b from-transparent to-[#ffd23f]/80" />
          <div className="h-12 w-12 rounded-full border-3 border-white/80 bg-gradient-to-br from-[#fb7185] via-[#e11d48] to-[#9f1239] shadow-[0_0_24px_rgba(251,113,133,0.45)] flex items-center justify-center text-lg">
            🎄
          </div>
        </div>
      </div>

      <div
        className="hidden sm:block absolute top-[20%] right-[5%] md:right-[9%] opacity-90"
        style={{
          transform: "translate3d(calc(var(--px) * 40px), calc(var(--py) * -24px), 0)",
          transition: "transform 0.2s ease-out",
        }}
      >
        <div className="ornament-sway-alt relative flex flex-col items-center">
          <span className="h-12 w-0.5 bg-gradient-to-b from-transparent to-[#67e8f9]/80" />
          <div className="h-11 w-11 rounded-full border-3 border-white/80 bg-gradient-to-br from-[#ffd23f] via-[#f59e0b] to-[#d97706] shadow-[0_0_26px_rgba(255,210,63,0.5)] flex items-center justify-center text-lg">
            ⭐
          </div>
        </div>
      </div>

      <div
        className="hidden md:block absolute bottom-[14%] left-[10%] opacity-75"
        style={{
          transform: "translate3d(calc(var(--px) * -22px), calc(var(--py) * 32px), 0)",
          transition: "transform 0.2s ease-out",
        }}
      >
        <div className="h-10 w-10 rounded-2xl rotate-12 border-2 border-white/60 bg-gradient-to-br from-[#34d399] to-[#059669] shadow-[0_0_22px_rgba(52,211,153,0.4)] flex items-center justify-center text-base">
          🎁
        </div>
      </div>

      <div
        className="hidden md:block absolute bottom-[16%] right-[11%] opacity-75"
        style={{
          transform: "translate3d(calc(var(--px) * 26px), calc(var(--py) * 28px), 0)",
          transition: "transform 0.2s ease-out",
        }}
      >
        <div className="h-10 w-10 rounded-full -rotate-12 border-2 border-white/60 bg-gradient-to-br from-[#67e8f9] to-[#0284c7] shadow-[0_0_22px_rgba(103,232,249,0.45)] flex items-center justify-center text-base">
          ❄️
        </div>
      </div>

      {/* Interactive Snowflakes, Stars, Bokeh & Tap-Burst Canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />

      <style jsx>{`
        @keyframes auroraFloatA {
          0%, 100% {
            border-radius: 48% 52% 62% 38% / 44% 56% 44% 56%;
          }
          50% {
            border-radius: 62% 38% 46% 54% / 58% 42% 58% 42%;
          }
        }
        @keyframes auroraFloatB {
          0%, 100% {
            border-radius: 56% 44% 40% 60% / 52% 38% 62% 48%;
          }
          50% {
            border-radius: 40% 60% 56% 44% / 42% 58% 42% 58%;
          }
        }
        @keyframes bulbPulse {
          0%, 100% {
            opacity: 1;
          }
          50% {
            opacity: 0.42;
          }
        }
        @keyframes ornamentSway {
          0%, 100% {
            transform: rotate(-3deg);
          }
          50% {
            transform: rotate(3.5deg);
          }
        }
        .aurora-drift-a {
          animation: auroraFloatA 14s ease-in-out infinite;
        }
        .aurora-drift-b {
          animation: auroraFloatB 17s ease-in-out infinite;
        }
        .festive-bulb {
          animation: bulbPulse 2.6s ease-in-out infinite;
        }
        .ornament-sway {
          transform-origin: top center;
          animation: ornamentSway 5.5s ease-in-out infinite;
        }
        .ornament-sway-alt {
          transform-origin: top center;
          animation: ornamentSway 6.8s ease-in-out infinite reverse;
        }
        @media (prefers-reduced-motion: reduce) {
          .aurora-drift-a,
          .aurora-drift-b,
          .festive-bulb,
          .ornament-sway,
          .ornament-sway-alt {
            animation: none;
          }
        }
      `}</style>
    </div>
  );
}
