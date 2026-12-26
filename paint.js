// paint.js: makes board.js's paint look wet and thick, for computers that can't do wet.js. The board says what color and how thick each square is
// (tint and bump in board.js); this lights it from the upper left, with shine and a soft shadow.
// Level paint is always shown in exactly its own color, so colors can be judged fairly.
// Drawn with WebGL at the screen's full sharpness; without WebGL, more simply at the board's own size.
;(function (root) {
  'use strict'
  var VERT = '#version 300 es\nin vec2 p; out vec2 at; void main() { at = vec2(p.x + 1., 1. - p.y) / 2.; gl_Position = vec4(p, 0., 1.); }'
  var FRAG = [
    '#version 300 es',
    'precision highp float; precision highp sampler2D;',
    'in vec2 at; out vec4 dot4; uniform vec2 grid; uniform sampler2D tint, bump;',
    // A smooth curve through the squares (cubic B-spline in four reads), so none of them show.
    'vec4 smooth4(sampler2D t, vec2 uv) {',
    '  vec2 q = uv * grid - .5, i = floor(q), f = q - i, g = 1. - f;',
    '  vec2 a = g * g * g / 6., b = 2. / 3. - f * f * (2. - f) / 2., c = 2. / 3. - g * g * (2. - g) / 2., d = f * f * f / 6.;',
    '  vec2 s0 = a + b, s1 = c + d, lo = (i - .5 + b / s0) / grid, hi = (i + 1.5 + d / s1) / grid;',
    '  return (texture(t, lo) * s0.x + texture(t, vec2(hi.x, lo.y)) * s1.x) * s0.y + (texture(t, vec2(lo.x, hi.y)) * s0.x + texture(t, hi) * s1.x) * s1.y;',
    '}',
    'float thick(vec2 off) { return smoothstep(.12, .5, texture(bump, at + off / grid).b); }',
    'void main() {',
    '  vec4 t = smooth4(tint, at), b = smooth4(bump, at);',
    '  float cover = clamp((b.b - .2) / max(fwidth(b.b) * 1.3, .004) + .5, 0., 1.) * smoothstep(.03, .09, b.a);', // no stray specks, and a clean edge, one dot wide at any size
    '  vec3 color = t.rgb / max(t.a, .0001);',
    '  vec3 n = normalize(vec3(-b.rg * 3.4, 1.));',
    '  vec3 sun = normalize(vec3(-.55, -.7, 1.)), mid = normalize(sun + vec3(0., 0., 1.)), window = normalize(vec3(-.2, -.42, 1.));',
    '  float lit = dot(n, sun) - sun.z;',
    '  float shine = max(0., pow(max(dot(n, mid), 0.), 120.) - pow(mid.z, 120.)) * .95 + max(0., pow(max(dot(n, window), 0.), 30.) - pow(window.z, 30.)) * .38;',
    '  float glow = max(0., dot(n.xy, vec2(.6, .7)) - .45) * .25;', // light bounced back up off the board
    '  color = color * (1. + (lit > 0. ? .3 : .75) * lit) + color * glow;',
    '  color += (1. - color) * min(1., shine);',
    '  float shade = (thick(vec2(-1., -1.4)) * .4 + thick(vec2(-2.2, -3.)) * .35 + thick(vec2(-4., -5.2)) * .25) * .34;',
    '  dot4 = vec4(clamp(color, 0., 1.) * cover, cover + (1. - cover) * shade);',
    '}'].join('\n')

  function setUp(canvas) {
    var opts = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false }
    var gl = null
    try { gl = canvas.getContext('webgl2', opts) } catch (e) { /* the simple way, then */ }
    if (!gl) return null
    var prog = gl.createProgram()
    ;[[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]].forEach(function (s) { var sh = gl.createShader(s[0]); gl.shaderSource(sh, s[1]); gl.compileShader(sh); gl.attachShader(prog, sh) })
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
    gl.useProgram(prog)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    var p = gl.getAttribLocation(prog, 'p')
    gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0)
    ;['tint', 'bump'].forEach(function (name, i) {
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.uniform1i(gl.getUniformLocation(prog, name), i)
    })
    return { gl: gl, grid: gl.getUniformLocation(prog, 'grid') }
  }

  /** Draws boards on a canvas. */
  function Painter(canvas) {
    var self = this
    this.canvas = canvas; this.fresh = true
    this.gpu = setUp(canvas)
    if (!this.gpu) {
      this.pen = canvas.getContext('2d')
      if (!this.pen) { // WebGL started but couldn't finish, and a canvas can't change its mind: use a new one
        var other = canvas.cloneNode(false)
        if (canvas.parentNode) canvas.parentNode.replaceChild(other, canvas)
        this.canvas = other; this.pen = other.getContext('2d')
      }
    }
    // A sleeping wall screen can lose its graphics: set up again when they're back.
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); self.lost = true })
    canvas.addEventListener('webglcontextrestored', function () { self.gpu = setUp(canvas); self.lost = !self.gpu; self.fresh = true })
  }
  /** Draw the board w by h pixels big, if anything changed since last time. */
  Painter.prototype.draw = function (board, w, h) {
    var c = this.canvas
    if (this.lost) return
    if (!this.gpu) { w = board.w; h = board.h }
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; this.fresh = true }
    if (!board.field() && !this.fresh && this.board === board) return
    this.fresh = false; this.board = board
    if (!this.gpu) { this.pen.putImageData(plain(board, this.pen), 0, 0); return }
    var gl = this.gpu.gl
    gl.viewport(0, 0, w, h)
    ;[board.tint, board.bump].forEach(function (data, i) { gl.activeTexture(gl.TEXTURE0 + i); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, board.w, board.h, 0, gl.RGBA, gl.FLOAT, data) })
    gl.uniform2f(this.gpu.grid, board.w, board.h)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  function plain(board, pen) {
    var img = pen.createImageData(board.w, board.h), px = img.data, t = board.tint, b = board.bump
    for (var o = 0; o < px.length; o += 4) {
      if (!t[o + 3]) continue
      var lit = Math.max(-0.6, Math.min(0.8, -(b[o] + b[o + 1] * 1.25) * 1.3)), cover = Math.max(0, Math.min(1, (b[o + 2] - 0.12) / 0.16))
      for (var k = 0; k < 3; k++) { var v = t[o + k] * 255 / t[o + 3]; px[o + k] = lit > 0 ? v + (255 - v) * lit * 0.6 : v * (1 + lit * 0.6) }
      px[o + 3] = 255 * cover
    }
    return img
  }

  var studio, table = null // for small still pictures: wet paint if this computer can, or a simple painter
  function still(amounts, size) {
    var out = document.createElement('canvas'), all = amounts.reduce(function (a, c) { return a + c }, 0), pot = amounts.map(function (a) { return a / all })
    out.width = out.height = size
    if (table === null) table = (root.Wet && root.Wet.make(document.createElement('canvas'), 50, 50, 4e4)) || false
    if (table) {
      if (table.lost) return null
      table.clear(); table.lay(24, 24, 19, pot); table.draw(size, size)
      out.getContext('2d').drawImage(table.canvas, 0, 0)
      return out
    }
    var b = new root.Board(50, 50)
    b.blob(24, 24, 19, pot, true)
    studio = studio || new Painter(document.createElement('canvas'))
    studio.fresh = true
    studio.draw(b, size, size)
    if (studio.lost) return null
    out.getContext('2d').drawImage(studio.canvas, 0, 0, size, size)
    return out
  }
  var blobs = {}
  /** A squeezed-out drop of paint in any color. key: 'red' or a mix, so each is only drawn once. */
  function blob(amounts, size) {
    var key = amounts.join() + '/' + size, made = blobs[key] || still(amounts, size)
    if (made) blobs[key] = made
    var c = document.createElement('canvas')
    c.width = c.height = size; c.className = 'blob'
    if (made) c.getContext('2d').drawImage(made, 0, 0)
    return c
  }
  root.Paint = { Painter: Painter, blob: blob }
})(window)
