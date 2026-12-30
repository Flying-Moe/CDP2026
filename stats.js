import { isParticipant, projectForStats, isSeasonDeath, nextYear } from "./season-domain.js";
import { seasonYear, initializeSeason, fetchArchive } from "./season-store.js";
console.log("stats.js loaded");

/* =========================
   LOCAL / CORE IMPORTS
========================= */

import {
  calculateAgeAtDeath,
  calculateHitPoints,
  calculatePlayerTotals,
  buildScoreTable
} from "./admin.core.js";

import { evaluateSeasonBadges, legacyStatsPlayers, legacyBadgeContext } from "./season-awards.js";

import { db } from "./firebase.js";

/* =========================
   EXTERNAL LIBRARIES FIREBASE
========================= */

import {
  collection,
  getDocs,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

/* =====================================================
   HELPERS
===================================================== */

let playerNameById = {};

function getPlayerName(playerId) {
  return playerNameById[playerId] || playerId;
}

const BADGE_PLAYER_STORAGE_KEY = "badgeSelectedPlayer";
const STATS_TAB_STORAGE_KEY = "statsActiveTab";

function avg(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function toDateAny(v) {
  if (!v) return null;
  if (v instanceof Date) return v;

  // Firestore Timestamp (web SDK) har ofte toDate()
  if (typeof v.toDate === "function") return v.toDate();

  // Firestore Timestamp-lignende objekt
  if (typeof v.seconds === "number") return new Date(v.seconds * 1000);

  if (typeof v === "string") {
    // ISO: YYYY-MM-DD
    const iso = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return new Date(`${iso[1]}-${iso[2]}-${iso[3]}T00:00:00`);

    // DK/UK: DD/MM/YYYY eller DD-MM-YYYY
    const dmy = v.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/);
    if (dmy) return new Date(`${dmy[3]}-${dmy[2]}-${dmy[1]}T00:00:00`);
  }

  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

function computeAgeDecimal(birthDate, refDate = new Date()) {
  const bd = toDateAny(birthDate);
  if (!bd) return null;

  const rd = toDateAny(refDate);
  if (!rd) return null;

  return (rd - bd) / (365.25 * 24 * 60 * 60 * 1000);
}

function buildNameToIdMap(peopleMap) {
  const map = {};
  Object.entries(peopleMap || {}).forEach(([id, p]) => {
    const name = (p?.name || "").trim().toLowerCase();
    if (name) map[name] = id;
  });
  return map;
}

// Canonical person key: ALWAYS prefer personId.
// If missing, try map normalizedName -> personId via peopleMap.
// Final fallback: normalizedName normalized to lowercase.
function getPersonKey(pick, peopleMap, nameToId) {
  if (!pick) return null;
  if (pick.personId) return pick.personId;

  const raw = (pick.normalizedName || "").trim();
  if (!raw) return null;

  const key = raw.toLowerCase();
  return (nameToId && nameToId[key]) ? nameToId[key] : key;
}

/* =====================================================
   AGE BUCKETS (GLOBAL, AUTHORITATIVE)
===================================================== */

const ageBuckets = [
  [20, 29],
  [30, 39],
  [40, 49],
  [50, 59],
  [60, 69],
  [70, 79],
  [80, 89],
  [90, 200]
];


/* =====================================================
   TAB SYSTEM (FIXED)
===================================================== */

function initTabs() {
  const topButtons = document.querySelectorAll("#top-tabs button");
  const statsSubTabs = document.getElementById("stats-sub-tabs");
  const badgeSubTabs = document.getElementById("badge-tabs");
  const hofTabs = document.getElementById("hof-tabs");
  const contentTabs = document.querySelectorAll(".stats-tab");
   
  // Launch: hide Misses until the feature is implemented
  // const missesBtn = document.querySelector('#top-tabs button[data-top-tab="misses"]');
  // if (missesBtn) missesBtn.style.display = "none";
   
  // const missesTab = document.getElementById("stats-misses");
  // if (missesTab) missesTab.style.display = "none";

function hideAllContent() {
  contentTabs.forEach(t => t.style.display = "none");

  if (statsSubTabs) statsSubTabs.style.display = "none";
  if (badgeSubTabs) badgeSubTabs.style.display = "none";
  if (hofTabs) hofTabs.style.display = "none";

  // 🔒 HARD RESET: no sub-tabs may survive a top-tab switch
  document
    .querySelectorAll("#stats-sub-tabs button, #badge-tabs button, #hof-tabs button")
    .forEach(b => b.classList.remove("active"));
}

  // ---------- TOP TABS ----------
  topButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      topButtons.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");

      hideAllContent();

      const tab = btn.dataset.topTab;

if (tab === "stats") {
  statsSubTabs.style.display = "block";
  activateStatsSubTab(
    localStorage.getItem("statsSubTab") || "overall"
  );
}

if (tab === "badges") {
  badgeSubTabs.style.display = "flex";

  // default badge sub-tab
  const singleBtn = document.querySelector(
    '#badge-tabs button[data-badge-tab="single"]'
  );
  if (singleBtn) singleBtn.classList.add("active");

  document.getElementById("badges-single").style.display = "block";
  document.getElementById("badges-progressive").style.display = "none";
  document.getElementById("stats-badges").style.display = "block";
}
       
// Misses tab is disabled for launch
// if (tab === "misses") {
//   document.getElementById("stats-misses").style.display = "block";
// }

if (tab === "hof") {
  hofTabs.style.display = "block";
  document.getElementById("stats-hof").style.display = "block";
  document.querySelector('#hof-tabs button[data-year="2025"]')?.click();
}


      localStorage.setItem("topTab", tab);
    });
  });

  // ---------- STATS SUB TABS ----------
  document.querySelectorAll("#stats-sub-tabs button").forEach(btn => {
    btn.addEventListener("click", () => {
      activateStatsSubTab(btn.dataset.tab);
    });
  });

  function activateStatsSubTab(tab) {
    document
      .querySelectorAll("#stats-sub-tabs button")
      .forEach(b => b.classList.remove("active"));

    const btn = document.querySelector(
      `#stats-sub-tabs button[data-tab="${tab}"]`
    );
    if (btn) btn.classList.add("active");

    contentTabs.forEach(t => t.style.display = "none");

    const target = document.getElementById(`stats-${tab}`);
    if (target) target.style.display = "block";

    localStorage.setItem("statsSubTab", tab);

  }

  // ---------- RESTORE STATE ----------

// Restore last active tab, but never allow "misses"
const savedTopRaw = localStorage.getItem("topTab");
const safeTop =
  savedTopRaw === "misses" || !savedTopRaw ? "stats" : savedTopRaw;

const restoreTopBtn = document.querySelector(
  `#top-tabs button[data-top-tab="${safeTop}"]`
);

if (restoreTopBtn) restoreTopBtn.click();

   // 🔁 Sync sub-tabs on reload
const activeTop =
  document.querySelector("#top-tabs button.active")?.dataset.topTab;

if (activeTop === "badges") {
  badgeSubTabs.style.display = "flex";

  const savedBadgeTab =
    localStorage.getItem("badgeSubTab") || "single";

  document
    .querySelectorAll('#badge-tabs button')
    .forEach(b => b.classList.remove("active"));

  const btn = document.querySelector(
    `#badge-tabs button[data-badge-tab="${savedBadgeTab}"]`
  );
  if (btn) btn.classList.add("active");

  document.getElementById("badges-single").style.display =
    savedBadgeTab === "single" ? "block" : "none";

  document.getElementById("badges-progressive").style.display =
    savedBadgeTab === "progressive" ? "block" : "none";
}
}

/* =====================================================
   RENDER BADGES - DROP DOWN MENU)
===================================================== */

function setupBadgePlayerDropdown(players, onChange) {
  const select = document.getElementById("badgePlayerSelect");
  if (!select) return;

  const stored = localStorage.getItem(BADGE_PLAYER_STORAGE_KEY) || "all";

  // sort players alfabetisk
  const sortedPlayers = [...players].sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  select.innerHTML = `
    <option value="all">All players</option>
    ${sortedPlayers.map(p =>
      `<option value="${p.id}">${p.name}</option>`
    ).join("")}
  `;

  select.value = stored;

  select.addEventListener("change", () => {
    localStorage.setItem(BADGE_PLAYER_STORAGE_KEY, select.value);
    onChange(select.value);
  });
}

/* =====================================================
   RENDER BADGES
===================================================== */

function getHighestTierIndex(tiers, playerId) {
  const order = ["bronze", "silver", "gold", "prestige"];

  let highest = -1;

  order.forEach((tierId, index) => {
    const tier = tiers[tierId];
    if (!tier) return;

    if (tier.players.some(p => p.id === playerId)) {
      highest = index;
    }
  });

  return highest;
}

function renderBadges(context, selectedPlayerId = "all") {
  // Retired feature: keep historical engine/archives intact, but never render its badge.
  const allBadges = evaluateSeasonBadges(context).filter(b => b.id !== "july_sweep");
  const singleHost = document.getElementById("badges-single");
  const progHost = document.getElementById("badges-progressive");
  const tabs = document.getElementById("badge-tabs");

  if (!singleHost || !progHost) return;

  singleHost.innerHTML = "";
  progHost.innerHTML = "";

  const singleBadges = allBadges
    .filter(b => b.type === "single")
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));

  const tieredBadges = allBadges
    .filter(b => b.type === "tiered")
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));

   // Build playerId → name lookup (én gang)
playerNameById = {};
context.players.forEach(p => {
  playerNameById[p.id] = p.name;
});

  // Render SINGLE
singleBadges.forEach(badge => {
  const el = renderTieredBadge(badge, selectedPlayerId);
  if (el) singleHost.appendChild(el);
});

// Render PROGRESSIVE
tieredBadges.forEach(badge => {
  const el = renderTieredBadge(badge, selectedPlayerId);
  if (el) progHost.appendChild(el);
});

// 🔁 Restore badge sub-tab state (do NOT force switch)
const activeBadgeTab =
  localStorage.getItem("badgeSubTab") || "single";

document
  .querySelectorAll("#badge-tabs button")
  .forEach(b => b.classList.remove("active"));

const activeBtn = document.querySelector(
  `#badge-tabs button[data-badge-tab="${activeBadgeTab}"]`
);
if (activeBtn) activeBtn.classList.add("active");

singleHost.style.display =
  activeBadgeTab === "single" ? "block" : "none";

progHost.style.display =
  activeBadgeTab === "progressive" ? "block" : "none";

}

/* =====================================================
   RENDER BADGE (SINGLE + TIERED)
===================================================== */

function renderTieredBadge(badge, selectedPlayerId) {
if (selectedPlayerId !== "all") {
  const unlocked =
    badge.type === "single"
      ? Array.isArray(badge.players) &&
        badge.players.some(p => p.id === selectedPlayerId)
      : Object.values(badge.tiers || {}).some(t =>
          Array.isArray(t.players) &&
          t.players.some(p => p.id === selectedPlayerId)
        );

  if (!unlocked) {
    return null;
  }
}

  const wrapper = document.createElement("div");
  wrapper.className = "badge-block";

  /* ---------- HEADER ---------- */
  const header = document.createElement("div");
  header.className = "badge-header";

  const title = document.createElement("div");
  title.className = "badge-title";
  title.textContent = badge.name;
  header.appendChild(title);

  const unlocked =
    badge.type === "single"
      ? badge.players?.length > 0
      : Object.values(badge.tiers || {}).some(
          t => (t.players || []).length > 0
        );

  const desc = document.createElement("div");
  desc.className = unlocked ? "badge-description" : "badge-placeholder";
  desc.textContent = unlocked
    ? badge.description || ""
    : "Not yet unlocked";
  header.appendChild(desc);

  wrapper.appendChild(header);

  /* ---------- SINGLE ---------- */
if (badge.type === "single") {
  const row = document.createElement("div");
  row.className = "badge-tier";

const img = document.createElement("img");
img.src = `assets/badges/${badge.id}.png`;
img.alt = badge.name;
img.dataset.overlayText = unlocked
  ? (badge.description || badge.name)
  : "Not yet unlocked";
   
img.dataset.badgeName = badge.name;

  if (!unlocked) img.style.opacity = "0.35";

  const list = document.createElement("div");
  list.className = "badge-tier-players";

  const players = (badge.players || []).filter(p =>
    selectedPlayerId === "all" || p.id === selectedPlayerId
  );

  if (players.length) {
    players.forEach(p => {
      const div = document.createElement("div");
      div.className = "badge-player";
      div.textContent = p.name;
      list.appendChild(div);
    });
  } else {
    const div = document.createElement("div");
    div.className = "badge-placeholder";
    div.textContent = "—";
    list.appendChild(div);
  }

  row.appendChild(img);
  row.appendChild(list);
  wrapper.appendChild(row);

  return wrapper;
}
   
  /* ---------- TIERED (PROGRESSIVE – 2x2 WITH HISTORY) ---------- */

  const tierGrid = document.createElement("div");
  tierGrid.className = "badge-tier-grid";

  const tierOrder = ["bronze", "silver", "gold", "prestige"];
  const tierIndex = { bronze: 0, silver: 1, gold: 2, prestige: 3 };

  // Find højeste tier pr spiller
  const highestTierByPlayer = {};

  tierOrder.forEach(tierId => {
    const tier = badge.tiers?.[tierId];
    (tier?.players || []).forEach(p => {
      const idx = tierIndex[tierId];
      if (
        highestTierByPlayer[p.id] === undefined ||
        idx > highestTierByPlayer[p.id]
      ) {
        highestTierByPlayer[p.id] = idx;
      }
    });
  });

tierOrder.forEach(tierId => {
  const idx = tierIndex[tierId];
  const tier = badge.tiers?.[tierId];

  const tierDiv = document.createElement("div");
  tierDiv.className = "badge-tier";

  const img = document.createElement("img");
  img.src = `assets/badges/${badge.id}_${idx + 1}.png`;
  img.dataset.badgeName = badge.name;
  img.style.maxWidth = "256px";

  const tierPlayers = tier?.players || [];
  const isTierUnlocked = tierPlayers.length > 0;

  // ✅ threshold for DETTE tier (kan være number eller object)
  const threshold = (() => {
    const t = badge.tierThresholds;
    if (!Array.isArray(t)) return null;

    // hvis tiers er objects med id/threshold, så match på tierId først
    const byId =
      t.find(x => x && typeof x === "object" && x.id === tierId) || null;

    const raw = byId ?? t[idx];
    if (raw == null) return null;

    if (typeof raw === "object") {
      // understøt både {threshold: ...} og evt. {min: ...}
      return raw.threshold ?? raw.min ?? null;
    }

    return raw; // number
  })();

  // ✅ overlayText pr tier
  if (!isTierUnlocked) {
    img.dataset.overlayText = "Not yet unlocked";
    img.style.opacity = "0.35";
    tierDiv.classList.add("locked");
  } else if (typeof badge.overlayText === "function" && threshold != null) {
    img.dataset.overlayText = badge.overlayText(threshold);
  } else {
    // fallback (burde næsten aldrig ske efter fixes)
    img.dataset.overlayText = badge.description || badge.name || "";
  }

  tierDiv.appendChild(img);

  const list = document.createElement("div");
  list.className = "badge-tier-players";

  const active = [];
  const greyed = [];

  Object.entries(highestTierByPlayer).forEach(([pid, maxIdx]) => {
    const entry = (tier?.players || []).find(p => p.id === pid);
    if (!entry) return;

    if (maxIdx === idx) active.push(entry);
    else if (maxIdx > idx) greyed.push(entry);
  });

  if (!active.length && !greyed.length) {
    const span = document.createElement("div");
    span.className = "badge-placeholder";
    span.textContent = "Not yet unlocked";
    list.appendChild(span);
  } else {
    active.forEach(p => {
      if (selectedPlayerId !== "all" && p.id !== selectedPlayerId) return;
      const div = document.createElement("div");
      div.className = "badge-player";
      div.textContent = p.name;
      list.appendChild(div);
    });

    greyed.forEach(p => {
      if (selectedPlayerId !== "all" && p.id !== selectedPlayerId) return;
      const div = document.createElement("div");
      div.className = "badge-player demoted";
      div.textContent = p.name;
      list.appendChild(div);
    });
  }

  tierDiv.appendChild(list);
  tierGrid.appendChild(tierDiv);
});

  wrapper.appendChild(tierGrid);
  return wrapper;
}

function renderSingleBadges(badges) {
  const container = document.getElementById("badges-single");
  container.innerHTML = "";

  badges
    .filter(b => b.type === "single")
    .forEach(badge => {
      const div = document.createElement("div");
      div.className = "badge-card" + (badge.unlocked ? "" : " locked");

      const img = document.createElement("img");
      img.src = `assets/badges/${badge.id}.png`;
       // Per-tier overlay text:
// - locked tiers: "Not yet unlocked"
// - unlocked tiers: use engine overlayText(threshold)
if (typeof badge.overlayText === "function" && Array.isArray(badge.tierThresholds)) {
  const threshold = badge.tierThresholds[idx];
  if (threshold !== undefined && threshold !== null) {
    img.dataset.overlayText = badge.overlayText(threshold);
  }
}
      img.style.maxWidth = "256px";

      const title = document.createElement("h3");
      title.textContent = badge.name;

      const desc = document.createElement("p");
      desc.textContent = badge.unlocked
        ? badge.description
        : "Not unlocked yet";

      const players = document.createElement("p");
      players.className = "muted";
      players.textContent = badge.players.length
        ? badge.players.map(p => p.name).join(", ")
        : "—";

      div.append(img, title, desc, players);
      container.appendChild(div);
    });
}

/* =====================================================
   BADGE OVERLAY
===================================================== */

function initBadgeOverlay() {
  const overlay = document.getElementById("badge-overlay");
  const backdrop = document.getElementById("badge-overlay-backdrop");
  const img = document.getElementById("badge-overlay-img");
  const text = document.getElementById("badge-overlay-text");

  if (!overlay) return;

  function close() {
    overlay.style.display = "none";
    img.src = "";
    text.textContent = "";
  }

  // click outside
  backdrop.addEventListener("click", close);

  // ESC key
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") close();
  });

  // delegate badge clicks
document.addEventListener("click", e => {
const imgEl = e.target.closest("img[data-overlay-text]");
if (!imgEl || imgEl.dataset.noOverlay === "true") return;

  const src = imgEl.src;
  const wrapper =
    imgEl.closest(".badge-block") ||
    imgEl.closest(".badge-tier");

  const label =
    wrapper?.querySelector(".badge-title")?.textContent || "";

  if (overlay.style.display === "block") {
    close();
  } else {
  img.src = src;

  const customText = imgEl.dataset.overlayText || "";

  text.textContent = customText
    ? customText
    : label;

  overlay.style.display = "block";
}
});
}

/* =====================================================
   RENDER DEATH STATS
===================================================== */

function renderDeathStatsFromPlayers(players, peopleMap) {
  const set = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  const deaths = [];
  const playerCount = players.length;

  players.forEach(player => {
    const entry = player.entries?.[seasonYear];
    if (!entry || entry.active === false) return;

    (entry.picks || []).forEach(pick => {
      if (!isSeasonDeath(pick,seasonYear)) return;

      const birth =
        pick.birthDate ||
        (pick.personId && peopleMap[pick.personId]?.birthDate);

      if (!birth) return;

      const age = calculateAgeAtDeath(birth, pick.deathDate);
      if (age == null) return;

      deaths.push({
        personId: pick.personId || pick.normalizedName,
        name:
          (pick.personId && peopleMap[pick.personId]?.name) ||
          pick.normalizedName ||
          "Unknown",
        deathDate: pick.deathDate,
        age,
        player: player.name
      });
    });
  });

  // 1. Confirmed deaths
  set("stat-deaths-count", deaths.length || "0");

  if (deaths.length === 0) {
    set("stat-deaths-first-blood", "—");
    set("stat-deaths-youngest", "—");
    set("stat-deaths-oldest", "—");
    set("stat-deaths-average-age", "—");
    set("stat-deaths-clean-kills", "—");
    set("stat-deaths-mass-casualty", "—");
    return;
  }

  // Group by death date
  const byDate = {};
  deaths.forEach(d => {
    byDate[d.deathDate] ??= [];
    byDate[d.deathDate].push(d);
  });

  // 2. First Blood
  const firstDate = Object.keys(byDate).sort()[0];
  const firstBlood = byDate[firstDate];
  set(
    "stat-deaths-first-blood",
    `${firstBlood[0].name} (${firstBlood.map(d => d.player).join(", ")})`
  );

  // 3. Youngest death
  const youngest = deaths.reduce((a, b) => (a.age < b.age ? a : b));
  set(
    "stat-deaths-youngest",
    `${youngest.name} (${youngest.age.toFixed(2)})`
  );

  // 4. Oldest death
  const oldest = deaths.reduce((a, b) => (a.age > b.age ? a : b));
  set(
    "stat-deaths-oldest",
    `${oldest.name} (${oldest.age.toFixed(2)})`
  );

  // 5. Average age at death
  const avgAge =
    deaths.reduce((sum, d) => sum + d.age, 0) / deaths.length;
  set("stat-deaths-average-age", avgAge.toFixed(2));

  // 6. Clean kills
  const perPerson = {};
  deaths.forEach(d => {
    perPerson[d.personId] ??= new Set();
    perPerson[d.personId].add(d.player);
  });

  const cleanKills = Object.values(perPerson).filter(
    players => players.size === 1
  ).length;

  set("stat-deaths-clean-kills", cleanKills.toString());

  // 7. Mass casualty events (≥ 50% of players)
  const massCasualties = Object.values(byDate).filter(
    list => list.length / playerCount >= 0.5
  ).length;

  set("stat-deaths-mass-casualty", massCasualties.toString());
}

/* =====================================================
   RENDER HALL OF FAME
===================================================== */

function renderHall() {
  const el = document.getElementById("stats-hof");
  if (!el) return;

  el.innerHTML = `
    <p class="muted">Hall of Fame will be unlocked once the season is finalized.</p>
  `;
}

/* =====================================================
   HALL OF FAME YEAR TABS
===================================================== */

async function initHallOfFameTabs() {
  const tabs=document.getElementById("hof-tabs");
  if(!tabs) return;
  const host=document.getElementById("stats-hof");
  for(let n=2026;n<=Number(seasonYear)+1;n++) {
    const year=String(n);
    let button=tabs.querySelector(`button[data-year="${year}"]`);
    if(!button) { button=document.createElement("button");button.dataset.year=year;button.textContent=year;tabs.append(button); }
    let section=document.getElementById("hof-"+year);
    if(!section){section=document.createElement("div");section.className="hof-year";section.id="hof-"+year;host.append(section);}
    section.replaceChildren();
    section.style.display="none";
    const text=document.createElement("p");
    section.append(text);
    if(year>=seasonYear){text.textContent="Season not finalized yet.";continue;}
    try {
      const archive=await fetchArchive(year);
      if(!archive){text.textContent="No sealed archive available.";continue;}
      text.textContent="Final standings – "+year;
      const table=document.createElement("table");
      const header=table.createTHead().insertRow();
      for(const label of ["Rank","Player","Points","Hits"]){const th=document.createElement("th");th.textContent=label;header.append(th);}
      const body=table.createTBody();
      for(const row of archive.ranking||[]){const tr=body.insertRow();for(const val of [row.rank,row.name,row.totalScore,row.hits])tr.insertCell().textContent=val;}
      section.append(table);
      const first=document.createElement("p");
      first.textContent="First Blood: "+((archive.firstBlood||[]).map(p=>p.playerName+" – "+p.name).join("; ")||"—");
      section.append(first);
      const badgeTitle=document.createElement("h3");badgeTitle.textContent="Final badges";section.append(badgeTitle);
      const ul=document.createElement("ul");
      for(const badge of (archive.badges||[]).filter(b => b.id !== "july_sweep")){
        const winners=[...(badge.players||[]).map(p=>p.name),
          ...Object.entries(badge.tiers||{}).flatMap(([tier,data])=>Array.isArray(data?.players)?data.players.map(p=>p.name+" ("+tier+")"):[])].filter(Boolean);
        if(winners.length){const li=document.createElement("li");li.textContent=(badge.name||badge.id)+": "+winners.join(", ");ul.append(li);}
      }
      section.append(ul);
    } catch(error){text.textContent="Archive could not be loaded: "+error.message;}
  }
  const buttons=tabs.querySelectorAll("button");
  const sections=host.querySelectorAll(".hof-year");
  for(const btn of buttons) {
    btn.disabled=false;
    btn.addEventListener("click",()=>{
      buttons.forEach(b=>b.classList.toggle("active",b===btn));
      sections.forEach(s=>s.style.display=s.id==="hof-"+btn.dataset.year?"block":"none");
    });
  }
  tabs.querySelector('button[data-year="2025"]')?.click();
}

/* =====================================================
   INIT
===================================================== */

document.addEventListener("DOMContentLoaded", async () => {
  try { await initializeSeason(); } catch(e) { document.querySelector("h1").textContent="Unable to load season: "+e.message; return; }
  await initHallOfFameTabs();
  initTabs();

  // Overall is standalone and read-only
  renderOverallStats();

  // Load all aggregated data
  const playersSnap = await getDocs(collection(db, "players"));

  const allPlayers=playersSnap.docs.map(pDoc=>({...pDoc.data(),id:pDoc.id}));
  const players=seasonYear==="2026"?legacyStatsPlayers(allPlayers):allPlayers.filter(p=>isParticipant(p,seasonYear)).map(p=>projectForStats(p,seasonYear));
  
    const peopleSnap = await getDocs(collection(db, "people"));
  const peopleMap = {};

    peopleSnap.forEach(doc => {
      peopleMap[doc.id] = doc.data();
    });

   // Build deaths map for badges (playerId -> [deathDate])
const deathsByPlayer = {};

players.forEach(player => {
  const entry = player.entries?.[seasonYear];
  if (!entry) return;

  (entry.picks || []).forEach(pick => {
    if (!isSeasonDeath(pick,seasonYear)) return;

    if (!deathsByPlayer[player.id]) {
      deathsByPlayer[player.id] = [];
    }
    deathsByPlayer[player.id].push(pick.deathDate);
  });
});

const badgeContext = seasonYear==="2026"?legacyBadgeContext(allPlayers):{
  year:seasonYear,
  players: players.map(p => {
    const score = buildScoreTable([p], seasonYear)[0] || {};
return {
  ...p,
  hits: score.hits || 0,
  totalScore: score.total || 0,
  penalty: score.penalty || 0,
  approvedPicks: score.picks?.filter(x => x.status === "approved").length || 0,
  avgPickAge: score.avgPickAge || null
};
  }),
  deaths: deathsByPlayer
};

localStorage.removeItem(BADGE_PLAYER_STORAGE_KEY);
const storedPlayer = "all";

setupBadgePlayerDropdown(badgeContext.players, (playerId) => {
  // renderBadges() håndterer selv at holde korrekt badge-subtab aktiv
  // baseret på localStorage("badgeSubTab"), så vi skal ikke tvinge UI her.
  renderBadges(badgeContext, playerId);
});

document.querySelectorAll("#badge-tabs button").forEach(btn => {
  btn.addEventListener("click", () => {
    document
      .querySelectorAll("#badge-tabs button")
      .forEach(b => b.classList.remove("active"));

    btn.classList.add("active");

    const tab = btn.dataset.badgeTab;

    // ✅ GEM SUB-TAB
    localStorage.setItem("badgeSubTab", tab);

    document.getElementById("badges-single").style.display =
      tab === "single" ? "block" : "none";

    document.getElementById("badges-progressive").style.display =
      tab === "progressive" ? "block" : "none";
  });
});

renderOverallStats();
renderDeathStatsFromPlayers(players, peopleMap);
renderFunStats(players, peopleMap);
renderAgeAndPickStats(players, peopleMap);
renderBadges(badgeContext);
renderBehaviorStats(players, peopleMap);
initBadgeOverlay();

});

/* =====================================================
   RENDER OVERALL STATS
===================================================== */

async function renderOverallStats() {
  const playersSnap = await getDocs(collection(db, "players"));

  let activePlayers = 0;
  let totalPicks = 0;
  let totalCelebrityPicks = 0;
  const uniqueCelebrities = new Set();
  // Preserve any already-paid legacy 2026 fee in the historical prize pool.
  let julySweepUsers = 0;

  playersSnap.forEach(docu => {
    const p = docu.data();
    if (!isParticipant(p, seasonYear)) return;

    activePlayers++;

    const entry = p.entries?.[seasonYear];
    if (!entry) return;

    const picks = entry.picks || [];

    totalPicks += picks.length;
    totalCelebrityPicks += picks.length;

    if (seasonYear === "2026" && entry.usedJulySweep === true) {
      julySweepUsers++;
    }

    picks.forEach(pick => {
      if (pick.personId) {
        uniqueCelebrities.add(pick.personId);
      } else if (pick.normalizedName) {
        uniqueCelebrities.add(pick.normalizedName);
      }
    });
  });

  const prizePool =
    activePlayers * 15 + julySweepUsers * 15;

  // Update DOM (match existing HTML)
  const set = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  set("stat-active-players", activePlayers);
  set("stat-total-picks", totalPicks);
  set("stat-total-celebrity-picks", totalCelebrityPicks);
  set("stat-unique-celebrities", uniqueCelebrities.size);
  set("stat-prize-pool", prizePool);
}

   /* =====================================================
   RENDER AGE & PICKS STATS
===================================================== */

function renderAgeAndPickStats(players, peopleMap) {
  const scores = buildScoreTable(players, seasonYear);
  const now = new Date();

  const allAges = [];
  const perPlayer = [];

  let youngestAge = null;
  let youngestPicks = [];
  let oldestAge = null;
  let oldestPicks = [];

  scores.forEach(player => {
    const ages = [];

    player.picks.forEach(pick => {
      if (pick.status !== "approved") return;
const birth =
  pick.birthDate ||
  (pick.personId && peopleMap[pick.personId]?.birthDate);

const bd = toDateAny(birth);
if (!bd) return;

const age = computeAgeDecimal(birth, now);
if (age === null) return;

      ages.push(age);
      allAges.push(age);

      const pp = Math.round(
        calculateHitPoints(birth, now.toISOString())
      );

      const personName =
        (pick.personId && peopleMap[pick.personId]?.name) ||
        pick.normalizedName ||
        "Unknown";

      // Youngest
      if (youngestAge === null || age < youngestAge) {
        youngestAge = age;
        youngestPicks = [{
          person: personName,
          age,
          pp,
          player: player.name
        }];
      } else if (Math.abs(age - youngestAge) < 0.01) {
        youngestPicks.push({
          person: personName,
          age,
          pp,
          player: player.name
        });
      }

      // Oldest
      if (oldestAge === null || age > oldestAge) {
        oldestAge = age;
        oldestPicks = [{
          person: personName,
          age,
          pp,
          player: player.name
        }];
      } else if (Math.abs(age - oldestAge) < 0.01) {
        oldestPicks.push({
          person: personName,
          age,
          pp,
          player: player.name
        });
      }
    });

    if (ages.length) {
      const avgAge = avg(ages);
      const sorted = [...ages].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const medianAge =
        sorted.length % 2
          ? sorted[mid]
          : (sorted[mid - 1] + sorted[mid]) / 2;

      perPlayer.push({
        name: player.name,
        avg: avgAge,
        median: medianAge
      });
    }
  });

  /* ---------- GLOBAL AVG / MEDIAN ---------- */

  const set = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  if (allAges.length) {
    const sorted = [...allAges].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const globalMedian =
      sorted.length % 2
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;

    set("stat-avg-age-global", avg(allAges).toFixed(1));
    set("stat-median-age-global", globalMedian.toFixed(1));
  }

  /* ---------- YOUNGEST / OLDEST OUTPUT ---------- */

  function formatPickedBy(list) {
    const names = [...new Set(list.map(p => p.player))];
    if (names.length <= 1) return `Picked by ${names[0]}`;
    return `Picked by ${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  }

  if (youngestPicks.length) {
    const p = youngestPicks[0];
    set(
      "stat-youngest-pick",
      `${p.person} (Age: ${p.age.toFixed(2)} · Potential Points: ${p.pp})`
    );
    set(
      "stat-youngest-picked-by",
      formatPickedBy(youngestPicks)
    );
  }

  if (oldestPicks.length) {
    const p = oldestPicks[0];
    set(
      "stat-oldest-pick",
      `${p.person} (Age: ${p.age.toFixed(2)} · Potential Points: ${p.pp})`
    );
    set(
      "stat-oldest-picked-by",
      formatPickedBy(oldestPicks)
    );
  }

  /* ---------- PER PLAYER LIST ---------- */

  const ul = document.getElementById("stat-age-per-player");
  if (!ul) return;

  ul.innerHTML = "";

perPlayer
  .sort((a, b) => b.avg - a.avg)
  .forEach(p => {
    const li = document.createElement("li");
    li.innerHTML = `
      <strong>${p.name}</strong> –
      Avg: ${p.avg.toFixed(2)} 
     <i>(Median: ${p.median.toFixed(2)})</i)
    `;
    ul.appendChild(li);
  });

}

/* =====================================================
   RENDER FUN STATS
===================================================== */

function renderFunStats(players, peopleMap) {
  const scores = buildScoreTable(players, seasonYear);

  const nameToId = buildNameToIdMap(peopleMap); // ← DEN MANGLEDE LINJE

const set = (id, value) => {
  const el = document.getElementById(id);
  if (!el) return;

  if (typeof value === "string" && value.includes("<br>")) {
    el.innerHTML = value;
  } else {
    el.textContent = value;
  }
};

  /* ===============================
     BUILD MAPS
  =============================== */

  const pickFrequency = {};          // personId -> count
  const personPlayers = {};          // personId -> [playerName]
  const playerUniqueCount = {};      // player -> unique picks
  const playerApprovedCount = {};    // player -> approved picks
  const playerHits = {};             // player -> hits
  const overlapMap = {};             // "A|B" -> count
  const cleanKills = {};             // player -> unique hits

// ---------- PASS 1: build global frequency ----------
scores.forEach(s => {
  playerUniqueCount[s.name] = 0;
  playerApprovedCount[s.name] = 0;
  playerHits[s.name] = s.hits || 0;

  const seen = new Set();

  s.picks.forEach(pick => {
    if (pick.status !== "approved") return;

    const pid = getPersonKey(pick, peopleMap, nameToId);
    if (!pid) return;

    playerApprovedCount[s.name]++;
    seen.add(pid);
  });

  seen.forEach(pid => {
    pickFrequency[pid] = (pickFrequency[pid] || 0) + 1;
  });
});

// ---------- PASS 2: per-player unique ----------
scores.forEach(s => {
  const seen = new Set();

  s.picks.forEach(pick => {
    if (pick.status !== "approved") return;

    const pid = getPersonKey(pick, peopleMap, nameToId);
    if (!pid) return;

    seen.add(pid);
  });

  seen.forEach(pid => {
    if (pickFrequency[pid] === 1) {
      playerUniqueCount[s.name]++;
    }
  });
});

  /* ===============================
     OVERLAPS (PAIRWISE)
  =============================== */

  scores.forEach(a => {
    scores.forEach(b => {
      if (a.name >= b.name) return;

      const aSet = new Set(
        a.picks.filter(p => p.status === "approved")
          .map(p => p.personId || p.normalizedName)
      );

      const bSet = new Set(
        b.picks.filter(p => p.status === "approved")
          .map(p => p.personId || p.normalizedName)
      );

      let overlap = 0;
      aSet.forEach(x => { if (bSet.has(x)) overlap++; });

      if (overlap > 0) {
        overlapMap[`${a.name}|${b.name}`] = overlap;
      }
    });
  });

  /* ===============================
     MOST PICKED CELEBRITY
  =============================== */

const topPicked = Object.entries(pickFrequency)
  .map(([pid, c]) => ({
    name: peopleMap[pid]?.name || pid,
    count: c
  }))
  .sort((a, b) =>
    b.count !== a.count
      ? b.count - a.count
      : a.name.localeCompare(b.name)
  )
  .slice(0, 3);

set(
  "stat-fun-most-picked",
  topPicked.length
    ? "<br>" + topPicked
        .map(x => `${x.name} (${x.count})`)
        .join("<br>")
    : "—"
);


  /* ===============================
     MOST / LEAST UNIQUE PICKS
  =============================== */

  const uniqueValues = Object.values(playerUniqueCount);
  const maxUnique = Math.max(...uniqueValues);
  const minUnique = Math.min(...uniqueValues);

const topUnique = Object.entries(playerUniqueCount)
  .map(([name, count]) => ({ name, count }))
  .sort((a, b) =>
    b.count !== a.count
      ? b.count - a.count
      : a.name.localeCompare(b.name)
  )
  .slice(0, 3);

set(
  "stat-fun-most-unique",
  topUnique.length
    ? "<br>" + topUnique
        .map(x => `${x.name} (${x.count})`)
        .join("<br>")
    : "—"
);

  set(
    "stat-fun-least-unique",
    Object.entries(playerUniqueCount)
      .filter(([, v]) => v === minUnique)
      .map(([n]) => n)
      .join(", ") + ` (${minUnique})`
  );

  /* ===============================
     MOST SHARED PICKS (PAIR)
  =============================== */

  const topPair = Object.entries(overlapMap)
    .sort((a, b) => b[1] - a[1])[0];

  set(
    "stat-fun-most-shared",
    topPair
      ? `${topPair[0].replace("|", " & ")} (${topPair[1]})`
      : "—"
  );

  /* ===============================
     CLEAN KILLS LEADER
  =============================== */

  scores.forEach(s => {
    cleanKills[s.name] = 0;
  });

  scores.forEach(s => {
    s.picks.forEach(pick => {
      if (!isSeasonDeath(pick,seasonYear)) return;
      const pid = getPersonKey(pick, peopleMap, nameToId);
      if (pid && personPlayers[pid]?.length === 1) {
        cleanKills[s.name]++;
      }
    });
  });

  const maxClean = Math.max(...Object.values(cleanKills));

  set(
    "stat-fun-clean-kills",
    maxClean > 0
      ? Object.entries(cleanKills)
          .filter(([, v]) => v === maxClean)
          .map(([n]) => n)
          .join(", ") + ` (${maxClean})`
      : "—"
  );

  /* ===============================
     UNLUCKIEST PLAYER
  =============================== */

// const rates = Object.entries(playerApprovedCount)
//   .map(([n, total]) => {
//     const hits = playerHits[n] || 0;
//     return total > 0
//       ? { name: n, rate: hits / total, hits, total }
//       : null;
//   })
//   .filter(Boolean);
// 
// const worst = rates.sort((a, b) => a.rate - b.rate)[0];
// 
// Temporarily disabled for launch
// set(
//   "stat-fun-unlucky",
//   worst
//     ? `${worst.name} (${worst.hits}/${worst.total} · ${(worst.rate * 100).toFixed(0)}%)`
//     : "—"
// );

  /* ===============================
     MOST PENALTIES (EXISTING)
  =============================== */

  const worstPenalty = Math.min(...scores.map(s => s.penalty));
  const penaltyPlayers = scores.filter(
    s => s.penalty === worstPenalty && worstPenalty < 0
  );

  set(
    "stat-fun-most-penalties",
    penaltyPlayers.length
      ? penaltyPlayers.map(p => `${p.name} (${p.penalty})`).join(", ")
      : "—"
  );
}


function renderBehaviorStats(players, peopleMap) {
  const scores = buildScoreTable(players, seasonYear);
  const now = new Date();
  const nameToId = buildNameToIdMap(peopleMap);

  const set = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  /* ============================
     PREP MAPS
  ============================ */

/* ---------- FIRST PASS: global frequency (UNIQUE PER PLAYER) ---------- */

const personFreq = {};
const playerData = {};
   
scores.forEach(s => {
  const seen = new Set();

  s.picks.forEach(pick => {
    if (pick.status !== "approved") return;

    const pid = getPersonKey(pick, peopleMap, nameToId);
    if (!pid) return;

    seen.add(pid);
  });

  // Tæl kun én gang pr spiller
  seen.forEach(pid => {
    personFreq[pid] = (personFreq[pid] || 0) + 1;
  });
});

/* ---------- SECOND PASS: per player stats ---------- */
scores.forEach(s => {
  playerData[s.name] = {
    approved: 0,
    unique: 0,
    under60: 0,
    over80: 0,
    ages: []
  };

  const seen = new Set();

  s.picks.forEach(pick => {
    if (pick.status !== "approved") return;

    const pid = getPersonKey(pick, peopleMap, nameToId);
    if (!pid) return;

    playerData[s.name].approved++;
    seen.add(pid);

    const birth =
      pick.birthDate ||
      (pick.personId && peopleMap[pick.personId]?.birthDate);

    const bd = toDateAny(birth);
    if (!bd) return;

    const age = computeAgeDecimal(birth, now);
    if (age === null) return;

    playerData[s.name].ages.push(age);

    if (age < 60) playerData[s.name].under60++;
    if (age >= 80) playerData[s.name].over80++;
  });

  /* global uniqueness check */
  seen.forEach(pid => {
    if (personFreq[pid] === 1) {
      playerData[s.name].unique++;
    }
  });
});

  /* ============================
     UNIQUENESS / COPYCAT
  ============================ */

  const uniqScores = Object.entries(playerData)
    .map(([name, d]) => ({
      name,
      unique: d.unique,
      approved: d.approved,
      pct: d.approved ? d.unique / d.approved : 0
    }))
    .sort((a, b) => b.pct - a.pct);

  if (!uniqScores.length) return;
  const topU = uniqScores[0];
  const lowU = uniqScores.at(-1);

  set(
    "stat-beh-unique",
    `${topU.name} - ${topU.unique}/${topU.approved} (${(topU.pct*100).toFixed(0)}%)`
  );

  set(
    "stat-beh-copycat",
    `${lowU.name} - ${lowU.approved-lowU.unique}/${lowU.approved} (${(100 - lowU.pct*100).toFixed(0)}%)`
  );

  /* ============================
     YOLO / COWARD
  ============================ */

   set("stat-beh-chaos", "—");

  const yoloRank = Object.entries(playerData)
    .map(([n,d]) => ({
      name: n,
      raw: d.under60,
      pct: d.approved ? d.under60/d.approved : 0
    }))
    .sort((a,b) => b.pct - a.pct)[0];

  const cowardRank = Object.entries(playerData)
    .map(([n,d]) => ({
      name: n,
      raw: d.over80,
      pct: d.approved ? d.over80/d.approved : 0
    }))
    .sort((a,b) => b.pct - a.pct)[0];

  set(
    "stat-beh-yolo",
    `${yoloRank.name} - ${yoloRank.raw} (${(yoloRank.pct*100).toFixed(0)}%)`
  );

  set(
    "stat-beh-coward",
    `${cowardRank.name} - ${cowardRank.raw} (${(cowardRank.pct*100).toFixed(0)}%)`
  );

  // Chaos Level disabled for launch
const chaosEl = document.getElementById("stat-beh-chaos");
if (chaosEl) chaosEl.closest("li")?.remove();

/* ============================
   CROWD INDEX (EXCEL-ALIGNED – UNIQUE PER PLAYER)
============================ */

const crowd = {};
const playerPicks = {};

scores.forEach(s => {
  const unique = new Set();
  let total = 0;

  // 1) find unikke celebrities
  s.picks.forEach(pick => {
    if (pick.status !== "approved") return;
    const pid = getPersonKey(pick, peopleMap, nameToId);
    if (!pid) return;
    unique.add(pid);
  });

unique.forEach(pid => {
  const freq = personFreq[pid] || 0;
  if (freq > 1) {
    total += freq;
  }
});

  crowd[s.name] = total;
  playerPicks[s.name] = unique;
});


// Render Crowd Index list
const crowdUl = document.getElementById("stat-beh-crowd");
if (crowdUl) {
  crowdUl.innerHTML = "";

  Object.entries(crowd)
    .sort((a, b) => b[1] - a[1])
    .forEach(([name, value]) => {
      const li = document.createElement("li");
      li.textContent = `${name} (${value})`;
      crowdUl.appendChild(li);
    });
}

/* ============================
   OVERLAP NETWORK (DERIVED – VISUAL ONLY)
============================ */

const overlapLinks = [];
const names = Object.keys(playerPicks);

for (let i = 0; i < names.length; i++) {
  for (let j = i + 1; j < names.length; j++) {
    const a = names[i];
    const b = names[j];

    let shared = 0;
    playerPicks[a].forEach(pid => {
      if (playerPicks[b].has(pid)) shared++;
    });

    if (shared > 0) {
      overlapLinks.push({
        source: a,
        target: b,
        weight: shared
      });
    }
  }
}

renderOverlapNetwork({
  nodes: names.map(name => ({
    id: name,
    size: playerPicks[name].size
  })),
  links: overlapLinks
});

  /* ============================
     OVERLAP NETWORK (HTML)
  ============================ */
   
function renderOverlapNetwork(graph) {
  const svg = d3.select("#overlap-network");
  if (svg.empty()) return;

  // Stop tidligere simulation (ellers kan du få “spøgelses-ticks” og mærkelig dobbelt-render)
  const prevSim = svg.node().__sim;
  if (prevSim) prevSim.stop();

  // Responsiv bredde (mobilvenlig) – ingen side-scroll
  const container = svg.node().parentElement || document.body;
  const width = Math.max(320, Math.min(900, container.clientWidth || 900));
  const height = Math.max(420, Math.round(width * 0.70));

  svg
    .attr("width", width)
    .attr("height", height)
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("preserveAspectRatio", "xMinYMid meet");

  svg.selectAll("*").remove();

   svg.on("click", () => {
  nodeGroup.transition().style("opacity", 1);
  link.transition().style("opacity", 0.55);
});

  // Kopiér data så D3 ikke muterer dit graph-objekt på tværs af renders
  const nodes = graph.nodes.map(n => ({ ...n }));
  const links = graph.links.map(l => ({ ...l }));

  const simulation = d3.forceSimulation(nodes)
    .force(
      "link",
      d3.forceLink(links)
        .id(d => d.id)
        // mere spredning + lidt kortere afstand når weight er høj
        .distance(d => Math.max(80, 200 - Math.min(d.weight * 7, 120)))
        .strength(0.12)
    )
    .force("charge", d3.forceManyBody().strength(-900))
    // venstre-justér visuelt: center ligger til venstre for midten
    .force("center", d3.forceCenter(width * 0.35, height / 2))
    .force("collision", d3.forceCollide().radius(36));

  // Gem simulation så vi kan stoppe den ved næste render
  svg.node().__sim = simulation;

  const link = svg.append("g")
    .attr("stroke", "#999")
    .attr("stroke-opacity", 0.55)
    .selectAll("line")
    .data(links)
    .enter()
    .append("line")
    .attr("stroke-width", d => Math.max(1, Math.sqrt(d.weight)));

  const nodeGroup = svg.append("g")
    .selectAll("g")
    .data(nodes)
    .enter()
    .append("g")
    .call(
      d3.drag()
        .on("start", dragstarted)
        .on("drag", dragged)
        .on("end", dragended)
    );

  const node = nodeGroup.append("circle")
    .attr("r", d => 8 + d.size * 0.35)
    .attr("fill", "#8b0000");

  // Labels (én gang, ikke dobbelt)
  nodeGroup.append("text")
    .text(d => d.id)
    .attr("x", 12)
    .attr("y", 4)
    .style("font-size", "11px")
    .style("pointer-events", "none");

  // Tooltip på node (sum af weights = Crowd Index)
  node.append("title").text(d => {
    const connected = links.filter(l => l.source.id === d.id || l.target.id === d.id);
    const total = connected.reduce((s, l) => s + l.weight, 0);
    return `${d.id}\nCrowd Index: ${total}`;
  });
   
node.on("click", (event, d) => {
  const connected = new Set();

  graph.links.forEach(l => {
    if (l.source.id === d.id) connected.add(l.target.id);
    if (l.target.id === d.id) connected.add(l.source.id);
  });

  connected.add(d.id);

  nodeGroup
    .transition()
    .style("opacity", n => connected.has(n.id) ? 1 : 0.15);

  link
    .transition()
    .style("opacity", l =>
      l.source.id === d.id || l.target.id === d.id ? 0.9 : 0.08
    );
});

  simulation.on("tick", () => {
    link
      .attr("x1", d => d.source.x)
      .attr("y1", d => d.source.y)
      .attr("x2", d => d.target.x)
      .attr("y2", d => d.target.y);

    nodeGroup.attr("transform", d => `translate(${d.x}, ${d.y})`);
  });
  
// Tooltip på links: viser præcist overlap
link.append("title")
  .text(d => `${d.source.id} ↔ ${d.target.id}: ${d.weight} shared picks`);

  function dragstarted(event, d) {
    if (!event.active) simulation.alphaTarget(0.4).restart();
    d.fx = d.x;
    d.fy = d.y;
  }
  function dragged(event, d) {
    d.fx = event.x;
    d.fy = event.y;
  }
  function dragended(event, d) {
    if (!event.active) simulation.alphaTarget(0);
    d.fx = null;
    d.fy = null;
  }
}

/* ============================
   AGE HEATMAP (HTML)
============================ */

const heat = document.getElementById("stat-beh-heatmap");
heat.innerHTML = "";

/* ============================
   HEATMAP – GLOBAL SCALE
============================ */

const table = document.createElement("table");
table.className = "heatmap";

/* Header */
const head = document.createElement("tr");
head.innerHTML =
  "<th>Player</th>" +
  ageBuckets
    .map(([min, max]) =>
      `<th>${max >= 200 ? `${min}+` : `${min}–${max}`}</th>`
    )
    .join("");
table.appendChild(head);

/* Først: find GLOBAL max (til farveskala) */
let globalMax = 0;

Object.values(playerData).forEach(d => {
  ageBuckets.forEach(([min, max]) => {
    const count = d.ages.filter(a => a >= min && a < (max + 1)).length;
    if (count > globalMax) globalMax = count;
  });
});

/* Fallback hvis alt er 0 */
if (globalMax === 0) globalMax = 1;

/* Rows */
Object.entries(playerData)
  .sort((a, b) => a[0].localeCompare(b[0]))
  .forEach(([playerName, data]) => {

  const row = document.createElement("tr");

  const nameCell = document.createElement("td");
  nameCell.textContent = playerName;
  row.appendChild(nameCell);

  ageBuckets.forEach(([min, max]) => {
    const count = data.ages.filter(a => a >= min && a < (max + 1)).length;

    const cell = document.createElement("td");
    if (count > 0) {
      const intensity = count / globalMax; // 0 → 1
      cell.style.backgroundColor = `rgba(139, 0, 0, ${intensity})`;
      cell.textContent = count;
    } else {
      cell.textContent = "";
    }

    row.appendChild(cell);
  });

  table.appendChild(row);
});

heat.appendChild(table);
}
