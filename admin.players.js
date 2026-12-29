import {remainingSlots,requiresReplacementReview,mayRemovePick} from "./active-list-policy.js";
import { emptyEntry, isParticipant, scoreHistoryFor, PICK_LIMIT, validISO, escapeHTML } from "./season-domain.js";
import { seasonYear, entryPath, assertEditableSeason, isDraft, editingPlayers, editingPlayerRef, editingPersonSnapshot } from "./season-store.js";
console.log("admin.players.js loaded");

/* =====================================================
   IMPORTS
===================================================== */

import {
  db,
  normalizeName,
  parseFlexibleDate,
  parsePickLine,
  splitLines,
  getOrCreatePerson,
  formatDateForDisplay,
  calculatePlayerTotals,
  refreshAdminViews,
  attachModalDirtyTracking,
  getPlayersSnap
} from "./admin.core.js";

import {
  doc,
  getDocFromServer,
  collection,
  getDocsFromServer
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { addDoc, updateDoc, deleteDoc, setDoc } from "./admin-writes.js";

/* =====================================================
   PLAYER OVERVIEW
===================================================== */

function sortPlayers(players) {
  return players.sort((a, b) => {
    let A, B;

    switch (playersSortKey) {
      case "approved":
        A = a.approvedCount ?? 0;
        B = b.approvedCount ?? 0;
        break;

      case "score":
        A = a.score ?? 0;
        B = b.score ?? 0;
        break;

      case "name":
      default:
        A = (a.p?.name || "").toLowerCase();
        B = (b.p?.name || "").toLowerCase();
    }

    if (A === B) return 0;

    if (playersSortDir === "asc") {
      return A > B ? 1 : -1;
    } else {
      return A < B ? 1 : -1;
    }
  });
}

export async function loadPlayers(options = {}) {
  const { force = false } = options;
  const snap = await getPlayersSnap(force);

  const activeBody = document.querySelector("#players-table tbody");
  const inactiveBody = document.querySelector("#inactive-players-table tbody");

  if (activeBody) activeBody.innerHTML = "";
  if (inactiveBody) inactiveBody.innerHTML = "";

const activePlayers = [];
const inactivePlayers = [];

snap.forEach(docu => {
  const p = docu.data();

  const {
    hitPoints,
    penalty,
    approvedCount
  } = calculatePlayerTotals(p);

  const listActive = isParticipant(p, seasonYear);

  const scoreDisplay = listActive
    ? (penalty !== 0
        ? `${hitPoints} (${penalty}) = ${hitPoints + penalty}`
        : `${hitPoints}`)
    : "—";

  const rowData = {
    docu,
    p,
    approvedCount,
    score: hitPoints + penalty,
    scoreDisplay,
    listActive
  };

  if (p.entries?.[seasonYear] && (seasonYear === "2026" ? p.active !== false : listActive)) {
    activePlayers.push(rowData);
  } else {
    inactivePlayers.push(rowData);
  }
});

/* ---------- SORT ACTIVE PLAYERS ---------- */
sortPlayers(activePlayers);

/* ---------- RENDER ACTIVE ---------- */
activePlayers.forEach(({ docu, p, approvedCount, scoreDisplay, listActive }) => {
  if (!activeBody) return;

  activeBody.innerHTML += `
    <tr>
      <td>
        ${escapeHTML(p.name)}
        ${listActive ? "" : `<span title="List deactivated"> ❄️</span>`}
      </td>

      <td>
        ${listActive ? `${approvedCount} / 20` : "inactive"}
      </td>

      <td>${scoreDisplay}</td>

      <td>
        <button class="validate-btn" data-id="${escapeHTML(docu.id)}">Validate</button>
        <button class="minus-btn" data-id="${escapeHTML(docu.id)}" ${listActive ? "" : "disabled"}>−1</button>
        <button class="undo-minus-btn" data-id="${escapeHTML(docu.id)}" ${listActive ? "" : "disabled"}>Undo</button>
        <button class="edit-player-btn" data-id="${escapeHTML(docu.id)}">Edit</button>
        <button class="delete-player-btn" data-id="${escapeHTML(docu.id)}">Deactivate</button>
      </td>
    </tr>
  `;
});

/* ---------- RENDER INACTIVE (unchanged order) ---------- */
inactivePlayers.forEach(({ docu, p }) => {
  if (!inactiveBody) return;

  inactiveBody.innerHTML += `
    <tr style="opacity:.6">
      <td>${escapeHTML(p.name)}</td>
      <td>
        <button class="restore-player-btn" data-id="${escapeHTML(docu.id)}">Restore</button>

      </td>
    </tr>
  `;
});

  bindPlayerActions();
}

document
  .querySelectorAll("#players-table th[data-sort]")
  .forEach(th => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;

      if (playersSortKey === key) {
        playersSortDir =
          playersSortDir === "asc" ? "desc" : "asc";
      } else {
        playersSortKey = key;
        playersSortDir = "asc";
      }

      loadPlayers();
    });
  });

/* =====================================================
   PLAYER ACTIONS
===================================================== */

function bindPlayerActions() {

  // =========================
  // VALIDATE
  // =========================
  document.querySelectorAll(".validate-btn").forEach(btn => {
    btn.onclick = () => openValidateModal(btn.dataset.id);
  });

  // =========================
  // MINUS / UNDO
  // =========================
  document.querySelectorAll(".minus-btn").forEach(btn => {
    btn.onclick = () => giveMinusPoint(btn.dataset.id);
  });

  document.querySelectorAll(".undo-minus-btn").forEach(btn => {
    btn.onclick = () => undoMinusPoint(btn.dataset.id);
  });

  // =========================
  // DEACTIVATE PLAYER
  // =========================
  document.querySelectorAll(".delete-player-btn").forEach(btn => {
    btn.onclick = async () => {
      if (!confirm("Deactivate this player?")) return;

      const playerId = btn.dataset.id;

      await assertEditableSeason();
    await updateDoc(editingPlayerRef(playerId), {
        ...(seasonYear === "2026" ? {active:false} : {}),
        [entryPath("active")]: false
      });

      await loadPlayers({ force: true });
    };
  });

  // =========================
  // RESTORE PLAYER
  // =========================
  document.querySelectorAll(".restore-player-btn").forEach(btn => {
    btn.onclick = async () => {
      const playerId = btn.dataset.id;

      await assertEditableSeason();
      const ref=editingPlayerRef(playerId);
      const snap=await getDocFromServer(ref);
      if(!snap.exists()) return;
      await updateDoc(ref, {
        ...(seasonYear === "2026" ? {active:true} : {}),
        ...(snap.data().entries?.[seasonYear] ? {[entryPath("active")]:true} : {["entries."+seasonYear]:emptyEntry()})
      });

      await loadPlayers({ force: true });
    };
  });

  // =========================
  // DELETE PERMANENTLY
  // =========================
  document.querySelectorAll(".perma-delete-player-btn").forEach(btn => {
    btn.onclick = async () => {
      const playerId = btn.dataset.id;
      const ref = editingPlayerRef(playerId);
      const snap = await getDocFromServer(ref);
      const name = snap.exists() ? snap.data().name : "this player";

      if (!confirm(`PERMANENTLY delete "${name}"?`)) return;

      alert("Permanent deletion is disabled to preserve prior seasons. Deactivate the current season instead.");
      return;
      await loadPlayers({ force: true });
    };
  });

}

  /* ---------- Edit player ---------- */

let currentEditPlayerId = null;

document.addEventListener("click", e => {
  const btn = e.target.closest(".edit-player-btn");
  if (!btn) return;
  if (isDraft()) { alert("Player identity changes are disabled in draft. Edit from the active season."); return; }

  const playerId = btn.dataset.id;
  const row = btn.closest("tr");
  if (!row) return;

  const nameCell = row.querySelector("td");
  const currentName = nameCell?.textContent?.trim();
  if (!currentName) return;

  currentEditPlayerId = playerId;

  const input = document.getElementById("edit-player-name");
  input.value = currentName;

  const modal = document.getElementById("edit-player-modal");
modal.classList.remove("hidden");
attachModalDirtyTracking(modal);
modal.__resetDirty();

});

document.getElementById("cancel-edit-player-btn")
  ?.addEventListener("click", () => {
    currentEditPlayerId = null;
    const modal = document.getElementById("edit-player-modal");
    if (modal.__isDirty && modal.__isDirty()) {
  if (!confirm("You have unsaved changes. Close anyway?")) return;
}

modal.classList.add("hidden");
currentEditPlayerId = null;

  });

document.getElementById("save-edit-player-btn")
  ?.addEventListener("click", async () => {

    if (!currentEditPlayerId) return;

    const input = document.getElementById("edit-player-name");
    const newName = (input.value || "").replace(/\s+/g, " ").trim();
    if (!newName) return;

    const ref = editingPlayerRef(currentEditPlayerId);

await assertEditableSeason();
    await updateDoc(ref, {
  name: newName
});

// 🔄 Optimistic UI – opdatér navn direkte i tabellen
const row = document
  .querySelector(`.edit-player-btn[data-id="${CSS.escape(ref.id)}"]`)
  ?.closest("tr");

if (row) {
  const nameCell = row.querySelector("td");
  if (nameCell) nameCell.textContent = newName;
}

currentEditPlayerId = null;
document.getElementById("edit-player-modal")?.classList.add("hidden");

// ❌ ingen refresh her

  });

/* =====================================================
   ADD PLAYER
===================================================== */

document.getElementById("add-player-btn")?.addEventListener("click", async () => {
  const input = document.getElementById("new-player-name");
  const name = input.value.trim();
  if (!name) return;
  const existing = (await getPlayersSnap(true)).docs.find(p=>normalizeName(p.data().name||"")===normalizeName(name));
  if(existing){alert("Player already exists. Restore the player in this season instead.");return;}

  await assertEditableSeason();
  if(isDraft()) {
    const publicPlayers=(await getDocsFromServer(collection(db,"players"))).docs.filter(p=>normalizeName(p.data().name||"")===normalizeName(name));
    if(publicPlayers.length>1){alert("Ambiguous existing player identity");return;}
    if(publicPlayers.length===1){
      await setDoc(editingPlayerRef(publicPlayers[0].id),{name:publicPlayers[0].data().name,entries:{[seasonYear]:emptyEntry()}});
      input.value="";await loadPlayers();return;
    }
  }
    await addDoc(editingPlayers(), {
    name,
    active: true,
    locked: false,
    score: 0,
    scoreHistory: [],
    firstBlood: false,
    entries: { [seasonYear]: emptyEntry() },
    createdAt: new Date().toISOString()
  });

  input.value = "";
  loadPlayers();
});

/* =====================================================
   VALIDATE PICKS MODAL
===================================================== */

let currentValidatePlayerId = null;
let currentValidateListActive = true;

let playersSortKey = "name"; // name | approved | score
let playersSortDir = "asc"; // asc | desc

export async function openValidateModal(playerId) {
  currentValidatePlayerId = playerId;

  const snap = await getDocFromServer(editingPlayerRef(playerId));
  if (!snap.exists()) return;

  const listActive =
  snap.data().entries?.[seasonYear]?.active !== false;

currentValidateListActive = listActive;

const title = document.getElementById("validate-title");
if (title) {
  const playerName = snap.data()?.name || "";

  title.textContent = listActive
    ? `Validate picks (${seasonYear})${playerName ? " – " + playerName : ""}`
    : `Validate picks (${seasonYear})${playerName ? " – " + playerName : ""} ❄️ (list deactivated)`;
}

const picks =
  snap.data().entries?.[seasonYear]?.picks || [];
  const july=document.getElementById("july-sweep-btn");
  if(july){july.hidden=seasonYear!=="2026";july.disabled=true;}
  const clear=document.getElementById("delete-all-picks-btn");
  if(clear)clear.hidden=seasonYear!=="2026"&&!isDraft();

  const tbody = document.querySelector("#validate-picks-table tbody");
  const textarea = document.getElementById("import-picks");

  if (textarea) textarea.value = "";
  tbody.innerHTML = "";

  /* ---------- duplicate detection ---------- */

  const seen = new Map();

  picks.forEach(p => {
    const key = p.personId || normalizeName(p.normalizedName || p.raw);
    seen.set(key, (seen.get(key) || 0) + 1);
  });

  /* ---------- render rows ---------- */

  picks.forEach(pick => {
    const key = pick.personId || normalizeName(pick.normalizedName || pick.raw);
    const isDuplicate = seen.get(key) > 1;

    tbody.innerHTML += `
      <tr class="${isDuplicate ? "status-duplicate" : ""} ${pick.deathDate ? "is-dead" : ""}">
<td>
  ${
    pick.status === "approved"
      ? `<span class="cell-text">${escapeHTML(pick.normalizedName || pick.raw || "")}</span>`
      : `<input
           class="name-input"
           data-id="${escapeHTML(pick.id)}"
           value="${escapeHTML(pick.normalizedName || pick.raw || "")}"
         >`
  }
  ${pick.deathDate ? `<span class="death-mark" title="Deceased">✞</span>` : ""}
</td>

<td>
  ${
    pick.status === "approved"
      ? `<span class="cell-text">${escapeHTML(pick.birthDate ? formatDateForDisplay(pick.birthDate) : "")}</span>`
      : `<input
           class="date-input"
           data-id="${escapeHTML(pick.id)}"
           value="${escapeHTML(pick.birthDate ? formatDateForDisplay(pick.birthDate) : "")}"
         >`
  }
</td>

        <td>
          ${escapeHTML(pick.deathDate ? formatDateForDisplay(pick.deathDate) : "—")}
        </td>

        <td>
          ${escapeHTML(pick.status)}${isDuplicate ? " (duplicate)" : ""}
        </td>

        <td>
          ${
            pick.status !== "approved"
              ? `<button data-id="${escapeHTML(pick.id)}" data-action="approve">Approve</button>`
              : ""
          }
          ${mayRemovePick(pick,seasonYear,{draft:isDraft()})?`<button data-id="${escapeHTML(pick.id)}" data-action="delete">Delete</button>`:"Retained in history"}
        </td>
      </tr>
    `;
  });

  /* ---------- bind actions ---------- */

  tbody.querySelectorAll("button").forEach(btn => {
    btn.onclick = () =>
      handlePickAction(btn.dataset.id, btn.dataset.action);
  });

  document
    .getElementById("validate-picks-modal")
    .classList.remove("hidden");
 const deactivateBtnUI =
  document.getElementById("deactivate-list-btn");

if (deactivateBtnUI) {
  deactivateBtnUI.textContent = currentValidateListActive
    ? "Deactivate list ❄️"
    : "Restore list";
}
}

/* ---------- close modal ---------- */

document
  .getElementById("close-validate-btn")
  ?.addEventListener("click", () => {
    document
      .getElementById("validate-picks-modal")
      .classList.add("hidden");
  });

/* ---------- July Sweep (UI only) ---------- */

const deactivateBtn = document.createElement("button");
deactivateBtn.id = "deactivate-list-btn";

const deleteBtn = document.getElementById("delete-all-picks-btn");
const julyBtn = document.getElementById("july-sweep-btn");

if (julyBtn) {
  julyBtn.hidden = seasonYear !== "2026";

  const now = new Date();
  const july1 = new Date(seasonYear + "-07-01");

  julyBtn.disabled = true; // July Sweep has no implementation; never imply it is active

  julyBtn.onclick = () => {
    if (now < july1) {
      alert(
        "July Sweep can be activated from July 1st.\n\nThis replaces the active list."
      );
      return;
    }

    alert(
      "July Sweep activation will be implemented next.\n\nUI is ready."
    );
  };
}

document
  .getElementById("delete-all-picks-btn")
  ?.addEventListener("click", async () => {

    if (!currentValidatePlayerId) return;
    if(seasonYear!=="2026"&&!isDraft()){alert("Historical picks must be retained. Use deactivation or individual reviewed corrections.");return;}

    if (currentValidateListActive) {
      alert(
        "You must deactivate the list before it can be permanently deleted."
      );
      return;
    }

    if (
      !confirm(
        "PERMANENTLY delete this list?\n\nThis cannot be undone."
      )
    ) return;

    const ref = editingPlayerRef(currentValidatePlayerId);

    await assertEditableSeason();
    await updateDoc(ref, {
      [entryPath("picks")]: []
    });

    await loadPlayers();
    document.getElementById("validate-picks-modal").classList.add("hidden");
  });

const modalActions = document.querySelector(
  "#validate-picks-modal .modal-content"
);

if (modalActions && !document.getElementById("deactivate-list-btn")) {
  const btn = document.createElement("button");
  btn.id = "deactivate-list-btn";
  modalActions.insertBefore(
    btn,
    document.getElementById("delete-all-picks-btn")
  );

  btn.addEventListener("click", async () => {
    if (!currentValidatePlayerId) return;

    const ref = editingPlayerRef(currentValidatePlayerId);

    if (currentValidateListActive) {
      if (
        !confirm(
          "Deactivate this list?\n\nIt will be removed from the game but can be restored."
        )
      ) return;

      await assertEditableSeason();
    await updateDoc(ref, {
        [entryPath("active")]: false
      });
    } else {
      await assertEditableSeason();
    await updateDoc(ref, {
        [entryPath("active")]: true
      });
    }

    await loadPlayers();
    openValidateModal(currentValidatePlayerId);
  });
}

/* =====================================================
   IMPORT PICKS
===================================================== */

document.getElementById("import-picks-btn")?.addEventListener("click", async () => {
  if (!currentValidatePlayerId) return;

  const textarea = document.getElementById("import-picks");
  const rawText = textarea.value.trim();
  if (!rawText) return;

  const ref = editingPlayerRef(currentValidatePlayerId);
  const snap = await getDocFromServer(ref);
  if (!snap.exists()) return;

  const existing = snap.data().entries?.[seasonYear]?.picks || [];
  const newPicks = splitLines(rawText).map(parsePickLine);
  if(newPicks.length>remainingSlots(existing,seasonYear,{draft:isDraft()})){alert("Not enough available slots. Keep confirmed deaths as historical picks.");return;}
  if(requiresReplacementReview(existing,newPicks.length,seasonYear,{draft:isDraft()})&&!confirm("Confirm these replacements were submitted within the seven-day game rule. The original deceased picks will stay in history."))return;

  await assertEditableSeason();
    await updateDoc(ref, {
    [entryPath("picks")]: [...existing, ...newPicks]
  });

  textarea.value = "";
  openValidateModal(currentValidatePlayerId);
  loadPlayers();
});

/* =====================================================
   APPROVE / DELETE SINGLE PICK
===================================================== */

async function handlePickAction(pickId, action) {
  const ref = editingPlayerRef(currentValidatePlayerId);
  const snap = await getDocFromServer(ref);
  if (!snap.exists()) return;

  const picks = snap.data().entries?.[seasonYear]?.picks || [];
  const index = picks.findIndex(p => p.id === pickId);
  if (index === -1) return;

  const pick = picks[index];

  if (action === "delete") {
    if(!mayRemovePick(pick,seasonYear,{draft:isDraft()})){alert("Confirmed death picks must be retained for scoring history.");return;}
    picks.splice(index, 1);
  }

  if (action === "approve") {
    const nameInput = document.querySelector(`.name-input[data-id="${CSS.escape(pickId)}"]`);
    const dateInput = document.querySelector(`.date-input[data-id="${CSS.escape(pickId)}"]`);

    const rawName = nameInput.value.trim();
    const iso = parseFlexibleDate(dateInput.value);
    await assertEditableSeason();
    let personId;
    try { personId = await getOrCreatePerson(rawName, iso); }
    catch(error) { alert(error.message); return; }
    const person = (await editingPersonSnapshot(personId)).data() || {};
    const birth = iso || person.birthDate || "";
    if (!validISO(birth)) { alert("A valid birth date is required"); return; }
    if (person.deathDate && (!validISO(person.deathDate) || person.deathDate < seasonYear+"-01-01")) {
      alert("This person died before the season or has an invalid death date"); return;
    }
    if (picks.some(p=>p.id!==pickId && p.personId===personId)) { alert("Duplicate person"); return; }

    picks[index] = {
      ...pick,
      normalizedName: rawName,
      birthDate: birth,
      deathDate: person.deathDate || "",
      personId,
      status: "approved"
    };
  }

  await assertEditableSeason();
    await updateDoc(ref, { [entryPath("picks")]: picks });
  openValidateModal(currentValidatePlayerId);
  loadPlayers();
}

/* =====================================================
   APPROVE ALL
===================================================== */

document
  .getElementById("approve-all-btn")
  ?.addEventListener("click", approveAllPicks);

async function approveAllPicks() {
  if (!currentValidatePlayerId) return;

  const ref = editingPlayerRef(currentValidatePlayerId);
  const snap = await getDocFromServer(ref);
  if (!snap.exists()) return;

  const textarea = document.getElementById("import-picks");
  const rawText = textarea?.value.trim();

  let picks = snap.data().entries?.[seasonYear]?.picks || [];

  // 🔹 1. Import fra textarea (hvis der er noget)
  if (rawText) {
    const lines = splitLines(rawText);
    const newPicks = lines
      .map(parsePickLine)
      .filter(p => p && p.raw);
    if(newPicks.length>remainingSlots(picks,seasonYear,{draft:isDraft()})){alert("Not enough available slots. Keep confirmed deaths as historical picks.");return;}
    if(requiresReplacementReview(picks,newPicks.length,seasonYear,{draft:isDraft()})&&!confirm("Confirm these replacements were submitted within the seven-day game rule. The original deceased picks will stay in history."))return;

    picks = [...picks, ...newPicks];
    textarea.value = "";
  }

  // 🔹 2. Approve ALLE picks
  for (const pick of picks) {
    if (pick.status === "approved") continue;

    const name = (pick.normalizedName || pick.raw || "").trim();
    if (!name) continue;

    await assertEditableSeason();
    let personId;
    try { personId = await getOrCreatePerson(name, pick.birthDate || ""); }
    catch(error) { continue; }

const personSnap = await editingPersonSnapshot(personId);
const person = personSnap.exists() ? personSnap.data() : {};

if (!validISO(pick.birthDate || person.birthDate)) continue;
if (person.deathDate && (!validISO(person.deathDate) || person.deathDate < seasonYear+"-01-01")) continue;
if (picks.some(p=>p !== pick && p.status === "approved" && p.personId===personId)) continue;
pick.personId = personId;
pick.normalizedName = name;
pick.birthDate = pick.birthDate || person.birthDate || "";
pick.deathDate = pick.deathDate || person.deathDate || "";
pick.status = "approved";

  }

  await assertEditableSeason();
    await updateDoc(ref, { [entryPath("picks")]: picks });

  openValidateModal(currentValidatePlayerId);
  loadPlayers();
  if(picks.some(p=>p.status!=="approved")) alert("Some picks need manual validation (missing date, conflicting identity, duplicate or pre-season death). They remain pending.");
}

/* =====================================================
   SCORE & BADGES
===================================================== */

async function giveMinusPoint(playerId) {
  if (isDraft()) { alert("Penalties are not available before activation"); return; }
  // 1️⃣ OPTIMISTIC UI — opdatér in-memory player
  const playerRow = document.querySelector(
    `.minus-btn[data-id="${CSS.escape(playerId)}"]`
  )?.closest("tr");

  const snap = await getDocFromServer(editingPlayerRef(playerId));
  if (!snap.exists()) return;

  const player = snap.data();

  const scoreHistory = [...scoreHistoryFor(player, seasonYear), {
    delta: -1,
    at: new Date().toISOString(),
    reason: "admin"
  }];

  const tempPlayer = {
    ...player,
    entries:{...player.entries,[seasonYear]:{...player.entries?.[seasonYear],scoreHistory}},
    ...(seasonYear==="2026"?{scoreHistory}:{})
  };

  // 2️⃣ OPDATÉR DOM STRAKS
  if (playerRow) {
    const totals = calculatePlayerTotals(tempPlayer);
    const scoreCell = playerRow.querySelector("td:nth-child(3)");

    if (scoreCell) {
      scoreCell.textContent =
        totals.penalty !== 0
          ? `${totals.hitPoints} (${totals.penalty}) = ${totals.totalScore}`
          : `${totals.hitPoints}`;
    }
  }

  // 3️⃣ FIRESTORE WRITE (sandheden)
  const ref = editingPlayerRef(playerId);
  await assertEditableSeason();
    await updateDoc(ref, { [seasonYear==="2026"?"scoreHistory":entryPath("scoreHistory")]: scoreHistory });

}

async function undoMinusPoint(playerId) {
  if (isDraft()) return;
  const ref = editingPlayerRef(playerId);
  const snap = await getDocFromServer(ref);
  if (!snap.exists()) return;

  const player = snap.data();
  const history = [...scoreHistoryFor(player, seasonYear)];

  const idx = [...history].reverse().findIndex(h => h.delta === -1);
  if (idx === -1) return;

  history.splice(history.length - 1 - idx, 1);

  const tempPlayer = {
    ...player,
    entries:{...player.entries,[seasonYear]:{...player.entries?.[seasonYear],scoreHistory:history}},
    ...(seasonYear==="2026"?{scoreHistory:history}:{})
  };

  // 1️⃣ OPDATÉR DOM STRAKS
  const playerRow = document.querySelector(
    `.undo-minus-btn[data-id="${CSS.escape(playerId)}"]`
  )?.closest("tr");

  if (playerRow) {
    const totals = calculatePlayerTotals(tempPlayer);
    const scoreCell = playerRow.querySelector("td:nth-child(3)");

    if (scoreCell) {
      scoreCell.textContent =
        totals.penalty !== 0
          ? `${totals.hitPoints} (${totals.penalty}) = ${totals.totalScore}`
          : `${totals.hitPoints}`;
    }
  }

  // 2️⃣ FIRESTORE WRITE
  await assertEditableSeason();
    await updateDoc(ref, { [seasonYear==="2026"?"scoreHistory":entryPath("scoreHistory")]: history });

}
