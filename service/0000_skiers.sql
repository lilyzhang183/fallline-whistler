CREATE TABLE skiers (
  uid TEXT PRIMARY KEY NOT NULL, profile_key TEXT NOT NULL, nick TEXT NOT NULL, preferences TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0, invite TEXT UNIQUE, expires INTEGER
);
--> statement-breakpoint
CREATE TABLE friendships (
  id TEXT PRIMARY KEY NOT NULL, host TEXT NOT NULL REFERENCES skiers(uid) ON DELETE CASCADE,
  guest TEXT NOT NULL REFERENCES skiers(uid) ON DELETE CASCADE, approved INTEGER NOT NULL DEFAULT 0,
  CHECK (host <> guest)
);
--> statement-breakpoint
CREATE UNIQUE INDEX friend_pair ON friendships(min(host,guest),max(host,guest));
--> statement-breakpoint
CREATE INDEX friend_host ON friendships(host);
--> statement-breakpoint
CREATE INDEX friend_guest ON friendships(guest);
--> statement-breakpoint
CREATE TABLE permissions (
  link TEXT NOT NULL REFERENCES friendships(id) ON DELETE CASCADE, owner TEXT NOT NULL REFERENCES skiers(uid) ON DELETE CASCADE,
  favorites INTEGER NOT NULL DEFAULT 0, session TEXT, deadline INTEGER, lat REAL, lon REAL, seen INTEGER,
  PRIMARY KEY(link,owner)
);
--> statement-breakpoint
CREATE INDEX stale_points ON permissions(seen);
--> statement-breakpoint
CREATE TABLE ski_days (
  owner TEXT NOT NULL REFERENCES skiers(uid) ON DELETE CASCADE, day TEXT NOT NULL, metrics TEXT NOT NULL,
  PRIMARY KEY (owner,day)
);
