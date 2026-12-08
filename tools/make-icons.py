#!/usr/bin/env python3
"""Generate Target's app icons (PNG + SVG) with no dependencies.

Run from the repo root:  python3 tools/make-icons.py
"""
import math, struct, zlib, os

BG_TOP = (0x1c, 0x1e, 0x26)
BG_BOT = (0x0e, 0x0f, 0x13)
FG = (0xff, 0x5a, 0x4e)

# Shapes as fractions of icon size: (inner radius, outer radius); inner 0 = disc.
SHAPES = [(0.0, 0.085), (0.155, 0.225), (0.295, 0.365)]


def png(path, w, h, rows):
    raw = b''.join(b'\x00' + bytes(r) for r in rows)
    def chunk(t, d):
        c = struct.pack('>I', len(d)) + t + d
        return c + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    data = (b'\x89PNG\r\n\x1a\n'
            + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9))
            + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(data)


def render(size, scale=1.0):
    rows = []
    c = size / 2
    for y in range(size):
        t = y / (size - 1)
        bg = [BG_TOP[i] + (BG_BOT[i] - BG_TOP[i]) * t for i in range(3)]
        row = []
        for x in range(size):
            d = math.hypot(x + 0.5 - c, y + 0.5 - c)
            cov = 0.0
            for r_in, r_out in SHAPES:
                ri, ro = r_in * size * scale, r_out * size * scale
                sd = d - ro if r_in == 0 else max(d - ro, ri - d)  # signed distance (px)
                cov = max(cov, min(1.0, max(0.0, 0.5 - sd)))
            row.extend(round(bg[i] + (FG[i] - bg[i]) * cov) for i in range(3))
        rows.append(row)
    return rows


def svg():
    rings = []
    for r_in, r_out in SHAPES:
        if r_in == 0:
            rings.append(f'<circle cx="256" cy="256" r="{r_out*512:.1f}" fill="#ff5a4e"/>')
        else:
            r = (r_in + r_out) / 2 * 512
            w = (r_out - r_in) * 512
            rings.append(f'<circle cx="256" cy="256" r="{r:.1f}" fill="none" stroke="#ff5a4e" stroke-width="{w:.1f}"/>')
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
            '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">'
            '<stop offset="0" stop-color="#1c1e26"/><stop offset="1" stop-color="#0e0f13"/></linearGradient></defs>'
            '<rect width="512" height="512" rx="112" fill="url(#g)"/>' + ''.join(rings) + '</svg>\n')


if __name__ == '__main__':
    out = os.path.join(os.path.dirname(__file__), '..', 'icons')
    os.makedirs(out, exist_ok=True)
    for name, size, scale in [('icon-192.png', 192, 1.0), ('icon-512.png', 512, 1.0),
                              ('apple-touch-icon.png', 180, 1.0),
                              ('maskable-512.png', 512, 0.78)]:  # keep inside the 80% safe zone
        png(os.path.join(out, name), size, size, render(size, scale))
        print('wrote', name)
    with open(os.path.join(out, 'icon.svg'), 'w') as f:
        f.write(svg())
    print('wrote icon.svg')
