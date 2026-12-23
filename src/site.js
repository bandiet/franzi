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
    view.h = innerHeight;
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
    await pause(3100);
    old.classList.remove("is-under");
  };
  (async () => {
    await fill(slides[0], progress).catch(() => {});
    slides[0].classList.add("is-on", "is-first");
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
    hero.style.setProperty("--out", part(v.soft, 0, height * .85).toFixed(3));
    if (!still) box.style.transform = `translate3d(0,${(v.soft * .24).toFixed(1)}px,0)`;
  });
}

/* ---------------------------------------------------------------- frames: the photo moves behind its window */
{
  const frames = still ? [] : $$("[data-move]").map(el => ({ el, img: $("img", el), way: el.dataset.move }));
  view.measures.push(() => {
    for (const f of frames) {
      const r = f.el.getBoundingClientRect();
      f.top = r.top + scrollY; f.w = r.width; f.h = r.height;
    }
  });
  view.parts.push(v => {
    for (const f of frames) {
      const top = f.top - v.soft;
      if (top > v.h * 1.25 || top + f.h < -v.h * .25) continue;
      const p = clamp((top + f.h / 2 - v.h / 2) / ((v.h + f.h) / 2), -1, 1);
      const x = f.way === "pan" ? p * f.w * .12 : 0, y = f.way === "pan" ? 0 : (f.way === "up" ? -p : p) * f.h * .088;
      f.img.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
    }
  });
  const films = new IntersectionObserver(list => {
    for (const { target, isIntersecting } of list) if (isIntersecting) target.play().catch(() => {}); else target.pause();
  }, { rootMargin: "15% 0px" });
  if (!still) for (const film of $$("[data-film]")) films.observe(film);
}

/* words dissolve, line by line, before they reach the name at the top */
{
  const words = $$(".work > h2, .head > *, .quote, .shop > h2, .product__text").map(el => ({ el }));
  view.measures.push(() => { for (const w of words) { w.top = topOf(w.el); w.h = w.el.offsetHeight; } });
  view.parts.push(v => {
    for (const w of words) {
      const cut = v.y + 62 - w.top, on = cut > -38 && cut < w.h + 40;
      if (on || w.on) w.el.style.maskImage = on ? `linear-gradient(transparent ${cut.toFixed(1)}px, #000 ${(cut + 38).toFixed(1)}px)` : "";
      w.on = on;
    }
  });
}

/* ---------------------------------------------------------------- shop: it gets light, products side by side */
const shop = $("[data-shop]");
if (shop) {
  const ground = make("div", "ground"), head = $(".top"), meta = $("meta[name=theme-color]"), shelf = $("[data-shelf]", shop), products = $$(".product", shelf);
  document.body.prepend(ground);
  let top = 0, shown = 0;
  const wall = colour => { for (const el of [ground, head]) el.style.setProperty("--wall", colour); };
  wall(shop.dataset.wall);
  view.measures.push(() => { top = topOf(shop); });
  view.parts.push(v => {
    const light = ease(part(v.soft + v.h - top, v.h * .2, v.h * .7)), day = light > .55;
    ground.style.opacity = light.toFixed(3);
    head.style.setProperty("--day", part(light, .96, 1).toFixed(3));
    if (root.classList.toggle("is-day", day) !== (meta.content !== "#000000")) meta.content = day ? shop.dataset.wall : "#000000";
  });

  const go = (i, focus) => {
    shown = clamp(i, 0, products.length - 1);
    shelf.style.transform = shown ? `translateX(${-100 * shown}%)` : "";
    products.forEach((p, n) => { p.inert = n !== shown; });
    wall(products[shown].wall ?? shop.dataset.wall);
    if (focus) $("[data-go]", products[shown])?.focus({ preventScroll: true });
  };
  for (const a of $$("[data-go]", shelf)) a.addEventListener("click", e => { e.preventDefault(); go(+a.dataset.go, true); });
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

/* two columns that pass each other, and photos of the same moment as a little film under your finger */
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
for (const box of $$("[data-flick]")) {
  const shots = $$("picture", box), stage = $(".flick__stage", box);
  shots[0].classList.add("is-on");
  if (still) continue;
  new IntersectionObserver(([x], me) => { if (x.isIntersecting) { me.disconnect(); for (const s of shots) $("img", s).loading = "eager"; } }, { rootMargin: "120% 0px" }).observe(box);
  let top, way, now = 0, since = 0;
  view.measures.push(() => { top = topOf(box); way = box.offsetHeight - stage.clientHeight; });
  view.parts.push((v, time) => {
    const wish = Math.min(shots.length - 1, Math.floor(part(v.soft, top, top + way) * shots.length));
    if (wish === now) return false;
    if (time - since < 340) return true; // never more than three changes a second
    shots[now].classList.remove("is-on");
    shots[now = wish].classList.add("is-on");
    since = time;
    return false;
  });
}

/* ---------------------------------------------------------------- menu and contact */
const menu = $("#menu"), contact = $("#kontakt");
const openDialog = dialog => {
  dialog.showModal();
  dialog.getBoundingClientRect(); // start the transition from outside the screen
  dialog.classList.add("is-open");
};
const closeDialog = async dialog => {
  if (!dialog?.classList.contains("is-open")) return;
  dialog.classList.remove("is-open");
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
  if (!target || a.dataset.go) return;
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
