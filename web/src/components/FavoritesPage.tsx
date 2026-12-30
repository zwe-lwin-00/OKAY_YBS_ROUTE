"use client";

import Link from "next/link";
import { useFavoriteRoutes, useFavoriteStops } from "@/lib/favorites";
import { useLocale } from "@/lib/i18n";
import { EmptyState } from "./EmptyState";
import { RouteRow } from "./RouteRow";

export function FavoritesPage() {
  const { t } = useLocale();
  const { items: routes, toggle: toggleRoute, failed: routeError } = useFavoriteRoutes();
  const { items: stops, toggle: toggleStop, failed: stopError } = useFavoriteStops();

  return (
    <div>
      <div className="mb-5">
        <h1 className="font-[family-name:var(--font-syne)] text-2xl font-bold text-ink sm:text-3xl">
          {t("favorites")}
        </h1>
        <p className="mm mt-1 text-sm text-ink-soft">{t("favorites_sub")}</p>
        {(routeError || stopError) && <p role="alert">{t("storage_error")}</p>}
      </div>

      <section className="mb-8">
        <h2 className="mb-2 font-[family-name:var(--font-syne)] text-lg font-bold">
          {t("fav_routes")}
        </h2>
        {routes.length ? (
          <div className="overflow-hidden surface-quiet px-3 backdrop-blur">
            {routes.map((route) => (
              <div key={route.slug} className="relative">
                <RouteRow route={route} />
                <button
                  type="button"
                  aria-label={t("remove_favorite_route", { line: route.bus_line })}
                  className="absolute right-2 top-3 rounded-full bg-white/90 px-2 py-1 text-xs font-bold text-ink-soft"
                  onClick={() => toggleRoute(route)}
                >
                  <span aria-hidden>★</span>
                </button>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            title={t("no_fav_routes")}
            action={
              <Link
                href="/routes"
                className="rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                {t("nav_routes")}
              </Link>
            }
          />
        )}
      </section>

      <section>
        <h2 className="mb-2 font-[family-name:var(--font-syne)] text-lg font-bold">
          {t("fav_stops")}
        </h2>
        {stops.length ? (
          <div className="overflow-hidden surface-quiet px-3 backdrop-blur">
            {stops.map((stop) => (
              <div
                key={stop.id}
                className="flex items-start gap-3 border-b border-line py-3 last:border-b-0"
              >
                <Link href={`/stops?id=${encodeURIComponent(stop.id)}`} className="min-w-0 flex-1">
                  <p className="font-semibold text-ink">{stop.name_en}</p>
                  <p className="mm text-sm text-ink-soft">{stop.name_mm}</p>
                  {stop.road ? (
                    <p className="mt-1 text-xs text-ink-soft">{stop.road}</p>
                  ) : null}
                </Link>
                <button
                  type="button"
                  aria-label={t("remove_favorite_stop", { name: stop.name_en })}
                  className="rounded-full bg-white px-2 py-1 text-xs font-bold text-ink-soft"
                  onClick={() => toggleStop(stop)}
                >
                  <span aria-hidden>★</span>
                </button>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            title={t("no_fav_stops")}
            action={
              <Link
                href="/stops"
                className="rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                {t("nav_stops")}
              </Link>
            }
          />
        )}
      </section>
    </div>
  );
}
