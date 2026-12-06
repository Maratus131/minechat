package ru.msrpo.chat.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletInputStream;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.*;
import ru.msrpo.chat.config.TelegramProperties;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class TelegramWebhookFilterTest {
    private static final String SECRET = "test_webhook_secret_012345678901234567890123";
    @Test void untrustedAndDisabledRequestsNeverReadTheirBody() throws Exception {
        for (var properties : new TelegramProperties[]{new TelegramProperties("123:test_token", "minechat_test_bot", SECRET), new TelegramProperties("", "", "")}) {
            for (String header : new String[]{"", "wrong", SECRET}) {
                if (properties.available() && header.equals(SECRET)) continue;
                var request = new MockHttpServletRequest("POST", "/api/v1/telegram/webhook") {
                    @Override public ServletInputStream getInputStream() { throw new AssertionError("Unauthenticated body must not be read"); }
                };
                request.addHeader(TelegramWebhookFilter.HEADER, header);
                var response = new MockHttpServletResponse(); var chain = mock(FilterChain.class);
                new TelegramWebhookFilter(properties).doFilter(request, response, chain);
                assertThat(response.getStatus()).isEqualTo(403); verifyNoInteractions(chain);
            }
        }
    }
}
