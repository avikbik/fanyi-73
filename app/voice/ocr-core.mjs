// Reads printed text from a photo with PaddleOCR PP-OCRv5 mobile models, in plain JavaScript.
// Works the same in a browser worker (onnxruntime-web) and in Node tests (onnxruntime-node): pass the runtime in.
// Steps: 1 find text areas (detection model), 2 cut each area out straight, 3 read it (recognition model),
// 4 put the lines in reading order. No OpenCV: the few image steps needed are written out below.
// An image is { data: RGBA bytes, width, height }, like the browser's ImageData.

const DET_MAX = 960, DET_THRESH = 0.3, BOX_THRESH = 0.5, UNCLIP = 1.6, MIN_SIZE = 3, REC_H = 48;

export async function createOcr({ ort, det, rec, dict, options = {}, recH = REC_H }) {
  // recH: the line height the reading model wants (48 for PP-OCRv5; the Hindi PP-OCRv3 model wants 32).
  // A helper that only reads lines (see ocr-worker.mjs) is made without the detection model.
  const [detS, recS] = await Promise.all([det ? ort.InferenceSession.create(det, options) : null, ort.InferenceSession.create(rec, options)]);
  // Label 0 is the CTC blank; label n is line n of the dictionary file; the model's last label is a space.
  const labels = dict.replace(/\r/g, '').split('\n');
  if (labels[labels.length - 1] === '') labels.pop();
  labels.push(' ');
  const api = {
    /** Step 1: where the text lines are. Returns [{ pts: [[x,y]x4] }]. */
    find: (img) => detect(ort, detS, img),
    /** Step 2: one line cut out straight, 48 px high: { data, width, height, vertical }. */
    cut: (img, box) => cropBox(img, box.pts, recH),
    /** Step 3: the text of one cut-out line: { text, conf }. */
    readLine: (crop) => recognise(ort, recS, crop, labels),
    /** Step 4: lines with their boxes, in reading order. */
    finish(boxes, texts) {
      const lines = [];
      boxes.forEach((b, i) => { const t = texts[i]; if (t && t.text.trim()) lines.push({ text: t.text.trim(), conf: t.conf, box: b.pts.map(p => [Math.round(p[0]), Math.round(p[1])]), vertical: t.vertical }); });
      const angle = pageAngle(boxes);
      return { lines: readingOrder(lines, angle), angle };
    },
    /** All four steps on one thread. Returns { lines: [{ text, conf, box: [[x,y]x4] }], angle, ms: { detect, read } } */
    async read(img, { onProgress } = {}) {
      const t0 = now();
      const boxes = await api.find(img);
      const t1 = now(), texts = [];
      for (let i = 0; i < boxes.length; i++) {
        const crop = api.cut(img, boxes[i]);
        texts.push({ ...(await api.readLine(crop)), vertical: crop.vertical });
        if (onProgress) onProgress(i + 1, boxes.length);
      }
      return { ...api.finish(boxes, texts), ms: { detect: Math.round(t1 - t0), read: Math.round(now() - t1) } };
    },
    release() { detS?.release?.(); recS.release?.(); },
  };
  return api;
}

/** Where the blank gaps between words are in a cut-out line (x positions of their middles). */
export function wordGaps(crop, gapShare = 0.12) {
  const { width: W, height: H, data } = crop;
  if (crop.vertical || W < H * 2) return [];
  // Darkness of each column, against the line's own background (its brightest tenth).
  const lum = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) lum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const sorted = Float32Array.from(lum).sort(), bg = sorted[Math.floor(sorted.length * 0.9)], dk = sorted[Math.floor(sorted.length * 0.05)];
  const cut = bg - Math.max(25, (bg - dk) * 0.35), gap = Math.max(4, Math.round(H * gapShare)), out = [];
  let seen = false, blank = 0;
  for (let x = 0; x < W; x++) {
    let on = false; for (let y = 0; y < H && !on; y++) if (lum[y * W + x] < cut) on = true;
    if (on) { if (seen && blank >= gap) out.push(x - blank / 2); seen = true; blank = 0; } else blank++;
  }
  return out;
}
/** A line read in one go with spaces put back at the gaps between words (the Hindi model writes no spaces).
    r is readLine's answer for the crop. */
export function spaced(r, crop) {
  const gaps = wordGaps(crop);
  if (!gaps.length || !r.pos || !r.pos.length) return r.text;
  const xs = r.pos.map(([, t]) => (t + 0.5) / r.T * crop.width), cuts = new Set();
  // Each gap goes to the nearest point between two letters (not before a vowel sign, which belongs to the letter before).
  for (const g of gaps) {
    let best = -1, bd = crop.height * 0.8;
    for (let i = 1; i < xs.length; i++) {
      const d = Math.abs((xs[i - 1] + xs[i]) / 2 - g);
      if (d < bd && !/^[\u093e-\u094d\u0901-\u0903\u093c]/.test(r.text.slice(r.pos[i - 1][0], r.pos[i][0]))) { bd = d; best = i; }
    }
    if (best > 0) cuts.add(best);
  }
  let out = '', from = 0;
  r.pos.forEach(([end], i) => { if (cuts.has(i)) out += ' '; out += r.text.slice(from, end); from = end; });
  return out.replace(/\s+/g, ' ').trim();
}
/** The Hindi model writes the vowel sign ि where it is drawn (before its consonant); Unicode puts it after. */
export function fixMatra(t) {
  return String(t).replace(/\u093f(\s?)((?:[\u0915-\u0939\u0958-\u095f]\u093c?\u094d)*[\u0915-\u0939\u0958-\u095f]\u093c?)/g, '$1$2\u093f');
}

const now = () => (globalThis.performance ? performance.now() : Date.now());

// ---- 1. Detection -------------------------------------------------------------------------------------------
async function detect(ort, sess, img) {
  const s = Math.min(1, DET_MAX / Math.max(img.width, img.height));
  const w = Math.max(32, Math.round(img.width * s / 32) * 32), h = Math.max(32, Math.round(img.height * s / 32) * 32);
  const small = resize(img, w, h);
  // PaddleOCR detection input: BGR, (x/255 - mean) / std.
  const mean = [0.406, 0.456, 0.485], std = [0.225, 0.224, 0.229], plane = w * h, x = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) x[c * plane + i] = (small.data[i * 4 + 2 - c] / 255 - mean[c]) / std[c];
  const out = await sess.run({ [sess.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, h, w]) });
  const prob = out[sess.outputNames[0]].data;
  const sx = img.width / w, sy = img.height / h;
  return components(prob, w, h).flatMap(px => {
    let sum = 0; for (const i of px) sum += prob[i];
    if (sum / px.length < BOX_THRESH) return [];
    const r = minAreaRect(hullOf(px, w));
    if (Math.min(r.w, r.h) < MIN_SIZE) return [];
    // Grow the box: the model marks a shrunken core of each text line.
    const d = (r.w * r.h * UNCLIP) / (2 * (r.w + r.h));
    const g = { ...r, w: r.w + 2 * d, h: r.h + 2 * d };
    if (Math.min(g.w, g.h) < MIN_SIZE + 2) return [];
    return [{ pts: corners(g).map(([px_, py]) => [clamp(px_ * sx, 0, img.width - 1), clamp(py * sy, 0, img.height - 1)]) }];
  });
}

// Groups of touching "text" pixels (8-neighbour flood fill).
function components(prob, w, h) {
  const seen = new Uint8Array(w * h), out = [], stack = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || prob[i] <= DET_THRESH) continue;
    const px = []; seen[i] = 1; stack.push(i);
    while (stack.length) {
      const p = stack.pop(); px.push(p);
      const x = p % w, y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (!seen[q] && prob[q] > DET_THRESH) { seen[q] = 1; stack.push(q); }
      }
    }
    if (px.length >= 6) out.push(px);
  }
  return out;
}

// Convex hull of a pixel group (pixel corners), monotone chain.
function hullOf(px, w) {
  const rows = new Map();
  for (const p of px) { const x = p % w, y = (p - x) / w, r = rows.get(y); if (!r) rows.set(y, [x, x]); else { if (x < r[0]) r[0] = x; if (x > r[1]) r[1] = x; } }
  const pts = [];
  for (const [y, [a, b]] of rows) pts.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]);
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}

// Smallest rotated rectangle around a convex hull: one side always lies on a hull edge.
export function minAreaRect(hull) {
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!len) continue;
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of hull) { const u = p[0] * ux + p[1] * uy, v = -p[0] * uy + p[1] * ux; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      best = { area, cx: cu * ux - cv * uy, cy: cu * uy + cv * ux, w: u1 - u0, h: v1 - v0, ux, uy };
    }
  }
  // Point the long side's direction to the right (angle between -90° and 90°), so w is along the text.
  let { cx, cy, w, h, ux, uy } = best;
  if (Math.abs(uy) > Math.abs(ux)) { [w, h] = [h, w]; [ux, uy] = [uy, -ux]; }
  if (ux < 0) { ux = -ux; uy = -uy; }
  return { cx, cy, w, h, ux, uy };
}

// Corners in order: top-left, top-right, bottom-right, bottom-left (along the rectangle's own axes).
function corners({ cx, cy, w, h, ux, uy }) {
  const vx = -uy, vy = ux, a = w / 2, b = h / 2;
  return [[cx - a * ux - b * vx, cy - a * uy - b * vy], [cx + a * ux - b * vx, cy + a * uy - b * vy],
          [cx + a * ux + b * vx, cy + a * uy + b * vy], [cx - a * ux + b * vx, cy - a * uy + b * vy]];
}

// ---- 2. Cut a box out, straightened, 48 px high -------------------------------------------------------------
function cropBox(img, pts, recH = REC_H) {
  const [tl, tr, br, bl] = pts;
  const bw = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), bh = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
  // A tall, narrow box is a column of vertical text: read it turned a quarter turn, top of the column first.
  const vertical = bh >= bw * 1.5;
  const [p0, p1, p3] = vertical ? [tr, br, tl] : [tl, tr, bl]; // new top-left, top-right, bottom-left
  const len = vertical ? bh : bw, thick = vertical ? bw : bh;
  const H = recH, W = Math.max(8, Math.min(3200, Math.round(len * H / Math.max(1, thick))));
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W, v = (y + 0.5) / H;
    const sx = p0[0] + u * (p1[0] - p0[0]) + v * (p3[0] - p0[0]), sy = p0[1] + u * (p1[1] - p0[1]) + v * (p3[1] - p0[1]);
    sample(img, sx, sy, out, (y * W + x) * 4);
  }
  return { data: out, width: W, height: H, vertical };
}

function sample(img, x, y, out, o) {
  x = clamp(x - 0.5, 0, img.width - 1); y = clamp(y - 0.5, 0, img.height - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, img.width - 1), y1 = Math.min(y0 + 1, img.height - 1);
  const fx = x - x0, fy = y - y0, d = img.data, w = img.width;
  for (let c = 0; c < 3; c++) {
    const a = d[(y0 * w + x0) * 4 + c], b = d[(y0 * w + x1) * 4 + c], e = d[(y1 * w + x0) * 4 + c], f = d[(y1 * w + x1) * 4 + c];
    out[o + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (e * (1 - fx) + f * fx) * fy;
  }
  out[o + 3] = 255;
}

// Area-average shrink (or bilinear grow) to an exact size.
export function resize(img, W, H) {
  const out = new Uint8ClampedArray(W * H * 4), rx = img.width / W, ry = img.height / H;
  if (rx <= 1 && ry <= 1) { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sample(img, (x + 0.5) * rx, (y + 0.5) * ry, out, (y * W + x) * 4); return { data: out, width: W, height: H }; }
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor(y * ry), y1 = Math.max(y0 + 1, Math.floor((y + 1) * ry));
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * rx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * rx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < img.height; yy++) for (let xx = x0; xx < x1 && xx < img.width; xx++) { const i = (yy * img.width + xx) * 4; r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++; }
      const o = (y * W + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { data: out, width: W, height: H };
}

// ---- 3. Recognition -----------------------------------------------------------------------------------------
async function recognise(ort, sess, crop, labels) {
  const { width: W, height: H, data } = crop, plane = W * H, x = new Float32Array(3 * plane);
  // PaddleOCR recognition input: BGR, (x/255 - 0.5) / 0.5.
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) x[c * plane + i] = data[i * 4 + 2 - c] / 127.5 - 1;
  const out = (await sess.run({ [sess.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, H, W]) }))[sess.outputNames[0]];
  const [, T, C] = out.dims, p = out.data;
  let text = '', confSum = 0, n = 0, prev = 0;
  const pos = []; // [end of this piece in text, time step]: where each piece of text sits along the line
  for (let t = 0; t < T; t++) {
    let best = 0, bp = -Infinity;
    for (let c = 0; c < C; c++) { const v = p[t * C + c]; if (v > bp) { bp = v; best = c; } }
    if (best !== 0 && best !== prev) { const l = labels[best] ?? ''; text += l; if (l) pos.push([text.length, t]); confSum += bp; n++; }
    prev = best;
  }
  return { text, conf: n ? confSum / n : 0, pos, T };
}

// ---- 4. Reading order ---------------------------------------------------------------------------------------
// Typical slope of the text lines, in degrees (positive = lines run downhill to the right).
function pageAngle(boxes) {
  const a = boxes.map(b => { const [tl, tr] = b.pts, w = tr[0] - tl[0]; return { deg: Math.atan2(tr[1] - tl[1], w) * 180 / Math.PI, w }; })
    .filter(x => x.w > 20).sort((p, q) => p.deg - q.deg);
  if (!a.length) return 0;
  return Math.round(a[a.length >> 1].deg * 10) / 10;
}

// Sort into rows (measured across the page's slope), then left to right. Pieces on one row share a row number.
export function readingOrder(lines, angle = 0) {
  if (!lines.length) return lines;
  // Mostly vertical columns: traditional layout, read right to left, each column top to bottom.
  if (lines.filter(l => l.vertical).length * 2 > lines.length) {
    const cx = (l) => l.box.reduce((a, p) => a + p[0], 0) / 4, cy = (l) => Math.min(...l.box.map(p => p[1]));
    return [...lines].sort((a, b) => cx(b) - cx(a) || cy(a) - cy(b)).map((l, row) => ({ ...l, row }));
  }
  const r = -angle * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
  const items = lines.map(l => {
    const pts = l.box.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]);
    const ys = pts.map(p => p[1]), xs = pts.map(p => p[0]);
    return { ...l, top: Math.min(...ys), bot: Math.max(...ys), left: Math.min(...xs) };
  });
  const hs = items.map(i => i.bot - i.top).sort((a, b) => a - b), mid = hs[hs.length >> 1];
  items.sort((a, b) => (a.top + a.bot) / 2 - (b.top + b.bot) / 2);
  const rows = [];
  for (const it of items) {
    const c = (it.top + it.bot) / 2, row = rows.find(rw => Math.abs(rw.c - c) < mid * 0.5);
    if (row) row.items.push(it); else rows.push({ c, items: [it] });
  }
  return rows.flatMap((rw, row) => rw.items.sort((a, b) => a.left - b.left).map(({ top, bot, left, ...l }) => ({ ...l, row })));
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
