export type CatalogRoute = {
  bus_line: string;
  route_name: string;
  line_name: string;
  agency: string;
  route_type: string;
  total_stops: number;
  qr_payment: string;
  data_file: string;
  data_url: string;
};

export type Catalog = {
  api_name: string;
  api_version: string;
  description: string;
  source_repository: string;
  base_url: string;
  route_count: number;
  routes: CatalogRoute[];
};

export type Stop = {
  index: string;
  stop_name_en: string;
  stop_name_mm: string;
  road: string;
  latitude: number;
  longitude: number;
  direction?: "outbound" | "inbound" | "one_way" | "turnaround";
  lane?: "unspecified" | "right" | "left" | "center" | "shared";
  opposite_stop_index?: string;
};

export type RouteFare = {
  currency?: string;
  amount_min?: number | null;
  amount_max?: number | null;
  notes?: string;
  source?: string;
  updated_at?: string;
};

export type RouteSchedule = {
  first_departure?: string | null;
  last_departure?: string | null;
  headway_minutes?: number | null;
  departures?: string[];
  days?: string[];
  notes?: string;
  source?: string;
  updated_at?: string;
};

export type LiveArrival = {
  route_slug?: string;
  bus_line?: string;
  stop_id: string;
  arrival_at?: string;
  wait_minutes?: number;
  confidence?: "low" | "medium";
  source?: string;
};

export type RouteData = {
  bus_line: string;
  route_info: {
    "Route Name": string;
    "Line Name": string;
    Agency: string;
    "Route Type": string;
    "Total Stops": string;
    "QR Payment": string;
    Fare?: string;
    Schedule?: string;
  };
  /** Optional — rarely populated in current static dump. */
  fare?: RouteFare;
  /** Optional — rarely populated in current static dump. */
  schedule?: RouteSchedule;
  direction_meta?: {
    pattern: "out_and_back" | "one_way";
    apex_index?: number;
    outbound_label?: string;
    inbound_label?: string;
    one_way_label?: string;
  };
  stops: Stop[];
};

export type RouteSummary = CatalogRoute & {
  slug: string;
  qrSupported: boolean;
};

export type NearbyRoute = Pick<RouteSummary, "slug" | "bus_line" | "line_name">;

export type NearbyStop = Stop & NearbyRoute & {
  id: string;
  short_id: string;
  routes: NearbyRoute[];
  route_count: number;
  distanceMeters: number;
};

/** User-selectable place for trip planning / stop search. */
export type StopPlace = {
  /** Canonical stable id (`name@lat,lng`, ≈11m curb). */
  id: string;
  /** Short stable alias (`p_…`) for share URLs. */
  short_id?: string;
  name_en: string;
  name_mm: string;
  road: string;
  latitude: number;
  longitude: number;
  route_count: number;
  /** Same English name appears at multiple nearby curbs/sides. */
  ambiguous?: boolean;
  same_name_count?: number;
  ambiguity_hint?: string;
};

export type MapStop = StopPlace & {
  routes: NearbyRoute[];
};

export type RideDirection = "outbound" | "inbound" | "one_way";

export type LatLng = {
  latitude: number;
  longitude: number;
};

export type RideLeg = {
  type: "ride";
  slug: string;
  bus_line: string;
  line_name: string;
  direction: RideDirection;
  direction_label: string;
  from_stop: Stop;
  to_stop: Stop;
  from_index: number;
  to_index: number;
  stop_count: number;
  schedule?: RouteSchedule;
  /** Stops in travel order, including boarding and alighting. */
  stops: Pick<Stop, "index" | "stop_name_en" | "stop_name_mm" | "road">[];
  /** Ordered coordinates along this ride for map drawing. */
  path?: LatLng[];
};

export type WalkLeg = {
  type: "walk";
  from_stop: Stop;
  to_stop: Stop;
  distance_meters: number;
  reason?: "transfer" | "cross_to_lane" | "destination" | "access";
  path?: LatLng[];
  duration_seconds?: number;
  routing?: "straight_line" | "foot";
  instructions?: string[];
};

export type TripLeg = RideLeg | WalkLeg;

export type TripPlan = {
  id: string;
  transfers: 0 | 1 | 2 | 3;
  score: number;
  total_ride_stops: number;
  total_walk_meters: number;
  summary: string;
  legs: TripLeg[];
  /** Static estimate only — not live arrival time. */
  estimated_minutes?: number;
  ride_minutes?: number;
  walk_minutes?: number;
  wait_minutes?: number;
  /** ISO timestamp if planned departing now (static). */
  estimated_arrive_at?: string;
  eta_source?: "static_estimate" | "schedule" | "live";
};

export type SortMode = "balanced" | "fewer_walks" | "fewer_hops";

export type PlanOptions = {
  sort?: SortMode;
  maxTransfers?: 0 | 1 | 2 | 3;
  limit?: number;
  /** Max walk between transfer points (meters). Default 130. */
  walkTransferMeters?: number;
};

export type RecentTrip = {
  from: StopPlace;
  to: StopPlace;
  savedAt: number;
};

export type ServingRoute = {
  slug: string;
  bus_line: string;
  line_name: string;
  agency: string;
  qrSupported: boolean;
  total_stops: number;
  directions: string[];
  stop_indexes: number[];
};
