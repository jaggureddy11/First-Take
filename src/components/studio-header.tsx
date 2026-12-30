"use client";

import Link from "next/link";
import { BrandWordmark } from "@/components/brand-wordmark";

export type StudioStep = "plan" | "setup" | "record" | "edit" | "brand" | "export";

const STEPS: ReadonlyArray<{ id: StudioStep; label: string }> = [
  { id: "plan", label: "Plan" },
  { id: "setup", label: "Set up" },
  { id: "record", label: "Record" },
  { id: "edit", label: "Edit" },
  { id: "brand", label: "Brand" },
  { id: "export", label: "Export" },
];

export interface StudioHeaderProps {
  projectId: string;
  projectTitle: string;
  activeStep: StudioStep;
  theme?: "light" | "dark";
  rightSlot?: React.ReactNode;
}

export function StudioHeader({
  projectId,
  projectTitle,
  activeStep,
  theme = "light",
  rightSlot,
}: StudioHeaderProps) {
  const isDark = theme === "dark";
  const barCls = isDark
    ? "border-[var(--stage-line)] bg-[var(--stage-bg)] text-[var(--stage-fg)]"
    : "border-[var(--line-light)] bg-[var(--surface-light)] text-[var(--text-light)]";
  const mutedCls = isDark ? "text-[var(--stage-muted)]" : "text-[var(--muted-light)]";
  const activePillCls = isDark
    ? "bg-[var(--stage-fg)] text-[var(--stage-bg)]"
    : "bg-[var(--text-light)] text-[var(--surface-light)]";
  const idlePillCls = isDark
    ? "text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
    : "text-[var(--muted-light)] hover:text-[var(--text-light)]";

  return (
    <header className={`flex h-12 shrink-0 items-center justify-between gap-4 border-b px-4 ${barCls}`}>
      <div className="flex min-w-0 items-center gap-3">
        <Link
          href="/"
          className="inline-flex items-center whitespace-nowrap hover:opacity-85 transition-opacity"
        >
          <BrandWordmark theme={isDark ? "dark" : "light"} size="sm" />
        </Link>
        <span className={`text-xs ${mutedCls}`} aria-hidden="true">/</span>
        <span className="truncate text-xs font-medium max-w-[180px]" title={projectTitle}>
          {projectTitle}
        </span>
      </div>

      <nav aria-label="Studio steps" className="flex items-center gap-1">
        {STEPS.map((step, idx) => {
          const active = step.id === activeStep;
          return (
            <div key={step.id} className="flex items-center gap-1">
              <Link
                href={`/projects/${projectId}/${step.id}`}
                aria-current={active ? "step" : undefined}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  active ? activePillCls : idlePillCls
                }`}
              >
                {step.label}
              </Link>
              {idx < STEPS.length - 1 && (
                <span className={`text-[10px] ${mutedCls}`} aria-hidden="true">
                  ›
                </span>
              )}
            </div>
          );
        })}
      </nav>

      <div className="flex items-center justify-end gap-2 min-w-[140px]">
        {rightSlot}
      </div>
    </header>
  );
}
