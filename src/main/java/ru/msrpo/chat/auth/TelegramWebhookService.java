package ru.msrpo.chat.auth;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import java.util.*;

@Service @RequiredArgsConstructor
public class TelegramWebhookService {
    private final TelegramRecoveryStore recovery;
    public Map<String, Object> receive(JsonNode update) {
        var message = update.path("message");
        if (!"private".equals(message.path("chat").path("type").asText()) || message.path("from").path("is_bot").asBoolean()) return Map.of();
        long from = message.path("from").path("id").asLong(-1), chat = message.path("chat").path("id").asLong(-2);
        if (from <= 0 || from != chat) return Map.of();
        String text = message.path("text").asText("").strip();
        final String reply;
        if (text.startsWith("/start bind_")) {
            boolean linked = recovery.bind(text.substring("/start bind_".length()).strip(), from, chat, message.path("from").path("username").asText(null));
            reply = linked ? "Telegram привязан к Minechat. Для восстановления пароля запросите код на сайте, затем нажмите «Получить код»."
                : "Ссылка недействительна или истекла. Создайте новую ссылку в профиле Minechat.";
        } else if (text.equals("/start recover") || text.equals("/recover") || text.equals("Получить код")) {
            reply = recovery.pendingCode(from, chat).map(code -> "Код восстановления Minechat: " + code
                + "\nНикому не сообщайте код. Введите его на сайте до окончания 10 минут с момента запроса.")
                .orElse("Нет действующего кода. Сначала запросите восстановление пароля на сайте Minechat. Telegram должен быть заранее привязан в профиле.");
        } else {
            reply = "Для привязки откройте профиль Minechat и выберите Telegram. Для восстановления пароля запросите код на сайте, затем нажмите «Получить код».";
        }
        return Map.of("method", "sendMessage", "chat_id", chat, "text", reply, "reply_markup",
            Map.of("keyboard", List.of(List.of(Map.of("text", "Получить код"))), "resize_keyboard", true));
    }
}
