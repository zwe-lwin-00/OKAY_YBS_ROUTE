"use client";

import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import { useDeviceValue } from "@/lib/use-device-value";
import { usePathname } from "next/navigation";
import { useLocale } from "@/lib/i18n";
import { BrandMark } from "./BrandMark";
import { LanguageToggle } from "./LanguageToggle";

export function NavIcon({ name, active = false }: { name: string; active?: boolean }) {
  const stroke = active ? "var(--brand)" : "currentColor";
  const common = {
    viewBox: "0 0 24 24",
    className: "h-[1.15rem] w-[1.15rem]",
    fill: "none",
    stroke,
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };

  switch (name) {
    case "nearby":
      return <svg {...common}><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3" /></svg>;
    case "moon":
      return <svg {...common}><path d="M20 14a9 9 0 0 1-10-11A9 9 0 1 0 20 14Z" /></svg>;
    case "home":
      return (
        <svg {...common}>
          <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5z" />
        </svg>
      );
    case "plan":
      return (
        <svg {...common}>
          <circle cx="6.5" cy="6.5" r="2.2" />
          <circle cx="17.5" cy="17.5" r="2.2" />
          <path d="M8.3 8.3 15.7 15.7" />
        </svg>
      );
    case "stops":
      return (
        <svg {...common}>
          <path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z" />
          <circle cx="12" cy="11" r="2" />
        </svg>
      );
    case "routes":
      return (
        <svg {...common}>
          <path d="M4 7h10a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h11" />
          <path d="M18 7v0M6 19v0" />
        </svg>
      );
    case "fav":
      return (
        <svg {...common}>
          <path d="M12 18.2 6.8 21l1-5.8L3.5 10.8l5.9-.8L12 4.8l2.6 5.2 5.9.8-4.3 4.4 1 5.8z" />
        </svg>
      );
    default:
      return null;
  }
}

function subscribeConnection(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

export function AppShell({ children, offlinePage = false }: { children: React.ReactNode; offlinePage?: boolean }) {
  const { t } = useLocale();
  const connected = useSyncExternalStore(subscribeConnection, () => navigator.onLine, () => true);
  const pathname = usePathname();
  const [dark, setDark, darkError] = useDeviceValue("ybs-dark");
  const [large, setLarge, largeError] = useDeviceValue("ybs-large");
  useEffect(() => {
    document.documentElement.classList.toggle("night", dark === "1");
    document.documentElement.classList.toggle("large-type", large === "1");
  }, [dark, large]);

  const nav = [
    { href: "/", label: t("nav_home"), icon: "home" },
    { href: "/plan", label: t("nav_plan"), icon: "plan" },
    { href: "/stops", label: t("nav_stops"), icon: "stops" },
    { href: "/routes", label: t("nav_routes"), icon: "routes" },
    { href: "/nearby", label: t("nav_nearby"), icon: "nearby" },
    { href: "/favorites", label: t("nav_fav"), icon: "fav" },
  ];

  return (
    <div className="app-shell mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-3 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-3 sm:px-6 sm:pt-5 lg:px-8 lg:pb-12">
      <a href="#main-content"
        className="skip-link fixed left-3 top-3 z-50 -translate-y-24 rounded-xl bg-ink px-4 py-3 font-bold text-white focus:translate-y-0">
        {t("skip_to_content")}
      </a>
      <header className="mb-5 flex flex-wrap items-center justify-between gap-2 sm:mb-7">
        <Link href="/" aria-label="YBS Finder" className="min-w-0 rounded-xl">
          <BrandMark />
        </Link>
        <div className="flex items-center gap-1 lg:order-last">
          <button className="display-button" aria-label={t("dark_mode")} title={t("dark_mode")}
            aria-pressed={dark === "1"} onClick={() => setDark(dark ? "" : "1")}>
            <NavIcon name="moon" />
          </button>
          <button className="display-button" aria-label="Larger text A+" title={t("large_type")}
            aria-pressed={large === "1"} onClick={() => setLarge(large ? "" : "1")}>
            <span aria-hidden>A+</span><span className="sr-only">{t("large_type")}</span>
          </button>
          <LanguageToggle />
        </div>
          <nav
            className="hidden flex-wrap items-center gap-0.5 rounded-3xl border border-line bg-bg-elevated p-1 shadow-[var(--shadow-sm)] lg:mx-auto lg:flex"
            aria-label="Primary"
          >
            {nav.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-full px-3.5 py-2 text-[0.8125rem] font-semibold tracking-tight transition ${
                    active
                      ? "bg-brand text-white"
                      : "text-ink-soft hover:bg-brand-soft hover:text-brand"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
      </header>
      {!offlinePage && !connected && (
        <a href="/offline" className="mb-3 inline-flex min-h-10 items-center justify-center rounded-2xl bg-brand-soft px-3 text-sm font-bold text-brand">
          ↓ {t(connected ? "offline" : "offline_open")}
        </a>
      )}
      {(darkError || largeError) && <p role="alert">{t("storage_error")}</p>}

      <main id="main-content" tabIndex={-1} className="flex-1">{children}</main>

      <footer className="mt-12 hidden border-t border-line pt-4 text-xs text-ink-faint md:block">
        {t("footer_note")}
      </footer>

      <nav
        className="mobile-nav fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg-elevated/95 px-1 pb-[env(safe-area-inset-bottom)] pt-1.5 backdrop-blur-md lg:hidden"
        aria-label="Primary"
      >
        <ul className="mx-auto grid max-w-xl grid-cols-6">
          {nav.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-2xl text-[0.7rem] font-semibold transition ${
                    active ? "bg-brand-soft text-brand" : "text-ink-faint"
                  }`}
                >
                  <NavIcon name={item.icon} active={active} />
                  <span>{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
