package ru.msrpo.chat.conversation;

import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import ru.msrpo.chat.auth.ChatPrincipal;
import ru.msrpo.chat.common.ItemsResponse;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/conversations")
@RequiredArgsConstructor
public class ConversationController {
    private final ConversationService conversations;
    private final PresenceService presence;
    private final ReadStateService reads;
    private final ru.msrpo.chat.message.MessageService messages;
    public record ReadRequest(@NotNull @jakarta.validation.constraints.Min(0) Long lastReadMessageId) {}
    @GetMapping("/{id}/read-state") @Operation(summary = "Маркеры прочтения личного диалога", description = "ownLastReadId/peerLastReadId — 0 до первого прочтения. Для групп и каналов не поддерживается (400).")
    public ReadStateResponse readState(@PathVariable UUID id, @AuthenticationPrincipal ChatPrincipal viewer) { return reads.get(id, viewer.id()); }
    @PutMapping("/{id}/read-state") @Operation(summary = "Отметить сообщения личного диалога прочитанными", description = "Монотонный lastReadMessageId из этого диалога (0 — начальное состояние). Состояние общее для устройств. Отправляет conversation.read при увеличении.")
    public ReadStateResponse markRead(@PathVariable UUID id, @AuthenticationPrincipal ChatPrincipal viewer, @Valid @RequestBody ReadRequest request) { return reads.update(id, viewer.id(), request.lastReadMessageId()); }
    @GetMapping("/{id}/pins") @Operation(summary = "Закреплённые сообщения, сначала недавно закреплённые")
    public ItemsResponse<ru.msrpo.chat.message.MessageResponse> pins(@PathVariable UUID id, @AuthenticationPrincipal ChatPrincipal viewer,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "30") int limit) { return messages.pins(id, viewer.id(), page, limit); }
    public record OpenConversationRequest(@NotNull UUID userId) {}
    @PostMapping @Operation(summary = "Открыть личный диалог; повторный запрос возвращает существующий")
    public ConversationResponse open(@AuthenticationPrincipal ChatPrincipal viewer, @Valid @RequestBody OpenConversationRequest request) {
        return conversations.open(viewer.id(), request.userId());
    }
    @GetMapping @Operation(summary = "Мои диалоги, сначала недавно активные")
    public ItemsResponse<ConversationResponse> list(@AuthenticationPrincipal ChatPrincipal viewer,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int limit) {
        return conversations.list(viewer.id(), page, limit);
    }

    @GetMapping("/{id}/presence")
    @Operation(summary = "Статус соединения собеседника в личном диалоге",
        description = "online=true, пока есть хотя бы одно неистёкшее SSE-подключение. Только для участника личного диалога; чужой диалог, группа или канал возвращают 404. Время последнего посещения не сохраняется.")
    public ResponseEntity<PresenceResponse> presence(@PathVariable UUID id, @AuthenticationPrincipal ChatPrincipal viewer) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(presence.peer(id, viewer.id()));
    }
}
