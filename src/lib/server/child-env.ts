/**
 * Builds a minimal environment for child subprocesses (ffmpeg, ffprobe, chromium, whisper-cli)
 * so secrets like SARVAM_API_KEY and FIRSTTAKE_ADMIN_SETUP_TOKEN are never inherited.
 */
export function minimalChildEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: process.env.NODE_ENV || "production",
    PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
    HOME: process.env.HOME || "/tmp",
    TMPDIR: process.env.TMPDIR || "/tmp",
    LANG: process.env.LANG || "C.UTF-8",
  };
  if (process.env.FONTCONFIG_PATH) env.FONTCONFIG_PATH = process.env.FONTCONFIG_PATH;
  if (process.env.XDG_RUNTIME_DIR) env.XDG_RUNTIME_DIR = process.env.XDG_RUNTIME_DIR;
  if (process.env.DISPLAY) env.DISPLAY = process.env.DISPLAY;
  if (extra) Object.assign(env, extra);
  return env;
}
