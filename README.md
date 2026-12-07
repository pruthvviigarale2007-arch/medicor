# MEDICORE ERP — Pharmacy Enterprise Resource Planning Portal

A full-stack, multi-branch Pharmacy ERP system built with **React, TypeScript, Tailwind CSS, Node.js, Express, Prisma ORM, and PostgreSQL**.

## Quick Start (Local Development)

Start PostgreSQL, Express API, and Vite frontend together:
```powershell
npm run dev
```

Or run each service separately:
1. `npm run db:local` (Embedded PostgreSQL on port `5433`)
2. `npm run dev:server` (Express API on port `5000`)
3. `npm run dev:client` (Vite PWA on port `5173`)

### Admin Portal Login
- **Email**: `admin@medicore.in`
- **Password**: `Medicore@2026`

## Deploying on Cloudflare Pages + API

### 1. Frontend on Cloudflare Pages
- Connect this GitHub repository in **Cloudflare Dashboard → Workers & Pages → Create → Pages**.
- **Root directory**: `client`
- **Build command**: `npm run build`
- **Build output directory**: `dist`
- **Environment variable**: `VITE_API_URL=https://<your-api-domain>/api/v1`
- SPA deep-link routing is preconfigured via `client/public/_redirects`.

### 2. Backend API (`server/`)
- **Option A (Cloudflare Tunnel to your local server)**:
  ```powershell
  winget install Cloudflare.cloudflared
  cloudflared tunnel --url http://localhost:5000
  ```
  Copy the generated `https://*.trycloudflare.com` URL and set `VITE_API_URL=https://<tunnel-host>/api/v1` in Cloudflare Pages.
- **Option B (Hosted Node + Postgres)**: Deploy `server/` via `server/Dockerfile` on Render/Railway/Fly.io with PostgreSQL, set `CORS_ORIGIN=https://<your-project>.pages.dev`, and set `VITE_API_URL` in Cloudflare Pages.
