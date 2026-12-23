package com.km.messenger;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Removes disappearing messages and finished view-once media. */
@Component
public class Cleaner {
    static final Logger log = LoggerFactory.getLogger(Cleaner.class);
    final JdbcTemplate db;
    final Api api;

    Cleaner(JdbcTemplate db, Api api) { this.db = db; this.api = api; }

    @Scheduled(fixedDelay = 5000)
    void run() {
        try {
            long t = System.currentTimeMillis();
            for (var m : db.queryForList("select id, file, once from messages where expires_at>0 and expires_at<=?", t)) {
                api.rm((String) m.get("file"));
                if (Boolean.TRUE.equals(m.get("once")))
                    db.update("update messages set file=null, fname=null, viewed=true, expires_at=0 where id=?", m.get("id"));
                else
                    db.update("delete from messages where id=?", m.get("id"));
            }
            api.sweep();
        } catch (Exception e) { log.warn("Cleanup failed: {}", e.toString()); }
    }
}
