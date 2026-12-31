import { vi, en as enExtra } from "./i18n.js";

const root = document.documentElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* ---------------- i18n ---------------- */
const textEls = $$("[data-i18n]");
const attrEls = $$("[data-i18n-attr]");
const attrPairs = (el) => el.dataset.i18nAttr.split(";").map((s) => s.split(":").map((x) => x.trim()));
// English is the markup itself: capture it once so switching back needs no second copy.
const enText = new Map(textEls.map((el) => [el, el.innerHTML]));
const enAttr = new Map(attrEls.map((el) => [el, Object.fromEntries(attrPairs(el).map(([a]) => [a, el.getAttribute(a)]))]));
const metaDesc = $('meta[name="description"]');
const en = { "meta.title": document.title, "meta.desc": metaDesc.content, ...enExtra };
let lang = root.dataset.lang === "vi" ? "vi" : "en";
const t = (k) => (lang === "vi" && vi[k] != null ? vi[k] : en[k] ?? k);

function applyLang(next, persist) {
  lang = next;
  root.lang = next;
  root.dataset.lang = next;
  const isVi = next === "vi";
  for (const el of textEls) {
    const v = isVi ? vi[el.dataset.i18n] : null;
    el.innerHTML = v ?? enText.get(el);
  }
  for (const el of attrEls) {
    for (const [a, k] of attrPairs(el)) el.setAttribute(a, (isVi ? vi[k] : null) ?? enAttr.get(el)[a]);
  }
  document.title = t("meta.title");
  metaDesc.content = t("meta.desc");
  for (const b of $$("[data-set-lang]")) b.setAttribute("aria-pressed", String(b.dataset.setLang === next));
  for (const b of $$(".shot-btn")) b.setAttribute("aria-label", t("shot.open") + b.parentElement.querySelector("figcaption").textContent.trim());
  if (persist) {
    try { localStorage.setItem("clam-site-lang", next); } catch { /* private mode */ }
    const url = new URL(location.href);
    if (url.searchParams.has("lang")) {
      url.searchParams.set("lang", next);
      history.replaceState(null, "", url);
    }
  }
}
const urlLang = new URLSearchParams(location.search).get("lang");
applyLang(lang, urlLang === "en" || urlLang === "vi");
root.classList.add("lang-ready");
for (const b of $$("[data-set-lang]")) b.addEventListener("click", () => applyLang(b.dataset.setLang, true));

/* ---------------- hero 3D ---------------- */
const hero = $(".hero");
const canvas = $("#mesh");
function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}
if (webglAvailable()) {
  const mobile = matchMedia("(max-width: 720px)").matches || !finePointer;
  import("./mesh.js")
    .then(({ startMesh }) =>
      startMesh({
        canvas,
        stage: $(".hero-stage"),
        hero,
        avoid: $$(".hero h1, .hero .lede, .hero .cta, .hero .eyebrow"),
        labels: Object.fromEntries($$(".mesh-labels [data-node]").map((el) => [el.dataset.node, el])),
        reduced,
        mobile,
        onReady: () => hero.classList.add("webgl-on"),
      }),
    )
    .catch(() => hero.classList.remove("webgl-on")); // CDN blocked or no GPU: the SVG fallback stays.
}

/* ---------------- scroll: nav, progress, showcase ---------------- */
const nav = $("#nav");
const bar = $(".progress span");
const showcase = $("#showcase");
let ticking = false;
function onScroll() {
  ticking = false;
  const y = window.scrollY;
  const max = document.documentElement.scrollHeight - window.innerHeight;
  nav.classList.toggle("scrolled", y > 12);
  bar.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 0})`;
  if (!reduced) {
    const r = showcase.getBoundingClientRect();
    if (r.top < window.innerHeight && r.bottom > 0) {
      const p = Math.min(1, Math.max(0, (window.innerHeight - r.top) / (window.innerHeight * 0.75)));
      const e = 1 - Math.pow(1 - p, 3);
      showcase.style.setProperty("--rx", `${(22 * (1 - e)).toFixed(2)}deg`);
      showcase.style.setProperty("--sc", (0.9 + 0.1 * e).toFixed(4));
    }
  }
}
window.addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
window.addEventListener("resize", onScroll, { passive: true });
onScroll();

/* ---------------- reveal on scroll ---------------- */
const reveals = $$(".reveal");
for (const el of reveals) {
  const siblings = [...el.parentElement.children].filter((c) => c.classList.contains("reveal"));
  const i = siblings.indexOf(el);
  if (i > 0) el.style.setProperty("--d", `${Math.min(i, 6) * 0.07}s`);
}
if (reduced || !("IntersectionObserver" in window)) {
  reveals.forEach((el) => el.classList.add("in"));
} else {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
  reveals.forEach((el) => io.observe(el));
}

/* ---------------- active nav link ---------------- */
const navLinks = new Map($$(".nav-links a").map((a) => [a.getAttribute("href").slice(1), a]));
const spy = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    for (const a of navLinks.values()) a.classList.remove("active");
    navLinks.get(e.target.id)?.classList.add("active");
  }
}, { rootMargin: "-45% 0px -50% 0px" });
for (const id of ["top", "what", ...navLinks.keys()]) { const s = document.getElementById(id); if (s) spy.observe(s); }

/* ---------------- pointer effects ---------------- */
if (finePointer && !reduced) {
  for (const el of $$(".magnetic")) {
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${((e.clientX - r.left - r.width / 2) * 0.22).toFixed(1)}px`);
      el.style.setProperty("--my", `${((e.clientY - r.top - r.height / 2) * 0.3).toFixed(1)}px`);
    });
    el.addEventListener("pointerleave", () => { el.style.setProperty("--mx", "0px"); el.style.setProperty("--my", "0px"); });
  }
  for (const el of $$(".glow-card")) {
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--px", `${e.clientX - r.left}px`);
      el.style.setProperty("--py", `${e.clientY - r.top}px`);
    });
  }
  for (const btn of $$(".tilt .shot-btn")) {
    btn.addEventListener("pointermove", (e) => {
      const r = btn.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      const k = btn.closest(".phone") ? 12 : 7;
      btn.classList.add("tilting");
      btn.style.setProperty("--ry", `${((x - 0.5) * k).toFixed(2)}deg`);
      btn.style.setProperty("--rx", `${((0.5 - y) * k).toFixed(2)}deg`);
      btn.style.setProperty("--gx", `${(x * 100).toFixed(1)}%`);
      btn.style.setProperty("--gy", `${(y * 100).toFixed(1)}%`);
    });
    btn.addEventListener("pointerleave", () => {
      btn.classList.remove("tilting");
      btn.style.setProperty("--rx", "0deg");
      btn.style.setProperty("--ry", "0deg");
    });
  }
}

/* ---------------- architecture diagram ---------------- */
if (reduced) $("#diagram")?.pauseAnimations?.();

/* ---------------- copy ---------------- */
for (const btn of $$("[data-copy]")) {
  btn.addEventListener("click", async () => {
    const text = $$(".cmd", document.getElementById(btn.dataset.copy)).map((c) => c.textContent).join("\n");
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = Object.assign(document.createElement("textarea"), { value: text });
      ta.style.cssText = "position:fixed;opacity:0";
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    const label = $(".copy-t", btn);
    btn.classList.add("done");
    label.textContent = t("copied");
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.classList.remove("done"); label.innerHTML = lang === "vi" ? vi.copy : enText.get(label); }, 1800);
  });
}

/* ---------------- lightbox ---------------- */
const dlg = $("#lightbox");
const lbImg = $("#lb-img");
const lbCap = $("#lb-cap");
const shots = $$(".shot-btn");
let cur = 0;
function show(i) {
  cur = (i + shots.length) % shots.length;
  const b = shots[cur];
  const img = $("img", b);
  lbImg.src = b.dataset.full;
  lbImg.alt = img.alt;
  lbImg.style.animation = "none";
  void lbImg.offsetWidth;
  lbImg.style.animation = "";
  lbCap.innerHTML = b.parentElement.querySelector("figcaption").innerHTML;
}
shots.forEach((b, i) => b.addEventListener("click", () => { show(i); dlg.showModal(); }));
$(".lb-close", dlg).addEventListener("click", () => dlg.close());
$(".lb-prev", dlg).addEventListener("click", () => show(cur - 1));
$(".lb-next", dlg).addEventListener("click", () => show(cur + 1));
dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.classList.contains("lb-inner")) dlg.close(); });
dlg.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") show(cur - 1);
  else if (e.key === "ArrowRight") show(cur + 1);
});
let touchX = null;
dlg.addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; }, { passive: true });
dlg.addEventListener("touchend", (e) => {
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (Math.abs(dx) > 50) show(cur + (dx < 0 ? 1 : -1));
  touchX = null;
});
