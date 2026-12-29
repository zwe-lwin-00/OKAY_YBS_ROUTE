"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { RouteSummary } from "@/lib/types";
import { filterRoutes, uniqueAgencies } from "@/lib/search";
import { useLocale } from "@/lib/i18n";
import { EmptyState } from "./EmptyState";
import { RouteRow } from "./RouteRow";
import { useStopSearch } from "./useStopSearch";

export function RoutesExplorer({
  routes,
  initialQuery = "",
}: {
  routes: RouteSummary[];
  initialQuery?: string;
}) {
  const { t } = useLocale();
  const [query, setQuery] = useState(initialQuery);
  const [qrOnly, setQrOnly] = useState(false);
  const [agency, setAgency] = useState("");
  const agencies = useMemo(() => uniqueAgencies(routes), [routes]);
  const textSearch = Boolean(query.trim()) && !/^(?:ybs\s*)?[0-9၀-၉]+$/i.test(query.trim());
  const showStops = textSearch && !qrOnly && !agency;
  const search = useStopSearch(textSearch ? query : null);

  const filtered = useMemo(
    () => filterRoutes(routes, query, { qrOnly, agency, serving: search?.routes }),
    [routes, query, qrOnly, agency, search],
  );

  return (
    <div>
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-[1.25rem] border border-line bg-white/85 p-2 shadow-[var(--shadow)] backdrop-blur">
          <span className="grid h-11 w-11 place-items-center text-brand" aria-hidden>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
          </span>
          <input
            aria-label={t("search")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search_routes_ph")}
            className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-ink-soft/70"
            autoFocus
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-bg-elevated px-3 text-sm">
            <input
              type="checkbox"
              checked={qrOnly}
              onChange={(e) => setQrOnly(e.target.checked)}
              className="accent-[var(--brand)]"
            />
            QR
          </label>
          <select aria-label={t("agency")}
            value={agency}
            onChange={(e) => setAgency(e.target.value)}
            className="min-h-11 rounded-full border border-line bg-bg-elevated px-3 text-sm outline-none"
          >
            <option value="">{t("all_agencies")}</option>
            {agencies.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
      </div>

      {textSearch && (!search ? (
        <p className="mt-4 text-sm text-ink-soft" role="status">{t("searching")}</p>
      ) : search.failed ? (
        <p className="mt-4 text-sm text-red-700" role="alert">{t("search_failed")}</p>
      ) : showStops && search.stops.length > 0 ? (
        <section className="mt-4">
          <h2 className="text-sm font-semibold text-ink">{t("nav_stops")}</h2>
          <div className="mt-2 surface px-3">
            {search.stops.slice(0, 4).map((stop) => (
              <Link key={stop.id} href={`/stops?id=${encodeURIComponent(stop.short_id ?? stop.id)}`}
                className="block border-b border-line py-3 last:border-0">
                <span className="font-semibold text-brand">{stop.name_en} · {stop.name_mm}</span>
                <span className="block text-xs text-ink-soft">
                  {stop.road} · {t("routes_count", { n: stop.route_count })}
                  {stop.ambiguous && ` · ${stop.latitude.toFixed(4)}, ${stop.longitude.toFixed(4)}`}
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : null)}

      <p className="mt-4 text-sm text-ink-soft" role="status" aria-live="polite">
        {t("routes_count", { n: filtered.length })}
      </p>

      {filtered.length ? (
        <div className="mt-2 overflow-hidden surface-quiet px-3 backdrop-blur">
          {filtered.map((route) => (
            <RouteRow key={route.slug} route={route} />
          ))}
        </div>
      ) : !textSearch || (search && (!showStops || !search.stops.length)) ? (
        <div className="mt-3">
          <EmptyState title={t("empty_routes")} />
        </div>
      ) : null}
    </div>
  );
}
