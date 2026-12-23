package com.km.messenger;

import jakarta.annotation.PostConstruct;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.time.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.*;

import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/admin")
public class Admin {
    static final Logger log = LoggerFactory.getLogger(Admin.class);
    final JdbcTemplate db;
    final Api api;
    final ObjectMapper om;
    @Value("${app.admin-email:}") String adminEmail;
    @Value("${app.admin-password:}") String adminPass;

    Admin(JdbcTemplate db, Api api, ObjectMapper om) { this.db = db; this.api = api; this.om = om; }

    @PostConstruct
    void init() {
        String e = adminEmail.trim().toLowerCase();
        if (e.isEmpty() || adminPass.length() < 8) {
            log.warn("Admin dashboard disabled: set ADMIN_EMAIL and ADMIN_PASSWORD (8+ characters) to enable it");
            return;
        }
        db.update("delete from users where is_admin=true and email<>?", e);
        String h = api.enc.encode(adminPass);
        if (db.queryForObject("select count(*) from users where email=?", Integer.class, e) > 0)
            db.update("update users set pass=?, is_admin=true, verified=true, suspended=false, lock_secs=0, locked=false where email=?", h, e);
        else
            db.update("insert into users(email,username,pass,verified,is_admin,lock_secs) values(?,?,?,true,true,0)", e, "siteadmin", h);
        log.info("Admin account ready: {} (open /admin.html)", e);
    }

    void guard(HttpServletRequest r) {
        if (!Boolean.TRUE.equals(api.auth(r).get("is_admin"))) throw Api.err(FORBIDDEN, "Admins only");
    }

    @GetMapping("/stats")
    Map<String, Object> stats(HttpServletRequest r) {
        guard(r);
        long now = System.currentTimeMillis(), size = 0;
        try (var st = Files.list(api.dir)) { for (Path p : (Iterable<Path>) st::iterator) size += Files.size(p); } catch (Exception ignored) { }
        var m = new LinkedHashMap<String, Object>();
        m.put("users", db.queryForObject("select count(*) from users where not is_admin", Long.class));
        m.put("verified", db.queryForObject("select count(*) from users where not is_admin and verified=true", Long.class));
        m.put("suspended", db.queryForObject("select count(*) from users where suspended=true", Long.class));
        m.put("online", db.queryForObject("select count(*) from users where not is_admin and last_seen>?", Long.class, now - 30_000));
        m.put("messages", db.queryForObject("select count(*) from messages where not deleted", Long.class));
        m.put("files", db.queryForObject("select count(*) from messages where file is not null", Long.class));
        m.put("storage", size);
        return m;
    }

    @GetMapping("/users")
    Map<String, Object> users(HttpServletRequest r, @RequestParam(defaultValue = "") String q) {
        guard(r);
        String k = "%" + q.trim().toLowerCase().replaceAll("[%_\\\\]", "") + "%";
        var rows = db.queryForList("select u.id,u.username,u.email,u.verified,u.suspended,u.last_seen,u.avatar,u.perm_media,u.perm_delete,u.perm_timer,u.perm_photo,"
                + " (select count(*) from messages m where m.sender=u.id and not m.deleted) sent,"
                + " (select count(*) from messages m where m.receiver=u.id and not m.deleted) received,"
                + " (select count(*) from messages m where m.sender=u.id and m.file is not null) files"
                + " from users u where not u.is_admin and (u.username like ? or u.email like ?) order by u.id desc limit 200", k, k);
        return Map.of("now", System.currentTimeMillis(), "users", rows);
    }

    @PostMapping("/users/{id}/suspend")
    Map<String, Object> suspend(HttpServletRequest r, @PathVariable long id) {
        guard(r);
        audit(r, "SUSPEND_TOGGLE", "user id " + id);
        db.update("update users set suspended=not suspended, token=null where id=? and not is_admin", id); // also signs them out
        return Map.of("ok", true);
    }

    @PostMapping("/users/{id}/remove-avatar")
    Map<String, Object> removeAvatar(HttpServletRequest r, @PathVariable long id) {
        guard(r);
        audit(r, "REMOVE_AVATAR", "user id " + id);
        for (var u : db.queryForList("select avatar from users where id=? and not is_admin", id)) api.rm((String) u.get("avatar"));
        db.update("update users set avatar=null where id=? and not is_admin", id);
        return Map.of("ok", true);
    }

    @DeleteMapping("/users/{id}")
    Map<String, Object> deleteUser(HttpServletRequest r, @PathVariable long id) {
        guard(r);
        audit(r, "DELETE_USER", "user id " + id);
        var u = db.queryForList("select avatar from users where id=? and not is_admin", id);
        if (u.isEmpty()) throw Api.err(NOT_FOUND, "User not found");
        api.rm((String) u.get(0).get("avatar"));
        for (var f : db.queryForList("select file from messages where (sender=? or receiver=?) and file is not null", id, id)) api.rm((String) f.get("file"));
        db.update("delete from messages where sender=? or receiver=?", id, id);
        db.update("delete from chat_settings where a=? or b=?", id, id);
        db.update("delete from users where id=?", id);
        return Map.of("ok", true);
    }

    /** Metadata only: who sent which file, type, size. Admins do not read message text. */
    @GetMapping("/files")
    List<Map<String, Object>> files(HttpServletRequest r) {
        guard(r);
        var rows = db.queryForList("select m.id, m.fname, m.mime, m.file, m.created, s.username sender, rc.username receiver"
                + " from messages m join users s on s.id=m.sender join users rc on rc.id=m.receiver"
                + " where m.file is not null and not m.deleted order by m.id desc limit 100");
        for (var x : rows) {
            long sz = 0;
            try { sz = Files.size(api.dir.resolve((String) x.get("file"))); } catch (Exception ignored) { }
            x.put("size", sz);
            x.remove("file");
        }
        return rows;
    }

    @DeleteMapping("/messages/{id}")
    Map<String, Object> deleteMessage(HttpServletRequest r, @PathVariable long id) {
        guard(r);
        audit(r, "DELETE_MESSAGE", "message id " + id);
        var l = db.queryForList("select file from messages where id=?", id);
        if (l.isEmpty()) throw Api.err(NOT_FOUND, "Message not found");
        api.rm((String) l.get(0).get("file"));
        db.update("update messages set deleted=true, body=null, file=null, fname=null, mime=null, pinned=false, reaction=null where id=?", id);
        return Map.of("ok", true);
    }

    // ---------- conversation monitoring, export, audit log ----------
    void audit(HttpServletRequest r, String action, String detail) {
        String who = (String) api.auth(r).get("email");
        db.update("insert into audit_log(admin,action,detail,created) values(?,?,?,?)",
                who, action, detail.length() > 500 ? detail.substring(0, 500) : detail, System.currentTimeMillis());
        log.info("AUDIT {} {} {}", who, action, detail);
    }

    @GetMapping("/conversations")
    List<Map<String, Object>> conversations(HttpServletRequest r, @RequestParam(defaultValue = "") String q) {
        guard(r);
        String k = "%" + q.trim().toLowerCase().replaceAll("[%_\\\\]", "") + "%";
        return db.queryForList("select x.a, x.b, ua.username user_a, ub.username user_b, x.total, x.last_at from"
                + " (select least(sender,receiver) a, greatest(sender,receiver) b, count(*) total, max(created) last_at"
                + "  from messages group by least(sender,receiver), greatest(sender,receiver)) x"
                + " join users ua on ua.id=x.a join users ub on ub.id=x.b"
                + " where ua.username like ? or ub.username like ? order by x.last_at desc limit 200", k, k);
    }

    @GetMapping("/conversations/{a}/{b}")
    Map<String, Object> thread(HttpServletRequest r, @PathVariable long a, @PathVariable long b) {
        guard(r);
        var ua = db.queryForList("select id, username from users where id=?", a);
        var ub = db.queryForList("select id, username from users where id=?", b);
        if (ua.isEmpty() || ub.isEmpty()) throw Api.err(NOT_FOUND, "User not found");
        audit(r, "VIEW_CONVERSATION", ua.get(0).get("username") + " <-> " + ub.get(0).get("username"));
        var rows = db.queryForList("select * from messages where (sender=? and receiver=?) or (sender=? and receiver=?) order by id limit 5000", a, b, b, a);
        return Map.of("a", ua.get(0), "b", ub.get(0), "messages", rows);
    }

    Long idOf(String name) {
        if (name == null || name.isBlank()) return null;
        var l = db.queryForList("select id from users where username=? and not is_admin", name.trim().toLowerCase());
        if (l.isEmpty()) throw Api.err(NOT_FOUND, "User not found: " + name);
        return ((Number) l.get(0).get("id")).longValue();
    }

    static long day(String s, int plus) {
        try { return LocalDate.parse(s.trim()).plusDays(plus).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli(); }
        catch (Exception e) { throw Api.err(BAD_REQUEST, "Dates must look like 2026-12-31"); }
    }

    static String cell(Object o) {
        if (o == null) return "";
        String s = String.valueOf(o);
        if (!s.isEmpty() && "=+-@\t\r".indexOf(s.charAt(0)) >= 0) s = "'" + s; // stop spreadsheet formula injection
        return "\"" + s.replace("\"", "\"\"") + "\"";
    }

    @GetMapping("/export")
    ResponseEntity<byte[]> export(HttpServletRequest r, @RequestParam(defaultValue = "csv") String format,
                                  @RequestParam(required = false) String user, @RequestParam(name = "with", required = false) String with,
                                  @RequestParam(required = false) String from, @RequestParam(required = false) String to) throws Exception {
        guard(r);
        Long uid = idOf(user), wid = idOf(with);
        if (uid == null) { uid = wid; wid = null; }
        var sql = new StringBuilder("select m.id, m.created, s.username sender, rc.username receiver, m.body message, m.fname file_name,"
                + " m.mime, m.reply_to, m.pinned, m.reaction, m.read_at, m.deleted, m.ttl, m.once from messages m"
                + " join users s on s.id=m.sender join users rc on rc.id=m.receiver where 1=1");
        var p = new ArrayList<Object>();
        if (uid != null && wid != null) { sql.append(" and ((m.sender=? and m.receiver=?) or (m.sender=? and m.receiver=?))"); p.addAll(List.of(uid, wid, wid, uid)); }
        else if (uid != null) { sql.append(" and (m.sender=? or m.receiver=?)"); p.add(uid); p.add(uid); }
        if (from != null && !from.isBlank()) { sql.append(" and m.created>=?"); p.add(day(from, 0)); }
        if (to != null && !to.isBlank()) { sql.append(" and m.created<?"); p.add(day(to, 1)); }
        sql.append(" order by m.id limit 100000");
        var rows = db.queryForList(sql.toString(), p.toArray());
        for (var x : rows) x.put("time", Instant.ofEpochMilli(((Number) x.get("created")).longValue()).toString());
        boolean json = "json".equalsIgnoreCase(format);
        audit(r, "EXPORT", (json ? "json" : "csv") + " user=" + user + " with=" + with + " from=" + from + " to=" + to + " rows=" + rows.size());
        byte[] out;
        if (json) out = om.writerWithDefaultPrettyPrinter().writeValueAsBytes(rows);
        else {
            String[] cols = {"id", "time", "sender", "receiver", "message", "file_name", "mime", "reply_to", "pinned", "reaction", "read_at", "deleted", "ttl", "once"};
            var sb = new StringBuilder("\uFEFF").append(String.join(",", cols)).append("\r\n");
            for (var x : rows) {
                for (int i = 0; i < cols.length; i++) { if (i > 0) sb.append(','); sb.append(cell(x.get(cols[i]))); }
                sb.append("\r\n");
            }
            out = sb.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        }
        String name = "km-export-" + LocalDate.now() + (json ? ".json" : ".csv");
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(name).build().toString())
                .contentType(json ? MediaType.APPLICATION_JSON : MediaType.parseMediaType("text/csv; charset=UTF-8"))
                .body(out);
    }

    @GetMapping("/audit")
    List<Map<String, Object>> auditLog(HttpServletRequest r) {
        guard(r);
        return db.queryForList("select * from audit_log order by id desc limit 200");
    }

    /** Per-user switches: media (attach + voice), delete (messages + chats), timer (disappearing), photo (profile picture). */
    @PostMapping("/users/{id}/perm")
    Map<String, Object> perm(HttpServletRequest r, @PathVariable long id, @RequestBody Map<String, Object> b) {
        guard(r);
        String k = String.valueOf(b.get("key"));
        if (!List.of("media", "delete", "timer", "photo").contains(k)) throw Api.err(BAD_REQUEST, "Unknown permission");
        boolean v = Boolean.TRUE.equals(b.get("value"));
        audit(r, "PERMISSION", "user id " + id + " " + k + "=" + (v ? "allowed" : "blocked"));
        db.update("update users set perm_" + k + "=? where id=? and not is_admin", v, id);
        return Map.of("ok", true);
    }
}
