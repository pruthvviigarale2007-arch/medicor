import dotenv from "dotenv";

// Reload .env values on watch restarts
dotenv.config({ override: true });

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || "development",
  databaseUrl:
    process.env.DATABASE_URL ||
    "postgresql://postgres:postgres@127.0.0.1:5433/medicore_erp?schema=public",
  useEmbeddedPg: process.env.USE_EMBEDDED_PG === "true",
  pgPort: Number(process.env.PG_PORT || 5433),
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",
  jwtSecret:
    process.env.JWT_SECRET ||
    "medicore-erp-dev-jwt-secret-change-in-production-2026",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "12h",
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS || 10),
};
