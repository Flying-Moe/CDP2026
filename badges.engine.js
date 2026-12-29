/*
  BADGE ENGINE — FINAL v3
  ----------------------
  Single source of truth for badges.
  No DOM. No Firestore writes.
  Dates internally: YYYY-MM-DD
*/

const TIERS = [
  { id: "bronze", min: 1 },
  { id: "silver", min: 3 },
  { id: "gold", min: 5 },
  { id: "prestige", min: 8 }
];

function emptyTier() {
  return { unlocked: false, players: [] };
}

function buildEmptyTiers() {
  return {
    bronze: emptyTier(),
    silver: emptyTier(),
    gold: emptyTier(),
    prestige: emptyTier()
  };
}

function sortPlayers(a, b) {
  if (a.achievedAt !== b.achievedAt) {
    return a.achievedAt.localeCompare(b.achievedAt);
  }
  if (a.leaderboardScore !== b.leaderboardScore) {
    return b.leaderboardScore - a.leaderboardScore;
  }
  return a.name.localeCompare(b.name);
}

function buildTierResult(meta, tiers, extra = {}) {
  return {
    ...meta,
    ...extra,
    type: "tiered",
    tiers: tiers || buildEmptyTiers()
  };
}

function buildSingleResult(meta, players = [], extra = {}) {
  return {
    ...meta,
    ...extra,
    type: "single",
    players: Array.isArray(players) ? players : []
  };
}

function buildNamedTierResult(tierIds, results) {
  const tiers = buildEmptyTiers();

  results.forEach(r => {
    const tierId = r.value;
    if (!tiers[tierId]) return;

    tiers[tierId].players.push({
      id: r.playerId,
      name: r.name ?? r.playerName ?? "",
      value: r.value,
      achievedAt: r.achievedAt ?? "9999-12-31",
      leaderboardScore: r.leaderboardScore ?? 0
    });
  });

  Object.values(tiers).forEach(tier => {
    tier.unlocked = tier.players.length > 0;
    tier.players.sort(sortPlayers);
  });

  return tiers;
}

/* =====================================================
   DATE + AGE HELPERS (ENGINE-ONLY)
===================================================== */

function toDate(value) {
  if (!value) return null;

  // Firestore Timestamp-ish
  if (typeof value === "object" && value.seconds) {
    return new Date(value.seconds * 1000);
  }

  if (value instanceof Date) return value;

  if (typeof value === "string") {
    // Expect YYYY-MM-DD (or something Date can parse)
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  return null;
}

function toISODate(value) {
  const d = toDate(value);
  if (!d) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function monthOf(dateStr) {
  const d = toDate(dateStr);
  return d ? d.getMonth() : null; // 0=Jan
}

function sortISOAsc(a, b) {
  return String(a).localeCompare(String(b));
}

function calculateAge(birthDate, refDate) {
  if (!birthDate) return null;

  const bd = new Date(birthDate);
  if (isNaN(bd)) return null;

  const rd = new Date(refDate);
  if (isNaN(rd)) return null;

  return (rd - bd) / (1000 * 60 * 60 * 24 * 365.25);
}

/* =====================================================
   BADGES
===================================================== */
/* =====================================================
   LAUNCH NOTE — 2026 v1.0
   -----------------------------------------------------
   Chaos-related badges (Agent of Chaos, The Stabilizer)
   are intentionally REMOVED from the launch build.

   Reason:
   - Chaos Level metric is not implemented yet
   - Showing locked / placeholder badges breaks the
     "clean launch" principle

   These badges must NOT exist in BADGES[] until
   Chaos logic is fully defined and implemented.

   TODO (post-launch):
   - Define Chaos Level metric
   - Re-introduce Agent of Chaos (tiered)
   - Re-introduce The Stabilizer (tiered)
===================================================== */


export const BADGES = [

 /* ======================================================
   BADGES – SINGLE ACHIEVEMENTS
======================================================= */
  
/* ======================================================
   BADGES – SINGLE ACHIEVEMENTS
======================================================= */

/* ============ First Blood ======================== */
{
  id: "first_blood",
  name: "First Blood",
  description: "First confirmed death of the season",
  order: 0,
  type: "single",

evaluate({ deaths, players, year }) {
  // deaths = { playerId: [deathDate, ...] }

  let earliestDate = null;
  const winnerIds = new Set();

  Object.entries(deaths).forEach(([playerId, dates]) => {
    dates.forEach(date => {
      if (!earliestDate || date < earliestDate) {
        earliestDate = date;
        winnerIds.clear();
        winnerIds.add(playerId);
      } else if (date === earliestDate) {
        winnerIds.add(playerId);
      }
    });
  });

  if (!earliestDate) {
    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      players: []
    };
  }

  const winners = players
    .filter(p => winnerIds.has(p.id))
    .map(p => ({
      id: p.id,
      name: p.name,
      achievedAt: earliestDate,
      leaderboardScore: p.totalScore
    }))
    .sort(sortPlayers);

return {
  id: this.id,
  name: this.name,
  description: this.description,
  type: "single",
  unlocked: winners.length > 0,
  players: winners.map(w => ({ id: w.id, name: w.name }))
};
}
},

/* ============ Optimist ========================= */

{
  id: "optimist",
  name: "Optimist",
  description: "Held a full list with no confirmed kills",
  order: 6,
  type: "single",

  evaluate({ players, year }) {
    // Check if ANY confirmed death exists in the season
    const anyHits = players.some(p =>
      (p.entries?.[year]?.picks || []).some(x => x.deathDate)
    );

    // Before first hit: badge exists, but is locked
    if (!anyHits) {
      return {
        id: this.id,
        name: this.name,
        description: this.description,
        type: "single",
        unlocked: false,
        players: []
      };
    }

    // After first hit: evaluate optimists
    const winners = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const picks = (entry.picks || []).filter(p => p.status === "approved");
      if (picks.length !== 20) return;

      const hasDeath = picks.some(p => !!p.deathDate);
      if (hasDeath) return;

      winners.push({
        id: player.id,
        name: player.name
      });
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},

/* ============ July Sweep ========================= */
{
  id: "july_sweep",
  name: "July Sweep",
  description: "Performed a July Sweep reset",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      if (entry.julySweepUsed === true) {
        winners.push({ id: player.id, name: player.name });
      }
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},
  
/* ============ DEAD WEIGHT ================= */
{
  id: "dead_weight",
  name: "Dead Weight",
  description: "Suffered a death on your oldest pick",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const picks = (entry.picks || []).filter(
        p => p.status === "approved" && p.birthDate
      );

      if (!picks.length) return;

      // find oldest pick by birthDate (earliest birthdate)
      const oldestPick = picks.reduce((a, b) =>
        new Date(a.birthDate) < new Date(b.birthDate) ? a : b
      );

      if (!oldestPick.deathDate) return;

      winners.push({
        id: player.id,
        name: player.name
      });
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},

/* ============ CLEAN KILL ================= */

{
  id: "clean_kill",
  name: "Clean Kill",
  description: "Killed a celebrity no one else had picked",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];

    // byg frekvens-map for deaths
    const deathFreq = {};

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      (entry.picks || []).forEach(pick => {
        if (pick.status !== "approved") return;
        if (!pick.deathDate) return;

        const pid = pick.personId || pick.normalizedName;
        if (!pid) return;

        deathFreq[pid] = (deathFreq[pid] || 0) + 1;
      });
    });

    // find clean kills
    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const hasCleanKill = (entry.picks || []).some(pick => {
        if (pick.status !== "approved") return false;
        if (!pick.deathDate) return false;

        const pid = pick.personId || pick.normalizedName;
        return pid && deathFreq[pid] === 1;
      });

      if (hasCleanKill) {
        winners.push({ id: player.id, name: player.name });
      }
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},

  /* ============ TOO SOON ================= */

  {
  id: "too_soon",
  name: "Too Soon",
  description: "Lost a celebrity under the age of 60",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const hasTooSoon = (entry.picks || []).some(pick => {
        if (pick.status !== "approved") return false;
        if (!pick.birthDate || !pick.deathDate) return false;

        const age =
          (new Date(pick.deathDate) - new Date(pick.birthDate)) /
          (1000 * 60 * 60 * 24 * 365.25);

        return age < 60;
      });

      if (hasTooSoon) {
        winners.push({ id: player.id, name: player.name });
      }
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},

/* ============ LAST LAUGH ================= */

{
  id: "last_laugh",
  name: "Last Laugh",
  description: "Scored the last death of the year",
  type: "single",

  evaluate({ players, year }) {
    let lastDate = null;
    const lastPlayers = new Set();

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      (entry.picks || []).forEach(pick => {
        if (pick.status !== "approved") return;
        if (!pick.deathDate) return;

        const d = new Date(pick.deathDate);
        if (!lastDate || d > lastDate) {
          lastDate = d;
          lastPlayers.clear();
          lastPlayers.add(player.id);
        } else if (+d === +lastDate) {
          lastPlayers.add(player.id);
        }
      });
    });

    const winners = players
      .filter(p => lastPlayers.has(p.id))
      .map(p => ({ id: p.id, name: p.name }));

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},

/* ============ DEAD ON ARRIVAL ================= */
  
{
  id: "dead_on_arrival",
  name: "Dead on Arrival",
  description: "A death occurred within 7 days of season start",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];
    const seasonStart = new Date(year+"-01-01");

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const hit = (entry.picks || []).some(pick => {
        if (pick.status !== "approved") return false;
        if (!pick.deathDate) return false;

        const d = new Date(pick.deathDate);
        const days = (d - seasonStart) / (1000 * 60 * 60 * 24);
        return days >= 0 && days <= 7;
      });

      if (hit) winners.push({ id: player.id, name: player.name });
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},

  /* ============ FRIDAY THE 13TH ================= */
  
{
  id: "friday_13",
  name: "Friday the 13th",
  description: "A death occurred on Friday the 13th",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const hasFriday13 = (entry.picks || []).some(pick => {
        if (pick.status !== "approved") return false;
        if (!pick.deathDate) return false;

        const d = new Date(pick.deathDate);
        return d.getDay() === 5 && d.getDate() === 13; // fredag + 13.
      });

      if (hasFriday13) {
        winners.push({ id: player.id, name: player.name });
      }
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},

    /* ============ SILENT NIGHT ================= */
  
{
  id: "silent_night",
  name: "Silent Night",
  description: "A death occurred between December 24 and 26",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const hit = (entry.picks || []).some(pick => {
        if (pick.status !== "approved") return false;
        if (!pick.deathDate) return false;

        const d = new Date(pick.deathDate);
        const m = d.getMonth(); // 0-based
        const day = d.getDate();

        return m === 11 && day >= 24 && day <= 26;
      });

      if (hit) winners.push({ id: player.id, name: player.name });
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},

    /* ============ MASS CASUALTY EVENT ================= */
  
{
  id: "mass_casualty",
  name: "Mass Casualty Event",
  description: "A single death affected at least half of all players",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];
    const totalPlayers = players.length;

    const deathFreq = {};

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      (entry.picks || []).forEach(pick => {
        if (pick.status !== "approved") return;
        if (!pick.deathDate) return;

        const pid = pick.personId || pick.normalizedName;
        if (!pid) return;

        deathFreq[pid] = (deathFreq[pid] || new Set());
        deathFreq[pid].add(player.id);
      });
    });

    const massPids = Object.values(deathFreq)
      .filter(set => set.size / totalPlayers >= 0.5);

    if (massPids.length === 0) {
      return {
        id: this.id,
        name: this.name,
        description: this.description,
        type: "single",
        unlocked: false,
        players: []
      };
    }

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const hit = (entry.picks || []).some(pick => {
        if (pick.status !== "approved") return false;
        if (!pick.deathDate) return false;

        const pid = pick.personId || pick.normalizedName;
        return pid && deathFreq[pid] && (deathFreq[pid].size / totalPlayers >= 0.5);
      });

      if (hit) winners.push({ id: player.id, name: player.name });
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},
  
    /* ============ DARK HORSE ================= */
  
{
  id: "dark_horse",
  name: "Dark Horse",
  description: "A young celebrity died (under 60)",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const hit = (entry.picks || []).some(pick => {
        if (pick.status !== "approved") return false;
        if (!pick.birthDate || !pick.deathDate) return false;

        const age =
          (new Date(pick.deathDate) - new Date(pick.birthDate)) /
          (1000 * 60 * 60 * 24 * 365.25);

        return age < 60;
      });

      if (hit) winners.push({ id: player.id, name: player.name });
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},
  
    /* ============ ZOMBIE ALERT ================= */
  
{
  id: "zombie_alert",
  name: "Zombie Alert",
  description: "Picked a celebrity aged 90 or older",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const hit = (entry.picks || []).some(pick => {
        if (pick.status !== "approved") return false;
        if (!pick.birthDate) return false;

        const today = new Date(year+"-01-01"); // reference start
        const age =
          (today - new Date(pick.birthDate)) /
          (1000 * 60 * 60 * 24 * 365.25);

        return age >= 90;
      });

      if (hit) winners.push({ id: player.id, name: player.name });
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},

  /* ============ VIGILANTE WORK ================= */
  
{
  id: "vigilante_work",
  name: "Vigilante Work",
  description: "Two deaths within 7 days",
  type: "single",

  evaluate({ players, year }) {
    const winners = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const dates = (entry.picks || [])
        .filter(p => p.status === "approved" && p.deathDate)
        .map(p => new Date(p.deathDate))
        .sort((a, b) => a - b);

      for (let i = 1; i < dates.length; i++) {
        const diffDays = (dates[i] - dates[i - 1]) / (1000 * 60 * 60 * 24);
        if (diffDays <= 7) {
          winners.push({ id: player.id, name: player.name });
          break;
        }
      }
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "single",
      unlocked: winners.length > 0,
      players: winners
    };
  }
},
  
 /* ============================================================================================================
   BADGES – TIERED ACHIEVEMENTS
================================================================================================================ */
  
/* ============ AGENT OF CHAOS ============================= */

/* ============ THE STABILIZER ============================== */



/* ============ GLASS CANNON ========================= */

  {
    id: "glass_cannon",
    name: "Glass Cannon",
    description: "Accumulated minus points",
    type: "tiered",
    order: 2,
    metricUnit: "minus points",
    tiers: [3, 6, 9, 12],

    overlayText: (value) => `At least ${value} minus points`,

    evaluate({ players, year }) {
      const tiers = buildEmptyTiers();
      let globalUnlocked = false;

      const THRESHOLDS = {
        bronze: 3,
        silver: 6,
        gold: 9,
        prestige: 12
      };

      players.forEach(player => {
        const penalties = Math.abs(player.penalty || 0);
        if (penalties <= 0) return;

        const achievedAt = "9999-12-31";

        Object.entries(THRESHOLDS).forEach(([tierId, minPenalty]) => {
          if (penalties >= minPenalty) {
            tiers[tierId].players.push({
              id: player.id,
              name: player.name,
              value: penalties,
              achievedAt,
              leaderboardScore: player.totalScore
            });
          }
        });
      });

      Object.values(tiers).forEach(tier => {
        if (tier.players.length) {
          tier.unlocked = true;
          globalUnlocked = true;
          tier.players.sort(sortPlayers);
        }
      });

      return {
        id: this.id,
        name: this.name,
        description: this.description,
        globalUnlocked,
        tiers
      };
    }
    
  },

/* ============ THE VULTURE ========================= */

{
  id: "the_vulture",
  name: "Vulture",
  description: "Low average age across picks",
  type: "tiered",
  metricUnit: "average age or lower",
  overlayText: (value) => `Average pick age ${value} or lower`,
  tiers: [
    { id: "bronze", label: "Bronze", threshold: 70 },
    { id: "silver", label: "Silver", threshold: 65 },
    { id: "gold", label: "Gold", threshold: 60 },
    { id: "prestige", label: "Prestige", threshold: 55 }
  ],

  evaluate({ players, year }) {
    const progress = {};
    const ref = new Date(year+"-01-01");

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry || entry.active === false) return;

      const ages = (entry.picks || [])
        .filter(p => p.status === "approved" && p.birthDate)
        .map(p => (ref - new Date(p.birthDate)) / (1000 * 60 * 60 * 24 * 365.25));

      if (!ages.length) {
        progress[player.id] = Infinity;
        return;
      }

      const avg = ages.reduce((a, b) => a + b, 0) / ages.length;
      progress[player.id] = avg;
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "tiered",
      tiers: this.tiers,
      progress
    };
  }
},

/* ============ PENSION SNIPER ========================= */
  
{
  id: "pension_sniper",
  name: "Pension Sniper",
  type: "tiered",
  order: 5,
  metricUnit: "average age or higher",
  tiers: [75, 80, 85, 90],

  overlayText: (value) => `Average pick age ${value} or higher`,

  evaluate({ players, year }) {
    const results = [];
    const now = new Date();

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry) return;

      const ages = (entry.picks || [])
        .filter(p => p.status === "approved" && p.birthDate)
        .map(p => {
          const birth = new Date(p.birthDate);
          return (now - birth) / (365.25 * 24 * 60 * 60 * 1000);
        });

      if (!ages.length) return;

      const avgAge = ages.reduce((a, b) => a + b, 0) / ages.length;

      results.push({
        playerId: player.id,
        value: avgAge
      });
    });

    return {
      id: "pension_sniper",
      name: "Pension Sniper",
      type: "tiered",
      tiers: buildTierResult([75, 80, 85, 90], results)
    };
  }
},

  
/* ============ BODY COUNT =========================== */
{
  id: "body_count",
  name: "Body Count",
  type: "tiered",
  order: 11,
  metricUnit: "confirmed kills",
  tiers: [1, 3, 5, 8],

  overlayText: (value) => `At least ${value} confirmed kills`,

  evaluate({ players, year }) {
    const tiers = buildEmptyTiers();
    const thresholds = {
      bronze: 1,
      silver: 3,
      gold: 5,
      prestige: 8
    };

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry) return;

      const hits = (entry.picks || []).filter(
        p => p.status === "approved" && p.deathDate
      ).length;

      Object.entries(thresholds).forEach(([tierId, min]) => {
        if (hits >= min) {
          tiers[tierId].players.push({
            id: player.id,
            name: player.name,
            value: hits,
            achievedAt: "9999-12-31",
            leaderboardScore: player.totalScore ?? 0
          });
        }
      });
    });

    Object.values(tiers).forEach(tier => {
      tier.unlocked = tier.players.length > 0;
      tier.players.sort(sortPlayers);
    });

    return {
      id: this.id,
      name: this.name,
      type: "tiered",
      tiers
    };
  }
},

/* ============ MOMENTUM ============================== */

{
  id: "momentum",
  name: "Momentum",
  type: "tiered",
  order: 12,
  metricUnit: "rapid death streaks",
  tiers: [30, 14, 7, 14],

  overlayText: (value) => `Multiple deaths within ${value} days`,

  evaluate({ players, year }) {
    const tiers = buildEmptyTiers();

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry) return;

      const dates = (entry.picks || [])
        .filter(p => p.status === "approved" && p.deathDate)
        .map(p => new Date(p.deathDate))
        .sort((a, b) => a - b);

      if (dates.length < 2) return;

      let achieved = {
        bronze: false,
        silver: false,
        gold: false,
        prestige: false
      };

      // 2 deaths window
      for (let i = 0; i < dates.length - 1; i++) {
        const diffDays = (dates[i + 1] - dates[i]) / 86400000;

        if (diffDays <= 30) achieved.bronze = true;
        if (diffDays <= 14) achieved.silver = true;
        if (diffDays <= 7)  achieved.gold = true;
      }

      // Prestige: 3 deaths within 14 days
      for (let i = 0; i < dates.length - 2; i++) {
        const diffDays = (dates[i + 2] - dates[i]) / 86400000;
        if (diffDays <= 14) achieved.prestige = true;
      }

      Object.entries(achieved).forEach(([tierId, ok]) => {
        if (!ok) return;

        tiers[tierId].players.push({
          id: player.id,
          name: player.name,
          value: tierId,
          achievedAt: "9999-12-31",
          leaderboardScore: player.totalScore ?? 0
        });
      });
    });

    Object.values(tiers).forEach(tier => {
      tier.unlocked = tier.players.length > 0;
      tier.players.sort(sortPlayers);
    });

    return {
      id: "momentum",
      name: "Momentum",
      type: "tiered",
      tiers
    };
  }
},
  
/* ============ POINT HOARDER ========================= */

{
  id: "point_hoarder",
  name: "Point Hoarder",
  type: "tiered",
  order: 13,
  metricUnit: "total points",
  tiers: [50, 100, 150, 200],

  evaluate({ players, year }) {
    const results = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry) return;

      const totalScore = (entry.picks || [])
        .filter(p => p.status === "approved" && p.deathDate)
        .reduce((sum, p) => sum + (p.points || 0), 0);

      results.push({
        playerId: player.id,
        value: totalScore
      });
    });

    return {
      id: "point_hoarder",
      name: "Point Hoarder",
      type: "tiered",
      tiers: buildTierResult([50, 100, 150, 200], results)
    };
  }
},
  
/* ============ YOLO ================================= */

{
  id: "yolo",
  name: "YOLO",
  description: "Picked very young celebrities (<50)",
  order: 6,
  type: "tiered",
  metricUnit: "picks under 50",
  tiers: [1, 2, 3, 5],

  overlayText: (value) => `At least ${value} picks under 50`,

  evaluate({ players, year }) {
    const tiers = buildEmptyTiers();

    const thresholds = {
      bronze: 1,
      silver: 2,
      gold: 3,
      prestige: 5
    };

    const achieved = {
      bronze: [],
      silver: [],
      gold: [],
      prestige: []
    };

    players.forEach(p => {
      const entry = p.entries?.[year];
      const picks = (entry?.picks || []).filter(x => x?.status === "approved");

      const ages = picks
        .map(x => calculateAge(x.birthDate, year+"-01-01"))
        .filter(a => a != null);

      const total = ages.length;
      if (!total) return;

      const under50 = ages.filter(a => a < 50).length;

      Object.entries(thresholds).forEach(([tierId, min]) => {
        if (under50 >= min) {
          const pct = Math.round((under50 / total) * 100);
          achieved[tierId].push({
            id: p.id,
            name: p.name,
            achievedAt: "9999-12-31",
            leaderboardScore: p.totalScore ?? 0,
            value: `${under50}/${total} · ${pct}%`
          });
        }
      });
    });

    Object.keys(achieved).forEach(tierId => {
      achieved[tierId].sort((a, b) => {
        // higher count first, then name
        const ac = parseInt(String(a.value).split("/")[0]) || 0;
        const bc = parseInt(String(b.value).split("/")[0]) || 0;
        if (bc !== ac) return bc - ac;
        return a.name.localeCompare(b.name);
      });

      tiers[tierId].players = achieved[tierId].map(x => ({
        id: x.id,
        name: x.name,
        value: x.value
      }));
      tiers[tierId].unlocked = tiers[tierId].players.length > 0;
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "tiered",
      order: this.order,
      tiers
    };
  }
},
  
/* ============ COWARD (safe picks) ======================== */
  
{
  id: "coward",
  name: "Coward",
  description: "Played it safe (many 90+ picks)",
  order: 7,
  type: "tiered",
  metricUnit: "safe picks (90+)",
  tiers: [30, 50, 70, 90],

  overlayText: (value) => `At least ${value}% safe picks`,

  evaluate({ players, year }) {
    const tiers = buildEmptyTiers();

    const pctThresholds = {
      bronze: 30,
      silver: 50,
      gold: 70,
      prestige: 90
    };

    const achieved = {
      bronze: [],
      silver: [],
      gold: [],
      prestige: []
    };

    players.forEach(p => {
      const entry = p.entries?.[year];
      const picks = (entry?.picks || []).filter(x => x?.status === "approved");

      const ages = picks
        .map(x => calculateAge(x.birthDate, year+"-01-01"))
        .filter(a => a != null);

      const total = ages.length;
      if (!total) return;

      const over90 = ages.filter(a => a >= 90).length;
      const pct = (over90 / total) * 100;

      Object.entries(pctThresholds).forEach(([tierId, minPct]) => {
        if (pct >= minPct) {
          achieved[tierId].push({
            id: p.id,
            name: p.name,
            achievedAt: "9999-12-31",
            leaderboardScore: p.totalScore ?? 0,
            value: `${over90}/${total} · ${Math.round(pct)}%`
          });
        }
      });
    });

    Object.keys(achieved).forEach(tierId => {
      achieved[tierId].sort((a, b) => {
        const ap = parseInt(String(a.value).split("·")[1]) || 0;
        const bp = parseInt(String(b.value).split("·")[1]) || 0;
        if (bp !== ap) return bp - ap;
        return a.name.localeCompare(b.name);
      });

      tiers[tierId].players = achieved[tierId].map(x => ({
        id: x.id,
        name: x.name,
        value: x.value
      }));
      tiers[tierId].unlocked = tiers[tierId].players.length > 0;
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "tiered",
      order: this.order,
      tiers
    };
  }
},
  
/* ============ COPYCAT ======================== */
  
{
  id: "copycat",
  name: "Copycat",
  description: "Shared lots of picks with a single other player",
  order: 8,
  type: "tiered",
  metricUnit: "shared picks",
  tiers: [5, 8, 13, 18],

  overlayText: (value) => `Shared at least ${value} picks`,

  evaluate({ players, year }) {
    const tiers = buildEmptyTiers();

    const thresholds = {
      bronze: 5,
      silver: 8,
      gold: 13,
      prestige: 18
    };

    // Build sets per player
    const sets = {};
    players.forEach(p => {
      const entry = p.entries?.[year];
      const picks = (entry?.picks || []).filter(x => x?.status === "approved");
      const s = new Set();

      picks.forEach(x => {
        const pid = x.personId || x.normalizedName;
        if (pid) s.add(pid);
      });

      sets[p.id] = s;
    });

    const maxOverlap = {}; // playerId -> max shared with someone

    players.forEach(a => {
      let best = 0;

      players.forEach(b => {
        if (a.id === b.id) return;
        const sa = sets[a.id] || new Set();
        const sb = sets[b.id] || new Set();

        let shared = 0;
        sa.forEach(pid => {
          if (sb.has(pid)) shared++;
        });

        if (shared > best) best = shared;
      });

      maxOverlap[a.id] = best;
    });

    const achieved = {
      bronze: [],
      silver: [],
      gold: [],
      prestige: []
    };

    players.forEach(p => {
      const best = maxOverlap[p.id] || 0;

      Object.entries(thresholds).forEach(([tierId, min]) => {
        if (best >= min) {
          achieved[tierId].push({
            id: p.id,
            name: p.name,
            achievedAt: "9999-12-31",
            leaderboardScore: p.totalScore ?? 0,
            value: best
          });
        }
      });
    });

    Object.keys(achieved).forEach(tierId => {
      achieved[tierId].sort((a, b) => {
        if (b.value !== a.value) return b.value - a.value;
        return a.name.localeCompare(b.name);
      });

      tiers[tierId].players = achieved[tierId].map(x => ({
        id: x.id,
        name: x.name,
        value: x.value
      }));
      tiers[tierId].unlocked = tiers[tierId].players.length > 0;
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "tiered",
      order: this.order,
      tiers
    };
  }
},

/* ============ LONE WOLF ============================= */

{
  id: "lone_wolf",
  name: "Lone Wolf",
  description: "Has a lot of unique picks",
  type: "tiered",
  order: 8,
  overlayText: (value) => `At least ${value}% unique picks`,
  tiers: [25, 50, 75, 100],

  evaluate({ players, year }) {
    const tiers = buildEmptyTiers();

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry) return;

      const picks = (entry.picks || []).filter(p => p.status === "approved");
      if (!picks.length) return;

      const freq = {};
      picks.forEach(p => {
        const key = p.personId || p.normalizedName;
        if (!key) return;
        freq[key] = (freq[key] || 0) + 1;
      });

      const unique = Object.values(freq).filter(c => c === 1).length;
      const pct = Math.round((unique / picks.length) * 100);

      const thresholds = {
        bronze: 25,
        silver: 50,
        gold: 75,
        prestige: 100
      };

      Object.entries(thresholds).forEach(([tierId, min]) => {
        if (pct >= min) {
          tiers[tierId].players.push({
            id: player.id,
            name: player.name,
            value: pct,
            achievedAt: "9999-12-31",
            leaderboardScore: player.totalScore ?? 0
          });
        }
      });
    });

    Object.values(tiers).forEach(t => {
      t.unlocked = t.players.length > 0;
      t.players.sort(sortPlayers);
    });

    return {
      id: this.id,
      name: this.name,
      type: "tiered",
      tiers
    };
  }
},

/* ============ EARLY GAME PREDATOR ======================== */
  
{
  id: "early_game_predator",
  name: "Early Game Predator",
  description: "Confirmed kills during Q1 (Jan–Mar)",
  order: 2,
  type: "tiered",
  metricUnit: "Q1 kills",
  tiers: [1, 2, 3, 4],

  overlayText: (value) => `At least ${value} early-season deaths`,

  evaluate({ players, deaths, year }) {
    const tiers = buildEmptyTiers();

    const thresholds = {
      bronze: 1,
      silver: 2,
      gold: 3,
      prestige: 4
    };

    const achieved = {
      bronze: [],
      silver: [],
      gold: [],
      prestige: []
    };

    players.forEach(p => {
      const dates = (deaths?.[p.id] || [])
        .filter(Boolean)
        .map(d => toISODate(d))
        .filter(Boolean)
        .sort(sortISOAsc);

      // Q1 = Jan(0), Feb(1), Mar(2)
      const q1 = dates.filter(d => {
        const m = monthOf(d);
        return m === 0 || m === 1 || m === 2;
      });

      const count = q1.length;

      Object.entries(thresholds).forEach(([tierId, min]) => {
        if (count >= min) {
          achieved[tierId].push({
            id: p.id,
            name: p.name,
            achievedAt: q1[min - 1] || q1[0] || "9999-12-31",
            leaderboardScore: p.totalScore ?? 0,
            value: count
          });
        }
      });
    });

    Object.keys(achieved).forEach(tierId => {
      achieved[tierId].sort(sortPlayers);
      tiers[tierId].players = achieved[tierId].map(x => ({
        id: x.id,
        name: x.name,
        achievedAt: x.achievedAt,
        value: x.value
      }));
      tiers[tierId].unlocked = tiers[tierId].players.length > 0;
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "tiered",
      order: this.order,
      tiers
    };
  }
},

/* ============ LATE GAME REAPER ====================== */
  
{
  id: "late_game_reaper",
  name: "Late Game Reaper",
  type: "tiered",
  order: 16,
  metricUnit: "Q4 kills",
  overlayText: (value) => `At least ${value} late-season deaths`,
  tiers: [1, 2, 3, 5],

  evaluate({ players, year }) {
    const results = [];

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry) return;

      const q4Hits = (entry.picks || []).filter(p => {
        if (p.status !== "approved" || !p.deathDate) return false;
        const d = new Date(p.deathDate);
        const m = d.getMonth(); // 0=Jan
        return m >= 9 && m <= 11; // Oct–Dec
      }).length;

      results.push({
        playerId: player.id,
        value: q4Hits
      });
    });

    return {
      id: "late_game_reaper",
      name: "Late Game Reaper",
      type: "tiered",
      tiers: buildTierResult([1, 2, 3, 5], results)
    };
  }
},

  /* ============ HIGH-RISK PICKER (80+) ======================== */
{
  id: "high_risk_picker",
  name: "High-risk Picker",
  description: "Picked a lot of 80+ celebrities",
  order: 3,
  type: "tiered",
  metricUnit: "80+ picks",
  tiers: [25, 40, 60, 80],

  overlayText: (value) => `At least ${value}% picks aged 80+`,

  evaluate({ players, year }) {
    const tiers = buildEmptyTiers();

    const pctThresholds = {
      bronze: 25,
      silver: 40,
      gold: 60,
      prestige: 80
    };

    const achieved = {
      bronze: [],
      silver: [],
      gold: [],
      prestige: []
    };

    players.forEach(p => {
      const entry = p.entries?.[year];
      const picks = (entry?.picks || []).filter(x => x?.status === "approved");

      const ages = picks
        .map(x => calculateAge(x.birthDate, year+"-01-01"))
        .filter(a => a != null);

      const total = ages.length;
      if (!total) return;

      const over80 = ages.filter(a => a >= 80).length;
      const pct = (over80 / total) * 100;

      Object.entries(pctThresholds).forEach(([tierId, minPct]) => {
        if (pct >= minPct) {
          achieved[tierId].push({
            id: p.id,
            name: p.name,
            achievedAt: "9999-12-31",
            leaderboardScore: p.totalScore ?? 0,
            value: `${over80}/${total} · ${Math.round(pct)}%`
          });
        }
      });
    });

    Object.keys(achieved).forEach(tierId => {
      achieved[tierId].sort((a, b) => {
        // higher % first, then name
        const ap = parseInt(String(a.value).split("·")[1]) || 0;
        const bp = parseInt(String(b.value).split("·")[1]) || 0;
        if (bp !== ap) return bp - ap;
        return a.name.localeCompare(b.name);
      });

      tiers[tierId].players = achieved[tierId].map(x => ({
        id: x.id,
        name: x.name,
        value: x.value
      }));
      tiers[tierId].unlocked = tiers[tierId].players.length > 0;
    });

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      type: "tiered",
      order: this.order,
      tiers
    };
  }
},


/* ============ ZOMBIE INDEX ========================== */

{
  id: "zombie_index",
  name: "Zombie Index",
  type: "tiered",
  order: 10,
  metricUnit: "90+ picks",
  overlayText: (value) => `Picked ${value} celebrities aged 90+`,
  tiers: [1, 2, 3, 5],

  evaluate({ players, year }) {
    const results = [];
    const now = new Date();

    players.forEach(player => {
      const entry = player.entries?.[year];
      if (!entry) return;

      const count = (entry.picks || []).filter(p => {
        if (!p.birthDate) return false;
        const birth = new Date(p.birthDate);
        const age = (now - birth) / (365.25 * 24 * 60 * 60 * 1000);
        return age >= 90;
      }).length;

      results.push({
        playerId: player.id,
        value: count
      });
    });

    return {
      id: "zombie_index",
      name: "Zombie Index",
      type: "tiered",
      tiers: buildTierResult([1, 2, 3, 5], results)
    };
  }
},

];

/* =====================================================
   ENGINE ENTRY
===================================================== */

export function evaluateBadges(context) {
  if (!/^20\d{2}$/.test(context.year)) throw new Error("Explicit badge season required");
  return BADGES
    .filter(def => context.year === "2026" || def.id !== "july_sweep")
    .sort((a, b) => a.order - b.order)
    .map(def => {
      const result = def.evaluate(context) || {};

      // tierThresholds bruges af stats.js til at vise korrekt "krav pr tier"
      // - hvis def.tiers er et array, bruger vi det som threshold-liste
      const tierThresholds = Array.isArray(def.tiers) ? def.tiers : null;

      return {
        ...result,
        // Meta som UI skal kunne bruge (uden at evaluate() behøver returnere dem)
        metricUnit: def.metricUnit,
        overlayText: def.overlayText,
        tierThresholds
      };
    });
}
