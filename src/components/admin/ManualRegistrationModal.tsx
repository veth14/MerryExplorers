"use client";

import { useEffect, useMemo, useState } from "react";
import { PROGRAM_SLOTS } from "@/data/landing";
import { WELCOME_KIT_PRICE } from "@/lib/payment-terms";

interface ManualRegistrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

const inputClass = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";
const labelClass = "mb-1 block text-xs font-bold text-slate-600";

type SlotAvailability = {
  maxSlots: number;
  taken: number;
  available: number;
  closed?: boolean;
  time?: string;
};
type SlotAvailabilityByProgram = Record<string, Record<string, SlotAvailability>>;

function manilaToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function ManualRegistrationModal({ isOpen, onClose, onSuccess }: ManualRegistrationModalProps) {
  const [parentName, setParentName] = useState("");
  const [parentEmail, setParentEmail] = useState("");
  const [parentPhone, setParentPhone] = useState("");
  const [relationship, setRelationship] = useState("Mother");
  const [childFirstName, setChildFirstName] = useState("");
  const [childLastName, setChildLastName] = useState("");
  const [childNickname, setChildNickname] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [gender, setGender] = useState("");
  const [favoriteSong, setFavoriteSong] = useState("");
  const [favoriteColor, setFavoriteColor] = useState("");
  const [favoriteCharacter, setFavoriteCharacter] = useState("");
  const [healthProfile, setHealthProfile] = useState("");
  const [emergencySameAsParent, setEmergencySameAsParent] = useState(true);
  const [emergencyName, setEmergencyName] = useState("");
  const [emergencyPhone, setEmergencyPhone] = useState("");
  const [emergencyRelationship, setEmergencyRelationship] = useState("Parent");
  const [facebook, setFacebook] = useState("");
  const [program, setProgram] = useState<keyof typeof PROGRAM_SLOTS>("creative-explorer");
  const [classTime, setClassTime] = useState("");
  const welcomeKitOrdered = true;
  const [photoConsent, setPhotoConsent] = useState("no");
  const [formsReceived, setFormsReceived] = useState(false);
  const [recordPayment, setRecordPayment] = useState(false);
  const [amountPaid, setAmountPaid] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [paymentDate, setPaymentDate] = useState(manilaToday);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [slotAvailability, setSlotAvailability] = useState<SlotAvailabilityByProgram | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);

  const programData = PROGRAM_SLOTS[program] as (typeof PROGRAM_SLOTS)[keyof typeof PROGRAM_SLOTS];
  const classOptions = programData?.classes || [];
  const programFee = programData?.rate || 0;
  const totalDue = programFee + WELCOME_KIT_PRICE;
  const numericAmountPaid = Number(amountPaid) || 0;

  useEffect(() => {
    if (emergencySameAsParent) {
      setEmergencyName(parentName);
      setEmergencyPhone(parentPhone);
      setEmergencyRelationship(relationship || "Parent");
    }
  }, [emergencySameAsParent, parentName, parentPhone, relationship]);

  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    setLoadingSlots(true);
    setSlotAvailability(null);
    fetch("/api/registrations/slots", { cache: "no-store" })
      .then((response) => response.json())
      .then((result) => {
        if (isMounted && result.success && result.data) setSlotAvailability(result.data);
      })
      .catch((slotError) => {
        console.error("[ManualRegistrationModal] fetch slots error:", slotError);
      })
      .finally(() => {
        if (isMounted) setLoadingSlots(false);
      });

    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  const suggestedDownpayment = useMemo(() => Math.round(totalDue * 0.6), [totalDue]);
  const selectedSlot = slotAvailability?.[program]?.[classTime] ?? null;
  const selectedClass = classOptions.find((item) => item.name === classTime);
  const slotMax = selectedSlot?.maxSlots ?? selectedClass?.maxSlots ?? 0;
  const slotTaken = selectedSlot?.taken ?? 0;
  const slotsLeft = selectedSlot?.available ?? 0;
  const slotPercentTaken = slotMax > 0 ? Math.min(100, Math.round((slotTaken / slotMax) * 100)) : 0;

  if (!isOpen) return null;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    if (!formsReceived) {
      setError("Confirm that the signed registration and consent forms have been received.");
      return;
    }
    if (parentEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parentEmail.trim())) {
      setError("Enter a valid email address or leave it blank.");
      return;
    }
    if (!Number.isFinite(programFee) || programFee <= 0 || !Number.isFinite(totalDue) || totalDue <= 0) {
      setError("Enter a valid program fee.");
      return;
    }
    if (recordPayment && (numericAmountPaid <= 0 || numericAmountPaid > totalDue)) {
      setError(`Enter a payment amount from ₱1 to ₱${totalDue.toLocaleString("en-PH")}.`);
      return;
    }
    if (recordPayment && paymentMethod !== "Cash" && !referenceNumber.trim()) {
      setError("Enter the payment reference number for electronic payments.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/registrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          encodedBy: "admin",
          manualAdminEntry: true,
          manualFormsReceived: true,
          isNewFamily: true,
          program,
          classTime,
          parentInfo: {
            name: parentName.trim(),
            email: parentEmail.trim().toLowerCase(),
            phone: parentPhone.trim(),
            relationship,
            facebook: facebook.trim(),
          },
          childInfo: {
            firstName: childFirstName.trim(),
            lastName: childLastName.trim(),
            nickname: childNickname.trim(),
            dateOfBirth,
            gender,
            favoriteSong: favoriteSong.trim(),
            favoriteColor: favoriteColor.trim(),
            favoriteCharacter: favoriteCharacter.trim(),
            healthProfile: healthProfile.trim(),
          },
          emergencyContact: emergencySameAsParent
            ? { name: parentName.trim(), phone: parentPhone.trim(), relationship }
            : { name: emergencyName.trim(), phone: emergencyPhone.trim(), relationship: emergencyRelationship },
          photoConsent,
          dataPrivacyConsent: true,
          welcomeKitOrdered,
          paymentMethod: recordPayment ? paymentMethod : "To Follow (Admin Manual Registration)",
          paymentType: numericAmountPaid >= totalDue ? "full" : "downpayment",
          amountDue: totalDue,
          amountPaid: recordPayment ? numericAmountPaid : 0,
          referenceNumber: recordPayment ? referenceNumber.trim() : "",
          paymentDate: recordPayment ? paymentDate : undefined,
          paidOn: recordPayment ? `${paymentDate}T12:00:00+08:00` : undefined,
          notes: [
            "[Admin Manual Registration]",
            "Signed registration and consent forms received in person.",
            notes.trim(),
          ].filter(Boolean).join(" "),
        }),
      });
      const result = await response.json();
      if (!response.ok || result.error) throw new Error(result.error || "Could not save the registration.");

      const registrationId = result.data?.id;
      onSuccess(
        `Manual registration saved for ${childFirstName.trim()} ${childLastName.trim()}${recordPayment ? ` with ₱${numericAmountPaid.toLocaleString("en-PH")} payment details` : ""}${registrationId ? ` (ID ${registrationId})` : ""}. Review the payment in Registrations before marking it verified.`
      );
      onClose();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not save the registration.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-3 sm:p-6" role="presentation">
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-blue-100 bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="manual-registration-title">
        <div className="flex items-start justify-between gap-4 border-b border-blue-100 bg-[#eff6ff] px-5 py-4 sm:px-7">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-blue-700">Staff use · no parent login required</p>
            <h2 id="manual-registration-title" className="mt-1 text-xl font-black text-[#002f76]">Manually Add a Family</h2>
            <p className="mt-1 text-xs text-slate-600">Enter the family’s details and optionally record a payment received in person.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full px-3 py-1 text-2xl leading-none text-slate-500 hover:bg-white" aria-label="Close">×</button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto px-5 py-5 sm:px-7">
          <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2 lg:col-span-3 flex items-center gap-3 border-b border-slate-100 pb-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0033A0] text-xs font-black text-white">1</span>
              <div><h3 className="text-sm font-extrabold text-[#002f76]">Family and child details</h3><p className="text-[11px] text-slate-500">Contact information, child profile, and consent.</p></div>
            </div>
            <label className="sm:col-span-2">
              <span className={labelClass}>Parent / Guardian full name *</span>
              <input required value={parentName} onChange={(event) => setParentName(event.target.value)} className={inputClass} autoComplete="name" />
            </label>
            <label>
              <span className={labelClass}>Relationship *</span>
              <select required value={relationship} onChange={(event) => setRelationship(event.target.value)} className={inputClass}>
                <option>Mother</option><option>Father</option><option>Guardian</option><option>Grandparent</option><option>Other</option>
              </select>
            </label>
            <label>
              <span className={labelClass}>Phone number *</span>
              <input required type="tel" value={parentPhone} onChange={(event) => setParentPhone(event.target.value)} className={inputClass} autoComplete="tel" />
            </label>
            <label>
              <span className={labelClass}>Email (optional)</span>
              <input type="email" value={parentEmail} onChange={(event) => setParentEmail(event.target.value)} className={inputClass} autoComplete="email" placeholder="No email? Leave blank." />
            </label>
            <label>
              <span className={labelClass}>Facebook name or link</span>
              <input value={facebook} onChange={(event) => setFacebook(event.target.value)} className={inputClass} />
            </label>

            <label>
              <span className={labelClass}>Child first name *</span>
              <input required value={childFirstName} onChange={(event) => setChildFirstName(event.target.value)} className={inputClass} />
            </label>
            <label>
              <span className={labelClass}>Child last name *</span>
              <input required value={childLastName} onChange={(event) => setChildLastName(event.target.value)} className={inputClass} />
            </label>
            <label>
              <span className={labelClass}>Nickname</span>
              <input value={childNickname} onChange={(event) => setChildNickname(event.target.value)} className={inputClass} />
            </label>
            <label>
              <span className={labelClass}>Date of birth *</span>
              <input required type="date" value={dateOfBirth} onChange={(event) => setDateOfBirth(event.target.value)} className={inputClass} />
            </label>
            <label>
              <span className={labelClass}>Gender *</span>
              <select required value={gender} onChange={(event) => setGender(event.target.value)} className={inputClass}>
                <option value="">Select</option><option value="Female">Female</option><option value="Male">Male</option>
              </select>
            </label>
            <label>
              <span className={labelClass}>Photo consent *</span>
              <select required value={photoConsent} onChange={(event) => setPhotoConsent(event.target.value)} className={inputClass}>
                <option value="no">No</option><option value="yes">Yes</option>
              </select>
            </label>
            <label><span className={labelClass}>Favorite song</span><input value={favoriteSong} onChange={(event) => setFavoriteSong(event.target.value)} className={inputClass} /></label>
            <label><span className={labelClass}>Favorite color</span><input value={favoriteColor} onChange={(event) => setFavoriteColor(event.target.value)} className={inputClass} /></label>
            <label><span className={labelClass}>Favorite character</span><input value={favoriteCharacter} onChange={(event) => setFavoriteCharacter(event.target.value)} className={inputClass} /></label>
            <label className="sm:col-span-2 lg:col-span-3"><span className={labelClass}>Health profile, allergies, or special needs</span><textarea value={healthProfile} onChange={(event) => setHealthProfile(event.target.value)} rows={2} className={inputClass} /></label>
            <div className="sm:col-span-2 lg:col-span-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <label className="flex items-center gap-2 text-sm font-extrabold text-[#002f76]">
                <input type="checkbox" checked={!emergencySameAsParent} onChange={(event) => setEmergencySameAsParent(!event.target.checked)} className="accent-blue-700" />
                Emergency contact is someone else
              </label>
              {!emergencySameAsParent && (
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <label><span className={labelClass}>Emergency contact name *</span><input required value={emergencyName} onChange={(event) => setEmergencyName(event.target.value)} className={inputClass} /></label>
                  <label><span className={labelClass}>Emergency contact phone *</span><input required type="tel" value={emergencyPhone} onChange={(event) => setEmergencyPhone(event.target.value)} className={inputClass} /></label>
                  <label><span className={labelClass}>Relationship *</span><input required value={emergencyRelationship} onChange={(event) => setEmergencyRelationship(event.target.value)} className={inputClass} /></label>
                </div>
              )}
            </div>

            <div className="sm:col-span-2 lg:col-span-3 mt-2 flex items-center gap-3 border-b border-slate-100 pb-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0033A0] text-xs font-black text-white">2</span>
              <div><h3 className="text-sm font-extrabold text-[#002f76]">Program and session</h3><p className="text-[11px] text-slate-500">Choose a class and check its live availability.</p></div>
            </div>
            <label>
              <span className={labelClass}>Program *</span>
              <select required value={program} onChange={(event) => {
                const nextProgram = event.target.value as keyof typeof PROGRAM_SLOTS;
                setProgram(nextProgram);
                setClassTime(PROGRAM_SLOTS[nextProgram].classes[0]?.name || "");
              }} className={inputClass}>
                {Object.entries(PROGRAM_SLOTS).map(([key, item]) => <option key={key} value={key}>{item.name}</option>)}
              </select>
            </label>
            <label>
              <span className={labelClass}>Class / session *</span>
              <select required value={classTime} onChange={(event) => setClassTime(event.target.value)} className={inputClass}>
                {classOptions.map((item) => {
                  const slot = slotAvailability?.[program]?.[item.name];
                  const status = slot ? (slot.closed ? " · CLOSED" : slot.available <= 0 ? " · FULL" : ` · ${slot.available} left`) : "";
                  return <option key={item.name} value={item.name}>{item.name}{item.time ? ` · ${item.time}` : ""}{status}</option>;
                })}
              </select>
            </label>
            <div aria-live="polite" className={`sm:col-span-2 lg:col-span-3 rounded-2xl border p-4 ${loadingSlots || !selectedSlot ? "border-blue-200 bg-blue-50/60" : selectedSlot.closed || slotsLeft <= 0 ? "border-rose-200 bg-rose-50/70" : slotsLeft <= 2 ? "border-amber-200 bg-amber-50/70" : "border-emerald-200 bg-emerald-50/70"}`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">Live class availability</p>
                  <p className="mt-1 text-sm font-extrabold text-[#002f76]">{classTime || "Select a class"}</p>
                </div>
                {loadingSlots ? <span className="rounded-full border border-blue-200 bg-white px-3 py-1 text-xs font-bold text-blue-800">Checking slots…</span> : selectedSlot ? (
                  <span className={`rounded-full border bg-white px-3 py-1 text-xs font-black ${selectedSlot.closed || slotsLeft <= 0 ? "border-rose-200 text-rose-800" : slotsLeft <= 2 ? "border-amber-200 text-amber-900" : "border-emerald-200 text-emerald-900"}`}>
                    {selectedSlot.closed ? "Registration closed" : slotsLeft <= 0 ? "Full · 0 spaces left" : `${slotsLeft} of ${slotMax} spaces left`}
                  </span>
                ) : <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-bold text-slate-600">Live availability unavailable</span>}
              </div>
              {selectedSlot && !loadingSlots && <>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/90"><div className={`h-full rounded-full ${selectedSlot.closed || slotsLeft <= 0 ? "bg-rose-500" : slotsLeft <= 2 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${slotPercentTaken}%` }} /></div>
                <p className="mt-1.5 text-[11px] text-slate-600">{slotTaken} of {slotMax} spaces currently taken{selectedSlot.time ? ` · ${selectedSlot.time}` : ""}.</p>
              </>}
            </div>
            <div className="sm:col-span-2 lg:col-span-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="max-w-xs flex-1">
                  <span className={labelClass}>Program fee</span>
                  <p className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-slate-900">₱{programFee.toLocaleString("en-PH")}</p>
                  <p className="mt-1 text-[11px] text-slate-500">Uses the configured rate for the selected program.</p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-black uppercase tracking-wider text-emerald-900">Registration total</p>
                  <p className="text-lg font-black text-emerald-800">₱{totalDue.toLocaleString("en-PH")}</p>
                </div>
              </div>
              <p className="mt-1 text-xs text-slate-600">Includes program fee and the required new-family Welcome Kit (₱{WELCOME_KIT_PRICE.toLocaleString("en-PH")}). Suggested 60% reservation payment: ₱{suggestedDownpayment.toLocaleString("en-PH")}.</p>
            </div>

            <div className="sm:col-span-2 lg:col-span-3 mt-2 flex items-center gap-3 border-b border-slate-100 pb-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0033A0] text-xs font-black text-white">3</span>
              <div><h3 className="text-sm font-extrabold text-[#002f76]">Payment and paperwork</h3><p className="text-[11px] text-slate-500">Record received payment details and confirm signed forms.</p></div>
            </div>
            <div className="sm:col-span-2 lg:col-span-3 rounded-2xl border border-slate-200 p-4">
              <label className="flex items-start gap-2 text-sm font-extrabold text-[#002f76]">
                <input type="checkbox" checked={recordPayment} onChange={(event) => {
                  const checked = event.target.checked;
                  setRecordPayment(checked);
                  setAmountPaid(checked ? String(suggestedDownpayment) : "");
                  setPaymentDate(manilaToday());
                }} className="mt-0.5 accent-emerald-700" />
                Record a payment already received
              </label>
              {recordPayment && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <label><span className={labelClass}>Amount received (₱) *</span><input required type="number" min="1" max={totalDue} step="0.01" value={amountPaid} onChange={(event) => setAmountPaid(event.target.value)} className={inputClass} /></label>
                  <label><span className={labelClass}>Payment method *</span><select required value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)} className={inputClass}><option>Cash</option><option>GCash</option><option>BDO Transfer</option><option>BPI Transfer</option><option>Other</option></select></label>
                  <label><span className={labelClass}>Reference number{paymentMethod === "Cash" ? " (if any)" : " *"}</span><input required={paymentMethod !== "Cash"} value={referenceNumber} onChange={(event) => setReferenceNumber(event.target.value)} className={inputClass} /></label>
                  <label><span className={labelClass}>Date paid *</span><input required type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className={inputClass} /></label>
                </div>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500">The entry will be saved as Reserved. Review it in Registrations and use the existing approval step to verify the payment.</p>
            </div>

            <label className="sm:col-span-2 lg:col-span-3 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">
              <input required type="checkbox" checked={formsReceived} onChange={(event) => setFormsReceived(event.target.checked)} className="mt-0.5 accent-amber-700" />
              I received the family’s signed registration and consent forms and am entering these details on their behalf.
            </label>
            <label className="sm:col-span-2 lg:col-span-3">
              <span className={labelClass}>Staff notes</span>
              <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} className={inputClass} placeholder="Optional notes for the registration record" />
            </label>
          </div>

          {error && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">{error}</div>}

          <div className="mt-5 flex flex-col-reverse justify-end gap-2 border-t border-slate-200 pt-4 sm:flex-row">
            <button type="button" onClick={onClose} disabled={submitting} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
            <button type="submit" disabled={submitting} className="rounded-xl bg-[#0033A0] px-5 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-[#002776] disabled:cursor-wait disabled:opacity-60">{submitting ? "Saving registration…" : "Save Manual Registration"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
