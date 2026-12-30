import { NextResponse } from "next/server";
import { BrandKitSchema } from "@/lib/schemas/brand";
import { getGlobalBrand, saveGlobalBrand } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ brand: getGlobalBrand() });
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    const parsed = BrandKitSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid brand kit", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    return NextResponse.json({ brand: saveGlobalBrand(parsed.data) });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save brand kit" },
      { status: 400 },
    );
  }
}
