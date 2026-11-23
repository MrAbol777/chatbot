'use strict';

const queryTarget = (connection, db) => connection || db;
const lockClause = (forUpdate) => (forUpdate ? ' FOR UPDATE' : '');

function createNoaPricingRepository(db) {
  if (!db || typeof db.query !== 'function') {
    throw new TypeError('Noa pricing repository requires a database client');
  }

  async function getPolicy({ connection, forUpdate = false } = {}) {
    const [rows] = await queryTarget(connection, db).query(
      `SELECT policy_id, markup_percent, chat_pricing_mode, fallback_model_key, rate_min_toman,
              rate_max_toman, max_rate_jump_percent, rate_stale_after_minutes, manual_rate_locked,
              version, updated_by_admin_id, updated_at
         FROM app_noa_pricing_policy WHERE policy_id = 1 LIMIT 1${lockClause(forUpdate)}`
    );
    return rows[0] || null;
  }

  async function updatePolicy(fields, { adminId, currentVersion }, connection) {
    const [result] = await connection.query(
      `UPDATE app_noa_pricing_policy
          SET markup_percent = ?, chat_pricing_mode = ?, fallback_model_key = ?, rate_min_toman = ?,
              rate_max_toman = ?, max_rate_jump_percent = ?, rate_stale_after_minutes = ?,
              manual_rate_locked = ?, version = version + 1, updated_by_admin_id = ?,
              updated_at = CURRENT_TIMESTAMP(6)
        WHERE policy_id = 1 AND version = ?`,
      [
        fields.markupPercent, fields.chatPricingMode, fields.fallbackModelKey, fields.rateMinToman,
        fields.rateMaxToman, fields.maxRateJumpPercent, fields.rateStaleAfterMinutes,
        fields.manualRateLocked ? 1 : 0, adminId, currentVersion
      ]
    );
    return result.affectedRows === 1;
  }

  async function insertRate(record, connection) {
    const [result] = await queryTarget(connection, db).query(
      `INSERT INTO app_noa_usd_rates
        (toman_per_usd, source, status, reason, details, observed_at, created_by_admin_id)
       VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP(6), ?)`,
      [
        record.tomanPerUsd, record.source, record.status, record.reason || null,
        record.details ? JSON.stringify(record.details) : null, record.createdByAdminId || null
      ]
    );
    return Number(result.insertId);
  }

  async function getLatestAcceptedRate({ connection, forUpdate = false } = {}) {
    const [rows] = await queryTarget(connection, db).query(
      `SELECT rate_id, toman_per_usd, source, status, reason, observed_at, created_by_admin_id,
              reviewed_by_admin_id, reviewed_at
         FROM app_noa_usd_rates WHERE status = 'accepted'
        ORDER BY observed_at DESC, rate_id DESC LIMIT 1${lockClause(forUpdate)}`
    );
    return rows[0] || null;
  }

  async function getRate(rateId, { connection, forUpdate = false } = {}) {
    const [rows] = await queryTarget(connection, db).query(
      `SELECT rate_id, toman_per_usd, source, status, reason, details, observed_at,
              created_by_admin_id, reviewed_by_admin_id, reviewed_at
         FROM app_noa_usd_rates WHERE rate_id = ? LIMIT 1${lockClause(forUpdate)}`,
      [rateId]
    );
    return rows[0] || null;
  }

  async function listRates({ limit = 50, connection } = {}) {
    const safeLimit = Math.min(500, Math.max(1, Number(limit) || 50));
    const [rows] = await queryTarget(connection, db).query(
      `SELECT rate_id, toman_per_usd, source, status, reason, details, observed_at,
              created_by_admin_id, reviewed_by_admin_id, reviewed_at
         FROM app_noa_usd_rates ORDER BY observed_at DESC, rate_id DESC LIMIT ?`,
      [safeLimit]
    );
    return rows;
  }

  // An admin accepts a held rate. Accepting re-stamps observed_at so the rate
  // becomes the latest accepted one from the moment of review.
  async function reviewRate(rateId, { status, adminId }, connection) {
    const [result] = await connection.query(
      `UPDATE app_noa_usd_rates
          SET status = ?, reviewed_by_admin_id = ?, reviewed_at = CURRENT_TIMESTAMP(6),
              observed_at = CASE WHEN ? = 'accepted' THEN CURRENT_TIMESTAMP(6) ELSE observed_at END
        WHERE rate_id = ? AND status = 'pending_review'`,
      [status, adminId, status, rateId]
    );
    return result.affectedRows === 1;
  }

  async function listModelCosts({ connection } = {}) {
    const [rows] = await queryTarget(connection, db).query(
      `SELECT model_key, input_usd_per_million, output_usd_per_million, is_active, note, version,
              updated_by_admin_id, updated_at
         FROM app_noa_model_costs ORDER BY model_key`
    );
    return rows;
  }

  async function getModelCost(modelKey, { connection, forUpdate = false } = {}) {
    const [rows] = await queryTarget(connection, db).query(
      `SELECT model_key, input_usd_per_million, output_usd_per_million, is_active, note, version,
              updated_by_admin_id, updated_at
         FROM app_noa_model_costs WHERE model_key = ? LIMIT 1${lockClause(forUpdate)}`,
      [modelKey]
    );
    return rows[0] || null;
  }

  async function insertModelCost(record, connection) {
    const [result] = await connection.query(
      `INSERT IGNORE INTO app_noa_model_costs
        (model_key, input_usd_per_million, output_usd_per_million, is_active, note, version,
         updated_by_admin_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, CURRENT_TIMESTAMP(6), CURRENT_TIMESTAMP(6))`,
      [record.modelKey, record.inputUsdPerMillion, record.outputUsdPerMillion, record.isActive ? 1 : 0,
        record.note || null, record.adminId]
    );
    return result.affectedRows === 1;
  }

  async function updateModelCost(record, connection) {
    const [result] = await connection.query(
      `UPDATE app_noa_model_costs
          SET input_usd_per_million = ?, output_usd_per_million = ?, is_active = ?, note = ?,
              version = version + 1, updated_by_admin_id = ?, updated_at = CURRENT_TIMESTAMP(6)
        WHERE model_key = ? AND version = ?`,
      [record.inputUsdPerMillion, record.outputUsdPerMillion, record.isActive ? 1 : 0,
        record.note || null, record.adminId, record.modelKey, record.currentVersion]
    );
    return result.affectedRows === 1;
  }

  async function listActionCosts({ connection } = {}) {
    const [rows] = await queryTarget(connection, db).query(
      `SELECT action_key, usd_unit_cost, auto_price, note, version, updated_by_admin_id, updated_at
         FROM app_noa_action_costs ORDER BY FIELD(action_key, 'text_chat', 'image_understanding',
              'image_generation', 'image_to_image', 'video_generation'), action_key`
    );
    return rows;
  }

  async function getActionCost(actionKey, { connection, forUpdate = false } = {}) {
    const [rows] = await queryTarget(connection, db).query(
      `SELECT action_key, usd_unit_cost, auto_price, note, version, updated_by_admin_id, updated_at
         FROM app_noa_action_costs WHERE action_key = ? LIMIT 1${lockClause(forUpdate)}`,
      [actionKey]
    );
    return rows[0] || null;
  }

  async function updateActionCost(record, connection) {
    const [result] = await connection.query(
      `UPDATE app_noa_action_costs
          SET usd_unit_cost = ?, auto_price = ?, note = ?, version = version + 1,
              updated_by_admin_id = ?, updated_at = CURRENT_TIMESTAMP(6)
        WHERE action_key = ? AND version = ?`,
      [record.usdUnitCost, record.autoPrice ? 1 : 0, record.note || null, record.adminId,
        record.actionKey, record.currentVersion]
    );
    return result.affectedRows === 1;
  }

  // Margin report over settled reservations in a time window.
  async function summarizeSettlements({ since, connection } = {}) {
    const [rows] = await queryTarget(connection, db).query(
      `SELECT action_key, pricing_mode, status,
              COUNT(*) AS reservations,
              COALESCE(SUM(CASE WHEN pricing_mode = 'token' THEN settled_total
                                ELSE amount + free_amount END), 0) AS charged_noa,
              COALESCE(SUM(CASE WHEN pricing_mode = 'token' THEN settled_free_amount
                                ELSE free_amount END), 0) AS free_noa,
              COALESCE(SUM(uncollected_amount), 0) AS uncollected_noa,
              COALESCE(SUM(shadow_token_amount), 0) AS shadow_token_noa,
              SUM(CASE WHEN shadow_token_amount IS NOT NULL THEN 1 ELSE 0 END) AS shadow_samples
         FROM app_noa_reservations
        WHERE status = 'captured' AND captured_at >= ?
        GROUP BY action_key, pricing_mode, status
        ORDER BY action_key, pricing_mode`,
      [since]
    );
    return rows;
  }

  return {
    getActionCost,
    getLatestAcceptedRate,
    getModelCost,
    getPolicy,
    getRate,
    insertModelCost,
    insertRate,
    listActionCosts,
    listModelCosts,
    listRates,
    reviewRate,
    summarizeSettlements,
    updateActionCost,
    updateModelCost,
    updatePolicy
  };
}

module.exports = { createNoaPricingRepository };
