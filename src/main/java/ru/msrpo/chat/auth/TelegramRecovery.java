package ru.msrpo.chat.auth;

import jakarta.persistence.*;
import lombok.*;
import java.time.Instant;
import java.util.UUID;

@Entity @Table(name = "telegram_recovery") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class TelegramRecovery {
    @Id private UUID userId;
    @Version private Long version;
    @Column(unique = true) private Long telegramId;
    private Long chatId;
    @Column(length = 64) private String username;
    @Column(length = 64, unique = true) private String linkHash;
    private Instant linkExpiresAt;
    private Instant linkRequestedAt;
    @Column(length = 64) private String codeHash;
    private Instant codeExpiresAt;
    private Instant requestedAt;
    @Column(nullable = false) private int attempts;
    static TelegramRecovery create(UUID userId) { var value = new TelegramRecovery(); value.userId = userId; return value; }
    void startLink(String hash, Instant now) { linkHash = hash; linkExpiresAt = now.plusSeconds(600); linkRequestedAt = now; }
    void bind(long id, long chat, String name) {
        telegramId = id; chatId = chat; username = name != null && name.matches("[A-Za-z0-9_]{1,64}") ? name : null;
        linkHash = null; linkExpiresAt = null; clearCode();
    }
    void issueCode(String hash, Instant now) { codeHash = hash; codeExpiresAt = now.plusSeconds(600); requestedAt = now; attempts = 0; }
    boolean canTry(Instant now) { return codeHash != null && codeExpiresAt != null && codeExpiresAt.isAfter(now) && attempts < 5; }
    void tryCode() { attempts++; }
    void clearCode() { codeHash = null; codeExpiresAt = null; attempts = 0; }
}
