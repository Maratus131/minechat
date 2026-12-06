package ru.msrpo.chat.auth;

import org.springframework.stereotype.Component;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;
import ru.msrpo.chat.config.TelegramProperties;
import tools.jackson.databind.JsonNode;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;

@Component
public class TelegramBotClient {
    private final TelegramProperties properties;
    private final RestClient client;
    public TelegramBotClient(TelegramProperties properties) {
        this.properties = properties;
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
        factory.setReadTimeout(properties.readTimeout());
        client = RestClient.builder().requestFactory(factory).build();
    }
    public JsonNode updates(long offset) {
        if (!properties.available()) return null;
        return client.post().uri(endpoint("getUpdates")).body(Map.of("offset", offset, "timeout", 20, "allowed_updates", java.util.List.of("message")))
            .retrieve().body(JsonNode.class);
    }
    public void send(long chat, String text) {
        if (!properties.available()) return;
        client.post().uri(endpoint("sendMessage")).body(Map.of("chat_id", chat, "text", text))
            .retrieve().toBodilessEntity();
    }
    private String endpoint(String method) { return "https://api.telegram.org/bot" + properties.botToken() + "/" + method; }
}
