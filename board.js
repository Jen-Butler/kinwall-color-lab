// board.js: the wet paint on the mixing board. A grid where every square holds an amount of each
// paint. Stirring only ever moves and swaps paint, never makes or loses any, so a mix stirred all
// the way through is exactly the color its drops make.
;(function (root) {
  'use strict'
  var C = typeof module !== 'undefined' && module.exports ? require('./color.js') : root.Color
  var N = C.PAINTS.length, DROP = 19, KNIFE = 20
  var HOLD = 0.94, BLEND = 0.009, PILE = 1.05 // how firmly the blade grips the paint, how fast it blends, how high it piles

  /** w and h: how many squares. About 38,000 in all keeps stirring quick on a small computer. */
  function Board(w, h) {
    var W = this.w = w || 240, H = this.h = h || 160
    this.tint = new Float32Array(W * H * 4) // what to paint, 0 to 1: color times cover, cover
    this.bump = new Float32Array(W * H * 4) // slope across, slope down, thickness, how much paint is around
    this.thick = new Float32Array(W * H); this.soft = new Float32Array(W * H); this.spare = new Float32Array(W * H)
    this.cells = new Float32Array(W * H * N)
    this.amounts = new Float64Array(N) // drops of each paint on the board
    this.next = new Float32Array((KNIFE * 2 + 6) * (KNIFE * 2 + 6) * N)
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
  /** How many different paints are on the board. */
  B.kinds = function () { var n = 0; for (var i = 0; i < N; i++) if (this.amounts[i] > 0) n++; return n }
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
    var far = Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)), n = Math.min(60, Math.ceil(far / 4))
    for (var i = 0; i < n; i++) this.push(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, (x1 - x0) / n, (y1 - y0) / n)
  }
  /** One small step of the blade. The paint under it is dragged along in one piece, like something thick
      and sticky: it bunches up ahead, stretches out behind, and slips off the sides a little at a time.
      Paints stay streaks of their own color for a while, and only blend slowly where they're worked. */
  B.push = function (cx, cy, dx, dy) {
    var W = this.w, H = this.h, cells = this.cells, next = this.next, S = KNIFE * 2 + 6, bx = Math.floor(cx) - KNIFE - 2, by = Math.floor(cy) - KNIFE - 2
    var had = new Float64Array(N), has = new Float64Array(N), pool = new Float64Array(N), poolAll = 0, x, y, i, j, p, m, at, any = false
    next.fill(0)
    for (y = Math.max(0, by); y < Math.min(H, by + S); y++) for (x = Math.max(0, bx); x < Math.min(W, bx + S); x++) {
      var rx = x - cx, ry = y - cy, t = (rx * rx + ry * ry) / (KNIFE * KNIFE)
      if (t >= 1) continue
      i = (y * W + x) * N; at = ((y - by) * S + x - bx) * N
      var grip = HOLD * (1 - t) * (1 - t), fx = x - dx * grip, fy = y - dy * grip // where this square's paint comes from
      // How much it's squeezed (ahead of the blade) or stretched (behind it).
      var squeeze = 1 + 4 * HOLD * (1 - t) * (dx * rx + dy * ry) / (KNIFE * KNIFE)
      for (p = 0; p < N; p++) had[p] += cells[i + p]
      if (fx < 0 || fy < 0 || fx > W - 1 || fy > H - 1) continue
      var ix = Math.min(W - 2, Math.floor(fx)), iy = Math.min(H - 2, Math.floor(fy)), down = W * N
      j = (iy * W + ix) * N; fx -= ix; fy -= iy
      for (p = 0; p < N; p++) {
        m = ((cells[j + p] * (1 - fx) + cells[j + N + p] * fx) * (1 - fy) + (cells[j + down + p] * (1 - fx) + cells[j + down + N + p] * fx) * fy) * squeeze
        if (!m) continue
        any = true; next[at + p] = m; has[p] += m; pool[p] += m * (1 - t); poolAll += m * (1 - t)
      }
    }
    if (!any) return
    for (p = 0; p < N; p++) { if (had[p] && !has[p]) return; has[p] = has[p] ? had[p] / has[p] : 0 } // none gained or lost
    // Blend: squares under the blade swap a small share of what they hold.
    var gave = new Float64Array(N), took = 0
    for (y = Math.max(0, by); y < Math.min(H, by + S); y++) for (x = Math.max(0, bx); x < Math.min(W, bx + S); x++) {
      t = ((x - cx) * (x - cx) + (y - cy) * (y - cy)) / (KNIFE * KNIFE)
      if (t >= 1) continue
      i = (y * W + x) * N; at = ((y - by) * S + x - bx) * N; m = 0
      for (p = 0; p < N; p++) m += cells[i + p] = next[at + p] * has[p]
      var share = BLEND * (1 - t)
      took += m * share
      for (p = 0; p < N; p++) { gave[p] += cells[i + p] * share; cells[i + p] *= 1 - share }
      next[at] = m * share // how much this square is owed back
    }
    if (took) for (y = Math.max(0, by); y < Math.min(H, by + S); y++) for (x = Math.max(0, bx); x < Math.min(W, bx + S); x++) {
      t = ((x - cx) * (x - cx) + (y - cy) * (y - cy)) / (KNIFE * KNIFE)
      if (t >= 1) continue
      i = (y * W + x) * N; m = next[((y - by) * S + x - bx) * N] / took
      if (m) for (p = 0; p < N; p++) cells[i + p] += gave[p] * m
    }
    for (var pass = 0; pass < 4; pass++) this.slump(Math.max(0, bx), Math.max(0, by), Math.min(W - 2, bx + S), Math.min(H - 2, by + S))
    this.touch(bx, by, bx + S, by + S)
  }
  /** Paint piled too high slides down onto the squares beside it. */
  B.slump = function (x0, y0, x1, y1) {
    var c = this.cells, down = this.w * N, p
    for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) {
      var i = (y * this.w + x) * N, a = 0, b = 0, d = 0
      for (p = 0; p < N; p++) { a += c[i + p]; b += c[i + N + p]; d += c[i + down + p] }
      slide(c, i, i + N, a, b); slide(c, i, i + down, a, d)
    }
  }
  function slide(c, i, j, a, b) {
    var over = Math.max(0, a - PILE) - Math.max(0, b - PILE)
    if (!over) return
    if (over < 0) { var k = i; i = j; j = k; a = b; over = -over }
    var f = 0.24 * over / a
    for (var p = 0; p < N; p++) { var go = c[i + p] * f; c[i + p] -= go; c[j + p] += go }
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

  /** The color of the paint here, or null where the board is bare. */
  B.colorAt = function (x, y) {
    var i = (Math.max(0, Math.min(this.h - 1, Math.round(y))) * this.w + Math.max(0, Math.min(this.w - 1, Math.round(x)))) * N, m = 0
    for (var p = 0; p < N; p++) m += this.cells[i + p]
    return m > 0.05 ? C.mixInto([0, 0, 0], this.cells, i) : null
  }

  /** Average each square with those within r of it, inside a box, using spare to work in. */
  B.blur = function (from, to, r, x0, y0, x1, y1) {
    var W = this.w, mid = this.spare, n = 2 * r + 1, x, y, k, sum
    for (y = y0; y <= y1; y++) {
      sum = 0
      for (k = -r; k <= r; k++) sum += from[y * W + Math.max(x0, Math.min(x1, x0 + k))]
      for (x = x0; x <= x1; x++) { mid[y * W + x] = sum / n; sum += from[y * W + Math.min(x1, x + r + 1)] - from[y * W + Math.max(x0, x - r)] }
    }
    for (x = x0; x <= x1; x++) {
      sum = 0
      for (k = -r; k <= r; k++) sum += mid[Math.max(y0, Math.min(y1, y0 + k)) * W + x]
      for (y = y0; y <= y1; y++) { to[y * W + x] = sum / n; sum += mid[Math.min(y1, y + r + 1) * W + x] - mid[Math.max(y0, y - r) * W + x] }
    }
  }
  /** Paint holds together: thin smears draw back into the thicker paint beside them, so it stays in
      rounded ribbons with clean edges and never fades into a film. One small step; call it every frame. */
  B.relax = function () {
    var W = this.w, H = this.h, c = this.cells, thick = this.thick, soft = this.soft, x0 = W, y0 = H, x1 = -1, y1 = -1, x, y, i, k, p, m
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      i = y * W + x; m = 0
      for (p = 0; p < N; p++) m += c[i * N + p]
      thick[i] = m
      if (m > 1e-4) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    }
    if (x1 < 0) return
    x0 = Math.max(0, x0 - 3); y0 = Math.max(0, y0 - 3); x1 = Math.min(W - 1, x1 + 3); y1 = Math.min(H - 1, y1 + 3)
    this.blur(thick, soft, 2, x0, y0, x1, y1); this.blur(soft, soft, 2, x0, y0, x1, y1)
    for (y = y0; y <= y1; y++) for (x = x0; x <= x1; x++) {
      i = y * W + x
      for (k = 0; k < 2; k++) {
        if (k ? y === y1 : x === x1) continue
        var j = k ? i + W : i + 1, a = thick[i], b = thick[j]
        if (a < 1e-5 && b < 1e-5) continue
        var pull = soft[j] - soft[i], from = pull > 0 ? i : j, to = pull > 0 ? j : i, room = 1 - thick[to] / PILE
        // Toward the thicker side while there's room there, and always a little toward level.
        var go = (room > 0 ? PULL * Math.abs(pull) * room * thick[from] : 0) * (pull > 0 ? 1 : -1) + LEVEL * (Math.max(0, a - 0.5) - Math.max(0, b - 0.5))
        if (go > 0) { if (a > 1e-6) this.pour(i * N, j * N, Math.min(0.2, go / a)) } else if (b > 1e-6) this.pour(j * N, i * N, Math.min(0.2, -go / b))
      }
    }
    this.touch(x0, y0, x1, y1)
  }
  B.pour = function (i, j, share) {
    var c = this.cells
    for (var p = 0; p < N; p++) { var go = c[i + p] * share; c[i + p] -= go; c[j + p] += go }
  }
  var PULL = 1.1, LEVEL = 0.05

  /** Bring tint and bump up to date with the paint. paint.js turns them into a picture. true: something changed. */
  B.field = function () {
    var d = this.dirty, W = this.w, H = this.h, c = this.cells, tint = this.tint, bump = this.bump, tall = this.thick, dome = this.soft, rgb = [0, 0, 0]
    if (!d) return false
    this.dirty = null
    var x0 = Math.max(0, d[0] - 12), y0 = Math.max(0, d[1] - 12), x1 = Math.min(W - 1, d[2] + 12), y1 = Math.min(H - 1, d[3] + 12), x, y, i, p, m, o
    var a0 = Math.max(0, x0 - 12), b0 = Math.max(0, y0 - 12), a1 = Math.min(W - 1, x1 + 12), b1 = Math.min(H - 1, y1 + 12)
    for (y = b0; y <= b1; y++) for (x = a0; x <= a1; x++) {
      i = y * W + x; m = 0
      for (p = 0; p < N; p++) m += c[i * N + p]
      bump[i * 4 + 2] = m
      tall[i] = m <= EDGE ? 0 : Math.min(1, (m - EDGE) * 2.5)
    }
    // The body of the paint swells up from its edges, with the marks of the blade on top.
    this.blur(tall, dome, 4, a0, b0, a1, b1); this.blur(dome, dome, 3, a0, b0, a1, b1)
    for (y = b0; y <= b1; y++) for (x = a0; x <= a1; x++) {
      i = y * W + x; m = Math.max(0, bump[i * 4 + 2] - EDGE)
      tall[i] = dome[i] * 2.6 + (1 - Math.exp(-1.6 * m)) * 1.1
    }
    for (y = y0; y <= y1; y++) for (x = x0; x <= x1; x++) {
      i = y * W + x; o = i * 4; m = bump[o + 2]
      bump[o + 3] = dome[i]
      bump[o] = (tall[x < W - 1 ? i + 1 : i] - tall[x ? i - 1 : i]) / 2; bump[o + 1] = (tall[y < H - 1 ? i + W : i] - tall[y ? i - W : i]) / 2
      if (m < 0.002) { tint[o] = tint[o + 1] = tint[o + 2] = tint[o + 3] = 0; continue }
      C.mixInto(rgb, c, i * N)
      var cover = Math.min(1, m * 5)
      tint[o] = rgb[0] / 255 * cover; tint[o + 1] = rgb[1] / 255 * cover; tint[o + 2] = rgb[2] / 255 * cover; tint[o + 3] = cover
    }
    return true
  }
  var EDGE = 0.2 // paint thinner than this doesn't show (the same number is in paint.js)
  Board.N = N; Board.UNIT = UNIT
  if (typeof module !== 'undefined' && module.exports) module.exports = Board
  else root.Board = Board
})(this)
