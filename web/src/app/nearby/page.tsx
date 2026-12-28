import { AppShell } from "@/components/AppShell";
import { NearbyClient } from "@/components/NearbyClient";

export const metadata = {
  title: "Nearby stops",
};

export default function NearbyPage() {
  return (
    <AppShell>
      <NearbyClient />
    </AppShell>
  );
}
