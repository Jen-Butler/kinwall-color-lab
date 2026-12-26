// color.js: the paints, how they mix, the score and the colors to match. No page here, so it can be tested
// (node --test test/logic.test.js).
//
// Paints don't mix like light: yellow and blue make green because each paint soaks up part of the
// light. So each paint is a curve of how much light it reflects from violet to red, and a mix is
// worked out from the light each one soaks up and scatters (the Kubelka-Munk rule), then turned
// into a screen color.
;(function (root) {
  'use strict'
  var BANDS = 16 // 400 to 700 nm, every 20 nm
  var DAYLIGHT = [82.75, 93.43, 104.86, 117.81, 115.92, 109.35, 104.79, 104.41, 100, 95.79, 90.01, 87.7, 83.7, 80.21, 78.28, 71.61]
  function step(x, at, w) { return 1 / (1 + Math.exp(-(x - at) / w)) }
  function bump(x, at, w) { return Math.exp(-(x - at) * (x - at) / (2 * w * w)) }

  // strength: how strongly one drop pulls on a mix, set so one drop of each feels like an even share.
  var PAINTS = [
    { id: 'yellow', name: 'Yellow', strength: 1, r: function (x) { return 0.05 + 0.87 * step(x, 503, 9) } },
    { id: 'red', name: 'Red', strength: 0.5, r: function (x) { return 0.035 + 0.03 * bump(x, 440, 30) + 0.84 * step(x, 597, 8) } },
    { id: 'blue', name: 'Blue', strength: 0.5, r: function (x) { return 0.03 + 0.62 * bump(x, 455, 38) + 0.12 * step(x, 640, 14) } },
    { id: 'white', name: 'White', strength: 1.8, r: function () { return 0.94 } },
    { id: 'black', name: 'Black', strength: 0.3, r: function () { return 0.03 } },
    { id: 'pink', name: 'Hot pink', strength: 0.55, r: function (x) { return 0.05 + 0.5 * bump(x, 430, 38) + 0.85 * step(x, 603, 11) } },
    { id: 'teal', name: 'Turquoise', strength: 0.6, r: function (x) { return 0.04 + 0.68 * bump(x, 492, 40) } },
    { id: 'ochre', name: 'Ochre', strength: 0.8, r: function (x) { return 0.05 + 0.27 * step(x, 525, 14) + 0.36 * step(x, 583, 14) } },
    { id: 'violet', name: 'Violet', strength: 0.5, r: function (x) { return 0.03 + 0.55 * bump(x, 430, 30) + 0.22 * step(x, 640, 14) } },
  ]
  var N = PAINTS.length // add new paints at the end: saved colors keep their amounts in this order
  var SHELF = [0, 7, 1, 5, 8, 2, 6, 3, 4] // the order they're shown in

  function gauss(x, a, m, s1, s2) { var t = (x - m) / (x < m ? s1 : s2); return a * Math.exp(-t * t / 2) }
  // How the eye sees each band (Wyman, Sloan and Shirley's fit), as red, green and blue light.
  var TO_R = [], TO_G = [], TO_B = []
  ;(function () {
    var i, rows = [], sum = 0
    for (i = 0; i < BANDS; i++) {
      var l = 400 + i * 20, d = DAYLIGHT[i]
      var x = gauss(l, 1.056, 599.8, 37.9, 31) + gauss(l, 0.362, 442, 16, 26.7) + gauss(l, -0.065, 501.1, 20.4, 26.2)
      var y = gauss(l, 0.821, 568.8, 46.9, 40.5) + gauss(l, 0.286, 530.9, 16.3, 31.1)
      var z = gauss(l, 1.217, 437, 11.8, 36) + gauss(l, 0.681, 459, 26, 13.8)
      rows.push([x * d, y * d, z * d]); sum += y * d
    }
    var r = 0, g = 0, b = 0
    rows.forEach(function (c) {
      var X = c[0] / sum, Y = c[1] / sum, Z = c[2] / sum
      TO_R.push(3.2406 * X - 1.5372 * Y - 0.4986 * Z); TO_G.push(-0.9689 * X + 1.8758 * Y + 0.0415 * Z); TO_B.push(0.0557 * X - 0.204 * Y + 1.057 * Z)
    })
    for (i = 0; i < BANDS; i++) { r += TO_R[i]; g += TO_G[i]; b += TO_B[i] }
    for (i = 0; i < BANDS; i++) { TO_R[i] /= r; TO_G[i] /= g; TO_B[i] /= b } // a perfect white is exactly white
  })()
  // SOAK[paint * BANDS + band]: light soaked up against light scattered.
  var SOAK = new Float64Array(N * BANDS), STRENGTH = PAINTS.map(function (p) { return p.strength })
  PAINTS.forEach(function (p, i) {
    for (var b = 0; b < BANDS; b++) { var r = p.r(400 + b * 20); SOAK[i * BANDS + b] = (1 - r) * (1 - r) / (2 * r) }
  })
  var GAMMA = new Uint8Array(4097)
  for (var gi = 0; gi <= 4096; gi++) { var gv = gi / 4096; GAMMA[gi] = Math.round(255 * (gv <= 0.0031308 ? 12.92 * gv : 1.055 * Math.pow(gv, 1 / 2.4) - 0.055)) }
  function level8(v) { return GAMMA[v <= 0 ? 0 : v >= 1 ? 4096 : (v * 4096 + 0.5) | 0] }

  var light = new Float64Array(BANDS)
  /** The color of a mix as [r, g, b] in 0-255. amounts[at + i] is how much of paint i. */
  function mixInto(out, amounts, at) {
    var total = 0, i, b, w, k
    for (b = 0; b < BANDS; b++) light[b] = 0
    for (i = 0; i < N; i++) {
      w = amounts[at + i]
      if (!(w > 0)) continue
      w *= STRENGTH[i]; total += w; k = i * BANDS
      for (b = 0; b < BANDS; b++) light[b] += w * SOAK[k + b]
    }
    if (!total) { out[0] = out[1] = out[2] = 255; return out }
    var R = 0, G = 0, B = 0
    for (b = 0; b < BANDS; b++) {
      k = light[b] / total
      w = 1 + k - Math.sqrt(k * k + 2 * k)
      R += w * TO_R[b]; G += w * TO_G[b]; B += w * TO_B[b]
    }
    out[0] = level8(R); out[1] = level8(G); out[2] = level8(B)
    return out
  }
  function mix(amounts) { return mixInto([0, 0, 0], amounts, 0) }
  function css(rgb) { return 'rgb(' + rgb[0] + ', ' + rgb[1] + ', ' + rgb[2] + ')' }

  // ---------- How close two colors look (OKLab, where equal steps look equal) ----------
  function lab(rgb) {
    var c = rgb.map(function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) })
    var l = Math.cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2])
    var m = Math.cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2])
    var s = Math.cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2])
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
  }
  function distance(a, b) { var p = lab(a), q = lab(b); return Math.sqrt(Math.pow(p[0] - q[0], 2) + Math.pow(p[1] - q[1], 2) + Math.pow(p[2] - q[2], 2)) }
  // The score uses CIEDE2000, the paint and print trade's measure of how different two colors look:
  // about 1 is the smallest difference most people can see side by side, and 10 is plainly another color.
  function cielab(rgb) {
    var c = rgb.map(function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) })
    var f = [(0.4124564 * c[0] + 0.3575761 * c[1] + 0.1804375 * c[2]) / 0.95047, 0.2126729 * c[0] + 0.7151522 * c[1] + 0.072175 * c[2], (0.0193339 * c[0] + 0.119192 * c[1] + 0.9503041 * c[2]) / 1.08883].map(function (t) { return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116 })
    return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])]
  }
  function ciede2000(p, q) {
    var rad = Math.PI / 180, far = Math.pow(25, 7)
    var c7 = Math.pow((Math.hypot(p[1], p[2]) + Math.hypot(q[1], q[2])) / 2, 7), g = 1.5 - 0.5 * Math.sqrt(c7 / (c7 + far))
    var a1 = p[1] * g, a2 = q[1] * g, c1 = Math.hypot(a1, p[2]), c2 = Math.hypot(a2, q[2]), gray = !(c1 * c2)
    var h1 = (Math.atan2(p[2], a1) / rad + 360) % 360, h2 = (Math.atan2(q[2], a2) / rad + 360) % 360
    var turn = gray ? 0 : h2 - h1
    if (turn > 180) turn -= 360; else if (turn < -180) turn += 360
    var h = gray ? h1 + h2 : (h1 + turn / 2 + 360) % 360, c = (c1 + c2) / 2, l = (p[0] + q[0]) / 2 - 50
    var t = 1 - 0.17 * Math.cos((h - 30) * rad) + 0.24 * Math.cos(2 * h * rad) + 0.32 * Math.cos((3 * h + 6) * rad) - 0.2 * Math.cos((4 * h - 63) * rad)
    var dL = (q[0] - p[0]) / (1 + 0.015 * l * l / Math.sqrt(20 + l * l)), dC = (c2 - c1) / (1 + 0.045 * c)
    var dH = 2 * Math.sqrt(c1 * c2) * Math.sin(turn / 2 * rad) / (1 + 0.015 * c * t)
    c7 = Math.pow(c, 7)
    var twist = -2 * Math.sqrt(c7 / (c7 + far)) * Math.sin(60 * rad * Math.exp(-Math.pow((h - 275) / 25, 2)))
    return Math.sqrt(dL * dL + dC * dC + dH * dH + twist * dC * dH)
  }
  /** 100 only for the very same color. A difference of 1 scores about 95, 3 about 83, 5 about 72, 10 about 48. */
  function score(mine, target) {
    if (mine[0] === target[0] && mine[1] === target[1] && mine[2] === target[2]) return 100
    return percent(cielab(mine), cielab(target))
  }
  function percent(p, q) { return Math.min(99, Math.max(1, Math.round(100 * Math.exp(-Math.pow(ciede2000(p, q) / 13, 1.15))))) }
  var MATCH = 85 // counts as a match
  function stars(pct) { return pct >= 95 ? 3 : pct >= MATCH ? 2 : pct >= 70 ? 1 : 0 }

  /** What the target has that this mix doesn't, in words: 'lighter and more yellow', or ''. */
  function difference(mine, target) {
    var m = lab(mine), t = lab(target), d = [t[0] - m[0], t[1] - m[1], t[2] - m[2]]
    var all = [[Math.abs(d[0]), d[0] > 0 ? 'lighter' : 'darker'], [Math.abs(d[1]), d[1] > 0 ? 'more red' : 'more green'], [Math.abs(d[2]), d[2] > 0 ? 'more yellow' : 'more blue']]
    all.sort(function (a, b) { return b[0] - a[0] })
    if (all[0][0] < 0.004) return ''
    return all[0][1] + (all[1][0] > 0.02 && all[1][0] > all[0][0] * 0.4 ? ' and ' + all[1][1] : '')
  }

  // ---------- Names ----------
  var NAMES = ('Snow F7F5F2|Green 40835A|Cream F6EBC8|Butter F5DF8A|Lemon F6DC32|Sunflower F2BE22|Honey DE9C26|Mustard B98F1E|Olive 77752A|Lime B3CC35|Spring green 86BF52|Leaf green 4E9440|Forest green 28592F|Pine 1D4038|Mint B4E3C6|Sea green 55B08E|Jade 3DA585|Turquoise 27B5AE|Teal 187880|Deep sea 134C5C|Ice blue D3E9F1|Sky blue 8DC4EA|Cornflower 6C92DC|Blueberry 3D56A6|Royal blue 2343B4|Navy 1B2750|Lavender C0B2E4|Lilac D2AEDB|Violet 7850B0|Grape 58307A|Plum 63264F|Midnight 26213F|Orchid C968AE|Magenta C42583|Raspberry A71F52|Rose E2738F|Bubblegum F1A2C2|Blush F6D3D6|Peach F8C49C|Coral EE7A62|Salmon E99683|Orange EA7A21|Pumpkin D35B1C|Tomato D83A29|Cherry B21E2B|Maroon 64202A|Brick 98422D|Rust A6521E|Caramel BB7C41|Cocoa 71472E|Chocolate 452B20|Sand DBC59C|Khaki A89C68|Moss 5C6330|Stone B2ABA0|Dove gray CECCCB|Gray 8B8B8C|Slate 58626F|Charcoal 38393C|Ink 18181B|Mauve 93708A|Sage 95AB8B|Dusty purple 6B5B80|Eggplant 46304F|Burgundy 73334B|Denim 48628A|Storm blue 53687C|Steel blue 33465C|Seafoam 5C9088|Bronze 8A7350|Emerald 14995F|Bright green 23C464|Ocean 1977B8|Periwinkle 7A78CC|Watermelon EC5570|Mahogany 57383A|Mulberry 85456B|Olive green 6B7352|Mocha 806560|Dusty rose B07C84|Terracotta BE6A4C|Pink F07C8C|Amber E39424|Tan B8956F|Old gold A08A3C|Fern 6E9A5A|Dusty teal 4F7F80|Wine 7E3346|Heather A58DB5|Clay A06A58|Pistachio B5CB8A|Apricot F2B478|Dusty blue 7896AA').split('|').map(function (s) {
    var hex = s.slice(-6)
    return { name: s.slice(0, -7), rgb: [0, 2, 4].map(function (i) { return parseInt(hex.substr(i, 2), 16) }) }
  })
  /** The nearest name to the eye. */
  function nameOf(rgb) {
    var best = NAMES[0], far = Infinity, look = cielab(rgb)
    NAMES.forEach(function (n) { var d = ciede2000(cielab(n.rgb), look); if (d < far) { far = d; best = n } })
    return best.name
  }

  // ---------- What to match ----------
  // Every color is made from paints on the shelf: four to six of them, up to 10 drops in all, and
  // never one that two paints can match. drops and kinds: how many drops, of how many paints.
  var Y = 0, R = 1, B = 2, W = 3, MAX_DROPS = 10
  var MODES = [
    { id: 'warm', name: 'Warm-up', about: 'Two or three paints, for little ones', warm: true, paints: [Y, R, B, W], drops: [2, 5], kinds: [2, 3] },
    { id: 'match', name: 'Match', about: 'Any paints, up to 10 drops', paints: SHELF, drops: [5, MAX_DROPS], kinds: [4, 6] },
    { id: 'memory', name: 'Memory', about: 'The color hides while you mix', paints: SHELF, drops: [5, MAX_DROPS], kinds: [4, 5], memory: true },
  ]
  var DAILY = MODES[1]

  function between(rand, a, b) { return a + Math.floor(rand() * (b - a + 1)) }
  function gcd(a, b) { return b ? gcd(b, a % b) : a }
  // Every color two paints can make in up to 10 drops. A target that one of these matches is too easy.
  var pairs = null
  function twoPaintsDo(rgb) {
    if (!pairs) {
      pairs = []
      for (var i = 0; i < N; i++) for (var j = i + 1; j < N; j++) for (var a = 1; a < MAX_DROPS; a++) for (var b = 1; a + b <= MAX_DROPS; b++) if (gcd(a, b) === 1) pairs.push(cielab(mix(PAINTS.map(function (p, n) { return n === i ? a : n === j ? b : 0 }))))
    }
    var look = cielab(rgb)
    return pairs.some(function (p) { return Math.abs(p[0] - look[0]) < 6 && Math.abs(p[1] - look[1]) < 15 && Math.abs(p[2] - look[2]) < 15 && percent(p, look) >= MATCH })
  }
  /** Which family of colors it belongs to: 0 to 5 around the wheel from red, or 6 for grays. */
  function family(rgb) {
    var c = cielab(rgb)
    return Math.hypot(c[1], c[2]) < 10 ? 6 : Math.floor(((Math.atan2(c[2], c[1]) / Math.PI * 180 + 360 + 15) % 360) / 60)
  }
  /** A mix this shelf can make: { amounts, rgb }. avoid: the last few colors, newest first. */
  function makeTarget(mode, rand, avoid) {
    var got = null, light = rand()
    light = light < 0.12 ? [30, 45] : light < 0.4 ? [45, 60] : light < 0.8 ? [60, 75] : [75, 95] // mostly light and clear, since many paints together turn to mud
    for (var tries = 0; tries < 3000; tries++) {
      var kinds = between(rand, mode.kinds[0], mode.kinds[1]), drops = Math.max(kinds, between(rand, mode.drops[0], mode.drops[1]))
      var shelf = mode.paints.slice(), picked = [], amounts = PAINTS.map(function () { return 0 }), i
      while (picked.length < kinds) picked.push(shelf.splice(Math.floor(rand() * shelf.length), 1)[0])
      picked.forEach(function (p) { amounts[p] = 1 })
      for (i = picked.length; i < drops; i++) amounts[picked[Math.floor(rand() * picked.length)]]++
      if (amounts.reduce(gcd) > 1) continue // the same color as a smaller mix
      var rgb = mix(amounts), look = cielab(rgb)
      if (look[0] < 25) continue // too dark to tell apart
      if (PAINTS.some(function (p, n) { return score(mix(only(n)), rgb) >= 70 })) continue // nearly a paint as it comes
      if (!mode.warm && twoPaintsDo(rgb)) continue
      got = { amounts: amounts, rgb: rgb }
      if ((avoid || []).slice(0, mode.warm ? 3 : 12).some(function (a) { return score(a, rgb) >= 70 })) continue
      if (mode.warm) return got
      // The nicest picks: this round's lightness, not muddy, and a different family from last time.
      if (tries < 1500 && (look[0] < light[0] || look[0] >= light[1])) continue
      if (tries < 2200 && family(rgb) === 6) continue
      if (tries < 2600 && avoid && avoid[0] && family(avoid[0]) === family(rgb)) continue
      return got
    }
    return got
  }
  function only(n) { return PAINTS.map(function (p, i) { return i === n ? 1 : 0 }) }

  /** The same numbers for the same words, so everyone gets the same color of the day. */
  function seeded(text) {
    var h = 2166136261
    for (var i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
    return function () {
      h = (h + 0x6D2B79F5) | 0
      var t = Math.imul(h ^ (h >>> 15), 1 | h)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  function dayKey(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) }
  function daily(day) { return makeTarget(DAILY, seeded('color-lab ' + day)) }

  /** The numbers behind mixInto, for doing the same on the graphics chip (wet.js). */
  var model = { soak: SOAK, strength: STRENGTH, toR: TO_R, toG: TO_G, toB: TO_B }

  var api = { model: model, PAINTS: PAINTS, SHELF: SHELF, MAX_DROPS: MAX_DROPS, MODES: MODES, family: family, DAILY: DAILY, mix: mix, mixInto: mixInto, css: css, lab: lab, distance: distance, cielab: cielab, ciede2000: ciede2000, score: score, stars: stars, MATCH: MATCH, difference: difference, nameOf: nameOf, makeTarget: makeTarget, seeded: seeded, dayKey: dayKey, daily: daily, only: only }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  else root.Color = api
})(this)
