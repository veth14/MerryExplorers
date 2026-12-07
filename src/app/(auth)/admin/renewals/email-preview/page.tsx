"use client";

import { useEffect, useState } from "react";
import { auth } from "@/lib/firebase";

const TABS = [
    { key: "registration_preview", label: "📝 Registration Confirmation (All Programs)" },
    { key: "payment_reminder", label: "⏰ Renewal Payment Reminder" },
    { key: "slot_released", label: "🔴 Slot Released Email" },
];

type ProgramOption = {
    id: string;
    name: string;
    short: string;
    icon: string;
    isAdv: boolean;
    classes: { name: string; time: string }[];
    schedule: string;
    startDate?: string;
    badgeColor: string;
    themeBg: string;
    disclaimerType: "adventure" | "ballet" | "virtual" | "playdate";
};

const PROGRAMS: ProgramOption[] = [
    {
        id: "curious-explorer",
        name: "Discovery Club: Curious Explorer",
        short: "Curious Explorer",
        icon: "🔎",
        isAdv: true,
        classes: [
            { name: "Morning Session", time: "9:45 AM – 11:00 AM" },
            { name: "Afternoon Session", time: "1:30 PM – 2:45 PM" },
        ],
        schedule: "Monday & Wednesday",
        badgeColor: "#b45309",
        themeBg: "#fffbeb",
        disclaimerType: "adventure",
    },
    {
        id: "creative-explorer",
        name: "Discovery Club: Creative Explorer",
        short: "Creative Explorer",
        icon: "🎨",
        isAdv: true,
        classes: [
            { name: "Morning Session", time: "9:45 AM – 11:00 AM" },
            { name: "Mid-Day Session", time: "11:15 AM – 12:30 PM" },
            { name: "Afternoon Session", time: "1:30 PM – 2:45 PM" },
        ],
        schedule: "Tuesday & Thursday",
        badgeColor: "#0284c7",
        themeBg: "#f0f9ff",
        disclaimerType: "adventure",
    },
    {
        id: "everyday-curious",
        name: "Discovery Club: Everyday Explorer",
        short: "Everyday Explorer",
        icon: "🌈",
        isAdv: true,
        classes: [
            { name: "Mid-Day Session", time: "11:15 AM – 12:30 PM" },
        ],
        schedule: "Monday – Thursday",
        badgeColor: "#16a34a",
        themeBg: "#f0fdf4",
        disclaimerType: "adventure",
    },
    {
        id: "brave-explorer",
        name: "Trailblazer: Brave Explorer",
        short: "Brave Explorer",
        icon: "🏕️",
        isAdv: true,
        classes: [
            { name: "Afternoon Session", time: "3:00 PM – 4:15 PM" },
        ],
        schedule: "Monday – Friday",
        badgeColor: "#4f46e5",
        themeBg: "#eef2ff",
        disclaimerType: "adventure",
    },
    {
        id: "saturday-playdate",
        name: "Saturday Playdate",
        short: "Saturday Playdate",
        icon: "🛝",
        isAdv: true,
        classes: [
            { name: "Morning Session", time: "10:30 AM – 11:45 AM" },
        ],
        schedule: "Saturdays",
        badgeColor: "#0ea5e9",
        themeBg: "#f0f9ff",
        disclaimerType: "playdate",
    },
    {
        id: "ballet",
        name: "Ballet",
        short: "Ballet",
        icon: "🩰",
        isAdv: false,
        classes: [
            { name: "Baby Ballet (Morning)", time: "9:00 AM – 10:00 AM" },
            { name: "Baby Ballet (Afternoon)", time: "12:30 PM – 1:30 PM" },
            { name: "Basic Ballet", time: "1:45 PM – 2:45 PM" },
        ],
        schedule: "Every Saturday",
        startDate: "Schedule shared upon enrollment",
        badgeColor: "#be185d",
        themeBg: "#fdf2f8",
        disclaimerType: "ballet",
    },
    {
        id: "virtual-session",
        name: "Virtual Tutorial",
        short: "Virtual Tutorial",
        icon: "💻",
        isAdv: false,
        classes: [
            { name: "Online 1-on-1 Sessions", time: "Flexible Schedule" },
        ],
        schedule: "Flexible weekday / weekend slots",
        startDate: "Ongoing / Arranged with Teacher",
        badgeColor: "#6d28d9",
        themeBg: "#f5f3ff",
        disclaimerType: "virtual",
    },
];

type RenewalProgramSetting = {
    programKey: string;
    currentAdventure?: number;
    adventureStartDate?: string | null;
    nextAdventureStart?: string | null;
    cycleHistory?: { adventureNumber: number; startDate: string }[];
};

const PROGRAM_SETTING_KEYS: Record<string, string> = {
    "curious-explorer": "Discovery Club: Curious Explorer",
    "creative-explorer": "Discovery Club: Creative Explorer",
    "everyday-curious": "Discovery Club: Everyday Explorer",
    "brave-explorer": "Trailblazer: Brave Explorer",
    "saturday-playdate": "Saturday Playdate",
};

function formatCycleStartDate(value?: string | null) {
    if (!value) return "To be announced";
    const datePart = value.slice(0, 10);
    const date = new Date(`${datePart}T12:00:00+08:00`);
    if (Number.isNaN(date.getTime())) return "To be announced";
    return new Intl.DateTimeFormat("en-PH", {
        timeZone: "Asia/Manila",
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
    }).format(date);
}

function RegistrationAllProgramsPreview({
    targetAdventure,
    startDates,
}: {
    targetAdventure: number | null;
    startDates: Record<string, string>;
}) {
    const [selectedProgId, setSelectedProgId] = useState("curious-explorer");
    const [selectedClassIdx, setSelectedClassIdx] = useState(0);
    const [childName, setChildName] = useState("Noah");
    const [parentName, setParentName] = useState("Maria Santos");

    const prog = PROGRAMS.find((p) => p.id === selectedProgId) || PROGRAMS[0];
    const selectedClass = prog.classes[selectedClassIdx] || prog.classes[0];

    const advLabel = prog.isAdv
        ? targetAdventure ? `Adventure ${targetAdventure}` : "Upcoming Adventure"
        : prog.name;
    const startDate = prog.isAdv ? startDates[prog.id] || "To be announced" : prog.startDate || "To be announced";
    const previousCycleLabel = targetAdventure && targetAdventure > 1
        ? `Adventure ${targetAdventure - 1}`
        : "previous cycle";

    const emailSubject = prog.isAdv
        ? `Payment Reminder & Slot Confirmation: ${prog.name} (${advLabel}) for ${childName} 🌈`
        : prog.id === "ballet"
            ? `Payment Reminder & Slot Confirmation: Ballet (${selectedClass.name}) for ${childName} 🩰`
            : prog.id === "saturday-playdate"
                ? `Payment Reminder & Slot Confirmation: Saturday Playdate for ${childName} 🛝`
                : `Payment Reminder & Slot Confirmation: Virtual Tutorial for ${childName} 💻`;

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
            {/* ── Interactive Program Selector ── */}
            <div style={{ backgroundColor: "white", borderRadius: 16, border: "1px solid #cbd5e1", padding: 20 }}>
                <p style={{ margin: "0 0 12px", fontSize: 13, fontWeight: "bold", color: "#002f76", textTransform: "uppercase", letterSpacing: 0.5 }}>
                    Select Program to Preview:
                </p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {PROGRAMS.map((p) => {
                        const isSelected = p.id === prog.id;
                        return (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => {
                                    setSelectedProgId(p.id);
                                    setSelectedClassIdx(0);
                                }}
                                style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 6,
                                    padding: "8px 14px",
                                    borderRadius: 12,
                                    border: isSelected ? `2px solid ${p.badgeColor}` : "1.5px solid #e2e8f0",
                                    backgroundColor: isSelected ? p.themeBg : "white",
                                    color: isSelected ? p.badgeColor : "#475569",
                                    fontWeight: isSelected ? 800 : 600,
                                    fontSize: 13,
                                    cursor: "pointer",
                                    transition: "all 0.15s ease",
                                }}
                            >
                                <span>{p.icon}</span>
                                <span>{p.short}</span>
                            </button>
                        );
                    })}
                </div>

                {/* Class / Session Pills (especially useful for Ballet with 3 sessions) */}
                {prog.classes.length > 1 && (
                    <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #f1f5f9" }}>
                        <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 700, color: "#64748b" }}>
                            Session / Time Slot:
                        </p>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                            {prog.classes.map((cls, idx) => {
                                const isClassActive = idx === selectedClassIdx;
                                return (
                                    <button
                                        key={cls.name}
                                        type="button"
                                        onClick={() => setSelectedClassIdx(idx)}
                                        style={{
                                            padding: "6px 12px",
                                            borderRadius: 8,
                                            border: isClassActive ? "1.5px solid #0033a0" : "1px solid #cbd5e1",
                                            backgroundColor: isClassActive ? "#eff6ff" : "white",
                                            color: isClassActive ? "#0033a0" : "#475569",
                                            fontSize: 12,
                                            fontWeight: isClassActive ? 700 : 500,
                                            cursor: "pointer",
                                        }}
                                    >
                                        <strong>{cls.name}</strong> · {cls.time}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Sample Names Customizer */}
                <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid #f1f5f9", display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontSize: 12, color: "#64748b", fontWeight: 600 }}>Parent:</span>
                        <input
                            type="text"
                            value={parentName}
                            onChange={(e) => setParentName(e.target.value)}
                            style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12, fontWeight: 600, color: "#1e293b", width: 130 }}
                        />
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontSize: 12, color: "#64748b", fontWeight: 600 }}>Child:</span>
                        <input
                            type="text"
                            value={childName}
                            onChange={(e) => setChildName(e.target.value)}
                            style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12, fontWeight: 600, color: "#1e293b", width: 100 }}
                        />
                    </div>
                </div>
            </div>

            {/* ── Metadata Box: Subject & Headers ── */}
            <div style={{ backgroundColor: "#f8fafc", borderRadius: 14, border: "1px solid #cbd5e1", padding: "14px 18px", fontSize: 12.5, color: "#334155" }}>
                <div style={{ display: "flex", gap: 8, marginBottom: 4 }}>
                    <span style={{ color: "#64748b", fontWeight: "bold", width: 65 }}>To:</span>
                    <span style={{ color: "#002f76", fontWeight: "bold" }}>{parentName.toLowerCase().replace(/\s+/g, ".")}@gmail.com</span>
                </div>
                <div style={{ display: "flex", gap: 8, marginBottom: 4 }}>
                    <span style={{ color: "#64748b", fontWeight: "bold", width: 65 }}>From:</span>
                    <span>Merry Explorers &lt;merryexplorerscenter@gmail.com&gt;</span>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                    <span style={{ color: "#64748b", fontWeight: "bold", width: 65 }}>Subject:</span>
                    <span style={{ color: "#0033a0", fontWeight: 800 }}>{emailSubject}</span>
                </div>
            </div>

            {/* ── Rendered Email Template ── */}
            <div style={{ fontFamily: "Arial, sans-serif", maxWidth: 600, margin: "0 auto", color: "#1e293b", lineHeight: 1.6, border: "1px solid #e2e8f0", borderRadius: 16, overflow: "hidden", backgroundColor: "white", boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.05)" }}>
                {/* Header Banner */}
                <div style={{ backgroundColor: "#002f76", padding: 24, textAlign: "center", color: "white" }}>
                    <h1 style={{ margin: 0, fontSize: 20, fontWeight: "bold" }}>Merry Explorers Playgroup Learning Center</h1>
                    <p style={{ margin: "4px 0 0", fontSize: 13, color: "#ffb800", fontWeight: "bold" }}>
                        Slot Reservation &amp; Payment Confirmation · {prog.isAdv ? advLabel : prog.name}
                    </p>
                </div>

                <div style={{ padding: 28 }}>
                    <p>Dear <strong>{parentName}</strong>,</p>
                    <p>Thank you for submitting your registration for <strong>{childName}</strong>! Your slot has been received and is currently held on reservation.</p>

                    {/* Specific Program & Schedule Details Box */}
                    <div style={{ backgroundColor: "#eff6ff", border: "1.5px solid #bfdbfe", borderRadius: 14, padding: "18px 20px", margin: "20px 0" }}>
                        <p style={{ margin: "0 0 10px", fontSize: 12, fontWeight: 800, color: "#1e40af", textTransform: "uppercase", letterSpacing: 0.5 }}>
                            📋 Confirmed Registration Details
                        </p>
                        <table width="100%" cellPadding="0" cellSpacing="0" style={{ fontSize: 13.5, color: "#1e293b" }}>
                            <tbody>
                                <tr>
                                    <td style={{ padding: "4px 0", color: "#64748b", width: 140 }}><strong>Explorer:</strong></td>
                                    <td style={{ padding: "4px 0", fontWeight: "bold", color: "#002f76" }}>{childName} Santos</td>
                                </tr>
                                <tr>
                                    <td style={{ padding: "4px 0", color: "#64748b" }}><strong>Program:</strong></td>
                                    <td style={{ padding: "4px 0", fontWeight: "bold", color: "#002f76" }}>{prog.name}</td>
                                </tr>
                                <tr>
                                    <td style={{ padding: "4px 0", color: "#64748b" }}><strong>Session:</strong></td>
                                    <td style={{ padding: "4px 0", fontWeight: "bold", color: "#002f76" }}>{selectedClass.name} ({selectedClass.time})</td>
                                </tr>
                                {prog.isAdv && (
                                    <tr>
                                        <td style={{ padding: "4px 0", color: "#64748b" }}><strong>Adventure Cycle:</strong></td>
                                        <td style={{ padding: "4px 0", fontWeight: "bold", color: "#059669" }}>{advLabel}</td>
                                    </tr>
                                )}
                                <tr>
                                    <td style={{ padding: "4px 0", color: "#64748b" }}><strong>{prog.isAdv ? "Adventure Starts:" : "Program Starts:"}</strong></td>
                                    <td style={{ padding: "4px 0", fontWeight: 800, color: "#d97706" }}>🚀 {startDate}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    {/* Action Button */}
                    <div style={{ backgroundColor: "#eff6ff", border: "1.5px solid #bfdbfe", borderRadius: 14, padding: 20, textAlign: "center", margin: "24px 0" }}>
                        <p style={{ margin: 0, fontSize: 14, color: "#1e40af", fontWeight: "bold" }}>Ready to complete your payment?</p>
                        <p style={{ margin: "8px 0 16px", fontSize: 13, color: "#3b82f6" }}>Click the button below to upload your payment receipt and confirm your child&apos;s slot:</p>
                        <a
                            href="#"
                            onClick={(e) => e.preventDefault()}
                            style={{ backgroundColor: "#0033a0", color: "white", padding: "13px 28px", textDecoration: "none", borderRadius: 12, fontWeight: "bold", display: "inline-block" }}
                        >
                            Proceed to Payment Page →
                        </a>
                    </div>

                    {/* Program-specific notes and disclaimers */}
                    {prog.disclaimerType === "adventure" && (
                        <div style={{ backgroundColor: "#fffbeb", border: "1px solid #fde68a", borderRadius: 12, padding: 16, margin: "20px 0", fontSize: 13, color: "#92400e" }}>
                            <p style={{ margin: "0 0 6px", fontWeight: "bold" }}>⚠️ IMPORTANT NOTE &amp; DISCLAIMER:</p>
                            <p style={{ margin: "0 0 8px" }}>Please ensure to settle any outstanding <strong>{previousCycleLabel} balance</strong> before proceeding with registration.</p>
                            <p style={{ margin: 0, fontStyle: "italic" }}>
                                &quot;In the event that a family has unsettled balance, your downpayment for {advLabel} will be credited as your balance payment for the previous cycle.&quot;
                            </p>
                        </div>
                    )}

                    {prog.disclaimerType === "ballet" && (
                        <div style={{ backgroundColor: "#fdf2f8", border: "1.5px solid #fbcfe8", borderRadius: 12, padding: 16, margin: "20px 0", fontSize: 13, color: "#831843" }}>
                            <p style={{ margin: "0 0 6px", fontWeight: "bold", fontSize: 14 }}>🩰 BALLET RECITAL INFORMATION</p>
                            <p style={{ margin: 0, fontWeight: 600 }}>Current recital dates, kit options, and participation requirements will be shared in the latest recital announcement.</p>
                        </div>
                    )}

                    {prog.disclaimerType === "virtual" && (
                        <div style={{ backgroundColor: "#f5f3ff", border: "1.5px solid #ddd6fe", borderRadius: 12, padding: 16, margin: "20px 0", fontSize: 13, color: "#5b21b6" }}>
                            <p style={{ margin: "0 0 6px", fontWeight: "bold" }}>💻 VIRTUAL TUTORIAL INFORMATION:</p>
                            <p style={{ margin: 0 }}>Online classroom links and schedules will be coordinated directly with your teacher prior to your first session.</p>
                        </div>
                    )}

                    {prog.disclaimerType === "playdate" && (
                        <div style={{ backgroundColor: "#f0f9ff", border: "1.5px solid #bae6fd", borderRadius: 12, padding: 16, margin: "20px 0", fontSize: 13, color: "#0369a1" }}>
                            <p style={{ margin: "0 0 6px", fontWeight: "bold" }}>🛝 SATURDAY PLAYDATE REMINDERS:</p>
                            <p style={{ margin: 0 }}>Please wear comfortable play clothes and socks. A parent or guardian is welcome to accompany little explorers!</p>
                        </div>
                    )}

                    <p style={{ fontSize: 13, color: "#64748b", marginTop: 24 }}>
                        Need help? Feel free to approach Teacher Angel onsite, or reply directly to this email.
                    </p>

                    <p style={{ marginTop: 24, fontSize: 14, color: "#002f76", fontWeight: "bold" }}>
                        Warm regards,<br />
                        The Merry Explorers Team 💛
                    </p>
                </div>
            </div>
        </div>
    );
}

function PaymentReminderPreview({ targetAdventure }: { targetAdventure: number | null }) {
    const targetLabel = targetAdventure ? `Adventure ${targetAdventure}` : "the upcoming adventure";
    const previousCycleLabel = targetAdventure && targetAdventure > 1 ? `Adventure ${targetAdventure - 1}` : "previous cycle";
    return (
        <div style={{ fontFamily: "Arial, sans-serif", maxWidth: 600, margin: "0 auto", color: "#1e293b", lineHeight: 1.6, border: "1px solid #e2e8f0", borderRadius: 16, overflow: "hidden", backgroundColor: "white" }}>
            <div style={{ backgroundColor: "#002f76", padding: 24, textAlign: "center", color: "white" }}>
                <h1 style={{ margin: 0, fontSize: 20, fontWeight: "bold" }}>Merry Explorers Playgroup Learning Center</h1>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#ffb800", fontWeight: "bold" }}>Slot Reservation &amp; Payment Confirmation</p>
            </div>
            <div style={{ padding: 28 }}>
                <p>Dear <strong>Parent / Guardian</strong>,</p>
                <p>Thank you for submitting your priority renewal registration for <strong>Child Name</strong>! Your slot is currently on hold under reservation.</p>

                <div style={{ backgroundColor: "#eff6ff", border: "1.5px solid #bfdbfe", borderRadius: 14, padding: 20, textAlign: "center", margin: "24px 0" }}>
                    <p style={{ margin: 0, fontSize: 14, color: "#1e40af", fontWeight: "bold" }}>Ready to complete your payment?</p>
                    <p style={{ margin: "8px 0 16px", fontSize: 13, color: "#3b82f6" }}>Click the button below to upload your payment receipt and confirm your child&apos;s slot:</p>
                    <a href="#" style={{ backgroundColor: "#0033a0", color: "white", padding: "13px 28px", textDecoration: "none", borderRadius: 12, fontWeight: "bold", display: "inline-block" }}>
                        Proceed to Payment Page →
                    </a>
                </div>

                <div style={{ backgroundColor: "#fffbeb", border: "1px solid #fde68a", borderRadius: 12, padding: 16, margin: "20px 0", fontSize: 13, color: "#92400e" }}>
                    <p style={{ margin: "0 0 6px", fontWeight: "bold" }}>⚠️ IMPORTANT NOTE &amp; DISCLAIMER:</p>
                            <p style={{ margin: "0 0 8px" }}>Please settle any outstanding <strong>{previousCycleLabel} balance</strong> before proceeding with registration.</p>
                    <p style={{ margin: 0, fontStyle: "italic" }}>
                        &quot;If a family has an unsettled balance, the downpayment for {targetLabel} will be credited toward the {previousCycleLabel} balance first.&quot;
                    </p>
                </div>

                <p style={{ fontSize: 13, color: "#64748b", marginTop: 24 }}>
                    Need help? Feel free to approach Teacher Angel onsite, or reply directly to this email.
                </p>
                <p style={{ marginTop: 24, fontSize: 14, color: "#002f76", fontWeight: "bold" }}>
                    Warm regards,<br />The Merry Explorers Team 💛
                </p>
            </div>
        </div>
    );
}

function SlotReleasedPreview({ targetAdventure }: { targetAdventure: number | null }) {
    const targetLabel = targetAdventure ? `Adventure ${targetAdventure}` : "the upcoming adventure";
    const previousCycleLabel = targetAdventure && targetAdventure > 1 ? `Adventure ${targetAdventure - 1}` : "previous cycle";
    return (
        <div style={{ fontFamily: "Arial, sans-serif", maxWidth: 600, margin: "0 auto", color: "#1e293b", lineHeight: 1.6, border: "1px solid #e2e8f0", borderRadius: 16, overflow: "hidden", backgroundColor: "white" }}>
            <div style={{ backgroundColor: "#002f76", padding: 24, textAlign: "center", color: "white" }}>
                <h1 style={{ margin: 0, fontSize: 20, fontWeight: "bold" }}>Merry Explorers Playgroup Learning Center</h1>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#ffb800", fontWeight: "bold" }}>{targetLabel} Reservation Update</p>
            </div>
            <div style={{ padding: 28 }}>
                <p>Dear <strong>Parent / Guardian</strong>,</p>
                <p>We are reaching out regarding your temporary reservation for <strong>Child Name</strong> for {targetLabel}.</p>

                <div style={{ backgroundColor: "#fef2f2", border: "1.5px solid #fecaca", borderRadius: 14, padding: 20, textAlign: "center", margin: "24px 0" }}>
                    <p style={{ margin: 0, fontSize: 16, color: "#991b1b", fontWeight: 800 }}>Notice of Released Slot</p>
                    <p style={{ margin: "8px 0 0", fontSize: 13, color: "#b91c1c", lineHeight: 1.5 }}>
                        Your reserved slot has been <strong>released</strong> to waitlisted families.
                    </p>
                </div>

                <div style={{ backgroundColor: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 14, padding: 18, margin: "20px 0", fontSize: 13 }}>
                    <p style={{ margin: "0 0 8px", fontWeight: "bold", color: "#002f76" }}>Would you still like Child Name to join us for {targetLabel}?</p>
                    <p style={{ margin: "0 0 16px", color: "#475569" }}>
                        Families who miss the payment deadline and still wish to secure a slot must submit a <strong>new registration form</strong> through our standard registration portal, subject to remaining program availability.
                    </p>
                    <p style={{ textAlign: "center", margin: 0 }}>
                        <a href="#" style={{ backgroundColor: "#0033a0", color: "white", padding: "13px 28px", textDecoration: "none", borderRadius: 12, fontWeight: "bold", display: "inline-block" }}>
                            Submit New Registration Form →
                        </a>
                    </p>
                </div>

                <div style={{ backgroundColor: "#fffbeb", border: "1px solid #fde68a", borderRadius: 12, padding: 14, margin: "20px 0", fontSize: 13, color: "#92400e" }}>
                    <p style={{ margin: "0 0 4px", fontWeight: "bold" }}>⚠️ Reminder for {previousCycleLabel} balances:</p>
                    <p style={{ margin: 0 }}>
                        If you have an unsettled {previousCycleLabel} balance, any new downpayment will be applied to outstanding balances first.
                    </p>
                </div>

                <p style={{ fontSize: 13, color: "#64748b", marginTop: 24 }}>
                    If you have any questions or have already made a payment that needs verification, please reach out to Teacher Angel immediately, or reply directly to this email.
                </p>
                <p style={{ marginTop: 24, fontSize: 14, color: "#002f76", fontWeight: "bold" }}>
                    Warm regards,<br />The Merry Explorers Team 💛
                </p>
            </div>
        </div>
    );
}

export default function EmailPreviewPage() {
    const [activeTab, setActiveTab] = useState("registration_preview");
    const [targetAdventure, setTargetAdventure] = useState<number | null>(null);
    const [startDates, setStartDates] = useState<Record<string, string>>({});
    const [cycleLoading, setCycleLoading] = useState(true);
    const [cycleName, setCycleName] = useState("");

    useEffect(() => {
        let isMounted = true;

        async function loadCyclePreview() {
            try {
                await auth.authStateReady();
                const currentUser = auth.currentUser;
                if (!currentUser) throw new Error("Sign in to load the active renewal cycle.");

                const headers = new Headers();
                headers.set("Authorization", `Bearer ${await currentUser.getIdToken()}`);
                const [periodResponse, settingsResponse] = await Promise.all([
                    fetch("/api/renewals/periods", { headers, cache: "no-store" }),
                    fetch("/api/renewal-settings", { cache: "no-store" }),
                ]);
                if (!periodResponse.ok) throw new Error("Could not load renewal periods.");

                const [periodPayload, settingsPayload] = await Promise.all([
                    periodResponse.json(),
                    settingsResponse.ok ? settingsResponse.json() : Promise.resolve({}),
                ]);
                const periods = Array.isArray(periodPayload.data) ? periodPayload.data : [];
                const activePeriod = periods.find((period: any) => period.isActive) || periods[0];
                const periodName = activePeriod?.name || "";
                const namedTarget = Number((String(activePeriod?.targetProgram || "").match(/adventure\s*(\d+)/i) || [])[1]);
                const settings = Array.isArray(settingsPayload.programs)
                    ? settingsPayload.programs as RenewalProgramSetting[]
                    : [];
                const master = settings.find((program) => program.programKey === "Discovery Club: Curious Explorer");
                const currentAdventure = Number(master?.currentAdventure);
                const configuredTarget = Number(activePeriod?.targetAdventure) || namedTarget;
                const resolvedTarget = configuredTarget > 0
                    ? configuredTarget
                    : Number.isInteger(currentAdventure) && currentAdventure > 0
                        ? master?.nextAdventureStart ? currentAdventure + 1 : currentAdventure
                        : null;

                const resolvedStartDates: Record<string, string> = {};
                if (resolvedTarget) {
                    for (const [programId, programKey] of Object.entries(PROGRAM_SETTING_KEYS)) {
                        const program = settings.find((entry) => entry.programKey === programKey);
                        const historicalStart = program?.cycleHistory?.find(
                            (entry) => Number(entry.adventureNumber) === resolvedTarget
                        )?.startDate;
                        const configuredStart = Number(program?.currentAdventure) === resolvedTarget
                            ? program?.adventureStartDate
                            : Number(program?.currentAdventure) + 1 === resolvedTarget
                                ? program?.nextAdventureStart
                                : null;
                        const start = historicalStart || configuredStart;
                        if (start) resolvedStartDates[programId] = formatCycleStartDate(start);
                    }
                }

                if (isMounted) {
                    setTargetAdventure(resolvedTarget);
                    setStartDates(resolvedStartDates);
                    setCycleName(periodName);
                }
            } catch (error) {
                console.error("[RenewalEmailPreview] load cycle error:", error);
                if (isMounted) setCycleName("Cycle settings unavailable");
            } finally {
                if (isMounted) setCycleLoading(false);
            }
        }

        void loadCyclePreview();
        return () => { isMounted = false; };
    }, []);

    return (
        <div style={{ minHeight: "100vh", backgroundColor: "#f1f5f9", fontFamily: "Arial, sans-serif" }}>
            <div style={{ backgroundColor: "#002f76", color: "white", padding: "20px 32px" }}>
                <h1 style={{ margin: 0, fontSize: 20, fontWeight: "bold" }}>📧 Email Template Preview</h1>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#93c5fd" }}>
                    Interactive visual preview of registration &amp; renewal email templates across all programs — no emails will be sent from this page.
                </p>
            </div>

            <div style={{ display: "flex", gap: 8, padding: "16px 32px", backgroundColor: "white", borderBottom: "1px solid #e2e8f0", flexWrap: "wrap" }}>
                {TABS.map((tab) => (
                    <button
                        key={tab.key}
                        onClick={() => setActiveTab(tab.key)}
                        style={{
                            padding: "10px 20px",
                            borderRadius: 10,
                            border: "none",
                            cursor: "pointer",
                            fontWeight: activeTab === tab.key ? "bold" : "normal",
                            backgroundColor: activeTab === tab.key ? "#002f76" : "#f1f5f9",
                            color: activeTab === tab.key ? "white" : "#475569",
                            fontSize: 14,
                        }}
                    >
                        {tab.label}
                    </button>
                ))}
            </div>

            <div style={{ maxWidth: 740, margin: "20px auto 0", padding: "10px 14px", borderRadius: 10, background: "white", border: "1px solid #dbeafe", color: "#334155", fontSize: 12 }}>
                <strong style={{ color: "#002f76" }}>Preview cycle:</strong>{" "}
                {cycleLoading ? "Loading active renewal cycle…" : cycleName || (targetAdventure ? `Adventure ${targetAdventure}` : "Cycle not configured; generic labels shown")}
            </div>

            <div style={{ padding: "32px", maxWidth: 740, margin: "0 auto" }}>
                {activeTab === "registration_preview" && <RegistrationAllProgramsPreview targetAdventure={targetAdventure} startDates={startDates} />}
                {activeTab === "payment_reminder" && <PaymentReminderPreview targetAdventure={targetAdventure} />}
                {activeTab === "slot_released" && <SlotReleasedPreview targetAdventure={targetAdventure} />}
            </div>
        </div>
    );
}
