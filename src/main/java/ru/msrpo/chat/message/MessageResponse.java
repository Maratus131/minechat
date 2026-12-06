package ru.msrpo.chat.message;

import ru.msrpo.chat.attachment.AttachmentResponse;
import ru.msrpo.chat.user.UserResponse;
import java.time.Instant;
import java.util.*;

public record MessageResponse(long id, UUID conversationId, UserResponse sender, String text, Instant createdAt, Instant editedAt,
        boolean deleted,
        List<AttachmentResponse> attachments, boolean pinned, ReplyPreview replyTo, String forwardedFrom, long revision) {
    public record ReplyPreview(long id, UserResponse sender, String text, boolean deleted, boolean hasAttachments, long revision) {
        static ReplyPreview from(Message message, boolean hasAttachments) {
            return new ReplyPreview(message.getId(), UserResponse.from(message.getSender()), message.isDeleted() ? "" : message.getText(),
                message.isDeleted(), !message.isDeleted() && hasAttachments, message.getRevision());
        }
    }
    public static MessageResponse from(Message message, List<AttachmentResponse> attachments) {
        return from(message, attachments, false);
    }
    public static MessageResponse from(Message message, List<AttachmentResponse> attachments, boolean replyHasAttachments) {
        return new MessageResponse(message.getId(), message.getConversation().getId(), UserResponse.from(message.getSender()),
            message.getText(), message.getCreatedAt(), message.getEditedAt(), message.isDeleted(), message.isDeleted() ? List.of() : attachments,
            !message.isDeleted() && message.getPinnedAt() != null,
            message.isDeleted() || message.getReplyTo() == null ? null : ReplyPreview.from(message.getReplyTo(), replyHasAttachments),
            message.isDeleted() ? null : message.getForwardedFrom(), message.getRevision());
    }
}
