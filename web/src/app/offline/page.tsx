"use client";

import { Suspense, useEffect, useMemo, useState, type MouseEvent } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { OfflineContext } from "@/components/OfflineContext";
import { HomePage } from "@/components/HomePage";
import { RoutesExplorer } from "@/components/RoutesExplorer";
import { RouteDetail } from "@/components/RouteDetail";
import { TripPlanner } from "@/components/TripPlanner";
import { StopSearchPage } from "@/components/StopSearchPage";
import { NearbyClient } from "@/components/NearbyClient";
import { FavoritesPage } from "@/components/FavoritesPage";
import { buildIndex } from "@/lib/transit-engine";
import { downloadPack, readPack, type OfflineDownload, type OfflinePack } from "@/lib/offline";
import { useLocale } from "@/lib/i18n";

function OfflineViews({ pack }: { pack: OfflinePack }) {
  const path = usePathname();
  const params = useSearchParams();
  const routes = useMemo(() => pack.routes.map((route) => route.summary), [pack]);
  if (path === "/plan") return <TripPlanner />;
  if (path === "/stops") return <StopSearchPage initialStopId={params.get("id") ?? undefined} />;
  if (path === "/nearby") return <NearbyClient />;
  if (path === "/favorites") return <FavoritesPage />;
  if (path.startsWith("/routes/")) {
    const route = pack.routes.find(({ summary }) => `/routes/${summary.slug}` === path);
    if (route) return <RouteDetail key={path} summary={route.summary} stops={route.data.stops} meta={route.data.direction_meta} />;
  }
  if (path.startsWith("/routes")) return <RoutesExplorer routes={routes} initialQuery={params.get("q") ?? ""} />;
  return <HomePage routes={routes} featured={routes.slice(0, 8)} />;
}

function OfflineApp() {
  const { t, locale } = useLocale();
  const [pack, setPack] = useState<OfflineDownload | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const index = useMemo(() => pack && buildIndex(pack.routes), [pack]);

  useEffect(() => {
    readPack().then(setPack).catch((error) => {
      console.error("Offline storage read failed", error);
      setFailed(true);
    }).finally(() => setBusy(false));
  }, []);

  async function save() {
    setBusy(true);
    setFailed(false);
    try {
      setPack(await downloadPack());
    } catch (error) {
      console.error("Offline download failed", error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  // Keep internal links inside this shell without requesting Next.js server components.
  function navigate(event: MouseEvent) {
    if (!pack || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest("a");
    if (!link || link.target || link.origin !== location.origin) return;
    event.preventDefault();
    window.history.pushState(null, "", link.href);
    window.scrollTo(0, 0);
  }

  return (
    <OfflineContext.Provider value={index}>
      <div onClickCapture={navigate}>
        <AppShell offlinePage>
          <section className="surface mb-4 p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-brand">{t("offline")}</strong>
              <form action="/" method="get">
                <button type="submit" className="font-semibold underline">{t("offline_exit")}</button>
              </form>
            </div>
            {pack && <p className="mt-1 text-ink-soft">{t("offline_saved", {
              n: pack.routes.length, date: new Date(pack.savedAt).toLocaleString(locale === "mm" ? "my" : "en"),
            })}</p>}
            {pack?.removedAssets ? <p className="mt-1 text-xs text-ink-soft">
              {t("offline_cleaned", { n: pack.removedAssets })}
            </p> : null}
            <details open={!pack} className="mt-2">
              <summary className="cursor-pointer font-semibold">{t(pack ? "offline_refresh" : "offline_download")}</summary>
              <p className="my-2 text-ink-soft">{t("offline_help")}</p>
              <button type="button" disabled={busy} onClick={save}
                className="min-h-11 rounded-2xl bg-brand px-4 font-bold text-white disabled:opacity-60">
                {t(busy ? "loading" : pack ? "offline_refresh" : "offline_download")}
              </button>
            </details>
            {failed && <p role="alert" className="mt-2">{t("offline_failed")}</p>}
          </section>
          {pack && <OfflineViews key={pack.savedAt} pack={pack} />}
        </AppShell>
      </div>
    </OfflineContext.Provider>
  );
}

export default function OfflinePage() {
  return <Suspense fallback={<p>YBS Finder…</p>}><OfflineApp /></Suspense>;
}
