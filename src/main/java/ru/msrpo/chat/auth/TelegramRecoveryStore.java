package ru.msrpo.chat.auth;

import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ru.msrpo.chat.common.ApiException;
import ru.msrpo.chat.config.TelegramProperties;
import ru.msrpo.chat.config.JwtProperties;
import ru.msrpo.chat.user.*;
import ru.msrpo.chat.notification.WebPushSubscriptionRepository;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.nio.charset.StandardCharsets;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

@Service @RequiredArgsConstructor
public class TelegramRecoveryStore {
    private final TelegramRecoveryRepository recovery;
    private final UserRepository users;
    private final PersistentSessionRepository sessions;
    private final WebPushSubscriptionRepository push;
    private final TelegramProperties properties;
    private final JwtProperties jwt;
    private final ApplicationEventPublisher events;

    @Transactional(readOnly = true)
    public TelegramDtos.Status status(UUID viewer) {
        var link = recovery.findById(viewer);
        return new TelegramDtos.Status(properties.available(), link.map(value -> value.getTelegramId() != null).orElse(false),
            link.map(TelegramRecovery::getUsername).orElse(null));
    }
    @Transactional
    public TelegramDtos.Link link(UUID viewer) {
        if (!properties.available()) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Telegram-бот ещё не настроен");
        users.lockById(viewer).orElseThrow(ApiException::notFound);
        var value = recovery.findById(viewer).orElseGet(() -> TelegramRecovery.create(viewer));
        if (value.getTelegramId() != null) throw new ApiException(HttpStatus.CONFLICT, "Telegram уже привязан. Сначала отвяжите его.");
        var now = Instant.now();
        if (value.getLinkRequestedAt() != null && value.getLinkRequestedAt().plusSeconds(30).isAfter(now))
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "Повторите привязку через 30 секунд");
        String token = SessionTokens.create(); value.startLink(SessionTokens.hash(token), now); recovery.save(value);
        return new TelegramDtos.Link("https://t.me/" + properties.botUsername() + "?start=bind_" + token, 600);
    }
    @Transactional
    public void unlink(UUID viewer) {
        users.lockById(viewer).orElseThrow(ApiException::notFound);
        recovery.deleteById(viewer);
    }
    @Transactional
    public boolean bind(String token, long telegramId, long chatId, String username) {
        if (!SessionTokens.valid(token) || telegramId <= 0 || telegramId != chatId) return false;
        var candidate = recovery.findUserIdByLinkHash(SessionTokens.hash(token));
        if (candidate.isEmpty()) return false;
        UUID user = candidate.get();
        if (users.lockById(user).filter(ChatUser::isEnabled).isEmpty()) return false;
        // Re-read after acquiring the same per-account lock used by link/unlink/reset.
        var value = recovery.findById(user).orElse(null);
        if (value == null || !Objects.equals(value.getLinkHash(), SessionTokens.hash(token))
                || value.getLinkExpiresAt() == null || !value.getLinkExpiresAt().isAfter(Instant.now())
                || value.getTelegramId() != null || recovery.existsByTelegramId(telegramId)) return false;
        value.bind(telegramId, chatId, username); recovery.flush(); return true;
    }
    @Transactional
    public void request(String username) {
        if (!properties.available()) return;
        var account = users.findByUsername(normalize(username)).filter(ChatUser::isEnabled);
        if (account.isEmpty()) return;
        UUID id = account.get().getId(); users.lockById(id).orElseThrow(ApiException::notFound);
        var value = recovery.findById(id).orElse(null); var now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        if (value == null || value.getTelegramId() == null || value.getChatId() == null
                || value.getRequestedAt() != null && value.getRequestedAt().plusSeconds(60).isAfter(now)) return;
        String code = deriveCode(id, now);
        value.issueCode(codeHash(id, code), now);
    }
    @Transactional
    public Optional<String> pendingCode(long telegramId, long chatId) {
        if (!properties.available() || telegramId <= 0 || telegramId != chatId) return Optional.empty();
        var candidate = recovery.findUserIdByTelegramId(telegramId);
        if (candidate.isEmpty()) return Optional.empty();
        UUID user = candidate.get();
        if (users.lockById(user).filter(ChatUser::isEnabled).isEmpty()) return Optional.empty();
        var value = recovery.findById(user).orElse(null);
        if (value == null || !Objects.equals(value.getTelegramId(), telegramId) || !Objects.equals(value.getChatId(), chatId)
                || value.getRequestedAt() == null || !value.canTry(Instant.now())) return Optional.empty();
        String code = deriveCode(user, value.getRequestedAt());
        // Old random challenges from a deployment before webhooks cannot be reproduced: request a new code instead.
        return constantEquals(codeHash(user, code), value.getCodeHash()) ? Optional.of(code) : Optional.empty();
    }
    @Transactional
    public Optional<Permit> validate(String username, String code) {
        var account = users.findByUsername(normalize(username)).filter(ChatUser::isEnabled);
        if (account.isEmpty()) return Optional.empty();
        UUID id = account.get().getId(); users.lockById(id).orElseThrow(ApiException::notFound);
        var value = recovery.findById(id).orElse(null);
        if (value == null || !value.canTry(Instant.now())) return Optional.empty();
        value.tryCode();
        String expected = codeHash(id, code);
        return constantEquals(expected, value.getCodeHash()) ? Optional.of(new Permit(id, expected, value.getRequestedAt())) : Optional.empty();
    }
    @Transactional
    public boolean complete(Permit permit, String passwordHash) {
        var account = users.lockById(permit.userId()).filter(ChatUser::isEnabled).orElse(null);
        var value = recovery.findById(permit.userId()).orElse(null);
        if (account == null || value == null || value.getCodeHash() == null || value.getCodeExpiresAt() == null
                || !value.getCodeExpiresAt().isAfter(Instant.now()) || value.getAttempts() > 5
                || !Objects.equals(permit.requestedAt(), value.getRequestedAt()) || !constantEquals(permit.codeHash(), value.getCodeHash())) return false;
        value.clearCode(); account.resetPassword(passwordHash);
        sessions.deleteByUserId(account.getId()); push.deleteByUserId(account.getId());
        events.publishEvent(new PasswordReset(account.getId())); return true;
    }
    public record Permit(UUID userId, String codeHash, Instant requestedAt) { @Override public String toString() { return "Permit[credentials=REDACTED]"; } }
    private String codeHash(UUID user, String code) {
        return HexFormat.of().formatHex(hmac(user + ":telegram-reset:" + code));
    }
    private String deriveCode(UUID user, Instant requestedAt) {
        byte[] digest = hmac("minechat:telegram-recovery-code:" + user + ":" + requestedAt.toEpochMilli());
        int number = new java.math.BigInteger(1, digest).mod(java.math.BigInteger.valueOf(1_000_000)).intValue();
        return String.format(Locale.ROOT, "%06d", number);
    }
    private byte[] hmac(String value) {
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(Base64.getDecoder().decode(jwt.secret()), "HmacSHA256"));
            return mac.doFinal(value.getBytes(StandardCharsets.UTF_8));
        } catch (java.security.GeneralSecurityException impossible) { throw new IllegalStateException(impossible); }
    }
    private static boolean constantEquals(String a, String b) { return b != null && java.security.MessageDigest.isEqual(a.getBytes(StandardCharsets.US_ASCII), b.getBytes(StandardCharsets.US_ASCII)); }
    private static String normalize(String username) { return username.strip().toLowerCase(Locale.ROOT); }
}
