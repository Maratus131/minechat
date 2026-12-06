package ru.msrpo.chat.auth;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.security.crypto.password.PasswordEncoder;
import ru.msrpo.chat.common.ApiException;
import java.nio.charset.StandardCharsets;

@Service @RequiredArgsConstructor
public class TelegramRecoveryService {
    private final TelegramRecoveryStore store;
    private final RecoveryRateLimiter limits;
    private final PasswordEncoder passwords;
    private final ru.msrpo.chat.config.TelegramProperties properties;
    public TelegramDtos.RecoveryRequested request(TelegramDtos.Request request, String address) {
        if (limits.allow("request:" + address, 5)) store.request(request.username());
        return new TelegramDtos.RecoveryRequested(properties.available() ? "https://t.me/" + properties.botUsername() + "?start=recover" : null);
    }
    public void confirm(TelegramDtos.Confirm request, String address) {
        if (!limits.allow("confirm:" + address, 20)) throw invalid();
        if (request.password().getBytes(StandardCharsets.UTF_8).length > 72) throw ApiException.badRequest("Пароль должен занимать не более 72 байт UTF-8");
        var permit = store.validate(request.username(), request.code()).orElseThrow(TelegramRecoveryService::invalid);
        // BCrypt runs outside database transactions. A concurrent reset must validate its permit again.
        String hash = passwords.encode(request.password());
        if (!store.complete(permit, hash)) throw invalid();
    }
    private static ApiException invalid() { return ApiException.badRequest("Код неверный или истёк. Запросите новый код."); }
}
