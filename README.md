# Shared frontend client extensions on Fastly (experiment)

A Liferay workspace builds frontend CX as usual. CI publishes their static files
to one Fastly Compute service, and other workspaces or DXP instances use them
through code-less CX definitions whose `baseURL` points at Fastly.

Live demo: https://broadly-deciding-doberman.edgecompute.app/ (JS/CSS only).
Consumer zips: [latest release](https://github.com/allen-ziegenfus/fastly-cx-example/releases/tag/latest).

```
client-extensions/        producer CX (globalJS, customElement with useESM)
scripts/collect-static.mjs  dist/*.zip -> public/<cx>/ (Fastly) + consumer/<cx>.zip (release)
fastly/                   managed @fastly/compute-js-static-publish project
  static-publish.project.js   the only Fastly config (serviceId lands here)
  hono-compose/10-headers.ts  CORS + Cache-Control
.github/workflows/publish-fastly.yml
```

## Local preview (no Fastly account)

```sh
./gradlew build
node scripts/collect-static.mjs http://127.0.0.1:7676
cd fastly && npm ci && (cd hono-compose && npm ci)
npx compute-js-static-publish publish-content --local
npx compute-js-static-publish dev       # http://127.0.0.1:7676
```

## First deploy (once, on your machine)

```sh
export FASTLY_API_TOKEN=...             # token that can create services and KV stores
cd fastly
npx compute-js-static-publish deploy    # creates the service + KV store, writes managed.serviceId
git add static-publish.project.js && git commit -m "Fastly service ID"
```

Then add `FASTLY_API_TOKEN` as a repository secret. Every push to `master`
builds the CX, deploys the app (a no-op unless it changed) and publishes the
files, which also purges the Fastly cache.

## Consumer side

Fastly serves only the JS/CSS. Each CI run attaches `<cx>.zip` to the
[`latest` release](https://github.com/allen-ziegenfus/fastly-cx-example/releases/tag/latest).
The zip holds only the `.client-extension-config.json`, with `baseURL` pointing
at Fastly. Deploy it to DXP (deploy folder or CX upload): DXP registers the CX
and the browser loads the JS/CSS from Fastly, not from DXP.

## Open questions

- SaaS / PaaS CX pipeline: the k8s agent rewrites `baseURL` of deployed CX to the
  CX service domain (`BaseURLPortalK8sConfigurationPropertiesMutator`). Check
  whether a code-less CX keeps the Fastly `baseURL` there. Self-hosted keeps it.
- Versions: `publish-content` replaces the whole collection, so only the latest
  build is served. Pinning consumers to a version needs versioned folders that
  survive a publish, or one collection per version.
- Auth: Fastly takes API tokens only (no OIDC / workload identity from GitHub
  Actions found). Use an automation token, limited to this service, with an expiry.
