import { NextResponse } from "next/server";
import { adminListUsers, requireOwner } from "@/lib/server/auth";
import { getDiskHealth } from "@/lib/server/disk-health";
import { listQueueCounts, listRecentJobs } from "@/lib/server/jobs";
import { purgeExpiredMedia } from "@/lib/server/retention";
import { listRecentErrors } from "@/lib/server/security";
import {
  getAppSettings,
  getGlobalDailyCaptionSeconds,
  getGlobalMonthlyCaptionSeconds,
} from "@/lib/server/settings";
import { listProjects } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = requireOwner(req);
  if ("response" in auth) return auth.response;
  purgeExpiredMedia();

  let disk: ReturnType<typeof getDiskHealth> | null = null;
  try {
    disk = getDiskHealth();
  } catch {
    disk = null;
  }

  const settings = getAppSettings();
  const users = adminListUsers();
  const jobs = listRecentJobs(60);
  const queue = listQueueCounts();
  const errors = listRecentErrors(50);
  const projects = listProjects().map((p) => ({
    id: p.id,
    title: p.title,
    ownerId: p.ownerId ?? null,
    format: p.format,
    status: p.status,
    durationMs: p.sourceMedia?.durationMs ?? 0,
    mediaPurgedAtIso: p.mediaPurgedAtIso ?? null,
    updatedAtIso: p.updatedAtIso,
  }));

  return NextResponse.json({
    settings,
    globalUsage: {
      dailyCaptionMinutesUsed: Number((getGlobalDailyCaptionSeconds() / 60).toFixed(1)),
      dailyCaptionMinutesCap: settings.globalDailyCaptionMinutesCap,
      monthlyCaptionMinutesUsed: Number((getGlobalMonthlyCaptionSeconds() / 60).toFixed(1)),
      monthlyCaptionMinutesCap: settings.globalMonthlyCaptionMinutesCap,
    },
    users,
    projects,
    jobs,
    queue,
    errors,
    disk,
  });
}
