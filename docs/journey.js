/* A small journey through nature. One black stage stays in place while the page scrolls, the scroll position is the clock.
   Every photo arrives in its own way: a window opens, down into the fog, light grows out of the dark, wind, a walk to the
   right through the snow, a lake turns around, a flight through branches, the moon rises, a firefly draws its line.
   Places in the photos are shares of their width and height (0 to 1). Moments are hundredths of a screen height. */

const walk = $("[data-walk]");
if (still) ready();
else {
  const { photos, parts, moon, trail, frames } = JSON.parse($("#walk").textContent);
  const FIRE = 1168, MOON = 1364, NIGHT = 1520, LENGTH = 1720, TAU = Math.PI * 2; // where the last scenes begin
  const stage = make("div", "walk__stage"), cue = make("div", "cue"), scenes = [];
  let W = 1, H = 1, unit = 1, top = 0, end = 1, time = 0;
  const tallStage = () => W < H;
  const smooth = (v, a, b) => ease(part(v, a, b));

  /* one photo, or one layer of a photo, that can be put anywhere at any size */
  class Layer {
    constructor(photo, zoom = 1) { this.photo = photo; this.zoom = zoom; this.ratio = photo.w / photo.h; }
    async load(onProgress) {
      this.el = await loadPhoto(this.photo, wanted(this.photo, W, H, this.zoom), onProgress);
      this.size();
    }
    size() { if (this.el) this.el.style.width = `${this.base = Math.ceil(this.cover)}px`; }
    get cover() { return Math.max(W, H * this.ratio); } // the width at which the photo just fills the stage
    put(w, x, y, turn = 0) {
      this.el.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)${turn ? ` rotate(${turn.toFixed(3)}deg)` : ""} scale(${(w / this.base).toFixed(5)})`;
    }
    /* w wide, with the point u, v of the photo at the place x, y; unless free, the photo keeps the stage filled */
    look(w, u, v, x = W / 2, y = H / 2, free = false) {
      const h = w / this.ratio, left = x - u * w, upper = y - v * h;
      this.put(w, free ? left : clamp(left, W - w, 0), free ? upper : clamp(upper, H - h, 0));
    }
  }
  const plate = (host, cls) => { const el = make("div", cls); host.append(el); return el; };

  /* light as in a darkroom: below 0 only the brightest parts are left, above 0 the photo burns out to white */
  const expose = (el, e) => {
    const on = Math.abs(e) > .004, grey = Math.round(255 * (e < 0 ? 1 + e : e));
    el.style.display = on ? "" : "none";
    if (!on) return;
    el.style.mixBlendMode = e < 0 ? "color-burn" : "color-dodge";
    el.style.backgroundColor = `rgb(${grey},${grey},${grey})`;
  };

  /* a scene is visible between two moments; its photos are fetched a few screens before */
  const scene = (from, to, layers, setup, draw) => {
    const el = plate(stage, "scene"), s = { el, from, to, layers, draw, more: {} };
    s.load = async onProgress => {
      await Promise.all(layers.map(l => l.load(onProgress)));
      el.append(...layers.map(l => l.el));
      s.more = await setup?.(el) ?? {};
      s.ready = true;
      view.wake();
    };
    scenes.push(s);
    return s;
  };

  /* 1. a window in the dark opens onto a sea of clouds */
  let horizon = 0;
  const clouds = new Layer(photos["wolken-panorama"], 1.1);
  scene(-1, 132, [clouds], null, (t, { el }) => {
    const open = smooth(t, 3, 76), high = H * (tallStage() ? .55 : .62), wide = Math.min(high * .72, W * .72);
    const w = mix(wide, W, open), h = mix(high, H, open), x = (W - w) / 2, y = mix(H * .465, H / 2, open) - h / 2;
    el.style.clipPath = open < 1 ? `inset(${y.toFixed(1)}px ${x.toFixed(1)}px ${(H - y - h).toFixed(1)}px)` : "none";
    const size = clouds.cover * mix(1.22, 1.05, open), drift = Math.sin(time / 5200) * 16 * (1 - open);
    clouds.look(size, mix(.6, tallStage() ? .5 : .5, open) + part(t, 40, 130) * (tallStage() ? .1 : 0), .5, W / 2 + drift, H / 2 - Math.cos(time / 6400) * 8 * (1 - open));
    horizon = H / 2 - .02 * size / clouds.ratio;
    return open < 1;
  });

  /* 2. down into the fog of the Black Forest, until the firs in front cover everything */
  const fog = new Layer(photos["nebel-schwarzwald"], 1.2), firs = new Layer(parts["nebel-schwarzwald"].tannen, 1.2);
  scene(98, 300, [fog, firs], el => ({ floor: plate(el, "black") }), (t, { el, more }) => {
    const w = Math.max(W, H * (tallStage() ? 1.5 : 1.3) * fog.ratio), h = w / fog.ratio, x = clamp(W / 2 - .64 * w, W - w, 0);
    const q = part(t, 112, 290), y = mix(horizon - .418 * h, H - h, q);
    const last = -(H - .2 * h) - .03 * h, front = y + (2 * last + .2 * h) * q * q - (.3 * h + last) * q + .1 * h; // exactly her photo halfway
    el.style.opacity = smooth(t, 98, 128);
    fog.put(w, x, y);
    firs.put(w, x, front);
    more.floor.style.transform = `translate3d(0,${(front + h * .82).toFixed(1)}px,0)`; // the firs go over into black
  });

  /* 3. the light in the forest: first only the light is there, then the forest; we walk into the light */
  const wood = new Layer(photos["wald-licht"], 1.5);
  scene(284, 482, [wood], el => ({ light: plate(el, "light"), white: plate(el, "white") }), (t, { el, more }) => {
    const up = smooth(t, 300, 402), near = part(t, 392, 482);
    const w = wood.cover * (tallStage() ? 1.22 : 1.02) * mix(1.12, 1, up) * Math.exp(1.25 * near ** 1.6);
    wood.look(w, mix(.58, .765, up), mix(.86, .26, up));
    el.style.opacity = part(t, 284, 296);
    expose(more.light, t < 380 ? -((1 - part(t, 286, 344)) ** 1.25) : part(t, 418, 474) ** 1.4 * .96);
    more.white.style.opacity = smooth(t, 446, 477).toFixed(3);
  });

  /* 4. out of the white: a dandelion. The scroll wheel is the wind. A film of single frames, neighbours melt into each other */
  const reel = { w: frames.w, h: frames.h, blobs: [], maps: new Map(), shown: -1 };
  const panel = () => (tallStage() ? W : Math.min(W, H * .75)); // on a wide screen the film stands in a tall window
  const fetchFrame = async url => {
    try { return await (await fetch(url)).blob(); }
    catch { const img = new Image(); img.src = url; await img.decode(); return img; } // the page was opened as a file, without a server
  };
  const fetchFrames = async () => {
    const some = navigator.connection?.saveData ? [0] : frames.files.keys(), queue = [...some];
    const worker = async () => { for (let i; (i = queue.shift()) !== undefined;) reel.blobs[i] = await fetchFrame(frames.files[i]).catch(() => null); };
    reel.blobs[0] = await fetchFrame(frames.files[queue.shift()]);
    await frameMap(0);
    Promise.all([worker(), worker(), worker(), worker()]).then(view.wake);
  };
  const frameMap = i => {
    if (!reel.blobs[i]) return null;
    if (!reel.maps.has(i)) {
      reel.maps.set(i, null);
      return createImageBitmap(reel.blobs[i]).then(map => { reel.maps.set(i, map); view.wake(); }, () => reel.maps.delete(i));
    }
    return reel.maps.get(i);
  };
  const showFrame = at => {
    const i = Math.floor(at), share = at - i;
    for (let n = Math.max(0, i - 5); n <= Math.min(frames.files.length - 1, i + 8); n++) frameMap(n);
    for (const [n, map] of reel.maps) if (map && (n < i - 9 || n > i + 12)) { map.close?.(); reel.maps.delete(n); }
    const a = reel.maps.get(i), b = reel.maps.get(i + 1);
    if (!(a instanceof ImageBitmap) || Math.abs(reel.shown - at) < .02) return;
    reel.shown = at;
    reel.pen.globalAlpha = 1;
    reel.pen.drawImage(a, 0, 0);
    if (b instanceof ImageBitmap && share > .02) { reel.pen.globalAlpha = share; reel.pen.drawImage(b, 0, 0); }
  };
  const HEAD = [.56, .535]; // the middle of the flower in the frames
  scene(474, 800, [], async el => {
    const canvas = make("canvas");
    Object.assign(canvas, { width: frames.w, height: frames.h });
    reel.pen = canvas.getContext("2d", { alpha: false });
    el.append(canvas);
    seeds.src = frames.seeds;
    await fetchFrames();
    return { canvas, light: plate(el, "light"), white: plate(el, "white") };
  }, (t, { el, more }) => {
    const back = 1 - (1 - part(t, 476, 580)) ** 2.2, narrow = smooth(t, 500, 584), p = mix(W, panel(), narrow), x = (W - p) / 2;
    const goal = Math.max(p, H * frames.w / frames.h), w = Math.exp(mix(Math.log(Math.max(W, H * .6) * 2.5), Math.log(goal), back)), h = w * frames.h / frames.w;
    const left = clamp(W / 2 - HEAD[0] * w, x + p - w, x), upper = clamp(H * .51 - HEAD[1] * h, H - h, 0), gone = shift(t);
    el.style.transform = `translate3d(${(-gone).toFixed(1)}px,0,0)`;
    el.style.clipPath = p < W ? `inset(0 ${x.toFixed(1)}px)` : "none";
    more.canvas.style.transform = `translate3d(${left.toFixed(2)}px,${upper.toFixed(2)}px,0) scale(${(w / frames.w).toFixed(5)})`;
    expose(more.light, .9 * (1 - part(t, 478, 536)) ** 1.6);
    more.white.style.opacity = (1 - smooth(t, 476, 512)).toFixed(3);
    showFrame(clamp(part(t, 522, 668) * (frames.files.length - 1) + Math.sin(time / 620) * .55, 0, frames.files.length - 1.001));
    return true;
  });

  /* 5. the wind takes everything to the left, and it is winter. The two snow photos stand side by side and melt into each other */
  const gap = () => W * (tallStage() ? .16 : .1), SNOW = 1.26, MELT = .42;
  const snowWidth = () => H * SNOW * 1.5;
  const lakeFrom = () => W / 2 + panel() / 2 + gap() * 2 + snowWidth() * (2 - MELT);
  const run = p => { const a = .16; return p < a ? p * p / (2 * a * (1 - a)) : p < 1 - a ? (p - a / 2) / (1 - a) : 1 - (1 - p) ** 2 / (2 * a * (1 - a)); };
  const shift = t => run(part(t, 652, 968)) * lakeFrom();
  const tracks = new Layer(photos["schnee-spur"], SNOW), winter = new Layer(photos["schnee-tannen"], SNOW);
  scene(652, 968, [tracks, winter], el => { winter.el.style.maskImage = `linear-gradient(90deg, transparent, #000 ${MELT * 100}%)`; }, t => {
    const x = W / 2 + panel() / 2 + gap() - shift(t), w = snowWidth(), low = H - H * SNOW;
    tracks.put(w, x, 0);
    winter.put(w, x + w * (1 - MELT), low);
  });

  /* 6. a lake in autumn. What looks like the shore is its reflection: the world turns the right way up */
  const lake = new Layer(photos["see-pavillon"], 1.2), WATER = .545;
  scene(800, FIRE + 34, [lake], el => {
    const water = ripple(lake.el), swap = to => { to.style.width = lake.el.style.width; lake.el.replaceWith(to); lake.el = to; };
    if (water) {
      const plain = lake.el;
      water.canvas.addEventListener("webglcontextlost", () => { water.draw = () => {}; swap(plain); view.wake(); }); // then without waves
      swap(water.canvas);
    }
    return { water, light: plate(el, "light") };
  }, (t, { el, more }) => {
    const turn = 180 * (1 - smooth(t, 988, 1086)), r = turn * Math.PI / 180, far = smooth(t, 1080, 1136);
    const reach = Math.hypot(W, H) / 2, safe = Math.max(2 * reach, reach / (1 - WATER) * lake.ratio) * 1.01;
    const w = mix(safe, Math.max(lake.cover, tallStage() ? H * .92 : 0), far), h = w / lake.ratio, u = .515 * w, v = mix(WATER, .385, far) * h;
    el.style.transform = `translate3d(${(lakeFrom() - shift(t)).toFixed(1)}px,0,0)`;
    const x = W / 2 - (Math.cos(r) * u - Math.sin(r) * v), y = H / 2 - (Math.sin(r) * u + Math.cos(r) * v);
    if (turn) lake.put(w, x, y, turn); else lake.look(w, .515, mix(WATER, .385, far));
    more.water?.draw(time);
    expose(more.light, -.8 * smooth(t, FIRE - 14, FIRE + 28));
    return true;
  });

  /* 7. the last golden leaves become glowing clouds; we fly through the branches into the sky, and the sun goes down */
  const fire = new Layer(parts.feuerbaum.himmel, 1.4), tree = new Layer(parts.feuerbaum.vorn, 1.4);
  scene(FIRE, FIRE + 206, [fire, tree], el => ({ light: plate(el, "light") }), (at, { el, more }) => {
    const t = at - FIRE, fly = part(t, 58, 170), size = fire.cover * 1.02, u = .6, v = .585;
    const place = l => { const h = size / l.ratio; return [clamp(W / 2 - .63 * size, W - size, 0) + u * size, clamp(H / 2 - .5 * h, H - h, 0) + v * h]; };
    const [x, y] = place(fire), turn = fly ** 1.5;
    fire.look(size * (1 + .5 * fly ** 1.3), mix(u, .34, turn), mix(v, .27, turn), mix(x, W / 2, turn), mix(y, H / 2, turn));
    tree.look(size * Math.exp(2.1 * fly ** 1.7), u, v, x, mix(y, H * .62, fly), true);
    tree.el.style.opacity = (1 - part(fly, .74, .96)).toFixed(3);
    el.style.opacity = (smooth(t, 0, 30) * (1 - part(t, 190, 205))).toFixed(3);
    expose(more.light, t < 110 ? -.8 * (1 - part(t, 12, 60)) : -(part(t, 156, 204) ** 1.15));
  });

  /* 8. the moon comes up from behind the hill */
  const dusk = new Layer(parts.mondaufgang.himmel, 1.3), disc = new Layer(parts.mondaufgang.mond), hill = new Layer(parts.mondaufgang.berg, 1.3);
  scene(MOON, MOON + 170, [dusk, disc, hill], null, (at, { el }) => {
    const t = at - MOON;
    const [mu, mv] = moon.centre, [ru, rv] = moon.radius, zoom = smooth(t, 8, 118), size = dusk.cover * mix(1.75, 1, zoom), h = size / dusk.ratio;
    const down = part(t, 116, 168) ** 1.6 * H, y = mix(H * .7, clamp(H / 2 - mv * h, H - h, 0) + .6 * h, zoom) - down, x = W / 2;
    const rise = 1 - (1 - part(t, 14, 124)) ** 1.7;
    dusk.look(size, mu, .6, x, y, true);
    hill.look(size, mu, .6, x, y, true);
    const across = 2.1 * ru * size;
    disc.base = disc.photo.w;
    disc.el.style.width = `${disc.base}px`;
    disc.put(across, x - across / 2, y + (mix(.72, mv, rise) - .6 - 1.05 * rv) * h);
    el.style.opacity = smooth(t, 2, 34).toFixed(3);
  });

  /* 9. a firefly draws its line through the dark, then the town lights up behind the trees */
  const night = new Layer(parts.gluehwuermchen.nacht, 1.3), line = new Layer(parts.gluehwuermchen.spur, 1.3);
  scene(NIGHT, 9999, [night, line], el => { line.el.style.mixBlendMode = "lighten"; return { fly: plate(el, "firefly") }; }, (at, { more }) => {
    const t = at - NIGHT;
    const w = Math.max(W, H * (tallStage() ? 1.5 : 1.25) * night.ratio), h = w / night.ratio;
    const p = part(t, 10, 112), i = Math.min(trail.length - 2, Math.floor(p * (trail.length - 1))), s = p * (trail.length - 1) - i;
    const u = mix(trail[i][0], trail[i + 1][0], s), v = mix(trail[i][1], trail[i + 1][1], s), up = smooth(t, 74, 176);
    const x = clamp(W / 2 - mix(clamp(u, .1, .9), .5, up) * w, W - w, 0), y = clamp(H * .52 - mix(.7, .3, up) * h, H - h, 0);
    night.put(w, x, y);
    line.put(w, x, y);
    line.el.style.clipPath = `inset(0 ${((1 - u) * 100).toFixed(2)}% 0 0)`;
    night.el.style.opacity = smooth(t, 40, 150).toFixed(3);
    const glow = part(t, 2, 12) * (1 - part(t, 104, 114)) * (.82 + .18 * Math.sin(time / 170) * Math.sin(time / 610));
    more.fly.style.opacity = glow.toFixed(3);
    more.fly.style.transform = `translate3d(${(x + u * w).toFixed(1)}px,${(y + v * h).toFixed(1)}px,0)`;
    return t < 116;
  });

  /* the seeds leave the film on the left and fly on: they are cut out of her film too. Then it snows */
  const air = make("canvas", "air"), seeds = new Image(), TUFT = 76;
  const chance = (i, n) => { const x = Math.sin(i * 127.1 + n * 311.7) * 43758.5453; return x - Math.floor(x); }; // the same wind every time
  const SEEDS = Array.from({ length: 64 }, (_, i) => ({ at: 572 + chance(i, 1) ** 1.5 * 74, y: chance(i, 2), size: .55 + chance(i, 3) ** 3 * 1.5, fast: .7 + chance(i, 4) * 1.1, lift: chance(i, 5) - .32, sway: chance(i, 6) * TAU, kind: i % 12 }));
  const FLAKES = Array.from({ length: 150 }, (_, i) => ({ x: chance(i, 7), y: chance(i, 8), depth: .3 + chance(i, 9) ** 2 * 1.4, sway: chance(i, 10) * TAU }));
  const flake = make("canvas");
  {
    const n = flake.width = flake.height = 64, pen = flake.getContext("2d"), g = pen.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    g.addColorStop(0, "rgba(255,255,255,.95)"); g.addColorStop(.35, "rgba(255,255,255,.7)"); g.addColorStop(1, "rgba(255,255,255,0)");
    pen.fillStyle = g; pen.fillRect(0, 0, n, n);
  }
  const blow = t => {
    const on = t > 560 && t < 960 && reel.pen;
    air.style.visibility = on ? "visible" : "hidden";
    if (!on) return false;
    const pen = air.pen ??= air.getContext("2d"), k = Math.min(sharp(), 1.5), big = Math.min(W, H) / 900 + .25;
    if (air.width !== Math.round(W * k) || air.height !== Math.round(H * k)) { air.width = Math.round(W * k); air.height = Math.round(H * k); }
    pen.setTransform(k, 0, 0, k, 0, 0);
    pen.clearRect(0, 0, W, H);
    const edge = (W - panel()) / 2 - shift(t), scale = Math.max(panel(), H * frames.w / frames.h) / frames.w;
    if (edge > 0) {
      pen.save();
      pen.beginPath(); pen.rect(0, 0, edge, H); pen.clip();
      for (const s of SEEDS) {
        const age = t - s.at, n = TUFT * scale * s.size, x = edge + n * .4 - age * s.fast * .0085 * W;
        if (age < 0 || x < -n) continue;
        const wave = Math.sin(age * .06 + s.sway + time / 1100), y = H * (.3 + .36 * s.y) - age * s.lift * .0036 * H + wave * 12;
        pen.globalAlpha = s.size > 1.4 ? .55 : .95;
        pen.setTransform(k, 0, 0, k, x * k, y * k);
        pen.rotate(wave * .4 - age * .012 * s.fast);
        pen.drawImage(seeds, s.kind * TUFT, 0, TUFT, TUFT, -n / 2, -n / 2, n, n);
      }
      pen.restore();
    }
    pen.setTransform(k, 0, 0, k, 0, 0);
    const snow = smooth(t, 655, 750) * (1 - smooth(t, 880, 950)), wrap = (v, size) => ((v % size) + size) % size - 40;
    if (snow > 0) for (const f of FLAKES) {
      const n = (3 + 9 * f.depth) * big;
      pen.globalAlpha = snow * (.95 - f.depth * .3);
      pen.drawImage(flake, wrap(f.x * 4000 - shift(t) * (.75 + f.depth * .7) - time * .03 * f.depth, W + 80), wrap(f.y * 3000 + time * (.028 + .05 * f.depth) + Math.sin(time / 900 + f.sway) * 12, H + 80), n, n);
    }
    return true;
  };

  /* the lake: small waves in the part below the shore */
  function ripple(img) {
    const canvas = make("canvas"), gl = canvas.getContext("webgl", { antialias: false, alpha: false });
    if (!gl) return null;
    canvas.width = Math.min(img.naturalWidth, 1440);
    canvas.height = Math.round(canvas.width * img.naturalHeight / img.naturalWidth);
    const shader = (type, code) => { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(program, s); };
    const program = gl.createProgram();
    shader(gl.VERTEX_SHADER, "attribute vec2 p; varying vec2 at; void main() { at = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0, 1); }");
    shader(gl.FRAGMENT_SHADER, `precision highp float; varying vec2 at; uniform sampler2D photo; uniform float time;
      void main() {
        float d = max(0., (at.y - ${WATER.toFixed(3)}) / ${(1 - WATER).toFixed(3)}), far = 1. / (d + .16);
        float a = sin(far * 26. + time * 1.1 + sin(at.x * 9. + time * .35) * .9), b = sin(far * 41. - time * 1.5 + at.x * 13.);
        vec2 move = vec2(a * .0034 + b * .0016, a * .0016) * smoothstep(0., .1, d) * (.35 + d);
        gl_FragColor = texture2D(photo, at + move);
      }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img); } catch { return null; }
    gl.viewport(0, 0, canvas.width, canvas.height);
    const clock = gl.getUniformLocation(program, "time");
    return { canvas, draw(ms) { gl.uniform1f(clock, ms / 1000); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); } };
  }

  /* ---- the stage */
  const giveUp = () => { root.classList.add("still"); view.measure(); }; // no AVIF, no connection: the calm column of photos
  stage.append(air, cue);
  const spoken = make("ol", "sr");
  spoken.append(...[...Object.values(photos), frames].map(p => Object.assign(make("li"), { textContent: p.alt })));
  walk.style.setProperty("--steps", LENGTH);
  walk.append(stage, spoken);
  view.measures.push(() => {
    W = stage.clientWidth; H = stage.clientHeight; top = topOf(walk);
    end = top + walk.offsetHeight;
    unit = (end - top - H) / LENGTH;
    for (const s of scenes) for (const l of s.layers) l.size();
  });
  view.parts.push((v, clock) => {
    if (v.soft > end) return false;
    const t = (v.soft - top) / unit;
    let busy = false;
    time = clock;
    for (const s of scenes) {
      if (!s.asked && t > s.from - 430 && root.classList.contains("ready")) { s.asked = true; s.load().catch(giveUp); }
      const on = s.ready && t >= s.from && t <= s.to;
      if (on !== s.on) s.el.classList.toggle("is-on", s.on = on);
      if (on && s.draw(t, s)) busy = true;
    }
    if (blow(t)) busy = true;
    cue.style.opacity = (1 - part(t, 2, 22)).toFixed(3);
    return busy && !document.hidden;
  });
  view.measure();
  scenes[0].asked = true;
  scenes[0].load(progress).catch(giveUp).finally(ready);
}
