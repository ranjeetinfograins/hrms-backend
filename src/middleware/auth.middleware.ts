import type { Request, Response } from "express";
import { prisma, isTransientDbError, withDbRetry } from "../config/prisma.js";
import { verifyToken } from "../utils/jwt.js";

export async function authenticateUser(req: Request, res: Response) {
  const token = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7)
    : undefined;

  if (!token) {
    res.status(401).json({ message: "Authentication is required" });
    return null;
  }

  let userId: number;
  try {
    const payload = verifyToken(token);
    userId = payload.userId;
  } catch {
    res.status(401).json({ message: "Invalid or expired authentication token" });
    return null;
  }

  try {
    const user = await withDbRetry(() =>
      prisma.user.findUnique({
        where: { id: userId },
        include: { role: true },
      })
    );

    if (!user || user.status !== "ACTIVE") {
      res.status(403).json({ message: "Account is inactive or not found" });
      return null;
    }

    return user;
  } catch (error: any) {
    console.error("[AuthMiddleware] DB error while authenticating user:", {
      userId,
      code: error?.code,
      errno: error?.errno,
      message: error?.message || error,
    });
    res.status(503).json({
      message: isTransientDbError(error)
        ? "Database temporarily unavailable. Please retry."
        : "Authentication service error.",
    });
    return null;
  }
}
