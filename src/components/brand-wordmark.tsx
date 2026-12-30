import { APP_CONFIG } from "@/lib/config/app";

export interface BrandWordmarkProps {
  theme?: "light" | "dark";
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BrandWordmarkProps["size"]>, string> = {
  sm: "text-[19px]",
  md: "text-[24px]",
  lg: "text-[30px]",
};

/**
 * Monochrome typographic wordmark for `firsttake`.
 * Renders the double "t" as a custom joined-crossbar ligature inside a solid
 * inverted tile so it reads as one bold, studio-grade mark on light or dark chrome.
 * Reads its text from `APP_CONFIG.name` so renaming the app stays single-source.
 */
export function BrandWordmark({
  theme = "light",
  size = "md",
  className = "",
}: BrandWordmarkProps) {
  const name = APP_CONFIG.name;
  const splitIdx = name.toLowerCase().indexOf("tt");
  const isDark = theme === "dark";

  const fg = isDark ? "var(--stage-fg)" : "var(--text-light)";
  const bg = isDark ? "var(--stage-bg)" : "var(--surface-light)";

  if (splitIdx === -1) {
    return (
      <span
        className={`inline-flex items-center font-bold leading-none tracking-[-0.045em] ${SIZE_CLASSES[size]} ${className}`}
        style={{ color: fg }}
      >
        {name}
      </span>
    );
  }

  const before = name.slice(0, splitIdx);
  const after = name.slice(splitIdx + 2);

  return (
    <span
      className={`inline-flex items-center font-bold leading-none tracking-[-0.04em] select-none whitespace-nowrap ${SIZE_CLASSES[size]} ${className}`}
      style={{ color: fg }}
    >
      <span className="sr-only">{name}</span>
      <span aria-hidden="true">{before}</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 30 24"
        className="mx-[0.07em] inline-block shrink-0"
        style={{ height: "0.94em", width: "auto", transform: "translateY(0.02em)" }}
        fill="none"
      >
        {/* Solid inverted tile */}
        <rect x="0.5" y="0.5" width="29" height="23" rx="5" fill={fg} />
        {/* Joined double-t continuous crossbar */}
        <rect x="4.5" y="8.2" width="21" height="3.1" rx="0.8" fill={bg} />
        {/* Left t stem with angled top cut & curved terminal */}
        <path
          d="M8.8 5.2L12.1 4.2V16.6C12.1 17.5 12.6 17.9 13.4 17.9H14.5V20.5H12.6C10.1 20.5 8.8 19.2 8.8 16.7V5.2Z"
          fill={bg}
        />
        {/* Right t stem with angled top cut & curved terminal */}
        <path
          d="M17.3 5.2L20.6 4.2V16.6C20.6 17.5 21.1 17.9 21.9 17.9H23V20.5H21.1C18.6 20.5 17.3 19.2 17.3 16.7V5.2Z"
          fill={bg}
        />
      </svg>
      <span aria-hidden="true">{after}</span>
    </span>
  );
}
