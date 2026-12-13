"""Direct stationary-phase rays through piecewise-linear vertical profiles, in km and seconds."""

import numpy as np


def predict(sites, params, profile):
    theta, mach, offset, height, t0 = params
    layers = np.asarray(profile, float)
    if (
        layers.ndim != 2
        or layers.shape[1] != 3
        or len(layers) < 2
        or not np.isfinite(layers).all()
        or (layers[:, 0] <= 0).any()
    ):
        raise ValueError("levels must be [sound speed, east wind, north wind] every 500 metres")
    east, north, z = sites.T
    if height <= np.max(z) + 0.05 or height > (len(layers) - 1) / 2:
        raise ValueError("profile or receiver outside fitted height range")
    sa, ca = np.sin(theta), np.cos(theta)
    x = east * sa + north * ca
    y = east * ca - north * sa - offset
    knots = 0.5 * np.arange(len(layers))

    def interpolate(h):
        c, u, v = [np.interp(h, knots, column) for column in layers.T]
        return c, u * sa + v * ca, u * ca - v * sa

    c, u, v = interpolate(height)
    rad = (mach * c) ** 2 - v * v
    if rad <= 0 or u + np.sqrt(rad) <= 0.15:
        raise ValueError("no positive ground speed")
    px = 1 / (u + np.sqrt(rad))
    ends = np.clip(knots[None, :], z[:, None], height)
    ends[:, 0] = z
    c, u, v = interpolate(ends)
    s = 1 - u * px
    a = c * c - v * v
    disc = s * s - a * px * px
    if np.any((s <= 1e-6) | (a <= 1e-6) | (disc <= 1e-12)):
        raise ValueError("direct cutoff")
    root = c * np.sqrt(disc)
    lo = ((-s * v - root) / a).max(axis=1)
    hi = ((-s * v + root) / a).min(axis=1)
    if np.any(hi - lo <= 1e-6):
        raise ValueError("empty slowness interval")
    angles = np.pi * np.arange(17) / 16
    alpha = (1 - np.cos(angles[:-1] + np.pi / 32)) / 2
    thickness = (height - z)[:, None]
    weights = -0.5 * np.diff(np.cos(angles)) * thickness
    c, u, v = interpolate(z[:, None] + alpha * thickness)
    for _ in range(54):
        py = (lo + hi) / 2
        effective = 1 - u * px - v * py[:, None]
        q = (effective / c) ** 2 - px**2 - py[:, None] ** 2
        if np.any(q <= 0):
            raise ValueError("turning ray")
        pz = np.sqrt(q)
        distance = (weights * (py[:, None] + v * effective / c**2) / pz).sum(axis=1)
        if max(abs(distance - y)) < 1e-7:
            return t0 + x * px + (weights * pz).sum(axis=1) + py * y
        lo = np.where(distance < y, py, lo)
        hi = np.where(distance < y, hi, py)
    raise ValueError("receiver outside direct footprint")
