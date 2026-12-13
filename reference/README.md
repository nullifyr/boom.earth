# boom.earth reference solver

The reference is an executable independent implementation for checking detection and arrival inversion. Use calibrated pressure samples in pascals with a known sample rate and common time base. All examples are synthesized locally. No site, account or private service is required.

## Comparison protocol

Use eight virtual sites at a common height of 800 m in local east/north coordinates (km). Generate a 100 Hz, 180 s trace at each station, with deterministic background and a 0.25 s N pulse at its nearest sample. Use ground sound speed 0.32 km/s, zero wind, heading 60 degrees clockwise from north, Mach 1.5, offset 3 km to the right, altitude 10.5 km and epoch 75 s. Compare the recovered candidate times, duration, track parameters and predictions against the production Rust signal and fit kernels on the same example. Require all eight onsets within 0.02 s, durations within 0.03 s, median absolute prediction difference below 0.05 s, heading within 1 degree, Mach within 0.02 and offset and altitude within 0.5 km. Keep the comparison inputs fixed. Test non-track examples separately.

This protocol checks shared numerical operations on a known event. It cannot establish real-world classification rates or provide a confidence interval for an arbitrary address.

## Run offline

With Python 3.12+ and the two dependencies installed, run these commands from this directory.

```sh
python -m pip install -r requirements.txt
python -m unittest discover -v
python boom.py
python boom.py observations.json
```

For your own isolated candidate supply a JSON object with these keys.

| Key | Shape, units and conventions |
| --- | --- |
| `sites` | One [east km, north km, height km] per independent receiver in one local frame. At least five sites. |
| `pressure` | One equalized pressure trace per site in pascals. All traces share an epoch and sample rate. Use a continuous window containing one candidate and background noise. |
| `fs` | Sample rate in Hz. Use 100 for the example. |
| `covariance` | Optional symmetric positive-definite timing covariance matrix in seconds squared, identity by default. |
| `c` | Ground sound speed in km/s for the point alternative and homogeneous initialization. Default 0.32. |
| `profile` | Optional [sound speed, east wind, north wind] in km/s on 0.5 km knots starting at sea level. Cover the full fit range up to at least 18.5 km. |

The strongest eligible pressure transient at each station is selected using a 0.5–15 Hz forward/backward Butterworth cascade, 150 ms RMS, two-pass local background and an N-wave template plus its orthogonal Hilbert partner. For each onset and duration the two amplitudes are solved by linear least squares on fixed observation support. A quadratic fit refines the onset below one sample.

Let x be along-track distance, y signed cross-track distance from the fitted line, z the receiver elevation, H altitude and M Mach. In still air the arrival is

```text
t = t0 + (x + sqrt(M² − 1) hypot(H − z, y)) / (M c)
```

With a vertical profile, `layered.py` projects the wind along and across the track, fixes along-track slowness to reciprocal ground speed, intersects admissible cross-track slowness intervals and solves the cross-track ray displacement by bisection. It integrates vertical slowness with 16 cosine-spaced quadrature nodes. The browser implementation in `web/src/data/arrival.ts` uses the same forward equations.

We remove the common epoch by generalized least squares, screen multiple seeds and minimize whitened residuals with a 10.5 ± 2.5 km altitude prior. Five-site cases fix altitude at 10.5 km. The acoustic point and variable-speed seismic alternatives use the same observations and covariance. The lowest timing BIC is the preferred explanation under these hypotheses. `params` reports heading in degrees, Mach, offset in km, altitude in km and epoch in seconds. `local_sd` is the local linearized parameter uncertainty conditional on the covariance and selected branch. A missing value indicates a fixed parameter or singular fit. This is not a calibrated prediction interval.

## What to challenge

The reference assumes a preselected single group of pressure traces. It omits continuous ingestion, instrument-specific response correction, production clipping and spectral gates, multi-event association, correlated waveform alignment, negative evidence, ducted phases, GPU acceleration and posterior sampling. The preferred timing model alone does not confer the website verdict. Test sparse geometry, multiple competing impulses, missing stations, bad timing, atmospheric cutoffs and cases where a simpler explanation wins. Please report failures with a redistributable or synthetic example, exact command, package versions and expected behavior. Do not upload restricted recordings or personal locations.

On the eight-site example the reference and Rust picked the same eight onsets to the displayed precision and recovered a 0.25 s duration. Both fit approximately 59.9973 degrees, Mach 1.49994, 2.9994 km offset and 10.5001 km altitude. The tests retain rounded Rust outputs and check the declared limits. Separate examples cover stationary sound, seismic moveout, layered wind, invalid samples and time translation.
