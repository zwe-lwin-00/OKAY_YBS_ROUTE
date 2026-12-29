"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { StopPlace } from "@/lib/types";
import { useLocale } from "@/lib/i18n";
import { useStopSearch } from "./useStopSearch";

type StopPickerProps = {
  label: string;
  placeholder: string;
  value: StopPlace | null | undefined;
  onChange: (place: StopPlace | null) => void;
};

export function StopPicker({
  label,
  placeholder,
  value,
  onChange,
}: StopPickerProps) {
  const id = useId();
  const { t } = useLocale();
  const [input, setInput] = useState("");
  const query = value?.name_en ?? input;
  const [open, setOpen] = useState(false);
  const search = useStopSearch(open ? query : null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [activeOption, setActiveOption] = useState(-1);

  useEffect(() => {
    if (activeOption >= 0) document.getElementById(`${id}-option-${activeOption}`)?.scrollIntoView({ block: "nearest" });
  }, [activeOption, id]);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const ambiguousInResults = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of search?.stops ?? []) {
      const key = s.name_en.trim().toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [search]);

  return (
    <div ref={wrapRef} className="relative">
      <label
        htmlFor={id}
        className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-soft"
      >
        {label}
      </label>
      <div className="flex items-center gap-2 rounded-2xl border border-line bg-white/85 p-2 shadow-[var(--shadow)] backdrop-blur">
        <input
          id={id}
          ref={inputRef}
          aria-autocomplete="list"
          role="combobox"
          aria-expanded={open}
          aria-activedescendant={activeOption >= 0 ? `${id}-option-${activeOption}` : undefined}
          aria-controls={open ? `${id}-options` : undefined}
          value={query}
          placeholder={placeholder}
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setOpen(false);
              setActiveOption(-1);
            }
            if (event.key === "ArrowDown" && search?.stops.length) {
              event.preventDefault();
              setActiveOption((current) => (current + 1) % search.stops.length);
              setOpen(true);
            }
            if (event.key === "ArrowUp" && search?.stops.length) {
              event.preventDefault();
              setActiveOption((current) =>
                current <= 0 ? search.stops.length - 1 : current - 1);
              setOpen(true);
            }
            if (event.key === "Enter" && activeOption >= 0 && search?.stops[activeOption]) {
              event.preventDefault();
              onChange(search.stops[activeOption]);
              setInput("");
              setOpen(false);
              inputRef.current?.focus();
            }
          }}
          onChange={(e) => {
            setInput(e.target.value);
            setOpen(true);
            if (value !== null) onChange(null);
          }}
          className="min-h-11 min-w-0 flex-1 bg-transparent px-2 text-base outline-none placeholder:text-ink-soft/70"
        />
        {value ? (
          <button
            type="button"
            className="rounded-xl px-2 py-2 text-xs font-semibold text-ink-soft"
            onClick={() => {
              onChange(null);
              setInput("");
              setOpen(true);
            }}
          >
            {t("clear")}
          </button>
        ) : null}
      </div>

      {value ? (
        <div className="mt-1.5 space-y-1">
          <p className="mm truncate text-xs text-ink-soft">
            {value.name_mm}
            {value.road ? ` · ${value.road}` : ""}
          </p>
          {value.ambiguous ? (
            <p className="rounded-xl bg-accent/20 px-2 py-1 text-[11px] font-medium text-accent-ink">
              {value.ambiguity_hint}
            </p>
          ) : null}
        </div>
      ) : null}

      {open ? (
        <ul id={`${id}-options`} role="listbox" className="stop-options relative z-30 mt-2 max-h-72 w-full overflow-auto rounded-2xl border border-line bg-bg-elevated py-1 shadow-[var(--shadow)] lg:absolute">
          {!search ? (
            <li className="px-3 py-3 text-sm text-ink-soft">{t("searching")}</li>
          ) : search.failed ? (
            <li className="px-3 py-3 text-sm text-red-700" role="alert">{t("search_failed")}</li>
          ) : search.stops.length ? (
            search.stops.map((stop, optionIndex) => {
              const nameKey = stop.name_en.trim().toLowerCase();
              const dupInList = (ambiguousInResults.get(nameKey) ?? 0) > 1;
              const showAmbiguous = stop.ambiguous || dupInList;
              return (
                <li key={stop.id}>
                  <button
                    id={`${id}-option-${optionIndex}`}
                    role="option"
                    aria-selected={activeOption === optionIndex}
                    onMouseDown={(event) => event.preventDefault()}
                    type="button"
                    className="flex w-full flex-col items-start px-3 py-2.5 text-left hover:bg-brand/8"
                    onClick={() => {
                      onChange(stop);
                      setInput("");
                      setOpen(false);
                      setActiveOption(-1);
                      inputRef.current?.focus();
                    }}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">{stop.name_en}</span>
                      {showAmbiguous ? (
                        <span className="rounded-full bg-accent/25 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-accent-ink">
                          {t("check_side")}
                        </span>
                      ) : null}
                    </span>
                    <span className="mm text-xs text-ink-soft">
                      {stop.name_mm}
                      {stop.road ? ` · ${stop.road}` : ""}
                    </span>
                    <span className="mt-0.5 text-[11px] text-ink-soft/80">
                      {stop.latitude.toFixed(4)}, {stop.longitude.toFixed(4)} ·{" "}
                      {t("routes_count", { n: stop.route_count })}
                      {stop.same_name_count && stop.same_name_count > 1
                        ? ` · ${t("places_named", { n: stop.same_name_count })}`
                        : ""}
                    </span>
                  </button>
                </li>
              );
            })
          ) : (
            <li className="px-3 py-3 text-sm text-ink-soft">
              {query.trim() ? t("no_stops_found") : t("type_to_search")}
            </li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
