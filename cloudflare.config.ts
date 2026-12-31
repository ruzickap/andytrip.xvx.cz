import { bindings, defineConfig, exports, triggers } from "cf/config";

// `--mode preview` deploys a separate Worker with its own D1 and R2 on workers.dev
export default defineConfig(({ mode }) => {
	const isPreview = mode === "preview";
	const name = isPreview ? "andytrip-xvx-cz-preview" : "andytrip-xvx-cz";
	const siteUrl = isPreview
		? "https://andytrip-xvx-cz-preview.mylabs.workers.dev"
		: "https://andytrip.xvx.cz";

	return {
		worker: {
			name,
			compatibilityDate: "2026-02-24",
			compatibilityFlags: ["nodejs_compat"],
			entrypoint: "./src/worker.ts",
			// Site imports and exports need Workers Paid; Free's 10 ms CPU limit is unsuitable for media hashing.
			// For larger transfers, optionally set a higher CPU limit and redeploy after changing the plan or setting.
			// limits: {
			// 	cpuMs: 300000,
			// },
			domains: isPreview ? [] : ["andytrip.xvx.cz"],
			workersDev: isPreview,
			// Workers Logs (Free plan: 500 MB of log ingestion a day, kept 7 days). Query strings are
			// dropped: EmDash puts secrets in parameters Cloudflare doesn't redact (`_preview`, `code`, `invite`)
			observability: { enabled: true, redactQueryString: true },
			// Every 15 minutes, not per minute: cookieless-analytics background tasks (daily summaries,
			// salt rotation, retention) take turns and need at least this; hourly is too slow for them.
			// None for the preview - it is replaced with a copy of production each deploy.
			triggers: isPreview
				? []
				: [
						triggers.scheduled({
							schedule: "*/15 * * * *",
						}),
					],
			env: {
				DB: bindings.d1({
					name,
				}),
				MEDIA: bindings.r2({
					name: `${name}-media`,
				}),
				EMDASH_ROOMS: bindings.durableObject({
					worker: name,
					exportName: "EmDashRoom",
				}),
				// Binds setup and passkeys to the deployed URL; left out for local `astro dev`
				EMDASH_SITE_URL: mode !== "development" && bindings.text(siteUrl),
				// Local `astro dev` passes the key (fnox, mise run dev) to the Worker only when declared.
				// Not declared for deploys: a declared secret must exist before `cf deploy`,
				// `mise run encryption-key` sets it after the deploy.
				EMDASH_ENCRYPTION_KEY: mode === "development" && bindings.secret(),
				// Sandboxed plugins require Worker Loader, available on Workers paid plans. Uncomment to enable:
				// LOADER: bindings.workerLoader(),
			},
			exports: {
				EmDashRoom: exports.durableObject({
					storage: "sqlite",
				}),
			},
		},
	};
});
