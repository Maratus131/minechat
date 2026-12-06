package ru.msrpo.chat.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import java.time.Duration;

@ConfigurationProperties("app.telegram")
public record TelegramProperties(String botToken, String botUsername, Duration readTimeout) {
    public TelegramProperties {
        botToken = botToken == null ? "" : botToken.trim();
        botUsername = botUsername == null ? "" : botUsername.trim();
        readTimeout = readTimeout == null ? Duration.ofSeconds(30) : readTimeout;
        if (readTimeout.compareTo(Duration.ofSeconds(25)) < 0 || readTimeout.compareTo(Duration.ofSeconds(60)) > 0)
            throw new IllegalArgumentException("Telegram timeout must be between 25s and 60s");
        if (!botToken.isEmpty() && (!botToken.matches("[0-9]+:[A-Za-z0-9_-]+") || !botUsername.matches("[A-Za-z0-9_]{5,32}")))
            throw new IllegalArgumentException("Configure Telegram bot token and username together");
    }
    public boolean available() { return !botToken.isEmpty() && !botUsername.isEmpty(); }
    @Override public String toString() { return "TelegramProperties[credentials=REDACTED]"; }
}
