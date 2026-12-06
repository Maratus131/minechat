package ru.msrpo.chat.auth;

import org.springframework.stereotype.Component;
import java.time.Instant;
import java.util.HashMap;

/** Local, bounded abuse protection for the single-server MVP. Never trusts forwarded IP headers. */
@Component
public class RecoveryRateLimiter {
    private record Window(long startsAt, int count) {}
    private final HashMap<String, Window> windows = new HashMap<>();
    public synchronized boolean allow(String key, int limit) {
        long now = Instant.now().getEpochSecond();
        windows.entrySet().removeIf(entry -> entry.getValue().startsAt() + 600 <= now);
        var value = windows.get(key);
        if (value == null) {
            if (windows.size() >= 10000) return false;
            windows.put(key, new Window(now, 1)); return true;
        }
        if (value.count() >= limit) return false;
        windows.put(key, new Window(value.startsAt(), value.count() + 1)); return true;
    }
}
