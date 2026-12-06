package ru.msrpo.chat.auth;

import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.socket.*;
import org.mockito.ArgumentCaptor;
import ru.msrpo.chat.realtime.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {"app.telegram.bot-token=123:test_token", "app.telegram.bot-username=minechat_test_bot"})
@AutoConfigureMockMvc @ActiveProfiles("test")
class TelegramRecoveryTest {
    @Autowired MockMvc mvc;
    @Autowired JsonMapper json;
    @Autowired JdbcTemplate db;
    @Autowired TelegramRecoveryStore store;
    @Autowired TelegramBotWorker worker;
    @Autowired EventService events;
    @Autowired WebSocketEventService sockets;
    @MockitoBean TelegramBotClient bot;
    @MockitoSpyBean PasswordEncoder passwords;
    @MockitoSpyBean ru.msrpo.chat.user.UserRepository users;
    @Autowired jakarta.persistence.EntityManager entityManager;
    @Autowired PersistentSessionService sessions;
    private static final java.util.concurrent.atomic.AtomicLong CHAT = new java.util.concurrent.atomic.AtomicLong(800000);

    @Test void linkIsPrivateSingleUseUniqueAndCanBeRevoked() throws Exception {
        var account = account(); long chat = CHAT.incrementAndGet();
        String token = link(account);
        assertThat(store.bind(token, chat, -chat, "person")).isFalse();
        assertThat(store.bind(token, chat, chat, "person")).isTrue();
        assertThat(store.bind(token, chat, chat, "person")).isFalse();
        mvc.perform(get("/api/v1/users/me/telegram").header("Authorization", bearer(account))).andExpect(status().isOk())
            .andExpect(jsonPath("linked").value(true)).andExpect(jsonPath("username").value("person"));
        var other = account(); assertThat(store.bind(link(other), chat, chat, "person")).isFalse();
        mvc.perform(delete("/api/v1/users/me/telegram").header("Authorization", bearer(account))).andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/users/me/telegram").header("Authorization", bearer(account))).andExpect(jsonPath("linked").value(false));
    }
    @Test void expiredLinkAndGroupStartMessagesCannotBind() throws Exception {
        var account = account(); long chat = CHAT.incrementAndGet(); String token = link(account);
        db.update("update telegram_recovery set link_expires_at=? where user_id=?", java.sql.Timestamp.from(Instant.now().minusSeconds(1)), id(account));
        assertThat(store.bind(token, chat, chat, null)).isFalse();
        var group = account(); String groupToken = link(group);
        worker.handle(json.readTree(json.writeValueAsString(Map.of("chat", Map.of("id", chat, "type", "group"),
            "from", Map.of("id", chat), "text", "/start bind_" + groupToken))));
        assertThat(store.status(id(group)).linked()).isFalse();
    }
    @Test void correctCodeResetsPasswordOnceAndRevokesHttpRefreshWebsocketAndSse() throws Exception {
        var account = linkedAccount();
        var socket = mock(WebSocketSession.class); when(socket.getId()).thenReturn("recovery-" + id(account)); when(socket.isOpen()).thenReturn(true);
        sockets.open(socket); sockets.authenticate(socket.getId(), json.writeValueAsString(Map.of("type", "auth", "token", account.path("accessToken").asText())));
        events.subscribe(new ChatPrincipal(id(account), Instant.now().plusSeconds(120)));
        assertThat(events.isOnline(id(account))).isTrue();
        String code = requestCode(account);
        confirm(account, code, "newPassword123", 204);
        verify(socket).close(CloseStatus.POLICY_VIOLATION); assertThat(events.isOnline(id(account))).isFalse();
        mvc.perform(get("/api/v1/users/me").header("Authorization", bearer(account))).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/refresh").cookie(new Cookie(SessionCookie.NAME, account.path("refreshCookie").asText()))).andExpect(status().isUnauthorized());
        var revoked = mock(WebSocketSession.class); when(revoked.getId()).thenReturn("revoked-" + id(account)); when(revoked.isOpen()).thenReturn(true);
        sockets.open(revoked); sockets.authenticate(revoked.getId(), json.writeValueAsString(Map.of("type", "auth", "token", account.path("accessToken").asText())));
        verify(revoked).close(CloseStatus.POLICY_VIOLATION);
        assertThatThrownBy(() -> sessions.create(id(account), SessionTokens.hash(SessionTokens.create()), PersistentSession.Kind.WEB, 0)).isInstanceOf(InvalidSessionException.class);
        confirm(account, code, "otherPassword123", 400);
        login(account, "password123", 401); login(account, "newPassword123", 200);
        assertThat(db.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, id(account))).isEqualTo(1);
        assertThat(db.queryForObject("select code_hash from telegram_recovery where user_id=?", String.class, id(account))).isNull();
    }
    @Test void wrongAttemptsCommitAndFifthFailureBlocksCorrectCode() throws Exception {
        var account = linkedAccount(); String code = requestCode(account);
        String wrong = code.equals("111111") ? "222222" : "111111";
        for (int i=0; i<5; i++) confirm(account, wrong, "newPassword123", 400);
        assertThat(db.queryForObject("select attempts from telegram_recovery where user_id=?", Integer.class, id(account))).isEqualTo(5);
        confirm(account, code, "newPassword123", 400); login(account, "password123", 200);
    }
    @Test void expiredCodeAndUnlinkedUnknownRequestsAreGenericAndCodeHashIsNotPlaintext() throws Exception {
        var account = linkedAccount(); String code = requestCode(account);
        String hash = db.queryForObject("select code_hash from telegram_recovery where user_id=?", String.class, id(account));
        assertThat(hash).hasSize(64).isNotEqualTo(code);
        db.update("update telegram_recovery set code_expires_at=? where user_id=?", java.sql.Timestamp.from(Instant.now().minusSeconds(1)), id(account));
        confirm(account, code, "newPassword123", 400);
        var unlinked = account(); request(unlinked);
        mvc.perform(post("/api/v1/auth/password-reset/request").contentType("application/json").content("{\"username\":\"unknown_account_123\"}"))
            .andExpect(status().isNoContent());
    }
    @Test void accountCooldownAndAddressLimitDoNotRevealAccountExistence() throws Exception {
        var account = linkedAccount(); requestCode(account);
        long chat = store.status(id(account)).linked() ? db.queryForObject("select chat_id from telegram_recovery where user_id=?", Long.class, id(account)) : 0;
        request(account); verify(bot, timeout(2000).times(1)).send(eq(chat), contains("Код восстановления"));
        for (int i=0;i<8;i++) request(account);
        confirm(account, "000000", "newPassword123", 400);
    }
    @Test void passwordResetCannotBeUndoneByAnAlreadyRunningOldPasswordLogin() throws Exception {
        var account = linkedAccount(); String code = requestCode(account);
        String oldHash = db.queryForObject("select password_hash from chat_users where id=?", String.class, id(account));
        var entered = new java.util.concurrent.CountDownLatch(1); var release = new java.util.concurrent.CountDownLatch(1);
        doAnswer(invocation -> { entered.countDown(); if (!release.await(10, java.util.concurrent.TimeUnit.SECONDS)) throw new IllegalStateException("Test release timeout"); return invocation.callRealMethod(); })
            .when(passwords).matches(eq("password123"), eq(oldHash));
        var executor = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            var oldLogin = executor.submit(() -> { login(account, "password123", 401); return true; });
            assertThat(entered.await(3, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            confirm(account, code, "newPassword123", 204); release.countDown();
            assertThat(oldLogin.get(5, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            assertThat(db.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, id(account))).isZero();
        } finally { release.countDown(); executor.shutdownNow(); }
    }
    @Test void refreshRechecksRevocationAfterWaitingForTheResetAccountLock() throws Exception {
        var account = linkedAccount(); String code = requestCode(account);
        var entered = new java.util.concurrent.CountDownLatch(1); var release = new java.util.concurrent.CountDownLatch(1);
        doAnswer(invocation -> {
            if (Thread.currentThread().getName().equals("paused-refresh")) {
                entered.countDown(); if (!release.await(10, java.util.concurrent.TimeUnit.SECONDS)) throw new IllegalStateException("Test release timeout");
            }
            // The repository query method is abstract on its Mockito spy; use the actual transactional database lock.
            return Optional.ofNullable(entityManager.find(ru.msrpo.chat.user.ChatUser.class, id(account), jakarta.persistence.LockModeType.PESSIMISTIC_WRITE));
        }).when(users).lockById(eq(id(account)));
        var executor = java.util.concurrent.Executors.newSingleThreadExecutor(task -> new Thread(task, "paused-refresh"));
        try {
            var oldRefresh = executor.submit(() -> mvc.perform(post("/api/v1/auth/refresh").cookie(new Cookie(SessionCookie.NAME, account.path("refreshCookie").asText())))
                .andExpect(status().isUnauthorized()));
            assertThat(entered.await(3, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            confirm(account, code, "newPassword123", 204); release.countDown(); oldRefresh.get(5, java.util.concurrent.TimeUnit.SECONDS);
        } finally { release.countDown(); executor.shutdownNow(); }
    }
    JsonNode account() throws Exception {
        var result = mvc.perform(post("/api/v1/auth/register").contentType("application/json").content(json.writeValueAsString(Map.of("username",
            "tg_" + UUID.randomUUID().toString().replace("-", "").substring(0,20), "displayName", "Recovery test", "password", "password123"))))
            .andExpect(status().isCreated()).andReturn();
        var object = (tools.jackson.databind.node.ObjectNode) json.readTree(result.getResponse().getContentAsString());
        String cookie = result.getResponse().getHeader("Set-Cookie").split(";",2)[0].split("=",2)[1]; object.put("refreshCookie", cookie); return object;
    }
    JsonNode linkedAccount() throws Exception { var account = account(); long chat = CHAT.incrementAndGet(); assertThat(store.bind(link(account),chat,chat,"tester")).isTrue(); return account; }
    String link(JsonNode account) throws Exception {
        var value = json.readTree(mvc.perform(post("/api/v1/users/me/telegram/link").header("Authorization", bearer(account))).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString());
        assertThat(value.path("expiresIn").asLong()).isEqualTo(600); return value.path("url").asText().split("bind_",2)[1];
    }
    String requestCode(JsonNode account) throws Exception {
        request(account); long chat = db.queryForObject("select chat_id from telegram_recovery where user_id=?", Long.class, id(account));
        var sent = ArgumentCaptor.forClass(String.class); verify(bot, timeout(2000)).send(eq(chat), sent.capture());
        var matcher = java.util.regex.Pattern.compile("Код восстановления Minechat: ([0-9]{6})").matcher(sent.getValue());
        assertThat(matcher.find()).isTrue(); return matcher.group(1);
    }
    void request(JsonNode account) throws Exception { mvc.perform(post("/api/v1/auth/password-reset/request").with(http -> { http.setRemoteAddr(id(account).toString()); return http; })
        .contentType("application/json").content(json.writeValueAsString(Map.of("username", account.path("user").path("username").asText())))).andExpect(status().isNoContent()); }
    void confirm(JsonNode account, String code, String password, int status) throws Exception { mvc.perform(post("/api/v1/auth/password-reset/confirm")
        .with(http -> { http.setRemoteAddr(id(account).toString()); return http; }).contentType("application/json").content(json.writeValueAsString(Map.of("username",
            account.path("user").path("username").asText(), "code", code, "password", password)))).andExpect(status().is(status)); }
    void login(JsonNode account, String password, int status) throws Exception { mvc.perform(post("/api/v1/auth/login").contentType("application/json")
        .content(json.writeValueAsString(Map.of("username", account.path("user").path("username").asText(), "password", password)))).andExpect(status().is(status)); }
    static UUID id(JsonNode account) { return UUID.fromString(account.path("user").path("id").asText()); }
    static String bearer(JsonNode account) { return "Bearer " + account.path("accessToken").asText(); }
}
