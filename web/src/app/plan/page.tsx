import { Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { TripPlanner } from "@/components/TripPlanner";

export const metadata = {
  title: "Trip planner",
  description:
    "Compare Yangon YBS trips with maps, direct rides, up to three transfers, and shareable stop-to-stop links.",
};

function PlanFallback() {
  return (
    <div className="surface p-5 text-sm text-ink-soft">
      Loading planner…
    </div>
  );
}

export default function PlanPage() {
  return (
    <AppShell>
      <Suspense fallback={<PlanFallback />}>
        <TripPlanner />
      </Suspense>
    </AppShell>
  );
}
