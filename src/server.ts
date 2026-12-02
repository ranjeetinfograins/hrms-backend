import "dotenv/config";
import http from "http";
import express from "express";
import cors from "cors";

import authRoutes from "./routes/auth.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import employeeRoutes from "./routes/employee.routes.js";
import workspaceRoutes from "./routes/workspace.routes.js";
import userRoutes from "./routes/user.routes.js";

import departmentRoutes from "./modules/department/department.routes.js";
import hrSettingsRoutes from "./modules/hr-settings/hr-settings.routes.js";
import attendanceRoutes from "./modules/attendance/attendance.routes.js";
import leaveRoutes from "./modules/leave/leave.routes.js";
import meetingRoutes from "./modules/meeting/meeting.routes.js";
import messengerRoutes from "./modules/messenger/messenger.routes.js";
import callsRoutes from "./modules/messenger/calls.routes.js";
import holidayRoutes from "./modules/holiday/holiday.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import voiceRoutes from "./modules/voice/voice.routes.js";
import { notifyUpcomingSprintDeadlines } from "./controllers/notification.controller.js";
import { cleanupExpiredGroupSummaries } from "./modules/messenger/group-summary.controller.js";
import { setupSocketServer } from "./socket.js";
import { prisma, dbConfig } from "./config/prisma.js";

import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set("trust proxy", 1);
const httpServer = http.createServer(app);

const PORT = Number(process.env.PORT) || 5000;
// const HOST = process.env.HOST || "127.0.0.1";  for deployment
const HOST = process.env.HOST || "0.0.0.0";


const uploadsDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "ngrok-skip-browser-warning", "bypass-tunnel-reminder"],
  })
);
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// Live HTTP Request Logger
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    const duration = Date.now() - start;
    const statusColor = res.statusCode >= 500 ? "\x1b[31m" : res.statusCode >= 400 ? "\x1b[33m" : res.statusCode >= 300 ? "\x1b[36m" : "\x1b[32m";
    const reset = "\x1b[0m";
    console.log(`[HTTP] ${req.method} ${req.originalUrl || req.url} ${statusColor}${res.statusCode}${reset} (${duration}ms)`);
  });
  next();
});
app.use(
  "/uploads",
  express.static(uploadsDir, {
    setHeaders: (res) => {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "*");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    },
  })
);

// Dedicated secure file download endpoint that forces direct browser download
app.get("/api/download", (req, res) => {
  try {
    const file = req.query.file as string;
    if (!file) {
      res.status(400).json({ message: "File name is required" });
      return;
    }

    const safeFileName = path.basename(file);
    const filePath = path.join(uploadsDir, safeFileName);

    if (!fs.existsSync(filePath)) {
      res.status(404).json({ message: "File not found" });
      return;
    }

    const cleanOriginalName = safeFileName.replace(/^\d+_/, "");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.download(filePath, cleanOriginalName);
  } catch (err: any) {
    console.error("Download error:", err);
    res.status(500).json({ message: "Error downloading file", error: err.message });
  }
});

app.get("/", (_req, res) => {
  res.json({
    message: "HRMS Backend is running",
  });
});

async function handleHealthCheck(_req: express.Request, res: express.Response) {
  const startedAt = Date.now();
  let dbOk = false;
  let dbError: string | null = null;
  let dbCode: string | null = null;

  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Database health check timed out after 5000ms")), 5000)
      ),
    ]);
    dbOk = true;
  } catch (err: any) {
    dbError = err?.message || "Unknown database error";
    dbCode = err?.code ? String(err.code) : null;
  }

  const mem = process.memoryUsage();
  const payload = {
    status: dbOk ? "ok" : "degraded",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    environment: process.env.NODE_ENV || "development",
    database: {
      ok: dbOk,
      latencyMs: Date.now() - startedAt,
      host: dbConfig.host,
      port: dbConfig.port,
      name: dbConfig.database,
      ...(dbCode ? { code: dbCode } : {}),
      ...(dbError ? { error: dbError } : {}),
    },
    services: {
      jwtConfigured: Boolean(process.env.JWT_SECRET),
      livekitConfigured: Boolean(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET),
      smtpConfigured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS),
    },
    memory: {
      rssMb: Math.round(mem.rss / 1024 / 1024),
      heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
      heapTotalMb: Math.round(mem.heapTotal / 1024 / 1024),
    },
  };

  res.status(dbOk ? 200 : 503).json(payload);
}

app.get("/health", handleHealthCheck);
app.get("/api/health", handleHealthCheck);

app.use("/api/auth", authRoutes);
app.use("/api/admins", adminRoutes);
app.use("/api/employees", employeeRoutes);
app.use("/api/workspace", workspaceRoutes);
app.use("/api/users", userRoutes);

app.use("/api/departments", departmentRoutes);
app.use("/api/hr-settings", hrSettingsRoutes);
app.use("/api/attendance", attendanceRoutes);
app.use("/api/leaves", leaveRoutes);
app.use("/api/meetings", meetingRoutes);
app.use("/api/messenger", messengerRoutes);
app.use("/api/calls", callsRoutes);
app.use("/api/holidays", holidayRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/voice", voiceRoutes);

// Global Express error handler so unhandled route errors return clean JSON and log details
app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(`[HTTP Error] ${req.method} ${req.originalUrl || req.url}:`, {
    code: err?.code,
    status: err?.status,
    message: err?.message || err,
  });
  if (res.headersSent) return;
  const status = typeof err?.status === "number" ? err.status : 500;
  res.status(status).json({
    message: err?.message || "Internal server error",
  });
});

// Prevent unhandled async rejections / exceptions from silently crashing the PM2 process
process.on("unhandledRejection", (reason) => {
  console.error("[Process] Unhandled Promise Rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[Process] Uncaught Exception:", err);
});

// Attach Socket.IO
setupSocketServer(httpServer);

void notifyUpcomingSprintDeadlines();
setInterval(() => {
  void notifyUpcomingSprintDeadlines();
}, 30 * 60 * 1000);

// Auto-clean group daily summaries older than 30 days
void cleanupExpiredGroupSummaries();
setInterval(() => {
  void cleanupExpiredGroupSummaries();
}, 24 * 60 * 60 * 1000);

httpServer.listen(Number(PORT), HOST, () => {
  console.log(`HRMS Backend listening on ${HOST}:${PORT} [DB: ${process.env.DB_NAME}]`);
});
