import { createDefaultEdl } from "@/lib/edl";
import type { AspectRatio } from "@/lib/framing";
import type { CaptionLanguage } from "@/lib/schemas/transcript";
import {
  formatFriendlyServiceError,
  getUserQuotaUsage,
  readUserDictionary,
  readUsers,
  recordCaptionUsage,
  recordExportUsage,
  releaseCaptionReservation,
} from "@/lib/server/auth";
import { FfmpegRenderer } from "@/lib/server/ffmpeg-renderer";
import { registerJobRecoveryHandler, type JobHandle } from "@/lib/server/jobs";
import {
  appendExportRecord,
  getProjectExportsDir,
  getProjectSourcePath,
  readEdl,
  readProject,
  readTranscript,
  resolveSafeAssetPath,
  saveTranscript,
} from "@/lib/server/project-store";
import { SarvamTranscriber } from "@/lib/server/sarvam-transcriber";
import { WhisperCppTranscriber } from "@/lib/server/whisper-transcriber";

export interface TranscribeRetrySpec {
  language: CaptionLanguage;
  tier: "draft" | "accurate";
  customWords: string[];
  applyDictionary: boolean;
}

export interface ExportRetrySpec {
  ratios: AspectRatio[];
  burnCaptions: boolean;
  normalizeLoudness: boolean;
  thumbnailTimeSec: number | null;
  thumbnailTitle: string | null;
  cropOffsetX?: number;
  cropOffsetY?: number;
}

export function buildTranscribeRunner(
  projectId: string,
  userId: string,
  spec: TranscribeRetrySpec,
  reservationId?: string | null,
): (handle: JobHandle) => Promise<void> {
  return async (handle) => {
    let billedSec = 0;
    try {
      const project = readProject(projectId);
      if (!project?.sourceMedia) {
        throw new Error("Project recording not found.");
      }
      const user = readUsers().find((u) => u.id === userId);
      const sourcePath = getProjectSourcePath(projectId, project.sourceMedia.filename);
      const useSarvam = Boolean(process.env.SARVAM_API_KEY?.trim());
      const userDict =
        spec.applyDictionary && user
          ? readUserDictionary({ id: user.id, role: user.role })
          : {};
      const transcriber = useSarvam ? new SarvamTranscriber() : new WhisperCppTranscriber();
      const transcript = await transcriber.transcribe({
        audioPath: sourcePath,
        language: spec.language,
        tier: spec.tier,
        customWords: spec.customWords,
        applyDictionary: spec.applyDictionary,
        dictionary: userDict,
        signal: handle.signal,
        onProgress: (pct, msg) => handle.update(pct, msg),
        onChunkBilled: useSarvam
          ? (sec) => {
              billedSec += sec;
              recordCaptionUsage(userId, sec);
            }
          : undefined,
      });
      saveTranscript(projectId, transcript);
      if (
        useSarvam &&
        billedSec === 0 &&
        transcript.audioDurationSec > 0 &&
        !transcript.notice?.includes("No speech")
      ) {
        recordCaptionUsage(userId, transcript.audioDurationSec);
      }
      handle.complete({ transcript });
    } catch (err) {
      const friendly = formatFriendlyServiceError(err);
      handle.fail(new Error(friendly.message));
    } finally {
      if (reservationId) releaseCaptionReservation(reservationId);
    }
  };
}

export function buildExportRunner(
  projectId: string,
  userId: string,
  spec: ExportRetrySpec,
): (handle: JobHandle) => Promise<void> {
  return async (handle) => {
    try {
      const project = readProject(projectId);
      if (!project?.sourceMedia) {
        throw new Error("No recording attached to export.");
      }
      const user = readUsers().find((u) => u.id === userId);
      const sourcePath = getProjectSourcePath(projectId, project.sourceMedia.filename);
      const outputDir = getProjectExportsDir(projectId);
      const transcript = readTranscript(projectId);
      const edl =
        readEdl(projectId) ??
        createDefaultEdl(
          project.framing.aspectRatio,
          Math.max(0.5, project.sourceMedia.durationMs / 1000),
        );
      const musicPath = project.brand.musicTrack
        ? resolveSafeAssetPath(projectId, project.brand.musicTrack.filename)
        : null;

      const renderer = new FfmpegRenderer();
      const exportsDone = [];
      for (let i = 0; i < spec.ratios.length; i++) {
        if (user) {
          const curUsage = getUserQuotaUsage({ ...user });
          if (curUsage.storageBytesUsed >= curUsage.storageLimitBytes) {
            throw new Error("Storage limit reached. Delete old exports or projects before exporting.");
          }
        }
        const ratio = spec.ratios[i]!;
        const rec = await renderer.render({
          projectId,
          sourcePath,
          outputDir,
          ratio,
          cropOffsetX: spec.cropOffsetX ?? project.framing.cropOffsetX,
          cropOffsetY: spec.cropOffsetY ?? project.framing.cropOffsetY,
          sourceRotationDeg: project.framing.rotationDeg,
          edl: { ...edl, ratio },
          transcript,
          brand: project.brand,
          burnCaptions: spec.burnCaptions,
          normalizeLoudness: spec.normalizeLoudness,
          thumbnailTimeSec: spec.thumbnailTimeSec,
          thumbnailTitle: spec.thumbnailTitle,
          musicPath,
          signal: handle.signal,
          onProgress: (pct, stage) => {
            const overall = Math.round(((i + pct / 100) / spec.ratios.length) * 100);
            handle.update(overall, `[${ratio}] ${stage}`);
          },
        });
        appendExportRecord(projectId, rec);
        exportsDone.push(rec);
      }
      recordExportUsage(userId);
      handle.complete({ exports: exportsDone });
    } catch (err) {
      const friendly = formatFriendlyServiceError(err);
      handle.fail(new Error(friendly.message));
    }
  };
}

// Register one-time automatic restart recovery handlers whenever job runners module loads.
registerJobRecoveryHandler("transcribe", (state) => {
  if (!state.ownerId || !state.retrySpec) return null;
  return buildTranscribeRunner(state.projectId, state.ownerId, state.retrySpec as TranscribeRetrySpec);
});

registerJobRecoveryHandler("export", (state) => {
  if (!state.ownerId || !state.retrySpec) return null;
  return buildExportRunner(state.projectId, state.ownerId, state.retrySpec as ExportRetrySpec);
});
