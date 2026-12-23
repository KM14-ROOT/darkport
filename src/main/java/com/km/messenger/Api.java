package com.km.messenger;

import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.SecureRandom;
import java.util.*;

import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api")
public class Api {
    static final Logger log = LoggerFactory.getLogger(Api.class);
    final JdbcTemplate db;
    final ObjectProvider<JavaMailSender> mail;
    final BCryptPasswordEncoder enc = new BCryptPasswordEncoder();
    final SecureRandom rnd = new SecureRandom();
    final Path dir;
    @Value("${spring.mail.username:no-reply@km.local}") String from;

    Api(JdbcTemplate db, ObjectProvider<JavaMailSender> mail, @Value("${app.upload-dir}") String d) throws Exception {
        this.db = db; this.mail = mail;
        dir = Paths.get(d).toAbsolutePath().normalize(); // normalized, otherwise file lookups fail
        Files.createDirectories(dir);
    }

    // ---------- helpers ----------
    static ResponseStatusException err(HttpStatus s, String m) { return new ResponseStatusException(s, m); }
    static String s(Map<String, String> b, String k) { String v = b.get(k); return v == null ? "" : v.trim(); }
    static long now() { return System.currentTimeMillis(); }
    static long id(Map<String, Object> u) { return ((Number) u.get("id")).longValue(); }

    /** Valid token only; also works while the session is locked. */
    Map<String, Object> authRaw(HttpServletRequest r) {
        String h = r.getHeader("Authorization");
        String k = h != null && h.startsWith("Bearer ") ? h.substring(7) : r.getParameter("t");
        if (k == null || k.isEmpty()) throw err(UNAUTHORIZED, "Login required");
        var l = db.queryForList("select * from users where token=?", k);
        if (l.isEmpty()) throw err(UNAUTHORIZED, "Session expired");
        if (Boolean.TRUE.equals(l.get(0).get("suspended"))) throw err(FORBIDDEN, "This account is suspended");
        return l.get(0);
    }

    /** Locked manually, or idle for longer than the user's auto-lock time. */
    boolean isLocked(Map<String, Object> u) {
        if (Boolean.TRUE.equals(u.get("locked"))) return true;
        Number secs = (Number) u.get("lock_secs"), la = (Number) u.get("last_active");
        if (secs != null && secs.intValue() > 0 && la != null && now() - la.longValue() > secs.longValue() * 1000L) {
            db.update("update users set locked=true where id=?", u.get("id"));
            return true;
        }
        return false;
    }

    /** Normal authentication: rejects with 423 while the session is locked. */
    Map<String, Object> auth(HttpServletRequest r) {
        var u = authRaw(r);
        if (isLocked(u)) throw err(LOCKED, "Session locked");
        db.update("update users set last_seen=? where id=?", now(), u.get("id"));
        return u;
    }

    Map<String, Object> view(Map<String, Object> u) {
        var m = new LinkedHashMap<String, Object>();
        for (var k : List.of("id", "username", "avatar", "last_seen")) m.put(k, u.get(k));
        Number ls = (Number) u.get("last_seen");
        m.put("online", ls != null && now() - ls.longValue() < 20000);
        return m;
    }

    Map<String, Object> mine(Map<String, Object> u) {
        var m = view(u);
        m.put("email", u.get("email"));
        m.put("admin", Boolean.TRUE.equals(u.get("is_admin")));
        m.put("lockSecs", u.get("lock_secs"));
        m.put("hasDecoy", u.get("fake_pass") != null);
        m.put("fakePage", u.get("fake_page"));
        m.put("perms", Map.of("media", ok(u, "perm_media"), "delete", ok(u, "perm_delete"), "timer", ok(u, "perm_timer"), "photo", ok(u, "perm_photo")));
        return m;
    }

    void sendOtp(String email, String why) {
        String code = String.format("%06d", rnd.nextInt(1_000_000));
        db.update("update users set otp=?, otp_exp=? where email=?", code, now() + 10 * 60_000, email);
        JavaMailSender m = mail.getIfAvailable();
        if (m == null) { log.warn("MAIL NOT CONFIGURED - {} code for {} is {}", why, email, code); return; }
        try {
            var msg = new SimpleMailMessage();
            msg.setFrom(from); msg.setTo(email);
            msg.setSubject("KM Messenger - " + why + " code");
            msg.setText("Your KM Messenger code is " + code + ". It expires in 10 minutes.");
            m.send(msg);
        } catch (Exception e) {
            log.error("Mail failed", e);
            throw err(BAD_GATEWAY, "Could not send the email. Try again later.");
        }
    }

    Map<String, Object> checkOtp(Map<String, String> b) {
        var l = db.queryForList("select * from users where email=?", s(b, "email").toLowerCase());
        if (l.isEmpty() || !s(b, "code").equals(l.get(0).get("otp"))
                || ((Number) l.get(0).get("otp_exp")).longValue() < now())
            throw err(BAD_REQUEST, "Invalid or expired code");
        return l.get(0);
    }

    String save(MultipartFile f) throws Exception {
        String o = f.getOriginalFilename();
        String ext = o != null && o.lastIndexOf('.') >= 0 ? o.substring(o.lastIndexOf('.')).replaceAll("[^A-Za-z0-9.]", "") : "";
        if (ext.length() > 12) ext = "";
        String n = UUID.randomUUID() + ext;
        f.transferTo(dir.resolve(n));
        return n;
    }

    void rm(String n) {
        if (n != null) try { Files.deleteIfExists(dir.resolve(n)); } catch (Exception ignored) { }
    }

    // ---------- auth ----------
    @PostMapping("/auth/signup")
    Map<String, Object> signup(@RequestBody Map<String, String> b) {
        String email = s(b, "email").toLowerCase(), un = s(b, "username").toLowerCase(), pw = b.getOrDefault("password", "");
        if (!email.matches("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")) throw err(BAD_REQUEST, "Enter a valid email");
        if (!un.matches("[a-z0-9_]{3,30}")) throw err(BAD_REQUEST, "User ID must be 3-30 letters, numbers or _");
        if (pw.length() < 8) throw err(BAD_REQUEST, "Password must be at least 8 characters");
        if (un.equals("admin") || un.equals("siteadmin")) throw err(CONFLICT, "Email or user ID is already taken");
        db.update("delete from users where verified=false and (email=? or username=?)", email, un);
        if (db.queryForObject("select count(*) from users where email=? or username=?", Integer.class, email, un) > 0)
            throw err(CONFLICT, "Email or user ID is already taken");
        db.update("insert into users(email,username,pass) values(?,?,?)", email, un, enc.encode(pw));
        sendOtp(email, "verification");
        return Map.of("ok", true);
    }

    @PostMapping("/auth/resend")
    Map<String, Object> resend(@RequestBody Map<String, String> b) {
        String e = s(b, "email").toLowerCase();
        if (db.queryForObject("select count(*) from users where email=? and verified=false", Integer.class, e) > 0) sendOtp(e, "verification");
        return Map.of("ok", true);
    }

    @PostMapping("/auth/verify")
    Map<String, Object> verify(@RequestBody Map<String, String> b) {
        var u = checkOtp(b);
        db.update("update users set verified=true, otp=null where id=?", u.get("id"));
        return Map.of("ok", true);
    }

    @PostMapping("/auth/login")
    Map<String, Object> login(@RequestBody Map<String, String> b) {
        String x = s(b, "login").toLowerCase();
        var l = db.queryForList("select * from users where email=? or username=?", x, x);
        if (l.isEmpty()) throw err(UNAUTHORIZED, "Wrong user ID/email or password");
        var u = l.get(0);
        String pw = b.getOrDefault("password", "");
        if (!enc.matches(pw, (String) u.get("pass"))) {
            String fp = (String) u.get("fake_pass");
            if (fp != null && enc.matches(pw, fp)) return Map.of("decoy", true, "page", String.valueOf(u.get("fake_page"))); // decoy password: no session
            throw err(UNAUTHORIZED, "Wrong user ID/email or password");
        }
        if (!Boolean.TRUE.equals(u.get("verified"))) throw err(FORBIDDEN, "Email not verified yet");
        if (Boolean.TRUE.equals(u.get("suspended"))) throw err(FORBIDDEN, "This account is suspended");
        String t = UUID.randomUUID().toString().replace("-", "") + Long.toHexString(rnd.nextLong());
        db.update("update users set token=?, last_active=?, locked=false where id=?", t.substring(0, 48), now(), u.get("id"));
        return Map.of("token", t.substring(0, 48), "user", mine(u));
    }

    @PostMapping("/auth/logout")
    Map<String, Object> logout(HttpServletRequest r) {
        db.update("update users set token=null where id=?", id(authRaw(r)));
        return Map.of("ok", true);
    }

    @PostMapping("/auth/forgot")
    Map<String, Object> forgot(@RequestBody Map<String, String> b) {
        String e = s(b, "email").toLowerCase();
        if (db.queryForObject("select count(*) from users where email=? and verified=true", Integer.class, e) > 0) sendOtp(e, "password reset");
        return Map.of("ok", true); // same answer whether or not the account exists
    }

    @PostMapping("/auth/reset")
    Map<String, Object> reset(@RequestBody Map<String, String> b) {
        var u = checkOtp(b);
        String pw = b.getOrDefault("password", "");
        if (pw.length() < 8) throw err(BAD_REQUEST, "Password must be at least 8 characters");
        db.update("update users set pass=?, otp=null, token=null where id=?", enc.encode(pw), u.get("id"));
        return Map.of("ok", true);
    }

    // ---------- session lock and decoy password ----------
    final java.util.concurrent.ConcurrentHashMap<Long, long[]> fails = new java.util.concurrent.ConcurrentHashMap<>();

    @PostMapping("/auth/activity")
    Map<String, Object> activity(HttpServletRequest r) {
        db.update("update users set last_active=? where id=?", now(), id(auth(r)));
        return Map.of("ok", true);
    }

    @PostMapping("/auth/lock")
    Map<String, Object> lockNow(HttpServletRequest r) {
        db.update("update users set locked=true where id=?", id(authRaw(r)));
        return Map.of("ok", true);
    }

    /** Real password reopens the app. The decoy password keeps the session locked and tells the browser to show a fake error page. */
    @PostMapping("/auth/unlock")
    Map<String, Object> unlock(HttpServletRequest r, @RequestBody Map<String, String> b) {
        var u = authRaw(r);
        long uid = id(u);
        long[] f = fails.computeIfAbsent(uid, k -> new long[2]);
        if (now() - f[1] > 60_000) { f[0] = 0; f[1] = now(); }
        if (f[0] >= 5) throw err(TOO_MANY_REQUESTS, "Too many attempts. Wait a minute and try again.");
        String pw = b.getOrDefault("password", "");
        if (enc.matches(pw, (String) u.get("pass"))) {
            f[0] = 0;
            db.update("update users set locked=false, last_active=?, last_seen=? where id=?", now(), now(), uid);
            return Map.of("ok", true, "mode", "real");
        }
        String fp = (String) u.get("fake_pass");
        if (fp != null && enc.matches(pw, fp)) return Map.of("ok", true, "mode", "decoy", "page", String.valueOf(u.get("fake_page")));
        f[0]++;
        throw err(UNAUTHORIZED, "Wrong password");
    }

    @PostMapping("/me/lock-timeout")
    Map<String, Object> lockTimeout(HttpServletRequest r, @RequestBody Map<String, Object> b) {
        var u = auth(r);
        int s = ((Number) b.get("secs")).intValue();
        if (!List.of(0, 30, 60, 300, 900).contains(s)) throw err(BAD_REQUEST, "Invalid time");
        db.update("update users set lock_secs=? where id=?", s, id(u));
        return Map.of("ok", true);
    }

    @PostMapping("/me/decoy")
    Map<String, Object> decoy(HttpServletRequest r, @RequestBody Map<String, String> b) {
        var u = auth(r);
        if (!enc.matches(b.getOrDefault("current", ""), (String) u.get("pass"))) throw err(FORBIDDEN, "Your current password is wrong");
        if ("true".equals(b.get("remove"))) {
            db.update("update users set fake_pass=null where id=?", id(u));
            return Map.of("ok", true);
        }
        String d = b.getOrDefault("decoy", ""), pg = b.getOrDefault("page", "504");
        if (d.length() < 6) throw err(BAD_REQUEST, "Decoy password must be at least 6 characters");
        if (enc.matches(d, (String) u.get("pass"))) throw err(BAD_REQUEST, "Decoy password must be different from your real password");
        if (!List.of("404", "502", "504").contains(pg)) throw err(BAD_REQUEST, "Invalid error page");
        db.update("update users set fake_pass=?, fake_page=? where id=?", enc.encode(d), pg, id(u));
        return Map.of("ok", true);
    }

    // ---------- profile & users ----------
    @GetMapping("/me")
    Map<String, Object> me(HttpServletRequest r) {
        var u = authRaw(r);
        var m = mine(u);
        m.put("locked", isLocked(u));
        return m;
    }

    @PostMapping("/me/avatar")
    Map<String, Object> setAvatar(HttpServletRequest r, @RequestParam MultipartFile file) throws Exception {
        var u = auth(r);
        need(u, "perm_photo", "Changing the profile photo");
        String ct = file.getContentType();
        if (ct == null || !ct.startsWith("image/")) throw err(BAD_REQUEST, "Choose an image file");
        rm((String) u.get("avatar"));
        String n = save(file);
        db.update("update users set avatar=? where id=?", n, id(u));
        return Map.of("avatar", n);
    }

    @DeleteMapping("/me/avatar")
    Map<String, Object> delAvatar(HttpServletRequest r) {
        var u = auth(r);
        need(u, "perm_photo", "Changing the profile photo");
        rm((String) u.get("avatar"));
        db.update("update users set avatar=null where id=?", id(u));
        return Map.of("ok", true);
    }

    @GetMapping("/users")
    List<Map<String, Object>> users(HttpServletRequest r, @RequestParam(defaultValue = "") String q) {
        long me = id(auth(r));
        String k = q.trim().toLowerCase().replaceAll("[%_\\\\]", "");
        if (k.isEmpty()) return List.of();
        var out = new ArrayList<Map<String, Object>>();
        for (var u : db.queryForList("select u.*, (select count(*) from messages m where (m.sender=? and m.receiver=u.id and not m.del_s) or (m.sender=u.id and m.receiver=? and not m.del_r)) total"
                + " from users u where u.verified=true and not u.is_admin and u.id<>? and u.username like ? order by u.username limit 20", me, me, me, "%" + k + "%")) {
            var v = view(u);
            v.put("total", u.get("total"));
            out.add(v);
        }
        return out;
    }

    // ---------- chats ----------
    // ---------- permissions / cleanup helpers ----------
    static boolean ok(Map<String, Object> u, String k) { return !Boolean.FALSE.equals(u.get(k)); }

    void need(Map<String, Object> u, String k, String what) {
        if (!ok(u, k)) throw err(FORBIDDEN, what + " is disabled for your account by an administrator");
    }

    /** Removes messages that both people have deleted for themselves. */
    void sweep() {
        for (var f : db.queryForList("select id, file from messages where del_s=true and del_r=true")) {
            rm((String) f.get("file"));
            db.update("delete from messages where id=?", f.get("id"));
        }
    }

    int ttlOf(long a, long b) {
        var l = db.queryForList("select ttl from chat_settings where a=? and b=?", Math.min(a, b), Math.max(a, b));
        return l.isEmpty() ? 0 : ((Number) l.get(0).get("ttl")).intValue();
    }

    // ---------- chats ----------
    @GetMapping("/chats")
    List<Map<String, Object>> chats(HttpServletRequest r) {
        long me = id(auth(r));
        var rows = db.queryForList("select * from (select u.id, u.username, u.avatar, u.last_seen,"
                + " (select count(*) from messages m where m.sender=u.id and m.receiver=? and m.read_at=0 and not m.deleted and not m.del_r) unread,"
                + " (select count(*) from messages m where (m.sender=u.id and m.receiver=? and not m.del_r) or (m.sender=? and m.receiver=u.id and not m.del_s)) total,"
                + " (select max(m.id) from messages m where (m.sender=u.id and m.receiver=? and not m.del_r) or (m.sender=? and m.receiver=u.id and not m.del_s)) last_id"
                + " from users u where u.id<>? and not u.is_admin) x where total>0 order by last_id desc", me, me, me, me, me, me);
        for (var c : rows) {
            var l = db.queryForList("select sender, body, fname, mime, deleted, once, created from messages where id=?", c.get("last_id"));
            c.put("last", l.isEmpty() ? null : l.get(0));
            c.put("online", now() - ((Number) c.get("last_seen")).longValue() < 20000);
        }
        return rows;
    }

    @PostMapping("/chats/{peer}/ttl")
    Map<String, Object> setTtl(HttpServletRequest r, @PathVariable long peer, @RequestBody Map<String, Object> b) {
        var u = auth(r); long me = id(u);
        need(u, "perm_timer", "Disappearing messages");
        int ttl = ((Number) b.get("ttl")).intValue();
        if (!List.of(0, -1, 10, 60, 120, 180, 300, 600, 1800, 3600).contains(ttl)) throw err(BAD_REQUEST, "Invalid timer");
        long a = Math.min(me, peer), c = Math.max(me, peer);
        if (db.update("update chat_settings set ttl=? where a=? and b=?", ttl, a, c) == 0)
            db.update("insert into chat_settings(a,b,ttl) values(?,?,?)", a, c, ttl);
        return Map.of("ttl", ttl);
    }

    /** Called when someone leaves a chat: "once viewed" text messages they have read disappear. */
    @PostMapping("/chats/{peer}/left")
    Map<String, Object> left(HttpServletRequest r, @PathVariable long peer) {
        long me = id(auth(r));
        db.update("update messages set expires_at=? where sender=? and receiver=? and ttl=-1 and not once and read_at>0", now(), peer, me);
        return Map.of("ok", true);
    }

    /** Delete the whole chat for me only. */
    @PostMapping("/chats/{peer}/clear")
    Map<String, Object> clear(HttpServletRequest r, @PathVariable long peer) {
        var u = auth(r); long me = id(u);
        need(u, "perm_delete", "Deleting chats");
        db.update("update messages set del_s=true where sender=? and receiver=?", me, peer);
        db.update("update messages set del_r=true where sender=? and receiver=?", peer, me);
        sweep();
        return Map.of("ok", true);
    }

    // ---------- messages ----------
    @GetMapping("/messages/{peer}")
    Map<String, Object> messages(HttpServletRequest r, @PathVariable long peer) {
        var u = auth(r); long me = id(u);
        var p = db.queryForList("select * from users where id=?", peer);
        if (p.isEmpty()) throw err(NOT_FOUND, "User not found");
        long t = now();
        db.update("update messages set read_at=? where sender=? and receiver=? and read_at=0 and not del_r", t, peer, me);
        db.update("update messages set expires_at=read_at+ttl*1000 where sender=? and receiver=? and ttl>0 and not once and expires_at=0 and read_at>0", peer, me);
        db.update("update messages set expires_at=read_at+300000 where sender=? and receiver=? and ttl=-1 and not once and expires_at=0 and read_at>0", peer, me);
        var list = db.queryForList("select * from (select * from messages where (sender=? and receiver=? and not del_s) or (sender=? and receiver=? and not del_r)"
                + " order by id desc limit 500) x order by id", me, peer, peer, me);
        var out = new LinkedHashMap<String, Object>();
        out.put("peer", view(p.get(0)));
        out.put("now", t);
        out.put("ttl", ttlOf(me, peer));
        out.put("perms", mine(u).get("perms"));
        out.put("messages", list);
        return out;
    }

    @PostMapping("/messages/{peer}")
    Map<String, Object> send(HttpServletRequest r, @PathVariable long peer,
                             @RequestParam(required = false) String text,
                             @RequestParam(required = false) Long replyTo,
                             @RequestParam(required = false) Boolean once,
                             @RequestParam(required = false) MultipartFile file) throws Exception {
        var u = auth(r); long me = id(u);
        if (db.queryForObject("select count(*) from users where id=?", Integer.class, peer) == 0) throw err(NOT_FOUND, "User not found");
        boolean f = file != null && !file.isEmpty();
        if (f) need(u, "perm_media", "Sending media");
        String body = text == null ? "" : text.trim();
        if (!f && body.isEmpty()) throw err(BAD_REQUEST, "Empty message");
        if (body.length() > 4000) body = body.substring(0, 4000);
        String mime = f ? file.getContentType() : null;
        boolean viewOnce = f && Boolean.TRUE.equals(once) && mime != null && (mime.startsWith("image/") || mime.startsWith("video/"));
        int ttl = ttlOf(me, peer);
        String n = f ? save(file) : null;
        String fn = f && file.getOriginalFilename() != null ? file.getOriginalFilename() : null;
        if (fn != null && fn.length() > 300) fn = fn.substring(fn.length() - 300);
        db.update("insert into messages(sender,receiver,body,file,fname,mime,reply_to,created,ttl,once) values(?,?,?,?,?,?,?,?,?,?)",
                me, peer, body.isEmpty() ? null : body, n, fn, mime, replyTo, now(), ttl, viewOnce);
        return Map.of("ok", true);
    }

    /** Delete for everyone (own messages only). */
    @DeleteMapping("/messages/{id}")
    Map<String, Object> delete(HttpServletRequest r, @PathVariable long id) {
        var u = auth(r); long me = id(u);
        need(u, "perm_delete", "Deleting messages");
        var l = db.queryForList("select * from messages where id=? and sender=?", id, me);
        if (l.isEmpty()) throw err(NOT_FOUND, "You can only delete your own messages for everyone");
        rm((String) l.get(0).get("file"));
        db.update("update messages set deleted=true, body=null, file=null, fname=null, mime=null, pinned=false, reaction=null where id=?", id);
        return Map.of("ok", true);
    }

    /** Delete for me only. */
    @PostMapping("/messages/{id}/hide")
    Map<String, Object> hide(HttpServletRequest r, @PathVariable long id) {
        var u = auth(r); long me = id(u);
        need(u, "perm_delete", "Deleting messages");
        db.update("update messages set del_s=true where id=? and sender=?", id, me);
        db.update("update messages set del_r=true where id=? and receiver=?", id, me);
        sweep();
        return Map.of("ok", true);
    }

    // ---------- view-once media ----------
    @PostMapping("/messages/{id}/open")
    Map<String, Object> openOnce(HttpServletRequest r, @PathVariable long id) {
        long me = id(auth(r));
        if (db.update("update messages set viewed=true, expires_at=? where id=? and receiver=? and once=true and viewed=false and file is not null",
                now() + 10 * 60_000, id, me) == 0)
            throw err(NOT_FOUND, "This media is no longer available");
        return Map.of("ok", true);
    }

    @PostMapping("/messages/{id}/consume")
    Map<String, Object> consume(HttpServletRequest r, @PathVariable long id) {
        long me = id(auth(r));
        var l = db.queryForList("select file from messages where id=? and receiver=? and once=true", id, me);
        if (!l.isEmpty()) {
            rm((String) l.get(0).get("file"));
            db.update("update messages set file=null, fname=null, viewed=true, expires_at=0 where id=?", id);
        }
        return Map.of("ok", true);
    }

    @PostMapping("/messages/{id}/pin")
    Map<String, Object> pin(HttpServletRequest r, @PathVariable long id) {
        long me = id(auth(r));
        db.update("update messages set pinned=not pinned where id=? and not deleted and (sender=? or receiver=?)", id, me, me);
        return Map.of("ok", true);
    }

    @PostMapping("/messages/{id}/react")
    Map<String, Object> react(HttpServletRequest r, @PathVariable long id, @RequestBody Map<String, String> b) {
        long me = id(auth(r));
        String e = s(b, "emoji");
        if (e.length() > 8) throw err(BAD_REQUEST, "Invalid reaction");
        var l = db.queryForList("select reaction from messages where id=? and not deleted and (sender=? or receiver=?)", id, me, me);
        if (l.isEmpty()) throw err(NOT_FOUND, "Message not found");
        boolean same = e.equals(l.get(0).get("reaction"));
        db.update("update messages set reaction=? where id=?", same || e.isEmpty() ? null : e, id);
        return Map.of("ok", true);
    }

    // ---------- files (images, video, audio, documents, avatars) ----------
    @GetMapping("/files/{name:.+}")
    ResponseEntity<Resource> file(HttpServletRequest r, @PathVariable String name,
                                  @RequestParam(required = false) String dl) {
        var u = auth(r);
        var mm = db.queryForList("select receiver, viewed from messages where file=? and once=true", name);
        if (!mm.isEmpty() && (dl != null || id(u) != ((Number) mm.get(0).get("receiver")).longValue() || !Boolean.TRUE.equals(mm.get(0).get("viewed"))))
            throw err(FORBIDDEN, "View-once media can only be opened once by the recipient");
        Path p = dir.resolve(name).normalize();
        if (!p.startsWith(dir) || !Files.exists(p)) throw err(NOT_FOUND, "File not found");
        Resource res = new FileSystemResource(p);
        var b = ResponseEntity.ok().contentType(MediaTypeFactory.getMediaType(res).orElse(MediaType.APPLICATION_OCTET_STREAM));
        if (dl != null) {
            var l = db.queryForList("select fname from messages where file=?", name);
            String fn = l.isEmpty() || l.get(0).get("fname") == null ? name : (String) l.get(0).get("fname");
            b.header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(fn, StandardCharsets.UTF_8).build().toString());
        }
        return b.body(res); // Spring serves HTTP Range requests, so video seeking works
    }
}
