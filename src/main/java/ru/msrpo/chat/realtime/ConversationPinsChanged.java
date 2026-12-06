package ru.msrpo.chat.realtime;
import java.util.*;
public record ConversationPinsChanged(UUID conversationId, List<UUID> recipients) {}
