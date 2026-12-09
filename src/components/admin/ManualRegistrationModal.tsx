"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PROGRAM_SLOTS } from "@/data/landing";
import { WELCOME_KIT_PRICE } from "@/lib/payment-terms";
import { readReceipt, type ReceiptData, type ReceiptMethod } from "@/lib/receipt-ocr";
import { DatePickerField } from "@/components/ui/date-picker-field";

interface ManualRegistrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

const baseInputClass =
  "w-full rounded-[10px] border bg-white px-3.5 py-2.5 text-[13.5px] font-medium text-slate-900 placeholder:text-slate-400 outline-none transition-all focus:ring-2";
const normalInputClass = `${baseInputClass} border-slate-300 focus:border-[#0033A0] focus:ring-blue-100`;
const errorInputClass = `${baseInputClass} border-rose-500 bg-rose-50/50 text-rose-950 focus:border-rose-600 focus:ring-rose-100`;
const labelClass = "mb-1.5 block text-[12px] font-bold text-slate-700";

type SlotAvailability = {
  maxSlots: number;
  taken: number;
  available: number;
  closed?: boolean;
  time?: string;
};
type SlotAvailabilityByProgram = Record<string, Record<string, SlotAvailability>>;

type FieldKey =
  | "parentName"
  | "relationship"
  | "parentPhone"
  | "parentEmail"
  | "childFirstName"
  | "childLastName"
  | "dateOfBirth"
  | "gender"
  | "emergencyName"
  | "emergencyPhone"
  | "emergencyRelationship"
  | "program"
  | "classTime"
  | "amountPaid"
  | "processingFee"
  | "referenceNumber"
  | "paymentDate"
  | "formsReceived";

const DEFAULT_PROGRAM: keyof typeof PROGRAM_SLOTS = "creative-explorer";
const DEFAULT_CLASS_TIME = PROGRAM_SLOTS[DEFAULT_PROGRAM].classes[0]?.name || "";
const MAX_RECEIPT_BASE64_CHARS = 2_400_000;

interface UploadedReceiptSlot {
  base64: string;
  name: string;
  ocrLoading: boolean;
  ocrDone: boolean;
  ocrData: ReceiptData | null;
  ocrError?: string;
}

function mapReceiptMethodToOption(method: ReceiptMethod | null): string | null {
  if (method === "gcash") return "GCash";
  if (method === "bpi") return "BPI Transfer";
  if (method === "mari-bank") return "MariBank";
  return null;
}

function compressReceiptImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("Please upload a picture receipt (JPG, PNG, or WebP)."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the receipt image."));
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onerror = () => reject(new Error("That receipt image could not be opened."));
      img.onload = () => {
        const MAX_DIM = 1400;
        const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        const compressed = ctx
          ? (() => {
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              return canvas.toDataURL("image/jpeg", 0.75);
            })()
          : dataUrl;
        if (compressed.length > MAX_RECEIPT_BASE64_CHARS) {
          reject(new Error("Receipt image is still too large after compression. Try a cropped screenshot."));
          return;
        }
        resolve(compressed);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function aggregateReceiptFields(slots: (UploadedReceiptSlot | null)[]) {
  const active = slots.filter((slot): slot is UploadedReceiptSlot => Boolean(slot));
  const amounts = active
    .map((slot) => slot.ocrData?.amount)
    .filter((amount): amount is number => typeof amount === "number" && amount > 0);
  const totalAmount =
    amounts.length > 0 ? Math.round(amounts.reduce((sum, val) => sum + val, 0) * 100) / 100 : null;

  const grossAmounts = active
    .map((slot) => slot.ocrData?.grossAmount ?? slot.ocrData?.amount)
    .filter((amount): amount is number => typeof amount === "number" && amount > 0);
  const totalGross =
    grossAmounts.length > 0
      ? Math.round(grossAmounts.reduce((sum, val) => sum + val, 0) * 100) / 100
      : null;

  const detectedFees = active
    .map((slot) => slot.ocrData?.fee)
    .filter((fee): fee is number => typeof fee === "number" && fee > 0);
  const totalDetectedFee =
    detectedFees.length > 0
      ? Math.round(detectedFees.reduce((sum, val) => sum + val, 0) * 100) / 100
      : null;

  const seenRefs = new Set<string>();
  const references: string[] = [];
  for (const slot of active) {
    const ref = slot.ocrData?.reference?.trim();
    if (!ref) continue;
    const norm = ref.toLowerCase().replace(/\s+/g, "");
    if (!seenRefs.has(norm)) {
      seenRefs.add(norm);
      references.push(ref);
    }
  }

  const methods = Array.from(
    new Set(
      active
        .map((slot) => mapReceiptMethodToOption(slot.ocrData?.method ?? null))
        .filter((method): method is string => Boolean(method))
    )
  );
  const method =
    methods.length === 1
      ? methods[0]
      : methods.length > 1
      ? "Multiple / Split Transfer"
      : null;

  const dates = active
    .map((slot) => slot.ocrData?.date)
    .filter((date): date is string => Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date)))
    .sort();
  const latestDate = dates.length > 0 ? dates[dates.length - 1] : null;

  return {
    active,
    amounts,
    grossAmounts,
    totalAmount,
    totalGross,
    detectedFees,
    totalDetectedFee,
    references,
    method,
    latestDate,
  };
}

function manilaToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function ManualRegistrationModal({ isOpen, onClose, onSuccess }: ManualRegistrationModalProps) {
  const formRef = useRef<HTMLFormElement>(null);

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
  const [program, setProgram] = useState<keyof typeof PROGRAM_SLOTS>(DEFAULT_PROGRAM);
  const [classTime, setClassTime] = useState<string>(DEFAULT_CLASS_TIME);
  const welcomeKitOrdered = true;
  const [photoConsent, setPhotoConsent] = useState("no");
  const [formsReceived, setFormsReceived] = useState(false);
  const [recordPayment, setRecordPayment] = useState(false);
  const [amountPaid, setAmountPaid] = useState("");
  const [processingFee, setProcessingFee] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [paymentDate, setPaymentDate] = useState(manilaToday);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [duplicateConflict, setDuplicateConflict] = useState(false);
  const [receiptSlots, setReceiptSlots] = useState<(UploadedReceiptSlot | null)[]>([null, null]);
  const [previewReceiptUrl, setPreviewReceiptUrl] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [slotAvailability, setSlotAvailability] = useState<SlotAvailabilityByProgram | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const slot0InputRef = useRef<HTMLInputElement>(null);
  const slot1InputRef = useRef<HTMLInputElement>(null);
  const receiptsRef = useRef<(UploadedReceiptSlot | null)[]>([null, null]);
  const processingFeeRef = useRef<string>("");
  const receiptRunIdsRef = useRef<[number, number]>([0, 0]);
  const touchedPaymentFieldsRef = useRef({
    amount: false,
    fee: false,
    method: false,
    reference: false,
    date: false,
  });

  const programData = PROGRAM_SLOTS[program] as (typeof PROGRAM_SLOTS)[keyof typeof PROGRAM_SLOTS];
  const classOptions = useMemo(() => programData?.classes || [], [programData]);
  const programFee = programData?.rate || 0;
  const totalDue = programFee + WELCOME_KIT_PRICE;
  const numericAmountPaid = Number(amountPaid) || 0;
  const numericProcessingFee = Math.max(0, Number(processingFee) || 0);

  useEffect(() => {
    if (emergencySameAsParent) {
      setEmergencyName(parentName);
      setEmergencyPhone(parentPhone);
      setEmergencyRelationship(relationship || "Parent");
    }
  }, [emergencySameAsParent, parentName, parentPhone, relationship]);

  // Keep classTime aligned with a valid option of the active program
  useEffect(() => {
    if (!classOptions.some((c) => c.name === classTime) && classOptions[0]?.name) {
      setClassTime(classOptions[0].name);
    }
  }, [classOptions, classTime]);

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
  const slotsLeft = selectedSlot?.available ?? Math.max(0, slotMax - slotTaken);

  if (!isOpen) return null;

  function clearFieldError(key: FieldKey) {
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }

  function inputCls(key: FieldKey) {
    return fieldErrors[key] ? errorInputClass : normalInputClass;
  }

  function focusFirstInvalid(keys: FieldKey[]) {
    const firstKey = keys[0];
    if (!firstKey || !formRef.current) return;
    const target = formRef.current.querySelector<HTMLElement>(`[data-field="${firstKey}"]`);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      const focusable = target.matches("input, select, textarea, button")
        ? target
        : target.querySelector<HTMLElement>("input, select, textarea, button");
      focusable?.focus({ preventScroll: true });
    }
  }

  function validateForm(): {
    errors: Partial<Record<FieldKey, string>>;
    missingLabels: string[];
  } {
    const errors: Partial<Record<FieldKey, string>> = {};
    const missingLabels: string[] = [];

    const addErr = (key: FieldKey, label: string, msg: string) => {
      errors[key] = msg;
      missingLabels.push(label);
    };

    if (!parentName.trim()) {
      addErr("parentName", "Parent / Guardian full name", "Enter the parent or guardian's full name.");
    }
    if (!relationship.trim()) {
      addErr("relationship", "Relationship", "Select relationship.");
    }
    if (!parentPhone.trim()) {
      addErr("parentPhone", "Phone number", "Enter a contact phone number.");
    }
    if (parentEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parentEmail.trim())) {
      addErr("parentEmail", "Email format", "Enter a valid email address or leave it blank.");
    }
    if (!childFirstName.trim()) {
      addErr("childFirstName", "Child first name", "Enter the child's first name.");
    }
    if (!childLastName.trim()) {
      addErr("childLastName", "Child last name", "Enter the child's last name.");
    }
    if (!dateOfBirth) {
      addErr("dateOfBirth", "Date of birth", "Select the child's date of birth.");
    }
    if (!gender) {
      addErr("gender", "Gender", "Select Male or Female.");
    }

    if (!emergencySameAsParent) {
      if (!emergencyName.trim()) {
        addErr("emergencyName", "Emergency contact name", "Enter emergency contact's full name.");
      }
      if (!emergencyPhone.trim()) {
        addErr("emergencyPhone", "Emergency contact phone", "Enter emergency contact's phone.");
      }
      if (!emergencyRelationship.trim()) {
        addErr("emergencyRelationship", "Emergency relationship", "Enter relationship to child.");
      }
    }

    if (!program) {
      addErr("program", "Program", "Select a program.");
    }
    if (!classTime) {
      addErr("classTime", "Class / session", "Select a class session.");
    }

    if (recordPayment) {
      if (!Number.isFinite(numericAmountPaid) || numericAmountPaid <= 0 || numericAmountPaid > totalDue) {
        addErr(
          "amountPaid",
          "Amount received",
          `Enter an amount from ₱1 to ₱${totalDue.toLocaleString("en-PH")}.`
        );
      }
      const rawFeeNum = processingFee.trim() === "" ? 0 : Number(processingFee);
      if (!Number.isFinite(rawFeeNum) || rawFeeNum < 0 || rawFeeNum > 10_000) {
        addErr("processingFee", "Processing fee", "Enter ₱0 or a valid fee up to ₱10,000.");
      }
      if (paymentMethod !== "Cash" && !referenceNumber.trim()) {
        addErr("referenceNumber", "Reference number", "Enter the reference number for non-cash payment.");
      }
      if (!paymentDate) {
        addErr("paymentDate", "Date paid", "Select the payment date.");
      }
    }

    if (!formsReceived) {
      addErr("formsReceived", "Signed forms confirmation", "Confirm signed registration & consent forms were received.");
    }

    return { errors, missingLabels };
  }

  const syncPaymentFieldsFromSlots = (slots: (UploadedReceiptSlot | null)[], force = false) => {
    const { totalGross, totalDetectedFee, references, method, latestDate } = aggregateReceiptFields(slots);

    let effectiveFeeNum = Number(processingFeeRef.current) || 0;
    if (totalDetectedFee !== null && totalDetectedFee > 0 && (force || !touchedPaymentFieldsRef.current.fee)) {
      effectiveFeeNum = totalDetectedFee;
      const feeStr = String(totalDetectedFee);
      processingFeeRef.current = feeStr;
      setProcessingFee(feeStr);
      clearFieldError("processingFee");
    } else if (force && !totalDetectedFee) {
      effectiveFeeNum = 0;
      processingFeeRef.current = "";
      setProcessingFee("");
      clearFieldError("processingFee");
    }

    if (totalGross !== null && (force || !touchedPaymentFieldsRef.current.amount)) {
      const netAmount = Math.max(0, Math.round((totalGross - effectiveFeeNum) * 100) / 100);
      setAmountPaid(String(netAmount));
      clearFieldError("amountPaid");
    }
    if (references.length > 0 && (force || !touchedPaymentFieldsRef.current.reference)) {
      setReferenceNumber(references.join(" / "));
      clearFieldError("referenceNumber");
    }
    if (method && (force || !touchedPaymentFieldsRef.current.method)) {
      setPaymentMethod(method);
      if (method !== "Cash") clearFieldError("referenceNumber");
    }
    if (latestDate && (force || !touchedPaymentFieldsRef.current.date)) {
      setPaymentDate(latestDate);
      clearFieldError("paymentDate");
    }
  };

  const handleProcessingFeeChange = (rawVal: string) => {
    processingFeeRef.current = rawVal;
    touchedPaymentFieldsRef.current.fee = true;
    setProcessingFee(rawVal);
    clearFieldError("processingFee");

    const summary = aggregateReceiptFields(receiptsRef.current);
    if (summary.totalGross !== null) {
      const feeNum = Math.max(0, Number(rawVal) || 0);
      const netAmount = Math.max(0, Math.round((summary.totalGross - feeNum) * 100) / 100);
      touchedPaymentFieldsRef.current.amount = false;
      setAmountPaid(String(netAmount));
      clearFieldError("amountPaid");
    }
  };

  const processReceiptIntoSlot = async (slotIdx: 0 | 1, file: File) => {
    const runId = ++receiptRunIdsRef.current[slotIdx];
    touchedPaymentFieldsRef.current = {
      amount: false,
      fee: touchedPaymentFieldsRef.current.fee,
      method: false,
      reference: false,
      date: false,
    };
    try {
      const base64 = await compressReceiptImage(file);
      if (runId !== receiptRunIdsRef.current[slotIdx]) return;

      const initialSlot: UploadedReceiptSlot = {
        base64,
        name: file.name,
        ocrLoading: true,
        ocrDone: false,
        ocrData: null,
      };
      const loadingSlots = [...receiptsRef.current];
      loadingSlots[slotIdx] = initialSlot;
      receiptsRef.current = loadingSlots;
      setReceiptSlots(loadingSlots);

      let ocrData: ReceiptData | null = null;
      let ocrError = "";
      try {
        ocrData = await readReceipt(file, base64);
      } catch (err) {
        console.warn("[ManualRegistrationModal] Receipt OCR warning:", err);
        ocrError = "Could not extract text cleanly. Please verify payment fields below.";
        ocrData = { reference: "", amount: null, date: null, method: null };
      }

      if (runId !== receiptRunIdsRef.current[slotIdx]) return;

      const updatedSlots = [...receiptsRef.current];
      updatedSlots[slotIdx] = {
        ...initialSlot,
        ocrLoading: false,
        ocrDone: true,
        ocrData,
        ocrError: ocrError || undefined,
      };
      receiptsRef.current = updatedSlots;
      setReceiptSlots(updatedSlots);
      syncPaymentFieldsFromSlots(updatedSlots);
    } catch (err) {
      if (runId !== receiptRunIdsRef.current[slotIdx]) return;
      const message = err instanceof Error ? err.message : "Failed to load receipt image.";
      setError(message);
    }
  };

  const handleReceiptFilesSelected = (slotIdx: 0 | 1, fileList: FileList | null) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) {
      setError("Please choose picture files (JPG, PNG, or WebP screenshots) for payment receipts.");
      return;
    }
    if (imageFiles.length < files.length) {
      setError("Only picture receipts (JPG, PNG, WebP) are supported here.");
    } else {
      setError("");
    }

    if (slotIdx === 0 && imageFiles.length >= 2) {
      void processReceiptIntoSlot(0, imageFiles[0]);
      void processReceiptIntoSlot(1, imageFiles[1]);
      return;
    }

    void processReceiptIntoSlot(slotIdx, imageFiles[0]);
  };

  const handleRemoveReceiptSlot = (slotIdx: 0 | 1) => {
    receiptRunIdsRef.current[slotIdx] += 1;
    touchedPaymentFieldsRef.current = { amount: false, fee: false, method: false, reference: false, date: false };
    const next = [...receiptsRef.current];
    next[slotIdx] = null;
    receiptsRef.current = next;
    setReceiptSlots(next);

    const remaining = aggregateReceiptFields(next);
    if (remaining.active.length === 0) {
      processingFeeRef.current = "";
      setProcessingFee("");
      setAmountPaid(String(suggestedDownpayment));
      setPaymentMethod("Cash");
      setReferenceNumber("");
      setPaymentDate(manilaToday());
    } else {
      const feeNum = remaining.totalDetectedFee ?? 0;
      const feeStr = feeNum > 0 ? String(feeNum) : "";
      processingFeeRef.current = feeStr;
      setProcessingFee(feeStr);
      const net = remaining.totalGross !== null
        ? Math.max(0, Math.round((remaining.totalGross - feeNum) * 100) / 100)
        : suggestedDownpayment;
      setAmountPaid(String(net));
      setReferenceNumber(remaining.references.join(" / "));
      if (remaining.method) setPaymentMethod(remaining.method);
      if (remaining.latestDate) setPaymentDate(remaining.latestDate);
    }
  };

  const anyOcrLoading = receiptSlots.some((slot) => Boolean(slot?.ocrLoading));
  const receiptSummary = aggregateReceiptFields(receiptSlots);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    if (anyOcrLoading) {
      setError("Please wait a moment while receipt details are still being read.");
      return;
    }

    const { errors, missingLabels } = validateForm();
    const errorKeys = Object.keys(errors) as FieldKey[];
    if (errorKeys.length > 0) {
      setFieldErrors(errors);
      setError(`Please complete / check the highlighted field${errorKeys.length > 1 ? "s" : ""}: ${missingLabels.join(", ")}.`);
      focusFirstInvalid(errorKeys);
      return;
    }

    setFieldErrors({});
    if (!Number.isFinite(programFee) || programFee <= 0 || !Number.isFinite(totalDue) || totalDue <= 0) {
      setError("Program fee configuration could not be resolved. Please select another program.");
      return;
    }

    const attachedReceipts = receiptSlots.filter((slot): slot is UploadedReceiptSlot => Boolean(slot));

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
          processingFee: recordPayment && numericProcessingFee > 0 ? numericProcessingFee : 0,
          referenceNumber: recordPayment ? referenceNumber.trim() : "",
          paymentDate: recordPayment ? paymentDate : undefined,
          paidOn: recordPayment ? `${paymentDate}T12:00:00+08:00` : undefined,
          allowDuplicate,
          receiptBase64List: recordPayment && attachedReceipts.length > 0 ? attachedReceipts.map((r) => r.base64) : undefined,
          receiptEntries:
            recordPayment && attachedReceipts.length > 0
              ? attachedReceipts.map((r) => ({
                  method: mapReceiptMethodToOption(r.ocrData?.method ?? null) || paymentMethod,
                  amount: r.ocrData?.amount ?? null,
                  referenceNumber: r.ocrData?.reference?.trim() || "",
                  paymentDate: r.ocrData?.date || null,
                }))
              : undefined,
          notes: [
            "[Admin Manual Registration]",
            "Signed registration and consent forms received in person.",
            recordPayment && numericProcessingFee > 0
              ? `Excluded ₱${numericProcessingFee.toLocaleString("en-PH")} processing/transfer fee from net tuition.`
              : "",
            notes.trim(),
          ].filter(Boolean).join(" "),
        }),
      });
      const result = await response.json();
      if (!response.ok || result.error) {
        setDuplicateConflict(Boolean(result.duplicateRegistrationId));
        throw new Error(result.error || "Could not save the registration.");
      }

      const registrationId = result.data?.id;
      onSuccess(
        `Manual registration saved for ${childFirstName.trim()} ${childLastName.trim()}${recordPayment ? ` with ₱${numericAmountPaid.toLocaleString("en-PH")} payment details` : ""}${registrationId ? ` (ID ${registrationId})` : ""}. Review the payment in Registrations before marking it verified.`
      );
      receiptsRef.current = [null, null];
      processingFeeRef.current = "";
      setReceiptSlots([null, null]);
      setRecordPayment(false);
      setAmountPaid("");
      setProcessingFee("");
      setPaymentMethod("Cash");
      setReferenceNumber("");
      setPaymentDate(manilaToday());
      setAllowDuplicate(false);
      setDuplicateConflict(false);
      onClose();
    } catch (submitError) {
      const msg = submitError instanceof Error ? submitError.message : "Could not save the registration.";
      setError(msg);
      const lower = msg.toLowerCase();
      const serverFieldErrs: Partial<Record<FieldKey, string>> = {};
      if (lower.includes("parent or guardian")) serverFieldErrs.parentName = msg;
      if (lower.includes("child") && lower.includes("name")) {
        serverFieldErrs.childFirstName = msg;
        serverFieldErrs.childLastName = msg;
      }
      if (lower.includes("emergency contact")) serverFieldErrs.emergencyName = msg;
      if (lower.includes("email")) serverFieldErrs.parentEmail = msg;
      const keys = Object.keys(serverFieldErrs) as FieldKey[];
      if (keys.length > 0) {
        setFieldErrors(serverFieldErrs);
        focusFirstInvalid(keys);
      } else {
        formRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fieldErrorCount = Object.keys(fieldErrors).length;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-3 sm:p-6" role="presentation">
      <div
        className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-[22px] border border-[#cbdcf6] bg-white shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-registration-title"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#dbe7fb] bg-gradient-to-r from-[#002f76] via-[#003ea8] to-[#1a5fd4] px-6 py-5 text-white">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-[#ffd84d]">
              Staff Use · No Parent Login Required
            </span>
            <h2 id="manual-registration-title" className="mt-1.5 text-[21px] font-black tracking-tight text-white">
              Manually Add a Family
            </h2>
            <p className="mt-0.5 text-[12.5px] font-medium text-blue-100">
              Fields marked <span className="font-black text-[#ffd84d]">*</span> are required. Missing items will highlight automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-xl leading-none text-white transition-colors hover:bg-white/25 cursor-pointer"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Form Body */}
        <form ref={formRef} noValidate onSubmit={handleSubmit} className="overflow-y-auto px-5 py-5 sm:px-7 space-y-6">
          {/* Top Error Summary Banner (always visible if scrolled to top or triggered) */}
          {error && (
            <div
              role="alert"
              className="rounded-[12px] border-2 border-rose-300 bg-rose-50 px-4 py-3 text-[13px] font-bold text-rose-900 flex items-start gap-2.5"
            >
              <span className="text-base leading-none mt-0.5">⚠️</span>
              <div className="flex-1">
                <p>{error}</p>
                {fieldErrorCount > 0 && (
                  <p className="mt-1 text-[11.5px] font-semibold text-rose-700">
                    Scroll check: {fieldErrorCount} field{fieldErrorCount > 1 ? "s are" : " is"} highlighted in red below.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* SECTION 1: FAMILY & CHILD DETAILS */}
          <section className="rounded-[16px] border border-slate-200 bg-slate-50/45 p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-3 border-b border-slate-200/80 pb-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0033A0] text-xs font-black text-white shadow-xs">
                1
              </span>
              <div>
                <h3 className="text-[14.5px] font-extrabold text-[#002f76]">Family and child details</h3>
                <p className="text-[11.5px] text-slate-500">Contact information, child profile, and emergency contact.</p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="sm:col-span-2" data-field="parentName">
                <label className={labelClass}>
                  Parent / Guardian full name <span className="text-rose-600">*</span>
                </label>
                <input
                  value={parentName}
                  onChange={(e) => {
                    setParentName(e.target.value);
                    clearFieldError("parentName");
                  }}
                  placeholder="e.g. Maria Santos"
                  className={inputCls("parentName")}
                  autoComplete="name"
                />
                {fieldErrors.parentName && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.parentName}</p>}
              </div>

              <div data-field="relationship">
                <label className={labelClass}>
                  Relationship <span className="text-rose-600">*</span>
                </label>
                <select
                  value={relationship}
                  onChange={(e) => {
                    setRelationship(e.target.value);
                    clearFieldError("relationship");
                  }}
                  className={inputCls("relationship")}
                >
                  <option>Mother</option>
                  <option>Father</option>
                  <option>Guardian</option>
                  <option>Grandparent</option>
                  <option>Other</option>
                </select>
                {fieldErrors.relationship && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.relationship}</p>}
              </div>

              <div data-field="parentPhone">
                <label className={labelClass}>
                  Phone number <span className="text-rose-600">*</span>
                </label>
                <input
                  type="tel"
                  value={parentPhone}
                  onChange={(e) => {
                    setParentPhone(e.target.value);
                    clearFieldError("parentPhone");
                  }}
                  placeholder="e.g. 0917 123 4567"
                  className={inputCls("parentPhone")}
                  autoComplete="tel"
                />
                {fieldErrors.parentPhone && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.parentPhone}</p>}
              </div>

              <div data-field="parentEmail">
                <label className={labelClass}>Email (optional)</label>
                <input
                  type="email"
                  value={parentEmail}
                  onChange={(e) => {
                    setParentEmail(e.target.value);
                    clearFieldError("parentEmail");
                  }}
                  placeholder="No email? Leave blank."
                  className={inputCls("parentEmail")}
                  autoComplete="email"
                />
                {fieldErrors.parentEmail && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.parentEmail}</p>}
              </div>

              <div>
                <label className={labelClass}>Facebook name or link</label>
                <input
                  value={facebook}
                  onChange={(e) => setFacebook(e.target.value)}
                  placeholder="Optional"
                  className={normalInputClass}
                />
              </div>

              <div data-field="childFirstName">
                <label className={labelClass}>
                  Child first name <span className="text-rose-600">*</span>
                </label>
                <input
                  value={childFirstName}
                  onChange={(e) => {
                    setChildFirstName(e.target.value);
                    clearFieldError("childFirstName");
                  }}
                  placeholder="First name"
                  className={inputCls("childFirstName")}
                />
                {fieldErrors.childFirstName && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.childFirstName}</p>}
              </div>

              <div data-field="childLastName">
                <label className={labelClass}>
                  Child last name <span className="text-rose-600">*</span>
                </label>
                <input
                  value={childLastName}
                  onChange={(e) => {
                    setChildLastName(e.target.value);
                    clearFieldError("childLastName");
                  }}
                  placeholder="Last name"
                  className={inputCls("childLastName")}
                />
                {fieldErrors.childLastName && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.childLastName}</p>}
              </div>

              <div>
                <label className={labelClass}>Nickname</label>
                <input
                  value={childNickname}
                  onChange={(e) => setChildNickname(e.target.value)}
                  placeholder="Optional"
                  className={normalInputClass}
                />
              </div>

              <div data-field="dateOfBirth">
                <label className={labelClass}>
                  Date of birth <span className="text-rose-600">*</span>
                </label>
                <DatePickerField
                  value={dateOfBirth}
                  onChange={(date) => {
                    setDateOfBirth(date);
                    clearFieldError("dateOfBirth");
                  }}
                  className={inputCls("dateOfBirth")}
                />
                {fieldErrors.dateOfBirth && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.dateOfBirth}</p>}
              </div>

              <div data-field="gender">
                <label className={labelClass}>
                  Gender <span className="text-rose-600">*</span>
                </label>
                <select
                  value={gender}
                  onChange={(e) => {
                    setGender(e.target.value);
                    clearFieldError("gender");
                  }}
                  className={inputCls("gender")}
                >
                  <option value="">Select gender…</option>
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                </select>
                {fieldErrors.gender && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.gender}</p>}
              </div>

              <div>
                <label className={labelClass}>
                  Photo consent <span className="text-rose-600">*</span>
                </label>
                <select
                  value={photoConsent}
                  onChange={(e) => setPhotoConsent(e.target.value)}
                  className={normalInputClass}
                >
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </div>

              <div>
                <label className={labelClass}>Favorite song</label>
                <input value={favoriteSong} onChange={(e) => setFavoriteSong(e.target.value)} className={normalInputClass} />
              </div>
              <div>
                <label className={labelClass}>Favorite color</label>
                <input value={favoriteColor} onChange={(e) => setFavoriteColor(e.target.value)} className={normalInputClass} />
              </div>
              <div>
                <label className={labelClass}>Favorite character</label>
                <input value={favoriteCharacter} onChange={(e) => setFavoriteCharacter(e.target.value)} className={normalInputClass} />
              </div>

              <div className="sm:col-span-2 lg:col-span-3">
                <label className={labelClass}>Health profile, allergies, or special needs</label>
                <textarea
                  value={healthProfile}
                  onChange={(e) => setHealthProfile(e.target.value)}
                  rows={2}
                  placeholder="Optional — note any allergies, dietary restrictions, or medical notes"
                  className={normalInputClass}
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-3 rounded-[12px] border border-slate-200 bg-white p-3.5">
                <label className="flex items-center gap-2.5 text-[13px] font-extrabold text-[#002f76] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!emergencySameAsParent}
                    onChange={(e) => setEmergencySameAsParent(!e.target.checked)}
                    className="h-4 w-4 accent-[#0033A0]"
                  />
                  <span>Emergency contact is someone else</span>
                </label>
                {!emergencySameAsParent && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <div data-field="emergencyName">
                      <label className={labelClass}>
                        Emergency contact name <span className="text-rose-600">*</span>
                      </label>
                      <input
                        value={emergencyName}
                        onChange={(e) => {
                          setEmergencyName(e.target.value);
                          clearFieldError("emergencyName");
                        }}
                        className={inputCls("emergencyName")}
                      />
                      {fieldErrors.emergencyName && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.emergencyName}</p>}
                    </div>
                    <div data-field="emergencyPhone">
                      <label className={labelClass}>
                        Emergency contact phone <span className="text-rose-600">*</span>
                      </label>
                      <input
                        type="tel"
                        value={emergencyPhone}
                        onChange={(e) => {
                          setEmergencyPhone(e.target.value);
                          clearFieldError("emergencyPhone");
                        }}
                        className={inputCls("emergencyPhone")}
                      />
                      {fieldErrors.emergencyPhone && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.emergencyPhone}</p>}
                    </div>
                    <div data-field="emergencyRelationship">
                      <label className={labelClass}>
                        Relationship <span className="text-rose-600">*</span>
                      </label>
                      <input
                        value={emergencyRelationship}
                        onChange={(e) => {
                          setEmergencyRelationship(e.target.value);
                          clearFieldError("emergencyRelationship");
                        }}
                        className={inputCls("emergencyRelationship")}
                      />
                      {fieldErrors.emergencyRelationship && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.emergencyRelationship}</p>}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* SECTION 2: PROGRAM & SESSION */}
          <section className="rounded-[16px] border border-slate-200 bg-slate-50/45 p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-3 border-b border-slate-200/80 pb-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0033A0] text-xs font-black text-white shadow-xs">
                2
              </span>
              <div>
                <h3 className="text-[14.5px] font-extrabold text-[#002f76]">Program and session</h3>
                <p className="text-[11.5px] text-slate-500">Pick the program, select an available class session, and review fees.</p>
              </div>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div data-field="program">
                  <label className={labelClass}>
                    Program <span className="text-rose-600">*</span>
                  </label>
                  <select
                    value={program}
                    onChange={(e) => {
                      const nextProgram = e.target.value as keyof typeof PROGRAM_SLOTS;
                      setProgram(nextProgram);
                      setClassTime(PROGRAM_SLOTS[nextProgram].classes[0]?.name || "");
                      clearFieldError("program");
                      clearFieldError("classTime");
                    }}
                    className={inputCls("program")}
                  >
                    {Object.entries(PROGRAM_SLOTS).map(([key, item]) => (
                      <option key={key} value={key}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Live Class Availability Summary Pill */}
                <div
                  aria-live="polite"
                  className={`rounded-[12px] border px-4 py-2.5 flex items-center justify-between gap-3 ${
                    loadingSlots
                      ? "border-blue-200 bg-blue-50/70"
                      : !selectedSlot
                      ? "border-slate-200 bg-white"
                      : selectedSlot.closed || slotsLeft <= 0
                      ? "border-rose-300 bg-rose-50"
                      : slotsLeft <= 2
                      ? "border-amber-300 bg-amber-50"
                      : "border-emerald-300 bg-emerald-50"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">
                      Selected Session
                    </p>
                    <p className="truncate text-[13px] font-extrabold text-[#002f76]">
                      {classTime || "None selected"}
                      {selectedClass?.time || selectedSlot?.time
                        ? ` · ${selectedSlot?.time || selectedClass?.time}`
                        : ""}
                    </p>
                  </div>
                  {loadingSlots ? (
                    <span className="shrink-0 rounded-full border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-bold text-blue-800">
                      Checking…
                    </span>
                  ) : selectedSlot ? (
                    <span
                      className={`shrink-0 rounded-full border bg-white px-2.5 py-1 text-[11px] font-black ${
                        selectedSlot.closed || slotsLeft <= 0
                          ? "border-rose-300 text-rose-800"
                          : slotsLeft <= 2
                          ? "border-amber-300 text-amber-900"
                          : "border-emerald-300 text-emerald-800"
                      }`}
                    >
                      {selectedSlot.closed
                        ? "Closed"
                        : slotsLeft <= 0
                        ? "Full (0 left)"
                        : `${slotsLeft} / ${slotMax} left`}
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600">
                      Max {slotMax || "—"} slots
                    </span>
                  )}
                </div>
              </div>

              {/* Visual Session Picker Cards */}
              <div data-field="classTime" className="space-y-2">
                <label className={labelClass}>
                  Class / session <span className="text-rose-600">*</span>
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {classOptions.map((item) => {
                    const slot = slotAvailability?.[program]?.[item.name];
                    const max = slot?.maxSlots ?? item.maxSlots;
                    const taken = slot?.taken ?? 0;
                    const left = slot?.available ?? Math.max(0, max - taken);
                    const pct = max > 0 ? Math.min(100, Math.round((taken / max) * 100)) : 0;
                    const isSelected = classTime === item.name;
                    const isClosedOrFull = Boolean(slot?.closed) || (slot ? left <= 0 : false);

                    return (
                      <button
                        key={item.name}
                        type="button"
                        onClick={() => {
                          setClassTime(item.name);
                          clearFieldError("classTime");
                        }}
                        className={`group rounded-[12px] border-2 p-3 text-left transition-all cursor-pointer ${
                          isSelected
                            ? "border-[#0033A0] bg-white shadow-[0_4px_14px_rgba(0,51,160,0.12)] ring-2 ring-blue-100"
                            : "border-slate-200 bg-white/85 hover:border-blue-300 hover:bg-white"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[13px] font-black text-[#002f76] leading-snug">
                              {item.name}
                            </p>
                            <p className="mt-0.5 text-[11.5px] font-semibold text-slate-500">
                              {slot?.time || item.time || "Schedule TBD"}
                            </p>
                          </div>
                          <span
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                              isSelected
                                ? "border-[#0033A0] bg-[#0033A0]"
                                : "border-slate-300 bg-white"
                            }`}
                          >
                            {isSelected && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                          </span>
                        </div>

                        <div className="mt-2.5 space-y-1">
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full transition-all ${
                                isClosedOrFull
                                  ? "bg-rose-500"
                                  : left <= 2
                                  ? "bg-amber-500"
                                  : "bg-emerald-500"
                              }`}
                              style={{ width: `${slot ? pct : 0}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10.5px] font-bold">
                            <span
                              className={
                                isClosedOrFull
                                  ? "text-rose-700"
                                  : left <= 2
                                  ? "text-amber-700"
                                  : "text-emerald-700"
                              }
                            >
                              {loadingSlots
                                ? "Checking slots…"
                                : slot?.closed
                                ? "Registration closed"
                                : slot
                                ? left <= 0
                                  ? "Full · 0 left"
                                  : `${left} of ${max} left`
                                : `${max} capacity`}
                            </span>
                            {slot && (
                              <span className="text-slate-400 font-semibold">{taken} taken</span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {fieldErrors.classTime && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.classTime}</p>}
                {selectedSlot && (selectedSlot.closed || slotsLeft <= 0) && (
                  <p className="mt-1.5 rounded-[10px] border border-blue-200 bg-blue-50/90 px-3 py-2 text-[11.5px] font-bold text-[#002f76]">
                    Admin bypass enabled — you can still save a manual registration even when this adventure or class is closed or full.
                  </p>
                )}
              </div>

              {/* Fee Summary Card */}
              <div className="rounded-[12px] border border-emerald-200 bg-emerald-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-black uppercase tracking-wider text-emerald-900">
                      Program Rate + Welcome Kit
                    </p>
                    <p className="mt-0.5 text-[13.5px] font-bold text-slate-800">
                      ₱{programFee.toLocaleString("en-PH")} program fee + ₱{WELCOME_KIT_PRICE.toLocaleString("en-PH")} Welcome Kit
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10.5px] font-black uppercase tracking-wider text-emerald-900">
                      Registration Total
                    </p>
                    <p className="text-[22px] font-black text-emerald-800 leading-tight">
                      ₱{totalDue.toLocaleString("en-PH")}
                    </p>
                  </div>
                </div>
                <p className="mt-1.5 text-[11.5px] font-medium text-emerald-900/80">
                  Suggested 60% reservation downpayment: <strong>₱{suggestedDownpayment.toLocaleString("en-PH")}</strong>
                </p>
              </div>
            </div>
          </section>

          {/* SECTION 3: PAYMENT & PAPERWORK */}
          <section className="rounded-[16px] border border-slate-200 bg-slate-50/45 p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-3 border-b border-slate-200/80 pb-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0033A0] text-xs font-black text-white shadow-xs">
                3
              </span>
              <div>
                <h3 className="text-[14.5px] font-extrabold text-[#002f76]">Payment and paperwork</h3>
                <p className="text-[11.5px] text-slate-500">Record received payment details and confirm signed forms.</p>
              </div>
            </div>

            <div className="rounded-[12px] border border-slate-200 bg-white p-4">
              <label className="flex items-start gap-2.5 text-[13.5px] font-extrabold text-[#002f76] cursor-pointer">
                <input
                  type="checkbox"
                  checked={recordPayment}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setRecordPayment(checked);
                    if (checked) {
                      const feeNum = receiptSummary.totalDetectedFee ?? (Number(processingFeeRef.current) || 0);
                      if (receiptSummary.totalDetectedFee && !touchedPaymentFieldsRef.current.fee) {
                        const feeStr = String(receiptSummary.totalDetectedFee);
                        processingFeeRef.current = feeStr;
                        setProcessingFee(feeStr);
                      }
                      if (receiptSummary.totalGross !== null) {
                        const net = Math.max(0, Math.round((receiptSummary.totalGross - feeNum) * 100) / 100);
                        setAmountPaid(String(net));
                      } else {
                        setAmountPaid(String(suggestedDownpayment));
                      }
                      if (receiptSummary.latestDate) setPaymentDate(receiptSummary.latestDate);
                      else setPaymentDate(manilaToday());
                    } else {
                      processingFeeRef.current = "";
                      setProcessingFee("");
                      setAmountPaid("");
                      setPaymentDate(manilaToday());
                      clearFieldError("amountPaid");
                      clearFieldError("processingFee");
                      clearFieldError("referenceNumber");
                      clearFieldError("paymentDate");
                    }
                  }}
                  className="mt-0.5 h-4 w-4 accent-emerald-700"
                />
                <span>Record a payment already received</span>
              </label>

              {recordPayment && (
                <div className="mt-4 space-y-4">
                  {/* Up to 2 receipt screenshots with automatic OCR extraction */}
                  <div className="rounded-[10px] border border-slate-200 bg-slate-50/75 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                      <div>
                        <p className="text-[12px] font-extrabold text-[#002f76]">
                          Payment receipt pictures (optional · up to 2 receipts)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Upload 1 or 2 screenshots — amount, method, reference, and date auto-extract and sum automatically.
                        </p>
                      </div>
                      {receiptSummary.totalGross !== null && (
                        <button
                          type="button"
                          onClick={() => {
                            touchedPaymentFieldsRef.current = { amount: false, fee: false, method: false, reference: false, date: false };
                            syncPaymentFieldsFromSlots(receiptSlots, true);
                          }}
                          className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-[#0033A0] hover:bg-blue-100 cursor-pointer"
                        >
                          ↻ Re-apply OCR details
                        </button>
                      )}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      {([0, 1] as const).map((slotIdx) => {
                        const slot = receiptSlots[slotIdx];
                        const inputRef = slotIdx === 0 ? slot0InputRef : slot1InputRef;
                        const detectedMethodLabel = mapReceiptMethodToOption(slot?.ocrData?.method ?? null);
                        const hasDetectedAny = Boolean(
                          slot?.ocrData &&
                            (slot.ocrData.amount || slot.ocrData.reference || slot.ocrData.method || slot.ocrData.date)
                        );
                        return (
                          <div
                            key={slotIdx}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => {
                              e.preventDefault();
                              handleReceiptFilesSelected(slotIdx, e.dataTransfer.files);
                            }}
                            className={`rounded-[10px] border p-3 transition-colors ${
                              slot
                                ? "border-slate-200 bg-white shadow-2xs"
                                : "border-dashed border-slate-300 bg-white/80 hover:border-[#0033A0]/60"
                            }`}
                          >
                            <input
                              ref={inputRef}
                              type="file"
                              accept="image/*"
                              multiple={slotIdx === 0}
                              className="hidden"
                              onChange={(e) => {
                                handleReceiptFilesSelected(slotIdx, e.target.files);
                                e.target.value = "";
                              }}
                            />

                            {!slot ? (
                              <button
                                type="button"
                                onClick={() => inputRef.current?.click()}
                                className="flex w-full items-center gap-3 text-left cursor-pointer group"
                              >
                                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-lg text-[#0033A0] group-hover:bg-blue-100">
                                  {slotIdx === 0 ? "🧾" : "➕"}
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block text-[12px] font-extrabold text-[#002f76]">
                                    {slotIdx === 0 ? "Upload Receipt 1" : "Add Receipt 2 (Optional)"}
                                  </span>
                                  <span className="block text-[11px] text-slate-500">
                                    {slotIdx === 0
                                      ? "Click or drop 1–2 pictures here"
                                      : "For split payments (2nd screenshot)"}
                                  </span>
                                </span>
                              </button>
                            ) : (
                              <div className="space-y-2">
                                <div className="flex items-start gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => setPreviewReceiptUrl(slot.base64)}
                                    title="Click to enlarge receipt"
                                    className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 cursor-pointer hover:opacity-90"
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={slot.base64}
                                      alt={`Receipt ${slotIdx + 1}`}
                                      className="h-full w-full object-cover"
                                    />
                                  </button>
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-[12px] font-extrabold text-slate-800">
                                      Receipt {slotIdx + 1}: {slot.name}
                                    </p>
                                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setPreviewReceiptUrl(slot.base64)}
                                        className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                                      >
                                        View
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => inputRef.current?.click()}
                                        className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10.5px] font-bold text-[#0033A0] hover:bg-blue-100 cursor-pointer"
                                      >
                                        Replace
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveReceiptSlot(slotIdx)}
                                        className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10.5px] font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
                                      >
                                        Remove
                                      </button>
                                    </div>
                                  </div>
                                </div>

                                {slot.ocrLoading ? (
                                  <div className="flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-bold text-[#0033A0]">
                                    <span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-[#0033A0] border-t-transparent" />
                                    <span>Reading receipt with OCR…</span>
                                  </div>
                                ) : hasDetectedAny ? (
                                  <div className="flex flex-wrap items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2 py-1.5 text-[10.5px] font-bold text-emerald-900">
                                    <span>✨ Extracted:</span>
                                    {slot.ocrData?.amount != null && slot.ocrData.amount > 0 && (
                                      <span className="rounded bg-white px-1.5 py-0.5 border border-emerald-200">
                                        ₱{slot.ocrData.amount.toLocaleString("en-PH")}
                                        {slot.ocrData.fee ? ` (-₱${slot.ocrData.fee} fee)` : ""}
                                      </span>
                                    )}
                                    {detectedMethodLabel && (
                                      <span className="rounded bg-white px-1.5 py-0.5 border border-emerald-200">
                                        {detectedMethodLabel}
                                      </span>
                                    )}
                                    {slot.ocrData?.reference && (
                                      <span className="rounded bg-white px-1.5 py-0.5 border border-emerald-200 font-mono">
                                        Ref {slot.ocrData.reference}
                                      </span>
                                    )}
                                    {slot.ocrData?.date && (
                                      <span className="rounded bg-white px-1.5 py-0.5 border border-emerald-200">
                                        {slot.ocrData.date}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10.5px] font-semibold text-amber-800">
                                    {slot.ocrError || "Image ready · verify payment fields below"}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <div data-field="amountPaid">
                        <label className={labelClass}>
                          Amount received (₱) <span className="text-rose-600">*</span>
                        </label>
                        <input
                          type="number"
                          min="1"
                          max={totalDue}
                          step="0.01"
                          value={amountPaid}
                          onChange={(e) => {
                            touchedPaymentFieldsRef.current.amount = true;
                            setAmountPaid(e.target.value);
                            clearFieldError("amountPaid");
                          }}
                          className={inputCls("amountPaid")}
                        />
                        {receiptSummary.totalGross !== null ? (
                          <p className="mt-1 text-[10.5px] font-semibold text-emerald-700">
                            {receiptSummary.grossAmounts.length >= 2
                              ? `Receipts: ${receiptSummary.grossAmounts.map((a) => `₱${a.toLocaleString("en-PH")}`).join(" + ")}`
                              : `Receipt: ₱${receiptSummary.totalGross.toLocaleString("en-PH")}`}
                            {numericProcessingFee > 0
                              ? ` − ₱${numericProcessingFee.toLocaleString("en-PH")} fee = ₱${Math.max(0, Math.round((receiptSummary.totalGross - numericProcessingFee) * 100) / 100).toLocaleString("en-PH")}`
                              : ""}
                          </p>
                        ) : null}
                        {fieldErrors.amountPaid && <p className="mt-1 text-[11px] font-bold text-rose-600">⚠ {fieldErrors.amountPaid}</p>}
                      </div>

                      <div data-field="processingFee">
                        <label className={labelClass}>
                          Processing / bank fee (₱)
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="10000"
                          step="0.01"
                          value={processingFee}
                          onChange={(e) => handleProcessingFeeChange(e.target.value)}
                          placeholder="0 (auto-deducts from OCR)"
                          className={inputCls("processingFee")}
                        />
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          {[0, 10, 15, 20, 25, 30].map((preset) => {
                            const activePreset = (Number(processingFee) || 0) === preset;
                            return (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => handleProcessingFeeChange(preset === 0 ? "" : String(preset))}
                                className={`rounded-md border px-1.5 py-0.5 text-[10.5px] font-bold transition-colors cursor-pointer ${
                                  activePreset
                                    ? "border-[#0033A0] bg-[#0033A0] text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                                }`}
                              >
                                {preset === 0 ? "No fee" : `-₱${preset}`}
                              </button>
                            );
                          })}
                          {receiptSummary.totalGross === null && numericProcessingFee > 0 && numericAmountPaid > numericProcessingFee && (
                            <button
                              type="button"
                              onClick={() => {
                                const deducted = Math.max(0, Math.round((numericAmountPaid - numericProcessingFee) * 100) / 100);
                                setAmountPaid(String(deducted));
                                clearFieldError("amountPaid");
                              }}
                              className="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10.5px] font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                            >
                              Subtract ₱{numericProcessingFee.toLocaleString("en-PH")} now
                            </button>
                          )}
                        </div>
                        {fieldErrors.processingFee && <p className="mt-1 text-[11px] font-bold text-rose-600">⚠ {fieldErrors.processingFee}</p>}
                      </div>

                      <div>
                        <label className={labelClass}>
                          Payment method <span className="text-rose-600">*</span>
                        </label>
                        <select
                          value={paymentMethod}
                          onChange={(e) => {
                            touchedPaymentFieldsRef.current.method = true;
                            setPaymentMethod(e.target.value);
                            if (e.target.value === "Cash") clearFieldError("referenceNumber");
                          }}
                          className={normalInputClass}
                        >
                          <option value="Cash">Cash</option>
                          <option value="GCash">GCash</option>
                          <option value="BDO Transfer">BDO Transfer</option>
                          <option value="BPI Transfer">BPI Transfer</option>
                          <option value="MariBank">MariBank</option>
                          <option value="Multiple / Split Transfer">Multiple / Split Transfer</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div data-field="referenceNumber">
                        <label className={labelClass}>
                          Reference number{paymentMethod === "Cash" ? " (if any)" : " *"}
                        </label>
                        <input
                          value={referenceNumber}
                          onChange={(e) => {
                            touchedPaymentFieldsRef.current.reference = true;
                            setReferenceNumber(e.target.value);
                            clearFieldError("referenceNumber");
                          }}
                          placeholder={receiptSummary.active.length === 2 ? "e.g. Ref 1 / Ref 2" : "Transaction ref #"}
                          className={inputCls("referenceNumber")}
                        />
                        {fieldErrors.referenceNumber && <p className="mt-1 text-[11px] font-bold text-rose-600">⚠ {fieldErrors.referenceNumber}</p>}
                      </div>
                      <div data-field="paymentDate">
                        <label className={labelClass}>
                          Date paid <span className="text-rose-600">*</span>
                        </label>
                        <DatePickerField
                          value={paymentDate}
                          onChange={(date) => {
                            touchedPaymentFieldsRef.current.date = true;
                            setPaymentDate(date);
                            clearFieldError("paymentDate");
                          }}
                          className={inputCls("paymentDate")}
                        />
                        {fieldErrors.paymentDate && <p className="mt-1 text-[11px] font-bold text-rose-600">⚠ {fieldErrors.paymentDate}</p>}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <p className="mt-2.5 text-[11.5px] leading-relaxed text-slate-500">
                The entry will be saved as Reserved. Review it in Registrations and use the existing approval step to verify the payment.
              </p>
            </div>

            <div data-field="formsReceived">
              <label
                className={`flex items-start gap-2.5 rounded-[12px] border-2 p-3.5 text-[12.5px] font-semibold leading-relaxed cursor-pointer transition-colors ${
                  fieldErrors.formsReceived
                    ? "border-rose-500 bg-rose-50 text-rose-950"
                    : "border-amber-200 bg-amber-50/90 text-amber-950"
                }`}
              >
                <input
                  type="checkbox"
                  checked={formsReceived}
                  onChange={(e) => {
                    setFormsReceived(e.target.checked);
                    clearFieldError("formsReceived");
                  }}
                  className="mt-0.5 h-4 w-4 accent-amber-700"
                />
                <span>
                  I received the family’s signed registration and consent forms and am entering these details on their behalf.{" "}
                  <span className="text-rose-600 font-black">*</span>
                </span>
              </label>
              {fieldErrors.formsReceived && <p className="mt-1 text-[11.5px] font-bold text-rose-600">⚠ {fieldErrors.formsReceived}</p>}
            </div>

            <div>
              <label className={labelClass}>Staff notes</label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                className={normalInputClass}
                placeholder="Optional notes for the registration record"
              />
            </div>

            <label
              className={`flex items-start gap-2.5 rounded-[10px] border px-3.5 py-2.5 text-[12px] font-bold cursor-pointer transition-colors ${
                duplicateConflict || allowDuplicate
                  ? "border-blue-300 bg-blue-50/90 text-[#002f76]"
                  : "border-slate-200 bg-white text-slate-600"
              }`}
            >
              <input
                type="checkbox"
                checked={allowDuplicate}
                onChange={(e) => setAllowDuplicate(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#0033A0]"
              />
              <span>
                Bypass duplicate child check (allow saving even if this child has an existing entry for this adventure)
              </span>
            </label>
          </section>

          {error && (
            <div role="alert" className="rounded-[12px] border-2 border-rose-300 bg-rose-50 px-4 py-3 text-[13px] font-bold text-rose-900 space-y-2">
              <p>⚠️ {error}</p>
              {duplicateConflict && !allowDuplicate && (
                <button
                  type="button"
                  onClick={() => setAllowDuplicate(true)}
                  className="rounded-lg border border-blue-300 bg-white px-3 py-1 text-[11.5px] font-extrabold text-[#0033A0] hover:bg-blue-50 cursor-pointer"
                >
                  Enable duplicate bypass &amp; try again
                </button>
              )}
            </div>
          )}

          <div className="flex flex-col-reverse justify-end gap-2.5 border-t border-slate-200 pt-4 sm:flex-row">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-[10px] border border-slate-300 bg-white px-5 py-2.5 text-[13.5px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || anyOcrLoading}
              className="rounded-[10px] bg-[#0033A0] px-6 py-2.5 text-[13.5px] font-black text-white shadow-sm hover:bg-[#002776] disabled:cursor-wait disabled:opacity-60 cursor-pointer"
            >
              {submitting ? "Saving registration…" : anyOcrLoading ? "Reading receipt…" : "Save Manual Registration"}
            </button>
          </div>
        </form>
      </div>

      {previewReceiptUrl && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setPreviewReceiptUrl(null)}
        >
          <div className="relative max-h-[90vh] max-w-2xl overflow-hidden rounded-2xl bg-white p-2 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPreviewReceiptUrl(null)}
              className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-slate-900/80 text-white hover:bg-slate-900 cursor-pointer"
              aria-label="Close preview"
            >
              ✕
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewReceiptUrl} alt="Receipt preview" className="max-h-[84vh] w-auto rounded-xl object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
