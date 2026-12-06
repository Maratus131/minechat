ALTER TABLE messages ADD COLUMN reply_to_id BIGINT REFERENCES messages(id);
ALTER TABLE messages ADD COLUMN forwarded_from VARCHAR(80);
ALTER TABLE messages ADD COLUMN pinned_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE messages ADD COLUMN revision BIGINT NOT NULL DEFAULT 0;
CREATE INDEX ix_messages_reply_to ON messages(reply_to_id);
CREATE INDEX ix_messages_pins ON messages(conversation_id, pinned_at DESC, id DESC);
ALTER TABLE conversations ADD COLUMN first_read_message_id BIGINT NOT NULL DEFAULT 0;
ALTER TABLE conversations ADD COLUMN second_read_message_id BIGINT NOT NULL DEFAULT 0;
