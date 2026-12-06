ALTER TABLE conversations ADD COLUMN avatar_id UUID REFERENCES user_avatars(id);
CREATE INDEX idx_conversations_avatar ON conversations(avatar_id);
