import { ZawgyiConverter } from "myanmar-tools/build_node/zawgyi_converter";
import type { RouteSummary, Stop } from "./types";

const converter = new ZawgyiConverter();
const aliases = new Map([
  ["hledann", "hledan"],
  ["hledancenter", "hledan"],
  ["လှည်းတန်းစင်တာ", "လှည်းတန်း"],
  ["sulecityhall", "sulemyodawkhanma"],
  ["bogyokemarket", "bogyokezay"],
  ["aungmingalarhighway", "aungmingalarawaypyay"],
]);

function compact(text: string) {
  return text.normalize("NFKC").toLowerCase()
    .replace(/[၀-၉]/g, (digit) => String(digit.charCodeAt(0) - 0x1040))
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

export function searchTerms(query: string): string[] {
  const raw = query.trim();
  const variants = /[\u1000-\u109f]/.test(raw)
    ? [raw, converter.zawgyiToUnicode(raw)]
    : [raw];
  return [...new Set(variants.map((text) => {
    const key = compact(text).replace(/^ybs(?=\d)/, "");
    const name = key.replace(/(?:မှတ်တိုင်|busstop)$/, "") || key;
    return aliases.get(name) ?? name;
  }).filter(Boolean))];
}

export function stopSearchFields(en: string, mm: string, road: string) {
  return { names: [compact(en), compact(mm)], road: compact(road) };
}

function oneEditApart(a: string, b: string) {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1 ||
      !/^[a-z]+$/.test(a) || !/^[a-z]+$/.test(b)) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) {
    return a.slice(i + Number(a.length > b.length)) === b.slice(i + Number(b.length > a.length));
  }
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

export function stopMatchScore(fields: ReturnType<typeof stopSearchFields>, terms: string[]) {
  let score = 0;
  for (const q of terms) {
    for (const name of fields.names) {
      if (name === q) return 5;
      if (name.startsWith(q)) score = Math.max(score, 4);
      else if (name.includes(q)) score = Math.max(score, 3);
      else if (oneEditApart(name, q)) score = Math.max(score, 2);
    }
    if (fields.road.includes(q)) score = Math.max(score, 1);
  }
  return score;
}

export function filterRoutes(
  routes: RouteSummary[],
  query: string,
  opts?: { qrOnly?: boolean; agency?: string; serving?: ReadonlySet<string> },
): RouteSummary[] {
  const terms = searchTerms(query);
  const matches = routes.filter((r) => {
    if (opts?.qrOnly && !r.qrSupported) return false;
    if (opts?.agency && r.agency !== opts.agency) return false;
    if (!query.trim() || opts?.serving?.has(r.slug)) return true;
    return [r.bus_line, r.route_name, r.line_name, r.agency, r.slug]
      .some((field) => terms.some((q) => compact(field).includes(q)));
  });
  const number = terms[0];
  if (!number || !/^\d+$/.test(number)) return matches;
  const exact = (r: RouteSummary) => r.bus_line.split(" ")[0] === number;
  return matches.sort((a, b) => Number(exact(b)) - Number(exact(a)));
}

export function filterStops(stops: Stop[], query: string): Stop[] {
  if (!query.trim()) return stops;
  const terms = searchTerms(query);
  return stops.filter((s) => {
    const fields = stopSearchFields(s.stop_name_en, s.stop_name_mm, s.road);
    return stopMatchScore(fields, terms) > 0 || terms.some((q) => s.index.includes(q));
  });
}

export function uniqueAgencies(routes: RouteSummary[]): string[] {
  return [...new Set(routes.map((r) => r.agency))].sort((a, b) =>
    a.localeCompare(b),
  );
}
