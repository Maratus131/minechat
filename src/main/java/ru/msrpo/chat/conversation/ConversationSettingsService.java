package ru.msrpo.chat.conversation;

import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import ru.msrpo.chat.channel.*;
import ru.msrpo.chat.group.*;
import ru.msrpo.chat.user.*;
import ru.msrpo.chat.common.ApiException;
import java.io.IOException;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class ConversationSettingsService {
    private final ConversationRepository conversations;
    private final ChannelSubscriptionRepository subscriptions;
    private final GroupMemberRepository members;
    private final UserAvatarRepository avatars;
    public record AvatarBytes(String mimeType, byte[] content) {}

    @Transactional
    public void rename(UUID id, UUID viewer, boolean channel, String title) {
        var conversation = require(id, viewer, channel, true);
        String name = title.strip();
        if (name.isBlank() || name.length() > 80 || name.indexOf('\0') >= 0) throw ApiException.badRequest("Название: от 1 до 80 символов");
        conversation.rename(name);
    }

    @Transactional
    public void replace(UUID id, UUID viewer, boolean channel, MultipartFile file) {
        var conversation = require(id, viewer, channel, true);
        if (file.isEmpty()) throw ApiException.badRequest("Выберите изображение");
        if (file.getSize() > 5 * 1024 * 1024) throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "Аватар должен быть не больше 5 МиБ");
        final byte[] bytes;
        try (var input = file.getInputStream()) { bytes = input.readNBytes(5 * 1024 * 1024 + 1); }
        catch (IOException error) { throw ApiException.badRequest("Не удалось прочитать изображение"); }
        if (bytes.length > 5 * 1024 * 1024) throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "Аватар должен быть не больше 5 МиБ");
        var image = AvatarImageProcessor.process(bytes);
        UUID previous = conversation.getAvatarId();
        var avatar = avatars.saveAndFlush(UserAvatar.create(image.mimeType(), image.content()));
        conversation.setAvatarId(avatar.getId());
        conversations.saveAndFlush(conversation);
        if (previous != null) avatars.deleteById(previous);
    }

    @Transactional
    public void delete(UUID id, UUID viewer, boolean channel) {
        var conversation = require(id, viewer, channel, true);
        UUID previous = conversation.getAvatarId();
        conversation.setAvatarId(null);
        conversations.saveAndFlush(conversation);
        if (previous != null) avatars.deleteById(previous);
    }

    @Transactional(readOnly = true)
    public AvatarBytes avatar(UUID id, UUID viewer, boolean channel) {
        var conversation = require(id, viewer, channel, false);
        if (conversation.getAvatarId() == null) throw ApiException.notFound();
        var image = avatars.findById(conversation.getAvatarId()).orElseThrow(ApiException::notFound);
        return new AvatarBytes(image.getMimeType(), image.getContent());
    }

    private Conversation require(UUID id, UUID viewer, boolean channel, boolean manage) {
        var conversation = (manage ? conversations.lockById(id) : conversations.findById(id))
            .filter(value -> channel ? value.isChannel() : value.isGroup()).orElseThrow(ApiException::notFound);
        if (channel) {
            if (manage) {
                var role = subscriptions.findByConversationIdAndUserId(id, viewer).map(ChannelSubscription::getRole).orElse(null);
                if (role != ChannelRole.OWNER && role != ChannelRole.ADMIN) throw new ApiException(HttpStatus.FORBIDDEN, "Недостаточно прав для настройки канала");
            }
        } else {
            var role = members.findByConversationIdAndUserId(id, viewer).orElseThrow(ApiException::notFound).getRole();
            if (manage && role != GroupRole.OWNER && role != GroupRole.ADMIN) throw new ApiException(HttpStatus.FORBIDDEN, "Недостаточно прав для настройки группы");
        }
        return conversation;
    }
}
