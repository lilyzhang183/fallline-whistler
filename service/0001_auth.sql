CREATE TABLE ff_login (
  uid TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('password','apple','google')),
  handle TEXT NOT NULL,
  salt TEXT, verifier TEXT, recovery TEXT,
  UNIQUE(kind, handle)
);
--> statement-breakpoint
CREATE TABLE ff_session (
  token TEXT PRIMARY KEY NOT NULL, uid TEXT NOT NULL REFERENCES ff_login(uid) ON DELETE CASCADE,
  deadline INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX ff_session_user ON ff_session(uid);
--> statement-breakpoint
CREATE INDEX ff_session_expiry ON ff_session(deadline);
--> statement-breakpoint
CREATE TABLE ff_attempts (
  bucket TEXT PRIMARY KEY NOT NULL, hits INTEGER NOT NULL, deadline INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX ff_attempt_expiry ON ff_attempts(deadline);
--> statement-breakpoint
CREATE TABLE ff_return (
  state_key TEXT PRIMARY KEY NOT NULL, provider TEXT NOT NULL, binder TEXT NOT NULL,
  nonce TEXT NOT NULL, verifier TEXT NOT NULL, deadline INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX ff_return_expiry ON ff_return(deadline);
