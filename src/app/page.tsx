import { APP_CONFIG } from "@/lib/config/app";

export default function HomePage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <div className="max-w-md space-y-2 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{APP_CONFIG.name}</h1>
        <p className="text-sm text-[var(--stage-muted)]">
          Phase 0 capture spike scaffold.
        </p>
      </div>
    </main>
  );
}
