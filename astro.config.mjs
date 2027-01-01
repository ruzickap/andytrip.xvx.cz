import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";
import cloudflareAnalytics from "@chiji1108/emdash-plugin-cloudflare-analytics";
import { d1, r2 } from "@emdash-cms/cloudflare";
import { embedsPlugin } from "@emdash-cms/plugin-embeds";
import cookielessAnalytics from "@infinitnet/cookieless-analytics";
import cookielessAnalyticsIntegration from "@infinitnet/cookieless-analytics/integration";
import { defineConfig, fontProviders } from "astro/config";
import emdash from "emdash/astro";
import { Features } from "lightningcss";

// cookieless-analytics only in production: its public collect path has no WAF rate limit on the preview's workers.dev
// and would spend the account's daily D1 rows written (`--mode` as `astro build` gets it, else MODE from deploy.yml)
const mode =
	process.argv.find((arg, i, all) => all[i - 1] === "--mode") ??
	process.argv.find((arg) => arg.startsWith("--mode="))?.slice("--mode=".length) ??
	process.env.MODE;
const analytics = mode !== "preview";

export default defineConfig({
	output: "server",
	// scripts/test.sh runs on a throwaway local D1/R2, apart from `mise run dev` (.cloudflare/state)
	adapter: cloudflare({
		persistState: process.env.PERSIST_STATE_DIR
			? { path: process.env.PERSIST_STATE_DIR }
			: undefined,
	}),
	image: {
		layout: "constrained",
		responsiveStyles: true,
	},
	vite: {
		css: {
			// Keep light-dark() native so the footer theme switcher works in
			// production. For older browsers, Lightning CSS otherwise rewrites
			// it into variables that follow only prefers-color-scheme, which the
			// :root.light / :root.dark color-scheme rules in Base.astro can't
			// reach. Browsers without light-dark() get the light fallback in
			// tokens.css.
			lightningcss: { exclude: Features.LightDark },
		},
	},
	integrations: [
		react(),
		emdash({
			database: d1({ binding: "DB", session: "auto", coalesce: true }),
			storage: r2({ binding: "MEDIA" }),
			// Free plan 10 ms CPU limit kills migrations run by the Worker and leaves the lock held,
			// so deployed Workers only check; `mise run migrate` applies them after `cf deploy`
			migrations: { runtime: "check", dev: "auto" },
			plugins: [embedsPlugin(), cloudflareAnalytics, ...(analytics ? [cookielessAnalytics()] : [])],
		}),
		// Must come after emdash(): serves the cookieless-analytics page script and its collect path
		...(analytics ? [cookielessAnalyticsIntegration()] : []),
	],
	fonts: [
		{
			provider: fontProviders.google(),
			name: "Inter",
			cssVariable: "--font-body",
			weights: [400, 500, 600, 700],
			fallbacks: ["sans-serif"],
		},
		{
			provider: fontProviders.google(),
			name: "JetBrains Mono",
			cssVariable: "--font-mono",
			weights: [400, 500],
			fallbacks: ["monospace"],
		},
	],
	devToolbar: { enabled: false },
});
