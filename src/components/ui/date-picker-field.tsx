"use client";

import type { CSSProperties } from "react";
import { CustomDatePicker } from "@/components/ui/custom-date-picker";

type DatePickerFieldProps = {
  value: string;
  onChange: (date: string) => void;
  className?: string;
  style?: CSSProperties;
  min?: string;
  max?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  ariaLabel?: string;
};

export function DatePickerField({
  value,
  onChange,
  className,
  style,
  min,
  max,
  disabled,
  required,
  id,
  ariaLabel,
}: DatePickerFieldProps) {
  return (
    <CustomDatePicker
      selectedDate={value}
      onChange={onChange}
      triggerClassName={`${className || "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-left text-sm font-semibold text-[#002f76] hover:border-blue-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-200"} min-h-11 touch-manipulation`}
      triggerStyle={style}
      minDate={min}
      maxDate={max}
      disabled={disabled}
      required={required}
      ariaLabel={ariaLabel || (id ? `Choose date for ${id}` : "Choose date")}
    />
  );
}
