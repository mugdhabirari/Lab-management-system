# Deploy: Railway (Backend) + Supabase (Postgres) + Vercel (Frontend)

This guide keeps code changes minimal and uses your current architecture:
- backend (Express + Socket.IO) on Railway
- database on Supabase Postgres
- frontend on Vercel

## 1) Supabase setup

1. Create a Supabase project.
2. Open **Project Settings -> Database -> Connection string**.
3. Copy the Postgres URI (pooler URI recommended).

## 2) Railway backend setup

1. Create a new Railway project from your repo.
2. Set root directory to `backend`.
3. Add env vars:
   - `PORT=3000`
   - `DATABASE_URL=<supabase postgres uri>`
   - `PGSSLMODE=require`
   - `JWT_SECRET=<long random secret>`
   - `CLIENT_URL=https://<your-vercel-app>.vercel.app`
4. Deploy backend.
5. Copy Railway backend URL, e.g. `https://isa-backend-production.up.railway.app`

## 3) Migrate existing SQLite data to Supabase

Run once from your local machine:

```bash
cd backend
npm install
set DATABASE_URL=postgresql://...  # Windows PowerShell: $env:DATABASE_URL='...'
npm run migrate:postgres
```

This copies data from `backend/lab_queue.db` to Supabase tables.

## 4) Vercel frontend setup

1. Create Vercel project from the same repo.
2. Set root directory to `frontend`.
3. Set env vars:
   - `VITE_API_BASE_URL=https://<railway-backend-url>`
   - `VITE_SOCKET_URL=https://<railway-backend-url>`
4. Deploy frontend.
5. Copy Vercel URL.

## 5) Final backend CORS update

Update Railway `CLIENT_URL` env var to your exact Vercel URL and redeploy.

## 6) Verify

1. Open frontend URL and login.
2. Open app on two devices:
   - Join queue on one
   - Confirm real-time queue updates on the other
3. Test marks edit + points summary save.

## 7) Minimal maintenance checklist

1. Keep only env changes for future deployments.
2. Run data updates via CSV/Excel import workflow (no code edits).
3. Export backups from Supabase regularly.
4. Rotate `JWT_SECRET` only during maintenance windows.

