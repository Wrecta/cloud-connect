CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    "createdAt" BIGINT NOT NULL,
    "displayName" TEXT,
    bio TEXT,
    avatar TEXT
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    "senderId" TEXT NOT NULL,
    "receiverId" TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    "createdAt" BIGINT NOT NULL,
    "readAt" BIGINT,
    "deletedFor" JSONB NOT NULL DEFAULT '[]'::jsonb,
    unsent BOOLEAN NOT NULL DEFAULT FALSE,
    "unsentAt" BIGINT
);
