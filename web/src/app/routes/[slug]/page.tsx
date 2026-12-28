import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { RouteDetail } from "@/components/RouteDetail";
import { getRouteBySlug } from "@/lib/data";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: PageProps) {
  const { slug } = await params;
  const result = await getRouteBySlug(slug);
  if (!result) return { title: "Route not found" };
  return {
    title: `Line ${result.summary.bus_line}`,
    description: result.summary.line_name,
  };
}

export default async function RouteDetailPage({ params }: PageProps) {
  const { slug } = await params;
  const result = await getRouteBySlug(slug);
  if (!result) notFound();

  const { summary, data } = result;
  return (
    <AppShell>
      <RouteDetail key={slug} summary={summary} stops={data.stops} meta={data.direction_meta} />
    </AppShell>
  );
}
