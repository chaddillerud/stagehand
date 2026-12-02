# Isolated runtime validation

This uses the Fly.io application image locally with a new MongoDB container and new audio volume. No Fly credentials or production data are required. The test login is deliberately disposable, and the HTTP port is bound only to loopback. Docker Desktop or equivalent Docker Compose support is required locally.

From the repository root:

```
docker compose -p stagehand-validation -f compose.validation.yml up --build -d
python tests/runtime_smoke.py
```

Browse http://localhost:18080 (login validation / local-validation-only). Create synthetic songs and a setlist to test offline download, airplane mode, reload, navigation, wake lock and cache deletion. Use the localhost URL consistently; browser storage is origin-specific. This environment has no production recordings or OpenAI key. It is not a public or tablet-accessible staging environment.

Stop when finished:

```
docker compose -p stagehand-validation -f compose.validation.yml down
```

Do not reuse this password or expose this environment publicly. CI creates its own disposable project and removes its own volumes. The smoke test checks API behavior, not real browser offline operation or physical pedals.
