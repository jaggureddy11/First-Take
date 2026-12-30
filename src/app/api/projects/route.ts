import { NextResponse } from "next/server";
import { CreateProjectInputSchema } from "@/lib/schemas/project";
import { createProject, listProjects } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ projects: listProjects() });
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = CreateProjectInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid project request", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const project = createProject(parsed.data);
    return NextResponse.json({ project }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not create project" },
      { status: 500 },
    );
  }
}
