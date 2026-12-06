package ru.msrpo.chat.auth;
public record TelegramCodeRequested(long chatId, String code) {
    @Override public String toString() { return "TelegramCodeRequested[code=REDACTED]"; }
}
