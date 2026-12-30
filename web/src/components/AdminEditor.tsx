"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { validateRoute, validationMessage } from "@/lib/admin-validation";
import { useLocale } from "@/lib/i18n";
import { filterRoutes, filterStops, uniqueAgencies } from "@/lib/search";
import type { RouteData, RouteSummary, Stop } from "@/lib/types";
import { LanguageToggle } from "./LanguageToggle";
import { RouteBadge } from "./RouteBadge";
import { AdminReports } from "./AdminReports";

const field = "mt-1 min-h-11 w-full rounded-xl border border-line bg-bg-elevated px-3 py-2 text-base text-ink";
const button = "min-h-11 rounded-xl border border-line px-3 text-sm font-semibold hover:bg-brand-soft disabled:opacity-50";
const primary = "min-h-11 rounded-xl bg-brand px-4 text-sm font-bold text-white disabled:opacity-50";
type Document = { summary: RouteSummary; data: RouteData; revision: string };

function pretty(data: RouteData) {
  return JSON.stringify(data, null, 2);
}

function FieldChanges({ before, after }: { before: object; after: object }) {
  const old = new Map(Object.entries(before));
  const next = new Map(Object.entries(after));
  return [...new Set([...old.keys(), ...next.keys()])].map((key) => {
    const a = JSON.stringify(old.get(key));
    const b = JSON.stringify(next.get(key));
    return a !== b && <p key={key} className="break-words">{key}: {a ?? "—"} → {b ?? "—"}</p>;
  });
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseDraft(text: string, summary: RouteSummary) {
  try {
    const result = validateRoute(JSON.parse(text), summary);
    return result.success ? { data: result.data } : { error: validationMessage(result.error) };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { error: error.message };
  }
}

export function AdminEditor() {
  const { t } = useLocale();
  const [token, setToken] = useState("");
  const [routes, setRoutes] = useState<RouteSummary[]>([]);
  const [query, setQuery] = useState("");
  const [agency, setAgency] = useState("");
  const [current, setCurrent] = useState<Document | null>(null);
  const [draft, setDraft] = useState<RouteData | null>(null);
  const [raw, setRaw] = useState<string | null>(null);
  const [stopQuery, setStopQuery] = useState("");
  const [pos, setPos] = useState(0);
  const [resetId, setResetId] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [review, setReview] = useState(false);
  const unlocked = routes.length > 0;
  const filtered = useMemo(() => filterRoutes(routes, query, { agency }), [routes, query, agency]);
  const checked = useMemo(() => current && draft
    ? parseDraft(raw ?? pretty(draft), current.summary) : null, [current, draft, raw]);
  const dirty = Boolean(current && draft && (raw ?? pretty(draft)) !== pretty(current.data));
  const stop = draft?.stops[pos];
  const matches = useMemo(() => draft ? filterStops(draft.stops, stopQuery) : [], [draft, stopQuery]);
  const changed = checked?.data?.stops.filter((s, i) =>
    JSON.stringify(s) !== JSON.stringify(current?.data.stops[i])) ?? [];

  useEffect(() => {
    try {
      localStorage.removeItem("ybs_admin_token");
    } catch (err) {
      console.warn("Could not remove the legacy admin token", err);
    }
  }, []);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function discard() {
    return !dirty || window.confirm(t("admin_discard"));
  }

  function select(doc: Document | null) {
    setResetId((id) => id + 1);
    setCurrent(doc);
    setDraft(doc?.data ?? null);
    setRaw(null);
    setStopQuery("");
    setPos(0);
    setReview(false);
    setStatus("");
    setError("");
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("search_failed"));
    } finally {
      setBusy(false);
    }
  }

  async function request(path: string, options: RequestInit = {}) {
    const response = await fetch(`/api/admin/${path}`, {
      ...options, cache: "no-store",
      headers: { "x-admin-token": token.trim(), ...options.headers },
    });
    if (!response.ok) {
    const message = response.headers.get("content-type")?.includes("application/json")
      ? (await response.json()).error : null;
    if (response.status === 412 || response.status === 409) {
      throw new Error(`${message || "Route changed"} — ${t("admin_reopen")}`);
    }
    throw new Error(message || `HTTP ${response.status}`);
    }
    return response;
  }

  function list(reload = false) {
    if (reload && !discard()) return;
    void run(async () => {
      if (reload) await request("reload", { method: "POST" });
      const response = await request("routes");
      const data: { routes: RouteSummary[] } = await response.json();
      if (!data.routes?.length) throw new Error(t("search_failed"));
      select(null);
      setRoutes(data.routes);
      if (reload) setStatus(t("admin_reloaded"));
    });
  }

  function open(route: RouteSummary) {
    if (!discard()) return;
    void run(async () => {
      const response = await request(`routes/${encodeURIComponent(route.slug)}`);
      const loaded: { summary: RouteSummary; data: RouteData } = await response.json();
      const revision = response.headers.get("etag");
      if (!revision || loaded.summary.slug !== route.slug) throw new Error(t("search_failed"));
      const parsed = validateRoute(loaded.data, loaded.summary);
      if (!parsed.success) throw new Error(validationMessage(parsed.error));
      select({ ...loaded, data: parsed.data, revision });
    });
  }

  function save() {
    const data = checked?.data;
    if (!current || !data || !dirty || !review) return;
    void run(async () => {
      const response = await request(`routes/${encodeURIComponent(current.summary.slug)}`, {
        method: "PUT", body: JSON.stringify(data),
        headers: { "Content-Type": "application/json", "If-Match": current.revision },
      });
      const revision = response.headers.get("etag");
      if (!revision) throw new Error(t("admin_reopen"));
      select({ ...current, data, revision });
      setStatus(`${t("saved")} · ${current.summary.bus_line}`);
    });
  }

  function update(patch: Partial<Stop>) {
    if (!draft) return;
    setDraft({ ...draft, stops: draft.stops.map((s, i) => i === pos ? { ...s, ...patch } : s) });
    setStatus("");
  }

  return (
    <main className="mx-auto min-h-dvh max-w-6xl px-4 py-6">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold">{t("admin_title")}</h1>
        <div className="flex items-center gap-3">
          <LanguageToggle />
          <Link href="/" onNavigate={(event) => { if (busy || !discard()) event.preventDefault(); }}
            className="text-sm font-bold text-brand">← {t("nav_home")}</Link>
        </div>
      </header>
      <div aria-live="polite" className="mb-3 text-sm font-semibold text-brand">
        {busy ? t("loading") : status}
      </div>
      {error && <p role="alert" className="mb-3 whitespace-pre-wrap rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
      <fieldset disabled={busy} className="min-w-0">
        {!unlocked ? (
          <form className="surface mx-auto max-w-md p-6" onSubmit={(e) => { e.preventDefault(); list(); }}>
            <label className="font-semibold">Admin token
              <input className={field} type="password" autoComplete="off" required value={token}
                onChange={(e) => setToken(e.target.value)} />
            </label>
            <p className="my-3 text-sm text-ink-soft">{t("admin_session")}</p>
            <button disabled={!token.trim()} className={`${primary} w-full`}>{t("admin_unlock")}</button>
          </form>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <strong className="mr-auto text-brand">{t("all_routes")} · {routes.length} / QR · {routes.filter((r) => r.qrSupported).length}</strong>
              <button className={button} onClick={() => list(true)}>{t("admin_reload")}</button>
              <button className={button} onClick={() => {
                if (!discard()) return;
                select(null);
                setToken("");
                setRoutes([]);
                setQuery("");
                setAgency("");
              }}>{t("admin_lock")}</button>
            </div>
            <AdminReports token={token} />
            <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
              <aside className="surface min-w-0 p-3">
                <input type="search" className={field} aria-label={t("all_routes")} placeholder={t("search_routes_ph")}
                  value={query} onChange={(e) => setQuery(e.target.value)} />
                <select className={field} aria-label={t("agency")} value={agency} onChange={(e) => setAgency(e.target.value)}>
                  <option value="">{t("all_agencies")}</option>
                  {uniqueAgencies(routes).map((name) => <option key={name}>{name}</option>)}
                </select>
                <p className="my-2 text-xs text-ink-soft">{filtered.length} / {routes.length}</p>
                <div className="max-h-44 overflow-auto lg:max-h-[60vh]">
                  {filtered.map((route) => (
                    <button key={route.slug} aria-pressed={route.slug === current?.summary.slug}
                      onClick={() => open(route)} className="flex w-full items-center gap-2 rounded-xl p-2 text-left hover:bg-brand-soft aria-pressed:bg-brand-soft">
                      <RouteBadge line={route.bus_line} />
                      <span className="min-w-0 text-sm font-semibold">{route.bus_line} · {route.agency}
                        <span className="block truncate text-xs font-normal">{route.line_name}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </aside>
              {!current || !draft || !stop ? <p className="surface p-6 text-ink-soft">{t("admin_select")}</p> : (
                <section className="surface min-w-0 space-y-4 p-4">
                  <h2 className="text-lg font-bold">{current.summary.line_name}</h2>
                  <p className="text-sm text-ink-soft">{current.summary.slug} · {t("stop_total", { n: draft.stops.length })}
                    {dirty && <strong className="text-brand"> · {t("admin_dirty")}</strong>}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button className={button} onClick={() => download(current.summary.data_file, pretty(current.data))}>{t("admin_backup")}</button>
                    {dirty && <button className={button} onClick={() => download(`${current.summary.slug}-draft.json`, raw ?? pretty(draft))}>{t("admin_export")}</button>}
                    <button className={button} disabled={!dirty} onClick={() => { if (discard()) select(current); }}>{t("admin_reset")}</button>
                  </div>
                  {review ? (
                    <div className="rounded-2xl bg-brand-soft p-4">
                      <h3 className="font-bold">{t("admin_review")} · {current.summary.bus_line}</h3>
                      <p className="mt-2 text-sm">{t("admin_changed", { n: changed.length })}</p>
                      {checked?.data && <FieldChanges before={{ ...current.data, stops: undefined }}
                        after={{ ...checked.data, stops: undefined }} />}
                      <ul className="my-3 max-h-60 overflow-auto text-sm">
                        {changed.map((s) => {
                          const before = current.data.stops[Number(s.index) - 1];
                          return <li className="border-t border-line py-2" key={s.index}>#{s.index} · {s.stop_name_en}
                            <FieldChanges before={before} after={s} />
                          </li>;
                        })}
                      </ul>
                      <p className="mb-3 text-sm">{t("admin_confirm")}</p>
                      <button className={primary} onClick={save}>{t("admin_write")}</button>{" "}
                      <button className={button} onClick={() => setReview(false)}>{t("edit")}</button>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap justify-between gap-2">
                        <button className={button} disabled={raw !== null && !checked?.data} onClick={() => {
                          if (raw === null) setRaw(pretty(draft));
                          else if (checked?.data) { setDraft(checked.data); setRaw(null); }
                        }}>{raw === null ? "JSON" : t("admin_stops")}</button>
                        <button className={primary} disabled={!dirty || !checked?.data} onClick={() => setReview(true)}>{t("admin_review")}</button>
                      </div>
                      {checked?.error && <p role="alert" className="whitespace-pre-wrap text-sm text-red-700">{checked.error}</p>}
                      {raw !== null ? (
                        <textarea aria-label="Route JSON" className="h-[55vh] w-full rounded-xl bg-[#0f1714] p-3 font-mono text-xs text-[#d7ebe3]"
                          value={raw} spellCheck={false} onChange={(e) => { setRaw(e.target.value); setStatus(""); }} />
                      ) : (
                        <>
                          <input type="search" className={field} placeholder={t("search_stops_ph")} aria-label={t("stop_search")}
                            value={stopQuery} onChange={(e) => setStopQuery(e.target.value)} />
                          <select className={field} aria-label={t("admin_stops")} value={String(pos + 1)}
                            onChange={(e) => setPos(Number(e.target.value) - 1)}>
                            {!matches.includes(stop) && <option value={stop.index} disabled>#{stop.index} · {stop.stop_name_en} ({matches.length})</option>}
                            {matches.map((s) =>
                              <option key={s.index} value={s.index}>#{s.index} · {s.stop_name_en} · {s.stop_name_mm}</option>)}
                          </select>
                          <div key={`${resetId}-${pos}`} className="grid gap-3 text-sm sm:grid-cols-2">
                            {(["stop_name_en", "stop_name_mm", "road"] as const).map((key) =>
                              <label key={key} className={key === "road" ? "sm:col-span-2" : ""}>{t(key)}
                                <input className={field} value={stop[key]} onChange={(e) => update({ [key]: e.target.value })} />
                              </label>)}
                            {(["latitude", "longitude"] as const).map((key) =>
                              <label key={key}>{t(key)}
                                <input type="number" step="any" className={field} defaultValue={Number.isFinite(stop[key]) ? stop[key] : ""}
                                  onChange={(e) => update({ [key]: e.target.valueAsNumber })} />
                              </label>)}
                          </div>
                        </>
                      )}
                    </>
                  )}
                </section>
              )}
            </div>
          </>
        )}
      </fieldset>
    </main>
  );
}
