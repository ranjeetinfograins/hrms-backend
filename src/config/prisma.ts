import "dotenv/config";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";

function resolveDbConfig() {
  let host = process.env.DB_HOST;
  let port = Number(process.env.DB_PORT) || 3306;
  let user = process.env.DB_USER || "root";
  let password = process.env.DB_PASSWORD || "Password@123";
  let database = process.env.DB_NAME || "hrms_db";

  if (!host && process.env.DATABASE_URL) {
    try {
      const parsed = new URL(process.env.DATABASE_URL);
      host = parsed.hostname;
      if (parsed.port) port = Number(parsed.port);
      if (parsed.username) user = decodeURIComponent(parsed.username);
      if (parsed.password) password = decodeURIComponent(parsed.password);
      const dbPath = parsed.pathname.replace(/^\/+/, "");
      if (dbPath) database = dbPath;
    } catch {
      // Ignore invalid DATABASE_URL and fall through to check
    }
  }

  if (!host) {
    throw new Error("DB_HOST (or DATABASE_URL) must be configured in the backend environment");
  }

  return { host, port, user, password, database };
}

export const dbConfig = resolveDbConfig();

const adapter = new PrismaMariaDb({
  host: dbConfig.host,
  port: dbConfig.port,
  user: dbConfig.user,
  password: dbConfig.password,
  database: dbConfig.database,
  connectionLimit: Number(process.env.DB_CONNECTION_LIMIT) || 25,
  acquireTimeout: Number(process.env.DB_ACQUIRE_TIMEOUT) || 15000,
  idleTimeout: Number(process.env.DB_IDLE_TIMEOUT) || 60000,
  minimumIdle: Number(process.env.DB_MIN_IDLE) || 2,
  allowPublicKeyRetrieval:
    process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL?.toLowerCase() === "true",
});

export const prisma = new PrismaClient({
  adapter,
});

export function isTransientDbError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: string; errno?: number; message?: string };
  const code = String(err.code || "");
  const msg = String(err.message || "").toLowerCase();

  return (
    code === "P1001" ||
    code === "P1008" ||
    code === "P1017" ||
    code === "P2024" ||
    code === "ER_GET_CONNECTION_TIMEOUT" ||
    code === "PROTOCOL_CONNECTION_LOST" ||
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "ETIMEDOUT" ||
    err.errno === 45028 ||
    msg.includes("pool timeout") ||
    msg.includes("connection lost") ||
    msg.includes("socket has unexpectedly closed") ||
    msg.includes("can't reach database server") ||
    msg.includes("retrieve connection from pool")
  );
}

export async function withDbRetry<T>(
  operation: () => Promise<T>,
  retries = 2,
  delayMs = 200
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt < retries && isTransientDbError(error)) {
        await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}