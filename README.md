# MEDICORE ERP — Pharmacy Enterprise Resource Planning Portal

A full-stack, multi-branch Pharmacy ERP system built with **React, TypeScript, Tailwind CSS, Node.js, Express, Prisma ORM, and PostgreSQL**.

## Quick Start (Local Development)

### 1. Start PostgreSQL
Option A — Docker:
```bash
docker compose up -d postgres
```
Option B — Zero-Docker Embedded PostgreSQL (included in `server`):
```bash
npm run db:local
```

### 2. Initialize & Seed Database
In a second terminal:
```bash
cd server
npx prisma generate
npx prisma db push
npm run db:seed
```

### 3. Run API & Frontend
```bash
npm run dev:server
npm run dev:client
```
Frontend: `http://localhost:5173` • API: `http://localhost:5000`

### Admin Portal Login
- **Email**: `admin@medicore.in`
- **Password**: `Medicore@2026`
