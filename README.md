# KM Messenger

Private, secure & Fast. Spring Boot 3 (Java 17) backend + Telegram-style web UI (white / sky blue).

## Features
- Sign up with email verification (6-digit code) + your own user ID and password, login, forgot/reset password
- Telegram-style chat: bubbles with time and ticks (✓ sent, ✓✓ seen), soft sky-blue chat background, down-arrow to jump to the latest message (shows new-message count)
- Photos, videos, documents and voice notes up to 500 MB (upload progress bar, in-browser video/audio playback, download option)
- Reply, delete (for everyone), pin (pinned bar at top), emoji reactions
- Message counts per chat (sent / received) in the chat header, unread badges in the chat list
- Profile picture: upload, change, remove
- Search bar that expands when you click it and collapses when cleared; finds users by user ID
- Responsive: desktop and mobile browsers

## Run locally
    mvn spring-boot:run          # then open http://localhost:8080
Without email settings, verification codes are printed in the server console.

## Admin dashboard
Open `/admin.html`. The admin account is created at startup from two environment variables (password 8+ characters):

    ADMIN_EMAIL=admin@km.local ADMIN_PASSWORD=ChangeMe123 mvn spring-boot:run

Windows PowerShell: `$env:ADMIN_EMAIL="admin@km.local"; $env:ADMIN_PASSWORD="ChangeMe123"; mvn spring-boot:run`

The dashboard shows totals (users, online, messages, files, storage), lets you search users, suspend/unsuspend (signs them out), remove a profile photo or delete a user with all their data, and lists recent files with a delete option. Admins can also review conversations (Conversations tab), export messages as CSV/JSON, and see an Audit log of every view, export and admin action. Use a strong password in production.

## Build and host on a cloud server
    mvn clean package
    java -jar target/km-messenger.war

Or with Docker:
    docker build -t km-messenger .
    docker run -p 8080:8080 -v kmdata:/data km-messenger

### Environment variables
| Variable | Purpose | Default |
|---|---|---|
| PORT | HTTP port | 8080 |
| ADMIN_EMAIL / ADMIN_PASSWORD | admin dashboard login | (dashboard disabled) |
| DATA_DIR | database folder | ./data |
| UPLOAD_DIR | uploaded media folder | ./uploads |
| SPRING_MAIL_HOST / PORT / USERNAME / PASSWORD | SMTP for verification emails | (codes logged) |
| SPRING_MAIL_PROPERTIES_MAIL_SMTP_AUTH=true, SPRING_MAIL_PROPERTIES_MAIL_SMTP_STARTTLS_ENABLE=true | SMTP security | |

## Production notes
- Serve behind HTTPS (nginx / load balancer). Voice notes need HTTPS in browsers. If nginx is in front, set `client_max_body_size 500m;`.
- Data is in an embedded H2 file database. For heavier use switch to PostgreSQL/MySQL (add the driver, set `spring.datasource.*`, and change `auto_increment` in `schema.sql` to your database's identity syntax).
- Messages refresh by polling every 2.5 s. Add WebSocket push and login rate limiting before a large public launch.

## Conversation review, export and privacy
- Admin dashboard -> Conversations: browse every conversation, open the full thread, export a conversation, a user, or a date range as CSV or JSON.
- Every view, export, suspension and deletion is written to the audit log (also printed in the server log).
- The signup form shows a short notice that administrators may review conversations (plain text, no checkbox), and the profile popup repeats it.
- Messages are not end-to-end encrypted, so do not describe the service as end-to-end encrypted. Tell your users how long you keep data and who can access it (see DPDP Act / GDPR requirements for your situation).

## Chat features added in v4
- Disappearing messages per chat (clock button in the chat header): Off, once viewed, 10 s, 1, 2, 3, 5, 10, 30 min, 1 hour. The timer starts when the other person reads the message; a background job deletes the message and its file.
- View-once photos and videos (toggle on the attachment card). The recipient can open it one time; the file is deleted when they close it. Admins cannot view these files.
- Delete a message for me or for everyone, and delete a whole chat for me (the other person keeps their copy; data is removed from the server once both sides delete).
- Online / offline with last seen in the chat header, and a green dot in the chat list.
- Admin: per-user switches for Media, Delete, Timer and Photo on the Users tab.

## Session lock and decoy password
- Every user session auto-locks after 30 seconds without activity (mouse, keyboard, touch, scrolling, media playback or uploads). Users can change this in their profile (30 s, 1, 5, 15 min, never) or lock instantly with the padlock button. The lock is enforced by the server: while locked, every API call is refused until the password is entered. Admin accounts never auto-lock.
- Decoy password (profile -> Privacy lock): a second password. Entering it at login or on the lock screen shows a fake nginx-style 404 / 502 / 504 page; the server session stays locked. The real password opens the app as usual.
- Unlock attempts are limited to 5 per minute.

## WAR build and Tomcat deployment
    mvn clean package            # creates target/km-messenger.war

- Needs Java 17+ and **Tomcat 10.1 or newer** (Jakarta EE 10).
- Deploy: copy `km-messenger.war` into Tomcat's `webapps/` folder. The app then lives at `http://server:8080/km-messenger/` (admin: `/km-messenger/admin.html`). To serve it at the site root, rename the file to `ROOT.war` first.
- The same WAR also runs on its own: `java -jar target/km-messenger.war`.
- Settings are environment variables. For Tomcat create `bin/setenv.sh` (Linux) or `bin/setenv.bat` (Windows) with, for example:

      export ADMIN_EMAIL=admin@yourdomain.com
      export ADMIN_PASSWORD=a-strong-password
      export DATA_DIR=/var/km/data
      export UPLOAD_DIR=/var/km/uploads
      export SPRING_MAIL_HOST=smtp.example.com
      export SPRING_MAIL_USERNAME=you@example.com
      export SPRING_MAIL_PASSWORD=...

  Use absolute `DATA_DIR` / `UPLOAD_DIR` paths so data survives Tomcat restarts and redeploys, and make sure the Tomcat user can write there.
- 500 MB uploads on an external Tomcat: in `conf/server.xml` add `maxSwallowSize="-1"` to the HTTP `<Connector>`. Behind nginx also set `client_max_body_size 500m;` and, if Tomcat is on a context path, `proxy_pass http://127.0.0.1:8080/km-messenger/;`.
- `server.port` has no effect on an external Tomcat; its own connector port is used.
