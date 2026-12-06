import { db } from "@/lib/db";
import { requireProject } from "@/lib/auth";
import { BrandForm } from "./brand-form";

export default async function BrandPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ website?: string }>;
}) {
  const { slug } = await params;
  const { website } = await searchParams;
  const { project } = await requireProject(slug);
  const brand = await db.brand.findUnique({ where: { projectId: project.id } });
  if (!brand) return null;

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-xl font-semibold">Brand identity</h2>
        <p className="text-sm text-muted-foreground">
          Set this up once. The AI writes in this voice, and every slide is painted with these colors, fonts and logo.
        </p>
      </div>
      <BrandForm slug={slug} initial={JSON.parse(JSON.stringify(brand))} initialWebsite={website?.slice(0, 300)} />
    </div>
  );
}
