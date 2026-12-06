package ru.msrpo.chat.config;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import java.time.Duration;
import java.util.Map;
import static org.assertj.core.api.Assertions.*;

class TelegramPropertiesTest {
    @Configuration(proxyBeanMethods = false) @EnableConfigurationProperties(TelegramProperties.class) static class Config {}
    private final ApplicationContextRunner runner = new ApplicationContextRunner().withUserConfiguration(Config.class);
    @Test void disabledByDefaultAndEnvironmentCredentialsAreRedacted() {
        runner.run(context -> { assertThat(context).hasNotFailed(); assertThat(context.getBean(TelegramProperties.class).available()).isFalse(); });
        runner.withInitializer(context -> context.getEnvironment().getPropertySources().addFirst(new SystemEnvironmentPropertySource("test-env", Map.of(
            "TELEGRAM_BOT_TOKEN", "123:test_token", "TELEGRAM_BOT_USERNAME", "minechat_test_bot"))))
            .withPropertyValues("app.telegram.bot-token=${TELEGRAM_BOT_TOKEN:}", "app.telegram.bot-username=${TELEGRAM_BOT_USERNAME:}", "app.telegram.read-timeout=30s")
            .run(context -> { assertThat(context).hasNotFailed(); var properties = context.getBean(TelegramProperties.class);
                assertThat(properties.available()).isTrue(); assertThat(properties.readTimeout()).isEqualTo(Duration.ofSeconds(30));
                assertThat(properties.toString()).doesNotContain("test_token"); });
    }
    @Test void rejectsInvalidTimeoutAndPartiallyConfiguredCredentials() {
        for (String timeout : new String[]{"0s", "-1s", "20s", "90s"}) runner.withPropertyValues("app.telegram.read-timeout=" + timeout)
            .run(context -> assertThat(context).hasFailed());
        runner.withPropertyValues("app.telegram.bot-token=123:test_token").run(context -> assertThat(context).hasFailed());
    }
}
