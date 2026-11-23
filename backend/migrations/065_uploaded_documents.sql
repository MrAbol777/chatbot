-- Extracted text only. Each document belongs to one existing conversation; deleting
-- the conversation or its user removes the extracted text through the FK cascade.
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
