// Pinned original production scoring implementation, for parity check only.
// Do not use for 2027. Do not repair historical score without review.
function calculateAgeAtDeath(birthISO, deathISO) {
  if (!birthISO) return null;

  const birth = new Date(birthISO);
  if (isNaN(birth)) return null;

  let endDate = null;

  // 🔑 Brug deathDate hvis den findes og er gyldig
  if (typeof deathISO === "string" && deathISO.trim() !== "") {
    const d = new Date(deathISO);
    if (!isNaN(d)) {
      endDate = d;
    }
  }

  // 🔁 Fallback: stadig i live → brug dags dato
  if (!endDate) {
    endDate = new Date();
  }

  let age = endDate.getFullYear() - birth.getFullYear();

  const hadBirthday =
    endDate.getMonth() > birth.getMonth() ||
    (endDate.getMonth() === birth.getMonth() &&
      endDate.getDate() >= birth.getDate());

  if (!hadBirthday) age--;

  return age;
}

function calculateHitPoints(birthISO, deathISO) {
  const age = calculateAgeAtDeath(birthISO, deathISO);
  if (age === null) return 0;
  if (age >= 99) return 1;
  return Math.max(1, 100 - age);
}

/**
 * Beregner ALLE score-relaterede tal for en player
 * Dette er den ENESTE funktion views må bruge
 */

export function legacy2026Totals(player) {
  const picks = player.entries?.["2026"]?.picks || [];
  const scoreHistory = player.scoreHistory || [];

  let hitPoints = 0;
  let hits = 0;

  picks.forEach(pick => {
    if (pick.status !== "approved") return;
    if (!pick.birthDate) return;
    if (!pick.deathDate) return;

    const points = calculateHitPoints(
      pick.birthDate,
      pick.deathDate
    );

    if (points > 0) {
      hitPoints += points;
      hits++;
    }
  });

  // 🔑 penalty = SUM af alle delta (negative tal)
  const penalty = scoreHistory.reduce(
    (sum, h) => sum + (h.delta || 0),
    0
  );

  const approvedCount = picks.filter(
    p => p.status === "approved"
  ).length;

  const totalScore = hitPoints + penalty;

  return {
    hitPoints,
    hits,
    penalty,        // fx -3
    totalScore,     // fx 45
    approvedCount
  };
}

