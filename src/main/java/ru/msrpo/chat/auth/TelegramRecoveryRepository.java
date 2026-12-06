package ru.msrpo.chat.auth;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.*;
import java.util.*;

public interface TelegramRecoveryRepository extends JpaRepository<TelegramRecovery, UUID> {
    @Query("select r.userId from TelegramRecovery r where r.linkHash = :hash")
    Optional<UUID> findUserIdByLinkHash(String hash);
    boolean existsByTelegramId(Long id);
}
