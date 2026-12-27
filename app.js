// app.js: the screens. The colors are in color.js, the wet paint in board.js and its looks in paint.js.
;(function () {
  'use strict'
  var C = window.Color, Board = window.Board, Paint = window.Paint
  var $ = function (id) { return document.getElementById(id) }
  var MAX_DROPS = C.MAX_DROPS, MAX_SWATCHES = 80, UNDOS = 8
  var ctx = null, connected = false, screen = 'home', still = false
  var progress = { mode: 1, tries: 0, sum: 0 }, today = { day: '', best: 0 }, swatches = []
  var ALL = C.DAILY.paints

  // ---------- Small helpers ----------
  function save(key, value, opts) {
    if (!connected) return
    try { Kinwall.save(key, value, opts).catch(function () { /* offline: saved next time it changes */ }) } catch (e) { /* keep playing */ }
  }
  function off(btn, yes) { btn.setAttribute('aria-disabled', yes ? 'true' : 'false') }
  function tap(btn, fn) { btn.addEventListener('click', function () { if (btn.getAttribute('aria-disabled') !== 'true') fn() }) }
  /** A button that asks once more before doing something that can't be undone. */
  function twoTaps(btn, ask, fn) {
    var normal = btn.textContent, timer = null
    tap(btn, function () {
      if (timer) { clearTimeout(timer); timer = null; btn.textContent = normal; fn(); return }
      btn.textContent = ask
      timer = setTimeout(function () { timer = null; btn.textContent = normal }, 3500)
    })
  }
  function show(name) {
    screen = name
    var all = document.querySelectorAll('.screen')
    for (var i = 0; i < all.length; i++) all[i].hidden = all[i].id !== name
    if (name === 'home') paintHome()
    if (name === 'book') { picked = -1; paintBook() }
    if (name === 'mix') fit()
  }
  /** Whole numbers of drops in the smallest amounts that make the same color. */
  function wholeDrops(amounts) {
    var a = Array.prototype.slice.call(amounts), n = 0
    while (n++ < 12 && a.some(function (v) { return Math.abs(v - Math.round(v)) > 1e-6 })) a = a.map(function (v) { return v * 2 })
    a = a.map(Math.round)
    var g = a.reduce(function f(x, y) { return y ? f(y, x % y) : x })
    return g > 1 ? a.map(function (v) { return v / g }) : a
  }
  function paintRecipe(box, amounts) {
    box.textContent = ''
    wholeDrops(amounts).forEach(function (n, i) {
      if (!n) return
      var s = document.createElement('span'), dot = Paint.blob(C.only(i), 64)
      s.appendChild(dot); s.appendChild(document.createTextNode(n + ' ' + C.PAINTS[i].name.toLowerCase()))
      box.appendChild(s)
    })
  }

  function icon(name) { return '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"/></svg>' }

  // ---------- Home ----------
  /** The strip of paint across the top: every paint is dropped in a row, then a blade is drawn through them. */
  var banner = null, STROKE = 150
  function bannerAt(i) { return [30 + i * 1.84, 42 + Math.sin(i / 7) * 18] }
  function bannerStep(b, i) {
    if (i < 0) { if (i % 6 === 0) { var n = 8 + i / 6 + 1; if (n >= 0 && n < 9) b.dropAt(C.SHELF[n], 38 + n * 32, n % 2 ? 35 : 49) } return }
    var from = bannerAt(i), to = bannerAt(i + 1)
    b.stir(from[0], from[1], to[0], to[1])
  }
  function paintBanner() {
    var box = $('banner'), w = Math.round(box.clientWidth * sharp()), h = Math.round(box.clientHeight * sharp())
    if (!w || !h) return
    if (!banner) {
      var wet = window.Wet && Wet.make(box, 330, 84, Math.min(3e5, w * h))
      banner = { board: wet || new Board(330, 84), at: -80, painter: wet || new Paint.Painter(box), wet: !!wet }
      // All at once for those who don't want things moving, and where each frame would be slow.
      if (still || !wet) for (; banner.at < STROKE; banner.at++) { bannerStep(banner.board, banner.at); if (wet) wet.move() }
    }
    if (banner.wet) banner.board.draw(w, h)
    else banner.painter.draw(banner.board, w, h)
  }
  function playBanner() {
    if (!banner || !banner.wet) return
    if (still && banner.at < STROKE) { for (; banner.at < STROKE; banner.at++) { bannerStep(banner.board, banner.at); banner.board.move() } return paintBanner() }
    if (banner.at < STROKE) bannerStep(banner.board, banner.at++)
    if (banner.board.move()) paintBanner()
  }
  /** Screen dots per CSS pixel, kept reasonable for small computers. */
  function sharp() { return Math.min(2, window.devicePixelRatio || 1) }
  function paintHome() {
    paintBanner()
    if (ctx && ctx.member) $('hello').textContent = 'Hi ' + ctx.member.name + '! What shall we mix?'
    $('subMatch').textContent = progress.tries ? 'Your average: ' + Math.round(progress.sum / progress.tries) + '%' : 'Mix the color you see'
    $('subDaily').textContent = today.day === C.dayKey(new Date()) && today.best ? 'Your best today: ' + today.best + '%' : 'One color for the whole family'
    $('subBook').textContent = swatches.length ? swatches.length + (swatches.length === 1 ? ' color' : ' colors') + ' so far' : 'Your colors and how to make them'
  }

  // ---------- A round ----------
  // kind: 'match', 'daily', 'free' or 'again' (a color from the book).
  var round = null, recent = []
  var undo = [], mixed = false, busy = false
  // Wet paint on the graphics chip where there is one that can; the simple board everywhere else.
  var wet = window.Wet ? Wet.make($('paint'), 240, 160) : null
  var board = wet || new Board(), painter = wet ? null : new Paint.Painter($('paint')), tooSlow = false
  /** This computer can't keep up with wet paint, even at its plainest: use the simple board from now on. */
  function goSimple() {
    var old = $('paint'), fresh = old.cloneNode(false)
    old.parentNode.replaceChild(fresh, old)
    board = new Board(wet.w, wet.h); wet = null; painter = new Paint.Painter(fresh); ease = 1
  }

  function start(kind, swatch) {
    var mode = C.MODES[progress.mode], day = C.dayKey(new Date())
    round = { kind: kind, best: 0, target: null, paints: ALL, memory: false, scored: false, day: day }
    if (kind === 'match') { round.target = C.makeTarget(mode, Math.random, recent); round.paints = mode.paints; round.memory = !!mode.memory; recent = [round.target.rgb].concat(recent).slice(0, 12) }
    if (kind === 'daily') { round.target = C.daily(day); if (today.day !== day) today = { day: day, best: 0 }; round.best = today.best }
    if (kind === 'again') round.target = { amounts: swatch.a, rgb: C.mix(swatch.a), name: swatch.n }
    $('mixTitle').textContent = { match: 'Match It', daily: "Today's Color", free: 'Free Mix', again: 'Mix it again' }[kind]
    $('say').textContent = { match: mode.about, daily: 'Everyone gets this same color today. Try as often as you like.', free: 'Mix anything you like, then save it.', again: 'Can you make it without looking at the recipe?' }[kind]
    paintModes()
    $('target').hidden = !round.target
    judged(false)
    if (round.target) {
      $('targetName').textContent = round.target.name || C.nameOf(round.target.rgb)
      $('targetSwatch').style.background = C.css(round.target.rgb)
      $('targetSwatch').setAttribute('aria-label', $('targetName').textContent)
      paintBest()
    }
    cover(false)
    if (round.memory) { $('say').textContent = 'Take a good look. It hides in a moment!'; coverIn(6000) }
    paintShelf()
    if (wet && tooSlow) goSimple()
    board.clear(); undo = []; mixed = false; busy = false; finger = null; last = null
    $('knifePaint').style.opacity = 0 // a clean blade for each color
    show('mix')
    changed()
    parkKnife()
  }
  var coverTimer = null
  function cover(yes) {
    clearTimeout(coverTimer)
    $('targetSwatch').classList.toggle('covered', yes)
    $('covered').hidden = !yes
    $('peek').hidden = !yes
  }
  function coverIn(ms) { coverTimer = setTimeout(function () { cover(true); $('say').textContent = 'Now mix it from memory.' }, ms) }
  tap($('peek'), function () { cover(false); coverIn(2000) })
  function paintBest() { $('targetBest').textContent = round.best ? 'Your best: ' + round.best + '%' : 'No tries yet' }

  function paintModes() {
    var box = $('level')
    box.textContent = ''
    box.hidden = round.kind !== 'match'
    if (box.hidden) return
    C.MODES.forEach(function (m, i) {
      var b = document.createElement('button')
      b.textContent = m.name
      b.setAttribute('aria-pressed', i === progress.mode ? 'true' : 'false')
      b.onclick = function () { if (i === progress.mode) return; progress.mode = i; save('progress', progress); start('match') }
      box.appendChild(b)
    })
  }

  function paintShelf() {
    var box = $('paints')
    box.textContent = ''
    round.paints.forEach(function (p) {
      var b = document.createElement('button'), dot = Paint.blob(C.only(p), 160), n = document.createElement('b')
      b.className = 'paint'; b.setAttribute('data-paint', p)
      b.appendChild(dot); b.appendChild(document.createTextNode(C.PAINTS[p].name)); b.appendChild(n)
      tap(b, function () { add(p) })
      box.appendChild(b)
    })
  }
  /** The drops or the stirring changed: bring the buttons and the meter up to date. */
  function changed() {
    var total = board.total(), list = $('paints').children
    for (var i = 0; i < list.length; i++) {
      var n = board.amounts[Number(list[i].getAttribute('data-paint'))], tag = list[i].querySelector('b')
      tag.hidden = !n; tag.textContent = '×' + Math.round(n * 100) / 100
      off(list[i], busy || total + 1 > MAX_DROPS)
    }
    $('boardTip').hidden = total > 0
    off($('undo'), busy || !undo.length); off($('clear'), busy || !total); off($('auto'), busy || board.kinds() < 2 || mixed)
    off($('half'), busy || !mixed || total < 0.5); off($('done'), busy || !mixed)
    $('done').classList.toggle('ready', mixed && !busy)
    paintMeter()
  }
  /** Stirred this well, it finishes blending by itself. By then the last streaks are too faint to see them go. */
  function ready() { return wet ? 0.92 : 0.9 }
  function paintMeter(e) {
    var total = board.total(), one = board.kinds() < 2, v = mixed ? 1 : !one ? Math.min(0.99, (e === undefined ? board.evenness() : e) / ready()) : 0
    $('meter').firstChild.style.width = v * 100 + '%'
    $('meter').className = 'meter' + (mixed ? ' full' : '')
    $('meter').setAttribute('aria-valuenow', Math.round(v * 100))
    $('meterText').textContent = !total ? 'Add some paint' : one ? 'Add another color to mix' : mixed ? (round && round.target ? 'All mixed! Tap Done to see your match' : 'All mixed!') : 'Drag to stir it together'
  }
  function remember() { undo.push(board.snapshot()); undo[undo.length - 1].mixed = mixed; if (undo.length > UNDOS) undo.shift() }
  function add(p) {
    remember()
    board.drop(p, Math.round(board.total()))
    mixed = false // stir the new drop in, even if it's a color that's already there
    if (board.total() + 1 > MAX_DROPS) $('say').textContent = 'That’s 10 drops, as many as fit. Stir, then toss half to make room.'
    changed()
  }
  tap($('undo'), function () { var s = undo.pop(); board.restore(s); mixed = s.mixed; changed() })
  tap($('half'), function () { remember(); board.half(); changed() })
  tap($('clear'), function () { remember(); board.clear(); mixed = false; changed() })

  // ---------- Stirring ----------
  var last = null, finger = null, frames = 0
  function place(e) {
    var r = $('board').getBoundingClientRect()
    return [(e.clientX - r.left) / r.width * board.w, (e.clientY - r.top) / r.height * board.h]
  }
  function knifeAt(x, y, lean) {
    var b = $('board'), w = $('knife').clientWidth
    $('knife').style.transform = 'translate(' + (x / board.w * b.clientWidth - w / 2) + 'px,' + (y / board.h * b.clientHeight - w * 0.45) + 'px) rotate(' + lean + 'deg)'
  }
  function parkKnife() { knifeAt(board.w * 0.82, board.h * 0.4, -12) }
  function stirTo(x, y) {
    if (last) { board.stir(last[0], last[1], x, y) }
    last = [x, y]
    knifeAt(x, y, -26)
    var on = board.colorAt(x, y)
    if (on) { $('knifePaint').style.fill = C.css(on); $('knifePaint').style.opacity = 1 }
  }
  $('board').addEventListener('pointerdown', function (e) {
    if (busy || finger !== null || e.button > 0) return
    finger = e.pointerId; last = null
    try { $('board').setPointerCapture(finger) } catch (err) { /* fine without */ }
    var at = place(e); stirTo(at[0], at[1])
    e.preventDefault()
  })
  $('board').addEventListener('pointermove', function (e) {
    if (e.pointerId !== finger || busy) return
    var all = e.getCoalescedEvents ? e.getCoalescedEvents() : []
    if (!all.length) all = [e]
    for (var i = 0; i < all.length; i++) { var at = place(all[i]); stirTo(at[0], at[1]) }
  })
  function lift(e) {
    if (e.pointerId !== finger) return
    finger = null; last = null
    if (!busy) { checkMixed(); parkKnife() }
  }
  $('board').addEventListener('pointerup', lift)
  $('board').addEventListener('pointercancel', lift)

  function checkMixed() {
    if (mixed || busy || board.kinds() < 2) return
    var e = board.evenness()
    if (wet) wet.ripen(e)
    paintMeter(e)
    if (e >= ready()) blend(40)
  }
  /** The last streaks melt away over a few frames. */
  function blend(n, swirl) {
    busy = true
    var mine = round
    ;(function next() {
      if (round !== mine) return
      board.settle(n > 1 ? 0.1 : 1, swirl)
      if (--n > 0) return requestAnimationFrame(next)
      busy = false; mixed = true; changed()
    })()
  }
  tap($('auto'), function () {
    remember()
    if (still) { board.gather(); mixed = true; changed(); return }
    busy = true; last = null; changed()
    var n = 0, turns = 150, mine = round, reach = Math.min(78, 14 + 17 * Math.sqrt(board.total())), wide = Math.sqrt(board.w / board.h)
    ;(function next() {
      if (round !== mine) return
      var t = n / turns, a = t * Math.PI * 2 * 6, r = reach * (1 - 0.75 * t)
      stirTo(board.w / 2 + Math.cos(a) * r * wide, board.h / 2 + Math.sin(a) * r / wide)
      if (t > 0.5) board.settle(0.03)
      if (n % 8 === 0) paintMeter()
      if (++n < turns) return requestAnimationFrame(next)
      last = null; parkKnife(); blend(24, true)
    })()
  })
  var flowing = 0 // frames left for the paint to settle after it's been stirred
  var ease = 1, ticks = 0, since = 0
  /** Too slow while stirring? Draw a little less sharply, so the paint keeps up with the finger. */
  function keepUp(now) {
    if (finger === null && !busy) { ticks = 0; return }
    if (!ticks++) since = now
    if (ticks <= 20) return
    if ((now - since) / 20 > 30) {
      if (ease > 0.35) { ease *= 0.75; fit(); if (wet) { detail *= 0.6; wet.resize(wet.w, wet.h, fine()) } }
      else if ((now - since) / 20 > 60) tooSlow = true
    }
    ticks = 0
  }
  ;(function frame(now) {
    if (screen === 'mix') {
      keepUp(now)
      if (wet) { wet.move(); if (size[0]) wet.draw(size[0], size[1]) }
      else {
        if (finger !== null || busy) flowing = 24
        if (flowing > 0) { flowing--; board.relax() }
        if (size[0]) painter.draw(board, size[0], size[1])
      }
      if (finger !== null && ++frames % 10 === 0) checkMixed()
    }
    if (screen === 'home') playBanner()
    requestAnimationFrame(frame)
  })()
  var size = [0, 0], detail = 1
  /** How fine wet paint is: about as fine as the screen, within what most graphics chips can keep up with. */
  function fine() { return Math.max(1e5, Math.min(7e5, size[0] * size[1])) * detail }
  /** Fill the room there is. The board takes the room's shape while it's empty, and keeps it once there's paint. */
  function fit() {
    var room = $('boardRoom'), rw = room.clientWidth, rh = room.clientHeight
    if (screen === 'home') paintBanner()
    if (!(rw > 0 && rh > 0)) return
    if (!board.total() && !undo.length) {
      var shape = Math.max(0.6, Math.min(1.7, rw / rh)), gw = Math.round(Math.sqrt(38400 * shape)), gh = Math.round(38400 / gw)
      if (!wet && (gw !== board.w || gh !== board.h)) board = new Board(gw, gh)
    }
    var bw = gw && wet ? gw : board.w, bh = gw && wet ? gh : board.h, w = Math.floor(Math.min(rw, rh * bw / bh)), h = Math.floor(w * bh / bw)
    var px = Math.min(sharp(), Math.sqrt(1.6e6 / (w * h))) * ease
    $('board').style.width = w + 'px'; $('board').style.height = h + 'px'
    size = [Math.round(w * px), Math.round(h * px)]
    if (wet && gw && (gw !== wet.w || gh !== wet.h || Math.abs(fine() / wet.dots - 1) > 0.2)) wet.resize(gw, gh, fine())
    if (finger === null && !busy) parkKnife()
  }
  window.addEventListener('resize', fit)
  if (window.ResizeObserver) new ResizeObserver(fit).observe($('boardRoom'))

  // ---------- How it went ----------
  /** Show or put away the result. While it's up, only its own buttons can be tapped or tabbed to. */
  function judged(yes) {
    $('mix').classList.toggle('judged', yes)
    ;['board', 'paints', 'meter', 'level', 'target'].forEach(function (id) { $(id).inert = yes })
    ;['result', 'resTools', 'resNext'].forEach(function (id) { $(id).hidden = !yes })
    ;['tools', 'done'].forEach(function (id) { $(id).hidden = yes })
    $('fly').hidden = true
  }
  tap($('done'), function () {
    var mine = C.mix(board.amounts), free = !round.target, now = round
    clearTimeout(coverTimer)
    $('resMine').className = free ? 'alone' : ''
    $('resTarget').hidden = $('resNames').hidden = $('resStars').hidden = free
    $('nameIt').hidden = !free
    $('resFamily').hidden = true
    $('resRecipe').hidden = !free
    $('resRetry').hidden = free
    $('resKeep').hidden = false
    $('resShow').hidden = free || round.kind === 'daily'
    $('resNext').textContent = free ? 'Save it' : round.kind === 'match' ? 'Next color' : 'All done'
    $('result').className = 'result'
    judged(true)
    $('result').scrollTop = 0
    if (free) {
      $('resMine').style.background = C.css(mine)
      $('resTitle').textContent = 'You made a color!'; $('resTitle').removeAttribute('aria-label')
      $('resSay').textContent = ''
      $('swatchName').value = C.nameOf(mine)
      paintRecipe($('resRecipe'), board.amounts)
    } else {
      var pct = C.score(mine, round.target.rgb), s = C.stars(pct), diff = C.difference(mine, round.target.rgb)
      $('resTarget').style.background = C.css(round.target.rgb)
      $('resTargetName').textContent = $('targetName').textContent
      $('resMineName').textContent = C.nameOf(mine)
      $('resStars').innerHTML = [1, 2, 3].map(function (n) { return '<span class="' + (n <= s ? 'on' : '') + '">' + icon('star') + '</span>' }).join('')
      $('resStars').setAttribute('aria-label', s + ' of 3 stars')
      $('resSay').textContent = (pct === 100 ? 'Perfect! You got it exactly.' : s === 3 ? 'Wow, you can hardly tell them apart!' : s === 2 ? 'Great match!' : s === 1 ? 'Close, but you can see the difference.' : pct >= 40 ? 'Getting there!' : 'Good start!') + (pct < 100 && diff ? ' The target is ' + (s === 3 ? 'just a touch ' : '') + diff + '.' : '')
      // The average counts the first try at each color; after that it's practice.
      if (round.kind === 'match' && !C.MODES[progress.mode].warm && !round.scored) { round.scored = true; progress.tries++; progress.sum += pct; save('progress', progress) }
      if (pct > round.best) round.best = pct
      paintBest()
      if (round.kind === 'daily') family(pct)
      if (pct >= C.MATCH && round.kind === 'match') keep(C.nameOf(mine), board.amounts, true)
      $('resMine').style.background = still ? C.css(mine) : ''
      $('resTitle').textContent = still ? pct + '% match' : ''
      $('resTitle').setAttribute('aria-label', pct + '% match')
      if (!still) {
        $('result').classList.add('wait')
        flyIn(C.css(mine), function () {
          if (round !== now || !$('mix').classList.contains('judged')) return
          $('resMine').style.background = C.css(mine)
          $('result').className = 'result play' + (pct === 100 ? ' perfect' : '')
          countUp(pct)
        })
      }
    }
    $('resTitle').focus({ preventScroll: true })
  })
  /** Your color lifts off the board and lands beside the target. */
  function flyIn(color, landed) {
    var f = $('fly'), lab = document.querySelector('.lab').getBoundingClientRect(), a = $('board').getBoundingClientRect(), b = $('resMine').getBoundingClientRect(), t0 = 0
    var x0 = a.left + a.width / 2 - lab.left, y0 = a.top + a.height / 2 - lab.top, x1 = b.left + b.width / 2 - lab.left, y1 = b.top + b.height / 2 - lab.top
    f.style.background = color; f.style.opacity = 0; f.hidden = false
    requestAnimationFrame(function next(now) {
      t0 = t0 || now
      var k = Math.min(1, (now - t0) / 650), e = k * k * (3 - 2 * k), size = k < 0.25 ? 0.4 + 2.4 * k : 1 - 0.3 * (k - 0.25)
      f.style.opacity = 1
      f.style.transform = 'translate(' + (x0 + (x1 - x0) * e - 45) + 'px,' + (y0 + (y1 - y0) * e - 45 - 40 * Math.sin(Math.PI * e)) + 'px) scale(' + size + ')'
      if (f.hidden) return
      if (k < 1) return requestAnimationFrame(next)
      f.hidden = true; landed()
    })
  }
  /** The score, counting up to where it lands. */
  function countUp(pct) {
    var t0 = 0, mine = round, title = $('resTitle')
    requestAnimationFrame(function next(now) {
      t0 = t0 || now
      var k = Math.min(1, (now - t0) / 700)
      if (round !== mine || !$('mix').classList.contains('judged')) return
      title.textContent = Math.round(pct * (1 - Math.pow(1 - k, 3))) + '% match'
      if (k < 1) requestAnimationFrame(next)
    })
  }
  tap($('resKeep'), function () { judged(false); if (round.memory) cover(true) })
  tap($('resRetry'), function () { board.clear(); undo = []; mixed = false; $('knifePaint').style.opacity = 0; judged(false); if (round.memory) cover(true); fit(); changed() })
  tap($('resShow'), function () {
    paintRecipe($('resRecipe'), round.target.amounts)
    $('resRecipe').hidden = false; $('resShow').hidden = true; $('resKeep').hidden = true
  })
  tap($('resNext'), function () {
    if (!round.target) {
      if (!keep($('swatchName').value.trim() || C.nameOf(C.mix(board.amounts)), board.amounts, false)) { $('resSay').textContent = 'Your swatch book is full. Delete a color there to make room.'; return }
      start('free')
      $('say').textContent = 'Saved in your swatch book. Mix another!'
      return
    }
    if (round.kind === 'match') { start('match'); return }
    show(round.kind === 'again' ? 'book' : 'home')
  })
  tap($('mixBack'), function () { var k = round.kind; clearTimeout(coverTimer); round = null; finger = null; show(k === 'again' ? 'book' : 'home') })

  // Today's color: each person's best is kept where the whole family can see it.
  function family(pct) {
    if (today.day !== round.day) today = { day: round.day, best: 0 }
    var better = pct > today.best, me = ctx && ctx.member, mine = round
    if (better) { today.best = pct; save('daily', today) }
    if (!connected) return
    if (me && better) save('daily-' + me.id, { day: today.day, best: pct, name: me.name, avatar: me.avatar }, { shared: true })
    Kinwall.load({ shared: true }).then(function (all) {
      if (round !== mine) return
      var list = [], box = $('resFamily')
      for (var k in all || {}) {
        var v = all[k]
        if (k.indexOf('daily-') !== 0 || !v || v.day !== mine.day || (me && k === 'daily-' + me.id)) continue
        if (typeof v.name === 'string' && v.best > 0) list.push({ name: v.name, avatar: String(v.avatar || ''), best: Math.min(100, Math.round(v.best)) })
      }
      if (me) list.push({ name: me.name, avatar: me.avatar || '', best: today.best, me: true })
      list.sort(function (a, b) { return b.best - a.best })
      box.textContent = ''
      list.forEach(function (p) {
        var li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span')
        a.textContent = (p.avatar.length <= 8 ? p.avatar + ' ' : '') + p.name; b.textContent = p.best + '%'
        if (p.me) li.className = 'me'
        li.appendChild(a); li.appendChild(b); box.appendChild(li)
      })
      box.hidden = !list.length
    }).catch(function () { /* offline: just this score */ })
  }

  // ---------- Swatch Book ----------
  var picked = -1
  /** Add a color. Matched colors are added quietly, once each. false: the book is full. */
  function keep(name, amounts, quiet) {
    var a = wholeDrops(amounts), same = JSON.stringify(a)
    if (quiet && swatches.some(function (s) { return JSON.stringify(s.a) === same })) return true
    if (swatches.length >= MAX_SWATCHES) return false
    swatches.unshift({ n: name.slice(0, 24), a: a })
    save('swatches', swatches)
    return true
  }
  function paintBook() {
    var box = $('swatches')
    box.textContent = ''
    $('bookNote').textContent = swatches.length ? 'Tap a color to see how you made it.' : 'Nothing here yet. Colors you match well or save in Free Mix are kept here.'
    swatches.forEach(function (s, i) {
      var li = document.createElement('li'), b = document.createElement('button'), c = document.createElement('i')
      c.style.background = C.css(C.mix(s.a))
      b.setAttribute('aria-pressed', i === picked ? 'true' : 'false')
      b.appendChild(c); b.appendChild(document.createTextNode(s.n))
      b.onclick = function () { picked = picked === i ? -1 : i; var y = box.scrollTop; paintBook(); box.scrollTop = y }
      li.appendChild(b); box.appendChild(li)
    })
    var p = swatches[picked]
    $('picked').hidden = !p
    if (!p) return
    $('pickedName').textContent = p.n
    $('pickedSwatch').style.background = C.css(C.mix(p.a))
    paintRecipe($('pickedRecipe'), p.a)
  }
  tap($('pickedMix'), function () { start('again', swatches[picked]) })
  twoTaps($('pickedDelete'), 'Tap again to delete', function () { swatches.splice(picked, 1); picked = -1; save('swatches', swatches); paintBook() })

  // ---------- Start ----------
  document.querySelectorAll('[data-go]').forEach(function (b) { b.onclick = function () { var to = b.getAttribute('data-go'); if (to === 'book') show('book'); else start(to) } })
  document.querySelectorAll('[data-home]').forEach(function (b) { b.onclick = function () { show('home') } })

  function cleanSwatches(list) {
    if (!Array.isArray(list)) return []
    // Colors saved before there were more paints have fewer amounts: the new ones are 0.
    list = list.map(function (s) { return s && Array.isArray(s.a) && s.a.length < C.PAINTS.length ? { n: s.n, a: s.a.concat(C.PAINTS.map(function () { return 0 })).slice(0, C.PAINTS.length) } : s })
    return list.filter(function (s) {
      return s && typeof s.n === 'string' && Array.isArray(s.a) && s.a.length === C.PAINTS.length && s.a.every(function (v) { return Number.isInteger(v) && v >= 0 }) && s.a.some(function (v) { return v > 0 })
    }).slice(0, MAX_SWATCHES)
  }
  show('home')
  Kinwall.ready().then(function (c) {
    ctx = c
    var size = { s: 0.9, m: 1, l: 1.15, xl: 1.3 }[c.textScale] || 1
    document.documentElement.style.fontSize = Math.round(16 * size) + 'px'
    still = !!c.reducedMotion
    if (screen === 'home') paintHome()
    return Kinwall.load()
  }).then(function (saved) {
    saved = saved || {}
    var made = swatches // anything saved before the answer came is kept
    connected = true
    swatches = made.concat(cleanSwatches(saved.swatches)).slice(0, MAX_SWATCHES)
    if (made.length) save('swatches', swatches)
    var p = saved.progress
    if (p && C.MODES[p.mode]) progress = { mode: p.mode, tries: progress.tries + (Number(p.tries) || 0), sum: progress.sum + (Number(p.sum) || 0) }
    if (saved.daily && saved.daily.day === C.dayKey(new Date()) && saved.daily.best > today.best) today = { day: saved.daily.day, best: Math.min(100, saved.daily.best) }
    if (screen === 'home') paintHome()
    if (screen === 'book') paintBook()
  }).catch(function () { /* no Kinwall: play without saving */ })
})()
