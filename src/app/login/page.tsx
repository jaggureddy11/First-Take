"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandWordmark } from "@/components/brand-wordmark";

export default function LoginPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [setupTokenRequired, setSetupTokenRequired] = useState(false);
  const [mode, setMode] = useState<"login" | "invite">("login");

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inv = params.get("invite");
    if (inv) {
      setInviteCode(inv);
      setMode("invite");
    }
    void fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { user?: unknown; setupRequired?: boolean; setupTokenRequired?: boolean }) => {
        if (d.user) {
          router.replace("/");
          return;
        }
        setSetupRequired(Boolean(d.setupRequired));
        setSetupTokenRequired(Boolean(d.setupTokenRequired));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const endpoint = setupRequired
        ? "/api/auth/setup"
        : mode === "invite"
          ? "/api/auth/register"
          : "/api/auth/login";
      const payload = setupRequired
        ? { name, email, password, ...(setupToken ? { setupToken } : {}) }
        : mode === "invite"
          ? { inviteCode, name, email, password }
          : { email, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not sign in.");
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-light)] text-sm text-[var(--muted-light)]">
        Loading…
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-light)] px-6 py-12 text-[var(--text-light)]">
      <div className="w-full max-w-sm space-y-6 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-7">
        <div className="space-y-2 text-center">
          <div className="flex justify-center">
            <BrandWordmark theme="light" size="lg" />
          </div>
          <p className="text-xs text-[var(--muted-light)]">
            {setupRequired
              ? "Create the owner account for this studio. Anyone else joins by invite."
              : mode === "invite"
                ? "Create your account using an invite code."
                : "Sign in to your private video workspace."}
          </p>
        </div>

        {!setupRequired && (
          <div className="flex rounded border border-[var(--line-light)] bg-[var(--bg-light)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
              }}
              className={`flex-1 rounded py-1.5 font-medium ${
                mode === "login"
                  ? "bg-[var(--surface-light)] text-[var(--text-light)]"
                  : "text-[var(--muted-light)]"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("invite");
                setError(null);
              }}
              className={`flex-1 rounded py-1.5 font-medium ${
                mode === "invite"
                  ? "bg-[var(--surface-light)] text-[var(--text-light)]"
                  : "text-[var(--muted-light)]"
              }`}
            >
              Use invite code
            </button>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 text-sm">
          {!setupRequired && mode === "invite" && (
            <label className="block space-y-1 text-xs">
              <span className="text-[var(--muted-light)]">Invite code</span>
              <input
                type="text"
                required
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="Paste invite code"
                className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-sm"
              />
            </label>
          )}

          {(setupRequired || mode === "invite") && (
            <label className="block space-y-1 text-xs">
              <span className="text-[var(--muted-light)]">Name</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-sm"
              />
            </label>
          )}

          <label className="block space-y-1 text-xs">
            <span className="text-[var(--muted-light)]">Email</span>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-sm"
            />
          </label>

          <label className="block space-y-1 text-xs">
            <span className="text-[var(--muted-light)]">Password</span>
            <input
              type="password"
              required
              minLength={setupRequired || mode === "invite" ? 8 : 1}
              autoComplete={setupRequired || mode === "invite" ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={setupRequired || mode === "invite" ? "At least 8 characters" : "Password"}
              className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-sm"
            />
          </label>

          {setupRequired && setupTokenRequired && (
            <label className="block space-y-1 text-xs">
              <span className="text-[var(--muted-light)]">One-time setup code</span>
              <input
                type="password"
                required
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                placeholder="Shown in the server terminal"
                className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-sm"
              />
              <span className="block text-[11px] text-[var(--muted-light)]">
                To prevent strangers from claiming your studio, create the owner account from this Mac or enter the one-time code printed in the server terminal.
              </span>
            </label>
          )}

          {error && (
            <p role="alert" className="rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-xs">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded bg-[var(--text-light)] py-2.5 text-sm font-medium text-[var(--surface-light)] hover:opacity-90 disabled:opacity-50"
          >
            {busy
              ? "Please wait…"
              : setupRequired
                ? "Create owner account"
                : mode === "invite"
                  ? "Create account"
                  : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
