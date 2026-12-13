"""CPU reference for a single candidate group of synchronized, calibrated pressure traces."""

import argparse
import json
from functools import lru_cache
from pathlib import Path

import numpy as np
from layered import predict
from scipy.optimize import least_squares
from scipy.signal import butter, find_peaks, hilbert, lfilter

DURATIONS = (0.08, 0.10, 0.12, 0.14, 0.16, 0.19, 0.22, 0.25, 0.28, 0.32, 0.36, 0.40)


def bandpass(x, fs):
    """Forward/backward Butterworth sections, with a single odd-reflection extension."""
    n = min(len(x) - 1, 64)
    v = np.pad(x, n, mode="reflect", reflect_type="odd")
    for f, kind in [(0.5, "highpass"), (min(15, 0.45 * fs), "lowpass")]:
        b, a = butter(2, f, kind, fs=fs)
        v = lfilter(b, a, lfilter(b, a, v)[::-1])[::-1]
    return v[n:-n]


def background(env, fs, mask):
    valid = (env > 0) & ~mask
    starts = np.arange(0, len(env), round(fs))
    counts = np.add.reduceat(valid.astype(int), starts)
    sums = np.add.reduceat(env * valid, starts)
    bins = np.divide(sums, counts, out=np.full_like(sums, np.nan), where=counts > 0)

    def upper(values):
        v = np.sort(values[np.isfinite(values)])
        return max(1e-18, v[len(v) // 2]) if len(v) else 1e-9

    global_value = upper(bins)
    med = []
    for i in range(len(bins)):
        local = bins[max(0, i - 60) : i + 61]
        med.append(upper(local) if np.isfinite(local).sum() >= 5 else global_value)
    return np.repeat(med, round(fs))[: len(env)]


@lru_cache(maxsize=24)
def templates(fs):
    bank = []
    for duration in DURATIONS:
        n = max(4, round(fs * duration))
        pulse = np.pad(1 - 2 * np.arange(n) / n, (round(0.15 * fs), round(0.25 * fs)))
        y = bandpass(lfilter(*butter(2, 0.5, "highpass", fs=fs), pulse), fs)
        u = hilbert(y, N=max(64, 1 << (len(y) - 1).bit_length())).imag[: len(y)]
        y /= np.linalg.norm(y)
        u -= y * (u @ y)
        bank.append((duration, np.column_stack([y, u / np.linalg.norm(u)])))
    return bank


def onset(bp, peak, fs):
    """Maximize projection onto N and orthogonal U templates on a fixed support."""
    begin = max(0, peak - round(0.45 * fs))
    segment = bp[begin : peak + round(0.65 * fs)]
    norm = max(np.linalg.norm(segment), 1e-12)
    shifts = range(max(0, peak - begin - round(0.42 * fs)), min(peak - begin + round(0.08 * fs), len(segment) - 8) + 1)
    best = (0.0, 0.0, 0.0)
    for duration, template in templates(fs):
        scores = []
        for shift in shifts:
            left = shift - round(0.15 * fs)
            a, b = max(0, left), min(len(segment), left + len(template))
            design = template[a - left : b - left]
            amplitude = np.linalg.lstsq(design, segment[a:b], rcond=None)[0]
            scores.append(min(1.0, np.linalg.norm(design @ amplitude) / norm))
        i = int(np.argmax(scores))
        if scores[i] <= best[0]:
            continue
        sub = 0.0
        if 0 < i < len(scores) - 1:
            lft, mid, rgt = scores[i - 1 : i + 2]
            denominator = lft - 2 * mid + rgt
            if abs(denominator) > 1e-12:
                sub = np.clip(0.5 * (lft - rgt) / denominator, -0.5, 0.5)
        best = (float(scores[i]), duration, float((begin + shifts[i] + sub) / fs))
    return best


def detect(trace, fs):
    x = np.asarray(trace, float)
    if not 40 <= fs <= 1000 or x.ndim != 1 or len(x) < fs * 5 or not np.isfinite(x).all():
        raise ValueError("expected a continuous calibrated pressure trace of at least five seconds")
    bp = bandpass(x, fs)
    w = max(1, round(0.15 * fs))
    ps = np.r_[0.0, np.cumsum(bp**2)]
    a = np.maximum(0, np.arange(len(bp)) - w // 2)
    b = np.minimum(len(bp), a + w)
    rms = np.sqrt(np.maximum(0, (ps[b] - ps[a]) / (b - a)))
    first = background(rms, fs, np.zeros(len(bp), bool))
    ratio = rms / background(rms, fs, rms > 3.5 * first)
    peaks, _ = find_peaks(ratio, height=4.5, distance=max(1, int(0.5 * fs)))
    picks = []
    for pk in peaks:
        if pk < 2 * fs or pk + 2 * fs >= len(bp):
            continue
        if ratio[pk] < 10 and np.max(abs(bp[pk - int(fs / 2) : pk + int(fs / 2)])) < 0.12:
            continue
        score, duration, t = onset(bp, pk, fs)
        if score >= (0.32 if ratio[pk] >= 20 else 0.42):
            picks.append((float(ratio[pk]), t, duration, score))
    return sorted(picks, reverse=True)


def direct(sites, p, c=0.32):
    """Homogeneous analytical limit of the moving-atmosphere direct ray integral."""
    theta, mach, offset, height, t0 = p
    x, y, z = sites.T
    along = x * np.sin(theta) + y * np.cos(theta)
    cross = x * np.cos(theta) - y * np.sin(theta) - offset
    return t0 + (along + np.sqrt(mach**2 - 1) * np.hypot(height - z, cross)) / (mach * c)


def fit(sites, times, covariance, c=0.32, profile=None):
    """Fit the same arrivals and uncertainty matrix under each hypothesis."""
    n = len(times)
    if (
        n < 5
        or sites.shape != (n, 3)
        or covariance.shape != (n, n)
        or not np.isfinite(times).all()
        or not np.isfinite(sites).all()
    ):
        raise ValueError("at least five independent, finite observations required")
    if not np.isfinite(covariance).all() or not np.allclose(covariance, covariance.T) or not 0.2 < c < 0.5:
        raise ValueError("invalid covariance or sound speed")
    L = np.linalg.cholesky(covariance)
    transform = np.linalg.inv(L)
    ones = transform @ np.ones(n)
    logdet = 2 * np.log(np.diag(L)).sum()

    # Eliminate the common arrival epoch by generalized least squares.
    def center(tau):
        epoch = (ones @ (transform @ (times - tau))) / (ones @ ones)
        return epoch, transform @ (tau + epoch - times)

    def track(v):
        params = (*v[:3], v[3] if n > 5 else 10.5, 0)
        return direct(sites, params, c) if profile is None else predict(sites, params, profile)

    def residual(v):
        try:
            _, r = center(track(v))
        except ValueError:
            return np.full(n + int(n > 5), 1e9)
        return np.r_[r, (v[3] - 10.5) / 2.5] if n > 5 else r

    seeds = []
    for theta in np.arange(0, 2 * np.pi, np.pi / 12):
        for mach in (1.1, 1.4, 1.8, 2.3, 2.6):
            mean = np.mean(sites[:, 0] * np.cos(theta) - sites[:, 1] * np.sin(theta))
            for offset in np.arange(-80, 81, 10) + mean:
                if abs(offset) > 300:
                    continue
                q = [theta, mach, offset, 10.5][: 4 if n > 5 else 3]
                _, seed_error = center(direct(sites, (*q[:3], 10.5, 0), c))
                seeds.append((np.linalg.norm(seed_error), q))
    if not seeds:
        raise ValueError("no seeds within the regional fit bounds")
    low = [-np.inf, 1.06, -300, 5][: len(q)]
    high = [np.inf, 2.65, 300, 18][: len(q)]
    fits = [least_squares(residual, v, bounds=(low, high), x_scale="jac") for _, v in sorted(seeds)[:12]]
    best = min(fits, key=lambda r: r.cost)
    v = best.x
    epoch, r = center(track(v))
    params = [np.rad2deg(v[0]) % 360, v[1], v[2], v[3] if n > 5 else 10.5, epoch]
    bic = {"track": r @ r + logdet + len(params[: 5 if n > 5 else 4]) * np.log(n)}

    # For a stationary origin, profile out time and (for seismic waves) slowness.
    def point(v, seismic):
        dist = np.linalg.norm(sites[:, :2] - v, axis=1)
        if not seismic:
            return center(dist / c)[1]
        a, b = transform @ dist, transform @ times
        a -= ones * (ones @ a) / (ones @ ones)
        slowness = np.clip((a @ b) / max(a @ a, 1e-18), 1 / 9, 1.0)
        return center(dist * slowness)[1]

    for name, seismic, k in [("point", False, 3), ("seismic", True, 4)]:
        seeds = [*sites[:, :2], np.mean(sites[:, :2], axis=0)]
        chi = min(2 * least_squares(point, seed, args=(seismic,)).cost for seed in seeds)
        bic[name] = chi + logdet + k * np.log(n)
    full = np.r_[v, epoch]

    def forward(w):
        x = transform @ (track(w[:-1]) + w[-1] - times)
        return np.r_[x, (w[3] - 10.5) / 2.5] if n > 5 else x

    h = 1e-5
    jac = np.column_stack([(forward(full + d) - forward(full - d)) / (2 * h) for d in h * np.eye(len(full))])
    sd = None
    if np.linalg.matrix_rank(jac) == len(full):
        sd = np.sqrt(np.diag(np.linalg.inv(jac.T @ jac)))
        sd[0] = np.rad2deg(sd[0])
        sd = sd.tolist()
        if n == 5:
            sd.insert(3, None)
    return dict(
        preferred=min(bic, key=bic.get), bic=bic, params=params, local_sd=sd, predictions=(track(v) + epoch).tolist()
    )


def example():
    xy = [(-22, 3), (-13, -3), (-6, 8), (0, -7), (3, 10), (11, -8), (15, 4), (22, 2)]
    sites = np.array([[x, y, 0.8] for x, y in xy])
    arrival = direct(sites, [np.pi / 3, 1.5, 3, 10.5, 75])
    i = np.arange(18000)
    waves = []
    for t in arrival:
        w = 0.002 * np.sin(0.17 * i) + 0.001 * np.cos(0.73 * i)
        k = round(t * 100)
        w[k : k + 25] += 1 - 2 * np.arange(25) / 25
        waves.append(w)
    return dict(sites=sites, pressure=waves, fs=100)


def solve(sites, pressure, fs, covariance=None, c=0.32, profile=None):
    picks = [detect(x, fs) for x in pressure]
    if any(not p for p in picks):
        raise ValueError("missing usable pressure pick")
    times = np.array([p[0][1] for p in picks])
    cov = np.eye(len(times)) if covariance is None else np.asarray(covariance, float)
    result = fit(np.asarray(sites, float), times, cov, c, profile)
    return dict(onsets=times.tolist(), duration=[p[0][2] for p in picks], **result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "file", nargs="?", type=Path, help="JSON with sites, pressure and fs. Default is the synthetic example."
    )
    args = parser.parse_args()
    print(
        json.dumps(solve(**(json.loads(args.file.read_text()) if args.file else example())), allow_nan=False, indent=2)
    )
