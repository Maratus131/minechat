package ru.msrpo.chat.auth;

import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import ru.msrpo.chat.config.TelegramProperties;
import tools.jackson.databind.JsonNode;
import java.util.concurrent.*;

/** Dedicated bounded delivery queue and long-polling thread; never blocks chat heartbeats or DB transactions. */
@Component
public class TelegramBotWorker implements SmartLifecycle {
    private final TelegramProperties properties;
    private final TelegramBotClient client;
    private final TelegramRecoveryStore recovery;
    private volatile boolean running;
    private Thread polling;
    private ThreadPoolExecutor delivery;
    public TelegramBotWorker(TelegramProperties properties, TelegramBotClient client, TelegramRecoveryStore recovery) {
        this.properties = properties; this.client = client; this.recovery = recovery;
    }
    @Override public synchronized void start() {
        if (running || !properties.available()) return;
        running = true;
        delivery = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(100), task -> {
            var thread = new Thread(task, "telegram-delivery"); thread.setDaemon(true); return thread;
        }, new ThreadPoolExecutor.DiscardPolicy());
        polling = new Thread(this::poll, "telegram-polling"); polling.setDaemon(true); polling.start();
    }
    @Override public synchronized void stop() {
        running = false;
        if (polling != null) polling.interrupt();
        if (delivery != null) delivery.shutdownNow();
    }
    @Override public boolean isRunning() { return running; }
    @TransactionalEventListener
    public void codeRequested(TelegramCodeRequested event) {
        send(event.chatId(), "Код восстановления Minechat: " + event.code() + "\nДействует 10 минут. Никому не сообщайте код. Если вы его не запрашивали, проигнорируйте сообщение.");
    }
    private void send(long chat, String text) {
        var executor = delivery;
        if (running && executor != null) executor.execute(() -> {
            try { client.send(chat, text); } catch (RuntimeException ignored) { /* Never log an exception containing the bot URL/token or reset code. */ }
        });
    }
    private void poll() {
        long offset = 0;
        while (running && !Thread.currentThread().isInterrupted()) {
            try {
                var response = client.updates(offset);
                if (response != null && response.path("ok").asBoolean()) for (var update : response.path("result")) {
                    long id = update.path("update_id").asLong(-1);
                    if (id < offset) continue;
                    handle(update.path("message")); offset = id + 1;
                }
            } catch (RuntimeException ignored) { /* Do not leak credentials from HTTP exception messages. Single-use tokens make a restart replay harmless. */ }
            if (running) try { Thread.sleep(1000); } catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
        }
    }
    void handle(JsonNode message) {
        if (!"private".equals(message.path("chat").path("type").asText()) || message.path("from").path("is_bot").asBoolean()) return;
        long from = message.path("from").path("id").asLong(-1), chat = message.path("chat").path("id").asLong(-2);
        if (from <= 0 || from != chat) return;
        String text = message.path("text").asText("");
        if (text.startsWith("/start bind_")) {
            boolean linked = recovery.bind(text.substring("/start bind_".length()).strip(), from, chat, message.path("from").path("username").asText(null));
            send(chat, linked ? "Telegram привязан к Minechat. Теперь через этого бота можно восстановить пароль." : "Ссылка недействительна или истекла. Создайте новую ссылку в профиле Minechat.");
        } else if (text.equals("/start")) send(chat, "Для привязки откройте профиль Minechat и выберите Telegram. Коды восстановления запрашиваются на странице входа Minechat.");
    }
}
