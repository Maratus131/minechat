package ru.msrpo.chat.conversation;

import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ru.msrpo.chat.common.ApiException;
import ru.msrpo.chat.message.MessageRepository;
import ru.msrpo.chat.realtime.ConversationRead;
import java.util.*;

@Service @RequiredArgsConstructor
public class ReadStateService {
    private final ConversationService access;
    private final ConversationRepository conversations;
    private final MessageRepository messages;
    private final ApplicationEventPublisher events;
    @Transactional(readOnly = true)
    public ReadStateResponse get(UUID id, UUID viewer) { return ReadStateResponse.from(personal(access.requireMember(id, viewer)), viewer); }
    @Transactional
    public ReadStateResponse update(UUID id, UUID viewer, long lastReadMessageId) {
        var locked = conversations.lockById(id).orElseThrow(ApiException::notFound);
        access.requireMember(id, viewer);
        var conversation = personal(locked);
        if (!conversation.includes(viewer)) throw ApiException.notFound();
        if (lastReadMessageId < 0 || lastReadMessageId > 0 && !messages.existsByIdAndConversationId(lastReadMessageId, id))
            throw ApiException.badRequest("Укажите сообщение из этого личного диалога");
        if (conversation.markRead(viewer, lastReadMessageId)) events.publishEvent(new ConversationRead(id, viewer, lastReadMessageId,
            List.of(conversation.getFirstUser().getId(), conversation.getSecondUser().getId())));
        return ReadStateResponse.from(conversation, viewer);
    }
    private static Conversation personal(Conversation conversation) {
        if (conversation.isChannel() || conversation.isGroup()) throw ApiException.badRequest("Статус прочтения доступен только в личных диалогах");
        return conversation;
    }
}
