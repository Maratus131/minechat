package ru.msrpo.chat.message;

import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import ru.msrpo.chat.attachment.*;
import ru.msrpo.chat.channel.ChannelSubscriptionRepository;
import ru.msrpo.chat.channel.ChannelRole;
import ru.msrpo.chat.common.*;
import ru.msrpo.chat.conversation.Conversation;
import ru.msrpo.chat.conversation.ConversationRepository;
import ru.msrpo.chat.conversation.ConversationService;
import ru.msrpo.chat.group.*;
import ru.msrpo.chat.realtime.*;
import ru.msrpo.chat.user.UserRepository;
import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class MessageService {
    private final MessageRepository messages;
    private final ConversationService conversations;
    private final UserRepository users;
    private final AttachmentService attachments;
    private final AttachmentRepository attachmentRepository;
    private final ApplicationEventPublisher events;
    private final ChannelSubscriptionRepository subscriptions;
    private final GroupMemberRepository groupMembers;
    private final ConversationRepository conversationRepository;

    @Transactional
    public MessageResponse send(UUID dialogId, UUID sender, String text, List<MultipartFile> files) {
        return send(dialogId, sender, text, files, null);
    }
    @Transactional
    public MessageResponse send(UUID dialogId, UUID sender, String text, List<MultipartFile> files, Long replyToId) {
        var conversation = conversations.lockForMember(dialogId, sender);
        String body = text == null ? "" : text.strip();
        var uploads = files == null ? List.<MultipartFile>of() : files;
        if (body.length() > 4096) throw ApiException.badRequest("Не более 4096 символов в сообщении");
        if (body.indexOf('\0') >= 0) throw ApiException.badRequest("Текст не должен содержать нулевой символ");
        if (body.isBlank() && uploads.isEmpty()) throw ApiException.badRequest("Добавьте текст или вложение");
        Message original = null;
        if (replyToId != null) {
            if (replyToId < 1) throw ApiException.badRequest("Укажите исходное сообщение");
            original = messages.findByIdAndConversationId(replyToId, dialogId).orElseThrow(ApiException::notFound);
            if (original.isDeleted()) throw new ApiException(HttpStatus.CONFLICT, "Нельзя ответить на удалённое сообщение");
        }
        var message = Message.create(conversation, users.getReferenceById(sender), body);
        message.replyTo(original); messages.save(message);
        var result = response(message, attachments.save(message, uploads));
        conversation.recordMessage(message.getId(), body, message.getCreatedAt());
        events.publishEvent(new MessageCreated(result, recipients(conversation)));
        return result;
    }
    @Transactional
    public MessageResponse edit(UUID dialogId, long messageId, UUID viewer, String text) {
        var conversation = conversations.lockForMember(dialogId, viewer);
        var message = messages.lockByIdAndConversationId(messageId, dialogId).orElseThrow(ApiException::notFound);
        if (!message.getSender().getId().equals(viewer))
            throw new ApiException(HttpStatus.FORBIDDEN, "Редактировать можно только свои сообщения");
        if (message.isDeleted()) throw new ApiException(HttpStatus.CONFLICT, "Удалённое сообщение нельзя изменить");
        if (text == null) throw ApiException.badRequest("Укажите текст сообщения");
        String body = text.strip();
        if (text.length() > 4096) throw ApiException.badRequest("Не более 4096 символов в сообщении");
        if (body.indexOf('\0') >= 0) throw ApiException.badRequest("Текст не должен содержать нулевой символ");
        var files = attachmentRepository.metadata(List.of(messageId));
        if (files.stream().anyMatch(file -> file.filename().startsWith("voice-")
                && file.filename().toLowerCase(Locale.ROOT).matches(".*\\.(weba|webm|m4a|ogg|mp3|wav|aac)$")))
            throw ApiException.badRequest("Голосовое сообщение нельзя редактировать");
        if (body.isBlank() && files.isEmpty()) throw ApiException.badRequest("Добавьте текст или вложение");
        message.edit(body);
        if (Objects.equals(conversation.getLastMessageId(), messageId)) conversation.replaceLastMessage(messageId, body);
        var response = response(message, files);
        events.publishEvent(new MessageUpdated(response, recipients(conversation)));
        return response;
    }
    @Transactional
    public MessageResponse delete(UUID dialogId, long messageId, UUID viewer) {
        var conversation = conversationRepository.lockById(dialogId).orElseThrow(ApiException::notFound);
        conversations.requireMember(dialogId, viewer);
        var message = messages.findByIdAndConversationId(messageId, dialogId).orElseThrow(ApiException::notFound);
        if (conversation.isChannel()) {
            var role = subscriptions.findByConversationIdAndUserId(dialogId, viewer)
                .map(subscription -> subscription.getRole()).orElse(null);
            if (role != ChannelRole.OWNER && role != ChannelRole.ADMIN) throw forbidden();
        } else if (conversation.isGroup()) {
            var role = groupMembers.findByConversationIdAndUserId(dialogId, viewer)
                .map(GroupMember::getRole).orElseThrow(ApiException::notFound);
            if (role == GroupRole.READER || (role == GroupRole.MEMBER && !message.getSender().getId().equals(viewer)))
                throw forbidden();
        } else if (!message.getSender().getId().equals(viewer)) throw forbidden();
        if (!message.isDeleted()) {
            boolean pinned = message.getPinnedAt() != null;
            attachmentRepository.deleteByMessageId(messageId);
            message.delete();
            if (Objects.equals(conversation.getLastMessageId(), messageId)) {
                var previous = messages.findFirstByConversationIdAndDeletedFalseOrderByIdDesc(dialogId);
                conversation.replaceLastMessage(previous.map(Message::getId).orElse(null),
                    previous.map(Message::getText).orElse(null));
            }
            events.publishEvent(new MessageDeleted(dialogId, messageId, recipients(conversation)));
            if (pinned) events.publishEvent(new ConversationPinsChanged(dialogId, recipients(conversation)));
        }
        return response(message, List.of());
    }

    @Transactional(readOnly = true)
    public MessageResponse get(UUID id, long messageId, UUID viewer) {
        conversations.requireMember(id, viewer);
        return toResponses(List.of(messages.findByIdAndConversationId(messageId, id).orElseThrow(ApiException::notFound))).getFirst();
    }
    @Transactional
    public MessageResponse forward(UUID targetId, UUID viewer, UUID sourceId, long messageId) {
        // All forwards acquire both conversation locks in the same order, including A→B and B→A.
        var ids = new TreeSet<UUID>(Comparator.comparing(UUID::toString)); ids.add(sourceId); ids.add(targetId);
        for (UUID id : ids) conversationRepository.lockById(id).orElseThrow(ApiException::notFound);
        var sourceConversation = conversations.requireMember(sourceId, viewer);
        var target = conversations.lockForMember(targetId, viewer);
        var source = messages.findByIdAndConversationId(messageId, sourceId).orElseThrow(ApiException::notFound);
        if (source.isDeleted()) throw new ApiException(HttpStatus.CONFLICT, "Удалённое сообщение нельзя переслать");
        var copy = Message.create(target, users.getReferenceById(viewer), source.getText());
        copy.forwardedFrom(source.getForwardedFrom() != null ? source.getForwardedFrom()
            : sourceConversation.isChannel() ? sourceConversation.getChannelTitle() : source.getSender().getDisplayName());
        messages.save(copy);
        var result = response(copy, attachments.copy(source, copy));
        target.recordMessage(copy.getId(), copy.getText(), copy.getCreatedAt());
        events.publishEvent(new MessageCreated(result, recipients(target)));
        return result;
    }
    @Transactional(readOnly = true)
    public ItemsResponse<MessageResponse> pins(UUID id, UUID viewer, int page, int limit) {
        conversations.requireMember(id, viewer); ItemsResponse.validateLimit(limit);
        if (page < 0 || page > 10000) throw ApiException.badRequest("Некорректная страница");
        var found = messages.findByConversationIdAndDeletedFalseAndPinnedAtIsNotNullOrderByPinnedAtDescIdDesc(id, PageRequest.of(page, limit));
        return new ItemsResponse<>(toResponses(found.getContent()), found.hasNext());
    }
    @Transactional
    public MessageResponse pin(UUID id, long messageId, UUID viewer, boolean pinned) {
        var conversation = conversationRepository.lockById(id).orElseThrow(ApiException::notFound);
        conversations.requireMember(id, viewer);
        if (conversation.isChannel()) {
            var role = subscriptions.findByConversationIdAndUserId(id, viewer).map(subscription -> subscription.getRole()).orElse(null);
            if (role != ChannelRole.OWNER && role != ChannelRole.ADMIN) throw new ApiException(HttpStatus.FORBIDDEN, "Закреплять могут только администраторы канала");
        } else if (conversation.isGroup()) {
            var role = groupMembers.findByConversationIdAndUserId(id, viewer).map(GroupMember::getRole).orElseThrow(ApiException::notFound);
            if (role != GroupRole.OWNER && role != GroupRole.ADMIN) throw new ApiException(HttpStatus.FORBIDDEN, "Закреплять могут только администраторы группы");
        } else if (!conversation.includes(viewer)) throw ApiException.notFound();
        var message = messages.findByIdAndConversationId(messageId, id).orElseThrow(ApiException::notFound);
        if (message.isDeleted()) throw new ApiException(HttpStatus.CONFLICT, "Удалённое сообщение нельзя закрепить");
        if ((message.getPinnedAt() != null) != pinned) {
            message.pin(pinned); events.publishEvent(new ConversationPinsChanged(id, recipients(conversation)));
        }
        return response(message, attachmentRepository.metadata(List.of(messageId)));
    }
    private MessageResponse response(Message message, List<AttachmentResponse> files) {
        boolean hasAttachments = !message.isDeleted() && message.getReplyTo() != null && !message.getReplyTo().isDeleted()
            && attachmentRepository.existsByMessageId(message.getReplyTo().getId());
        return MessageResponse.from(message, files, hasAttachments);
    }

    private List<UUID> recipients(Conversation conversation) {
        UUID id = conversation.getId();
        if (conversation.isChannel()) return subscriptions.findSubscriberIds(id);
        if (conversation.isGroup()) return groupMembers.findMemberIds(id);
        return List.of(conversation.getFirstUser().getId(), conversation.getSecondUser().getId());
    }
    private static ApiException forbidden() { return new ApiException(HttpStatus.FORBIDDEN, "Недостаточно прав для удаления сообщения"); }
    @Transactional(readOnly = true)
    public ItemsResponse<MessageResponse> history(UUID dialogId, UUID viewer, Long beforeId, Long afterId, int limit) {
        conversations.requireMember(dialogId, viewer);
        ItemsResponse.validateLimit(limit);
        if (beforeId != null && afterId != null) throw ApiException.badRequest("Используйте beforeId или afterId, не оба");
        if ((beforeId != null && beforeId < 1) || (afterId != null && afterId < 0)) throw ApiException.badRequest("Некорректный курсор");
        var page = PageRequest.of(0, limit + 1);
        var found = afterId != null ? messages.findByConversationIdAndIdGreaterThanOrderByIdAsc(dialogId, afterId, page)
            : messages.findByConversationIdAndIdLessThanOrderByIdDesc(dialogId, beforeId == null ? Long.MAX_VALUE : beforeId, page);
        return ItemsResponse.from(toResponses(found), limit);
    }
    public List<MessageResponse> toResponses(List<Message> found) {
        if (found.isEmpty()) return List.of();
        var ids = new HashSet<Long>();
        found.forEach(message -> { ids.add(message.getId()); if (message.getReplyTo() != null) ids.add(message.getReplyTo().getId()); });
        var metadata = attachmentRepository.metadata(new ArrayList<>(ids)).stream()
            .collect(Collectors.groupingBy(AttachmentResponse::messageId));
        return found.stream().map(message -> MessageResponse.from(message, metadata.getOrDefault(message.getId(), List.of()),
            message.getReplyTo() != null && !metadata.getOrDefault(message.getReplyTo().getId(), List.of()).isEmpty())).toList();
    }
}
