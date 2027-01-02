import fs from "node:fs";
import { NextResponse } from "next/server";
import { BrandKitSchema, DEFAULT_BRAND_KIT } from "@/lib/schemas/brand";
import { getUserBrandPath, requireUser } from "@/lib/server/auth";
import { getGlobalBrand, saveGlobalBrand, writeJsonAtomic } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  const userPath = getUserBrandPath(auth.user.id);
  if (fs.existsSync(userPath)) {
    try {
      const parsed = BrandKitSchema.safeParse(JSON.parse(fs.readFileSync(userPath, "utf8")));
      if (parsed.success) return NextResponse.json({ brand: parsed.data });
    } catch {
      // Fall through to default.
    }
  }
  return NextResponse.json({
    brand: auth.user.role === "owner" ? getGlobalBrand() : DEFAULT_BRAND_KIT,
  });
}

export async function PUT(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  try {
    const body = await req.json();
    const parsed = BrandKitSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid brand kit", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    writeJsonAtomic(getUserBrandPath(auth.user.id), parsed.data);
    if (auth.user.role === "owner") saveGlobalBrand(parsed.data);
    return NextResponse.json({ brand: parsed.data });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save brand kit" },
      { status: 400 },
    );
  }
}
