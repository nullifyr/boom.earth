# boom.earth

[boom.earth](https://boom.earth) helps people investigate a loud sound. It offers a Southwest archive and a preliminary North America survey. Choose North America to see recorded UTC windows and the number of reporting sites in each sample. Search a place and time, inspect a reconstruction and compare nearby observations. A candidate is an interpretation. A quiet result can reflect a gap in coverage.

This repository contains the browser application, [packet format](FORMAT.md), [independent detection and inversion solver](reference/README.md) and synthetic examples. LANScapes operates the separate collection, computation and storage systems. All included examples run without a production account.

## Run the globe

Use Node.js 24 or later and npm. From the repository root run the following.

```sh
mkdir -p scratch
cd web
npm ci
export BOOM_SNAPSHOT="$(node scripts/sample.mjs "$PWD/../scratch/observations")"
npm test
npm run build
node scripts/check-globe.mjs
cp -R ../scratch/observations dist/observations
npm run preview
```

Open the printed local URL. Choose Tucson on November 29, 2026 at 09:15 local time to inspect the synthetic example. The sample includes 90 days of searchable history. It never contacts a private data server. Remote address lookup is optional and sends submitted text to Photon. Zooming can request aligned Terrascope Sentinel-2 and Mapzen Terrain Tiles on AWS. These services receive standard tile bounds or indices. The browser falls back to the global map when tiles are unavailable. The imagery is a dated composite. It does not show conditions at the time of a detection. Allowing browser location is optional.

## Review and licensing

We welcome independent checks of the mathematical assumptions, implementation and interface. See the [reference guide](reference/README.md) for reproducible cases and limitations. Use synthetic examples or data you have permission to redistribute.

Original software in this repository is under the [MIT license](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for contributed code, imagery, star data, typefaces and sensor credits. Public website access does not relicense the hosted observations, recordings, source archives or LANScapes derived catalogs. No production datasets or infrastructure are included.

## Globe

The WebGL2 renderer uses a progressive AVIF day map, AVIF night and cloud maps, and a WebP surface mask. Vite packs the quantized star rows and delta-coded coastline arcs in `web/visuals/` into separate binary assets. Regional relief and night-light sharpening are illustrative. Neither changes the arrival model. The wavefront uses the published arrival grid, and unresolved tracks receive only a dashed line. The list and readouts also work without WebGL2.
