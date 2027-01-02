import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const dataDir = path.resolve(process.env.FIRSTTAKE_DATA_DIR || ".firsttake-data");
const dbPath = path.join(dataDir, "firsttake.sqlite");

if (fs.existsSync(dbPath)) {
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner'").get();
    db.close();
    if (Number(row?.n ?? 0) > 0) process.exit(0);
  } catch {
    // Fall through to legacy JSON check.
  }
}

const usersPath = path.join(dataDir, "auth", "users.json");
if (!fs.existsSync(usersPath)) {
  process.exit(1);
}
try {
  const users = JSON.parse(fs.readFileSync(usersPath, "utf8"));
  const hasOwner = Array.isArray(users) && users.some((u) => u && u.role === "owner");
  process.exit(hasOwner ? 0 : 1);
} catch {
  process.exit(1);
}
