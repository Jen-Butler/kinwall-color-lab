// board.js: the wet paint on the mixing board. A grid where every square holds an amount of each
// paint. Stirring only ever moves and swaps paint, never makes or loses any, so a mix stirred all
// the way through is exactly the color its drops make.
;(function (root) {
  'use strict'
  var C = typeof module !== 'undefined' && module.exports ? require('./color.js') : root.Color
  var N = C.PAINTS.length, DROP = 19, KNIFE = 17

  /** w and h: how many squares. About 38,000 in all keeps stirring quick on a small computer. */
  function Board(w, h) {
    var W = this.w = w || 240, H = this.h = h || 160
    this.tint = new Uint8Array(W * H * 4) // what to paint: color times cover, cover
    this.bump = new Uint8Array(W * H * 4) // slope across, slope down, thickness
    this.cells = new Float32Array(W * H * N)
    this.amounts = new Float64Array(N) // drops of each paint on the board
    this.next = new Float32Array((KNIFE * 2 + 10) * (KNIFE * 2 + 10) * N)
    this.dirty = null
    this.touch(0, 0, this.w, this.h)
  }
  var B = Board.prototype
  B.touch = function (x0, y0, x1, y1) {
    var d = this.dirty, W = this.w, H = this.h
    x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); x1 = Math.min(W - 1, x1 + 2); y1 = Math.min(H - 1, y1 + 2)
    this.dirty = d ? [Math.min(d[0], x0), Math.min(d[1], y0), Math.max(d[2], x1), Math.max(d[3], y1)] : [x0, y0, x1, y1]
  }
  B.total = function () { var t = 0; for (var i = 0; i < N; i++) t += this.amounts[i]; return t }
  B.snapshot = function () { return { cells: this.cells.slice(), amounts: this.amounts.slice() } }
  B.restore = function (s) { this.cells.set(s.cells); this.amounts.set(s.amounts); this.touch(0, 0, this.w, this.h) }
  B.clear = function () { this.cells.fill(0); this.amounts.fill(0); this.touch(0, 0, this.w, this.h) }

  /** Lay a round blob holding these amounts in all. swirl: with the curl a squeezed-out drop has. */
  B.blob = function (cx, cy, radius, amounts, swirl) {
    var W = this.w, H = this.h, x, y, i, sum = 0, list = []
    for (y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(H - 1, cy + radius); y++) {
      for (x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(W - 1, cx + radius); x++) {
        var a = Math.atan2(y - cy, x - cx), edge = radius * (0.96 + 0.025 * Math.sin(a * 2 + cx) + 0.015 * Math.sin(a * 5 + cy))
        var t = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)) / edge
        if (t >= 1) continue
        var e = 1 - Math.min(1, (1 - t) * radius / 8), h = Math.sqrt(1 - e * e) // rounded over at the edge
        if (swirl) h *= 1 + 0.5 * Math.cos(t * 9 - a) * Math.min(1, t * 5) * (1 - t)
        list.push((y * W + x) * N, h); sum += h
      }
    }
    for (i = 0; i < list.length; i += 2) for (x = 0; x < N; x++) if (amounts[x]) this.cells[list[i] + x] += amounts[x] * UNIT * list[i + 1] / sum
    this.touch(Math.floor(cx - radius), Math.floor(cy - radius), Math.ceil(cx + radius), Math.ceil(cy + radius))
  }
  var UNIT = Math.PI * DROP * DROP * 0.85 // how much paint one drop is, spread over its squares
  /** Shove the paint already there outward to make room for a drop, the way marbling ink spreads. */
  B.shove = function (cx, cy, radius) {
    var W = this.w, H = this.h, old = this.cells, now = new Float32Array(old.length), had = new Float64Array(N), has = new Float64Array(N), x, y, i, p
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      i = (y * W + x) * N
      for (p = 0; p < N; p++) had[p] += old[i + p]
      var dx = x - cx, dy = y - cy, d = dx * dx + dy * dy
      if (d <= radius * radius) continue
      var k = Math.sqrt(1 - radius * radius / d), fx = cx + dx * k, fy = cy + dy * k // where this square's paint was
      if (fx < 0 || fy < 0 || fx > W - 1 || fy > H - 1) continue
      var ix = Math.min(W - 2, Math.floor(fx)), iy = Math.min(H - 2, Math.floor(fy)), j = (iy * W + ix) * N, down = W * N
      fx -= ix; fy -= iy
      for (p = 0; p < N; p++) has[p] += now[i + p] = (old[j + p] * (1 - fx) + old[j + N + p] * fx) * (1 - fy) + (old[j + down + p] * (1 - fx) + old[j + down + N + p] * fx) * fy
    }
    for (p = 0; p < N; p++) if (had[p] && !has[p]) return // nowhere to go: leave it be
    for (p = 0; p < N; p++) has[p] = has[p] ? had[p] / has[p] : 0 // none gained or lost
    for (i = 0; i < old.length; i += N) for (p = 0; p < N; p++) old[i + p] = now[i + p] * has[p]
    this.touch(0, 0, this.w, this.h)
  }
  /** One drop of a paint, each a little further out from the middle than the last. */
  B.drop = function (paint, nth) {
    var r = 19 * Math.sqrt(nth), a = nth * 2.39996 + 0.6, wide = Math.sqrt(this.w / this.h)
    this.dropAt(paint, this.w / 2 + r * Math.cos(a) * wide, this.h / 2 + r * Math.sin(a) / wide)
  }
  B.dropAt = function (paint, x, y) {
    if (this.total()) this.shove(x, y, DROP * 0.93)
    this.blob(x, y, DROP, C.only(paint), true)
    this.amounts[paint]++
  }
  /** Scrape half away and gather what's left into one puddle. */
  B.half = function () {
    for (var i = 0; i < N; i++) this.amounts[i] /= 2
    this.cells.fill(0)
    this.gather()
  }
  B.gather = function () {
    this.cells.fill(0)
    this.blob(this.w / 2, this.h / 2, Math.min(70, Math.max(8, DROP * Math.sqrt(this.total()) * 1.05)), this.amounts)
    this.touch(0, 0, this.w, this.h)
  }

  /** Drag the knife from one place to another. */
  B.stir = function (x0, y0, x1, y1) {
    var far = Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)), n = Math.min(60, Math.ceil(far / 3))
    for (var i = 0; i < n; i++) this.push(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, (x1 - x0) / n, (y1 - y0) / n)
  }
  B.push = function (cx, cy, dx, dy) {
    var bx = Math.floor(cx) - KNIFE - 4, by = Math.floor(cy) - KNIFE - 4, S = KNIFE * 2 + 10
    var W = this.w, H = this.h, cells = this.cells, next = this.next, x, y, i, p, w, to, moved = false, len = Math.sqrt(dx * dx + dy * dy) || 1
    var pool = new Float64Array(N), poolAll = 0
    next.fill(0)
    // Carry: each square under the knife hands part of its paint on, the way the knife is going.
    for (y = by; y < by + S; y++) {
      if (y < 0 || y >= H) continue
      for (x = bx; x < bx + S; x++) {
        if (x < 0 || x >= W) continue
        i = (y * W + x) * N
        var t = ((x - cx) * (x - cx) + (y - cy) * (y - cy)) / (KNIFE * KNIFE)
        w = t < 1 ? 1 - t : 0
        var tx = Math.max(0, Math.min(W - 1.001, x + dx * 1.15)), ty = Math.max(0, Math.min(H - 1.001, y + dy * 1.15))
        var ix = Math.floor(tx), iy = Math.floor(ty), fx = tx - ix, fy = ty - iy
        to = ((iy - by) * S + ix - bx) * N
        var here = ((y - by) * S + x - bx) * N, f = w * (0.74 + 0.08 * Math.cos(((x - cx) * dy - (y - cy) * dx) / len * 0.8)) // the blade leaves fine ridges
        for (p = 0; p < N; p++) {
          var v = cells[i + p]
          if (!v) continue
          moved = true
          var go = v * f
          next[here + p] += v - go
          if (!go) continue
          next[to + p] += go * (1 - fx) * (1 - fy); next[to + N + p] += go * fx * (1 - fy)
          next[to + S * N + p] += go * (1 - fx) * fy; next[to + (S + 1) * N + p] += go * fx * fy
        }
      }
    }
    if (!moved) return
    // Blend: squares under the knife swap a share of what they hold.
    var kx, ky
    for (var pass = 0; pass < 2; pass++) {
      for (ky = 0; ky < S; ky++) for (kx = 0; kx < S; kx++) {
        x = kx + bx; y = ky + by
        if (x < 0 || y < 0 || x >= W || y >= H) continue
        var tt = ((x - cx) * (x - cx) + (y - cy) * (y - cy)) / (KNIFE * KNIFE), share = tt < 1 ? (1 - tt) * 0.13 : 0
        var at = (ky * S + kx) * N, m = 0
        if (!pass) {
          if (share) for (p = 0; p < N; p++) { pool[p] += next[at + p] * share; poolAll += next[at + p] * share }
        } else {
          i = (y * W + x) * N
          if (share && poolAll) for (p = 0; p < N; p++) m += next[at + p]
          for (p = 0; p < N; p++) cells[i + p] = next[at + p] + (m ? share * (m * pool[p] / poolAll - next[at + p]) : 0)
        }
      }
    }
    this.touch(bx, by, bx + S, by + S)
  }
  /** Let every square drift toward the finished mix (share 1: all the way). */
  B.settle = function (share) {
    var total = this.total(), c = this.cells, a = this.amounts, p, m
    if (!total) return
    for (var i = 0; i < c.length; i += N) {
      m = 0
      for (p = 0; p < N; p++) m += c[i + p]
      if (m) for (p = 0; p < N; p++) c[i + p] += share * (m * a[p] / total - c[i + p])
    }
    this.touch(0, 0, this.w, this.h)
  }
  /** 0: nothing mixed yet. 1: the same all the way through. */
  B.evenness = function () {
    var total = this.total(), c = this.cells, a = this.amounts, off = 0, all = 0, start = 0, p, m
    if (!total) return 0
    for (p = 0; p < N; p++) start += 2 * a[p] / total * (1 - a[p] / total)
    if (start < 1e-9) return 1 // one paint
    for (var i = 0; i < c.length; i += N) {
      m = 0
      for (p = 0; p < N; p++) m += c[i + p]
      if (!m) continue
      all += m
      for (p = 0; p < N; p++) off += Math.abs(c[i + p] - m * a[p] / total)
    }
    return Math.max(0, 1 - off / all / start)
  }

  /** Bring tint and bump up to date with the paint. paint.js turns them into a picture. true: something changed. */
  B.field = function () {
    var d = this.dirty, W = this.w, H = this.h, c = this.cells, tint = this.tint, bump = this.bump, rgb = [0, 0, 0]
    if (!d) return false
    this.dirty = null
    var tall = this.tall = this.tall || new Float32Array(W * H), x, y, i, p, m, o
    for (y = d[1]; y <= d[3]; y++) for (x = d[0]; x <= d[2]; x++) {
      i = y * W + x; o = i * 4; m = 0
      for (p = 0; p < N; p++) m += c[i * N + p]
      tall[i] = 1 - Math.exp(-1.6 * m) // thick paint levels off, so edges look round and the middle flat
      bump[o + 2] = Math.min(255, m * 160)
      if (m < 0.01) { tint[o] = tint[o + 1] = tint[o + 2] = tint[o + 3] = 0; continue }
      C.mixInto(rgb, c, i * N)
      var cover = Math.min(1, m * 4)
      tint[o] = rgb[0] * cover; tint[o + 1] = rgb[1] * cover; tint[o + 2] = rgb[2] * cover; tint[o + 3] = 255 * cover
    }
    for (y = d[1]; y <= d[3]; y++) for (x = d[0]; x <= d[2]; x++) {
      i = y * W + x; o = i * 4
      bump[o] = slope(tall[x ? i - 1 : i], tall[x < W - 1 ? i + 1 : i]); bump[o + 1] = slope(tall[y ? i - W : i], tall[y < H - 1 ? i + W : i])
    }
    return true
  }
  function slope(a, b) { return 128 + Math.round(127 * Math.max(-1, Math.min(1, (b - a) * 1.2))) }
  Board.N = N; Board.UNIT = UNIT
  if (typeof module !== 'undefined' && module.exports) module.exports = Board
  else root.Board = Board
})(this)
