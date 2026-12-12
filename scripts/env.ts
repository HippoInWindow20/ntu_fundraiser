// Connection defaults for local scripts: the docker-compose databases.
export const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://ntufun:ntufun@127.0.0.1:54329/ntufun";
export const MONGODB_URI = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/ntufun";
export const APP_URL = process.env.APP_URL ?? "http://localhost:5173";
