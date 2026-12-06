ALTER TABLE chat_users ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 0;
CREATE TABLE telegram_recovery (
    user_id UUID PRIMARY KEY REFERENCES chat_users(id),
    telegram_id BIGINT UNIQUE,
    chat_id BIGINT,
    username VARCHAR(64),
    link_hash VARCHAR(64) UNIQUE,
    link_expires_at TIMESTAMP WITH TIME ZONE,
    link_requested_at TIMESTAMP WITH TIME ZONE,
    code_hash VARCHAR(64),
    code_expires_at TIMESTAMP WITH TIME ZONE,
    requested_at TIMESTAMP WITH TIME ZONE,
    attempts INTEGER NOT NULL DEFAULT 0,
    version BIGINT
);
