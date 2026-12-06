package ru.msrpo.chat.auth;

import org.springframework.data.jpa.repository.JpaRepository;
import java.time.Instant;
import java.util.*;

public interface PersistentSessionRepository extends JpaRepository<PersistentSession, UUID> {
    @org.springframework.data.jpa.repository.Query("select s.userId from PersistentSession s where s.tokenHash = :hash and s.kind = :kind and s.expiresAt > :now")
    Optional<UUID> candidateUser(String hash, PersistentSession.Kind kind, Instant now);
    Optional<PersistentSession> findByTokenHashAndKindAndExpiresAtAfter(String hash, PersistentSession.Kind kind, Instant now);
    void deleteByTokenHashAndKind(String hash, PersistentSession.Kind kind);
    void deleteByExpiresAtBefore(Instant now);
    void deleteByUserId(UUID userId);
}
