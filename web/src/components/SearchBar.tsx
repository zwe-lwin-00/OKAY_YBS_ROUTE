"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { useLocale } from "@/lib/i18n";
import { useDeviceValue } from "@/lib/use-device-value";
import { useOfflineIndex } from "./OfflineContext";

type SearchBarProps = {
  initialQuery?: string;
  placeholder?: string;
  autofocus?: boolean;
  large?: boolean;
};

export function SearchBar({
  initialQuery = "",
  placeholder,
  autofocus = false,
  large = false,
}: SearchBarProps) {
  const router = useRouter();
  const offline = useOfflineIndex();
  function search(q: string) {
    const path = q ? `/routes?q=${encodeURIComponent(q)}` : "/routes";
    if (offline) window.history.pushState(null, "", path);
    else router.push(path);
  }
  const { t } = useLocale();
  const [query, setQuery] = useState(initialQuery);
  const [focused, setFocused] = useState(false);
  const ph = placeholder ?? t("search_routes_ph");
  const [stored, save, failed] = useDeviceValue("ybs-recent-searches");
  const recent = new URLSearchParams(stored).getAll("q");

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (q) {
      const entries = [q, ...recent.filter((item) => item !== q)].slice(0, 5);
      save(new URLSearchParams(entries.map((item) => ["q", item])).toString());
    }
    search(q);
  }

  return (
    <form onSubmit={onSubmit} className="w-full" role="search">
      <label className="sr-only" htmlFor="ybs-search">
        {t("search")}
      </label>
      <div
        className={`flex items-center gap-1 border bg-bg-elevated transition ${
          large ? "rounded-[1.15rem] p-1.5" : "rounded-[0.95rem] p-1"
        } ${
          focused
            ? "border-brand/40 shadow-[var(--shadow)]"
            : "border-line shadow-[var(--shadow-sm)]"
        }`}
      >
        <span
          className={`grid place-items-center text-ink-faint ${large ? "h-11 w-11" : "h-10 w-10"}`}
          aria-hidden
        >
          <svg
            viewBox="0 0 24 24"
            className="h-[1.15rem] w-[1.15rem]"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.2-3.2" />
          </svg>
        </span>
        <input
          id="ybs-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          autoFocus={autofocus}
          enterKeyHint="search"
          autoComplete="off"
          placeholder={ph}
          className={`min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-faint ${
            large ? "py-2.5 text-[0.95rem] sm:text-base" : "py-2 text-sm sm:text-[0.95rem]"
          }`}
        />
        <button
          type="submit"
          className={`shrink-0 rounded-xl bg-accent font-bold text-accent-ink transition hover:brightness-105 active:scale-[0.98] ${
            large ? "min-h-11 px-5 text-sm" : "min-h-10 px-4 text-sm"
          }`}
        >
          {t("search")}
        </button>
      </div>
      {recent.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-soft" aria-label={t("recent_searches")}>
          {recent.map((item) => (
            <button key={item} type="button" className="max-w-40 truncate rounded-full border border-line bg-bg-elevated px-3 py-2 text-ink hover:bg-brand-soft hover:text-brand"
              onClick={() => search(item)}>
              {item}
            </button>
          ))}
          <button type="button" className="min-h-10 p-2 font-semibold text-brand underline" onClick={() => save("")}>{t("clear")}</button>
        </div>
      )}
      {failed && <p className="mt-2 text-sm text-red-700" role="alert">{t("storage_error")}</p>}
    </form>
  );
}
