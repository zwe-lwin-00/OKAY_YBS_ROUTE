import { haversineMeters } from "./geo";
import {
  BUS_SPEED_KMH,
  DWELL_SECONDS_PER_STOP,
  MAX_TRANSFER_METERS,
  travelMinutes,
  WALK_SPEED_KMH,
} from "./trip-estimate";
import type { LatLng, SortMode } from "./types";

type Edge = { node: number; meters: number };

function distance(a: LatLng, b: LatLng) {
  return haversineMeters(a.latitude, a.longitude, b.latitude, b.longitude);
}

export function buildTransferGraph(segments: { stops: { stop: LatLng }[] }[]) {
  const coords: LatLng[] = [];
  const ids = new Map<string, number>();
  const routes = segments.map(({ stops }) => {
    const minutes = [0];
    const nodes = stops.map(({ stop }, i) => {
      if (i > 0) {
        const meters = distance(stops[i - 1].stop, stop);
        minutes.push(
          minutes[i - 1] + travelMinutes(meters, BUS_SPEED_KMH) + DWELL_SECONDS_PER_STOP / 60,
        );
      }
      const key = `${stop.latitude}:${stop.longitude}`;
      let node = ids.get(key);
      if (node === undefined) {
        node = coords.length;
        coords.push(stop);
        ids.set(key, node);
      }
      return node;
    });
    return { nodes, minutes };
  });

  // At Yangon latitudes a 0.003 degree cell is wider than 300 m in both axes.
  // Cells only narrow the search: exact distances decide which links exist.
  const cells = new Map<string, number[]>();
  const edges: Edge[][] = coords.map((_, node) => [{ node, meters: 0 }]);
  coords.forEach((point, node) => {
    const x = Math.floor(point.latitude / 0.003);
    const y = Math.floor(point.longitude / 0.003);
    for (let i = x - 1; i <= x + 1; i++) {
      for (let j = y - 1; j <= y + 1; j++) {
        for (const other of cells.get(`${i}:${j}`) ?? []) {
          const meters = distance(point, coords[other]);
          if (meters > MAX_TRANSFER_METERS) continue;
          edges[node].push({ node: other, meters });
          edges[other].push({ node, meters });
        }
      }
    }
    const key = `${x}:${y}`;
    const bucket = cells.get(key) ?? [];
    bucket.push(node);
    cells.set(key, bucket);
  });
  return { routes, edges };
}

export type TransferGraph = ReturnType<typeof buildTransferGraph>;
/** Directed route → boarding index → initial walk in meters. */
export type BoardingOptions = Map<number, Map<number, number>>;

type Label = {
  route: number;
  board: number;
  alight: number;
  previous?: Label;
  path: string;
  minutes: number;
  walk: number;
  hops: number;
};

function compare(a: Label, b: Label, sort: SortMode) {
  const walk = a.walk - b.walk;
  const hops = a.hops - b.hops;
  const time = a.minutes - b.minutes;
  if (sort === "fewer_walks") return walk || hops || time;
  if (sort === "fewer_hops") return hops || walk || time;
  return time || walk || hops;
}

// Keep distinct line sequences, not multiple boarding variants of the same trip.
function retain(list: Label[], next: Label, sort: SortMode, width: number) {
  if (list.length === width && compare(next, list[width - 1], sort) >= 0) return;
  const old = list.findIndex((item) => item.path === next.path);
  if (old !== -1) {
    if (compare(next, list[old], sort) >= 0) return;
    list.splice(old, 1);
  }
  let at = list.length;
  while (at > 0 && compare(next, list[at - 1], sort) < 0) at--;
  list.splice(at, 0, next);
  if (list.length > width) list.pop();
}

/** Each round adds one directed ride, with at most one footpath between rides. */
export function searchTransfers(
  graph: TransferGraph,
  origins: BoardingOptions,
  targets: Map<number, number>,
  maxTransfers: number,
  walkMax: number,
  sort: SortMode,
  limit: number,
  includeDirect = false,
) {
  const results: Label[] = [];
  if (!origins.size || !targets.size || (!includeDirect && maxTransfers === 0)) return results;
  const width = Math.max(8, limit);
  let previous = new Map<number, Label[]>();
  for (let round = 0; round <= maxTransfers; round++) {
    const arrivals = new Map<number, Label[]>();
    const last = round === maxTransfers;
    for (const [route, { nodes, minutes }] of graph.routes.entries()) {
      const start = origins.get(route);
      const end = targets.get(route);
      if ((round === 0 && !start) || (last && end === undefined)) continue;
      const onboard: Label[] = [];
      const until = last && end !== undefined ? end : nodes.length - 1;
      for (let i = 0; i <= until; i++) {
        const node = nodes[i];
        // Alight before boarding, so even a zero-distance transfer requires a ride.
        if (onboard.length && (!last || i === end)) {
          const here = arrivals.get(node) ?? [];
          for (const label of onboard) {
            const reached = {
              ...label, alight: i,
              minutes: label.minutes + minutes[i],
              hops: label.hops + i,
            };
            if ((includeDirect || round > 0) && i === end) results.push(reached);
            if (!last) {
              if (round === 0) here.push(reached);
              else retain(here, reached, sort, width);
            }
          }
          if (!last) arrivals.set(node, here);
        }
        if (i === until) break;
        // Subtract the prefix at boarding. All passengers gain the same time
        // and hops downstream, so their ordering stays valid along the segment.
        if (round === 0) {
          const walk = start?.get(i);
          if (walk !== undefined) {
            retain(onboard, {
              route, board: i, alight: i, path: `:${route}:`,
              minutes: travelMinutes(walk, WALK_SPEED_KMH) - minutes[i],
              walk, hops: -i,
            }, sort, width);
          }
          continue;
        }
        for (const edge of graph.edges[node]) {
          if (edge.meters > walkMax) continue;
          const incoming = previous.get(edge.node);
          if (!incoming) continue;
          const walk = Math.round(edge.meters);
          const offset = travelMinutes(walk, WALK_SPEED_KMH) - minutes[i];
          for (const label of incoming) {
            if (label.path.includes(`:${route}:`)) continue;
            retain(onboard, {
              route, board: i, alight: i, previous: label,
              path: `${label.path}${route}:`,
              minutes: label.minutes + offset,
              walk: label.walk + walk, hops: label.hops - i,
            }, sort, width);
          }
        }
      }
    }
    if (!arrivals.size) break;
    previous = arrivals;
  }
  return results;
}
