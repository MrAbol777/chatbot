const mysql = require('mysql2/promise');
const { assertUploadedImageStatusSchema, ensureOwnershipManifestSchema } = require('../modules/ownership/ownership-schema');
const { ensureNoaSchema } = require('../modules/noa/noa.schema');
const { ensureAuthSessionSchema } = require('../modules/auth/auth.schema');
const { ensureBroadcastMessageSchema } = require('../modules/broadcast-messages/broadcast-messages.schema');
const { ensureSupportSchema } = require('../modules/support/support.schema');
const { ensureMonitoringSchema } = require('../modules/monitoring/monitoring.schema');
const { ensureCharacterWorkspaceSchema } = require('../modules/character-maker/character-workspace.schema');
const { ensureStoryboardWorkspaceSchema } = require('../modules/storyboard-maker/storyboard-workspace.schema');

class DatabaseClient {
  constructor({ databaseUrl, databaseHost }) {
    if (!databaseUrl || !databaseUrl.startsWith('mysql://')) {
      throw new Error('DATABASE_URL must be set to a valid mysql:// URL');
    }

    const parsed = new URL(databaseUrl);
    this.host = String(databaseHost || process.env.DATABASE_HOST || process.env.LOCAL_DATABASE_HOST || parsed.hostname).trim() || parsed.hostname;
    this.port = parsed.port ? Number(parsed.port) : 3306;
    this.pool = mysql.createPool({
      host: this.host,
      port: this.port,
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.replace(/^\//, ''),
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      charset: 'utf8mb4'
    });

    this.initPromise = null;
  }

  async init() {
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      console.log(`[DB] Connecting to MySQL at ${this.host}:${this.port}...`);
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_users (
          user_id VARCHAR(191) PRIMARY KEY,
          name VARCHAR(191) NOT NULL,
          age INT NOT NULL DEFAULT 0,
          phone VARCHAR(32) NULL,
          is_banned TINYINT(1) NOT NULL DEFAULT 0,
          registered_at DATETIME NOT NULL,
          last_active DATETIME NULL,
          INDEX idx_users_phone (phone)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_guardians (
          guardian_id VARCHAR(191) PRIMARY KEY,
          phone VARCHAR(32) NOT NULL,
          display_name VARCHAR(191) NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          UNIQUE KEY uq_app_guardians_phone (phone),
          INDEX idx_app_guardians_updated_at (updated_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_children (
          child_id VARCHAR(191) PRIMARY KEY,
          guardian_id VARCHAR(191) NOT NULL,
          name VARCHAR(191) NOT NULL,
          age INT NOT NULL DEFAULT 0,
          avatar VARCHAR(255) NULL,
          grade VARCHAR(64) NULL,
          safety_level VARCHAR(32) NOT NULL DEFAULT 'standard',
          guardian_consent_at DATETIME NULL,
          guardian_consent_version VARCHAR(32) NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          INDEX idx_app_children_guardian_id (guardian_id),
          INDEX idx_app_children_updated_at (updated_at),
          CONSTRAINT fk_app_children_user
            FOREIGN KEY (child_id)
            REFERENCES app_users(user_id)
            ON DELETE CASCADE,
          CONSTRAINT fk_app_children_guardian
            FOREIGN KEY (guardian_id)
            REFERENCES app_guardians(guardian_id)
            ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      await this.ensureColumn('app_children', 'guardian_consent_at', 'DATETIME NULL AFTER safety_level');
      await this.ensureColumn('app_children', 'guardian_consent_version', 'VARCHAR(32) NULL AFTER guardian_consent_at');

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_events (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          user_id VARCHAR(191) NOT NULL,
          event_type VARCHAR(100) NOT NULL,
          category VARCHAR(100) NULL,
          metadata JSON NULL,
          created_at DATETIME NOT NULL,
          INDEX idx_events_user_id (user_id),
          INDEX idx_events_type (event_type),
          INDEX idx_events_created (created_at),
          CONSTRAINT fk_events_user FOREIGN KEY (user_id) REFERENCES app_users(user_id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_app_errors (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          error_type VARCHAR(100) NOT NULL,
          endpoint VARCHAR(255) NULL,
          status_code INT NULL,
          details TEXT NOT NULL,
          created_at DATETIME NOT NULL,
          INDEX idx_errors_type (error_type),
          INDEX idx_errors_created (created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_conversations (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          user_id VARCHAR(191) NOT NULL,
          conversation_id VARCHAR(191) NOT NULL,
          title VARCHAR(255) NULL,
          generated_title VARCHAR(255) NULL,
          title_source ENUM('default','generated','manual') NOT NULL DEFAULT 'default',
          title_generation_status ENUM('pending','generating','completed','fallback','failed') NULL DEFAULT NULL,
          title_model VARCHAR(191) NULL,
          title_generator_version VARCHAR(32) NULL,
          title_generation_latency_ms INT NULL,
          title_generated_at DATETIME NULL,
          title_manually_updated_at DATETIME NULL,
          pinned TINYINT(1) NOT NULL DEFAULT 0,
          messages JSON NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          UNIQUE KEY uq_user_conversation (user_id, conversation_id),
          INDEX idx_conversations_user (user_id),
          INDEX idx_conversations_updated (updated_at),
          CONSTRAINT fk_conversations_user FOREIGN KEY (user_id) REFERENCES app_users(user_id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      await this.ensureColumn('app_conversations', 'generated_title', 'VARCHAR(255) NULL AFTER title');
      await this.ensureColumn('app_conversations', 'title_source', "ENUM('default','generated','manual') NOT NULL DEFAULT 'default' AFTER generated_title");
      await this.ensureColumn('app_conversations', 'title_generation_status', "ENUM('pending','generating','completed','fallback','failed') NULL DEFAULT NULL AFTER title_source");
      await this.ensureColumn('app_conversations', 'title_model', 'VARCHAR(191) NULL AFTER title_generation_status');
      await this.ensureColumn('app_conversations', 'title_generator_version', 'VARCHAR(32) NULL AFTER title_model');
      await this.ensureColumn('app_conversations', 'title_generation_latency_ms', 'INT NULL AFTER title_generator_version');
      await this.ensureColumn('app_conversations', 'title_generated_at', 'DATETIME NULL AFTER title_generation_latency_ms');
      await this.ensureColumn('app_conversations', 'title_manually_updated_at', 'DATETIME NULL AFTER title_generated_at');
      await this.ensureCompositeIndex('app_conversations', 'idx_app_conversations_title_generation', '`title_generation_status`, `updated_at`');
      await this.ensureCompositeIndex('app_conversations', 'idx_app_conversations_title_source', '`title_source`, `updated_at`');

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_chat_messages (
          message_id BIGINT AUTO_INCREMENT PRIMARY KEY,
          user_id VARCHAR(191) NOT NULL,
          user_type VARCHAR(32) NOT NULL DEFAULT 'registered',
          conversation_id VARCHAR(191) NOT NULL,
          role ENUM('user', 'assistant') NOT NULL,
          content MEDIUMTEXT NOT NULL,
          model VARCHAR(191) NULL,
          response_time_ms INT NULL,
          token_usage JSON NULL,
          error_code VARCHAR(100) NULL,
          created_at DATETIME NOT NULL,
          INDEX idx_chat_messages_user_id (user_id),
          INDEX idx_chat_messages_conversation (conversation_id),
          INDEX idx_chat_messages_created_at (created_at),
          INDEX idx_chat_messages_role (role)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      await this.ensureColumn('app_chat_messages', 'turn_id', 'VARCHAR(64) NULL AFTER conversation_id');
      await this.ensureCompositeIndex('app_chat_messages', 'uq_chat_messages_turn_role', '`turn_id`, `role`', true);
      // Reads of a conversation's newest messages (chat history window, memory updates).
      await this.ensureCompositeIndex('app_chat_messages', 'idx_chat_messages_user_conversation_message', '`user_id`, `conversation_id`, `message_id`');

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_chat_turns (
          turn_id VARCHAR(64) PRIMARY KEY,
          user_id VARCHAR(191) NOT NULL,
          conversation_id VARCHAR(191) NOT NULL,
          client_message_id VARCHAR(191) NULL,
          user_message MEDIUMTEXT NOT NULL,
          intent VARCHAR(32) NOT NULL,
          status ENUM('streaming', 'completed', 'cancelled', 'failed') NOT NULL DEFAULT 'streaming',
          reply MEDIUMTEXT NULL,
          model VARCHAR(191) NULL,
          token_usage JSON NULL,
          error_code VARCHAR(100) NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          completed_at DATETIME NULL,
          INDEX idx_chat_turns_user_conversation (user_id, conversation_id),
          INDEX idx_chat_turns_status (status),
          INDEX idx_chat_turns_updated_at (updated_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_chat_feedback (
          user_id VARCHAR(191) NOT NULL,
          turn_id VARCHAR(64) NOT NULL,
          conversation_id VARCHAR(191) NOT NULL,
          rating ENUM('up', 'down') NOT NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          PRIMARY KEY (user_id, turn_id),
          INDEX idx_chat_feedback_rating (rating, created_at),
          INDEX idx_chat_feedback_conversation (user_id, conversation_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_chat_attempts (
          attempt_id VARCHAR(64) PRIMARY KEY,
          turn_id VARCHAR(64) NOT NULL,
          status ENUM('streaming', 'completed', 'cancelled', 'failed') NOT NULL DEFAULT 'streaming',
          error_code VARCHAR(100) NULL,
          started_at DATETIME NOT NULL,
          finished_at DATETIME NULL,
          updated_at DATETIME NOT NULL,
          INDEX idx_chat_attempts_turn_id (turn_id),
          INDEX idx_chat_attempts_status (status),
          CONSTRAINT fk_chat_attempts_turn FOREIGN KEY (turn_id) REFERENCES app_chat_turns(turn_id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS input_optimizations (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          operation_type VARCHAR(64) NOT NULL,
          operation_id VARCHAR(191) NOT NULL,
          conversation_id VARCHAR(191) NULL,
          turn_id VARCHAR(64) NULL,
          attempt_id VARCHAR(64) NULL,
          image_generation_id BIGINT NULL,
          user_id VARCHAR(191) NOT NULL,
          original_input MEDIUMTEXT NOT NULL,
          optimized_input MEDIUMTEXT NULL,
          source_language VARCHAR(16) NULL,
          target_language VARCHAR(16) NOT NULL DEFAULT 'en',
          ambiguity_level ENUM('none','low','high') NOT NULL DEFAULT 'none',
          needs_clarification TINYINT(1) NOT NULL DEFAULT 0,
          clarification_question_fa TEXT NULL,
          status ENUM('pending','completed','clarification_required','fallback','failed','cancelled','disabled') NOT NULL DEFAULT 'pending',
          model VARCHAR(191) NULL,
          optimizer_version VARCHAR(32) NOT NULL DEFAULT '1',
          latency_ms INT NULL,
          retry_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
          fallback_used TINYINT(1) NOT NULL DEFAULT 0,
          error_code VARCHAR(100) NULL,
          metadata JSON NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          UNIQUE KEY uq_input_optimizations_operation (operation_type, operation_id),
          INDEX idx_input_optimizations_user_created (user_id, created_at),
          INDEX idx_input_optimizations_conversation_created (conversation_id, created_at),
          INDEX idx_input_optimizations_status_created (status, created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS conversation_documents (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          conversation_id VARCHAR(64) NOT NULL,
          file_name VARCHAR(191) NOT NULL,
          storage_key VARCHAR(191) NOT NULL,
          version INT NOT NULL DEFAULT 0,
          status VARCHAR(32) NOT NULL DEFAULT 'ready',
          last_writer_status VARCHAR(32) NULL,
          last_writer_model VARCHAR(191) NULL,
          last_writer_duration_ms INT NULL,
          last_error_code VARCHAR(100) NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          UNIQUE KEY uq_conversation_documents_conversation_id (conversation_id),
          INDEX idx_conversation_documents_conversation_id (conversation_id),
          INDEX idx_conversation_documents_updated_at (updated_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS conversation_document_updates (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          conversation_id VARCHAR(64) NOT NULL,
          document_version INT NOT NULL,
          source_user_message_id VARCHAR(191) NULL,
          source_assistant_message_id VARCHAR(191) NULL,
          update_status VARCHAR(32) NOT NULL,
          error_code VARCHAR(100) NULL,
          updated_at DATETIME NOT NULL,
          INDEX idx_conversation_document_updates_conversation_id (conversation_id),
          INDEX idx_conversation_document_updates_updated_at (updated_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS image_generations (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          user_id VARCHAR(191) NOT NULL,
          task_id VARCHAR(255) NOT NULL UNIQUE,
          prompt TEXT NOT NULL,
          original_prompt TEXT NULL,
          refined_prompt TEXT NULL,
          aspect_ratio VARCHAR(16) NOT NULL DEFAULT '1:1',
          operation ENUM('generate', 'edit') NOT NULL DEFAULT 'generate',
          conversation_id VARCHAR(191) NULL,
          parent_image_id BIGINT NULL,
          idempotency_key VARCHAR(191) NULL,
          status ENUM('QUEUE', 'WAITING', 'RUNNING', 'COMPLETED', 'ERROR', 'CANCELLED') NOT NULL DEFAULT 'QUEUE',
          image_url TEXT NULL,
          local_file_path TEXT NULL,
          mime_type VARCHAR(100) NULL,
          file_size BIGINT NULL,
          provider VARCHAR(64) NULL,
          model_admin_value VARCHAR(191) NULL,
          model_runtime_value VARCHAR(191) NULL,
          remote_url_host VARCHAR(255) NULL,
          metadata JSON NULL,
          error TEXT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          deleted_at DATETIME NULL,
          INDEX idx_image_generations_task_id (task_id),
          INDEX idx_image_generations_user_status (user_id, status),
          INDEX idx_image_generations_owner_created (user_id, created_at),
          INDEX idx_image_generations_owner_deleted_status (user_id, deleted_at, status),
          UNIQUE INDEX uq_image_generations_owner_idempotency (user_id, idempotency_key),
          CONSTRAINT fk_image_generations_user
            FOREIGN KEY (user_id)
            REFERENCES app_users(user_id)
            ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      await this.ensureColumn('image_generations', 'local_file_path', 'TEXT NULL AFTER image_url');
      await this.ensureColumn('image_generations', 'mime_type', 'VARCHAR(100) NULL AFTER local_file_path');
      await this.ensureColumn('image_generations', 'file_size', 'BIGINT NULL AFTER mime_type');
      await this.ensureColumn('image_generations', 'provider', 'VARCHAR(64) NULL AFTER file_size');
      await this.ensureColumn('image_generations', 'model_admin_value', 'VARCHAR(191) NULL AFTER provider');
      await this.ensureColumn('image_generations', 'model_runtime_value', 'VARCHAR(191) NULL AFTER model_admin_value');
      await this.ensureColumn('image_generations', 'remote_url_host', 'VARCHAR(255) NULL AFTER model_runtime_value');
      await this.ensureColumn('image_generations', 'metadata', 'JSON NULL AFTER remote_url_host');
      await this.ensureColumn('image_generations', 'original_prompt', 'TEXT NULL AFTER prompt');
      await this.ensureColumn('image_generations', 'refined_prompt', 'TEXT NULL AFTER original_prompt');
      await this.ensureColumn('image_generations', 'aspect_ratio', "VARCHAR(16) NOT NULL DEFAULT '1:1' AFTER refined_prompt");
      await this.ensureColumn('image_generations', 'operation', "ENUM('generate', 'edit') NOT NULL DEFAULT 'generate' AFTER aspect_ratio");
      await this.ensureColumn('image_generations', 'conversation_id', 'VARCHAR(191) NULL AFTER operation');
      await this.ensureColumn('image_generations', 'parent_image_id', 'BIGINT NULL AFTER conversation_id');
      await this.ensureColumn('image_generations', 'idempotency_key', 'VARCHAR(191) NULL AFTER parent_image_id');
      await this.ensureColumn('image_generations', 'deleted_at', 'DATETIME NULL AFTER updated_at');
      await this.ensureCompositeIndex('image_generations', 'idx_image_generations_owner_created', '`user_id`, `created_at`');
      await this.ensureCompositeIndex('image_generations', 'idx_image_generations_owner_deleted_status', '`user_id`, `deleted_at`, `status`');
      await this.ensureCompositeIndex('image_generations', 'uq_image_generations_owner_idempotency', '`user_id`, `idempotency_key`', true);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_settings (
          setting_key VARCHAR(191) PRIMARY KEY,
          setting_value JSON NOT NULL,
          category VARCHAR(64) NOT NULL,
          updated_at DATETIME NOT NULL,
          INDEX idx_app_settings_category (category)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_supervised_otp_config (
          id VARCHAR(32) PRIMARY KEY,
          enabled TINYINT(1) NOT NULL DEFAULT 0,
          code_hash VARCHAR(255) NULL,
          expires_at DATETIME NULL,
          max_uses INT NULL,
          used_count INT NOT NULL DEFAULT 0,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_supervised_otp_usage (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          phone VARCHAR(32) NOT NULL,
          user_id VARCHAR(191) NULL,
          result VARCHAR(64) NOT NULL,
          used_at DATETIME NOT NULL,
          INDEX idx_supervised_otp_usage_phone (phone),
          INDEX idx_supervised_otp_usage_user (user_id),
          INDEX idx_supervised_otp_usage_used_at (used_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_admins (
          id VARCHAR(191) PRIMARY KEY,
          username VARCHAR(191) NOT NULL,
          password_hash VARCHAR(255) NOT NULL,
          role VARCHAR(64) NOT NULL DEFAULT 'superadmin',
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          UNIQUE KEY uq_app_admins_username (username),
          INDEX idx_app_admins_role (role)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_admin_audit_logs (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          admin_username VARCHAR(191) NULL,
          action VARCHAR(100) NOT NULL,
          target VARCHAR(191) NULL,
          details JSON NULL,
          created_at DATETIME NOT NULL,
          INDEX idx_admin_audit_created (created_at),
          INDEX idx_admin_audit_action (action),
          INDEX idx_admin_audit_username (admin_username)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await ensureNoaSchema(this.pool);
      await ensureAuthSessionSchema(this.pool);
      await ensureBroadcastMessageSchema(this.pool);
      await ensureSupportSchema(this.pool);
      await ensureMonitoringSchema(this.pool);
      await ensureCharacterWorkspaceSchema(this.pool);
      await ensureStoryboardWorkspaceSchema(this.pool);
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS story_workspaces (
          workspace_id VARCHAR(64) PRIMARY KEY,
          user_id VARCHAR(191) NOT NULL,
          title VARCHAR(191) NOT NULL,
          idea VARCHAR(240) NOT NULL,
          status ENUM('idea','briefing','preview','generating','completed','error') NOT NULL DEFAULT 'idea',
          workspace JSON NOT NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          INDEX idx_story_workspaces_user_updated (user_id, updated_at),
          INDEX idx_story_workspaces_user_status (user_id, status),
          CONSTRAINT fk_story_workspaces_user FOREIGN KEY (user_id) REFERENCES app_users(user_id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS animation_projects (
          project_id VARCHAR(64) PRIMARY KEY,
          user_id VARCHAR(191) NOT NULL,
          title VARCHAR(191) NOT NULL,
          idea MEDIUMTEXT NOT NULL,
          stage ENUM('idea','questions','summary','scenario','characters','storyboard','video','completed','error') NOT NULL DEFAULT 'idea',
          status VARCHAR(32) NOT NULL DEFAULT 'draft',
          project JSON NOT NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          INDEX idx_animation_projects_user_updated (user_id, updated_at),
          INDEX idx_animation_projects_user_stage (user_id, stage),
          CONSTRAINT fk_animation_projects_user FOREIGN KEY (user_id) REFERENCES app_users(user_id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      // Early local installations created the table before `idea` and `stage`
      // became first-class columns. CREATE TABLE IF NOT EXISTS does not repair
      // that schema, so a normal project list would otherwise fail with an
      // unknown-column database error.
      const addedAnimationIdea = await this.ensureColumn('animation_projects', 'idea', 'MEDIUMTEXT NULL AFTER title');
      const addedAnimationStage = await this.ensureColumn(
        'animation_projects',
        'stage',
        "ENUM('idea','questions','summary','scenario','characters','storyboard','video','completed','error') NULL AFTER idea"
      );
      if (addedAnimationIdea || addedAnimationStage) {
        await this.pool.query(`
          UPDATE animation_projects
          SET idea = CASE
            WHEN JSON_VALID(project) THEN COALESCE(
              NULLIF(JSON_UNQUOTE(JSON_EXTRACT(project, '$.userInput.idea')), ''),
              NULLIF(JSON_UNQUOTE(JSON_EXTRACT(project, '$.idea')), ''),
              title
            )
            ELSE title
          END
          WHERE idea IS NULL OR TRIM(idea) = ''
        `);
        await this.pool.query(`
          UPDATE animation_projects
          SET stage = CASE
            WHEN JSON_VALID(project)
              AND JSON_UNQUOTE(JSON_EXTRACT(project, '$.stage')) IN ('idea','questions','summary','scenario','characters','storyboard','video','completed','error')
              THEN JSON_UNQUOTE(JSON_EXTRACT(project, '$.stage'))
            ELSE 'idea'
          END
          WHERE stage IS NULL OR stage NOT IN ('idea','questions','summary','scenario','characters','storyboard','video','completed','error')
        `);
        await this.pool.query(`
          ALTER TABLE animation_projects
            MODIFY idea MEDIUMTEXT NOT NULL,
            MODIFY stage ENUM('idea','questions','summary','scenario','characters','storyboard','video','completed','error') NOT NULL DEFAULT 'idea'
        `);
      }
      // Existing installations created status as an ENUM in migration 054.
      // VARCHAR keeps that data intact while allowing the explicit review states.
      await this.pool.query("ALTER TABLE animation_projects MODIFY status VARCHAR(32) NOT NULL DEFAULT 'draft'");
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS animation_video_jobs (
          animation_job_id VARCHAR(64) PRIMARY KEY,
          project_id VARCHAR(64) NOT NULL,
          user_id VARCHAR(191) NOT NULL,
          generation_id VARCHAR(64) NULL,
          status VARCHAR(32) NOT NULL,
          payload JSON NOT NULL,
          worker_lease_owner VARCHAR(191) NULL,
          worker_lease_until DATETIME NULL,
          final_storage_key VARCHAR(512) NULL,
          safe_error_code VARCHAR(100) NULL,
          safe_error_message VARCHAR(500) NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          INDEX idx_animation_video_jobs_project (project_id, updated_at),
          INDEX idx_animation_video_jobs_generation (generation_id),
          CONSTRAINT fk_animation_video_jobs_project FOREIGN KEY (project_id) REFERENCES animation_projects(project_id) ON DELETE CASCADE,
          CONSTRAINT fk_animation_video_jobs_user FOREIGN KEY (user_id) REFERENCES app_users(user_id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS animation_video_scenes (
          animation_scene_job_id VARCHAR(80) PRIMARY KEY,
          animation_job_id VARCHAR(64) NOT NULL,
          source_scene_id VARCHAR(80) NOT NULL,
          scene_order INT NOT NULL,
          status VARCHAR(32) NOT NULL,
          duration_seconds INT NOT NULL,
          storyboard_image_job_id VARCHAR(80) NULL,
          video_generation_id VARCHAR(64) NULL,
          output_storage_key VARCHAR(512) NULL,
          safe_error_code VARCHAR(100) NULL,
          safe_error_message VARCHAR(500) NULL,
          retry_count INT NOT NULL DEFAULT 0,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          UNIQUE KEY uq_animation_video_scene (animation_job_id, source_scene_id),
          INDEX idx_animation_video_scenes_status (animation_job_id, status, scene_order),
          CONSTRAINT fk_animation_video_scenes_job FOREIGN KEY (animation_job_id) REFERENCES animation_video_jobs(animation_job_id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      // ── Ownership registries (idempotent, like every table above) ──────────────
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS uploaded_documents (
          document_id CHAR(36) NOT NULL PRIMARY KEY,
          owner_user_id VARCHAR(191) NOT NULL,
          conversation_id VARCHAR(191) NOT NULL,
          file_name VARCHAR(180) NOT NULL,
          mime_type VARCHAR(64) NOT NULL,
          size_bytes BIGINT UNSIGNED NOT NULL,
          page_count SMALLINT UNSIGNED NOT NULL,
          extracted_chars INT UNSIGNED NOT NULL,
          pages_json MEDIUMTEXT NOT NULL,
          status ENUM('active','deleted') NOT NULL DEFAULT 'active',
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          INDEX idx_uploaded_documents_conversation (owner_user_id, conversation_id, created_at),
          CONSTRAINT fk_uploaded_documents_conversation FOREIGN KEY (owner_user_id, conversation_id)
            REFERENCES app_conversations(user_id, conversation_id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      // No foreign key points at app_users on purpose: deleting an account must
      // not delete (and so free) what it owned. See docs/image-sharing-api.md.
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS uploaded_images (
          image_id CHAR(36) NOT NULL PRIMARY KEY,
          owner_user_id VARCHAR(191) NOT NULL,
          storage_key VARCHAR(191) NOT NULL,
          mime_type VARCHAR(64) NOT NULL,
          size_bytes BIGINT UNSIGNED NOT NULL,
          status ENUM('pending','active','quarantined','deleted','owner_deleted') NOT NULL DEFAULT 'active',
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          INDEX idx_uploaded_images_owner (owner_user_id, created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS image_access_grants (
          grant_id BIGINT AUTO_INCREMENT PRIMARY KEY,
          image_id CHAR(36) NOT NULL,
          grantee_user_id VARCHAR(191) NOT NULL,
          can_view TINYINT(1) NOT NULL DEFAULT 0,
          can_use_in_chat TINYINT(1) NOT NULL DEFAULT 0,
          granted_by_user_id VARCHAR(191) NOT NULL,
          granted_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          revoked_at DATETIME NULL,
          UNIQUE KEY uq_image_access_grants_image_grantee (image_id, grantee_user_id),
          INDEX idx_image_access_grants_grantee (grantee_user_id, revoked_at),
          INDEX idx_image_access_grants_owner (granted_by_user_id, granted_at),
          CONSTRAINT fk_image_access_grants_image FOREIGN KEY (image_id) REFERENCES uploaded_images(image_id) ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS conversation_owners (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          conversation_id VARCHAR(191) NOT NULL,
          ownership_scope ENUM('global','user') NOT NULL DEFAULT 'global',
          scope_user_id VARCHAR(191) NOT NULL DEFAULT '',
          owner_user_id VARCHAR(191) NULL,
          status ENUM('active','quarantined','tombstone') NOT NULL DEFAULT 'active',
          claim_source VARCHAR(32) NOT NULL,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL,
          UNIQUE KEY uq_conversation_owners_scope (conversation_id, scope_user_id),
          INDEX idx_conversation_owners_owner (owner_user_id, status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      // Used to find the historical holders of a conversation id (ownership claims, audit).
      await this.ensureCompositeIndex('app_conversations', 'idx_app_conversations_conversation_id', '`conversation_id`');
      // CREATE IF NOT EXISTS does not upgrade an existing ENUM. Startup never
      // silently rewrites it: migration 063 is an explicit operator action.
      await assertUploadedImageStatusSchema(this.pool);
      await ensureOwnershipManifestSchema(this.pool);

      console.log(`[DB] Connected to MySQL at ${this.host}:${this.port}`);
    })();

    return this.initPromise;
  }

  query(sql, params) {
    return this.pool.query(sql, params);
  }

  getConnection() {
    return this.pool.getConnection();
  }

  async close() {
    await this.pool.end();
  }

  async ensureColumn(tableName, columnName, definition) {
    const [rows] = await this.pool.query(`SHOW COLUMNS FROM \`${tableName}\` LIKE ?`, [columnName]);
    if (rows.length > 0) return false;
    await this.pool.query(`ALTER TABLE \`${tableName}\` ADD COLUMN \`${columnName}\` ${definition}`);
    return true;
  }

  async ensureIndex(tableName, indexName, columnName) {
    const [rows] = await this.pool.query(`SHOW INDEX FROM \`${tableName}\` WHERE Key_name = ?`, [indexName]);
    if (rows.length > 0) return;
    await this.pool.query(`ALTER TABLE \`${tableName}\` ADD INDEX \`${indexName}\` (\`${columnName}\`)`);
  }

  async ensureCompositeIndex(tableName, indexName, columnsSql, unique = false) {
    const [rows] = await this.pool.query(`SHOW INDEX FROM \`${tableName}\` WHERE Key_name = ?`, [indexName]);
    if (rows.length > 0) return;
    await this.pool.query(
      `ALTER TABLE \`${tableName}\` ADD ${unique ? 'UNIQUE ' : ''}INDEX \`${indexName}\` (${columnsSql})`
    );
  }
}

module.exports = { DatabaseClient };
