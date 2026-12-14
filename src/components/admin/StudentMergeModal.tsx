"use client";

import { useEffect, useMemo, useState } from "react";

type MergeGroup = {
  key: string;
  childName: string;
  childInfo?: Record<string, any>;
  parentInfo?: Record<string, any>;
  registrations: any[];
  latestStudent: any;
};

interface StudentMergeModalProps {
  isOpen: boolean;
  keepGroup: MergeGroup | null;
  groups: MergeGroup[];
  onClose: () => void;
  onMerged: () => void;
}

function normalize(value?: string) {
  return (value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function canMergeByName(a?: Record<string, any>, b?: Record<string, any>) {
  const aFirst = normalize(a?.firstName).split(" ")[0];
  const bFirst = normalize(b?.firstName).split(" ")[0];
  return Boolean(
    aFirst &&
    aFirst === bFirst &&
    normalize(a?.lastName) === normalize(b?.lastName),
  );
}

function getRecordIds(group: MergeGroup) {
  return [
    ...new Set(
      (group.registrations || [])
        .map((record) => String(record.id || ""))
        .filter(Boolean),
    ),
  ];
}

function getParentLabel(group: MergeGroup) {
  const parent = group.parentInfo || {};
  return [parent.name || "No parent name", parent.email || parent.phone]
    .filter(Boolean)
    .join(" · ");
}

export function StudentMergeModal({
  isOpen,
  keepGroup,
  groups,
  onClose,
  onMerged,
}: StudentMergeModalProps) {
  const [mergeGroupKey, setMergeGroupKey] = useState("");
  const [parentSourceKey, setParentSourceKey] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const candidates = useMemo(() => {
    if (!keepGroup) return [];
    return groups.filter(
      (group) =>
        group.key !== keepGroup.key &&
        canMergeByName(keepGroup.childInfo, group.childInfo),
    );
  }, [groups, keepGroup]);

  const selectedMergeGroup =
    candidates.find((group) => group.key === mergeGroupKey) || null;
  const parentSources = [keepGroup, selectedMergeGroup].filter(
    Boolean,
  ) as MergeGroup[];

  useEffect(() => {
    if (!isOpen) return;
    setMergeGroupKey("");
    setParentSourceKey("");
    setConfirmed(false);
    setError("");
  }, [isOpen, keepGroup?.key]);

  if (!isOpen || !keepGroup) return null;

  async function handleMerge() {
    if (!keepGroup || !selectedMergeGroup || !parentSourceKey || !confirmed)
      return;
    const parentSource = parentSources.find(
      (group) => group.key === parentSourceKey,
    );
    if (!parentSource) return;

    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/students/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          keepRecordIds: getRecordIds(keepGroup),
          mergeRecordIds: getRecordIds(selectedMergeGroup),
          keepProfileRecordId: String(keepGroup.latestStudent?.id || ""),
          parentSourceRecordId: String(parentSource.latestStudent?.id || ""),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success)
        throw new Error(result.error || "Could not merge these profiles.");
      onMerged();
      onClose();
    } catch (requestError: any) {
      setError(requestError.message || "Could not merge these profiles.");
    } finally {
      setSaving(false);
    }
  }

  const inputStyle: React.CSSProperties = {
    width: "100%",
    border: "1px solid #cbd5e1",
    borderRadius: 10,
    padding: "10px 12px",
    background: "white",
    color: "#0f172a",
    fontSize: 13,
  };

  return (
    <div
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10000,
        background: "rgba(11, 26, 60, .62)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="student-merge-title"
        style={{
          width: "100%",
          maxWidth: 560,
          maxHeight: "90vh",
          overflowY: "auto",
          background: "white",
          borderRadius: 18,
          boxShadow: "0 24px 70px rgba(15, 23, 42, .3)",
        }}
      >
        <header
          style={{
            padding: "20px 24px",
            color: "white",
            background: "linear-gradient(135deg, #0b2a82, #0050d5)",
            borderRadius: "18px 18px 0 0",
          }}
        >
          <div
            style={{
              fontSize: 11,
              fontWeight: 800,
              textTransform: "uppercase",
              letterSpacing: ".06em",
              opacity: 0.8,
            }}
          >
            Admin tools
          </div>
          <h2
            id="student-merge-title"
            style={{ margin: "4px 0 0", fontSize: 20 }}
          >
            Merge student profiles
          </h2>
        </header>

        <div style={{ padding: 24, display: "grid", gap: 18 }}>
          <p
            style={{
              margin: 0,
              color: "#475569",
              fontSize: 13,
              lineHeight: 1.5,
            }}
          >
            Keep <strong>{keepGroup.childName}</strong> as the primary profile,
            and attach the other profile’s records to it. Enrollment and payment
            history will be preserved.
          </p>

          <label
            style={{
              display: "grid",
              gap: 7,
              color: "#334155",
              fontSize: 12,
              fontWeight: 800,
            }}
          >
            Duplicate profile to merge
            <select
              value={mergeGroupKey}
              onChange={(event) => {
                setMergeGroupKey(event.target.value);
                setParentSourceKey("");
                setConfirmed(false);
              }}
              style={inputStyle}
            >
              <option value="">Select a matching student</option>
              {candidates.map((group) => (
                <option key={group.key} value={group.key}>
                  {group.childName} — {getParentLabel(group)}
                </option>
              ))}
            </select>
          </label>

          {candidates.length === 0 && (
            <div
              style={{
                padding: 12,
                borderRadius: 10,
                background: "#fff7ed",
                color: "#9a3412",
                fontSize: 12,
              }}
            >
              No other profile with the same first and last name is available to
              merge.
            </div>
          )}

          {selectedMergeGroup && (
            <fieldset
              style={{
                margin: 0,
                padding: 14,
                border: "1px solid #cbd5e1",
                borderRadius: 12,
              }}
            >
              <legend
                style={{
                  padding: "0 5px",
                  color: "#334155",
                  fontSize: 12,
                  fontWeight: 800,
                }}
              >
                Parent or guardian contact to keep
              </legend>
              <div style={{ display: "grid", gap: 10 }}>
                {parentSources.map((group) => (
                  <label
                    key={group.key}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 9,
                      color: "#334155",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="radio"
                      name="merge-parent-source"
                      value={group.key}
                      checked={parentSourceKey === group.key}
                      onChange={() => setParentSourceKey(group.key)}
                      style={{ marginTop: 2 }}
                    />
                    <span>
                      <strong>
                        {group.parentInfo?.name || "No parent name"}
                      </strong>
                      <br />
                      <span style={{ color: "#64748b" }}>
                        {group.parentInfo?.email || "No email"}
                        {group.parentInfo?.phone
                          ? ` · ${group.parentInfo.phone}`
                          : ""}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {selectedMergeGroup && (
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 9,
                color: "#334155",
                fontSize: 12,
                lineHeight: 1.5,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                style={{ marginTop: 2 }}
              />
              I confirmed these records belong to the same student and want to
              merge them.
            </label>
          )}

          <div
            style={{
              padding: 12,
              borderRadius: 10,
              background: "#eff6ff",
              color: "#1e40af",
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            This updates only the selected student records. It keeps every
            enrollment and payment record and does not change other family
            members’ contacts or parent accounts.
          </div>

          {error && (
            <div
              role="alert"
              style={{
                color: "#b91c1c",
                background: "#fef2f2",
                borderRadius: 10,
                padding: 11,
                fontSize: 12,
              }}
            >
              {error}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 9 }}>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              style={{
                border: "1px solid #cbd5e1",
                borderRadius: 10,
                padding: "9px 14px",
                background: "white",
                color: "#334155",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleMerge}
              disabled={
                saving || !selectedMergeGroup || !parentSourceKey || !confirmed
              }
              style={{
                border: 0,
                borderRadius: 10,
                padding: "9px 14px",
                background:
                  saving ||
                  !selectedMergeGroup ||
                  !parentSourceKey ||
                  !confirmed
                    ? "#94a3b8"
                    : "#b91c1c",
                color: "white",
                fontWeight: 800,
                cursor: saving ? "wait" : "pointer",
              }}
            >
              {saving ? "Merging…" : "Merge profiles"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
