package ru.msrpo.chat.auth;

import io.swagger.v3.oas.annotations.Operation;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController @RequiredArgsConstructor @RequestMapping("/api/v1")
public class TelegramRecoveryController {
    private final TelegramRecoveryStore store;
    private final TelegramRecoveryService recovery;
    @GetMapping("/users/me/telegram") @Operation(summary = "Проверить привязку Telegram и доступность бота")
    public TelegramDtos.Status status(@AuthenticationPrincipal ChatPrincipal viewer) { return store.status(viewer.id()); }
    @PostMapping("/users/me/telegram/link") @Operation(summary = "Создать одноразовую ссылку привязки Telegram (10 минут)")
    public TelegramDtos.Link link(@AuthenticationPrincipal ChatPrincipal viewer) { return store.link(viewer.id()); }
    @DeleteMapping("/users/me/telegram") @ResponseStatus(HttpStatus.NO_CONTENT) @Operation(summary = "Отвязать Telegram")
    public void unlink(@AuthenticationPrincipal ChatPrincipal viewer) { store.unlink(viewer.id()); }
    @PostMapping("/auth/password-reset/request")
    @Operation(summary = "Запросить код и получить ссылку на Telegram-бота", description = "Всегда одинаковый ответ 200 с botUrl: не раскрывает существование аккаунта или привязки. Откройте бота и нажмите «Получить код». Не чаще 1 раза в минуту для аккаунта, 5 раз за 10 минут для адреса.")
    public TelegramDtos.RecoveryRequested request(@Valid @RequestBody TelegramDtos.Request request, HttpServletRequest http) { return recovery.request(request, http.getRemoteAddr()); }
    @PostMapping("/auth/password-reset/confirm") @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Сменить пароль по одноразовому коду Telegram", description = "Код действует 10 минут, до 5 попыток. Завершает все активные сеансы аккаунта.")
    public void confirm(@Valid @RequestBody TelegramDtos.Confirm request, HttpServletRequest http) { recovery.confirm(request, http.getRemoteAddr()); }
}
