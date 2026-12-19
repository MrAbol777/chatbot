'use strict';

// Per-student daily cap on assistant messages.
//
// Counting is behind a tiny interface (`take(key, limit)` / `peek(key, limit)`)
// so a database-backed store can replace this one without touching callers.
// This in-memory store resets when the process restarts and is not shared
// between processes; the doc for deployment calls that out.

// The day rolls over at midnight in Iran (UTC+03:30, no DST since 2022).
const IRAN_OFFSET_MS = 3.5 * 60 * 60 * 1000;
const dayKey = (nowMs) => new Date(nowMs + IRAN_OFFSET_MS).toISOString().slice(0, 10);

function createMemoryUsageStore({ now = Date.now, maxEntries = 50_000 } = {}) {
  let day = dayKey(now());
  const counts = new Map();

  const roll = () => {
    const today = dayKey(now());
    if (today !== day) {
      day = today;
      counts.clear();
    }
  };

  const state = (key, limit) => {
    const used = counts.get(key) || 0;
    return { used, limit, remaining: Math.max(0, limit - used), day };
  };

  return {
    // Reserves one message. Returns { allowed, ...state }.
    take(key, limit) {
      roll();
      const used = counts.get(key) || 0;
      if (used >= limit) return { allowed: false, ...state(key, limit) };
      if (!counts.has(key) && counts.size >= maxEntries) return { allowed: false, ...state(key, limit) };
      counts.set(key, used + 1);
      return { allowed: true, ...state(key, limit) };
    },
    // Returns a reservation when the model never answered (an outage is not the student's use).
    refund(key) {
      roll();
      const used = counts.get(key) || 0;
      if (used > 0) counts.set(key, used - 1);
    },
    peek(key, limit) {
      roll();
      return state(key, limit);
    }
  };
}

module.exports = { createMemoryUsageStore, dayKey };
