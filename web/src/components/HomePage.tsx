"use client";

import Link from "next/link";
import type { RouteSummary, StopPlace } from "@/lib/types";
import { useLocale } from "@/lib/i18n";
import { useRef, useState } from "react";
import { NavIcon } from "./AppShell";
import { StopPicker } from "./StopPicker";
import { useDeviceValue } from "@/lib/use-device-value";
import { RouteRow } from "./RouteRow";
import { SearchBar } from "./SearchBar";
import { TripMap } from "./TripMap";

function Shortcut({ kind }: { kind: "home_stop" | "work_stop" }) {
  const { t, locale } = useLocale();
  const [stored, save, failed] = useDeviceValue(`ybs-${kind}`);
  const [editing, setEditing] = useState(false);
  const params = new URLSearchParams(stored);
  const id = params.get("id");
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-bg-elevated px-3 py-2">
      <div className="flex items-center justify-between gap-1">
        {id ? (
          <Link className="min-w-0 flex-1 text-sm font-bold text-brand" href={`/plan?to=${encodeURIComponent(id)}`}>
            {t(kind)} →
            <span className="block truncate text-xs font-normal text-ink-soft">{params.get(locale) || params.get("en")}</span>
          </Link>
        ) : (
          <button className="min-h-11 flex-1 text-left text-sm font-semibold" onClick={() => setEditing(true)}>
            ＋ {t(kind)}
          </button>
        )}
        {(editing || id) && (
          <button className="min-h-11 text-xs text-ink-soft" onClick={() => setEditing(!editing)}>
            {t(editing ? "close" : "edit")}
          </button>
        )}
      </div>
      {editing && (
        <div className="pb-2">
          <StopPicker label={t(kind)} value={null} placeholder={t("search_stops_ph")} onChange={(place) => {
            if (!place) return;
            save(new URLSearchParams({ id: place.short_id ?? place.id, en: place.name_en, mm: place.name_mm }).toString());
            setEditing(false);
          }} />
          {id && <button className="mt-2 text-sm text-brand" onClick={() => { save(""); setEditing(false); }}>{t("clear")}</button>}
        </div>
      )}
      {failed && <p role="alert">{t("storage_error")}</p>}
    </div>
  );
}

export function HomePage({
  routes,
  featured,
}: {
  routes: RouteSummary[];
  featured: RouteSummary[];
}) {
  const { t } = useLocale();
  const [from, setFrom] = useState<StopPlace | null>(null);
  const [to, setTo] = useState<StopPlace | null>(null);
  const [mapPicker, setMapPicker] = useState<"from" | "to" | null>(null);
  const fromMapTrigger = useRef<HTMLButtonElement>(null);
  const toMapTrigger = useRef<HTMLButtonElement>(null);
  const params = new URLSearchParams();
  if (from) params.set("from", from.short_id ?? from.id);
  if (to) params.set("to", to.short_id ?? to.id);
  const gpsParams = new URLSearchParams({ gps: "1" });
  if (to) gpsParams.set("to", to.short_id ?? to.id);

  function closeMapPicker() {
    const role = mapPicker;
    setMapPicker(null);
    requestAnimationFrame(() => (role === "from" ? fromMapTrigger : toMapTrigger).current?.focus());
  }

  return (
    <div>
      <section className="journey-banner animate-rise">
        <svg className="journey-art" viewBox="0 0 480 320" fill="none" aria-hidden="true">
          <defs>
            <pattern id="street-grid" width="40" height="40" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
              <path d="M0 40V0H40" stroke="#ffffff" strokeOpacity=".17" strokeWidth="2" />
            </pattern>
          </defs>
          <rect width="480" height="320" fill="url(#street-grid)" />
          <g strokeWidth="10" strokeLinecap="round" strokeLinejoin="round">
            <path d="M60 350V251Q60 229 82 229H201L345 85H460" stroke="#8ef0c7" />
            <path d="M143 -20V126L260 243H408L500 151" stroke="#ffc14a" />
            <path d="M209 350V285L293 201H491" stroke="#f3fff9" />
          </g>
          {[[60,270],[143,75],[143,229],[230,213],[274,156],[345,85],[403,243],[344,201],[209,285]].map(([x,y]) =>
            <circle key={`${x}-${y}`} cx={x} cy={y} r="9" fill="white" stroke="#093d34" strokeWidth="5" />)}
          <g transform="translate(274 148)">
            <path d="M0 0C-5-8-41-37-41-63A41 41 0 0 1 41-63C41-37 5-8 0 0Z" fill="#fff" />
            <rect x="-21" y="-85" width="42" height="42" rx="9" fill="#075441"/>
            <rect x="-15" y="-78" width="30" height="17" rx="4" fill="#bcf6e3"/>
            <path d="M-13-46v6m26-6v6" stroke="#075441" strokeWidth="7" strokeLinecap="round"/>
            <path d="M-13-53h4m18 0h4" stroke="#ffbf37" strokeWidth="5" strokeLinecap="round"/>
          </g>
        </svg>
        <div className="md:w-3/5">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-emerald-100">
            <span className="h-2 w-2 rounded-full bg-accent" /> Yangon · {t("routes_count", { n: routes.length })}
          </p>
          <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-white sm:text-4xl">{t("journey")}</h1>
          <p className="mm mt-1 text-sm text-emerald-50">{t("journey_intro")}</p>
        </div>
      </section>

      <section className="surface relative z-10 mx-2 -mt-3 p-4 sm:mx-5 sm:p-5" aria-label={t("trip_planner")}>
        <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <div>
            <StopPicker label={t("origin")} placeholder={t("search_stops_ph")} value={from} onChange={setFrom} />
            <button
              ref={fromMapTrigger}
              type="button"
              className="mt-2 min-h-10 text-sm font-bold text-brand"
              aria-expanded={mapPicker === "from"}
              onClick={() => setMapPicker("from")}
            >
              {t("pick_from_map")}
            </button>
          </div>
          <button type="button" aria-label={t("swap")} onClick={() => { setFrom(to); setTo(from); }}
            className="min-h-11 rounded-xl border border-line px-4 font-bold text-brand">
            ↕ <span className="sm:sr-only">{t("swap")}</span>
          </button>
          <div>
            <StopPicker label={t("destination")} placeholder={t("destination_stop")} value={to} onChange={setTo} />
            <button
              ref={toMapTrigger}
              type="button"
              className="mt-2 min-h-10 text-sm font-bold text-brand"
              aria-expanded={mapPicker === "to"}
              onClick={() => setMapPicker("to")}
            >
              {t("pick_to_map")}
            </button>
          </div>
        </div>
        {mapPicker && (
          <div
            className="mt-3 rounded-2xl border border-line p-2"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                closeMapPicker();
              }
            }}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <strong className="text-sm">{t(mapPicker === "from" ? "map_pick_from" : "map_pick_to")}</strong>
              <button type="button" className="btn-secondary" onClick={closeMapPicker}>{t("close")}</button>
            </div>
            <TripMap
              className="h-96 w-full"
              initialShowAllStops
              initialSelectionRole={mapPicker}
              from={from}
              to={to}
              onSelectStop={(stop, role) => {
                if (role === "from") setFrom(stop);
                else setTo(stop);
                requestAnimationFrame(closeMapPicker);
              }}
            />
          </div>
        )}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          {from && to && from.id !== to.id ? (
            <Link href={`/plan?${params.toString()}`} className="btn-primary flex min-h-12 flex-1 items-center justify-center px-5 text-center">
              {t("find_trips")} →
            </Link>
          ) : (
            <button type="button" disabled className="btn-primary min-h-12 flex-1 px-5 opacity-50">{t("find_trips")} →</button>
          )}
          <Link href={`/plan?${gpsParams.toString()}`} className="min-h-11 content-center text-center text-sm font-bold text-brand">{t("journey_location")} →</Link>
        </div>
        {from && to && from.id === to.id && <p role="status" className="mt-2 text-sm text-ink-soft">{t("journey_same_stop")}</p>}
      </section>

      <nav className="my-4 grid grid-cols-3 gap-2 sm:gap-4">
        {([["plan", "trip_planner"], ["nearby", "nearby_stops"], ["stops", "stop_search"]] as const).map(([icon, label]) => (
          <Link key={icon} href={`/${icon}`} className="surface flex flex-col items-center justify-center gap-2 p-3 text-center text-xs font-bold hover:border-brand sm:flex-row sm:justify-start sm:p-4 sm:text-base">
            <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-brand-soft text-brand">
              <NavIcon name={icon} />
            </span>
            {t(label)}
          </Link>
        ))}
      </nav>
      <div className="grid items-start gap-2 sm:grid-cols-2 sm:gap-4">
        <Shortcut kind="home_stop" />
        <Shortcut kind="work_stop" />
      </div>
      <section className="surface mt-5 p-4">
        <h2 className="mb-2 text-sm font-bold text-ink">{t("journey_bus_search")}</h2>
        <SearchBar />
        <Link href="/offline" className="mt-3 inline-block text-sm font-semibold text-brand">↓ {t("offline")}</Link>
      </section>
      <section className="mt-7">
        <div className="mb-3 flex items-baseline justify-between gap-3 px-0.5">
          <h2 className="font-[family-name:var(--font-syne)] text-base font-bold tracking-tight text-ink">
            {t("popular_routes")}
          </h2>
          <Link
            href="/routes"
            className="text-[0.8rem] font-semibold text-brand hover:text-brand-deep"
          >
            {t("see_all")}
          </Link>
        </div>

        <div className="surface grid overflow-hidden px-1 sm:px-2 lg:grid-cols-2 lg:gap-x-5">
          {featured.map((route, index) => (
            <div key={route.slug} className={index >= 4 ? "mobile-secondary-route" : ""}>
              <RouteRow route={route} />
            </div>
          ))}
        </div>

        <p className="mm mt-5 text-center text-[0.8rem] leading-relaxed text-ink-faint">
          {t("bullet_static")} · {t("bullet_routes", { n: routes.length })}
        </p>
      </section>
    </div>
  );
}
