package ru.msrpo.chat.auth;

import org.springframework.data.jpa.repository.*;
import java.util.*;

public interface TelegramRecoveryRepository extends JpaRepository<TelegramRecovery, UUID> {
    @Query("select r.userId from TelegramRecovery r where r.linkHash = :hash")
    Optional<UUID> findUserIdByLinkHash(String hash);
    @Query("select r.userId from TelegramRecovery r where r.telegramId = :telegramId")
    Optional<UUID> findUserIdByTelegramId(Long telegramId);
    boolean existsByTelegramId(Long id);
}
