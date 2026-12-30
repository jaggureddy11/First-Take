"use client";

import { useEffect, useState, type ReactNode } from "react";
import { BrandWordmark } from "@/components/brand-wordmark";
import { APP_CONFIG } from "@/lib/config/app";

const MIN_WIDTH = 1280;
const MIN_HEIGHT = 600;

export function ViewportGuard({
  children,
  theme = "dark",
}: {
  children: ReactNode;
  theme?: "light" | "dark";
}) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const update = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  if (size !== null && (size.w < MIN_WIDTH || size.h < MIN_HEIGHT)) {
    const isDark = theme === "dark";
    return (
      <main
        data-small-screen-message="true"
        className={`flex min-h-screen items-center justify-center p-8 text-center ${
          isDark
            ? "bg-[var(--stage-bg)] text-[var(--stage-fg)]"
            : "bg-[var(--bg-light)] text-[var(--text-light)]"
        }`}
      >
        <div
          className={`max-w-md space-y-2 rounded border p-6 ${
            isDark
              ? "border-[var(--stage-line)] bg-[var(--stage-surface)]"
              : "border-[var(--line-light)] bg-[var(--surface-light)]"
          }`}
        >
          <h1 className="flex justify-center">
            <BrandWordmark theme={isDark ? "dark" : "light"} size="md" />
          </h1>
          <p className={`text-sm ${isDark ? "text-[var(--stage-muted)]" : "text-[var(--muted-light)]"}`}>
            Open {APP_CONFIG.name} on a laptop or desktop window at least 1280×600.
          </p>
          <p className={`text-xs ${isDark ? "text-[var(--stage-muted)]" : "text-[var(--muted-light)]"}`}>
            Current window: {size.w}×{size.h}
          </p>
        </div>
      </main>
    );
  }

  return <>{children}</>;
}
