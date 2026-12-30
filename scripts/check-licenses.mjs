import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const ALLOWED_LICENSES = new Set([
  "MIT",
  "ISC",
  "Apache-2.0",
  "BlueOak-1.0.0",
  "OFL-1.1",
  "Unlicense",
  "MPL-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BSD-3-Clause-Clear",
]);

const NAMED_EXCEPTIONS = new Map([
  ["caniuse-lite", "CC-BY-4.0"],
]);

const BANNED_EXACT = new Set([
  "gsap",
  "remotion",
  "mongodb",
  "@ffmpeg/core",
  "@ffmpeg/core-mt",
  "@mediabunny/aac-encoder",
  "jassub",
  "sharp",
  "minio",
]);

const BANNED_PREFIXES = ["@gsap/", "@remotion/", "@img/sharp-"];

const ALLOWED_LICENSE_RE = /^(MIT|ISC|Apache-2\.0|BlueOak-1\.0\.0|OFL-1\.1|Unlicense|MPL-2\.0|BSD(?:-[23]-Clause(?:-Clear)?)?)$/i;

function isBannedName(name) {
  if (BANNED_EXACT.has(name)) return true;
  return BANNED_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function normalizeLicense(pkg) {
  if (typeof pkg.license === "string" && pkg.license.trim()) {
    return pkg.license.trim();
  }
  if (pkg.license && typeof pkg.license === "object" && typeof pkg.license.type === "string") {
    return pkg.license.type.trim();
  }
  if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) {
    return pkg.licenses.map((l) => (typeof l === "string" ? l : l.type)).filter(Boolean).join(" OR ");
  }
  return "";
}

function isExpressionAllowed(raw) {
  if (!raw) return false;
  const cleaned = raw.replace(/^\((.+)\)$/, "$1").trim();
  if (ALLOWED_LICENSES.has(cleaned) || ALLOWED_LICENSE_RE.test(cleaned)) {
    return true;
  }
  // Support OR expressions where at least one branch is allowed (e.g., "(MIT OR CC0-1.0)")
  if (cleaned.includes(" OR ")) {
    return cleaned.split(/\s+OR\s+/).some((part) => isExpressionAllowed(part));
  }
  // Support AND expressions only if EVERY branch is allowed
  if (cleaned.includes(" AND ")) {
    return cleaned.split(/\s+AND\s+/).every((part) => isExpressionAllowed(part));
  }
  return false;
}

function collectInstalledPackages() {
  const found = new Map();
  const pnpmDir = path.join(ROOT, "node_modules", ".pnpm");
  if (fs.existsSync(pnpmDir)) {
    for (const entry of fs.readdirSync(pnpmDir)) {
      const nm = path.join(pnpmDir, entry, "node_modules");
      if (!fs.existsSync(nm)) continue;
      for (const item of fs.readdirSync(nm)) {
        if (item.startsWith(".")) continue;
        const itemPath = path.join(nm, item);
        if (item.startsWith("@")) {
          if (!fs.statSync(itemPath).isDirectory()) continue;
          for (const scoped of fs.readdirSync(itemPath)) {
            readPkgJson(path.join(itemPath, scoped, "package.json"), found);
          }
        } else {
          readPkgJson(path.join(itemPath, "package.json"), found);
        }
      }
    }
  }
  return Array.from(found.values()).sort((a, b) => a.key.localeCompare(b.key));
}

function readPkgJson(filePath, found) {
  if (!fs.existsSync(filePath)) return;
  try {
    const pkg = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!pkg.name || !pkg.version) return;
    const key = `${pkg.name}@${pkg.version}`;
    if (!found.has(key)) {
      found.set(key, { key, name: pkg.name, version: pkg.version, license: normalizeLicense(pkg) });
    }
  } catch {
    // Ignore malformed fixture package.json files inside subtrees.
  }
}

function scanForGsap(errors) {
  const roots = ["src", "public", "scripts", "next.config.ts"];
  const exts = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".css", ".html", ".json"]);
  const patterns = [
    /from\s+["']gsap(?:\/[^"']*)?["']/i,
    /require\s*\(\s*["']gsap(?:\/[^"']*)?["']\s*\)/i,
    /import\s*\(\s*["']gsap(?:\/[^"']*)?["']\s*\)/i,
    /greensock\.com/i,
    /cdn\.jsdelivr\.net\/npm\/gsap/i,
    /cdnjs\.cloudflare\.com\/ajax\/libs\/gsap/i,
    /unpkg\.com\/gsap/i,
  ];

  function walk(target) {
    if (!fs.existsSync(target)) return;
    const stat = fs.statSync(target);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(target)) {
        walk(path.join(target, entry));
      }
      return;
    }
    const rel = path.relative(ROOT, target);
    if (rel === "scripts/check-licenses.mjs") return;
    if (!exts.has(path.extname(target))) return;
    const content = fs.readFileSync(target, "utf8");
    for (const pat of patterns) {
      if (pat.test(content)) {
        errors.push(`GSAP reference forbidden in ${rel} (matched ${pat})`);
      }
    }
  }

  for (const r of roots) walk(path.join(ROOT, r));
}

function checkThirdPartyAttribution(errors) {
  const noticesPath = path.join(ROOT, "THIRD_PARTY_NOTICES.md");
  if (!fs.existsSync(noticesPath)) {
    errors.push("Missing THIRD_PARTY_NOTICES.md");
    return;
  }
  const text = fs.readFileSync(noticesPath, "utf8");
  for (const [name, lic] of NAMED_EXCEPTIONS.entries()) {
    if (!text.includes(name) || !text.includes(lic)) {
      errors.push(`THIRD_PARTY_NOTICES.md must attribute named exception ${name} (${lic})`);
    }
  }
}

const errors = [];
const warnings = [];
const packages = collectInstalledPackages();

if (packages.length === 0) {
  errors.push("No installed packages found under node_modules/.pnpm");
}

for (const pkg of packages) {
  if (isBannedName(pkg.name)) {
    errors.push(`BANNED package installed: ${pkg.key} (license: ${pkg.license || "unknown"})`);
    continue;
  }
  const exceptionLic = NAMED_EXCEPTIONS.get(pkg.name);
  if (exceptionLic && pkg.license === exceptionLic) {
    warnings.push(`EXCEPTION allowed: ${pkg.key} (${pkg.license}) — attributed in THIRD_PARTY_NOTICES.md`);
    continue;
  }
  if (!isExpressionAllowed(pkg.license)) {
    errors.push(`DISALLOWED/UNKNOWN license: ${pkg.key} -> "${pkg.license || "MISSING"}" (ask user before allowing)`);
  }
}

scanForGsap(errors);
checkThirdPartyAttribution(errors);

console.log(`Scanned ${packages.length} installed packages.`);
for (const w of warnings) console.log(`  [exception] ${w}`);

if (errors.length > 0) {
  console.error(`\nLicense gate FAILED (${errors.length} issue(s)):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log("License gate PASSED (no banned packages, no unknown licenses, no GSAP references).");
