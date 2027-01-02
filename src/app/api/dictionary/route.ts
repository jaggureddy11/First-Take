import { NextResponse } from "next/server";
import { z } from "zod";
import { readUserDictionary, requireUser, writeUserDictionary } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PatchDictionarySchema = z.object({
  from: z.string().min(1).max(120),
  to: z.string().max(120),
});

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  return NextResponse.json({ dictionary: readUserDictionary(auth.user) });
}

export async function POST(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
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

  const dict = readUserDictionary(auth.user);
  const key = parsed.data.from.trim();
  const val = parsed.data.to.trim();
  if (key === "__proto__" || key === "constructor" || key === "prototype") {
    return NextResponse.json({ error: "Invalid dictionary key." }, { status: 400 });
  }
  if (!val) {
    delete dict[key];
  } else {
    if (!(key in dict) && Object.keys(dict).length >= 500) {
      return NextResponse.json({ error: "Dictionary limit (500 entries) reached." }, { status: 400 });
    }
    dict[key] = val;
  }

  writeUserDictionary(auth.user.id, dict);
  return NextResponse.json({ dictionary: dict });
}
