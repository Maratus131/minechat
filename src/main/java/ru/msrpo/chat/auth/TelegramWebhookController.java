package ru.msrpo.chat.auth;

import io.swagger.v3.oas.annotations.Operation;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import ru.msrpo.chat.common.ApiException;
import tools.jackson.databind.json.JsonMapper;
import java.io.IOException;
import java.util.Map;

@RestController @RequiredArgsConstructor
public class TelegramWebhookController {
    private static final int MAX_BYTES = 64 * 1024;
    private final TelegramWebhookService webhook;
    private final JsonMapper json;
    @PostMapping(value = "/api/v1/telegram/webhook", consumes = "application/json", produces = "application/json")
    @Operation(summary = "Обновления Telegram: обязательный X-Telegram-Bot-Api-Secret-Token",
        description = "Секрет проверяется до чтения JSON. Ответ содержит Telegram method sendMessage; исходящее соединение к Bot API не требуется.")
    public Map<String, Object> receive(HttpServletRequest request) throws IOException {
        if (request.getContentLengthLong() > MAX_BYTES) throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "Обновление слишком большое");
        byte[] content = request.getInputStream().readNBytes(MAX_BYTES + 1);
        if (content.length > MAX_BYTES) throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "Обновление слишком большое");
        final tools.jackson.databind.JsonNode update;
        try { update = json.readTree(content); }
        catch (tools.jackson.core.JacksonException invalid) { throw ApiException.badRequest("Некорректное обновление"); }
        if (update == null || !update.isObject()) throw ApiException.badRequest("Некорректное обновление");
        return webhook.receive(update);
    }
}
