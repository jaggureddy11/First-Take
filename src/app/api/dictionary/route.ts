import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { DATA_ROOT } from "@/lib/server/project-store";
import { readCustomDictionary } from "@/lib/server/whisper-transcriber";

const DICTIONARY_PATH = path.join(DATA_ROOT, "dictionary.json");

const PatchDictionarySchema = z.object({
  from: z.string().min(1).max(120),
  to: z.string().max(120),
});

export async function GET() {
  return NextResponse.json({ dictionary: readCustomDictionary() });
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = PatchDictionarySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Expected { from, to } strings." }, { status: 400 });
  }

  const dict = readCustomDictionary();
  const key = parsed.data.from.trim();
  const val = parsed.data.to.trim();
  if (!val) {
    delete dict[key];
  } else {
    dict[key] = val;
  }

  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.writeFileSync(DICTIONARY_PATH, JSON.stringify(dict, null, 2), "utf8");
  return NextResponse.json({ dictionary: dict });
}
