// board.js: the wet paint on the mixing board. A grid where every square holds an amount of each
// paint. Stirring only ever moves and swaps paint, never makes or loses any, so a mix stirred all
// the way through is exactly the color its drops make.
;(function (root) {
  'use strict'
  var C = typeof module !== 'undefined' && module.exports ? require('./color.js') : root.Color
  var N = C.PAINTS.length, W = 240, H = 160, DROP = 19, KNIFE = 17

  function Board() {
    this.cells = new Float32Array(W * H * N)
    this.amounts = new Float64Array(N) // drops of each paint on the board
    this.next = new Float32Array((KNIFE * 2 + 10) * (KNIFE * 2 + 10) * N)
    this.dirty = null
    this.touch(0, 0, W - 1, H - 1)
  }
  var B = Board.prototype
  B.touch = function (x0, y0, x1, y1) {
    var d = this.dirty
    x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); x1 = Math.min(W - 1, x1 + 2); y1 = Math.min(H - 1, y1 + 2)
    this.dirty = d ? [Math.min(d[0], x0), Math.min(d[1], y0), Math.max(d[2], x1), Math.max(d[3], y1)] : [x0, y0, x1, y1]
  }
  B.total = function () { var t = 0; for (var i = 0; i < N; i++) t += this.amounts[i]; return t }
  B.snapshot = function () { return { cells: this.cells.slice(), amounts: this.amounts.slice() } }
  B.restore = function (s) { this.cells.set(s.cells); this.amounts.set(s.amounts); this.touch(0, 0, W - 1, H - 1) }
  B.clear = function () { this.cells.fill(0); this.amounts.fill(0); this.touch(0, 0, W - 1, H - 1) }

  /** Lay a round blob holding these amounts in all. */
  B.blob = function (cx, cy, radius, amounts) {
    var x, y, i, sum = 0, list = []
    for (y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(H - 1, cy + radius); y++) {
      for (x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(W - 1, cx + radius); x++) {
        var a = Math.atan2(y - cy, x - cx), edge = radius * (0.95 + 0.05 * Math.sin(a * 3 + cx))
        var t = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)) / edge
        if (t >= 1) continue
        var h = Math.min(1, (1 - t) * radius / 3.5) // a soft edge a few squares wide
        list.push((y * W + x) * N, h); sum += h
      }
    }
    for (i = 0; i < list.length; i += 2) for (x = 0; x < N; x++) if (amounts[x]) this.cells[list[i] + x] += amounts[x] * UNIT * list[i + 1] / sum
    this.touch(Math.floor(cx - radius), Math.floor(cy - radius), Math.ceil(cx + radius), Math.ceil(cy + radius))
  }
  var UNIT = Math.PI * DROP * DROP * 0.85 // how much paint one drop is, spread over its squares
  /** One drop of a paint, each a little further out from the middle than the last. */
  B.drop = function (paint, nth) {
    var r = 18 * Math.sqrt(nth), a = nth * 2.39996 + 0.6
    this.blob(W / 2 + r * Math.cos(a) * 1.25, H / 2 + r * Math.sin(a) * 0.85, DROP, C.only(paint))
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
    this.blob(W / 2, H / 2, Math.min(70, Math.max(8, DROP * Math.sqrt(this.total()) * 1.05)), this.amounts)
    this.touch(0, 0, W - 1, H - 1)
  }

  /** Drag the knife from one place to another. */
  B.stir = function (x0, y0, x1, y1) {
    var far = Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)), n = Math.min(60, Math.ceil(far / 3))
    for (var i = 0; i < n; i++) this.push(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, (x1 - x0) / n, (y1 - y0) / n)
  }
  B.push = function (cx, cy, dx, dy) {
    var bx = Math.floor(cx) - KNIFE - 4, by = Math.floor(cy) - KNIFE - 4, S = KNIFE * 2 + 10
    var cells = this.cells, next = this.next, x, y, i, p, w, to, moved = false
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
        var here = ((y - by) * S + x - bx) * N, f = w * 0.8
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
    this.touch(0, 0, W - 1, H - 1)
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

  /** Paint what changed into an ImageData the size of the grid. Returns the changed box, or null. */
  B.draw = function (img) {
    var d = this.dirty, px = img.data, c = this.cells, rgb = [0, 0, 0], self = this
    if (!d) return null
    this.dirty = null
    function thick(x, y) {
      if (x < 0 || y < 0 || x >= W || y >= H) return 0
      var i = (y * W + x) * N, m = 0
      for (var p = 0; p < N; p++) m += c[i + p]
      return m > 1.6 ? 1.6 : m
    }
    for (var y = d[1]; y <= d[3]; y++) for (var x = d[0]; x <= d[2]; x++) {
      var o = (y * W + x) * 4, m = thick(x, y)
      if (m < 0.16) { px[o + 3] = 0; continue }
      C.mixInto(rgb, c, (y * W + x) * N)
      // Wet shine: a lit edge up and to the left, a shaded one down and to the right.
      var slope = (thick(x + 1, y) - thick(x - 1, y)) + (thick(x, y + 1) - thick(x, y - 1))
      var s = slope > 0 ? Math.min(0.3, slope * 0.22) : Math.max(-0.26, slope * 0.2)
      for (var k = 0; k < 3; k++) px[o + k] = s > 0 ? rgb[k] + (255 - rgb[k]) * s : rgb[k] * (1 + s)
      var t = Math.min(1, (m - 0.16) / 0.2)
      px[o + 3] = 255 * t * t * (3 - 2 * t)
    }
    return d
  }
  Board.W = W; Board.H = H; Board.N = N; Board.UNIT = UNIT
  if (typeof module !== 'undefined' && module.exports) module.exports = Board
  else root.Board = Board
})(this)
