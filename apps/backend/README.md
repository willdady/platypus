# Platypus Backend

## Development

Start Postgres in Docker:

```bash
pnpm start-local-db
```

Start the server (or run `pnpm dev` from the repo root to start the frontend,
backend and database together):

```bash
pnpm dev
```

Apply database migrations:

```bash
pnpm drizzle-kit-push
```
