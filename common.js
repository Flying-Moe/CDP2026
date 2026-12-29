import { initializeSeason, activeYear } from "./season-store.js";
import { nextYear } from "./season-domain.js";
console.log("Common loaded");

/* === Active navigation === */
(function setActiveNav() {
  const links = document.querySelectorAll("nav a");
  const current = location.pathname.split("/").pop() || "index.html";

  links.forEach(link => {
    const href = link.getAttribute("href");
    if (href === current) {
      link.classList.add("active");
    }
  });
})();

/* === Build timestamp with timezone === */
(async function renderBuildInfo() {
  // Admin initializes its own context only after authentication.
  if (!document.getElementById("admin-section")) {
    try { await initializeSeason(); } catch(e) { document.querySelector("h1")?.replaceChildren("Unable to load season"); return; }
    document.querySelectorAll("[data-active-year]").forEach(el=>el.textContent=activeYear);
    document.querySelectorAll("[data-next-year]").forEach(el=>el.textContent=nextYear(activeYear));
    document.title=document.title.replace("2026",activeYear);
    if(activeYear!=="2026"){
      document.querySelectorAll("[data-legacy-only]").forEach(el=>el.hidden=true);
      document.querySelectorAll("[data-submission-deadline]").forEach(el=>el.textContent=activeYear==="2027"?"December 31st, 2026":"the deadline announced by Grim Reaper");
    }
  }
  const el = document.getElementById("build-info");
  if (!el) return;

  const d = new Date(document.lastModified);
  const pad = n => String(n).padStart(2, "0");

  const date =
    `${pad(d.getDate())}/${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
  const time =
    `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const tz =
    Intl.DateTimeFormat().resolvedOptions().timeZone;

  el.textContent =
    `© ${activeYear} Celebrity Dead Pool          |          Last updated: ${date} ${time} (${tz})`;
})();

