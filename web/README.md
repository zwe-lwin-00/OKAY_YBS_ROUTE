# YBS Finder (web)

Mobile-first responsive web app for browsing Yangon YBS bus routes and stops from the parent open-data JSON files.

## Stack

- Next.js (App Router) + TypeScript
- Tailwind CSS
- Leaflet / OpenStreetMap
- Reads `../api/routes.json` and `../ybs_*_data.json`

## Run locally

From this `web/` folder:

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Screens

- `/` — brand + search + featured routes
- `/plan` — A→B trip planner from a stop or your current location (direct or up to 3 transfers)
- `/stops` — stop-centric search (stop → all passing lines)
- `/routes` — full catalog with filters
- `/routes/[slug]` — stop list + map + save favorite
- `/favorites` — saved lines/stops (device localStorage)
- `/nearby` — GPS nearest stops across the catalog

## UX extras

- EN ↔ MM language toggle (header)
- Dark mode and large text controls in the header. Display choices, optional Home/Work destination shortcuts and the last five submitted home searches stay on the device. Use Edit → Clear to remove a shortcut, or Clear beside recent searches.
- The route detail screen switches the map and stop list together between all stops, outbound and inbound when a turnaround is available. Tap the stop count to collapse the list on the map.
- Compare trip cards by duration, lines, changes and walking distance. Select a card to update the map and itinerary. For stop-to-stop trips, QR generates a scannable link on the device; GPS trips do not offer QR or share links.
- Start a trip directly from the home screen by choosing both stops. Each selected ride shows the boarding stop, all intermediate stops in travel order, and the alighting stop. The same stop list is available offline; the map is optional and requires a connection.
- Choosing current location on the home screen starts location lookup in the planner while retaining a selected destination. Coordinates are not added to the URL.
- Loading skeletons + empty states
- Install-to-home-screen prompt (PWA / iOS hint)

## Trip planner APIs

- `GET /api/stops/search?q=Sule`
- `GET /api/stops/by-id?id=<placeId>`
- `GET /api/plan?from=<placeId>&to=<placeId>&maxTransfers=2&walk=130&sort=balanced`
- `GET /api/eta` accepts the same options and `planId` (also `plan` and `xfer` from shared URLs). Supply the original sort and limit when selecting a trip. An unavailable selection returns 404 instead of another trip's estimate. Static estimates have a one-minute minimum.
- `sort=balanced|fewer_walks|fewer_hops` ranks generated candidates before deduplication and the result limit. Transfer search is bounded, not exhaustive.
- Optional `refresh=1` rebuilds the in-memory transit index (admin only)
- Shareable UI: `/plan?from=<id>&to=<id>&xfer=2&sort=balanced|fewer_walks|fewer_hops`

### Current location → destination

On `/plan`, tap **Use my current location**, allow one location fix, choose a destination stop and tap **Find trips**. Location requires HTTPS or localhost. Refresh if you move, or choose a manual origin if permission is denied.

GPS planning uses `POST /api/plan?to=<placeId>&maxTransfers=2&walk=130&sort=balanced` with a JSON body such as `{"latitude":16.876,"longitude":96.28}`. The planner compares boarding stops within 1.2 km in each direction. The initial `access` walk counts toward time and total distance, not the transfer walking limit. Within 20 m of the destination the UI reports that you are already nearby. Distances are straight-line estimates, not verified footpaths.

The planner sends coordinates to the server only when searching. GPS results are marked `private, no-store`, skipped in recent trips and not shareable. Walking links for the first leg specify only the boarding stop; the maps app determines its own start.

### Planner UX extras

- Map of selected trip (bus path + walk + transfer markers)
- Google / Apple Maps walking links on walk legs
- Sort: balanced time / fewer walks / fewer hops
- Static duration estimate (not live ETA)
- If a route supplies `schedule`, the planner uses its departure times or
  first/last departure plus headway to include the expected wait before boarding
  each ride. It labels those results `schedule`, distinct from `static_estimate`.
- Optional live arrivals: configure `YBS_LIVE_ETA_URL` with a URL containing
  `{stopId}`. The endpoint must return
  `{"arrivals":[{"stop_id":"...","arrival_at":"ISO-8601","bus_line":"100"}]}`.
  Set `YBS_LIVE_ETA_TOKEN` only if the provider requires bearer authentication.
  Without a configured source `/api/eta?stopId=...` returns 503 rather than
  presenting fabricated live data.
- Walking legs between public route stops use `YBS_WALK_ROUTER_URL` (defaults
  to the OSMF Valhalla pedestrian service) for street geometry, distance,
  duration and written directions. GPS-origin access legs are never sent to the
  walking provider. Set the variable to an empty string to disable it; plans
  then clearly report straight-line walking estimates. Deployments with regular
  production traffic should use an owned Valhalla instance.
- Recent A→B history (localStorage)
- Ambiguous same-name stop hints (check curb/side)

### Direction / lane handling

Most YBS route files encode **go + return** as one ordered stop list. The planner:

1. Uses `direction_meta` and its one-based `apex_index` to split routes into **outbound** / **inbound** segments, falling back to geometric inference when missing or unusable
2. Plans rides only along a single direction (no mixing go+return in one ride)
3. Keeps opposite curbs as separate places (~11m coordinate ids)
4. Includes walks to the boarding curb (`cross_to_lane`), between rides (`transfer`), and from the final stop to the selected place (`destination`) in distance and time estimates. The `walk` setting only limits transfers. Endpoint matching allows 55 m by coordinates or 120 m for the same normalized name.

Walking distances are straight-line estimates, not verified pedestrian routes. Lane labels are inferred, not verified crossing instructions.

### Transfer search

The cached transit index links exact stop coordinates within 300 m, including nearby points across grid boundaries. Each query filters links by the unrounded distance (`walk=60` to `300` m, default `130`). A transfer can use one walking link, not a chain of shorter links.

Each round adds one bus ride in stop order. The search keeps multiple distinct line/direction sequences, excludes repeated directed segments and ranks alternatives by the selected preference. Intermediate lists are bounded to `max(8, limit)` alternatives after the first ride, so results are not exhaustive. Direct-only searches skip transfer rounds.

### Nearby and smart search

- `GET /api/nearby?lat=16.84739&lng=96.20904&radius=1200&limit=40` returns the closest stop places, with `id`, `short_id`, `route_count` and `routes[]` (one entry per route slug). The top-level line fields are retained for older clients. Distances are straight-line estimates; the radius and result limit apply to places, not individual lines.
- The Nearby screen uses `POST /api/nearby?radius=1200&limit=40` with the same JSON location body as GPS planning. The legacy GET is supported. Location results use `private, no-store`.
- Stop search, planner suggestions and route stop lists accept English, Unicode Myanmar and Zawgyi input, with or without spaces and the `မှတ်တိုင်` / `bus stop` suffix. Search tries the original and converted text without rewriting the source data. English stop names of five or more letters allow one typo. Route numbers accept Myanmar digits and an optional `YBS` prefix.
- Home and catalog text searches also show stop matches and lines serving the strongest name matches (`route_slugs` in `/api/stops/search`). Landmark support is limited to dataset names, roads and selected aliases; this is not a general address geocoder.

## Verification

From `web/`, use Node 22 or later and installed Google Chrome. The validation
workflow runs the same command on pushes to main and on pull requests.

```bash
npm ci
npm run verify
```

`verify` runs strict lint, the production build with TypeScript, `npm test`
(including route directions and all coordinate pairs), then `npm run test:browser`.
The browser suite launches an isolated Next.js server on loopback, with a fresh
Chrome profile, simulated coordinates and a temporary copy of the route files.
It checks navigation during slow requests, QR and ETA selection, missing storage,
offline restart, failed updates, and editing without writing to the source dataset.
It does not verify real bus schedules, GPS accuracy or map tile availability.

Production responses include HSTS, anti-framing, MIME sniffing, referrer and
permissions headers. The request nonce-based Content Security Policy permits
only same-origin application code, same-origin workers, inline Leaflet styling
and OpenStreetMap map images. Pages render per request so Next.js can attach the
fresh nonce to its scripts.

## Public data reports

Route and stop pages include **Report incorrect data**. Reports contain only the
route/stop identifiers, issue category, a short correction and the current page
path; they do not contain GPS coordinates, IP addresses or contact details.
Requests are rate-limited and a honeypot blocks simple automated submissions.

The server stores reports separately from route source files in
`<YBS_DATA_ROOT>/.data/reports.json` (override with `YBS_REPORTS_FILE`).
Authenticated admin APIs allow operators to list reports and set their status
to `open`, `reviewed`, `resolved` or `dismissed`. The admin panel also supports
filtering and JSON export. Offline mode hides the submission action because
reports are never silently queued or submitted later.

Offline refresh writes an asset manifest beside the route snapshot. After the new
shell and route payload are installed successfully, obsolete `/_next/static/`
entries are removed from Cache Storage and the UI reports the cleanup count.
Failed downloads keep the last verified shell and route snapshot available.

## Admin editor

In production `/admin` stays disabled unless `ADMIN_UI_ENABLED=true`. Configure a strong
`ADMIN_TOKEN` (at least 16 characters) on the server and a writable, persistent
`YBS_DATA_ROOT`. Unlock with the token over HTTPS. The editor keeps it in memory only;
lock or reload the page to sign out.

Filter by line, route name or agency. Choose a stop to edit its names, road or coordinates,
or switch to JSON for direction and other route fields. Download the original before
editing if you need a backup. Review checks the line identity, catalog stop count, indexes,
opposite stops, directions and coordinates. Catalog changes are separate from route edits.

The editor sends the admin GET `ETag` as `If-Match` on PUT. If the file changed,
export the draft and reopen the line before merging edits. Writes use a same-directory
temporary file and rename; concurrent saves are serialized by rejection within one
server process. Saving invalidates route and planner caches. Use **Reload index** after
external file changes. Offline users must update their snapshots separately.

## Offline mode

On HTTPS or localhost, open **Home → Offline mode → Download routes** while connected.
Wait for the saved date and route count before going offline. The browser stores the
public `GET /api/offline` snapshot (about 4.1 MB uncompressed), the offline page,
its scripts, styles and fonts in Cache Storage. Use **Update routes** after data
changes; clearing site data or browser eviction requires another download.

Reopen the app offline, or choose the offline banner if connectivity drops on an
online page. Search, line directions, saved stops, nearby stops and trip planning
use the local snapshot and the same routing engine as the server. Device location
requires permission and an available GPS fix; coordinates stay on the device in
offline mode. Maps need internet. Use **Go online** to return to server-backed data.
Admin pages, trip requests and GPS responses are never stored by the worker.

## Notes

- Static data only — not live tracking or ETA
- Designed phone-first; tablet/desktop use split layouts
- Add to Home Screen via browser (PWA manifest included)
