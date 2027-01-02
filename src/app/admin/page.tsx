"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BrandWordmark } from "@/components/brand-wordmark";

interface AppSettings {
  signupMode: "open" | "approval" | "invite";
  signupsPaused: boolean;
  sarvamPaused: boolean;
  memberCaptionMinutesPerMonth: number;
  memberAiRequestsPerMonth: number;
  memberStorageGb: number;
  memberMaxVideoSeconds: number;
  globalDailyCaptionMinutesCap: number;
  globalMonthlyCaptionMinutesCap: number;
  mediaRetentionDays: number;
  applyRetentionToOwner: boolean;
}

interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: "owner" | "member";
  status: "active" | "pending" | "disabled";
  projectCount: number;
  captionMinutesUsed: number;
  monthlyCaptionMinutesLimit: number;
  aiRequestsUsed: number;
  monthlyAiRequestsLimit: number;
  exportsCount: number;
  storageBytesUsed: number;
  storageLimitBytes: number;
  maxVideoSeconds: number;
  createdAtIso: string;
  lastLoginAtIso: string | null;
}

interface AdminJob {
  id: string;
  projectId: string;
  ownerId: string | null;
  kind: "transcribe" | "export";
  status: "queued" | "running" | "done" | "error" | "cancelled";
  percent: number;
  stage: string;
  error: string | null;
  queuePosition?: number;
  startedAtMs: number;
}

interface AdminOverview {
  settings: AppSettings;
  globalUsage: {
    dailyCaptionMinutesUsed: number;
    dailyCaptionMinutesCap: number;
    monthlyCaptionMinutesUsed: number;
    monthlyCaptionMinutesCap: number;
  };
  users: AdminUser[];
  projects: Array<{
    id: string;
    title: string;
    ownerId: string | null;
    format: string;
    status: string;
    durationMs: number;
    mediaPurgedAtIso: string | null;
    updatedAtIso: string;
  }>;
  jobs: AdminJob[];
  queue: {
    exportsRunning: number;
    exportsQueued: number;
    transcribesRunning: number;
    transcribesQueued: number;
  };
  errors: Array<{ id: string; scope: string; message: string; userId: string | null; createdAtIso: string }>;
  disk: { freeBytes: number; totalBytes: number; freePct: number; lowDisk: boolean } | null;
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function AdminPage() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tempPasswordInfo, setTempPasswordInfo] = useState<{ email: string; password: string } | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin/overview", { cache: "no-store" });
      if (res.status === 401) {
        window.location.href = "/login?next=/admin";
        return;
      }
      const json = (await res.json()) as AdminOverview & { error?: string };
      if (!res.ok) {
        setError(json.error || "Owner access required.");
        setLoading(false);
        return;
      }
      setData(json);
    } catch {
      setError("Could not load admin overview. Refresh and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patchSettings = async (patch: Partial<AppSettings>, label: string) => {
    setSavingSettings(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = (await res.json()) as { settings?: AppSettings; error?: string };
      if (!res.ok || !json.settings) {
        setError(json.error || "Could not update settings.");
        return;
      }
      setData((prev) => (prev ? { ...prev, settings: json.settings! } : prev));
      setNotice(label);
    } finally {
      setSavingSettings(false);
    }
  };

  const updateUser = async (userId: string, body: Record<string, unknown>, label: string) => {
    setNotice(null);
    setError(null);
    const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { tempPassword?: string; error?: string };
    if (!res.ok) {
      setError(json.error || "Could not update account.");
      return;
    }
    if (json.tempPassword) {
      const target = data?.users.find((u) => u.id === userId);
      setTempPasswordInfo({ email: target?.email || userId, password: json.tempPassword });
    }
    setNotice(label);
    await load();
  };

  const deleteUser = async (u: AdminUser) => {
    if (!window.confirm(`Permanently delete ${u.email} and all ${u.projectCount} projects? This cannot be undone.`)) {
      return;
    }
    const res = await fetch(`/api/admin/users/${encodeURIComponent(u.id)}`, { method: "DELETE" });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(json.error || "Could not delete account.");
      return;
    }
    setNotice(`Deleted ${u.email} and their projects.`);
    await load();
  };

  const deleteProject = async (id: string, title: string) => {
    if (!window.confirm(`Move "${title}" to Trash?`)) return;
    const res = await fetch(`/api/admin/items/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) {
      setError("Could not remove project.");
      return;
    }
    setNotice(`Moved "${title}" to Trash.`);
    await load();
  };

  const cancelJob = async (jobId: string) => {
    const res = await fetch(`/api/admin/items/${encodeURIComponent(jobId)}`, { method: "POST" });
    if (!res.ok) {
      setError("Job could not be cancelled.");
      return;
    }
    setNotice(`Cancelled job ${jobId}.`);
    await load();
  };

  return (
    <div className="min-h-screen bg-[#F6F6F7] text-[#17181A]">
      <header className="border-b border-[#DFE0E3] bg-white px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link href="/" className="hover:opacity-80">
            <BrandWordmark theme="light" size="sm" />
          </Link>
          <span className="text-[#DFE0E3]">/</span>
          <span className="text-sm font-semibold">Admin</span>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <Link href="/projects" className="text-[#5F6368] hover:text-[#17181A]">
            Projects
          </Link>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded border border-[#DFE0E3] bg-white px-3 py-1.5 text-xs font-medium hover:bg-[#F6F6F7]"
          >
            Refresh
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8 space-y-8">
        {loading && <p className="text-sm text-[#5F6368]">Loading studio overview…</p>}

        {error && (
          <div className="rounded-md border border-[#E5322D]/40 bg-white px-4 py-3 text-sm text-[#B42318]">
            {error}
          </div>
        )}

        {notice && (
          <div className="rounded-md border border-[#DFE0E3] bg-white px-4 py-3 text-sm text-[#17181A]">
            {notice}
          </div>
        )}

        {tempPasswordInfo && (
          <div className="rounded-md border border-[#17181A] bg-white px-4 py-3 text-sm space-y-1">
            <p className="font-semibold">
              Temporary password for {tempPasswordInfo.email} (shown once):
            </p>
            <code className="block rounded bg-[#F6F6F7] px-3 py-2 font-mono text-xs select-all">
              {tempPasswordInfo.password}
            </code>
            <button
              type="button"
              onClick={() => setTempPasswordInfo(null)}
              className="text-xs underline text-[#5F6368]"
            >
              Dismiss
            </button>
          </div>
        )}

        {data && (
          <>
            {/* Top summary bar */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-lg border border-[#DFE0E3] bg-white p-4">
                <p className="text-xs text-[#5F6368]">Captions today</p>
                <p className="mt-1 text-xl font-semibold">
                  {data.globalUsage.dailyCaptionMinutesUsed} / {data.globalUsage.dailyCaptionMinutesCap} min
                </p>
              </div>
              <div className="rounded-lg border border-[#DFE0E3] bg-white p-4">
                <p className="text-xs text-[#5F6368]">Captions this month</p>
                <p className="mt-1 text-xl font-semibold">
                  {data.globalUsage.monthlyCaptionMinutesUsed} / {data.globalUsage.monthlyCaptionMinutesCap} min
                </p>
              </div>
              <div className="rounded-lg border border-[#DFE0E3] bg-white p-4">
                <p className="text-xs text-[#5F6368]">Queue</p>
                <p className="mt-1 text-xl font-semibold">
                  {data.queue.exportsRunning + data.queue.exportsQueued} export ·{" "}
                  {data.queue.transcribesRunning + data.queue.transcribesQueued} captions
                </p>
              </div>
              <div className="rounded-lg border border-[#DFE0E3] bg-white p-4">
                <p className="text-xs text-[#5F6368]">Disk free</p>
                <p className={`mt-1 text-xl font-semibold ${data.disk?.lowDisk ? "text-[#E5322D]" : ""}`}>
                  {data.disk ? `${fmtBytes(data.disk.freeBytes)} (${data.disk.freePct}%)` : "Unknown"}
                </p>
              </div>
            </section>

            {/* Controls & Caps */}
            <section className="rounded-lg border border-[#DFE0E3] bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold">Access and credit controls</h2>
                  <p className="text-xs text-[#5F6368]">
                    Protect speech credits and pause public sign-ups immediately if needed.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() =>
                      void patchSettings(
                        { sarvamPaused: !data.settings.sarvamPaused },
                        data.settings.sarvamPaused ? "Cloud captions resumed." : "Cloud captions paused.",
                      )
                    }
                    className={`rounded px-3 py-1.5 text-xs font-medium ${
                      data.settings.sarvamPaused
                        ? "bg-[#E5322D] text-white"
                        : "border border-[#DFE0E3] bg-white hover:bg-[#F6F6F7]"
                    }`}
                  >
                    {data.settings.sarvamPaused ? "Resume captions" : "Pause captions"}
                  </button>
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() =>
                      void patchSettings(
                        { signupsPaused: !data.settings.signupsPaused },
                        data.settings.signupsPaused ? "Sign-ups resumed." : "Sign-ups paused.",
                      )
                    }
                    className={`rounded px-3 py-1.5 text-xs font-medium ${
                      data.settings.signupsPaused
                        ? "bg-[#E5322D] text-white"
                        : "border border-[#DFE0E3] bg-white hover:bg-[#F6F6F7]"
                    }`}
                  >
                    {data.settings.signupsPaused ? "Resume sign-ups" : "Pause sign-ups"}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-[#5F6368]">Sign-up mode</span>
                  <select
                    value={data.settings.signupMode}
                    disabled={savingSettings}
                    onChange={(e) =>
                      void patchSettings(
                        { signupMode: e.target.value as AppSettings["signupMode"] },
                        `Sign-up mode set to ${e.target.value}.`,
                      )
                    }
                    className="w-full rounded border border-[#DFE0E3] bg-white px-2.5 py-1.5"
                  >
                    <option value="open">Open</option>
                    <option value="approval">Approval required</option>
                    <option value="invite">Invite only</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[#5F6368]">Daily cap (min)</span>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    defaultValue={data.settings.globalDailyCaptionMinutesCap}
                    onBlur={(e) => {
                      const val = Number(e.target.value);
                      if (val >= 1 && val !== data.settings.globalDailyCaptionMinutesCap) {
                        void patchSettings({ globalDailyCaptionMinutesCap: val }, "Updated daily cap.");
                      }
                    }}
                    className="w-full rounded border border-[#DFE0E3] px-2.5 py-1.5"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[#5F6368]">Monthly cap (min)</span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    defaultValue={data.settings.globalMonthlyCaptionMinutesCap}
                    onBlur={(e) => {
                      const val = Number(e.target.value);
                      if (val >= 1 && val !== data.settings.globalMonthlyCaptionMinutesCap) {
                        void patchSettings({ globalMonthlyCaptionMinutesCap: val }, "Updated monthly cap.");
                      }
                    }}
                    className="w-full rounded border border-[#DFE0E3] px-2.5 py-1.5"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[#5F6368]">Free user min/mo</span>
                  <input
                    type="number"
                    min={1}
                    max={2000}
                    defaultValue={data.settings.memberCaptionMinutesPerMonth}
                    onBlur={(e) => {
                      const val = Number(e.target.value);
                      if (val >= 1 && val !== data.settings.memberCaptionMinutesPerMonth) {
                        void patchSettings({ memberCaptionMinutesPerMonth: val }, "Updated member limit.");
                      }
                    }}
                    className="w-full rounded border border-[#DFE0E3] px-2.5 py-1.5"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[#5F6368]">Max clip (sec)</span>
                  <input
                    type="number"
                    min={30}
                    max={1800}
                    defaultValue={data.settings.memberMaxVideoSeconds}
                    onBlur={(e) => {
                      const val = Number(e.target.value);
                      if (val >= 30 && val !== data.settings.memberMaxVideoSeconds) {
                        void patchSettings({ memberMaxVideoSeconds: val }, "Updated max clip length.");
                      }
                    }}
                    className="w-full rounded border border-[#DFE0E3] px-2.5 py-1.5"
                  />
                </label>
              </div>
            </section>

            {/* Users table */}
            <section className="rounded-lg border border-[#DFE0E3] bg-white overflow-hidden">
              <div className="border-b border-[#DFE0E3] px-5 py-3 flex items-center justify-between">
                <h2 className="text-base font-semibold">Accounts ({data.users.length})</h2>
                <span className="text-xs text-[#5F6368]">
                  Media auto-deletes after {data.settings.mediaRetentionDays} days for members
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F6F6F7] text-[#5F6368]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">User</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium">Captions</th>
                      <th className="px-4 py-2.5 font-medium">Storage</th>
                      <th className="px-4 py-2.5 font-medium">Projects</th>
                      <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DFE0E3]">
                    {data.users.map((u) => (
                      <tr key={u.id}>
                        <td className="px-4 py-3">
                          <div className="font-medium">{u.name}</div>
                          <div className="text-[#5F6368]">{u.email}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-block rounded border border-[#DFE0E3] px-2 py-0.5 capitalize">
                            {u.role === "owner" ? "owner" : u.status}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {u.captionMinutesUsed} / {u.monthlyCaptionMinutesLimit} min
                        </td>
                        <td className="px-4 py-3">
                          {fmtBytes(u.storageBytesUsed)} / {fmtBytes(u.storageLimitBytes)}
                        </td>
                        <td className="px-4 py-3">{u.projectCount}</td>
                        <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                          {u.role !== "owner" && u.status === "pending" && (
                            <button
                              type="button"
                              onClick={() => void updateUser(u.id, { status: "active" }, `Approved ${u.email}.`)}
                              className="rounded bg-[#17181A] px-2 py-1 text-white"
                            >
                              Approve
                            </button>
                          )}
                          {u.role !== "owner" && u.status !== "pending" && (
                            <button
                              type="button"
                              onClick={() =>
                                void updateUser(
                                  u.id,
                                  { status: u.status === "disabled" ? "active" : "disabled" },
                                  u.status === "disabled" ? `Enabled ${u.email}.` : `Disabled ${u.email}.`,
                                )
                              }
                              className="rounded border border-[#DFE0E3] px-2 py-1 hover:bg-[#F6F6F7]"
                            >
                              {u.status === "disabled" ? "Enable" : "Disable"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void updateUser(u.id, { action: "reset_password" }, `Password reset for ${u.email}.`)
                            }
                            className="rounded border border-[#DFE0E3] px-2 py-1 hover:bg-[#F6F6F7]"
                          >
                            Reset pw
                          </button>
                          {u.role !== "owner" && (
                            <button
                              type="button"
                              onClick={() => void deleteUser(u)}
                              className="rounded border border-[#E5322D]/40 px-2 py-1 text-[#B42318] hover:bg-[#E5322D]/5"
                            >
                              Delete
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Jobs & Projects side by side */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="rounded-lg border border-[#DFE0E3] bg-white overflow-hidden">
                <div className="border-b border-[#DFE0E3] px-5 py-3">
                  <h2 className="text-base font-semibold">Recent jobs ({data.jobs.length})</h2>
                </div>
                <div className="divide-y divide-[#DFE0E3] max-h-80 overflow-y-auto text-xs">
                  {data.jobs.length === 0 && (
                    <p className="p-4 text-[#5F6368]">No jobs recorded yet.</p>
                  )}
                  {data.jobs.map((j) => (
                    <div key={j.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium truncate">
                          {j.kind} · {j.status}
                          {j.queuePosition ? ` (queue #${j.queuePosition})` : ""} · {j.percent}%
                        </p>
                        <p className="text-[#5F6368] truncate">{j.error || j.stage}</p>
                      </div>
                      {(j.status === "queued" || j.status === "running") && (
                        <button
                          type="button"
                          onClick={() => void cancelJob(j.id)}
                          className="shrink-0 rounded border border-[#DFE0E3] px-2 py-1 hover:bg-[#F6F6F7]"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-lg border border-[#DFE0E3] bg-white overflow-hidden">
                <div className="border-b border-[#DFE0E3] px-5 py-3">
                  <h2 className="text-base font-semibold">All projects ({data.projects.length})</h2>
                </div>
                <div className="divide-y divide-[#DFE0E3] max-h-80 overflow-y-auto text-xs">
                  {data.projects.length === 0 && (
                    <p className="p-4 text-[#5F6368]">No projects yet.</p>
                  )}
                  {data.projects.map((p) => (
                    <div key={p.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium truncate">{p.title}</p>
                        <p className="text-[#5F6368] truncate">
                          {p.format} · {p.status} · {Math.round(p.durationMs / 1000)}s
                          {p.mediaPurgedAtIso ? " · media expired" : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void deleteProject(p.id, p.title)}
                        className="shrink-0 rounded border border-[#DFE0E3] px-2 py-1 hover:bg-[#F6F6F7]"
                      >
                        Trash
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            {/* Recent errors */}
            <section className="rounded-lg border border-[#DFE0E3] bg-white overflow-hidden">
              <div className="border-b border-[#DFE0E3] px-5 py-3">
                <h2 className="text-base font-semibold">Recent errors ({data.errors.length})</h2>
              </div>
              <div className="divide-y divide-[#DFE0E3] max-h-64 overflow-y-auto text-xs">
                {data.errors.length === 0 && (
                  <p className="p-4 text-[#5F6368]">No errors logged.</p>
                )}
                {data.errors.map((e) => (
                  <div key={e.id} className="px-4 py-2.5">
                    <span className="font-mono text-[#5F6368]">{e.scope}</span> · {e.message}
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
