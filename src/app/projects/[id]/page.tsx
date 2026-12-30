import { redirect } from "next/navigation";
import { readProject } from "@/lib/server/project-store";

export default async function ProjectRootRedirect({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const project = readProject(id);
  if (!project) redirect("/");
  if (project.sourceMedia) redirect(`/projects/${id}/edit`);
  if (project.status === "planned") redirect(`/projects/${id}/setup`);
  redirect(`/projects/${id}/plan`);
}
