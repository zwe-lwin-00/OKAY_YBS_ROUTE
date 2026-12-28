"use client";

import type { RouteSummary, StopPlace } from "@/lib/types";
import { useFavoriteRoutes, useFavoriteStops } from "@/lib/favorites";
import { useLocale } from "@/lib/i18n";

function FavoriteButton({ on, toggle, failed }: { on: boolean; toggle: () => void; failed: boolean }) {
  const { t } = useLocale();
  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        className={`inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-xs font-bold transition ${
          on ? "bg-accent text-accent-ink" : "border border-line bg-bg-elevated text-ink-soft"
        }`}
        aria-pressed={on}
      >
        <span aria-hidden>{on ? "★" : "☆"}</span>
        {on ? t("saved") : t("save")}
      </button>
      {failed && <p className="text-xs text-red-700" role="alert">{t("storage_error")}</p>}
    </div>
  );
}

export function FavoriteRouteButton({ route }: { route: RouteSummary }) {
  const { items, toggle, failed } = useFavoriteRoutes();
  return <FavoriteButton on={items.some((r) => r.slug === route.slug)} toggle={() => toggle(route)} failed={failed} />;
}

export function FavoriteStopButton({ stop }: { stop: StopPlace }) {
  const { items, toggle, failed } = useFavoriteStops();
  return <FavoriteButton on={items.some((s) => s.id === stop.id)} toggle={() => toggle(stop)} failed={failed} />;
}
