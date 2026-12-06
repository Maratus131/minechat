package ru.msrpo.chat;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
class SchemaUpgradeIT {
    @Container static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:17-alpine");

    @Test void upgradesExistingVersionNineAndPreservesAccountsConversationsMessagesAndSessions() {
        Flyway.configure().dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()).target("9").load().migrate();
        var db = new JdbcTemplate(new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        UUID user = UUID.randomUUID(), peer = UUID.randomUUID(), conversation = UUID.randomUUID();
        for (UUID id : new UUID[]{user, peer}) db.update("insert into chat_users(id, username, display_name, password_hash, auth_version) values(?,?,?,?,?)",
            id, id.toString().replace("-", "").substring(0,20), "Existing account", "existing-hash", 7);
        db.update("insert into conversations(id, first_user_id, second_user_id, last_activity_at) values(?,?,?,current_timestamp)", conversation, user, peer);
        db.update("insert into messages(id, conversation_id, sender_id, text, created_at) values(12345,?,?,?,current_timestamp)", conversation, user, "Existing message");
        db.update("insert into auth_sessions(id,user_id,token_hash,kind,expires_at) values(?,?,?,'WEB',current_timestamp + interval '1 day')", UUID.randomUUID(), user, "a".repeat(64));
        db.update("insert into telegram_recovery(user_id,telegram_id,chat_id,username) values(?,123456,123456,'old_binding')", user);
        assertThat(db.queryForObject("select count(*) from telegram_recovery", Integer.class)).isEqualTo(1);

        var result = Flyway.configure().dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()).target("10").load().migrate();
        assertThat(result.migrationsExecuted).isEqualTo(1);
        assertThat(db.queryForObject("select to_regclass('public.telegram_recovery')", String.class)).isNull();
        assertThat(db.queryForObject("select count(*) from chat_users", Integer.class)).isEqualTo(2);
        assertThat(db.queryForObject("select count(*) from conversations", Integer.class)).isEqualTo(1);
        assertThat(db.queryForObject("select text from messages where id=12345", String.class)).isEqualTo("Existing message");
        assertThat(db.queryForObject("select count(*) from auth_sessions", Integer.class)).isEqualTo(1);
        assertThat(db.queryForObject("select auth_version from chat_users where id=?", Integer.class, user)).isEqualTo(7);
        Flyway.configure().dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()).target("11").load().migrate();
        assertThat(db.queryForObject("select revision from messages where id=12345", Long.class)).isZero();
        assertThat(db.queryForObject("select pinned_at from messages where id=12345", java.sql.Timestamp.class)).isNull();
        assertThat(db.queryForObject("select reply_to_id from messages where id=12345", Long.class)).isNull();
        assertThat(db.queryForObject("select first_read_message_id + second_read_message_id from conversations where id=?", Long.class, conversation)).isZero();
    }
}
