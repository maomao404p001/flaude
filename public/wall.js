/**
 * The wallpapers the page draws itself: one drawing to each theme Flaude comes with, made only of that
 * theme's colours, so no picture file is needed and a changed palette changes its wallpaper with it. A
 * theme names its drawing in colors.toml (`wallpaper = "waves"`); one that names none is given one by its
 * name, always the same. Every drawing is quiet: shapes a few steps from the desk's own colour.
 * Runs in the page (on a canvas) and in tests (on a stand-in for one).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeWall = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const TAU = Math.PI * 2;
  const rgb = (hex) => [1, 3, 5].map((at) => parseInt(String(hex).slice(at, at + 2), 16) || 0);
  /** @param {number} t how much of `b` */
  const mix = (a, b, t) => { const to = rgb(b); return `rgb(${rgb(a).map((from, i) => Math.round(from + (to[i] - from) * t)).join(',')})`; };
  const veil = (hex, alpha) => `rgba(${rgb(hex).join(',')},${alpha})`;
  const seedOf = (text) => String(text).split('').reduce((sum, ch) => (Math.imul(sum, 31) + ch.charCodeAt(0)) >>> 0, 7);

  /** The same numbers every time for the same seed, so a drawing does not change when the window does. */
  function rng(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function sky(ctx, w, h, top, bottom) {
    const fill = ctx.createLinearGradient(0, 0, 0, h);
    fill.addColorStop(0, top);
    fill.addColorStop(1, bottom);
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
  }

  function stars(ctx, w, h, rnd, colour, count) {
    for (let i = 0; i < count; i += 1) {
      const size = rnd() < 0.85 ? 1 : 2;
      ctx.fillStyle = veil(colour, 0.12 + rnd() * 0.45);
      ctx.fillRect(Math.round(rnd() * w), Math.round(rnd() * h), size, size);
    }
  }

  function disc(ctx, x, y, r, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  function glow(ctx, x, y, r, colour, alpha) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, r);
    fill.addColorStop(0, veil(colour, alpha));
    fill.addColorStop(1, veil(colour, 0));
    disc(ctx, x, y, r, fill);
  }

  /** A line of hills from edge to edge, filled down to the bottom. @returns the height of the line at any x */
  function ridge(ctx, w, h, base, amp, rnd, rough = 1) {
    const waves = [0, 1, 2].map((i) => ({ f: (0.5 + rnd() * 0.8) * (i + 1) * rough, p: rnd() * TAU, a: amp / (i * 1.7 + 1) }));
    const at = (x) => base + waves.reduce((sum, wave) => sum + Math.sin((x / w) * TAU * wave.f + wave.p) * wave.a, 0);
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w + 8; x += 8) ctx.lineTo(x, at(x));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    return at;
  }

  const DRAW = {
    /** A city at night: three rows of roofs, a few windows still lit. */
    skyline(ctx, c, dark, w, h, rnd) {
      sky(ctx, w, h, c.desk, mix(c.desk, c.accent, dark ? 0.16 : 0.1));
      stars(ctx, w, h * 0.6, rnd, c.fg, 130);
      [0.2, 0.12, 0.05].forEach((tone, layer) => {
        const base = h * (0.7 + layer * 0.09);
        for (let x = -rnd() * 60; x < w;) {
          const wide = (30 + rnd() * 64) * (1 + layer * 0.35);
          const top = base - (h * 0.04 + rnd() * h * 0.2) * (1 - layer * 0.2);
          ctx.fillStyle = mix(c.desk, c.accent, tone);
          ctx.fillRect(x, top, wide, h - top);
          for (let wy = top + 10; layer > 0 && wy < h - 44; wy += 15) {
            for (let wx = x + 7; wx < x + wide - 9; wx += 11) {
              if (rnd() < 0.07) { ctx.fillStyle = veil(rnd() < 0.7 ? c.yellow : c.ask, dark ? 0.42 : 0.3); ctx.fillRect(wx, wy, 4, 6); }
            }
          }
          x += wide + (rnd() < 0.3 ? rnd() * 18 : 2);
        }
      });
    },

    /** Soft lights drifting: the theme's colours, each a wide glow. */
    drift(ctx, c, dark, w, h, rnd) {
      sky(ctx, w, h, c.desk, mix(c.desk, c.bg, 0.5));
      const size = Math.max(w, h);
      [[c.accent, 0.8, 0.2, 0.44], [c.ask, 0.16, 0.82, 0.46], [c.red, 0.56, 1.02, 0.3], [c.green, 0.98, 0.84, 0.26]].forEach(([colour, x, y, r]) => {
        glow(ctx, w * (x + (rnd() - 0.5) * 0.06), h * (y + (rnd() - 0.5) * 0.06), size * r, colour, dark ? 0.2 : 0.24);
      });
    },

    /** A striped sun going down over a flat land. */
    sun(ctx, c, dark, w, h, rnd) {
      const horizon = h * 0.68;
      const [cx, cy, r] = [w * 0.7, horizon - Math.min(w, h) * 0.03, Math.min(w, h) * 0.25];
      sky(ctx, w, h, c.desk, mix(c.desk, c.red, dark ? 0.14 : 0.1));
      ctx.save();
      ctx.beginPath();
      // The disc is cut into bands that thin out towards the ground.
      for (let i = 0, y = cy - r; y < horizon; i += 1) {
        const tall = Math.max(3, r * 0.3 * (1 - i * 0.11));
        ctx.rect(cx - r, y, r * 2, tall);
        y += tall + 2 + i * 1.6;
      }
      ctx.clip();
      const fill = ctx.createLinearGradient(0, cy - r, 0, cy + r);
      fill.addColorStop(0, veil(c.yellow, dark ? 0.46 : 0.55));
      fill.addColorStop(1, veil(c.red, dark ? 0.4 : 0.45));
      disc(ctx, cx, cy, r, fill);
      ctx.restore();
      ctx.fillStyle = mix(c.desk, c.bg, 0.6);
      ctx.fillRect(0, horizon, w, h - horizon);
      ctx.strokeStyle = veil(c.yellow, dark ? 0.1 : 0.16);
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = -14; i <= 14; i += 1) { ctx.moveTo(cx, horizon); ctx.lineTo(cx + i * w * 0.11 + rnd() * 2, h); }
      for (let i = 1; i <= 7; i += 1) { const y = horizon + (h - horizon) * (i / 7) ** 2; ctx.moveTo(0, y); ctx.lineTo(w, y); }
      ctx.stroke();
    },

    /** Hills of pines, one behind another, paler the further away. */
    forest(ctx, c, dark, w, h, rnd) {
      sky(ctx, w, h, c.desk, mix(c.desk, c.green, dark ? 0.1 : 0.14));
      disc(ctx, w * 0.74, h * 0.27, Math.min(w, h) * 0.055, veil(c.yellow, dark ? 0.3 : 0.45));
      [0.26, 0.19, 0.12, 0.06].forEach((tone, layer) => {
        ctx.fillStyle = mix(c.desk, c.green, dark ? tone : 0.32 - tone);
        const at = ridge(ctx, w, h, h * (0.5 + layer * 0.12), h * 0.04, rnd);
        const tall = 16 + layer * 13;
        ctx.beginPath();
        for (let x = -10; x < w + 10; x += tall * (0.3 + rnd() * 0.5)) {
          const top = at(x) - tall * (0.7 + rnd() * 0.8);
          ctx.moveTo(x - tall * 0.26, at(x) + 4);
          ctx.lineTo(x, top);
          ctx.lineTo(x + tall * 0.26, at(x) + 4);
        }
        ctx.fill();
      });
    },

    /** Northern lights over two lines of peaks. */
    peaks(ctx, c, dark, w, h, rnd) {
      sky(ctx, w, h, c.desk, mix(c.desk, c.accent, dark ? 0.1 : 0.14));
      stars(ctx, w, h * 0.5, rnd, c.fg, 90);
      [c.green, c.accent, c.ask].forEach((colour, k) => {
        const [long, turn, phase] = [h * (0.24 - k * 0.03), 0.7 + rnd() * 0.9, rnd() * TAU];
        const fill = ctx.createLinearGradient(0, 0, 0, long);
        fill.addColorStop(0, veil(colour, 0));
        fill.addColorStop(0.6, veil(colour, dark ? 0.26 : 0.22));
        fill.addColorStop(1, veil(colour, 0));
        ctx.fillStyle = fill;
        for (let x = 0; x < w; x += 4) {
          ctx.save();
          ctx.translate(x, h * (0.1 + k * 0.07) + Math.sin((x / w) * TAU * turn + phase) * h * 0.05);
          ctx.fillRect(0, 0, 4, long);
          ctx.restore();
        }
      });
      [[0.2, 0.6, 0.17], [0.08, 0.74, 0.12]].forEach(([tone, base, amp]) => {
        ctx.fillStyle = mix(c.desk, dark ? c.accent : c.dim, tone);
        ctx.beginPath();
        ctx.moveTo(0, h);
        for (let x = -40; x < w + 120;) { ctx.lineTo(x, h * (base + rnd() * 0.04)); x += 50 + rnd() * 90; ctx.lineTo(x, h * (base - amp * (0.35 + rnd() * 0.65))); x += 50 + rnd() * 90; }
        ctx.lineTo(w, h);
        ctx.fill();
      });
    },

    /** A moon over slow dunes. */
    moon(ctx, c, dark, w, h, rnd) {
      const [mx, my, r] = [w * 0.72, h * 0.3, Math.min(w, h) * 0.1];
      sky(ctx, w, h, c.desk, mix(c.desk, c.ask, dark ? 0.12 : 0.14));
      stars(ctx, w, h * 0.55, rnd, c.fg, 70);
      glow(ctx, mx, my, r * 3.4, c.accent, dark ? 0.16 : 0.22);
      const face = ctx.createRadialGradient(mx - r * 0.35, my - r * 0.35, r * 0.1, mx, my, r);
      face.addColorStop(0, mix(c.desk, c.fg, dark ? 0.8 : 0.02));
      face.addColorStop(1, mix(c.desk, c.accent, dark ? 0.72 : 0.45));
      disc(ctx, mx, my, r, face);
      [0.17, 0.11, 0.05].forEach((tone, layer) => {
        ctx.fillStyle = mix(c.desk, c.accent, dark ? tone : 0.22 - tone);
        ridge(ctx, w, h, h * (0.68 + layer * 0.1), h * 0.035, rnd, 0.6);
      });
    },

    /** Waves in rows of arcs, the old pattern, under a red sun. */
    waves(ctx, c, dark, w, h, rnd) {
      const r = Math.min(w, h) * 0.075;
      sky(ctx, w, h, c.desk, mix(c.desk, c.accent, dark ? 0.08 : 0.12));
      disc(ctx, w * 0.74, h * 0.3, Math.min(w, h) * 0.11, veil(c.red, dark ? 0.34 : 0.45));
      const rows = Math.ceil((h * 0.42) / (r * 0.5)) + 2;
      for (let j = 0; j < rows; j += 1) {
        const y = h * 0.62 + j * r * 0.5;
        const tone = mix(c.desk, c.accent, dark ? 0.16 - 0.1 * (j / rows) : 0.1 + 0.14 * (j / rows));
        for (let x = (j % 2) * r - r; x < w + r; x += r * 2) {
          disc(ctx, x, y + r, r, tone);
          ctx.strokeStyle = veil(c.fg, dark ? 0.1 : 0.16);
          ctx.lineWidth = 1;
          [1, 0.72, 0.44].forEach((part) => { ctx.beginPath(); ctx.arc(x, y + r, r * part, Math.PI, TAU); ctx.stroke(); });
        }
      }
    },

    /** An old terminal's glass: black, faint lines across, a cursor at the top left. */
    scanlines(ctx, c, dark, w, h) {
      sky(ctx, w, h, c.desk, c.desk);
      ctx.fillStyle = veil(c.fg, dark ? 0.035 : 0.06);
      for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
      ctx.fillStyle = veil(c.green, 0.5);
      ctx.fillRect(28, 26, 10, 18);
    },
    /** Almost nothing: a field of dots, one line, one small sun on it. */
    grid(ctx, c, dark, w, h, rnd) {
      const [cx, cy, r] = [w * 0.7, h * 0.64, Math.min(w, h)];
      sky(ctx, w, h, c.desk, c.desk);
      ctx.fillStyle = veil(c.fg, dark ? 0.1 : 0.16);
      for (let y = 14; y < h; y += 26) for (let x = 14; x < w; x += 26) ctx.fillRect(x, y, 1.4, 1.4);
      ctx.lineWidth = 1;
      [0.07, 0.14, 0.22, 0.31].forEach((part, i) => {
        ctx.strokeStyle = veil(c.accent, (dark ? 0.3 : 0.4) - i * 0.07);
        ctx.beginPath();
        ctx.arc(cx, cy, r * part, Math.PI, TAU);
        ctx.stroke();
      });
      ctx.strokeStyle = veil(c.accent, 0.55);
      ctx.beginPath();
      ctx.moveTo(w * 0.1, cy);
      ctx.lineTo(w * 0.9, cy);
      ctx.stroke();
      disc(ctx, cx, cy, 5, c.accent);
    },

    /** Banks of cloud, each a shade of its own. */
    clouds(ctx, c, dark, w, h, rnd) {
      sky(ctx, w, h, mix(c.desk, c.accent, dark ? 0.1 : 0.14), c.desk);
      [c.ask, c.accent, c.red, c.yellow, c.green].forEach((colour, layer) => {
        const base = h * (0.42 + layer * 0.13);
        ctx.fillStyle = mix(dark ? c.desk : c.bg, colour, dark ? 0.1 + layer * 0.015 : 0.1 + layer * 0.02);
        ctx.beginPath();
        for (let x = -60; x < w + 60;) {
          const r = 34 + rnd() * 70;
          ctx.moveTo(x + r, base);
          ctx.arc(x, base + r * 0.25, r, 0, TAU);
          x += r * (0.9 + rnd() * 0.5);
        }
        ctx.rect(0, base + 16, w, h - base);
        ctx.fill();
      });
    },

    /** The sun coming up behind hills. */
    dawn(ctx, c, dark, w, h, rnd) {
      const [sx, sy, r] = [w * 0.7, h * 0.6, Math.min(w, h) * 0.13];
      sky(ctx, w, h, mix(c.desk, c.ask, 0.1), mix(c.desk, c.yellow, dark ? 0.16 : 0.3));
      glow(ctx, sx, sy, r * 3.6, c.yellow, dark ? 0.16 : 0.34);
      disc(ctx, sx, sy, r, mix(c.desk, c.yellow, dark ? 0.6 : 0.5));
      [0.1, 0.17, 0.25].forEach((tone, layer) => {
        ctx.fillStyle = mix(c.desk, layer === 1 ? c.red : c.accent, dark ? 0.2 - tone * 0.6 : tone);
        ridge(ctx, w, h, h * (0.64 + layer * 0.11), h * 0.04, rnd, 0.7);
      });
    },

    /** The lines of a map: a long slope and one small hill. */
    contour(ctx, c, dark, w, h, rnd) {
      const unit = Math.min(w, h);
      sky(ctx, w, h, c.desk, c.desk);
      const land = (cx, cy, step, count, marked) => {
        const bends = [2, 3, 5].map((n) => ({ n, p: rnd() * TAU, a: 0.2 / n }));
        for (let k = 1; k <= count; k += 1) {
          ctx.strokeStyle = k === marked ? veil(c.accent, dark ? 0.4 : 0.5) : veil(c.fg, dark ? 0.09 : 0.13);
          ctx.lineWidth = k === marked ? 1.4 : 1;
          ctx.beginPath();
          for (let a = 0; a <= TAU + 0.01; a += 0.05) {
            const r = step * k * (1 + bends.reduce((sum, bend) => sum + Math.sin(a * bend.n + bend.p) * bend.a, 0));
            ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          }
          ctx.closePath();
          ctx.stroke();
        }
      };
      land(w * 0.86, h * 1.06, unit * 0.068, 13, 9);
      land(w * 0.2, h * 0.3, unit * 0.032, 5, 2);
      disc(ctx, w * 0.2, h * 0.3, 2.5, veil(c.red, 0.7));
    },

    /** Open country by day: three slow hills, a few round trees, the sun. */
    meadow(ctx, c, dark, w, h, rnd) {
      sky(ctx, w, h, mix(c.desk, c.accent, dark ? 0.06 : 0.1), c.desk);
      disc(ctx, w * 0.73, h * 0.28, Math.min(w, h) * 0.06, veil(c.yellow, dark ? 0.35 : 0.5));
      [0.12, 0.2, 0.29].forEach((tone, layer) => {
        ctx.fillStyle = mix(c.desk, c.green, dark ? 0.32 - tone : tone);
        const at = ridge(ctx, w, h, h * (0.6 + layer * 0.12), h * 0.035, rnd, 0.55);
        if (layer !== 1) return;
        for (let i = 0; i < 9; i += 1) {
          const [x, r] = [w * (0.04 + rnd() * 0.5), 9 + rnd() * 9];
          ctx.fillStyle = mix(c.desk, c.green, dark ? 0.1 : 0.4);
          ctx.fillRect(x - 1, at(x) - r * 1.6, 2, r * 1.8);
          disc(ctx, x, at(x) - r * 2, r, ctx.fillStyle);
        }
      });
    },
  };

  const STYLES = Object.keys(DRAW);

  /** Which drawing a theme gets: the one it names, or one by its name, the same each time. */
  function styleFor(theme) {
    if (theme && STYLES.includes(theme.wallpaper)) return theme.wallpaper;
    return STYLES[seedOf(theme && theme.name ? theme.name : '') % STYLES.length];
  }

  /** @param {object} vars the theme's colours  @param {boolean} dark  @param {number} w  @param {number} h in the context's own units */
  function paint(ctx, style, vars, dark, w, h) {
    // A frame that is not on the screen has no size: there is nothing to draw, and steps of nothing never end.
    if (!(w > 0 && h > 0)) return;
    ctx.save();
    (DRAW[style] || DRAW.drift)(ctx, vars, dark, w, h, rng(seedOf(style)));
    ctx.restore();
  }

  return { STYLES, styleFor, paint };
});
