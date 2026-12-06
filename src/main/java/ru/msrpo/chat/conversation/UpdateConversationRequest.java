package ru.msrpo.chat.conversation;

import jakarta.validation.constraints.*;

public record UpdateConversationRequest(@NotBlank @Size(max = 80) @Pattern(regexp = "[^\\x00]*") String title) {}
