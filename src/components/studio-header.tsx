"use client";

import Link from "next/link";
import { BrandWordmark } from "@/components/brand-wordmark";

export type StudioStep = "plan" | "setup" | "record" | "edit" | "brand" | "export";

const PRIMARY_STEPS: ReadonlyArray<{
  id: "record" | "edit" | "export";
  label: string;
  matches: StudioStep[];
}> = [
  { id: "record", label: "1. Record or import", matches: ["plan", "setup", "record"] },
  { id: "edit", label: "2. Edit", matches: ["edit", "brand"] },
  { id: "export", label: "3. Export", matches: ["export"] },
];

const MORE_STEPS: ReadonlyArray<{ id: StudioStep; label: string }> = [
  { id: "plan", label: "Plan & script" },
  { id: "setup", label: "Camera & mic setup" },
  { id: "brand", label: "Brand kit & logo" },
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
    ? "border border-[var(--stage-fg)]/50 bg-[var(--stage-fg)]/12 text-[var(--stage-fg)]"
    : "bg-[var(--text-light)] text-[var(--surface-light)]";
  const idlePillCls = isDark
    ? "text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
    : "text-[var(--muted-light)] hover:text-[var(--text-light)]";
  const menuCls = isDark
    ? "border-[var(--stage-line)] bg-[var(--stage-surface)] text-[var(--stage-fg)]"
    : "border-[var(--line-light)] bg-[var(--surface-light)] text-[var(--text-light)]";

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

      <nav aria-label="Studio steps" className="flex items-center gap-1.5">
        {PRIMARY_STEPS.map((step, idx) => {
          const active = step.matches.includes(activeStep);
          return (
            <div key={step.id} className="flex items-center gap-1.5">
              <Link
                href={`/projects/${projectId}/${step.id}`}
                aria-current={active ? "step" : undefined}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  active ? activePillCls : idlePillCls
                }`}
              >
                {step.label}
              </Link>
              {idx < PRIMARY_STEPS.length - 1 && (
                <span className={`text-[10px] ${mutedCls}`} aria-hidden="true">
                  ›
                </span>
              )}
            </div>
          );
        })}

        <details className="relative ml-1">
          <summary
            className={`cursor-pointer list-none rounded px-2 py-1 text-xs whitespace-nowrap transition-colors ${idlePillCls}`}
          >
            More ▾
          </summary>
          <div
            className={`absolute left-0 top-8 z-50 w-44 rounded border py-1 text-xs shadow-lg ${menuCls}`}
          >
            {MORE_STEPS.map((item) => (
              <Link
                key={item.id}
                href={`/projects/${projectId}/${item.id}`}
                className={`block px-3 py-1.5 transition-colors hover:opacity-80 ${
                  activeStep === item.id ? "font-semibold" : ""
                }`}
              >
                {item.label}
              </Link>
            ))}
            <div className={`my-1 border-t ${isDark ? "border-[var(--stage-line)]" : "border-[var(--line-light)]"}`} />
            <Link href="/accuracy" className="block px-3 py-1.5 hover:opacity-80">
              Caption accuracy
            </Link>
            <Link href="/" className="block px-3 py-1.5 hover:opacity-80">
              All projects
            </Link>
          </div>
        </details>
      </nav>

      <div className="flex items-center justify-end gap-2 min-w-[140px]">
        {rightSlot}
      </div>
    </header>
  );
}
