import { NextResponse } from "next/server";
import { BrandKitSchema } from "@/lib/schemas/brand";
import { getUserBrand, requireUser, saveUserBrand } from "@/lib/server/auth";
import { saveGlobalBrand } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  return NextResponse.json({ brand: getUserBrand(auth.user) });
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
    saveUserBrand(auth.user.id, parsed.data);
    if (auth.user.role === "owner") saveGlobalBrand(parsed.data);
    return NextResponse.json({ brand: parsed.data });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save brand kit" },
      { status: 400 },
    );
  }
}
