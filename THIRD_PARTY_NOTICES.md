# Third-Party Notices

This project contains or bundles the following third-party code, fonts, star catalog data, and Earth textures. Each retains its own license and attribution requirements below.

---

## 1. Adapted Globe Controls & Visual Design System (`watched.earth` / `dev-Armaan/satellites`)

Portions of `web/src/globe/`, `web/src/lib/`, `web/src/styles/`, and `web/src/ui/` are adapted from [dev-Armaan/satellites](https://github.com/dev-Armaan/satellites) (`watched.earth`), licensed under the MIT License.

No "Watched" brand marks, wordmarks, favicons, or Copernicus Sentinel OG imagery are reused in this project.

```text
MIT License

Copyright (c) 2026 Armaan Gupta

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 2. Earth Textures & Regional Basemap Imagery

| Files / Source | Origin | License |
| --- | --- | --- |
| `web/public/textures/day-*.avif`, `night-*.avif`, `clouds-*.avif` | [Solar System Scope](https://www.solarsystemscope.com/textures/) 8k day, night, and cloud maps (derived from NASA Blue Marble / Black Marble imagery), resized and re-encoded to AVIF | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `web/public/textures/data-2k.webp` | `earth_bump_roughness_clouds_4096.jpg` from Three.js examples (derived from Solar System Scope textures), resized and channel-repacked (elevation + ocean mask) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `web/visuals/coast.json` | [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) coastline vectors, quantized for the globe | Public domain |

Relief shading uses Mapzen [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) in Terrarium format. Source resolution varies with location and zoom. [Provider credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) follow.

* ArcticDEM terrain data DEM(s) were created from DigitalGlobe, Inc., imagery and
  funded under National Science Foundation awards 1043681, 1559691, and 1542736;
* Australia terrain data © Commonwealth of Australia (Geoscience Australia) 2017;
* Austria terrain data © offene Daten Österreichs – Digitales Geländemodell (DGM)
  Österreich;
* Canada terrain data contains information licensed under the Open Government
  Licence – Canada;
* Europe terrain data produced using Copernicus data and information funded by the
  European Union - EU-DEM layers;
* Global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration
* Mexico terrain data source: INEGI, Continental relief, 2016;
* New Zealand terrain data Copyright 2011 Crown copyright (c) Land Information New
  Zealand and the New Zealand Government (All rights reserved);
* Norway terrain data © Kartverket;
* United Kingdom terrain data © Environment Agency copyright and/or database right
  2015. All rights reserved;
* United States 3DEP (formerly NED) and global GMTED2010 and SRTM terrain data
  courtesy of the U.S. Geological Survey.

Close-up terrain uses the [ESA WorldCover 2021 Sentinel-2 true-colour composite](https://esa-worldcover.org/en/data-access) via Terrascope WMS, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. The globe mosaics the tiles and shades them for daylight and night.

Attribution: *Earth textures © [Solar System Scope](https://www.solarsystemscope.com/textures/), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); resized, re-encoded, and channel-repacked for this project.*

---

## 3. Bright Star Catalog (`web/visuals/stars.json`)

Bright star positions, magnitudes, and B−V color indices (Hipparcos catalog, V ≤ 4.6) are derived from [d3-celestial](https://github.com/ofrohn/d3-celestial) `data/stars.6.json`, Copyright (c) 2015 Olaf Frohn, licensed under the BSD-3-Clause License.

```text
Copyright (c) 2015, Olaf Frohn
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

---

## 4. Typography (SIL Open Font License 1.1)

Self-hosted via npm `@fontsource*` packages (each package ships its full SIL OFL 1.1 license text in `node_modules/`):

- **Instrument Sans Variable** (`@fontsource-variable/instrument-sans`) — Copyright 2022 The Instrument Sans Project Authors (<https://github.com/Instrument/instrument-sans>), SIL OFL 1.1.
- **Instrument Serif** (`@fontsource/instrument-serif`) — Copyright 2022 The Instrument Serif Project Authors (<https://github.com/Instrument/instrument-serif>), SIL OFL 1.1.
- **Martian Mono Variable** (`@fontsource-variable/martian-mono`) — Copyright 2021 The Martian Mono Project Authors (<https://github.com/evilmartians/mono>), SIL OFL 1.1.

---

## 5. Geophysical Sensor Data Attribution

When displaying live observations from Zone C published bundles, infrasound and seismic waveforms originate from public geophysical networks including **EarthScope Consortium / IRIS FDSNWS** and **RaspberryShake** community stations. Only compact bandpass-filtered event pick snippets (±25 s) are published.

Data powered by Raspberry Shake, S.A., a citizen-science project. Please visit raspberryshake.org and join the Citizen Science Community today! DOI: https://doi.org/10.7914/SN/AM

Southern California Earthquake Data Center ([SCEDC](https://doi.org/10.7909/C3WD3xH1)) and Southern California Seismic Network ([SCSN](https://doi.org/10.7914/SN/CI)). Additional contributing networks include [AE](https://doi.org/10.7914/SN/AE), [BC](https://doi.org/10.7914/SN/BC), [IU](https://doi.org/10.7914/SN/IU), [NP](https://doi.org/10.7914/SN/NP), [RE](https://www.fdsn.org/networks/detail/RE/), [SC](https://doi.org/10.7914/0abk-1345), [US](https://doi.org/10.7914/SN/US), [EP](https://www.fdsn.org/networks/detail/EP/) and [JW](https://www.fdsn.org/networks/detail/JW/). Atmospheric model inputs from NOAA GFS. Earthquake screening uses USGS catalog data. LANScapes is responsible for the interpretations. The MIT software license excludes hosted data, derived catalogs and recordings.

The North America survey uses open station observations distributed through the [NSF National Geophysical Facility at EarthScope](https://www.earthscope.org/how-to-cite/). Contributing networks are credited with each result, with links to their [FDSN network records](https://www.fdsn.org/networks/). Continental samples contain derived analysis and aggregate coverage only. Cite the original network when using its data.
