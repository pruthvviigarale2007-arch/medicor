import { NextFunction, Request, Response } from "express";

export class AppError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  // Do not leak internal stack traces or raw SQL errors in production
  if (process.env.NODE_ENV !== "test") {
    console.error("[API ERROR]", err);
  }
  if (message.includes("Unique constraint failed")) {
    return res.status(409).json({ error: "A record with this unique identifier already exists" });
  }
  return res.status(500).json({
    error: process.env.NODE_ENV === "production" ? "Internal server error" : message,
  });
}
