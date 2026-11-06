const crypto = require('crypto');
const { ensurePersonalizationSchema } = require('./personalization.schema');

const parseInterests = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_error) {
    return [];
  }
};

const mapRow = (row) => row ? {
  userId: row.user_id,
  nickname: row.nickname || '',
  grade: row.grade == null ? null : Number(row.grade),
  interests: parseInterests(row.interests),
  responseLevel: row.response_level || 'normal',
  persona: row.persona || 'friendly',
  aboutText: row.about_text || '',
  autoSummary: row.auto_summary || '',
  hasPreviousAutoSummary: Boolean(row.auto_summary_prev),
  autoSummaryUpdatedAt: row.auto_summary_updated_at ? new Date(row.auto_summary_updated_at).toISOString() : null,
  autoUpdateEnabled: Boolean(row.auto_update_enabled),
  memoryEnabled: Boolean(row.memory_enabled)
} : null;

class PersonalizationRepository {
  constructor(db, { clock = () => new Date() } = {}) {
    this.db = db;
    this.clock = clock;
    this.ready = null;
  }

  async ensure() {
    if (!this.ready) {
      this.ready = (async () => {
        await this.db.init();
        await ensurePersonalizationSchema(this.db);
      })().catch((error) => { this.ready = null; throw error; });
    }
    return this.ready;
  }

  async getUserAge(userId) {
    await this.ensure();
    const [rows] = await this.db.query('SELECT age FROM app_users WHERE user_id = ? LIMIT 1', [userId]);
    const age = rows[0]?.age;
    return age == null ? null : Number(age);
  }

  async get(userId) {
    await this.ensure();
    const [rows] = await this.db.query('SELECT * FROM app_user_personalization WHERE user_id = ? LIMIT 1', [userId]);
    return mapRow(rows[0]);
  }

  async upsert(userId, values) {
    await this.ensure();
    const now = this.clock();
    await this.db.query(
      `INSERT INTO app_user_personalization
        (user_id, nickname, grade, interests, response_level, persona, about_text,
         auto_update_enabled, auto_update_consent_at, memory_enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         nickname = VALUES(nickname), grade = VALUES(grade), interests = VALUES(interests),
         response_level = VALUES(response_level), persona = VALUES(persona), about_text = VALUES(about_text),
         auto_update_enabled = VALUES(auto_update_enabled),
         auto_update_consent_at = IF(VALUES(auto_update_enabled) = 1,
           COALESCE(auto_update_consent_at, VALUES(auto_update_consent_at)), NULL),
         memory_enabled = VALUES(memory_enabled), updated_at = VALUES(updated_at)`,
      [
        userId, values.nickname || null, values.grade ?? null, JSON.stringify(values.interests || []),
        values.responseLevel, values.persona, values.aboutText || null,
        values.autoUpdateEnabled ? 1 : 0, values.autoUpdateEnabled ? now : null,
        values.memoryEnabled ? 1 : 0, now, now
      ]
    );
    return this.get(userId);
  }

  async setAutoSummary(userId, text) {
    await this.ensure();
    const now = this.clock();
    await this.db.query(
      `UPDATE app_user_personalization
          SET auto_summary_prev = auto_summary, auto_summary = ?, auto_summary_updated_at = ?, updated_at = ?
        WHERE user_id = ?`,
      [text || null, now, now, userId]
    );
  }

  async clearAutoSummary(userId) {
    await this.ensure();
    await this.db.query(
      `UPDATE app_user_personalization
          SET auto_summary_prev = auto_summary, auto_summary = NULL, updated_at = ?
        WHERE user_id = ?`,
      [this.clock(), userId]
    );
  }

  async restoreAutoSummary(userId) {
    await this.ensure();
    const [result] = await this.db.query(
      `UPDATE app_user_personalization
          SET auto_summary = auto_summary_prev, auto_summary_prev = NULL, updated_at = ?
        WHERE user_id = ? AND auto_summary_prev IS NOT NULL`,
      [this.clock(), userId]
    );
    return Number(result?.affectedRows || 0) > 0;
  }

  async listMemories(userId) {
    await this.ensure();
    const [rows] = await this.db.query(
      'SELECT memory_id, content, created_at FROM app_user_memories WHERE user_id = ? ORDER BY created_at ASC',
      [userId]
    );
    return rows.map((row) => ({
      id: row.memory_id,
      content: row.content,
      createdAt: new Date(row.created_at).toISOString()
    }));
  }

  async addMemory(userId, content, limit) {
    await this.ensure();
    const [countRows] = await this.db.query('SELECT COUNT(*) AS total FROM app_user_memories WHERE user_id = ?', [userId]);
    if (Number(countRows[0]?.total || 0) >= limit) throw new Error('MEMORY_LIMIT_REACHED');
    const id = crypto.randomUUID();
    await this.db.query(
      'INSERT INTO app_user_memories (memory_id, user_id, content, created_at) VALUES (?, ?, ?, ?)',
      [id, userId, content, this.clock()]
    );
    return id;
  }

  async deleteMemory(userId, memoryId) {
    await this.ensure();
    const [result] = await this.db.query('DELETE FROM app_user_memories WHERE user_id = ? AND memory_id = ?', [userId, memoryId]);
    return Number(result?.affectedRows || 0) > 0;
  }

  async deleteAllMemories(userId) {
    await this.ensure();
    await this.db.query('DELETE FROM app_user_memories WHERE user_id = ?', [userId]);
  }

  // Wipes everything learned about the user. Preferences chosen by hand stay.
  async deleteLearnedData(userId) {
    await this.ensure();
    await this.deleteAllMemories(userId);
    await this.db.query(
      `UPDATE app_user_personalization
          SET auto_summary = NULL, auto_summary_prev = NULL, auto_summary_updated_at = NULL, updated_at = ?
        WHERE user_id = ?`,
      [this.clock(), userId]
    );
  }
}

module.exports = { PersonalizationRepository, mapRow };
