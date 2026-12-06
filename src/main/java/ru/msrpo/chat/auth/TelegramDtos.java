package ru.msrpo.chat.auth;

import jakarta.validation.constraints.*;

public final class TelegramDtos {
    private TelegramDtos() {}
    public record Status(boolean available, boolean linked, String username) {}
    public record Link(String url, long expiresIn) { @Override public String toString() { return "Link[url=REDACTED]"; } }
    public record Request(@NotBlank @Size(max = 32) String username) {}
    public record RecoveryRequested(String botUrl) {}
    public record Confirm(@NotBlank @Size(max = 32) String username,
            @NotBlank @Pattern(regexp = "[0-9]{6}") String code, @NotBlank @Size(min = 8, max = 72) String password) {
        @Override public String toString() { return "Confirm[credentials=REDACTED]"; }
    }
}
