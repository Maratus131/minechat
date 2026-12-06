package ru.msrpo.chat.conversation;
import java.util.UUID;
public record ReadStateResponse(UUID conversationId, long ownLastReadId, long peerLastReadId) {
    public static ReadStateResponse from(Conversation conversation, UUID viewer) {
        return new ReadStateResponse(conversation.getId(), conversation.lastRead(viewer), conversation.peerLastRead(viewer));
    }
}
