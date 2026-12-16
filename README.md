# AskMico API

Backend for AskMico, built with Express 5, TypeScript, Postgres 17 (PostGIS) and Prisma 7.

## Run it locally

```bash
npm install
npm run db:up
cp .env.example .env
npm run keys:generate        # paste the output into .env
npx prisma migrate deploy && npm run db:generate
npm run db:seed
npm run dev                  # http://localhost:4000
```

## Commands

| Command         | What it does                                    |
| --------------- | ----------------------------------------------- |
| `npm run dev`   | starts the API and restarts it on changes       |
| `npm run check` | typecheck, lint, format check and all the tests |
| `npm test`      | unit and integration tests                      |
| `npm run build` | compiles to `dist/`                             |

## Layout

```
src/
  config/          settings
  shared/          code every module uses
  modules/<name>/
    domain/          entities and repository interfaces
    application/     services
    infrastructure/  database and vendor code
    http/            routes and request schemas
    index.ts         the only file other modules may import
prisma/schema/     one schema file per module
tests/             unit and integration tests
```
