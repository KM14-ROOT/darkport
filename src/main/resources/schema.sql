create table if not exists users(
  id bigint auto_increment primary key,
  email varchar(200) unique not null,
  username varchar(50) unique not null,
  pass varchar(100) not null,
  verified boolean default false,
  otp varchar(10),
  otp_exp bigint default 0,
  token varchar(64),
  avatar varchar(200),
  last_seen bigint default 0
);
create table if not exists messages(
  id bigint auto_increment primary key,
  sender bigint not null,
  receiver bigint not null,
  body varchar(4000),
  file varchar(200),
  fname varchar(300),
  mime varchar(120),
  reply_to bigint,
  pinned boolean default false,
  reaction varchar(16),
  deleted boolean default false,
  read_at bigint default 0,
  created bigint not null
);
alter table users add column if not exists is_admin boolean default false;
alter table users add column if not exists suspended boolean default false;
create table if not exists audit_log(
  id bigint auto_increment primary key,
  admin varchar(200) not null,
  action varchar(40) not null,
  detail varchar(500),
  created bigint not null
);
alter table messages add column if not exists ttl int default 0;
alter table messages add column if not exists once boolean default false;
alter table messages add column if not exists viewed boolean default false;
alter table messages add column if not exists expires_at bigint default 0;
alter table messages add column if not exists del_s boolean default false;
alter table messages add column if not exists del_r boolean default false;
alter table users add column if not exists perm_media boolean default true;
alter table users add column if not exists perm_delete boolean default true;
alter table users add column if not exists perm_timer boolean default true;
alter table users add column if not exists perm_photo boolean default true;
create table if not exists chat_settings(
  a bigint not null,
  b bigint not null,
  ttl int default 0,
  primary key(a, b)
);
alter table users add column if not exists last_active bigint default 0;
alter table users add column if not exists lock_secs int default 30;
alter table users add column if not exists locked boolean default false;
alter table users add column if not exists fake_pass varchar(100);
alter table users add column if not exists fake_page varchar(3) default '504';
