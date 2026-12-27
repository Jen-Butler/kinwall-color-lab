// wet.js: wet paint on the graphics chip. A thick fluid carries every paint across a fine grid, so
// stirring folds colors into thin marbled streaks, drops shoulder each other aside as they land, and
// the knife leaves ridges. Then it's lit like oil paint under a studio window.
// It works like Board in board.js (same units, same names), which takes over where WebGL2 can't do this.
// How much of each paint there is lives in amounts; the picture never changes the color a mix comes to.
;(function (root) {
  'use strict'
  var C = root.Color, N = C.PAINTS.length, DROP = 19, KNIFE = 18, REACH = 33, NEAR = 4.6, COARSE = 48, UNDOS = 10, LAND = 26
  var AREA = Math.PI * DROP * DROP * 1.05 // how much board one drop covers

  // ---------- Shaders ----------
  // Paints 0-3 are in texture a, 4-7 in b, 8 in c.r. c.g is the marks left by the knife.
  // Added up, a square's paints are its thickness: 0 is bare board, 1 is a good layer.
  var HEAD = '#version 300 es\nprecision highp float; precision highp sampler2D; in vec2 at; uniform vec2 size;\n'
  var VERT = '#version 300 es\nin vec2 p; uniform float flip; out vec2 at; void main() { at = p * .5 + .5; if (flip > 0.) at.y = 1. - at.y; gl_Position = vec4(p, 0., 1.); }'
  var OUT3 = 'layout(location=0) out vec4 oa; layout(location=1) out vec4 ob; layout(location=2) out vec4 oc; uniform sampler2D a, b, c;\n'
  var NOISE = 'float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }\n' +
    'float comb(float x) { float i = floor(x), f = x - i; f = f * f * (3. - 2. * f); return mix(hash(i), hash(i + 1.), f); }\n'
  // How paint flows round the blade. Under it, it's dragged along in one piece; beside it, it slides back
  // to close up behind. Exactly as much flows into every spot as out of it, so none is lost or made.
  var BLADE = 'uniform vec4 blade; uniform float down, hold;\n' + // from here to there; is the knife on the board?
    'float grip(vec2 q, float r) { vec2 d = blade.zw - blade.xy; float t = clamp(dot(q - blade.xy, d) / max(dot(d, d), 1e-4), 0., 1.); return down * (1. - smoothstep(.3, 1., distance(q, blade.xy + d * t) / r)); }\n' +
    'vec2 flow(vec2 q, vec2 mid, vec2 d) { vec2 r = q - mid; float l = length(r) / ' + REACH.toFixed(1) + '; if (l >= 1.) return vec2(0.); float x = max(0., (l - .22) / .78), f = 1. - x * x * (3. - 2. * x), g = l > .22 ? -6. * x * (1. - x) / .78 : 0.;' +
    ' return hold * (d * f + g / max(l, .01) / ' + (REACH * REACH).toFixed(1) + ' * (d.x * r.y - d.y * r.x) * vec2(r.y, -r.x)); }\n'
  var DROPS = 'uniform vec4 drops[4];\n' // where, how far it has spread, how far it had a moment ago

  var SHADERS = {
    // Carry the paint along. Read through a sharp curve, so streaks stay streaks instead of blurring away.
    carry: HEAD + OUT3 + BLADE + DROPS + NOISE +
      'uniform vec2 dots; uniform float blend, pots[36], spread, turn, all[9];\n' +
      'vec4 crisp(sampler2D t, vec2 uv) {' +
      '  vec2 q = uv * dots - .5, i = floor(q), f = q - i, w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f), w12 = w1 + w2;' +
      '  vec2 p0 = (i - .5) / dots, p3 = (i + 2.5) / dots, p12 = (i + .5 + w2 / w12) / dots;' +
      '  vec4 s = texture(t, vec2(p12.x, p0.y)) * w12.x * w0.y + texture(t, vec2(p0.x, p12.y)) * w0.x * w12.y + texture(t, p12) * w12.x * w12.y + texture(t, vec2(p3.x, p12.y)) * w3.x * w12.y + texture(t, vec2(p12.x, p3.y)) * w12.x * w3.y;' +
      '  s /= w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;' +
      '  ivec2 j = ivec2(i), m = ivec2(dots) - 1; vec4 A = texelFetch(t, clamp(j, ivec2(0), m), 0), B = texelFetch(t, clamp(j + ivec2(1, 0), ivec2(0), m), 0), D = texelFetch(t, clamp(j + ivec2(0, 1), ivec2(0), m), 0), E = texelFetch(t, clamp(j + 1, ivec2(0), m), 0);' +
      '  return clamp(s, min(min(A, B), min(D, E)), max(max(A, B), max(D, E)));' +
      '}\n' +
      'void main() {' +
      '  vec2 q = at * size, p = q, dir = blade.zw - blade.xy; float far = length(dir), g = grip(q, ' + KNIFE + '.);' +
      '  float lane = 0.; if (far > .01) { dir /= far; lane = dot(q - blade.zw, vec2(-dir.y, dir.x)); }' +
      '  float teeth = comb(lane * .42 + 40.) * .65 + comb(lane * 1.05 + 90.) * .35;' + // the blade drags some lanes harder than others
      '  if (down > 0. && far > .001) {' + // trace back to where this spot's paint was
      '    vec2 d = blade.zw - blade.xy, h = q - .5 * flow(q, blade.zw, d); vec2 w = min(q, size - q);' +
      '    p -= flow(h, (blade.xy + blade.zw) * .5, d) * (1. + (teeth - .5) * .7 * g) * smoothstep(0., 9., min(w.x, w.y)); }' +
      '  for (int i = 0; i < 4; i++) if (drops[i].z > 0.) {' + // a landing drop shoulders the rest outward
      '    vec2 d = p - drops[i].xy; float l = dot(d, d), z = drops[i].z * drops[i].z; if (l > z) p = drops[i].xy + d * sqrt(1. - (z - drops[i].w * drops[i].w) / l); }' +
      '  vec2 v = q - p;' +
      '  if (dot(v, v) < 1e-6) { ivec2 j = ivec2(gl_FragCoord.xy); oa = texelFetch(a, j, 0); ob = texelFetch(b, j, 0); oc = texelFetch(c, j, 0); }' +
      '  else {' +
      '    vec2 from = at - v / size;' +
      '    oa = crisp(a, from); ob = crisp(b, from); oc = vec4(crisp(c, from).rg, 0., 0.);' +
      '    float soft = g * min(1., far * .4) * blend;' + // worked paint blends a little
      '    if (soft > .001) { vec2 s = spread / size; vec2 x = vec2(s.x, 0.), y = vec2(0., s.y);' +
      '      oa = mix(oa, (texture(a, from + x) + texture(a, from - x) + texture(a, from + y) + texture(a, from - y)) * .25, soft);' +
      '      ob = mix(ob, (texture(b, from + x) + texture(b, from - x) + texture(b, from + y) + texture(b, from - y)) * .25, soft);' +
      '      oc.r = mix(oc.r, (texture(c, from + x).r + texture(c, from - x).r + texture(c, from + y).r + texture(c, from - y).r) * .25, soft); }' +
      '    float m = dot(oa, vec4(1.)) + dot(ob, vec4(1.)) + oc.r, k = 1.;' +
      '    if (turn > 0.) { float part = turn * (.15 + .85 * g) * min(1., far * .4);' + // well-stirred paint turns toward the finished color, stroke by stroke
      '      oa = mix(oa, m * vec4(all[0], all[1], all[2], all[3]), part); ob = mix(ob, m * vec4(all[4], all[5], all[6], all[7]), part); oc.r = mix(oc.r, m * all[8], part); }' +
      '    if (m > 1.2) k = 1.2 / m;' +
      '    if (m < .004) k = 0.;' +
      '    oa *= k; ob *= k; oc.r *= k;' +
      // It ploughs a furrow: scraped low and combed in the middle, with the paint banked up along both sides.
      '    float side = abs(lane) / ' + KNIFE + '., ridge = (teeth - .5) * 2.2 - .5 + 1.9 * smoothstep(.45, .72, side) * smoothstep(1., .8, side);' +
      '    oc.g = mix(oc.g * .998, ridge, smoothstep(0., .5, g) * min(1., far * .35) * .6);' +
      '  }' +
      '  for (int i = 0; i < 4; i++) if (drops[i].z > 0.) {' +
      '    vec2 d = q - drops[i].xy; float an = atan(d.y, d.x), rim = drops[i].z * (1. + .03 * sin(an * 2. + drops[i].x) + .02 * sin(an * 5. + drops[i].y)), t = length(d) / rim;' +
      '    float in1 = smoothstep(1.03, .93, t); if (in1 <= 0.) continue;' +
      '    oa = mix(oa, vec4(pots[i * 9], pots[i * 9 + 1], pots[i * 9 + 2], pots[i * 9 + 3]) * 1.08, in1); ob = mix(ob, vec4(pots[i * 9 + 4], pots[i * 9 + 5], pots[i * 9 + 6], pots[i * 9 + 7]) * 1.08, in1); oc.r = mix(oc.r, pots[i * 9 + 8] * 1.08, in1);' +
      '    float curl = cos(t * 10. - an) * smoothstep(0., .25, t) * smoothstep(1., .55, t);' + // the curl of a squeezed-out drop
      '    oc.g = mix(oc.g, curl * 1.3 + 1.1 * exp(-t * t * 26.), in1);' +
      '  }' +
      '}',
    // A softened copy of every paint, for gather: shrink it, then blur it across and down.
    shrink: HEAD + OUT3 + 'uniform vec2 dot1; void main() { oa = ob = oc = vec4(0.); for (int i = 0; i < 4; i++) { vec2 u = at + dot1 * (vec2(i & 1, i >> 1) - .5) * .5; oa += texture(a, u); ob += texture(b, u); oc += texture(c, u); } oa *= .25; ob *= .25; oc *= .25; }',
    spread: HEAD + OUT3 + 'uniform vec2 way; void main() { oa = ob = oc = vec4(0.); float n = 0.; for (int i = -5; i <= 5; i++) { float x = float(i) / 5., w = exp(-x * x * 2.); vec2 u = at + way * x * ' + NEAR.toFixed(1) + '; oa += w * texture(a, u); ob += w * texture(b, u); oc += w * texture(c, u); n += w; } oa /= n; ob /= n; oc /= n; }',
    // How much paint there is in all: the average thickness, worked out in two goes (16 by 16, then one).
    weigh: HEAD + 'out vec4 o; uniform sampler2D a, b, c; void main() { float m = 0.; for (int y = 0; y < 6; y++) for (int x = 0; x < 8; x++) { vec2 u = at + (vec2(x, y) + .5 - vec2(4., 3.)) / vec2(8., 6.) / 16.; m += dot(texture(a, u), vec4(1.)) + dot(texture(b, u), vec4(1.)) + texture(c, u).r; } o = vec4(m / 48., 0., 0., 1.); }',
    add: HEAD + 'out vec4 o; uniform sampler2D a; void main() { float m = 0.; for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++) m += texelFetch(a, ivec2(x, y), 0).r; o = vec4(m / 256., 0., 0., 1.); }',
    // Thick paint barely pulls itself together: slits close, crumbs are drawn in and ragged edges round
    // off, but a stroke keeps its shape. Reach further (NEAR) or pull harder and it runs like water.
    gather: HEAD + OUT3 + 'uniform sampler2D a2, b2, c2, sum; uniform float want, rate, sand; uniform vec2 dots; void main() {' +
      'vec4 A = texture(a, at), B = texture(b, at), D = texture(c, at), A2 = texture(a2, at), B2 = texture(b2, at), D2 = texture(c2, at);' +
      'float m = dot(A, vec4(1.)) + dot(B, vec4(1.)) + D.r, soft = dot(A2, vec4(1.)) + dot(B2, vec4(1.)) + D2.r;' +
      'vec2 e = 1.5 / dots; D.g = mix(D.g, (texture(c, at + vec2(e.x, 0.)).g + texture(c, at - vec2(e.x, 0.)).g + texture(c, at + vec2(0., e.y)).g + texture(c, at - vec2(0., e.y)).g) * .25, sand);' + // no roughness finer than a ridge
      // Half covered is an edge that stays put. With less paint than there should be the edge moves out, with more, in.
      'float level = clamp(.5 + (texelFetch(sum, ivec2(0), 0).r / want - 1.) * .9, .25, .7);' +
      'float now = mix(m, smoothstep(level - .2, level + .2, soft), rate); if (soft < .02 || now < .004) { oa = ob = oc = vec4(0.); return; }' +
      'float own = smoothstep(.1, .45, m), x = own / max(m, .01), y = (1. - own) / soft; oa = (A * x + A2 * y) * now; ob = (B * x + B2 * y) * now; oc = vec4((D.r * x + D2.r * y) * now, D.g * mix(.8, 1., own), 0., 0.); }',
    copy: HEAD + OUT3 + 'void main() { oa = texture(a, at); ob = texture(b, at); oc = texture(c, at); }',
    // Every square drifts toward the finished mix.
    settle: HEAD + OUT3 + 'uniform float share, swirl, all[9]; void main() { oa = texture(a, at); ob = texture(b, at); oc = texture(c, at); float m = dot(oa, vec4(1.)) + dot(ob, vec4(1.)) + oc.r;' +
      'oa = mix(oa, m * vec4(all[0], all[1], all[2], all[3]), share); ob = mix(ob, m * vec4(all[4], all[5], all[6], all[7]), share); oc.r = mix(oc.r, m * all[8], share);' +
      // Stirring it for you ends in one wide swirl. Your own knife marks stay as you left them.
      'vec2 d = (at - .5) * size; float l = length(d); oc.g = mix(oc.g, 1.35 * cos(l * .42 - atan(d.y, d.x)) * smoothstep(1., 7., l) + 1.1 * exp(-l * l * .07), swirl); }',
    // A small copy to read back: which paints are where, and is it mixed yet?
    coarse: HEAD + OUT3 + 'void main() { oa = ob = oc = vec4(0.); for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) { vec2 u = at + (vec2(x, y) - 3.5) / 8. / ' + COARSE + '.; oa += texture(a, u); ob += texture(b, u); oc += texture(c, u); } oa /= 64.; ob /= 64.; oc /= 64.; }',
    // What color each square is (the same sums as mixInto in color.js), as light, not screen numbers.
    tint: HEAD + 'layout(location=0) out vec4 color; layout(location=1) out vec4 body; uniform sampler2D a, b, c; uniform vec4 soak[36], toR[4], toG[4], toB[4]; uniform float pull[9]; void main() {' +
      'vec4 A = texture(a, at), B = texture(b, at), D = texture(c, at); float p[9] = float[9](A.x, A.y, A.z, A.w, B.x, B.y, B.z, B.w, D.x);' +
      'float m = 0., w = 0.; vec4 k0 = vec4(0.), k1 = k0, k2 = k0, k3 = k0;' +
      'for (int i = 0; i < 9; i++) { m += p[i]; float s = p[i] * pull[i]; w += s; k0 += s * soak[i * 4]; k1 += s * soak[i * 4 + 1]; k2 += s * soak[i * 4 + 2]; k3 += s * soak[i * 4 + 3]; }' +
      'body = vec4(m, D.g, 0., 1.); if (m < .003) { color = vec4(0.); return; }' +
      'k0 /= w; k1 /= w; k2 /= w; k3 /= w; k0 = 1. + k0 - sqrt(k0 * k0 + 2. * k0); k1 = 1. + k1 - sqrt(k1 * k1 + 2. * k1); k2 = 1. + k2 - sqrt(k2 * k2 + 2. * k2); k3 = 1. + k3 - sqrt(k3 * k3 + 2. * k3);' +
      'vec3 l = vec3(dot(k0, toR[0]) + dot(k1, toR[1]) + dot(k2, toR[2]) + dot(k3, toR[3]), dot(k0, toG[0]) + dot(k1, toG[1]) + dot(k2, toG[2]) + dot(k3, toG[3]), dot(k0, toB[0]) + dot(k1, toB[1]) + dot(k2, toB[2]) + dot(k3, toB[3]));' +
      'float cover = min(1., m * 6.); color = vec4(clamp(l, 0., 1.) * cover, cover); }',
    // Where there's paint, softened: close up first, then from further off by softening that again.
    soft: HEAD + 'out vec4 o; uniform sampler2D body; uniform vec2 way; uniform float first; void main() { float s = 0., n = 0.;' +
      'for (int i = -8; i <= 8; i++) { float x = float(i) / 8., w = exp(-x * x * 2.2), v = texture(body, at + way * x).r; s += w * (first > 0. ? smoothstep(.12, .5, v) : v); n += w; } o = vec4(s / n, 0., 0., 1.); }',
    // The shape of the surface: rounded at the edges, thicker where it's piled, with the knife's marks.
    shape: HEAD + 'out vec4 o; uniform sampler2D body, blur, wide; uniform vec2 dots;' +
      'float high(vec2 u) { vec4 b = texture(body, u); vec2 s = vec2(texture(blur, u).r, texture(wide, u).r); float in1 = smoothstep(.6, 1., s.r); return 5.5 * sqrt(max(0., s.r * s.r * (3. - 2. * s.r))) + 3.4 * s.g + in1 * 2.7 * b.g; }' +
      'void main() { vec2 e = 1. / dots; if (texture(blur, at).r < .002) { o = vec4(0.); return; } o = vec4((high(at + vec2(e.x, 0.)) - high(at - vec2(e.x, 0.))) * .5 * dots.x / size.x, (high(at + vec2(0., e.y)) - high(at - vec2(0., e.y))) * .5 * dots.y / size.y, high(at), texture(body, at).r); }',
    // The picture. Level paint shows in exactly its own color, so colors can be judged fairly.
    look: HEAD + 'out vec4 o; uniform sampler2D color, form, blur, wide; uniform vec2 dots;' +
      'vec4 smooth4(sampler2D t, vec2 uv) { vec2 q = uv * dots - .5, i = floor(q), f = q - i, g = 1. - f, a = g * g * g / 6., b = 2. / 3. - f * f * (2. - f) / 2., c = 2. / 3. - g * g * (2. - g) / 2., d = f * f * f / 6., s0 = a + b, s1 = c + d, lo = (i - .5 + b / s0) / dots, hi = (i + 1.5 + d / s1) / dots;' +
      '  return (texture(t, lo) * s0.x + texture(t, vec2(hi.x, lo.y)) * s1.x) * s0.y + (texture(t, vec2(lo.x, hi.y)) * s0.x + texture(t, hi) * s1.x) * s1.y; }' +
      'float pane(vec2 r, vec2 mid, vec2 half2, float s) { vec2 d = smoothstep(half2 + s, half2 - s, abs(r - mid)); return d.x * d.y; }' +
      // The room reflected in the paint: a wide soft window up and to the left, a pale wall opposite.
      'float room(vec3 r) { vec2 q = r.xy; float w = pane(q, vec2(-.42, -.56), vec2(.24, .28), .3); return w + .16 * pane(q, vec2(.62, .5), vec2(.16, .42), .16) + .04 * smoothstep(.55, 1., length(q)); }' +
      'vec3 screen(vec3 c) { c = clamp(c, 0., 1.); return mix(12.92 * c, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }' +
      'void main() {' +
      '  vec2 soft = vec2(texture(blur, at).r, texture(wide, at).r); if (soft.g + soft.r < .003) { o = vec4(0.); return; }' + // bare board
      '  vec4 f = smooth4(form, at), t = texture(color, at); vec3 paint = t.rgb / max(t.a, .001);' +
      '  float cover = clamp((f.a - .3) / max(fwidth(f.a) * 1.2, .01) + .5, 0., 1.);' +
      '  vec3 sun = normalize(vec3(-.5, -.66, .95)), n = normalize(vec3(-f.xy * .8, 1.));' +
      // Walk toward the light: anything taller on the way throws a soft shadow.
      '  float base = cover * f.z, dark = 0.; vec2 step1 = sun.xy / size;' +
      '  for (int i = 1; i <= 14; i++) { float l = float(i) * .75; vec4 s = texture(form, at + step1 * l); float h = s.z * smoothstep(.15, .45, s.a); dark = max(dark, (h - base - l * sun.z) / (1.6 + l * .35)); }' +
      '  dark = clamp(dark, 0., 1.);' +
      '  float lit = dot(n, sun) / sun.z, hollow = clamp((soft.g * 3.4 + soft.r * 5.5 - f.z) * .1, 0., .35);' +
      '  float bright = (lit > 1. ? 1. + (lit - 1.) * .55 : mix(1., max(lit, 0.), .62)) * (1. - .42 * dark) * (1. - hollow);' +
      '  vec3 c = paint * bright; c = mix(c, paint * sqrt(max(paint, 0.)) * bright, clamp(1. - bright, 0., .6));' + // light that bounces around in the paint comes out richer
      '  vec3 r = reflect(vec3(0., 0., -1.), n); float edge = pow(1. - n.z, 3.);' +
      '  c += room(r) * (.3 + .5 * edge) * (1. - .7 * dark);' +
      '  float touch1 = smoothstep(.0, .55, soft.r) * .13 + soft.g * .08, shade = clamp(touch1 + dark * .16, 0., .3);' +
      '  vec3 spill = screen(paint * .35) * smoothstep(.0, .6, t.a);' +
      '  o = vec4(mix(spill * shade * .5, screen(c), cover), mix(shade, 1., cover)); }',
  }

  // ---------- Setting up ----------
  function link(gl, frag) {
    var prog = gl.createProgram()
    ;[[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]].forEach(function (s) {
      var sh = gl.createShader(s[0])
      gl.shaderSource(sh, s[1]); gl.compileShader(sh); gl.attachShader(prog, sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(sh))
    })
    gl.bindAttribLocation(prog, 0, 'p')
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'lost')
    var at = {}, n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS)
    for (var i = 0; i < n; i++) { var u = gl.getActiveUniform(prog, i); at[u.name.replace('[0]', '')] = { type: u.type, many: u.size > 1, at: gl.getUniformLocation(prog, u.name) } }
    return { prog: prog, at: at }
  }

  /** Paint on this canvas. w and h: the board's size in its own units. dots: how many squares the paint has. */
  function Wet(canvas, w, h, dots) {
    var self = this
    this.canvas = canvas
    this.amounts = new Float64Array(N)
    this.gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' })
    if (!this.gl) throw new Error('No WebGL2')
    this.dots = dots || 7e5
    this.turn = 0; this.path = []; this.landing = []; this.known = new Float32Array(COARSE * COARSE * N)
    this.setUp()
    this.resize(w, h)
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); self.lost = true })
    // A sleeping wall screen can lose its graphics. Lay the paint out again when they're back.
    canvas.addEventListener('webglcontextrestored', function () {
      var had = self.amounts.slice(), even = self.wasEven
      self.paint = self.other = self.pool = self.pool2 = self.tinted = self.form = self.blur = self.blur2 = self.wide = null // gone with the old graphics
      self.landing = []; self.path = []; self.drift = null
      self.lost = false; self.setUp(); self.resize(self.w, self.h)
      self.amounts.set(had)
      if (even) self.gather()
      else { self.amounts.fill(0); var nth = 0; had.forEach(function (n, p) { while (n-- > 0.01) self.drop(p, nth++) }) }
    })
  }
  var W = Wet.prototype
  W.setUp = function () {
    var gl = this.gl
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('No float textures')
    this.progs = {}
    for (var name in SHADERS) this.progs[name] = link(gl, SHADERS[name])
    gl.bindVertexArray(gl.createVertexArray())
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    this.small = this.target(COARSE, COARSE, 3); this.sums = this.target(16, 16, 1); this.sum = this.target(1, 1, 1)
    this.saved = []; this.savedAt = 0; this.reading = null; this.ink = null
    var m = C.model, soak = new Float32Array(144)
    soak.set(m.soak)
    this.model = { soak: soak, toR: m.toR, toG: m.toG, toB: m.toB, pull: m.strength }
  }
  /** Somewhere to draw to: so many textures of w by h squares. */
  W.target = function (w, h, count) {
    var gl = this.gl, t = { w: w, h: h, tex: [], fb: gl.createFramebuffer() }, list = []
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb)
    for (var i = 0; i < count; i++) {
      var x = gl.createTexture()
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, x)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, x, 0)
      t.tex.push(x); list.push(gl.COLOR_ATTACHMENT0 + i)
    }
    gl.drawBuffers(list)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error('Can’t draw to float textures')
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    return t
  }
  W.free = function (t) { if (!t) return; var gl = this.gl; t.tex.forEach(function (x) { gl.deleteTexture(x) }); gl.deleteFramebuffer(t.fb) }
  /** Run a shader over all of a target (null: the canvas). */
  W.run = function (name, to, set) {
    var gl = this.gl, p = this.progs[name], unit = 0
    gl.useProgram(p.prog)
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fb : null)
    gl.viewport(0, 0, to ? to.w : this.canvas.width, to ? to.h : this.canvas.height)
    set.size = [this.w, this.h]; set.flip = to ? 0 : 1
    for (var k in set) {
      var u = p.at[k], v = set[k]
      if (!u) continue
      if (u.type === gl.SAMPLER_2D) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v); gl.uniform1i(u.at, unit++) }
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.at, v)
      else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.at, v)
      else if (u.many) gl.uniform1fv(u.at, v)
      else gl.uniform1f(u.at, v)
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** Take a new shape, or a finer or coarser grid, keeping the paint. */
  W.resize = function (w, h, dots) {
    var old = this.paint, self = this
    this.w = w; this.h = h; this.dots = dots || this.dots
    var k = Math.sqrt(this.dots / (w * h)), gw = Math.round(w * k), gh = Math.round(h * k)
    ;[this.other, this.pool, this.pool2, this.tinted, this.form, this.blur, this.blur2, this.wide].forEach(function (t) { self.free(t) })
    var paint = this.target(gw, gh, 3)
    if (old && this.total()) this.run('copy', paint, { a: old.tex[0], b: old.tex[1], c: old.tex[2] })
    this.free(old)
    this.paint = paint; this.other = this.target(gw, gh, 3)
    this.pool = this.target(Math.round(w), Math.round(h), 3); this.pool2 = this.target(Math.round(w), Math.round(h), 3)
    this.tinted = this.target(gw, gh, 2); this.form = this.target(gw, gh, 1)
    this.wide = this.target(Math.round(gw / 2), Math.round(gh / 2), 1); this.blur = this.target(Math.round(gw / 2), Math.round(gh / 2), 1); this.blur2 = this.target(Math.round(gw / 2), Math.round(gh / 2), 1)
    this.fresh = true; this.awake = 0
  }
  W.swap = function (name) { var a = name, b = name === 'paint' ? 'other' : name + '2', t = this[a]; this[a] = this[b]; this[b] = t }

  // ---------- What Board does ----------
  W.total = function () { var t = 0; for (var i = 0; i < N; i++) t += this.amounts[i]; return t }
  W.kinds = function () { var n = 0; for (var i = 0; i < N; i++) if (this.amounts[i] > 0) n++; return n }
  W.clear = function () {
    var gl = this.gl
    this.amounts.fill(0); this.turn = 0; this.landing = []; this.path = []; this.drift = null; this.known.fill(0); this.wasEven = false; this.reading = null
    ;[this.paint, this.other, this.tinted].forEach(function (t) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.clear(gl.COLOR_BUFFER_BIT) })
    this.fresh = true; this.awake = 0
  }
  /** Remember how it looks now. Half as fine is plenty, and a small tablet has room for it. */
  W.snapshot = function () {
    var p = this.paint, w = Math.round(p.w * 0.6), h = Math.round(p.h * 0.6), i = this.savedAt++ % UNDOS, s = this.saved[i]
    if (!s || s.w !== w || s.h !== h) { this.free(s); s = this.saved[i] = this.target(w, h, 3) }
    this.run('copy', s, { a: p.tex[0], b: p.tex[1], c: p.tex[2] })
    return { at: i, amounts: this.amounts.slice(), even: this.wasEven, landing: this.landing.map(function (d) { return Object.assign({}, d) }) }
  }
  W.restore = function (snap) {
    var s = this.saved[snap.at]
    this.landing = snap.landing; this.path = []; this.reading = null
    this.amounts.set(snap.amounts); this.turn = 0; this.wasEven = snap.even
    if (s) this.run('copy', this.paint, { a: s.tex[0], b: s.tex[1], c: s.tex[2] })
    else if (this.total()) this.gather() // the graphics were lost in between
    this.drift = null; this.known.fill(0); this.stale = true; this.fresh = true; this.awake = 40
  }
  W.drop = function (paint, nth) {
    var r = 19 * Math.sqrt(nth), a = nth * 2.39996 + 0.6, wide = Math.sqrt(this.w / this.h)
    this.dropAt(paint, this.w / 2 + r * Math.cos(a) * wide, this.h / 2 + r * Math.sin(a) / wide)
  }
  /** A drop lands and spreads, pushing whatever is there out of its way. */
  W.dropAt = function (paint, x, y) {
    if (this.landing.length > 3) { this.landing[0].t = LAND - 1; this.step() } // tapping fast: the first one hurries up
    this.landing.push({ x: x, y: y, t: 0, big: DROP, pot: C.only(paint) })
    this.amounts[paint]++; this.turn = 0; this.stale = true; this.wasEven = false; this.awake = 40
  }
  W.half = function () { for (var i = 0; i < N; i++) this.amounts[i] /= 2; this.gather() }
  /** All of it in one round puddle, fully mixed. */
  W.gather = function () {
    var had = this.amounts.slice(), total = this.total()
    this.clear(); this.amounts.set(had)
    this.lay(this.w / 2, this.h / 2, Math.min(70, Math.max(9, DROP * Math.sqrt(total))), Array.prototype.map.call(had, function (a) { return a / total }))
    this.stale = true; this.wasEven = true
  }
  /** Put down a finished blob in one go. pot: each paint's share of it. */
  W.lay = function (x, y, big, pot) { this.landing = [{ x: x, y: y, t: LAND - 1, big: big, pot: pot }]; this.step() }
  /** Skip to the end of any drops still landing. */
  W.finish = function () { while (this.landing.length && !this.lost) this.step() }
  W.stir = function (x0, y0, x1, y1) { this.path.push([x0, y0, x1, y1]); this.awake = 10 }
  /** Each paint's part of the whole. */
  W.shares = function () { var total = this.total() || 1; return new Float32Array(Array.prototype.map.call(this.amounts, function (a) { return a / total })) }
  /** The better it's mixed (0 to 1), the more each stroke turns the paint toward its finished color. */
  W.ripen = function (even) { var t = Math.max(0, Math.min(1, (even - 0.2) / 0.4)); this.turn = Wet.TURN * t * t * (3 - 2 * t) }
  W.settle = function (share, swirl) {
    var total = this.total(), p = this.paint
    if (!total) return
    this.run('settle', this.other, { a: p.tex[0], b: p.tex[1], c: p.tex[2], share: share, swirl: swirl ? 0.1 : 0, all: this.shares() })
    this.swap('paint'); this.fresh = true; this.awake = Math.max(this.awake, 20)
    if (share === 1) this.wasEven = true
  }

  // ---------- Moving ----------
  /** One frame of movement. true: something moved. */
  W.move = function () {
    if (this.lost) return false
    this.collect()
    if (!this.path.length && !this.landing.length && this.awake <= 0) return false
    // Cut the knife's path into even steps, small enough that the paint keeps hold of it.
    var path = this.path, far = 0, i
    this.path = []
    path.forEach(function (s) { far += Math.hypot(s[2] - s[0], s[3] - s[1]) })
    var n = Math.max(1, Math.min(9, Math.ceil(far / 6)))
    if (far < 0.01) {
      // Thick paint creeps on a moment after the blade stops.
      var d = this.drift
      this.drift = null
      if (d) { d = [d[2], d[3], d[2] + (d[2] - d[0]) * 0.25, d[3] + (d[3] - d[1]) * 0.25]; if (Math.hypot(d[2] - d[0], d[3] - d[1]) > 0.1) this.drift = d }
      if (this.drift || this.landing.length) this.step(this.drift)
    }
    else {
      var each = far / n, from = path[0].slice(0, 2), walked = 0, done = 0
      for (i = 0; i < path.length; i++) {
        var s = path[i], len = Math.hypot(s[2] - s[0], s[3] - s[1])
        while (done < n - 1 && walked + len >= each * (done + 1)) {
          var t = (each * (done + 1) - walked) / (len || 1), to = [s[0] + (s[2] - s[0]) * t, s[1] + (s[3] - s[1]) * t]
          this.step([from[0], from[1], to[0], to[1]]); from = to; done++
        }
        walked += len
      }
      s = path[path.length - 1]
      this.drift = [from[0], from[1], s[2], s[3]]
      this.step(this.drift)
    }
    if (this.total()) this.pull(far > 0.01)
    this.awake--
    return true
  }
  /** Draw the paint together a little. */
  W.pull = function (moving) {
    var p = this.paint, l = this.pool, k = this.pool2
    this.run('shrink', l, { a: p.tex[0], b: p.tex[1], c: p.tex[2], dot1: [1 / l.w, 1 / l.h] })
    this.run('spread', k, { a: l.tex[0], b: l.tex[1], c: l.tex[2], way: [1 / this.w, 0] })
    this.run('spread', l, { a: k.tex[0], b: k.tex[1], c: k.tex[2], way: [0, 1 / this.h] })
    this.run('weigh', this.sums, { a: l.tex[0], b: l.tex[1], c: l.tex[2] }); this.run('add', this.sum, { a: this.sums.tex[0] })
    this.run('gather', this.other, { a: p.tex[0], b: p.tex[1], c: p.tex[2], a2: l.tex[0], b2: l.tex[1], c2: l.tex[2], dots: [p.w, p.h], sum: this.sum.tex[0], want: this.total() * AREA / this.w / this.h, rate: Wet.PULL, sand: moving ? 0.05 : 0 })
    this.swap('paint'); this.fresh = true
  }
  W.step = function (blade) {
    var p = this.paint, drops = new Float32Array(16), pots = new Float32Array(36)
    this.landing.forEach(function (d, i) {
      var was = d.t ? d.big * ease(d.t / LAND) : 0, now = d.big * ease(++d.t / LAND)
      drops.set([d.x, d.y, now, was], i * 4); pots.set(d.pot, i * 9)
    })
    this.run('carry', this.other, { a: p.tex[0], b: p.tex[1], c: p.tex[2], dots: [p.w, p.h], blade: blade || [0, 0, 0, 0], down: blade ? 1 : 0, hold: Wet.HOLD, blend: Wet.BLEND, spread: Wet.SPREAD, turn: blade ? this.turn : 0, all: this.shares(), drops: drops, pots: pots })
    this.swap('paint')
    this.landing = this.landing.filter(function (d) { return d.t < LAND })
    this.fresh = true
  }
  function ease(t) { t = 1 - Math.min(1, Math.max(0, t)); return 0.25 + 0.75 * (1 - t * t * t) }
  W.color = function () {
    var p = this.paint, m = this.model
    this.run('tint', this.tinted, { a: p.tex[0], b: p.tex[1], c: p.tex[2], soak: m.soak, toR: m.toR, toG: m.toG, toB: m.toB, pull: m.pull })
  }

  // ---------- Is it mixed? ----------
  /** Ask for a small copy of the board. It arrives a frame or two later, so nothing has to wait for it. */
  W.ask = function () {
    var gl = this.gl, p = this.paint, self = this
    this.run('coarse', this.small, { a: p.tex[0], b: p.tex[1], c: p.tex[2] })
    if (!this.ink) this.ink = [0, 1, 2].map(function () { var b = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.bufferData(gl.PIXEL_PACK_BUFFER, COARSE * COARSE * 16, gl.STREAM_READ); return b })
    this.ink.forEach(function (b, i) { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.readBuffer(gl.COLOR_ATTACHMENT0 + i); gl.readPixels(0, 0, COARSE, COARSE, gl.RGBA, gl.FLOAT, 0) })
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    self.reading = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush()
  }
  W.collect = function (now) {
    var gl = this.gl, raw = new Float32Array(COARSE * COARSE * 4), known = this.known
    if (!this.reading) return
    if (!now) { var s = gl.clientWaitSync(this.reading, 0, 0); if (s !== gl.ALREADY_SIGNALED && s !== gl.CONDITION_SATISFIED) return }
    gl.deleteSync(this.reading); this.reading = null
    this.ink.forEach(function (b, t) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, raw)
      for (var i = 0; i < COARSE * COARSE; i++) for (var k = 0; k < 4 && t * 4 + k < N; k++) known[i * N + t * 4 + k] = raw[i * 4 + k]
    })
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    this.stale = false
  }
  /** 0: nothing mixed yet. 1: the same all the way through. As of a moment ago. */
  W.evenness = function () {
    var total = this.total(), a = this.amounts, c = this.known, start = 0, off = 0, all = 0, p, m
    if (!total || this.stale && this.landing.length) return 0
    if (this.wasEven) return 1
    if (this.stale) { this.ask(); this.collect(true) } else if (!this.reading) this.ask()
    for (p = 0; p < N; p++) start += 2 * a[p] / total * (1 - a[p] / total)
    if (start < 1e-9) return 1
    // Judge against what's in view, since a drop's edges can lose a little.
    var seen = new Float64Array(N)
    for (var i = 0; i < c.length; i++) { seen[i % N] += c[i]; all += c[i] }
    if (!all) return 0
    for (i = 0; i < c.length; i += N) { m = 0; for (p = 0; p < N; p++) m += c[i + p]; if (m) for (p = 0; p < N; p++) off += Math.abs(c[i + p] - m * seen[p] / all) }
    return Math.max(0, 1 - off / all / start)
  }
  /** The color of the paint here as of a moment ago, or null where the board is bare. */
  W.colorAt = function (x, y) {
    var i = (Math.max(0, Math.min(COARSE - 1, Math.floor(y / this.h * COARSE))) * COARSE + Math.max(0, Math.min(COARSE - 1, Math.floor(x / this.w * COARSE)))) * N, m = 0
    if (!this.reading && !this.landing.length && this.total()) this.ask()
    for (var p = 0; p < N; p++) m += this.known[i + p]
    return m > 0.2 ? C.mixInto([0, 0, 0], this.known, i) : null
  }

  // ---------- Drawing ----------
  /** Draw it w by h pixels big, if anything changed since last time. */
  W.draw = function (w, h) {
    var c = this.canvas, b = this.tinted
    if (this.lost) return
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; this.fresh = true }
    if (!this.fresh) return
    this.fresh = false
    this.color()
    var self = this
    ;[[b.tex[1], this.blur, 4.2, 1], [this.blur.tex[0], this.wide, 15, 0]].forEach(function (s) {
      self.run('soft', self.blur2, { body: s[0], way: [s[2] / self.w, 0], first: s[3] })
      self.run('soft', s[1], { body: self.blur2.tex[0], way: [0, s[2] / self.h], first: 0 })
    })
    var dots = [this.paint.w, this.paint.h]
    this.run('shape', this.form, { body: b.tex[1], blur: this.blur.tex[0], wide: this.wide.tex[0], dots: dots })
    this.run('look', null, { color: b.tex[0], form: this.form.tex[0], blur: this.blur.tex[0], wide: this.wide.tex[0], dots: dots })
  }

  /** Real wet paint if this computer can, or null. */
  Wet.make = function (canvas, w, h, dots) {
    try { return new Wet(canvas, w, h, dots) } catch (e) { if (root.console) console.warn('Simple paint:', e.message); return null }
  }
  // How firmly the blade grips the paint, how fast worked paint blends, how fast it draws together.
  Wet.HOLD = 0.9; Wet.BLEND = 0.3; Wet.SPREAD = 2; Wet.TURN = 0.15; Wet.PULL = 0.2
  root.Wet = Wet
})(window)
