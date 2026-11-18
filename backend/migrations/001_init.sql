CREATE TABLE IF NOT EXISTS auth_attempts (
  ip_hash CHAR(64) NOT NULL PRIMARY KEY,
  attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  window_started_at DATETIME NOT NULL,
  blocked_until DATETIME NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS daily_limits (
  session_id CHAR(32) NOT NULL,
  utc_day DATE NOT NULL,
  run_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, utc_day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS generations (
  id CHAR(32) NOT NULL PRIMARY KEY,
  session_id CHAR(32) NOT NULL,
  app_id VARCHAR(100) NULL,
  model_slug VARCHAR(190) NOT NULL,
  prompt TEXT NOT NULL,
  request_json JSON NOT NULL,
  provider_task_id VARCHAR(190) NULL,
  status ENUM('pending','queued','processing','success','failed') NOT NULL DEFAULT 'pending',
  estimated_cost_usd DECIMAL(14,6) NULL,
  result_json JSON NULL,
  error_message VARCHAR(300) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_generations_session_created (session_id, created_at),
  INDEX idx_generations_active (session_id, status, created_at),
  INDEX idx_generations_provider_task (provider_task_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS uploads (
  id CHAR(32) NOT NULL PRIMARY KEY,
  session_id CHAR(32) NOT NULL,
  mime_type VARCHAR(80) NOT NULL,
  file_extension VARCHAR(12) NOT NULL,
  original_name VARCHAR(180) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_uploads_created (created_at),
  INDEX idx_uploads_session_created (session_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
