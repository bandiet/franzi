/* The movement on all pages. Without this file every page is a calm column of photos.
   One engine follows the scroll position (a little softer than the page itself) and moves what is on screen. */
const root = document.documentElement;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const make = (tag, cls) => Object.assign(document.createElement(tag), { className: cls ?? "" });
const pause = ms => new Promise(done => setTimeout(done, ms));
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const part = (v, a, b) => clamp((v - a) / (b - a)); // where v stands between a and b, from 0 to 1
const ease = t => t * t * (3 - 2 * t);
const still = root.classList.contains("still"); // the visitor wants less movement
const tall = matchMedia("(max-aspect-ratio: 1/1)");
const sharp = () => Math.min(devicePixelRatio || 1, 2);

/* ---------------------------------------------------------------- the engine */
const view = { y: scrollY, soft: scrollY, w: innerWidth, h: innerHeight, parts: [], measures: [] };
const phone = CSS.supports("-webkit-touch-callout", "none") && document.body.appendChild(make("i", "probe"));
const topOf = el => el.getBoundingClientRect().top + scrollY;
{
  let ticking = false, last = 0;
  const tick = now => {
    const dt = clamp(now - last, 1, 60);
    last = now;
    view.y = scrollY;
    view.soft += (view.y - view.soft) * (still ? 1 : 1 - Math.exp(-dt / 95));
    const rest = Math.abs(view.y - view.soft) < .4;
    if (rest) view.soft = view.y;
    let busy = false;
    for (const move of view.parts) if (move(view, now, dt)) busy = true;
    ticking = !rest || busy;
    if (ticking) requestAnimationFrame(tick);
  };
  view.wake = () => {
    if (ticking) return;
    ticking = true;
    last = performance.now() - 16;
    requestAnimationFrame(tick);
  };
  view.measure = () => {
    view.w = root.clientWidth;
    view.h = root.clientHeight; // not innerHeight, which changes whenever a phone hides its bars
    if (phone) { // Safari shows the page behind its bars, but does not count that part: --edge is what is missing at the bottom
      phone.style.height = "100lvh";
      const screens = [screen.width, screen.height].sort((a, b) => a - b), high = screens[+(innerHeight > innerWidth)];
      root.style.setProperty("--edge", `${Math.round(clamp((high - phone.offsetHeight) * .6, 0, 72))}px`);
      for (const stage of still ? [] : $$(".through__stage, .dance__stage, .walk__stage")) { // see "pin" in the style sheet
        const from = topOf(stage.parentNode);
        stage.style.setProperty("--from", `${from}px`);
        stage.style.setProperty("--to", `${from + stage.parentNode.offsetHeight - stage.offsetHeight}px`);
      }
    }
    for (const m of view.measures) m(view);
    view.wake();
  };
  addEventListener("scroll", view.wake, { passive: true });
  addEventListener("resize", view.measure);
  addEventListener("pageshow", () => { view.soft = scrollY; view.measure(); });
  new ResizeObserver(view.measure).observe(document.body);
}

/* ---------------------------------------------------------------- photos: choose the right size, show the progress */
const wanted = (photo, w, h, zoom = 1) => Math.max(w, h * photo.w / photo.h) * zoom * sharp(); // pixels needed to cover w x h
async function loadPhoto(photo, need = Infinity, progress) {
  const [, url, bytes] = photo.files.find(([w]) => w >= need * .92) ?? photo.files.at(-1);
  const show = async source => {
    const img = new Image();
    img.src = source;
    await img.decode();
    img.decoding = "sync"; // it is ready, so show it in the very next frame
    return img;
  };
  try {
    const answer = await fetch(url);
    if (!answer.ok) throw answer.status;
    if (!progress || !answer.body) return await show(URL.createObjectURL(await answer.blob()));
    const parts = [], reader = answer.body.getReader();
    for (let got = 0; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      progress((got += value.length) / bytes);
    }
    return await show(URL.createObjectURL(new Blob(parts, { type: "image/avif" })));
  } catch (problem) {
    for (const source of [url, photo.jpg]) { // the page was opened as a file, or the browser has no AVIF
      if (source) try { return await show(source); } catch { /* try the next one */ }
    }
    throw problem;
  }
}
const bar = $(".load");
const progress = share => bar?.style.setProperty("--p", clamp(share).toFixed(3));
const ready = () => { root.classList.add("ready"); view.measure(); };
if (bar) setTimeout(ready, 15000); // never keep anybody in the dark
const photoOf = el => JSON.parse(el.dataset.photo)[tall.matches ? "tall" : "wide"];

/* ---------------------------------------------------------------- start: one large photo, after a while the next */
const hero = $("[data-hero]");
if (hero) {
  const slides = $$(".slide", hero), box = $(".hero__slides", hero);
  let now = 0;
  const fill = async (slide, onProgress) => {
    const photo = photoOf(slide);
    if (slide.photo === photo.jpg) return;
    const img = await loadPhoto(photo, wanted(photo, hero.clientWidth, hero.clientHeight, 1.08), onProgress);
    img.alt = photo.alt;
    slide.replaceChildren(img);
    slide.photo = photo.jpg;
    slide.sky = skyOf(img);
  };
  const skyOf = img => { // the colour at the top edge of the photo: a phone shows it behind the clock, and the photo melts into it
    const canvas = make("canvas"), pen = canvas.getContext("2d", { willReadFrequently: true });
    canvas.width = 24; canvas.height = 2;
    pen.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight * .05, 0, 0, 24, 2);
    const data = pen.getImageData(0, 0, 24, 2).data;
    return [0, 1, 2].map(c => data.reduce((sum, v, i) => sum + (i % 4 === c ? v : 0), 0) / 48 * .72);
  };
  const zoom = (slide, from, to, duration, easing) => {
    if (!still) slide.firstChild?.animate([{ transform: `scale(${from})` }, { transform: `scale(${to})` }], { duration, easing, fill: "both" });
  };
  const playing = () => !document.hidden && scrollY < hero.clientHeight * .35 && !$("dialog[open]");
  const change = async next => {
    const old = slides[now], slide = slides[next];
    old.classList.remove("is-on", "is-first");
    old.classList.add("is-under");
    slide.classList.add("is-on");
    zoom(slide, ...(next % 2 ? [1, 1.09] : [1.09, 1]), 13000, "linear");
    now = next;
    paintSky(slide.sky);
    await pause(3100);
    old.classList.remove("is-under");
  };
  (async () => {
    await fill(slides[0], progress).catch(() => {});
    slides[0].classList.add("is-on", "is-first");
    paintSky(slides[0].sky);
    ready();
    zoom(slides[0], 1.16, 1, 9000, "cubic-bezier(.14, .62, .24, 1)");
    while (!still && slides.length > 1) {
      const next = (now + 1) % slides.length;
      await pause(3000);
      const loaded = await fill(slides[next]).then(() => true, () => false);
      await pause(4000);
      while (!playing()) await pause(500);
      if (loaded) await change(next);
    }
  })();
  tall.addEventListener("change", () => slides.forEach(s => s.photo && fill(s)));
  let height = 1;
  view.measures.push(() => { height = hero.clientHeight; });
  view.parts.push(v => {
    if (v.soft > height * 1.2) return;
    if (still) return;
    hero.melt = Math.min(v.soft * 1.1, height * .5); // its lower part melts into the wall below
    hero.style.setProperty("--melt", `${hero.melt.toFixed(1)}px`);
    box.style.transform = `translate3d(0,${(v.soft * .24).toFixed(1)}px,0)`;
  });
}

/* ---------------------------------------------------------------- frames: the photo moves behind its window */
{
  const frames = still ? [] : $$("[data-move]").map(el => ({ el, img: $("img", el) }));
  view.measures.push(() => {
    for (const f of frames) {
      const r = f.el.getBoundingClientRect();
      f.top = r.top + scrollY; f.h = r.height;
    }
  });
  view.parts.push(v => {
    for (const f of frames) {
      const top = f.top - v.soft;
      if (top > v.h * 1.25 || top + f.h < -v.h * .25) continue;
      const p = clamp((top + f.h / 2 - v.h / 2) / ((v.h + f.h) / 2), -1, 1);
      f.img.style.transform = `translate3d(0,${(-p * f.h * .088).toFixed(1)}px,0)`;
    }
  });
  const films = new IntersectionObserver(list => {
    for (const { target, isIntersecting } of list) if (isIntersecting) target.play().catch(() => {}); else target.pause();
  }, { rootMargin: "15% 0px" });
  if (!still) for (const film of $$("[data-film]")) films.observe(film);
}

/* ---------------------------------------------------------------- the walls: every part of the start page has its own colour, the light changes in between */
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const walls = $$("[data-ground]").map(el => ({ el, now: rgb(el.dataset.ground), wish: rgb(el.dataset.ground) }));
const sky = { now: [0, 0, 0], wish: [0, 0, 0] }; // above and behind the start photo
const paintWall = (el, hex) => { const w = walls.find(w => w.el === el); w.wish = rgb(hex); view.wake(); };
const paintSky = colour => { sky.wish = colour ?? [0, 0, 0]; view.wake(); };
if (walls.length) {
  const meta = $("meta[name=theme-color]");
  view.measures.push(() => { for (const w of walls) w.top = topOf(w.el); });
  view.parts.push((v, time, dt) => {
    let colour, busy = false;
    for (const w of [sky, ...walls]) {
      if (w.now.some((c, i) => Math.abs(c - w.wish[i]) > .5)) { // another start photo, or another month in the calendar
        w.now = w.now.map((c, i) => mix(c, w.wish[i], 1 - Math.exp(-dt / (w === sky ? 900 : 380))));
        busy = true;
      }
      if (w === sky) { colour = w.now; continue; }
      const light = ease(part(v.soft + v.h - w.top, v.h * .2, v.h * .7));
      colour = colour.map((c, i) => mix(c, w.now[i], light));
    }
    const text = `rgb(${colour.map(Math.round)})`;
    if (text === view.wall) return busy;
    view.day = colour[1] > 135;
    meta.content = view.wall = text;
    if (!view.cover) root.style.backgroundColor = text; // the ground itself, so a phone shows it behind its own bars too
    root.classList.toggle("is-day", view.day);
    return busy;
  });
}

/* ---------------------------------------------------------------- three words: they lie on the start photo, stop at the top, and the one of the part you are in is its heading */
const nav = $("[data-words]");
if (nav && !still) {
  const words = $$("a", nav).map(el => ({ el, target: document.getElementById(el.hash.slice(1)) }));
  const BASE = .9; // where the letters stand, as a share of their size
  let pad, row, gap, big, compact, small, stop, dock, photos = [], texts = [];
  view.measures.push(v => {
    const css = getComputedStyle(nav);
    pad = parseFloat(getComputedStyle($(".work")).paddingLeft);
    stop = parseFloat(css.top); row = parseFloat(css.fontSize);
    dock = hero.offsetHeight + parseFloat(css.marginTop) - stop;
    big = parseFloat(getComputedStyle(words[0].el).fontSize);
    compact = clamp(v.w * .021, 23, 31); small = clamp(v.w * .0125, 15, 18);
    for (const w of words) { w.wide = w.el.offsetWidth / big; w.top = topOf(w.target); }
    gap = Math.min(v.w * .045, 72, (v.w - pad * 2 - words.reduce((sum, w) => sum + w.wide * row, 0)) / 2);
    const place = (el, more) => { const r = el.getBoundingClientRect(); return { el, x: r.left, y: r.top + scrollY, w: r.width, h: r.height, ...more }; };
    photos = $$(".tile .frame, .shootings .frame, .cal__sheets").map(el => place(el, { ink: "#fff" }));
    photos.push(...$$(".story").map(el => place(el, { ink: "#15141d" })));
    texts = $$(".tile__name, .head p, .story__bars, .story__cards, .product__text > *, .turn").map(el => place(el));
  });
  view.parts.push(v => {
    const docked = ease(part(v.soft, dock * .3, dock)), at = v.soft;
    // how much a word is the heading (now), and how much of it is shown large
    const enter = words.map((w, i) => (i ? ease(part(at, w.top - v.h * .5, w.top - v.h * .12)) : 1));
    words.forEach((w, i) => {
      w.now = enter[i] * (1 - (enter[i + 1] ?? 0));
      const large = (i ? ease(part(at, w.top - v.h * .42, w.top - v.h * .02)) : 1) * (1 - ease(part(at, w.top + 4, w.top + 4 + (big - compact) * 1.35)));
      w.size = mix(row, mix(small, compact, w.now) + (big - compact) * large, docked);
    });
    const space = mix(gap, Math.max(14, compact * .85), docked), base = BASE * Math.max(...words.map(w => w.size));
    const total = words.reduce((sum, w) => sum + w.wide * w.size, space * 2), y0 = Math.max(stop, stop + dock - v.y);
    let x = mix((v.w - total) / 2, pad, docked), lowest = 0;
    for (const w of words) {
      const k = w.size / big, y = base - BASE * w.size, wide = w.wide * w.size;
      w.el.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${k.toFixed(4)})`;
      w.el.style.setProperty("--hit", `${(-13 / k).toFixed(1)}px ${(-space / 2 / k).toFixed(1)}px`);
      // the colour: what lies on a photo is white, letter by letter
      const under = photos.filter(p => p.x < x + wide && p.x + p.w > x && p.y - v.y < y0 + y + w.size && p.y + p.h - v.y > y0 + y);
      if (hero.offsetHeight - v.y > y0 + y) under.push({ x: 0, y: 0, w: v.w, h: hero.offsetHeight - (hero.melt ?? 0) * .5, ink: "#fff" });
      const key = under.length ? under.map(p => [p.ink, (p.x - x) / k, (p.y - v.y - y0 - y) / k, p.w / k, p.h / k].map(n => (n.toFixed ? n.toFixed(1) : n))) : [];
      const style = w.el.style;
      style.backgroundImage = [...key.map(p => `linear-gradient(${p[0]},${p[0]})`), "linear-gradient(var(--ink),var(--ink))"].join();
      style.backgroundPosition = [...key.map(p => `${p[1]}px ${p[2]}px`), "0 0"].join();
      style.backgroundSize = [...key.map(p => `${p[3]}px ${p[4]}px`), "100% 100%"].join();
      const lit = under.some(p => p.ink === "#fff" && p.x < x + wide * .5 && p.x + p.w > x + wide * .5 && p.y + p.h - v.y > y0 + y + w.size && p.y - v.y < y0 + y + w.size * .5);
      style.setProperty("--shade", lit ? .7 : 0);
      style.opacity = mix(1, mix(lit ? .95 : .66, 1, w.now), docked).toFixed(3);
      if (w.now > .5 && docked > .5) w.el.setAttribute("aria-current", "true"); else w.el.removeAttribute("aria-current");
      x += wide + space;
      lowest = Math.max(lowest, y0 + y + w.size);
    }
    // text that passes under the words dissolves before it reaches them
    for (const t of texts) {
      const cut = v.y + lowest + 2 - t.y, on = t.x < x - space && docked > .5 && cut > -30 && cut < t.h + 30;
      if (on || t.on) t.el.style.maskImage = on ? `linear-gradient(transparent ${cut.toFixed(1)}px, #000 ${(cut + 30).toFixed(1)}px)` : "";
      t.on = on;
    }
  });
  document.fonts?.ready.then(view.measure);
}

/* ---------------------------------------------------------------- quotes: one gives way to the next, like a story */
for (const box of $$("[data-story]")) {
  const bars = $$(".story__bars i", box), cards = $$(".quote", box);
  let now = 0, down = 0;
  const show = n => {
    now = (n + cards.length) % cards.length;
    bars.forEach((b, i) => { b.classList.toggle("is-done", i < now); b.classList.toggle("is-on", i === now); });
    cards.forEach((c, i) => c.classList.toggle("is-on", i === now));
  };
  show(0);
  box.classList.add("is-idle");
  new IntersectionObserver(([x]) => box.classList.toggle("is-idle", !x.isIntersecting), { threshold: .5 }).observe(box);
  box.addEventListener("animationend", e => { if (e.target === bars[now]) show(now + 1); });
  box.addEventListener("pointerdown", e => { down = e.timeStamp; box.classList.add("is-held"); }); // hold it to read on
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) box.addEventListener(type, () => box.classList.remove("is-held"));
  for (const b of $$("[data-step]", box)) b.addEventListener("click", e => {
    if (e.detail && e.timeStamp - down > 450) return; // it was held, not tapped
    const next = now + +b.dataset.step;
    if (next >= 0) show(next); else { bars[0].classList.remove("is-on"); box.offsetWidth; show(0); }
  });
}

/* ---------------------------------------------------------------- shop: products side by side */
const shop = $("[data-shop]");
if (shop) {
  const shelf = $("[data-shelf]", shop), products = $$(".product", shelf), ways = $$("[data-go]", shop);
  const wall = colour => paintWall(shop, colour);
  let shown = 0;

  const go = (i, focus) => {
    shown = clamp(i, 0, products.length - 1);
    shelf.style.transform = shown ? `translateX(${-100 * shown}%)` : "";
    products.forEach((p, n) => { p.inert = n !== shown; });
    ways.forEach((b, n) => { b.hidden = n === shown; b.classList.toggle("is-back", n < shown); });
    wall(products[shown].wall ?? shop.dataset.ground);
    if (focus) ways.find(b => !b.hidden)?.focus({ preventScroll: true });
  };
  ways.forEach((b, n) => b.addEventListener("click", () => go(n, true)));
  const wish = products.findIndex(p => location.hash === `#${p.id}`);
  go(Math.max(0, wish));
  if (wish >= 0) requestAnimationFrame(() => shop.scrollIntoView({ behavior: "instant" }));

  let from = null, held = false; // on a phone the shelf can be pushed aside with a finger
  shelf.addEventListener("pointerdown", e => { if (e.pointerType !== "mouse") { from = { x: e.clientX, y: e.clientY, t: e.timeStamp }; held = false; } });
  shelf.addEventListener("pointermove", e => {
    if (!from) return;
    const x = e.clientX - from.x;
    if (!held && Math.abs(x) > 12 && Math.abs(x) > Math.abs(e.clientY - from.y) * 1.4) { held = true; shelf.setPointerCapture(e.pointerId); shelf.classList.add("is-held"); }
    const edge = (x > 0 && shown === 0) || (x < 0 && shown === products.length - 1);
    if (held) shelf.style.transform = `translateX(calc(${-100 * shown}% + ${x * (edge ? .25 : 1)}px))`;
  });
  for (const type of ["pointerup", "pointercancel"]) shelf.addEventListener(type, e => {
    if (!from) return;
    const x = e.clientX - from.x, quick = Math.abs(x) / (e.timeStamp - from.t) > .4;
    from = null;
    shelf.classList.remove("is-held");
    if (held) go(shown + (type === "pointerup" && (Math.abs(x) > shelf.clientWidth * .25 || quick) ? -Math.sign(x) : 0));
  });
  shelf.addEventListener("click", e => { if (held) { e.preventDefault(); e.stopPropagation(); held = false; } }, true);

  const watch = el => { // true while the product is on screen and nothing lies over it
    let seen = false;
    new IntersectionObserver(([x]) => { seen = x.isIntersecting; }, { threshold: .45 }).observe(el);
    return () => seen && !document.hidden && !$("dialog[open]");
  };

  /* the calendar turns its own pages: a sheet is lifted at its lower edge, bends, and falls behind the others */
  for (const cal of $$("[data-calendar]", shelf)) {
    const STRIPS = 16, TIME = 1900;
    const list = $(".cal__sheets", cal), sheets = $$(".sheet", cal), dim = make("div", "cal__dim"), product = cal.closest(".product"), inView = watch(cal);
    let now = 0, leaf, coming, busy = false;
    const paint = () => {
      sheets.forEach((s, i) => {
        const d = (i - now + sheets.length) % sheets.length;
        s.classList.toggle("is-on", d === 0);
        s.classList.toggle("is-next", d === 1);
        s.classList.toggle("is-far", d > 2); // not displayed, so its photo is not loaded yet
        s.ariaHidden = d ? "true" : null;
      });
    };
    const cut = async sheet => { // the sheet once more, cut into strips that hang on each other
      const shown = $("img", sheet), photo = new Image(); // a plain copy: browsers do not agree on the size of a photo with srcset
      photo.src = shown.currentSrc || shown.src;
      await photo.decode();
      const width = list.clientWidth, height = list.clientHeight, step = Math.ceil(height / STRIPS), leaf = make("div", "leaf");
      const size = Math.max(width / photo.naturalWidth, height / photo.naturalHeight), w = width / size, h = height / size; // the same crop as in the style sheet
      const x = (photo.naturalWidth - w) * parseFloat(sheet.style.getPropertyValue("--fx")) / 100, y = (photo.naturalHeight - h) * .4, k = sharp();
      leaf.style.setProperty("--sheet", `${height}px`);
      Object.assign(leaf, { strips: [], high: height, ariaHidden: "true" });
      for (let i = 0, host = leaf; i < STRIPS; i++) {
        const strip = make("div", "strip"), front = make("div", "strip__front"), back = make("div", "strip__back"), copy = sheet.cloneNode(true), slice = make("canvas");
        const high = Math.min(step, height - i * step);
        strip.style.cssText = `top:${i ? "100%" : 0};bottom:auto;height:${high}px`;
        slice.width = Math.round(width * k); slice.height = Math.round((high + 2) * k); // painted now, so nothing has to be decoded while the sheet moves
        slice.getContext("2d").drawImage(photo, x, y, w, h, 0, -i * step * k, width * k, height * k);
        $("picture", copy).remove();
        if ((i + 1) / STRIPS < .6) $(".sheet__foot", copy)?.remove();
        copy.className = `sheet${sheet.classList.contains("sheet--cover") ? " sheet--cover" : ""}`;
        copy.style.top = `${-i * step}px`;
        front.append(slice, copy, make("i", "shade"));
        back.append(make("i", "shade"));
        strip.append(front, back);
        host.append(strip);
        leaf.strips.push({ strip, front, back });
        host = strip;
      }
      list.append(leaf);
      return leaf;
    };
    const prepare = () => (coming ??= cut(sheets[now]).catch(() => null));
    const bend = t => {
      const angles = leaf.strips.map((_, i) => 352 * ease(clamp(t * 1.3 - .3 * (1 - i / (STRIPS - 1))))); // the lower edge goes first
      leaf.strips.forEach(({ strip, front, back }, i) => {
        const above = i ? angles[i - 1] : 0, below = angles[Math.min(i + 1, STRIPS - 1)];
        strip.style.transform = `rotateX(${(angles[i] - above).toFixed(2)}deg)`;
        // the light changes smoothly from one strip to the next, so the paper looks round
        const lit = a => Math.cos(a * Math.PI / 180), upper = lit((above + angles[i]) / 2), lower = lit((angles[i] + below) / 2);
        const front_ = v => `rgb(12 10 24 / ${(.6 * (1 - Math.max(0, v))).toFixed(3)})`, back_ = v => `rgb(40 36 62 / ${(.03 + .4 * (1 - Math.max(0, -v)) ** 1.4).toFixed(3)})`;
        const over = angles[i] > 90 && angles[i] < 270; // now its back is to be seen
        front.style.visibility = over ? "hidden" : "visible";
        back.style.visibility = over ? "visible" : "hidden";
        front.lastChild.style.background = `linear-gradient(${front_(upper)}, ${front_(lower)})`;
        back.lastChild.style.background = `linear-gradient(${back_(lower)}, ${back_(upper)})`;
      });
      leaf.style.transform = `translateZ(${angles[0] < 180 ? 1 : -2}px)`; // first in front of the other sheets, folded over it goes behind them
      dim.style.opacity = (.62 * (1 - part(t, .05, .62))).toFixed(3);
    };
    const turn = async () => {
      if (busy) return;
      busy = true;
      const sheet = sheets[now], next = sheets[(now + 1) % sheets.length];
      await $("img", next).decode().catch(() => {});
      product.wall = next.dataset.wall;
      if (products[shown] === product) wall(product.wall);
      if (!still) {
        leaf = await prepare();
        coming = null;
        if (leaf && leaf.high !== list.clientHeight) { leaf.remove(); leaf = await prepare(); coming = null; } // the window has another size now
        if (leaf) {
          bend(0);
          leaf.classList.add("is-on");
          sheet.classList.add("is-gone");
          const start = performance.now();
          await new Promise(done => {
            const step = time => { const t = clamp((time - start) / TIME); bend(t); if (t < 1) requestAnimationFrame(step); else done(); };
            requestAnimationFrame(step);
          });
          leaf.remove();
          sheet.classList.remove("is-gone");
        }
      }
      now = (now + 1) % sheets.length;
      paint();
      if (!still) setTimeout(() => { if (!busy) prepare(); }, 350);
      busy = false;
    };
    list.append(dim, $(".wire", cal)); // the rings belong to the same space: a sheet that is folded over hides them
    paint();
    cal.addEventListener("click", turn);
    if (!still) (async () => {
      while (!inView()) await pause(250);
      if (!busy) prepare();
      await pause(1300);
      for (;;) {
        while (!inView() || busy) await pause(250);
        await turn();
        await pause(3300);
      }
    })();
  }

  /* the postcards hang on a line that slowly moves on, now and then one turns around */
  for (const line of $$("[data-cards]", shelf)) {
    const inView = watch(line), cards = $$(".card", line);
    const flip = async card => {
      if (card.busy) return;
      card.busy = true;
      card.classList.add("is-turned");
      await pause(3200);
      card.classList.remove("is-turned");
      await pause(1200);
      card.busy = false;
    };
    line.addEventListener("click", e => { const card = e.target.closest(".card"); if (card) flip(card); });
    if (still) continue;
    for (const card of cards) { const copy = card.cloneNode(true); copy.ariaHidden = "true"; line.append(copy); }
    line.classList.add("is-moving");
    (async () => {
      for (let n = 0; ; n++) {
        await pause(4200);
        if (!inView()) continue;
        const near = $$(".card", line).filter(c => { const r = c.getBoundingClientRect(); return r.left > view.w * .08 && r.right < view.w * .92; });
        if (near.length) flip(near[(n * 7) % near.length]);
      }
    })();
  }
}

/* ---------------------------------------------------------------- opening photo of the pages for portraits and events */
for (const box of $$("[data-through]")) {
  const holder = $(".through__photo", box), stage = $(".through__stage", box), title = $("h1", box), back = box.classList.contains("through--still");
  const [fx, fy] = ["--fx", "--fy"].map(k => parseFloat(holder.style.getPropertyValue(k)) / 100);
  const photo = photoOf(holder);
  loadPhoto(photo, wanted(photo, innerWidth, innerHeight, 1.5), progress).then(img => { img.alt = photo.alt; holder.replaceChildren(img); }).catch(() => {}).finally(ready);
  if (still) continue;
  let top, way, w, h, near, far;
  view.measures.push(() => {
    w = stage.clientWidth; h = stage.clientHeight; top = topOf(box); way = box.offsetHeight - h;
    const cover = Math.max(w / photo.w, h / photo.h);
    near = back ? cover * 1.3 : Math.max(w / photo.w, h * 1.55 / photo.h);
    far = back ? (tall.matches ? cover : h / photo.h) : near;
    holder.style.width = `${photo.w * near}px`;
    holder.style.height = `${photo.h * near}px`;
  });
  view.parts.push(v => {
    const t = part(v.soft, top, top + way);
    if (v.soft > top + way + h) return;
    title.style.opacity = (1 - part(t, .03, .2)).toFixed(3);
    stage.style.setProperty("--end", part(t, .74, 1).toFixed(3));
    let scale = near, u = fx, z = 0;
    if (back) { // start inside the flames, step back until the whole scene is there
      const e = ease(part(t, .02, .9));
      scale = Math.exp(mix(Math.log(near), Math.log(far), e));
      u = .5; z = mix(fy, .5, e);
    }
    const W = photo.w * scale, H = photo.h * scale, fit = (at, size, room) => (size > room ? clamp(at, room - size, 0) : (room - size) / 2);
    const x = fit(w / 2 - u * W, W, w), y = back ? fit(h / 2 - z * H, H, h) : mix(0, h - H, mix(t, ease(t), .5));
    holder.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) scale(${(scale / near).toFixed(4)})`;
  });
}

/* two columns that pass each other */
if (!still) for (const box of $$("[data-columns]")) {
  const columns = $$("[data-column]", box);
  let top, h;
  view.measures.push(() => { top = topOf(box); h = box.offsetHeight; });
  view.parts.push(v => {
    if (top - v.soft > v.h * 1.2 || top + h < v.soft - v.h * .2) return;
    const p = clamp((top + h / 2 - v.soft - v.h / 2) / ((v.h + h) / 2), -1, 1);
    for (const c of columns) c.style.transform = `translate3d(0,${(p * v.h * .15 * (c.dataset.column === "up" ? 1 : -1)).toFixed(1)}px,0)`;
  });
}
/* the fire dance: a long row in the dark that moves along sideways while the page scrolls, the photo in the middle glows */
if (!still) for (const box of $$("[data-dance]")) {
  const stage = $(".dance__stage", box), line = $(".dance__line", box), shots = $$("figure", box);
  new IntersectionObserver(([x], me) => { if (x.isIntersecting) { me.disconnect(); for (const s of shots) $("img", s).loading = "eager"; } }, { rootMargin: "150% 0px" }).observe(box);
  let top, way, h, middle = [];
  view.measures.push(() => { h = stage.clientHeight; top = topOf(box); way = box.offsetHeight - h; middle = shots.map(s => s.offsetLeft + s.offsetWidth / 2); });
  view.parts.push(v => {
    if (v.soft < top - h || v.soft > top + way + h) return;
    // it is already moving when it comes in and still when it leaves
    const t = (v.soft - top + h * .45) / (way + h * .9), step = middle[1] - middle[0], at = mix(middle[0] - step * .5, middle.at(-1) + step * .5, t);
    line.style.transform = `translate3d(${(v.w / 2 - at).toFixed(1)}px,0,0)`;
    shots.forEach((s, i) => {
      const far = clamp(Math.abs(middle[i] - at) / step, 0, 2), glow = Math.exp(-1.5 * far * far);
      s.style.opacity = mix(.16, 1, glow).toFixed(3);
      s.style.transform = `scale(${mix(.86, 1, glow).toFixed(4)})`;
    });
  });
}

/* ---------------------------------------------------------------- menu and contact */
const menu = $("#menu"), contact = $("#kontakt");
const behind = () => { // the colour behind the bars of a phone, while something covers the page
  view.cover = menu?.classList.contains("is-open") ? "#000" : contact?.classList.contains("is-open") && contact.offsetWidth >= view.w ? "#f6f3ee" : "";
  root.style.backgroundColor = view.cover || view.wall || "";
};
const openDialog = dialog => {
  dialog.tabIndex = -1;
  dialog.showModal();
  dialog.focus({ preventScroll: true }); // not the first button, which would light up
  dialog.getBoundingClientRect(); // start the transition from outside the screen
  dialog.classList.add("is-open");
  behind();
};
const closeDialog = async dialog => {
  if (!dialog?.classList.contains("is-open")) return;
  dialog.classList.remove("is-open");
  behind();
  if (dialog === contact) root.classList.remove("is-asking");
  await pause(still ? 0 : dialog === contact ? 720 : 380);
  if (!dialog.classList.contains("is-open")) dialog.close();
};
for (const dialog of [menu, contact]) dialog?.addEventListener("cancel", e => { e.preventDefault(); leave(dialog); });
const leave = dialog => { if (dialog === contact && history.state?.contact) history.back(); else closeDialog(dialog); };
for (const b of $$("[data-close]")) b.addEventListener("click", () => leave(b.closest("dialog")));
$("[data-menu]")?.addEventListener("click", () => openDialog(menu));
menu?.addEventListener("click", e => { if (e.target.closest("a:not([data-contact])")) closeDialog(menu); });

if (contact) {
  const form = $("form", contact), status = $(".contact__status", contact);
  let given = "";
  const ask = (message, push = true) => {
    if (contact.open) return;
    if (message && (!form.message.value.trim() || form.message.value === given)) form.message.value = given = message;
    if (push) history.pushState({ contact: true }, "", "#kontakt");
    root.classList.add("is-asking");
    openDialog(contact);
    $("h2", contact).focus({ preventScroll: true }); // starts reading at the top, without a keyboard jumping up on phones
  };
  for (const a of $$("[data-contact]")) a.addEventListener("click", async e => {
    e.preventDefault();
    await closeDialog(menu);
    ask(a.dataset.message);
  });
  contact.addEventListener("click", e => { if (e.target === contact) leave(contact); });
  addEventListener("popstate", () => { if (!history.state?.contact) closeDialog(contact); else ask("", false); });
  if (location.hash === "#kontakt") ask("", false);

  const say = (text, link) => {
    status.textContent = text;
    if (link) status.append(" ", Object.assign(document.createElement("a"), { href: link[1], textContent: link[0], target: "_blank", rel: "noopener" }));
  };
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const message = form.message.value.trim(), mail = form.mail.value.trim(), chat = $("a.pill", contact).href;
    if (!message) { say("Schreib noch kurz, worum es geht."); form.message.focus(); return; }
    if (!mail || !form.mail.checkValidity()) { say("Franziska braucht noch deine Mailadresse, damit sie antworten kann."); form.mail.focus(); return; }
    if (form.website.value) return;
    const { endpoint, email } = contact.dataset;
    if (endpoint) {
      const button = $("[type=submit]", form);
      button.disabled = true;
      say("Wird gesendet …");
      try {
        const answer = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ message, mail }) });
        if (!answer.ok) throw answer.status;
        form.reset();
        say("Danke, deine Nachricht ist angekommen. Franziska antwortet dir per Mail.");
      } catch { say("Das Senden hat nicht geklappt. Versuch es noch einmal, oder", ["schreib auf Instagram.", chat]); }
      button.disabled = false;
    } else if (email) {
      location.href = `mailto:${email}?subject=${encodeURIComponent("Nachricht von der Website")}&body=${encodeURIComponent(`${message}\n\n${mail}`)}`;
      say("Dein Mailprogramm öffnet sich mit dem fertigen Text.");
    } else {
      const copied = await navigator.clipboard?.writeText(message).then(() => true, () => false);
      say(`Das Formular ist noch nicht angeschlossen.${copied ? " Dein Text ist kopiert, du kannst ihn im Chat einfügen:" : " Bis dahin geht es hier:"}`, ["Auf Instagram schreiben", chat]);
    }
  });
}

/* ---------------------------------------------------------------- links */
for (const a of $$("[data-back]")) a.addEventListener("click", e => {
  const home = document.referrer && new URL(document.referrer);
  if (!home || home.origin !== location.origin || !/^\/(index\.html)?$/.test(home.pathname) || history.length < 2 || history.state?.contact) return;
  e.preventDefault();
  history.back(); // returns to the exact place on the start page
});
if (document.body.classList.contains("is-index")) for (const a of $$('a[href^="./#"], a[href^="#"]')) a.addEventListener("click", e => {
  const target = document.getElementById(a.hash.slice(1));
  if (!target) return;
  e.preventDefault();
  requestAnimationFrame(() => target.scrollIntoView({ behavior: still ? "instant" : "smooth" }));
});
for (const b of $$("[data-still]")) {
  if (still) b.textContent = "Animationen abspielen";
  b.addEventListener("click", () => {
    try { sessionStorage.still = still ? "0" : "1"; } catch { /* the choice only counts for this page then */ }
    location.reload();
  });
}
view.measure();
