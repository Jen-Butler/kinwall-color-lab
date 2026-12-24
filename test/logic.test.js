const test = require('node:test')
const assert = require('node:assert')
const C = require('../color.js')
const Board = require('../board.js')
const mix = o => C.mix(C.PAINTS.map(p => o[p.id] || 0))
const mass = b => { const t = new Array(Board.N).fill(0); b.cells.forEach((v, i) => { t[i % Board.N] += v }); return t }

test('paints mix like paint', () => {
  const [gr, gg, gb] = mix({ yellow: 1, blue: 1 }); assert.ok(gg > gr && gg > gb, 'yellow and blue make green')
  const [or, og, ob] = mix({ yellow: 1, red: 1 }); assert.ok(or > og && og > ob, 'yellow and red make orange')
  const [pr, pg, pb] = mix({ red: 1, blue: 1 }); assert.ok(pr > pg && pb > pg, 'red and blue make purple')
  assert.ok(C.lab(mix({ red: 1, white: 1 }))[0] > C.lab(mix({ red: 1 }))[0])
  assert.ok(C.lab(mix({ red: 1, black: 1 }))[0] < C.lab(mix({ red: 1 }))[0])
  assert.deepEqual(mix({ red: 1, blue: 2 }), mix({ red: 2, blue: 4 }))
})
test('the right recipe always scores 100, and every color can be made from its own shelf', () => {
  C.MODES.forEach((l, n) => {
    const rand = C.seeded('t' + n), recent = []
    for (let i = 0; i < 60; i++) {
      const t = C.makeTarget(l, rand, recent.slice(-2)); recent.push(t.rgb)
      const kinds = t.amounts.filter(Boolean).length, drops = t.amounts.reduce((a, b) => a + b)
      assert.ok(kinds >= l.kinds[0] && kinds <= l.kinds[1] && drops >= l.drops[0] && drops <= l.drops[1])
      t.amounts.forEach((a, p) => assert.ok(!a || l.paints.includes(p)))
      assert.equal(C.score(C.mix(t.amounts), t.rgb), 100)
      C.PAINTS.forEach((p, k) => assert.ok(C.score(C.mix(C.only(k)), t.rgb) < C.MATCH, 'one plain paint is never enough'))
    }
  })
})
test('the difference between two colors matches published CIEDE2000 values', () => {
  // From Sharma, Wu and Dalal's test data.
  ;[[[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425], [[50, 2.5, 0], [73, 25, -18], 27.1492], [[50, 2.5, 0], [50, 3.2592, 0.335], 1], [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082], [[50, -1, 2], [50, 0, 0], 2.3669], [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644]].forEach(([a, b, d]) => {
    assert.ok(Math.abs(C.ciede2000(a, b) - d) < 1e-4, `${C.ciede2000(a, b)} is not ${d}`)
  })
})
test('a mix that looks off is not a match', () => {
  assert.equal(C.score([120, 80, 60], [120, 80, 60]), 100)
  const hair = C.score([120, 80, 60], [120, 80, 61]); assert.ok(hair >= 97 && hair < 100, 'only the very same color is 100')
  C.MODES.forEach((l, n) => {
    const rand = C.seeded('miss' + n)
    for (let i = 0; i < 60; i++) {
      const t = C.makeTarget(l, rand)
      l.paints.forEach(p => [1, -1].forEach(by => {
        const a = t.amounts.slice(); a[p] += by
        if (a[p] < 0 || !a.some(Boolean)) return
        const mine = C.mix(a), off = C.ciede2000(C.cielab(mine), C.cielab(t.rgb)), pct = C.score(mine, t.rgb)
        if (off > 3) assert.ok(pct < C.MATCH, `${off} off still scored ${pct}`)
        if (off > 1.2) assert.ok(C.stars(pct) < 3)
        if (off < 2) assert.ok(pct >= C.MATCH, 'close enough to fool most eyes counts')
      }))
    }
  })
})
test("today's color is the same for everyone and changes each day", () => {
  assert.deepEqual(C.daily('2026-12-20'), C.daily('2026-12-20'))
  assert.notDeepEqual(C.daily('2026-12-20').rgb, C.daily('2026-12-21').rgb)
  assert.equal(C.dayKey(new Date(2026, 0, 5)), '2026-01-05')
})
test('the hint points the right way', () => {
  assert.match(C.difference(mix({ blue: 1 }), mix({ blue: 1, white: 3 })), /lighter/)
  assert.equal(C.difference([9, 9, 9], [9, 9, 9]), '')
})
test('no color is given away: two paints never match, and the whole shelf is there', () => {
  C.MODES.filter(l => !l.warm).forEach((l, n) => {
    assert.equal(l.paints.length, C.PAINTS.length)
    const rand = C.seeded('easy' + n)
    let recent = []
    for (let i = 0; i < 25; i++) {
      const t = C.makeTarget(l, rand, recent)
      assert.ok(t.amounts.filter(Boolean).length >= 4 && t.amounts.reduce((x, y) => x + y) <= 10)
      if (recent.length) assert.ok(C.score(t.rgb, recent[0]) < 70, 'not the same color again')
      recent = [t.rgb].concat(recent).slice(0, 12)
      for (let a = 0; a < C.PAINTS.length; a++) for (let b = a + 1; b < C.PAINTS.length; b++) for (let x = 1; x < 10; x++) for (let y = 1; x + y <= 10; y++) {
        const two = C.PAINTS.map((p, k) => k === a ? x : k === b ? y : 0), pct = C.score(C.mix(two), t.rgb)
        assert.ok(pct < C.MATCH, `${two} scores ${pct} on ${t.amounts}`)
      }
    }
  })
})
test('names say what a color is: yellow and blue are green, not jade', () => {
  assert.equal(C.nameOf(mix({ yellow: 1, blue: 1 })), 'Green')
  assert.deepEqual(C.SHELF.slice().sort(), C.PAINTS.map((p, i) => i))
})
test('stirring never makes or loses paint, and mixes it', () => {
  const b = new Board()
  b.drop(0, 0); b.drop(2, 1); b.drop(2, 2)
  const before = mass(b), e = b.evenness()
  assert.ok(Math.abs(before[0] * 2 - before[2]) < 1, 'every drop is the same size')
  let x = 120, y = 80
  for (let i = 0; i < 400; i++) { const a = i / 6, r = 10 + 25 * (i % 40) / 40, nx = 120 + Math.cos(a) * r, ny = 80 + Math.sin(a) * r; b.stir(x, y, nx, ny); x = nx; y = ny }
  b.stir(x, y, -30, 200) // off the edge
  mass(b).forEach((v, i) => assert.ok(Math.abs(v - before[i]) < before[2] * 0.002, `paint ${i}: ${before[i]} became ${v}`))
  assert.ok(e < 0.25 && b.evenness() > 0.75, `${e} to ${b.evenness()}`)
  b.settle(1); assert.ok(b.evenness() > 0.999)
})
test('one pass of the blade drags paint along but leaves it streaky', () => {
  const b = new Board(); b.dropAt(0, 90, 80); b.dropAt(2, 128, 80)
  const at = (x, y, p) => b.cells[(y * 240 + x) * Board.N + p]
  assert.equal(at(160, 80, 0) + at(160, 80, 2), 0)
  for (let x = 70; x < 170; x += 5) b.stir(x, 80, x + 5, 80)
  assert.ok(at(160, 80, 0) + at(160, 80, 2) > 0.3, 'paint came along with the blade')
  assert.ok(b.evenness() < 0.6, `not blended yet: ${b.evenness()}`)
  const thickest = b.cells.reduce((a, v) => Math.max(a, v), 0); assert.ok(thickest < 3.5, `it doesn't pile up: ${thickest}`)
})
test('a new drop shoves paint aside instead of blending into it, on any shape of board', () => {
  ;[[240, 160], [154, 248]].forEach(([w, h]) => {
    const b = new Board(w, h)
    for (let i = 0; i < 16; i++) b.drop(i % 2 ? 2 : 0, i)
    const m = mass(b)
    assert.ok(Math.abs(m[0] - m[2]) < m[0] * 0.001 && Math.abs(m[0] - 8 * Board.UNIT) < m[0] * 0.001, `${m}`)
    assert.ok(b.evenness() < 0.2, `${b.evenness()}`)
  })
})
test('flat, mixed paint is shown in exactly its own color', () => {
  const b = new Board(); b.drop(0, 0); b.drop(2, 1); b.gather()
  assert.equal(b.field(), true); assert.equal(b.field(), false)
  const o = (80 * 240 + 120) * 4
  assert.deepEqual([...b.tint.slice(o, o + 4)].map(v => Math.round(v * 255)), [...mix({ yellow: 1, blue: 1 }), 255])
  assert.ok(Math.abs(b.bump[o]) < 1e-3 && Math.abs(b.bump[o + 1]) < 1e-3)
})
test('smeared paint draws back together: thick, with clean edges, and none lost', () => {
  const b = new Board(); b.drop(0, 0); b.drop(2, 1)
  const before = mass(b), thickness = () => { const t = []; for (let i = 0; i < b.cells.length; i += Board.N) { let m = 0; for (let p = 0; p < Board.N; p++) m += b.cells[i + p]; if (m > 0.02) t.push(m) } return t }
  const film = () => { const t = thickness(); return t.filter(m => m < 0.4).length / t.length }
  let x = 180, y = 80
  for (let i = 1; i < 160; i++) { const nx = 120 + Math.cos(i / 9) * 60, ny = 80 + Math.sin(i / 9) * 38; b.stir(x, y, nx, ny); x = nx; y = ny }
  const smeared = film()
  for (let i = 0; i < 60; i++) b.relax()
  mass(b).forEach((v, i) => assert.ok(Math.abs(v - before[i]) < before[0] * 0.003))
  assert.ok(film() < smeared * 0.6, `${smeared} to ${film()}`)
})
test('one paint alone is never a mix', () => {
  const b = new Board(); assert.equal(b.kinds(), 0); b.drop(0, 0); b.drop(0, 1); assert.equal(b.kinds(), 1); b.drop(2, 2); assert.equal(b.kinds(), 2)
})
test('undo and toss half', () => {
  const b = new Board(); b.drop(0, 0); const s = b.snapshot(); b.drop(1, 1); b.restore(s)
  assert.deepEqual([...b.amounts], C.only(0))
  b.drop(1, 1); b.half(); assert.equal(b.total(), 1); assert.ok(b.evenness() > 0.999)
})
