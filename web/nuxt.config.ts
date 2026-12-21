import { getPageSlugs } from "./lib/fetch-page-slugs";

// Only the production build of `main` is the public site (callshopradio.com).
// Every other build must stay out of search engines: `develop` on
// callshopradio.live and callshopradio.netlify.app, branch deploys such as
// main--callshopradio.netlify.app, deploy previews. Netlify sets BRANCH and
// CONTEXT during the build; a build without them (local) counts as not public.
const indexable =
	process.env.BRANCH === "main" && process.env.CONTEXT === "production";
const noindex = "noindex, nofollow, noarchive";

export default defineNuxtConfig({
	// TODO: Remove this once Nuxt 4 has launched
	future: {
		compatibilityVersion: 4,
	},
	site: {
		debug: false,
		url: process.env.NUXT_PUBLIC_SITE_URL || "https://callshopradio.com",
	},

	sitemap: {
		sources: ["/api/sitemap"],
		exclude: [
			"/konto",
			"/konto/**",
			"/de/konto",
			"/de/konto/**",
			"/einladung/**",
			"/de/einladung/**",
			"/api/account/**",
		],
	},
	devtools: { enabled: false },
	ssr: true,
	// Optimized for SSG
	experimental: {
		payloadExtraction: false,
		// After deploys, stale tabs may request removed _nuxt/* chunks → hard reload.
		emitRouteChunkError: "automatic",
	},
	app: {
		// `out-in`: the leaving page fully unmounts before the entering one
		// renders. Only one page is ever in the DOM, so there's no two-pages-
		// in-flow stacking (which shifted the top spacing) and no lingering
		// leave element capturing clicks (which broke links). Kept snappy via
		// a short per-phase duration in transitions.postcss; the formerly slow
		// feel came from the 2-3s Sanity cold-hit between phases, now served
		// from the persistent Blob cache. Same-route param changes still
		// animate because the inner page is keyed via `page-key` in app.vue.
		pageTransition: { name: "page", mode: "out-in" },
		head: {
			meta: [
				{
					name: "viewport",
					content: "width=device-width, initial-scale=1, viewport-fit=cover",
				},
				...(indexable
					? []
					: [
							{ name: "robots", content: noindex },
							// Google Search Console ownership of https://callshopradio.live/
							// and https://callshopradio.netlify.app/ (one tag per property),
							// used to remove the development site from the index.
							{
								// Own key: the head manager keeps only one meta per name otherwise.
								key: "gsv-live",
								name: "google-site-verification",
								content: "RCTnSsEOVuQwgDeCL4XWjRe6lOYJ-Q8h-8qX5MfD-BU",
							},
							{
								// Own key: the head manager keeps only one meta per name otherwise.
								key: "gsv-netlify-app",
								name: "google-site-verification",
								content: "z3YYorELitd_9b5fJemT2DYf4hPKb1ZqidhQTzowiiM",
							},
						]),
			],
			link: [
				// Preload above-the-fold faces (body + nav/track-name) so text swaps in fast
				{
					rel: "preload",
					as: "font",
					type: "font/woff2",
					href: "/fonts/Icona-Sans-Regular.woff2",
					crossorigin: "",
				},
				{
					rel: "preload",
					as: "font",
					type: "font/woff2",
					href: "/fonts/Icona-Sans-Semibold.woff2",
					crossorigin: "",
				},
				// Cover-flow artwork and most content images come from these hosts.
				{ rel: "preconnect", href: "https://cdn.sanity.io", crossorigin: "" },
				{ rel: "preconnect", href: "https://i1.sndcdn.com", crossorigin: "" },
				{ rel: "dns-prefetch", href: "https://w.soundcloud.com" },
			],
		},
	},

	sourcemap: {
		server: false,
		client: false,
	},
	modules: [
		"@unocss/nuxt",
		"@unlazy/nuxt",
		"@nuxtjs/sanity",
		"@pinia/nuxt",
		"@vueuse/nuxt",
		"@nuxtjs/i18n",
		"@nuxtjs/sitemap",
	],

	sanity: {
		projectId: process.env.NUXT_SANITY_PROJECT_ID,
		dataset: process.env.NUXT_SANITY_DATASET,
		apiVersion: "2024-01-01",
		useCdn: true,
		perspective: "published",
		// Visual Editing disabled — @nuxtjs/sanity v2 pulls @sanity/visual-editing
		// 5, whose React+lodash+react-compiler-runtime subtree breaks Vite 8
		// dev with cascading CJS/ESM-interop errors. Re-enable once you actually
		// need preview-in-studio and we'll tackle the bundling separately.
		visualEditing: false,
	},

	components: [
		{
			path: "~/components",
			pathPrefix: false,
		},
	],

	unocss: {
		nuxtLayers: true,
	},

	postcss: {
		plugins: {
			"postcss-nested": {},
			cssnano: {
				preset: [
					"default",
					{
						discardComments: {
							removeAll: true,
						},
					},
				],
			},
			"@unocss/postcss": {},
			"postcss-preset-env": {
				stage: 2,
			},
			autoprefixer: {},
		},
	},

	i18n: {
		strategy: "prefix_except_default",
		locales: [
			{
				code: "en",
				iso: "en-US",
				name: "English",
			},
			{
				code: "de",
				iso: "de-DE",
				name: "Deutsch",
			},
		],
		defaultLocale: "en",
		detectBrowserLanguage: false,
		// Existing i18n configuration...
		bundle: {
			optimizeTranslationDirective: false, // Explicitly disable to get rid of the warning
		},
	},

	nitro: {
		// Must match Netlify deploy output (dist/ + .netlify/functions-internal/).
		// Env var alone is fragile; Netlify sets NETLIFY=true at build time.
		preset:
			process.env.NITRO_PRESET || (process.env.NETLIFY ? "netlify" : undefined),
		prerender: {
			// crawlLinks disabled: content routes are ISR (rendered on-demand at the
			// edge), only `/sitemap.xml` is statically generated at build.
			crawlLinks: false,
			concurrency: 5,
			failOnError: false,
			routes: ["/sitemap.xml"],
			ignore: ["/api/**", "/de/**", "/de"],
		},
		experimental: {
			wasm: true,
		},
		// Cache storage configuration.
		//
		// `cache` is Nitro's AUTOMATIC route/render cache (keys `nitro:routes:*`).
		// It MUST use a driver that never throws on write: Nitro writes the
		// rendered response inside `renderRoute` WITHOUT guarding that write, so
		// any storage error there is unhandled and crashes the whole render
		// (HTTP 500). Netlify Blobs throws "Token expired" on long-lived function
		// instances (the unstorage driver caches the store + its short-lived
		// context token for the instance lifetime), which previously 500'd every
		// cache-miss render. So `cache` stays in-memory. Real cross-instance ISR
		// is handled by Netlify's edge cache (Netlify-CDN-Cache-Control headers +
		// tag purge in /api/revalidate), which is independent of this layer.
		//
		// `sanity` is the cross-deploy Sanity-detail cache, used EXPLICITLY by
		// /api/sanity/detail/[type] — which wraps every Blob op in try/catch, so a
		// Blob failure there only degrades to a live Sanity fetch and never
		// crashes a render. On Netlify it is a site-scoped Blob store; locally LRU.
		storage: {
			cache: { driver: "lru-cache", max: 1000 },
			sanity: process.env.NETLIFY
				? {
						driver: "netlifyBlobs",
						// Named store = site-scoped, persistent across deploys.
						name: "sanity-cache",
						// Strong read-after-write — the driver defaults to "eventual",
						// which made cache writes unreadable on the next request
						// (different Function instance), so the cache appeared cold
						// again on every reload despite being written.
						consistency: "strong",
					}
				: {
						driver: "lru-cache",
						max: 1000,
					},
		},
		// Development storage (filesystem-based)
		devStorage: {
			cache: {
				driver: "fs",
				base: ".cache/nitro",
			},
			sanity: {
				driver: "fs",
				base: ".cache/sanity",
			},
		},
		rollupConfig: {
			external: ["framer-motion"],
			output: {
				globals: {
					"framer-motion": "FramerMotion",
				},
			},
		},
	},

	runtimeConfig: {
		// Server-only secrets — never exposed to the client bundle.
		sanityWebhookSecret: process.env.SANITY_WEBHOOK_SECRET,
		libretimeApiKey: process.env.NUXT_LIBRETIME_API_KEY,
		// Listener accounts and chat both talk to the Show Manager. The chat
		// secret never reaches the browser; the room itself is public.
		managerBaseUrl:
			process.env.NUXT_MANAGER_BASE_URL || "https://air.callshopradio.live",
		accountClientSecret: process.env.NUXT_ACCOUNT_CLIENT_SECRET,
		accountIpSecret: process.env.NUXT_ACCOUNT_IP_SECRET,
		accountAllowedOrigins: process.env.NUXT_ACCOUNT_ALLOWED_ORIGINS,
		chatClientSecret: process.env.NUXT_CHAT_CLIENT_SECRET,
		// Server-only SoundCloud API client id; used by the BFF to fetch waveform data.
		soundcloudClientId: process.env.NUXT_SOUNDCLOUD_CLIENT_ID,
		soundcloudClientSecret: process.env.NUXT_SOUNDCLOUD_CLIENT_SECRET,
		videoStatusUrl:
			process.env.NUXT_VIDEO_STATUS_URL ||
			"https://video.callshopradio.live/api/live",
		videoHlsUrl:
			process.env.NUXT_VIDEO_HLS_URL ||
			"https://video.callshopradio.live/hls/live/index.m3u8",
		// Netlify Personal Access Token + Site ID for edge cache purge (tag-based).
		// Optional — webhook still clears local Nitro LRU even when these are unset.
		netlifyPurgeToken: process.env.NETLIFY_PURGE_TOKEN,
		netlifySiteId: process.env.NETLIFY_SITE_ID,
		public: {
			baseUrl: process.env.NUXT_PUBLIC_SITE_URL,
			// Self-hosted Umami. The script is only injected after the visitor
			// accepts the "analytics" cookie category (see umami.client.ts).
			umamiHost: process.env.NUXT_PUBLIC_UMAMI_HOST,
			umamiId: process.env.NUXT_PUBLIC_UMAMI_ID,
			umamiDomains: process.env.NUXT_PUBLIC_UMAMI_DOMAINS,
			// Public chat. Off unless explicitly enabled; dev always shows it.
			chatEnabled: process.env.NUXT_PUBLIC_CHAT_ENABLED === "1",
			// Use the real Manager room instead of the local mock.
			chatReal: process.env.NUXT_PUBLIC_CHAT_REAL === "1",
			streamUrl:
				process.env.NUXT_PUBLIC_STREAM_URL ||
				"https://stream.callshopradio.live/radio.mp3",
			streamFallbackUrl:
				process.env.NUXT_PUBLIC_STREAM_FALLBACK_URL ||
				"https://icecast.callshopradio.com/callshopradio",
		},
	},

	// Note: vue-ssr-carousel should be added to modules array if still needed

	build: {
		// Transpiling rxjs also excludes it from Vite's dependency pre-bundling,
		// which served ~180 individual rxjs modules in dev (~10s load). Keep it
		// for production builds only.
		transpile: process.env.NODE_ENV === "production" ? ["rxjs"] : [],
	},

	vite: {
		build: {
			chunkSizeWarningLimit: 1000,
			rollupOptions: {
				onwarn(warning, warn) {
					// Suppress "use client" warnings from framer-motion
					if (
						warning.code === "MODULE_LEVEL_DIRECTIVE" &&
						warning.message.includes("use client")
					) {
						return;
					}
					warn(warning);
				},
			},
		},
		optimizeDeps: {
			include: [
				"vue",
				"vue-router",
				"@sanity/client",
				"@sanity/image-url",
				"@portabletext/vue",
				"embla-carousel-vue",
				"groq",
				"hls.js",
				"plyr",
				"vanilla-cookieconsent",
			],
		},
		ssr: {
			noExternal: [
				// Include framer-motion in SSR bundle to avoid directive warnings
				"framer-motion",
			],
		},
	},

	routeRules: {
		// Outside `main` every response tells crawlers to stay away (see `indexable`).
		...(indexable ? {} : { "/**": { headers: { "X-Robots-Tag": noindex } } }),

		// === Account pages: never cached, always SSR (personal data) ===
		"/konto": {
			isr: false,
			prerender: false,
			ssr: true,
			headers: {
				"Cache-Control": "no-store, must-revalidate",
				"Netlify-CDN-Cache-Control": "no-store",
			},
		},
		"/konto/**": {
			isr: false,
			prerender: false,
			ssr: true,
			headers: {
				"Cache-Control": "no-store, must-revalidate",
				"Netlify-CDN-Cache-Control": "no-store",
			},
		},
		"/de/konto": {
			isr: false,
			prerender: false,
			ssr: true,
			headers: {
				"Cache-Control": "no-store, must-revalidate",
				"Netlify-CDN-Cache-Control": "no-store",
			},
		},
		"/de/konto/**": {
			isr: false,
			prerender: false,
			ssr: true,
			headers: {
				"Cache-Control": "no-store, must-revalidate",
				"Netlify-CDN-Cache-Control": "no-store",
			},
		},
		// Invitations carry a single-use token: never cached, never indexed,
		// never prerendered. Both locale prefixes exist (prefix_except_default).
		"/einladung/**": {
			isr: false,
			prerender: false,
			ssr: true,
			headers: {
				"Cache-Control": "no-store, must-revalidate",
				"Netlify-CDN-Cache-Control": "no-store",
				"X-Robots-Tag": "noindex, nofollow",
			},
		},
		"/de/einladung/**": {
			isr: false,
			prerender: false,
			ssr: true,
			headers: {
				"Cache-Control": "no-store, must-revalidate",
				"Netlify-CDN-Cache-Control": "no-store",
				"X-Robots-Tag": "noindex, nofollow",
			},
		},
		"/api/account/**": {
			cors: false,
			headers: {
				"Cache-Control": "no-store",
				"Netlify-CDN-Cache-Control": "no-store",
			},
		},

		// Contact is gone; its content lives in the footer.
		"/contact": { redirect: { to: "/", statusCode: 301 } },
		"/de/contact": { redirect: { to: "/de", statusCode: 301 } },

		// Shop was renamed to Merch; old links keep working.
		"/shop": { redirect: { to: "/merch", statusCode: 301 } },
		"/de/shop": { redirect: { to: "/de/merch", statusCode: 301 } },

		// === Sitemap (generated at build time) ===
		"/sitemap.xml": { prerender: true },

		// === Content pages (ISR on Netlify Edge, tag-based invalidation via /api/revalidate) ===
		"/": { isr: true, headers: { "Netlify-Cache-Tag": "home" } },
		"/pool": { isr: true, headers: { "Netlify-Cache-Tag": "pool" } },
		"/pool/**": { isr: true, headers: { "Netlify-Cache-Tag": "pool" } },
		"/shows": { isr: true, headers: { "Netlify-Cache-Tag": "shows" } },
		"/shows/**": { isr: true, headers: { "Netlify-Cache-Tag": "shows" } },
		"/words": { isr: true, headers: { "Netlify-Cache-Tag": "words" } },
		"/words/**": { isr: true, headers: { "Netlify-Cache-Tag": "words" } },
		"/schedule": { isr: true, headers: { "Netlify-Cache-Tag": "schedule" } },

		// === Search (client-side only, no pre-rendering) ===
		"/search": { ssr: false },
		"/de/search": { ssr: false },

		// === API routes ===
		"/api/**": { cors: true },
	},

	compatibilityDate: "2024-12-19",

	hooks: {
		// Register every `page`-document slug as an ISR route at build time so
		// editorial pages share the edge-cache + webhook-invalidation model used
		// by shows/words/pool. Without this they fall through to uncached SSR.
		async "nitro:config"(nitroConfig) {
			const slugs = await getPageSlugs();
			nitroConfig.routeRules ||= {};
			for (const slug of slugs) {
				// Account and invitation pages must never inherit a CMS page's
				// ISR rule.
				if (
					slug === "konto" ||
					slug.startsWith("konto/") ||
					slug.startsWith("de/konto") ||
					slug === "einladung" ||
					slug.startsWith("einladung/") ||
					slug.startsWith("de/einladung") ||
					// Contact is gone; the redirect rule below must not be
					// overwritten by the CMS page ISR rule.
					slug === "contact" ||
					slug === "de/contact" ||
					// Shop was renamed to Merch; same reason: the redirect
					// from routeRules has to win over a CMS ISR rule.
					slug === "shop" ||
					slug === "de/shop"
				)
					continue;
				nitroConfig.routeRules[`/${slug}`] = {
					isr: true,
					headers: { "Netlify-Cache-Tag": "page" },
				};
			}
		},
	},
});
