# Browser data format

The website reads a bounded, immutable JSON packet with schema `boom.week/1`. The [runtime parser](web/src/data/week.ts) and [synthetic generator](web/scripts/sample.mjs) define the fields. Unknown versions and invalid dates or numeric inputs must fail before rendering. Packet references are lowercase SHA-256 hashes of uncompressed bytes. Never treat a URL supplied inside a packet as an asset location.

- Each packet has a stream kind, issue time, region, revision and at most seven contiguous owner days with exact UTC start and end instants. The Southwest stream owns dates at UTC−07:00. A missing day, an unobserved day and zero eligible detections have distinct meanings.
- Each site marker is [network.station, kind, latitude, longitude, height metres]. Each event includes interpretation ID, time anchor, classification, verdict, counts from the observations, uncertainties when available and optional direct-ray parameters. IDs identify particular interpretations. A correction can produce a new ID.
- A pick is [channel NSLC, site, kind, phase, latitude, longitude, relative seconds, residual seconds, physical peak, unit, signal-to-noise ratio, 80% duration seconds, optional N/U score]. Quiet-site rows contain [site, latitude, longitude, signed cross-track km].
- The direct-ray model uses a WGS-84 origin [latitude, longitude, elevation metres], heading clockwise from north, signed rightward offset km, altitude km, speed km/s and fitted time relative to the display epoch in seconds. Each vertical knot contains [sound speed, east wind, north wind] in km/s, sampled every 0.5 km from sea level. The map uses the model origin elevation in metres. A local prediction uses the supplied receiver height when known and the same reference height otherwise. It does not establish the elevation of a particular visitor.
- An optional channel-to-digest map points to single-trace [BMSN v1](web/src/data/snippets.ts) recordings fetched on explicit inspection. Samples are scaled int16, filtered and resampled. Input recordings and metadata remain subject to their providers’ terms.
- A `boom.head/1` response gives the current snapshot and archive index digests, revision and progress metadata. A check may advance observations without changing the verdict. An index maps dates and event IDs to immutable packets. Retired interpretations may have explicit successors. Shared links contain the original packet and interpretation IDs.

- Optional `status.flightIndex` is the SHA-256 of a separate event-ID lookup. Values summarize a comparison against [adsb.lol](https://www.adsb.lol/docs/open-data/historical) via [adsb.aero](https://adsb.aero/) under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Fields give the event and check timestamps, radius in kilometres, half-window in seconds, recorded tracks, points, evaluated candidates, direct arrivals, matched arrivals, status and truncation indicator. A missing result means the comparison is unavailable. A nearby subsonic flight cannot identify a boom. An ICAO hex address is shown only for a confirmed association from a complete query.
- For static archival builds, optional `VITE_ARCHIVE_INFO` contains JSON with the reviewed weekly digests (`weeks`), total `days` and `events`, date bounds (`first` and `last`), and the latest active packet (`recent`, `count`, `start`, `end`). The full archive loads on demand. Shared links retain the individual packet digest.

## North America survey

The optional `status.northAmerica` digest points to `boom.survey/1`. Each entry in `days` is keyed by UTC date or date plus an even UTC block hour, such as `2026-11-05T14`. The key identifies a sampling block. Use the published timestamps for actual extent. Each entry gives a packet digest, first and through timestamps, reporting and pressure site totals, raw interpretation count (`events`) and the number of supersonic fits before review (`booms`). Entries may be quiet.

A continental packet contains one UTC day in region `na`. Its `survey.windows` pairs are half-open intervals in minutes after UTC midnight. At least five stations recorded each displayed minute at its midpoint, anywhere across the survey. A gap or poor local coverage leaves the question open. Each `survey.cells` tuple contains the southwest corner of a one-degree cell, reporting sites, pressure sites and station-hours. Intervals from multiple channels at one station count once. Only sites used by a displayed event appear individually. Continental packets carry derived arrivals and a frozen local model, with no hosted recordings or inferred quiet stations. A shared interpretation remains pinned when the survey advances.

## From fits to events

The [browser display rules](web/src/data/interpretation.ts) apply equally to pinned and recent packets. A packet records what the solver fitted. A fit can remain inspectable under **Unresolved signal** without adding to a boom count. A track replay illustrates the model conditional on that fit. It does not establish the source of the sound.

Every region requires at least one direct pressure reading before a moving-source fit can count as a boom. Seismic-only observations remain available for review. Unresolved replays mark measured arrivals and show a neutral dashed hypothesis without a moving aircraft, cone or predicted area.

The North America survey is experimental. A candidate must have at least five direct picks, a log likelihood ratio of at least 25, Mach in the range 1.075–2.60 and direct pressure at two or more distinct stations at least 2.5 km apart. If a majority of the direct picks come from AV, two such pressure stations must be outside AV. The strongest label in this survey is **Likely boom**. These provisional rules can miss real events. They do not classify volcanoes or other sources by network code.

Near a continuous optimizer limit the browser withholds a symmetric uncertainty estimate and labels the fit unresolved. An offset counts as near the limit when it lies within 3 km of either end of the search interval or when a nominal ±1.96σ interval reaches a limit. The 3 km margin is a conservative display choice. The limits are Mach 1.06–2.65, altitude 5–18 km and signed offset −300 to 300 km. The last starting-grid speed of Mach 2.50 is inside that range. Small positive uncertainties use up to the three decimal places supplied in the packet. Missing or nonpositive values give no interval.

## Comparing nearby fits

The browser groups potential alternatives across all days in the loaded view, including the 07:00 UTC Southwest boundary. To match a station, add its pick delay to each fit’s UTC epoch and compare the resulting instants. Multiple channels at a single station count once. The grouping rules are provisional.

- Every pair must agree in heading within 20° and share at least two stations.
- The original close-match rule allows up to five seconds and 10 km between anchors.
- With two shared station arrivals within three seconds at matching phases, including a direct arrival, the anchors may be up to 35 seconds and 25 km apart. The arrival test uses absolute time even across midnight.
- A third fit within seven seconds and 10 km of an alternative may join when it also passes the two-arrival test against another member. Every pair must meet one of these rules. A chain of overlapping solutions cannot absorb a remote pass.

The strongest verdict comes first, with ties broken by log likelihood ratio, distinct sites and identifier. The representative's owner day gets one event. The full archive computes groups across packet boundaries. A standalone week or permanent link can only compare the fits in its own packet. Select a fit to inspect its station data, replay and original link. These groups cannot establish the number of physical sources.
