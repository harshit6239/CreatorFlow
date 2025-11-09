# CreatorFlow Demo (5-Minute Guide)

This walkthrough uses the bundled sample assets, demo data seed, and Electron agent to showcase the full stack quickly.

## 1. Prepare sample assets

```powershell
python samples/create_samples.py
```

The script is idempotent and refreshes the files under `samples/`.

## 2. Install tooling (one time)

```powershell
npm install
cd web && npm install
cd ../agent && npm install
```

Install the API dependencies using your preferred workflow (for example, `poetry install` or `pip install -r requirements.txt` from `api/`).

## 3. Seed the demo project and assets

```powershell
cd api
python -m app.seed_demo
```

The seeder creates the **CreatorFlow Demo** project, imports all sample assets, and indexes them through the Agent when the service is reachable at `CREATORFLOW_AGENT_URL` (defaults to `http://localhost:19191`).

## 4. Start the full stack

From the repository root:

```powershell
npm run dev
```

This launches Docker services (PostgreSQL, Redis, workers), the Next.js web app, and the Electron agent sidecar concurrently. Individual components can be launched with `npm run dev:api`, `npm run dev:web`, or `npm run dev:agent`.

## 5. Explore the demo

1. Open http://localhost:3000 and switch to the **CreatorFlow Demo** project.
2. Browse the Assets tab to compare versions loaded from the sample set.
3. Use the Pipelines tab to review the demo configuration, run it once, and watch a run appear in the history.
4. Try the search view to see how metadata and embeddings drive discovery.
5. Trigger a render or index from the Agent UI to confirm round-trip connectivity.

## Optional: build an Electron dev installer

```powershell
cd agent
npm run dist:dev
```

The installer artifact is emitted to `agent/out/dev-installer/` using `electron-builder` with NSIS packaging suitable for quick testing.
