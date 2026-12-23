/* Everything here is an extra. Without JavaScript the strips scroll, photos open as files and the calendar is a row. */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const smooth = () => (calm.matches ? "instant" : "smooth");

/* ---------------------------------------------------------------- header: tinted by the section below it */
{
  const bar = $(".bar"), hero = $(".hero"), zones = $$("[data-bar]");
  const dark = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4));
    return .2126 * r + .7152 * g + .0722 * b < .19;
  };
  let last = scrollY, queued = false;
  const update = () => {
    queued = false;
    const y = Math.max(0, scrollY), top = y < 40;
    if (Math.abs(y - last) > 6 || top) {
      bar.classList.toggle("is-away", !top && y > last);
      last = y;
    }
    bar.classList.toggle("is-solid", !top);
    const zone = zones.findLast(z => z.getBoundingClientRect().top <= bar.offsetHeight + 2) ?? zones[0];
    bar.style.setProperty("--bar", zone.dataset.bar);
    bar.style.setProperty("--bar-ink", dark(zone.dataset.bar) ? "#fff" : "#15172d");
  };
  if (hero) {
    bar.classList.add("is-live");
    addEventListener("scroll", () => { if (!queued) { queued = true; requestAnimationFrame(update); } }, { passive: true });
    bar.addEventListener("focusin", () => bar.classList.remove("is-away"));
    update();
  }
  const menu = $("#menu");
  menu?.addEventListener("click", e => { if (e.target.closest("a")) menu.hidePopover?.(); });
}

/* ---------------------------------------------------------------- strips: arrows and dragging with the mouse */
const centre = (strip, el, behavior = smooth()) => {
  const a = strip.getBoundingClientRect(), b = el.getBoundingClientRect();
  strip.scrollBy({ left: b.left + b.width / 2 - a.left - a.width / 2, behavior });
};
for (const strip of $$("[data-strip]")) {
  const [back, on] = $$(".arrows button", strip.parentElement), items = $$(".hang > li", strip);
  const go = dir => {
    const middle = innerWidth / 2, at = el => { const r = el.getBoundingClientRect(); return r.left + r.width / 2 - middle; };
    const next = dir > 0 ? items.find(el => at(el) > 12) : items.findLast(el => at(el) < -12);
    if (next && !(dir < 0 && next === items[0] && strip.scrollLeft < innerWidth)) centre(strip, next);
    else strip.scrollTo({ left: dir > 0 ? strip.scrollWidth : 0, behavior: smooth() });
  };
  if (back) {
    const update = () => {
      back.disabled = strip.scrollLeft < 4;
      on.disabled = strip.scrollLeft > strip.scrollWidth - strip.clientWidth - 4;
    };
    back.addEventListener("click", () => go(-1));
    on.addEventListener("click", () => go(1));
    strip.addEventListener("scroll", update, { passive: true });
    new ResizeObserver(update).observe(strip);
  }

  let from = null, moved = false, speed = 0, frame;
  strip.addEventListener("dragstart", e => e.preventDefault());
  strip.addEventListener("pointerdown", e => {
    if (e.pointerType !== "mouse" || e.button) return;
    cancelAnimationFrame(frame);
    from = { x: e.clientX, left: strip.scrollLeft }; moved = false; speed = 0;
  });
  addEventListener("pointermove", e => {
    if (!from) return;
    const dx = e.clientX - from.x;
    if (!moved && Math.abs(dx) < 6) return;
    if (!moved) { moved = true; strip.classList.add("is-dragging"); }
    const before = strip.scrollLeft;
    strip.scrollTo({ left: from.left - dx, behavior: "instant" });
    speed = speed * .6 + (strip.scrollLeft - before) * .4;
  });
  addEventListener("pointerup", () => {
    if (!from) return;
    from = null;
    strip.classList.remove("is-dragging");
    if (!moved || calm.matches) return;
    const glide = () => { speed *= .94; strip.scrollBy({ left: speed, behavior: "instant" }); if (Math.abs(speed) > .4) frame = requestAnimationFrame(glide); };
    frame = requestAnimationFrame(glide);
  });
  strip.addEventListener("click", e => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
}
for (const a of $$("[data-card]")) a.addEventListener("click", e => {
  e.preventDefault();
  const card = document.getElementById(a.dataset.card);
  centre(card.closest("[data-strip]"), card);
  $(".photo", card).focus({ preventScroll: true });
});

/* ---------------------------------------------------------------- large view: every photo in its own light */
{
  const links = new Map();
  for (const a of $$("a.photo")) if (!links.has(a.dataset.photo)) links.set(a.dataset.photo, a);
  const names = [...links.keys()];
  let box, track, title, back, on, index = 0;

  const build = () => {
    box = document.createElement("dialog");
    box.className = "lb";
    box.setAttribute("aria-label", "Fotos groß ansehen");
    const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
    box.innerHTML = `<div class="lb__track" tabindex="-1"></div>
      <div class="lb__bar"><p class="lb__title" aria-live="polite"></p><a class="lb__print" href="#kontakt">Als Print anfragen</a>
      <button type="button" aria-label="Voriges Foto">${icon("M20 12H4m6-6-6 6 6 6")}</button><button type="button" aria-label="Nächstes Foto">${icon("M4 12h16m-6-6 6 6-6 6")}</button></div>
      <button type="button" class="lb__close" aria-label="Schließen">${icon("m6 6 12 12M18 6 6 18")}</button>`;
    track = $(".lb__track", box); title = $(".lb__title", box);
    [back, on] = $$(".lb__bar button", box);
    for (const name of names) {
      const a = links.get(name), slide = document.createElement("div"), picture = $("picture", a).cloneNode(true), img = $("img", picture);
      const l = a.style.getPropertyValue("--l"), ends = [l.match(/#\w{6}/)[0], l.match(/#\w{6}(?=\)$)/)[0]];
      slide.className = img.width < img.height ? "slide slide--tall" : "slide";
      slide.style.cssText = `--l:${l};--r:${a.style.getPropertyValue("--r")};--ends:linear-gradient(${ends[0]} 50%,${ends[1]} 50%);--ar:${img.width / img.height}`;
      $("source", picture).sizes = `min(100vw, ${Math.round(img.width / img.height * 100)}vh)`;
      img.loading = "lazy";
      slide.append(picture);
      track.append(slide);
    }
    document.body.append(box);
    back.addEventListener("click", () => go(index - 1));
    on.addEventListener("click", () => go(index + 1));
    $(".lb__close", box).addEventListener("click", close);
    box.addEventListener("cancel", e => { e.preventDefault(); close(); });
    box.addEventListener("keydown", e => {
      if (e.key === "ArrowRight") go(index + 1); else if (e.key === "ArrowLeft") go(index - 1); else return;
      e.preventDefault();
    });
    track.addEventListener("scroll", () => {
      const i = Math.round(track.scrollLeft / track.clientWidth);
      if (i !== index) show(i);
    }, { passive: true });
    addEventListener("resize", () => box.open && track.scrollTo({ left: index * track.clientWidth, behavior: "instant" }));
    $(".lb__print", box).addEventListener("click", () => { box.close(); ask("Print", `Mich interessiert das Foto „${links.get(names[index]).dataset.title}“ als Print.`); });
  };
  const show = i => {
    index = i;
    title.textContent = links.get(names[i]).dataset.title;
    back.disabled = i === 0; on.disabled = i === names.length - 1;
  };
  const go = i => { if (i >= 0 && i < names.length) track.scrollTo({ left: i * track.clientWidth, behavior: smooth() }); };
  const morph = (from, to, change) => {
    if (!document.startViewTransition || calm.matches || !from || !to) return change();
    from.style.viewTransitionName = "photo";
    const t = document.startViewTransition(() => { from.style.viewTransitionName = ""; change(); to.style.viewTransitionName = "photo"; });
    t.finished.finally(() => { to.style.viewTransitionName = ""; });
  };
  const open = a => {
    if (!box) build();
    const i = names.indexOf(a.dataset.photo), picture = $("picture", track.children[i]), small = $("img", a);
    if (small.currentSrc) picture.style.backgroundImage = `url("${small.currentSrc}")`;
    morph(small, picture, () => {
      box.showModal();
      document.documentElement.style.overflow = "hidden";
      track.scrollTo({ left: i * track.clientWidth, behavior: "instant" });
      show(i);
      track.focus({ preventScroll: true });
    });
  };
  const close = () => {
    const a = links.get(names[index]), strip = a.closest("[data-strip]");
    const back = () => { box.close(); document.documentElement.style.overflow = ""; a.focus({ preventScroll: true }); };
    if (strip && !a.closest(".lead")) centre(strip, a, "instant"); else strip?.scrollTo({ left: 0, behavior: "instant" });
    const r = a.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) a.scrollIntoView({ block: "center", behavior: "instant" });
    morph($("picture", track.children[index]), $("img", a), back);
  };
  document.addEventListener("click", e => {
    const a = e.target.closest?.("a.photo");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || typeof HTMLDialogElement !== "function") return;
    e.preventDefault();
    open(links.get(a.dataset.photo) === a ? a : links.get(a.dataset.photo));
  });
}

/* ---------------------------------------------------------------- wall calendar */
for (const cal of $$("[data-calendar]")) {
  const section = cal.closest("section"), sheets = $$(".sheet", cal), label = $("[data-month]", section);
  const [back, on] = $$("[data-turn]", section);
  let now = 0;
  const paint = () => {
    sheets.forEach((s, i) => {
      s.style.zIndex = sheets.length - i;
      s.classList.toggle("is-on", i === now);
      s.classList.toggle("is-next", i === now + 1);
      s.classList.toggle("is-up", i < now);
      s.classList.toggle("is-far", i > now + 2); // not displayed, so its photo is not loaded yet
      s.ariaHidden = i === now ? null : "true";
    });
    section.style.setProperty("--wall", sheets[now].dataset.wall);
    label.textContent = sheets[now].dataset.name;
    back.disabled = now === 0; on.disabled = now === sheets.length - 1;
  };
  const turn = dir => {
    const to = now + dir;
    if (to < 0 || to >= sheets.length) return;
    const sheet = sheets[dir > 0 ? now : to];
    sheet.classList.add("is-turning");
    setTimeout(() => sheet.classList.remove("is-turning"), calm.matches ? 20 : 960);
    sheet.offsetWidth; // start the turn from the position the sheet has now
    now = to;
    paint();
  };
  cal.classList.add("is-live");
  $(".cal__nav", section).hidden = false;
  back.addEventListener("click", () => turn(-1));
  on.addEventListener("click", () => turn(1));
  let x = null, swiped = false;
  cal.addEventListener("pointerdown", e => { x = e.clientX; swiped = false; });
  cal.addEventListener("pointermove", e => {
    if (x === null || Math.abs(e.clientX - x) < 36) return;
    turn(e.clientX < x ? 1 : -1); x = null; swiped = true;
  });
  cal.addEventListener("click", () => { if (!swiped) turn(1); });
  for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => { x = null; });
  cal.addEventListener("dragstart", e => e.preventDefault());
  paint();
}

/* ---------------------------------------------------------------- contact: writes the message, the visitor sends it */
const form = $("[data-form]");
function ask(topic, message) {
  const option = $$("[name=topic]", form).find(o => o.value === topic);
  if (option) option.checked = true;
  if (message && !form.message.value.includes(message)) form.message.value = [form.message.value, message].filter(Boolean).join("\n");
  document.documentElement.style.overflow = "";
  $("#kontakt").scrollIntoView({ behavior: smooth() });
}
if (form) {
  form.hidden = false;
  for (const a of $$("a[data-topic]")) a.addEventListener("click", () => ask(a.dataset.topic));
  const status = $("[data-status]", form);
  const text = () => {
    const f = new FormData(form), get = k => String(f.get(k) ?? "").trim();
    const facts = [["Es geht um", get("topic")], ["Wann", get("when")], ["Wo", get("where")]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
    return [`Hallo ${form.dataset.name},`, facts.join("\n"), get("message"), ["Viele Grüße", get("name")].filter(Boolean).join("\n")].filter(Boolean).join("\n\n");
  };
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const body = text();
    if (e.submitter?.value === "mail") {
      const topic = new FormData(form).get("topic");
      location.href = `mailto:${form.dataset.email}?subject=${encodeURIComponent(topic ? `Anfrage: ${topic}` : "Anfrage")}&body=${encodeURIComponent(body)}`;
      status.textContent = "Dein E-Mail-Programm öffnet sich mit dem fertigen Text.";
      return;
    }
    const chat = document.createElement("a");
    chat.href = `https://ig.me/m/${form.dataset.instagram}`;
    chat.target = "_blank"; chat.rel = "noopener"; chat.className = "btn"; chat.textContent = "Instagram-Chat öffnen";
    let copied = false;
    try { await navigator.clipboard.writeText(body); copied = true; } catch { /* shown below for copying by hand */ }
    if (copied) status.textContent = "Dein Text ist kopiert. Füge ihn im Chat ein.";
    else {
      const field = document.createElement("textarea");
      field.value = body; field.rows = 6; field.readOnly = true; field.setAttribute("aria-label", "Dein Text zum Kopieren");
      status.replaceChildren("Kopiere deinen Text und füge ihn im Chat ein.", field);
      field.select();
    }
    status.append(document.createElement("br"), chat);
    if (copied) chat.focus();
  });
}
