"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BrandWordmark } from "@/components/brand-wordmark";
import { opfsStorage } from "@/lib/opfs-storage";
import type { RecoverableSessionSummary } from "@/lib/providers/storage";
import type { Project } from "@/lib/schemas/project";
import { formatBytes } from "@/lib/sync";
import { uploadImportChunked } from "@/lib/upload/chunked-upload";

function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return "—";
  const sec = Math.round(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

const STATUS_LABELS: Record<Project["status"], string> = {
  draft: "Draft",
  planned: "Planned",
  recorded: "Recorded",
  captioned: "Captioned",
  edited: "Edited",
  exported: "Exported",
};

function nextHref(project: Project): string {
  if (project.status === "exported") return `/projects/${project.id}/export`;
  if (project.sourceMedia) return `/projects/${project.id}/edit`;
  if (project.plan.keyPoints.length > 0 || project.plan.scriptText.trim()) {
    return `/projects/${project.id}/record`;
  }
  return `/projects/${project.id}/plan`;
}

export default function HomeLibraryPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [user, setUser] = useState<{ id: string; name: string; email: string; role: "owner" | "member" } | null>(null);
  const [usage, setUsage] = useState<{
    captionMinutesUsed: number;
    monthlyCaptionMinutesLimit: number;
    storageBytesUsed: number;
    storageLimitBytes: number;
  } | null>(null);
  const [disk, setDisk] = useState<{
    freeBytes: number;
    totalBytes: number;
    freePct: number;
    lowDisk: boolean;
  } | null>(null);
  const [cleaningTemp, setCleaningTemp] = useState(false);
  const [showInvites, setShowInvites] = useState(false);
  const [invites, setInvites] = useState<Array<{ code: string; emailHint?: string; expiresAtIso: string; usedBy?: string }>>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteMinutes, setInviteMinutes] = useState(60);
  const [inviteStorageGb, setInviteStorageGb] = useState(5);
  const [trashItems, setTrashItems] = useState<
    Array<{ id: string; title: string; deletedAtIso: string; expiresAtIso: string; bytes: number }>
  >([]);
  const [confirmTrashDeleteId, setConfirmTrashDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recoverable, setRecoverable] = useState<RecoverableSessionSummary[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ pct: number; stage: string } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const meRes = await fetch("/api/auth/me", { cache: "no-store" });
      if (meRes.ok) {
        const me = (await meRes.json()) as {
          user: { id: string; name: string; email: string; role: "owner" | "member" } | null;
          usage: {
            captionMinutesUsed: number;
            monthlyCaptionMinutesLimit: number;
            storageBytesUsed: number;
            storageLimitBytes: number;
          } | null;
        };
        if (!me.user) {
          router.replace("/login");
          return;
        }
        setUser(me.user);
        setUsage(me.usage);
      }

      const [res, trashRes, usageRes] = await Promise.all([
        fetch("/api/projects", { cache: "no-store" }),
        fetch("/api/trash", { cache: "no-store" }),
        fetch("/api/usage", { cache: "no-store" }),
      ]);
      if (res.status === 401) {
        router.replace("/login");
        return;
      }
      if (!res.ok) throw new Error(`Could not load projects (${res.status})`);
      const data = (await res.json()) as { projects: Project[] };
      setProjects(data.projects);
      if (trashRes.ok) {
        const td = (await trashRes.json()) as {
          items?: Array<{ id: string; title: string; deletedAtIso: string; expiresAtIso: string; bytes: number }>;
        };
        setTrashItems(td.items ?? []);
      }
      if (usageRes.ok) {
        const ud = (await usageRes.json()) as {
          disk?: { freeBytes: number; totalBytes: number; freePct: number; lowDisk: boolean } | null;
        };
        setDisk(ud.disk ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load projects.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  const loadInvites = async () => {
    const res = await fetch("/api/auth/invites", { cache: "no-store" });
    if (res.ok) {
      const d = (await res.json()) as {
        invites?: Array<{ code: string; emailHint?: string; expiresAtIso: string; usedBy?: string }>;
      };
      setInvites(d.invites ?? []);
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/auth/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(inviteEmail.trim() ? { emailHint: inviteEmail.trim() } : {}),
        monthlyCaptionMinutesLimit: inviteMinutes,
        storageLimitGb: inviteStorageGb,
      }),
    });
    if (res.ok) {
      setInviteEmail("");
      await loadInvites();
      setNotice("Invite created. Share the link with your friend.");
    }
  };

  const handleRevokeInvite = async (code: string) => {
    const res = await fetch(`/api/auth/invites?code=${encodeURIComponent(code)}`, {
      method: "DELETE",
    });
    if (res.ok) await loadInvites();
  };

  const handleSignOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  };

  useEffect(() => {
    try {
      if (window.localStorage.getItem("firsttake:guide-dismissed:v1") !== "1") {
        setShowGuide(true);
      }
    } catch {
      setShowGuide(true);
    }
    void loadLibrary();
    void opfsStorage
      .listSessions()
      .then((list) => {
        setRecoverable(
          list.filter(
            (s) => s.manifest.status === "recording" || s.manifest.status === "interrupted",
          ),
        );
      })
      .catch(() => {});
  }, [loadLibrary]);

  const handleRenameSubmit = async (id: string) => {
    const title = renameDraft.trim();
    if (!title) {
      setRenamingId(null);
      return;
    }
    const res = await fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    if (res.ok) {
      setRenamingId(null);
      await loadLibrary();
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
    if (res.ok) {
      setConfirmDeleteId(null);
      setNotice("Moved to trash. You can restore it for 7 days.");
      await loadLibrary();
    }
  };

  const handleRestore = async (id: string) => {
    const res = await fetch(`/api/trash/${id}`, { method: "POST" });
    if (res.ok) {
      setNotice("Project restored from trash.");
      await loadLibrary();
    }
  };

  const handlePermanentDelete = async (id: string) => {
    const res = await fetch(`/api/trash/${id}`, { method: "DELETE" });
    if (res.ok) {
      setConfirmTrashDeleteId(null);
      setNotice("Project permanently deleted.");
      await loadLibrary();
    }
  };

  const handleRecoverOpfs = async (summary: RecoverableSessionSummary) => {
    try {
      await opfsStorage.recoverSession(summary.manifest.sessionId);
      const { blob, manifest } = await opfsStorage.readSessionFile(summary.manifest.sessionId);
      const createRes = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `Recovered ${manifest.sessionId.slice(5, 16)}`,
          format: manifest.framing?.aspectRatio === "9:16" ? "reel" : "youtube",
          aspectRatio: manifest.framing?.aspectRatio ?? "16:9",
        }),
      });
      if (!createRes.ok) throw new Error("Failed to create recovery project.");
      const { project } = (await createRes.json()) as { project: Project };
      await fetch(`/api/projects/${project.id}/media`, {
        method: "POST",
        headers: {
          "Content-Type": blob.type || "video/mp4",
          "x-firsttake-opfs-id": manifest.sessionId,
          "x-firsttake-duration-ms": String(manifest.durationMs),
          ...(manifest.framing ? { "x-firsttake-framing": JSON.stringify(manifest.framing) } : {}),
        },
        body: blob,
      });
      window.location.href = `/projects/${project.id}/edit`;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Recovery failed.");
    }
  };

  const handleCleanTempFiles = async () => {
    setCleaningTemp(true);
    try {
      const res = await fetch("/api/usage", { method: "POST" });
      if (res.ok) {
        const d = (await res.json()) as {
          cleaned?: { removedCount: number; freedBytes: number };
          disk?: { freeBytes: number; totalBytes: number; freePct: number; lowDisk: boolean } | null;
        };
        if (d.disk) setDisk(d.disk);
        setNotice(
          d.cleaned && d.cleaned.removedCount > 0
            ? `Cleaned ${d.cleaned.removedCount} old temporary item(s) (${formatBytes(d.cleaned.freedBytes)}). No projects were touched.`
            : "No old temporary files to clean. Your projects are untouched.",
        );
      }
    } finally {
      setCleaningTemp(false);
    }
  };

  const handleImportVideo = (file: File | undefined | null) => {
    if (!file || importing) return;
    setError(null);
    setImporting({ pct: 2, stage: `Uploading ${file.name}…` });
    void uploadImportChunked({
      file,
      onProgress: (pct, stage) => setImporting({ pct, stage }),
    })
      .then((res) => {
        setImporting({ pct: 100, stage: "Opening editor & starting captions…" });
        window.location.href = `/projects/${res.project.id}/edit?autoTranscribe=1`;
      })
      .catch((err) => {
        setImporting(null);
        setError(err instanceof Error ? err.message : "Import failed unexpectedly.");
      });
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const f = e.dataTransfer.files?.[0];
        if (f) handleImportVideo(f);
      }}
      className="relative flex min-h-screen flex-col bg-[var(--bg-light)] text-[var(--text-light)]"
    >
      {dragActive && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[var(--text-light)]/15">
          <div className="rounded-lg border-2 border-dashed border-[var(--text-light)] bg-[var(--surface-light)] px-8 py-6 text-sm font-medium">
            Drop a video (MP4, MOV, WebM, MKV) to open in the editor
          </div>
        </div>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-msvideo,.mp4,.mov,.m4v,.webm,.mkv,.avi"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) handleImportVideo(f);
        }}
      />
      <header className="border-b border-[var(--line-light)] bg-[var(--surface-light)]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <BrandWordmark theme="light" size="md" />
            <span className="text-xs text-[var(--muted-light)]">Local video studio</span>
          </div>
          <div className="flex items-center gap-2">
            {user?.role === "owner" && (
              <button
                type="button"
                onClick={() => {
                  const next = !showInvites;
                  setShowInvites(next);
                  if (next) void loadInvites();
                }}
                className="rounded border border-[var(--line-light)] px-4 py-2 text-sm font-medium text-[var(--muted-light)] hover:text-[var(--text-light)]"
              >
                Invites
              </button>
            )}
            <button
              type="button"
              disabled={Boolean(importing)}
              onClick={() => fileInputRef.current?.click()}
              className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-4 py-2 text-sm font-medium text-[var(--text-light)] hover:border-[var(--text-light)] disabled:opacity-50"
            >
              {importing ? `${importing.pct}%` : "Import video"}
            </button>
            <Link
              href="/start"
              className={`rounded px-4 py-2 text-sm font-medium ${
                projects.length === 0 && !loading
                  ? "border border-[var(--line-light)] bg-[var(--surface-light)] text-[var(--text-light)] hover:border-[var(--text-light)]"
                  : "bg-[var(--text-light)] text-[var(--surface-light)] hover:opacity-90"
              }`}
            >
              New project
            </Link>
            {user && (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="rounded px-2 py-2 text-xs text-[var(--muted-light)] hover:text-[var(--text-light)]"
              >
                Sign out
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-10 space-y-6">
        {showGuide && (
          <section className="flex flex-wrap items-center justify-between gap-4 rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-5 py-3.5 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <span className="font-semibold text-[var(--text-light)]">Quick start:</span>
              <span className="text-[var(--muted-light)]">
                <strong className="text-[var(--text-light)]">1.</strong> Record or import a video
              </span>
              <span className="text-[var(--muted-light)]" aria-hidden="true">→</span>
              <span className="text-[var(--muted-light)]">
                <strong className="text-[var(--text-light)]">2.</strong> Press <strong className="text-[var(--text-light)]">Auto edit</strong>
              </span>
              <span className="text-[var(--muted-light)]" aria-hidden="true">→</span>
              <span className="text-[var(--muted-light)]">
                <strong className="text-[var(--text-light)]">3.</strong> Export MP4
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowGuide(false);
                try {
                  window.localStorage.setItem("firsttake:guide-dismissed:v1", "1");
                } catch {
                  // Ignore storage errors.
                }
              }}
              className="text-[var(--muted-light)] hover:text-[var(--text-light)]"
            >
              Got it
            </button>
          </section>
        )}
        {disk?.lowDisk && (
          <section
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-5 py-3 text-xs"
          >
            <div>
              <span className="font-semibold">Low disk space ({formatBytes(disk.freeBytes)} free, {disk.freePct}%).</span>{" "}
              <span className="text-[var(--muted-light)]">
                Delete old exports or clean temporary files. Your projects are never deleted by cleanup.
              </span>
            </div>
            <button
              type="button"
              disabled={cleaningTemp}
              onClick={() => void handleCleanTempFiles()}
              className="rounded border border-[var(--line-light)] px-3 py-1.5 font-medium hover:border-[var(--text-light)] disabled:opacity-50"
            >
              {cleaningTemp ? "Cleaning…" : "Clean temp files"}
            </button>
          </section>
        )}
        {notice && (
          <div
            role="status"
            className="flex items-center justify-between rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-4 py-2.5 text-xs text-[var(--text-light)]"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-[var(--muted-light)] hover:text-[var(--text-light)]"
            >
              Dismiss
            </button>
          </div>
        )}
        {importing && (
          <section
            aria-live="polite"
            className="space-y-2 rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-5 py-4"
          >
            <div className="flex items-center justify-between text-xs font-medium">
              <span>{importing.stage}</span>
              <span className="tabular-nums">{importing.pct}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-light)]">
              <div
                className="h-full rounded-full bg-[var(--text-light)] transition-all duration-200 ease-out"
                style={{ width: `${Math.max(4, importing.pct)}%` }}
              />
            </div>
          </section>
        )}
        {recoverable.length > 0 && (
          <section
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-4 rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-5 py-4"
          >
            <div>
              <h2 className="text-sm font-semibold">Unfinished recording found</h2>
              <p className="mt-0.5 text-xs text-[var(--muted-light)]">
                A take stopped unexpectedly ({recoverable[0]!.manifest.sessionId},{" "}
                {formatBytes(recoverable[0]!.recoverableBytes)}). Save it into a project to edit it.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRecoverOpfs(recoverable[0]!)}
                className="rounded bg-[var(--text-light)] px-3 py-1.5 text-xs font-medium text-[var(--surface-light)]"
              >
                Recover take
              </button>
              <Link
                href="/dev"
                className="rounded border border-[var(--line-light)] px-3 py-1.5 text-xs text-[var(--muted-light)]"
              >
                Inspect
              </Link>
            </div>
          </section>
        )}

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
            <p className="mt-1 text-sm text-[var(--muted-light)]">
              {user ? `Signed in as ${user.name}. Your videos and saved word fixes stay private to your account.` : "Your private video workspace."}
            </p>
          </div>
          {usage && (
            <div
              title="Monthly cloud speech minutes and server disk space used by your account"
              className="flex items-center gap-2 rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-3 py-1.5 text-xs tabular-nums text-[var(--muted-light)]"
            >
              <span>
                Captions: <span className="font-medium text-[var(--text-light)]">{usage.captionMinutesUsed}</span> / {usage.monthlyCaptionMinutesLimit} min/mo · Storage:{" "}
                <span className="font-medium text-[var(--text-light)]">{formatBytes(usage.storageBytesUsed)}</span> / {formatBytes(usage.storageLimitBytes)}
              </span>
              <span aria-hidden="true">·</span>
              <Link href="/accuracy" className="underline hover:text-[var(--text-light)]">
                Accuracy
              </Link>
            </div>
          )}
        </div>

        {showInvites && user?.role === "owner" && (
          <section className="space-y-3 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-4 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Invite friends (single-use, 7-day expiry)</h2>
              <button
                type="button"
                onClick={() => setShowInvites(false)}
                className="text-[var(--muted-light)] hover:text-[var(--text-light)]"
              >
                Close
              </button>
            </div>
            <form onSubmit={(e) => void handleCreateInvite(e)} className="flex flex-wrap items-end gap-2">
              <label className="space-y-0.5">
                <span className="block text-[var(--muted-light)]">Email (optional)</span>
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="friend@example.com"
                  className="rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-0.5">
                <span className="block text-[var(--muted-light)]">Caption min/mo</span>
                <input
                  type="number"
                  min={5}
                  max={2000}
                  value={inviteMinutes}
                  onChange={(e) => setInviteMinutes(Number(e.target.value) || 60)}
                  className="w-24 rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-0.5">
                <span className="block text-[var(--muted-light)]">Storage (GB)</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={inviteStorageGb}
                  onChange={(e) => setInviteStorageGb(Number(e.target.value) || 5)}
                  className="w-20 rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-2.5 py-1.5"
                />
              </label>
              <button
                type="submit"
                className="rounded bg-[var(--text-light)] px-3 py-1.5 font-medium text-[var(--surface-light)]"
              >
                Create invite
              </button>
            </form>
            {invites.length > 0 && (
              <div className="divide-y divide-[var(--line-light)] border-t border-[var(--line-light)] pt-2">
                {invites.map((inv) => (
                  <div key={inv.code} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                    <div className="font-mono text-[11px]">
                      <span>{inv.code}</span>
                      {inv.emailHint && <span className="ml-2 text-[var(--muted-light)]">({inv.emailHint})</span>}
                      {inv.usedBy && <span className="ml-2 text-[var(--muted-light)]">· used</span>}
                    </div>
                    {!inv.usedBy && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const link = `${window.location.origin}/login?invite=${encodeURIComponent(inv.code)}`;
                            void navigator.clipboard?.writeText(link);
                            setNotice(`Copied invite link for ${inv.code}`);
                          }}
                          className="rounded border border-[var(--line-light)] px-2 py-0.5"
                        >
                          Copy link
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRevokeInvite(inv.code)}
                          className="text-[var(--muted-light)] hover:text-[var(--text-light)]"
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {loading && (
          <div className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-10 text-center text-sm text-[var(--muted-light)]">
            Loading projects…
          </div>
        )}

        {!loading && error && (
          <div className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-6 space-y-3">
            <p className="text-sm font-medium">Could not load your library</p>
            <p className="text-xs text-[var(--muted-light)]">{error}</p>
            <button
              type="button"
              onClick={() => void loadLibrary()}
              className="rounded border border-[var(--line-light)] px-3 py-1.5 text-xs font-medium"
            >
              Try again
            </button>
          </div>
        )}

        {!loading && !error && projects.length === 0 && (
          <div className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-8 py-14 text-center space-y-5">
            <div className="space-y-1.5">
              <h2 className="text-lg font-medium">No videos yet</h2>
              <p className="mx-auto max-w-md text-sm text-[var(--muted-light)]">
                Record a new take or import a video clip. Then press Auto edit and export a finished MP4.
              </p>
            </div>
            <div className="flex items-center justify-center gap-3">
              <Link
                href="/start"
                className="inline-block rounded bg-[var(--text-light)] px-5 py-2.5 text-sm font-medium text-[var(--surface-light)] hover:opacity-90"
              >
                Record a video
              </Link>
              <button
                type="button"
                disabled={Boolean(importing)}
                onClick={() => fileInputRef.current?.click()}
                className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-5 py-2.5 text-sm font-medium text-[var(--text-light)] hover:border-[var(--text-light)] disabled:opacity-50"
              >
                Import a video
              </button>
            </div>
          </div>
        )}

        {!loading && !error && projects.length > 0 && (
          <div className="overflow-hidden rounded border border-[var(--line-light)] bg-[var(--surface-light)]">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="border-b border-[var(--line-light)] bg-[var(--bg-light)] text-xs text-[var(--muted-light)]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Title</th>
                  <th className="px-4 py-2.5 font-medium">Format</th>
                  <th className="px-4 py-2.5 font-medium">Stage</th>
                  <th className="px-4 py-2.5 font-medium">Length</th>
                  <th className="px-4 py-2.5 font-medium">Updated</th>
                  <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line-light)]">
                {projects.map((p) => (
                  <tr key={p.id} className="hover:bg-[var(--bg-light)]/60">
                    <td className="px-4 py-3 font-medium">
                      {renamingId === p.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleRenameSubmit(p.id);
                          }}
                          className="flex items-center gap-2"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            className="w-56 rounded border border-[var(--line-light)] px-2 py-1 text-sm font-normal"
                          />
                          <button
                            type="submit"
                            className="rounded bg-[var(--text-light)] px-2 py-1 text-xs text-[var(--surface-light)]"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            className="text-xs text-[var(--muted-light)]"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <Link href={nextHref(p)} className="hover:underline">
                          {p.title}
                        </Link>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--muted-light)] whitespace-nowrap">
                      {p.format === "reel" ? "Reel / Short" : "YouTube"} · {p.framing.aspectRatio}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-2 py-0.5 text-[var(--text-light)]">
                        {STATUS_LABELS[p.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-[var(--muted-light)]">
                      {formatDuration(p.sourceMedia?.durationMs ?? 0)}
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--muted-light)] whitespace-nowrap">
                      {formatDate(p.updatedAtIso)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {confirmDeleteId === p.id ? (
                        <div className="inline-flex items-center gap-2 text-xs">
                          <span className="text-[var(--muted-light)]">Move to trash (7 days)?</span>
                          <button
                            type="button"
                            onClick={() => void handleDelete(p.id)}
                            className="rounded bg-[var(--text-light)] px-2 py-1 font-medium text-[var(--surface-light)]"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded border border-[var(--line-light)] px-2 py-1"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-2 text-xs">
                          <Link
                            href={nextHref(p)}
                            className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-2.5 py-1 font-medium hover:bg-[var(--bg-light)]"
                          >
                            Open
                          </Link>
                          {p.sourceMedia && (
                            <Link
                              href={`/projects/${p.id}/export`}
                              className="rounded border border-[var(--line-light)] px-2.5 py-1 hover:bg-[var(--bg-light)]"
                            >
                              Export
                            </Link>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(p.id);
                              setRenameDraft(p.title);
                            }}
                            className="text-[var(--muted-light)] hover:text-[var(--text-light)]"
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(p.id)}
                            className="text-[var(--muted-light)] hover:text-[var(--text-light)]"
                          >
                            Move to trash
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && !error && trashItems.length > 0 && (
          <details className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-4 py-3 text-sm">
            <summary className="cursor-pointer select-none font-medium text-[var(--muted-light)] hover:text-[var(--text-light)]">
              Trash ({trashItems.length}) · kept for 7 days
            </summary>
            <div className="mt-3 divide-y divide-[var(--line-light)] border-t border-[var(--line-light)]">
              {trashItems.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                  <div>
                    <p className="font-medium text-[var(--text-light)]">{item.title}</p>
                    <p className="text-[var(--muted-light)]">
                      Deleted {formatDate(item.deletedAtIso)} · expires {formatDate(item.expiresAtIso)} · {formatBytes(item.bytes)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleRestore(item.id)}
                      className="rounded border border-[var(--line-light)] px-2.5 py-1 font-medium text-[var(--text-light)] hover:bg-[var(--bg-light)]"
                    >
                      Restore
                    </button>
                    {confirmTrashDeleteId === item.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handlePermanentDelete(item.id)}
                          className="rounded bg-[var(--text-light)] px-2 py-1 font-medium text-[var(--surface-light)]"
                        >
                          Delete forever
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmTrashDeleteId(null)}
                          className="text-[var(--muted-light)] hover:text-[var(--text-light)]"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmTrashDeleteId(item.id)}
                        className="text-[var(--muted-light)] hover:text-[var(--text-light)]"
                      >
                        Delete forever
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </details>
        )}
      </main>

      <footer className="mx-auto mt-auto flex w-full max-w-5xl items-center justify-between px-6 pb-8 pt-4 text-xs text-[var(--muted-light)]">
        <span>Apache-2.0 open source · Local files stay on this device</span>
        <Link href="/dev" className="hover:underline">
          Developer diagnostics
        </Link>
      </footer>
    </div>
  );
}
