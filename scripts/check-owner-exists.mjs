import fs from "node:fs";
import path from "node:path";

const dataDir = path.resolve(process.env.FIRSTTAKE_DATA_DIR || ".firsttake-data");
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
