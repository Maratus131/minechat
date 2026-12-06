package ru.msrpo.chat.realtime;
import java.util.*;
public record ConversationRead(UUID conversationId, UUID userId, long lastReadMessageId, List<UUID> recipients) {}
