package ru.msrpo.chat.auth;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import ru.msrpo.chat.config.TelegramProperties;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

@Component @RequiredArgsConstructor
public class TelegramWebhookFilter extends OncePerRequestFilter {
    public static final String HEADER = "X-Telegram-Bot-Api-Secret-Token";
    private final TelegramProperties properties;
    private final PathPatternRequestMatcher path = PathPatternRequestMatcher.withDefaults().matcher("/api/v1/telegram/webhook");
    @Override protected boolean shouldNotFilter(HttpServletRequest request) { return !path.matches(request); }
    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws IOException, ServletException {
        String supplied = request.getHeader(HEADER);
        if (!properties.available() || supplied == null || !MessageDigest.isEqual(properties.webhookSecret().getBytes(StandardCharsets.US_ASCII), supplied.getBytes(StandardCharsets.UTF_8))) {
            response.setStatus(403); response.setContentType("application/problem+json");
            response.getWriter().write("{\"type\":\"about:blank\",\"title\":\"Forbidden\",\"status\":403}"); return;
        }
        chain.doFilter(request, response);
    }
}
