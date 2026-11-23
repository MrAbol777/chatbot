'use strict';

const NOA_ACTIONS = Object.freeze({
  TEXT_CHAT: 'text_chat',
  IMAGE_UNDERSTANDING: 'image_understanding',
  IMAGE_GENERATION: 'image_generation',
  IMAGE_TO_IMAGE: 'image_to_image',
  VIDEO_GENERATION: 'video_generation'
});

const NOA_ACTION_KEYS = Object.freeze(Object.values(NOA_ACTIONS));

const NOA_SETTING_KEYS = Object.freeze({
  TOMAN_PER_NOA: 'toman_per_noa',
  DAILY_FREE_NOA: 'daily_free_noa',
  DAILY_FREE_GLOBAL_CAP_NOA: 'daily_free_global_cap_noa'
});

// Only the cheap text/vision actions can draw on the daily free allowance.
// Image and video generation are always paid from the wallet.
const NOA_FREE_ELIGIBLE_ACTIONS = Object.freeze([
  NOA_ACTIONS.TEXT_CHAT,
  NOA_ACTIONS.IMAGE_UNDERSTANDING
]);

// The free allowance resets at midnight Tehran time (no DST since 2022).
const NOA_FREE_TIMEZONE = 'Asia/Tehran';
// Limits are in the 1,000-toman Noa (unit 2); they were ten times smaller in
// the original 10,000-toman Noa.
const DAILY_FREE_MAX_NOA = '1000000';

const NOA_CURRENCY = 'NOA';
const NOA_FIAT_CURRENCY = 'TOMAN';
const NOA_SCALE = 6;
const TOMAN_SCALE = 2;
const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
// Largest single manual wallet change a finance admin may make; superadmin is exempt.
const ADMIN_ADJUSTMENT_MAX_NOA = '10000';
const FINANCIAL_ADMIN_ROLES = Object.freeze(new Set(['finance', 'superadmin']));

module.exports = {
  ADMIN_ADJUSTMENT_MAX_NOA,
  DAILY_FREE_MAX_NOA,
  FINANCIAL_ADMIN_ROLES,
  NOA_FREE_ELIGIBLE_ACTIONS,
  NOA_FREE_TIMEZONE,
  NOA_ACTIONS,
  NOA_ACTION_KEYS,
  NOA_CURRENCY,
  NOA_FIAT_CURRENCY,
  NOA_SCALE,
  NOA_SETTING_KEYS,
  RECEIPT_MAX_BYTES,
  TOMAN_SCALE
};
