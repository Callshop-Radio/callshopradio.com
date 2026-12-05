<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useMainStore } from "~/stores/mainStore";
import type { ContentItem, Tag } from "~/types/sanity";
import { tagSlug } from "~/utils/tagSlug";
import {
	ARTICLE_COUNT_QUERY,
	ARTICLE_LIST_QUERY,
	POOL_COUNT_QUERY,
	POOL_LIST_QUERY,
	SET_COUNT_QUERY,
	SET_LIST_QUERY,
	SHOW_COUNT_QUERY,
	SHOW_LIST_QUERY,
} from "~~/queries/module.queries";

const { locale: _locale } = useI18n();
const localePath = useLocalePath();
const mainStore = useMainStore();

const { getItemImage } = useContentImage();
const { getSoundcloudArtwork, playTrack } = useSoundcloudArtwork();
const { navigateToTagSearch } = useTagNavigation();
const { track } = useAnalytics();
const route = useRoute();
const router = useRouter();

const props = defineProps({
	module: { type: Object, required: true },
});

// ==================== CONSTANTS ====================
const MAIN_CITIES = ["Düsseldorf", "Leipzig", "Vienna"];
const ITEMS_PER_PAGE = 9;
const GRID_COLUMN_OPTIONS = [3, 4, 5, 6];

// Color mapping for different content types
const CONTENT_TYPE_COLORS = {
	sets: "pink",
	shows: "pink",
	words: "green",
	pool: "blue",
	persons: "blue",
	venues: "blue",
	all: "blue",
} as const;

// ==================== STATE ====================
const activeFilters = ref(new Set<string>());
const activeGenres = ref(new Set<string>());
const activeSubGenres = ref(new Set<string>());
const expandedGenres = ref(new Set<string>());
const isOtherCitiesActive = ref(false);
// Pool/Words: several tag groups can be open at once, like the genre cloud.
const expandedTagTypes = ref(new Set<string>());
const showFilters = ref(true);
const showMobileFilters = ref(false);
const mobileSheetActive = ref(false);
const mobileSheetDragY = ref(0);
const mobileSheetDragging = ref(false);
const mobileSheetHeight = ref(0);
let mobileSheetCloseTimer: ReturnType<typeof setTimeout> | null = null;
let mobileDragStartY = 0;
let mobileDragMode: "open" | "close" | null = null;
let mobileDragMoved = false;
const sortMode = ref<"new" | "shuffle" | "alpha">("new");
// Shared across grids and client-side navigations. Defaults to the existing
// three-column layout on the server; changing it only affects desktop.
const gridColumns = useState<number>("content-grid-columns", () => 3);
const activeGridColumns = computed(() =>
	GRID_COLUMN_OPTIONS.includes(gridColumns.value) ? gridColumns.value : 3,
);
const shuffleSeed = ref(Date.now());
const visibleItemCount = ref(ITEMS_PER_PAGE);
const artworkUrls = ref(new Map<string, string>());
const moduleContainer = ref<HTMLElement | null>(null);
const filterSection = ref<HTMLElement | null>(null);
const filterDockHeight = ref(0);
let filterDockObserver: ResizeObserver | null = null;
const loadMoreSentinel = ref<HTMLElement | null>(null);
const isLoadingMore = ref(false);
let loadMoreObserver: IntersectionObserver | null = null;
let lastFeedScrollCheck = 0;

// ==================== COMPUTED: Content Type ====================
const contentType = computed(() => {
	if (!props.module) return null;
	const type = props.module.type || null;
	if (type === "pool" && props.module.poolContentType) {
		return props.module.poolContentType;
	}
	return type;
});

const categoryType = computed(() => {
	const type = contentType.value;
	if (["persons", "venues", "all"].includes(type)) return "Pool";
	if (type === "sets") return "sets";
	if (type === "shows") return "Shows";
	if (type === "words") return "Words";
	return "";
});

const isPoolContent = computed(() =>
	["pool", "persons", "venues", "all"].includes(contentType.value),
);

const _themeColor = computed(
	() => CONTENT_TYPE_COLORS[contentType.value] || "pink",
);

// ==================== HYBRID DATA LOADING ====================
// Determine if we need to load data ourselves (no pre-loaded items in props)
// Determine if we need to load data ourselves (no pre-loaded items in props OR filtering active)
const forceSelfLoad = ref(false);

// Genre pills on detail pages link to the archive with ?subgenre=<slug>.
// Tags have no Sanity slug yet, so the slug is derived from the title. Several
// values are supported (?subgenre=ambient&subgenre=dub) and resolve to the tag
// ids the filter query expects.
const initialSubgenreSlugs = (
	Array.isArray(route.query.subgenre)
		? route.query.subgenre
		: route.query.subgenre
			? [route.query.subgenre]
			: []
)
	.map((value) => String(value))
	.filter(Boolean);

const availableSubgenres = (
	(props.module?.availableTags?.genres || []) as Array<{
		_id?: string;
		subGenres?: Tag[];
	}>
).flatMap((genre) =>
	(genre.subGenres || []).map((subGenre) => ({
		tag: subGenre,
		parentId: genre._id ?? "",
		slug: tagSlug(
			getI18nLabel(subGenre.title) ||
				(subGenre as { name?: string }).name ||
				"",
		),
	})),
);

const initialSubgenres = availableSubgenres.filter((entry) =>
	initialSubgenreSlugs.includes(entry.slug),
);

// A top-level genre pill links with ?genre=<slug>. Selecting the genre keeps
// its subgenres as one OR bucket (the same bucket a genre click builds).
const initialGenreSlugs = (
	Array.isArray(route.query.genre)
		? route.query.genre
		: route.query.genre
			? [route.query.genre]
			: []
)
	.map((value) => String(value))
	.filter(Boolean);

const availableGenres = (
	(props.module?.availableTags?.genres || []) as Array<
		Tag & { subGenres?: Tag[] }
	>
).map((genre) => ({
	tag: genre,
	slug: tagSlug(
		getI18nLabel(genre.title) || (genre as { name?: string }).name || "",
	),
}));

const initialGenres = availableGenres.filter((entry) =>
	initialGenreSlugs.includes(entry.slug),
);

const initialGenreIds = initialGenres
	.map((entry) => entry.tag._id)
	.filter((id): id is string => Boolean(id));

if (initialGenreIds.length) {
	activeGenres.value = new Set(initialGenreIds);
	expandedGenres.value = new Set(initialGenreIds);
}

if (initialSubgenres.length) {
	const ids = initialSubgenres
		.map((entry) => entry.tag._id)
		.filter((id): id is string => Boolean(id));
	const parentIds = [
		...new Set(
			initialSubgenres
				.map((entry) => entry.parentId)
				.filter((id): id is string => Boolean(id)),
		),
	];

	activeSubGenres.value = new Set(ids);
	activeFilters.value = new Set(ids);
	// Keep a genre that was linked separately (?genre=…&subgenre=…) and add
	// the subgenres' parents. Replacing would drop the explicit genre.
	activeGenres.value = new Set([...initialGenreIds, ...parentIds]);
	expandedGenres.value = new Set([
		...expandedGenres.value,
		...initialGenreIds,
		...parentIds,
	]);
}

// Tag pills on detail pages link with ?tag=<slug>. Genres keep their own
// ?genre/?subgenre parameters; everything else (city, venue, craft, article)
// lands here and becomes a normal filter chip.
const initialTagSlugs = querySlugList(route.query.tag);

const availablePlainTags = Object.values(props.module?.availableTags ?? {})
	.flat()
	.filter((tag): tag is Tag => Boolean(tag && (tag as Tag)._id))
	.filter((tag) => !["tag.genre", "tag.subGenre"].includes(String(tag._type)))
	.map((tag) => ({
		tag,
		slug: tagSlug(
			getI18nLabel(tag.title) || (tag as { name?: string }).name || "",
		),
	}));

const initialPlainTags = availablePlainTags.filter((entry) =>
	initialTagSlugs.includes(entry.slug),
);

if (initialPlainTags.length) {
	const groupFor = (type: string) =>
		type === "tag.city"
			? "cities"
			: type === "tag.musician"
				? "musicians"
				: type === "tag.venue"
					? "venues"
					: type === "tag.crafts"
						? "crafts"
						: type === "tag.article"
							? "articles"
							: "";
	for (const entry of initialPlainTags) {
		activeFilters.value.add(entry.tag._id);
		const group = groupFor(String(entry.tag._type));
		if (group) expandedTagTypes.value.add(group);
	}
}

function querySlugList(raw: unknown): string[] {
	return (Array.isArray(raw) ? raw : raw ? [raw] : [])
		.map((value) => String(value))
		.filter(Boolean);
}

// Keep the URL in sync with the selection, so a filtered view can be linked
// and several genres/subgenres survive a reload.
watch(
	[activeGenres, activeSubGenres, activeFilters],
	([genres, subgenres]) => {
		const subgenreSlugs = [...subgenres]
			.map(
				(id) => availableSubgenres.find((entry) => entry.tag._id === id)?.slug,
			)
			.filter((slug): slug is string => Boolean(slug));

		// A genre that is only active because one of its subgenres is selected
		// must not be written to the URL as well.
		const genreSlugs = [...genres]
			.filter((id) => !hasSelectedSubgenres(id))
			.map((id) => availableGenres.find((entry) => entry.tag._id === id)?.slug)
			.filter((slug): slug is string => Boolean(slug));

		const currentSubgenres = querySlugList(route.query.subgenre);
		const currentGenres = querySlugList(route.query.genre);

		const tagSlugs = [...activeFilters.value]
			.map(
				(id) => availablePlainTags.find((entry) => entry.tag._id === id)?.slug,
			)
			.filter((slug): slug is string => Boolean(slug));
		const currentTags = querySlugList(route.query.tag);

		if (
			currentSubgenres.join("\u0000") === subgenreSlugs.join("\u0000") &&
			currentGenres.join("\u0000") === genreSlugs.join("\u0000") &&
			currentTags.join("\u0000") === tagSlugs.join("\u0000")
		)
			return;

		router.replace({
			query: {
				...route.query,
				genre: genreSlugs.length ? genreSlugs : undefined,
				subgenre: subgenreSlugs.length ? subgenreSlugs : undefined,
				tag: tagSlugs.length ? tagSlugs : undefined,
			},
		});
	},
	{ deep: true },
);

// A tag pill jumps into the archive; the reader wants the filtered list, not
// the masthead again, so the filter area lands right under the fixed header.
onMounted(() => {
	if (!initialTagSlugs.length) return;
	window.setTimeout(() => {
		const target =
			filterSection.value ??
			(document.querySelector(".module-section") as HTMLElement | null);
		if (!target) return;
		const rect = target.getBoundingClientRect();
		const headerOffset = 67.2 + 58 + 12;
		window.scrollTo({
			top: window.scrollY + rect.top - headerOffset,
			behavior: "smooth",
		});
	}, 250);
});

const needsSelfLoad = computed(() => {
	if (forceSelfLoad.value) return true;
	if (!props.module) return false;
	const { type, poolItems, setItems, showItems, articleItems } = props.module;

	const hasItems = {
		pool: poolItems?.length > 0,
		sets: setItems?.length > 0,
		shows: showItems?.length > 0,
		words: articleItems?.length > 0,
	};

	return !hasItems[type];
});

// Self-loaded items state
// selfLoadedCount uses useState so the SSR-computed count survives
// hydration (a plain ref(0) would reset on the client and cause hydration
// mismatches in the `hasMoreItems` template branch).
const selfLoadedCountKey = `module-content-grid-count-${
	props.module?._key || props.module?.type
}-${props.module?.poolContentType || "default"}`;
const selfLoadedCount = useState<number>(selfLoadedCountKey, () => 0);
const isLoadingSelf = ref(false);
const selfLoadPage = ref(1);
const SELF_LOAD_PER_PAGE = ITEMS_PER_PAGE;

// Map module type to query type
const getModuleQueryType = computed(() => {
	if (!props.module) return null;
	const type = props.module.type;
	if (type === "pool") return "pool";
	if (type === "sets") return "sets";
	if (type === "shows") return "shows";
	if (type === "words") return "words";
	return null;
});

// Build query config for SSR-compatible data fetching
// Build query config for SSR-compatible data fetching
const buildQueryConfig = () => {
	const type = getModuleQueryType.value;
	if (!type) return null;

	const start = (selfLoadPage.value - 1) * SELF_LOAD_PER_PAGE;
	const end = selfLoadPage.value * SELF_LOAD_PER_PAGE;

	// Prepare filters
	const filterTags: string[] = [];
	const filterOrTags: string[][] = [];

	// 1. Handle Active Filters. Cities, article tags and mood tags form one
	// OR group each; the groups are ANDed. Subgenres stay required (AND).
	// The guard also keeps the first unfiltered fetch from touching
	// categorizedTags before it is initialised during setup.
	if (activeFilters.value.size > 0) {
		const { cities, otherTags, required } = activeFilterGroups.value;
		filterTags.push(...required);
		if (cities.length > 0) filterOrTags.push(cities);
		if (otherTags.length > 0) filterOrTags.push(otherTags);
	}

	// 2. Handle Genres/Subgenres
	// Subgenres live in activeFilters and are ANDed by buildModuleQuery, so
	// selecting e.g. Jazz + Library requires both tags (not either one).
	// A genre that has a selected subgenre is overridden by those subgenres and
	// must not add its own OR bucket. Genres without selected subgenres stay one
	// OR group (genre + all of its subgenres).
	if (activeGenres.value.size > 0) {
		const genreOrGroup: string[] = [];
		activeGenres.value.forEach((genreId) => {
			const genre = categorizedTags.value.genres.find(
				(g: Tag & { subGenres?: Tag[] }) => g._id === genreId,
			);
			if (!genre) return;
			const hasSelectedSub = (genre.subGenres || []).some((subGenre: Tag) =>
				activeSubGenres.value.has(subGenre._id),
			);
			if (hasSelectedSub) return;
			genreOrGroup.push(genreId);
			genre.subGenres?.forEach((subGenre: Tag) => {
				genreOrGroup.push(subGenre._id);
			});
		});
		if (genreOrGroup.length > 0) {
			filterOrTags.push(genreOrGroup);
		}
	}

	const params: Record<string, unknown> = {
		start,
		end,
		filterTags,
		filterOrTags,
	};

	switch (type) {
		case "sets":
			return { query: SET_LIST_QUERY, countQuery: SET_COUNT_QUERY, params };
		case "pool": {
			const poolType = props.module.poolContentType;
			params.types =
				poolType === "all"
					? ["person", "venue"]
					: poolType === "persons"
						? ["person"]
						: poolType === "venues"
							? ["venue"]
							: ["person", "venue"];
			return { query: POOL_LIST_QUERY, countQuery: POOL_COUNT_QUERY, params };
		}
		case "shows":
			return { query: SHOW_LIST_QUERY, countQuery: SHOW_COUNT_QUERY, params };
		case "words":
			return {
				query: ARTICLE_LIST_QUERY,
				countQuery: ARTICLE_COUNT_QUERY,
				params,
			};
		default:
			return null;
	}
};

// SSR-compatible data loading with useAsyncData
const { data: selfLoadedItems, pending: isLoadingInitial } = await useAsyncData(
	`module-content-grid-${props.module?._key || props.module?.type}-${
		props.module?.poolContentType || "default"
	}${
		initialSubgenres.length || initialGenres.length
			? `-${[...initialGenreSlugs, ...initialSubgenreSlugs].join("_")}`
			: ""
	}`,
	async () => {
		if (!needsSelfLoad.value) return [];

		// Safety check for query config
		const config = buildQueryConfig();
		if (!config) return [];

		try {
			const sanity = useSanity();
			// Increase timeout or handle slow connections if needed, but default fetch should be okay.
			// We wrap in try/catch to ensure page doesn't crash on one module failure.
			const [items, count] = await Promise.all([
				sanity.fetch(config.query, config.params),
				sanity.fetch(config.countQuery, config.params),
			]);

			if (typeof count === "number") {
				selfLoadedCount.value = count;
			}

			return items || [];
		} catch (error) {
			console.error("[ModuleContentGrid] SSR Data Fetch Error:", error);
			// Return empty array on error so page can still render other parts
			return [];
		}
	},
	{
		default: () => [],
		lazy: false,
	},
);

// Function to load more content (client-side only for pagination)
// Function to load content based on current filters/page
async function fetchActiveContent(reset = false) {
	const config = buildQueryConfig();
	if (!config) return;

	isLoadingSelf.value = true;
	if (reset) {
		selfLoadPage.value = 1;
		config.params.start = 0;
		config.params.end = SELF_LOAD_PER_PAGE;
		// We are entering filtered mode
		forceSelfLoad.value = true;
	}

	try {
		const sanity = useSanity();
		// Use the dynamic buildModuleQuery from queries file to construct the final query
		// Note: We need to import buildModuleQuery logic or use the strings provided.
		// However, buildQueryConfig currently returns static strings.
		// We updated module.queries.ts to export buildModuleQuery which returns the object.
		// Let's use buildModuleQuery directly instead of local switch if possible,
		// OR update buildQueryConfig to call buildModuleQuery?
		// Let's use the local switch result and inject logic here?
		// NO, the updated module queries rely on `buildModuleQuery` to assemble the GROQ.

		// RE-IMPORT from module.queries.ts
		const { buildModuleQuery } = await import("~~/queries/module.queries");

		const queryData = buildModuleQuery(
			getModuleQueryType.value as "sets" | "pool" | "shows" | "words",
			{
				start: config.params.start,
				end: config.params.end,
				contentType: config.params.types,
				filterTags: config.params.filterTags,
				filterOrTags: config.params.filterOrTags,
			},
		);

		const [items, count] = await Promise.all([
			sanity.fetch(queryData.query, queryData.params),
			sanity.fetch(queryData.countQuery, queryData.params),
		]);

		if (typeof count === "number") {
			selfLoadedCount.value = count;
		}

		if (reset) {
			selfLoadedItems.value = items || [];
		} else {
			if (selfLoadedItems.value) {
				selfLoadedItems.value = [...selfLoadedItems.value, ...(items || [])];
			}
		}
	} catch (error) {
		console.error("[ModuleContentGrid] Error fetching content:", error);
	} finally {
		isLoadingSelf.value = false;
	}
}

// Function to load more content (client-side only for pagination)
async function loadMoreSelfContent() {
	if (isLoadingSelf.value) return;
	selfLoadPage.value++;
	await fetchActiveContent(false);
}

// Watchers for filtering
watch(
	[activeFilters, activeGenres, activeSubGenres],
	() => {
		// Debounce could be added here if needed
		fetchActiveContent(true);
	},
	{ deep: true },
);

// Load more self-loaded items (renamed for clarity)
async function _loadMoreSelfItems() {
	if (isLoadingSelf.value) return;
	const currentItems = selfLoadedItems.value || [];
	if (currentItems.length >= selfLoadedCount.value) return;
	await loadMoreSelfContent();
}

// ==================== COMPUTED: Items ====================
// ==================== COMPUTED: Items ====================
const allItems = computed(() => {
	if (!props.module) return [];

	// If we're self-loading (either initial empty or filtered), return self-loaded items
	if (needsSelfLoad.value) {
		return selfLoadedItems.value;
	}

	// Otherwise use props data (existing behavior)
	const {
		type,
		poolItems,
		setItems,
		showItems,
		articleItems,
		poolContentType,
	} = props.module;

	const itemsMap = {
		pool: () => filterPoolItems(poolItems || [], poolContentType),
		sets: () => setItems || [],
		shows: () => showItems || [],
		words: () => articleItems || [],
	};

	return itemsMap[type]?.() || [];
});

function filterPoolItems(items: ContentItem[], contentType: string) {
	if (!items?.length) return [];
	const typeMap = {
		persons: "person",
		venues: "venue",
		all: ["venue", "person"],
	};
	const allowedTypes = typeMap[contentType];
	if (!allowedTypes) return items;
	return items.filter((item) =>
		Array.isArray(allowedTypes)
			? allowedTypes.includes(item._type)
			: item._type === allowedTypes,
	);
}

// ==================== COMPUTED: Tags ====================
// ==================== COMPUTED: Tags ====================
const _getUsedTagIdsInItems = computed(() => {
	// DEPRECATED: We now show all available tags regardless of content
	// Keeping this function only if other logic needed it, but clearing it out
	// to avoid confusion.
	return new Set<string>();
});

function _collectTagIds(tags: Tag[] | undefined, set: Set<string>) {
	if (!Array.isArray(tags)) return;
	tags.forEach((tag) => {
		if (tag?._id) set.add(tag._id);
	});
}

const categorizedTags = computed(() => {
	const availableTags = props.module?.availableTags;
	if (!availableTags) return { genres: [], cities: [], global: [], mood: [] };

	// Return full available tags without filtering
	const genres = (availableTags.genres || []).map(
		(genre: Tag & { subGenres?: Tag[] }) => {
			// Always include subgenres
			return { ...genre, subGenres: genre.subGenres || [] };
		},
	);

	return {
		genres,
		cities: availableTags.cities || [],
		global: availableTags.global || [],
		mood: availableTags.mood || [],
	};
});

// Active filters are split into facets: cities, article/mood tags and
// subgenres. Values inside a facet are ORed, the facets themselves are ANDed.
const activeFilterGroups = computed(() => {
	const cityIds = new Set<string>(
		(categorizedTags.value.cities || []).map((city: Tag) => city._id),
	);
	const subGenreIds = new Set<string>();
	(categorizedTags.value.genres || []).forEach((genre) => {
		(genre.subGenres || []).forEach((subGenre: Tag) => {
			subGenreIds.add(subGenre._id);
		});
	});

	const cities: string[] = [];
	const otherTags: string[] = [];
	const required: string[] = [];
	let othersSelected = false;

	activeFilters.value.forEach((filterId) => {
		if (filterId === "others") {
			othersSelected = true;
			return;
		}
		if (activeSubGenres.value.has(filterId) || subGenreIds.has(filterId)) {
			required.push(filterId);
			return;
		}
		if (cityIds.has(filterId)) {
			cities.push(filterId);
			return;
		}
		otherTags.push(filterId);
	});

	if (othersSelected) {
		(categorizedTags.value.cities || [])
			.filter((city: Tag) => !isMainCity({ title: city.title }))
			.forEach((city: Tag) => {
				cities.push(city._id);
			});
	}

	return {
		cities: [...new Set(cities)],
		otherTags: [...new Set(otherTags)],
		required: [...new Set(required)],
	};
});

type GenreCloudItem =
	| { kind: "genre"; genre: Tag & { subGenres: Tag[] } }
	| { kind: "subgenre"; subGenre: Tag; pearlIndex: number };

function hasSelectedSubgenres(genreId: string): boolean {
	const genre = categorizedTags.value.genres.find(
		(g: Tag & { subGenres?: Tag[] }) => g._id === genreId,
	);
	return (genre?.subGenres || []).some((subGenre: Tag) =>
		activeSubGenres.value.has(subGenre._id),
	);
}

// One flat, ordered list: every genre followed by its subgenres when expanded.
// A collapsed genre still keeps its selected subgenres in the cloud, so a
// subgenre filter survives collapsing its parent. The flex container wraps this
// list, so the following genres continue directly behind the inserted subgenres.
const genreCloud = computed<GenreCloudItem[]>(() => {
	const items: GenreCloudItem[] = [];
	for (const genre of categorizedTags.value.genres) {
		items.push({ kind: "genre", genre });
		const selectedSubs = (genre.subGenres || []).filter((subGenre: Tag) =>
			activeSubGenres.value.has(subGenre._id),
		);
		const visibleSubs = expandedGenres.value.has(genre._id)
			? genre.subGenres || []
			: selectedSubs;
		visibleSubs.forEach((subGenre: Tag, pearlIndex: number) => {
			items.push({ kind: "subgenre", subGenre, pearlIndex });
		});
	}
	return items;
});

function handleGenreCloudClick(item: GenreCloudItem) {
	if (item.kind === "genre") {
		toggleGenreFilter(item.genre._id);
		return;
	}
	toggleSubGenreFilter(item.subGenre._id);
}

function cloudItemKey(item: GenreCloudItem) {
	return item.kind === "genre" ? item.genre._id : item.subGenre._id;
}

function cloudItemTitle(item: GenreCloudItem) {
	return item.kind === "genre" ? item.genre.title : item.subGenre.title;
}

function cloudItemActive(item: GenreCloudItem) {
	if (item.kind === "genre") {
		return (
			activeGenres.value.has(item.genre._id) &&
			!hasSelectedSubgenres(item.genre._id)
		);
	}
	return activeSubGenres.value.has(item.subGenre._id);
}

function cloudItemOverridden(item: GenreCloudItem) {
	return (
		item.kind === "genre" &&
		activeGenres.value.has(item.genre._id) &&
		hasSelectedSubgenres(item.genre._id)
	);
}

function cloudItemExpanded(item: GenreCloudItem) {
	return item.kind === "genre" && expandedGenres.value.has(item.genre._id);
}

function cloudItemStyle(
	item: GenreCloudItem,
): Record<string, string | number> | undefined {
	return item.kind === "subgenre"
		? { "--pearl-index": item.pearlIndex }
		: undefined;
}

const availableTags = computed(() => {
	if (!props.module?.availableTags) return [];
	// Return all tags flattened
	return Object.values(props.module.availableTags)
		.flat()
		.filter((tag: Tag) => tag?._id);
});

const poolTags = computed(() => {
	const tags = availableTags.value;
	const byType = (type: string) => tags.filter((t: Tag) => t._type === type);
	return {
		cities: byType("tag.city"),
		musicians: byType("tag.musician"),
		venues: byType("tag.venue"),
		crafts: byType("tag.crafts"),
		articles: byType("tag.article"),
	};
});

/**
 * Pool and Words show their tags as the same chain the genre filter uses:
 * a group pill followed inline by its tags while it is open. The groups are
 * the tag types for now; when a pool/word tag gains real children, only this
 * list has to learn about them.
 */
const poolTagGroups = computed(() => {
	const groups = [
		{ key: "cities", title: "Cities", tags: poolTags.value.cities },
		{ key: "musicians", title: "Musicians", tags: poolTags.value.musicians },
		{ key: "venues", title: "Venues", tags: poolTags.value.venues },
		{ key: "crafts", title: "Crafts", tags: poolTags.value.crafts },
		{ key: "articles", title: "Words", tags: poolTags.value.articles },
	];
	// Words only ever has article tags; pool never shows them.
	const relevant =
		contentType.value === "words"
			? groups.filter((group) => group.key === "articles")
			: groups.filter((group) => group.key !== "articles");
	return relevant.filter((group) => group.tags.length > 0);
});

type PoolTagCloudItem =
	| { kind: "group"; key: string; title: string; tags: Tag[] }
	| { kind: "tag"; tag: Tag; pearlIndex: number; plain?: boolean };

const poolTagCloud = computed<PoolTagCloudItem[]>(() => {
	const items: PoolTagCloudItem[] = [];
	const groups = poolTagGroups.value;
	// With a single group (words today) a chevron would open the same list it
	// hides, so the tags render flat; a second group turns it into a chain.
	const singleGroup = groups.length === 1;
	for (const group of groups) {
		if (!singleGroup) items.push({ kind: "group", ...group });
		// A closed group still keeps its selected tags visible, so a filter is
		// never hidden behind a collapsed parent.
		const selected = group.tags.filter((tag: Tag) =>
			activeFilters.value.has(tag._id),
		);
		const visible =
			singleGroup || expandedTagTypes.value.has(group.key)
				? group.tags
				: selected;
		visible.forEach((tag: Tag, pearlIndex: number) => {
			items.push({ kind: "tag", tag, pearlIndex, plain: singleGroup });
		});
	}
	return items;
});

function poolCloudItemKey(item: PoolTagCloudItem) {
	return item.kind === "group" ? `group:${item.key}` : item.tag._id;
}

function poolCloudItemTitle(item: PoolTagCloudItem) {
	if (item.kind === "group") return item.title;
	const tag = item.tag as Tag & { name?: string };
	return getTagTitle(tag.title) || tag.name || "";
}

function poolCloudItemExpanded(item: PoolTagCloudItem) {
	return item.kind === "group" && expandedTagTypes.value.has(item.key);
}

function poolCloudItemOverridden(item: PoolTagCloudItem) {
	return (
		item.kind === "group" &&
		item.tags.some((tag: Tag) => activeFilters.value.has(tag._id))
	);
}

function poolCloudItemStyle(
	item: PoolTagCloudItem,
): Record<string, string | number> | undefined {
	return item.kind === "tag" ? { "--pearl-index": item.pearlIndex } : undefined;
}

function handlePoolCloudClick(item: PoolTagCloudItem) {
	if (item.kind === "group") {
		toggleFilterType(item.key);
		return;
	}
	toggleFilter(item.tag._id);
}

/** A tag on a pool card is also a shortcut into the pool filter. */
function applyCardTagFilter(tag: Tag) {
	if (!tag?._id) return;
	toggleFilter(tag._id);
}

// ==================== TAG HELPERS ====================
function getItemTags(item: ContentItem, type?: string): Tag[] {
	const tags: Tag[] = [];
	const addTags = (source: Tag[] | undefined) => {
		if (!Array.isArray(source)) return;
		source.forEach((tag) => {
			if (
				tag &&
				(!type || tag._type === type) &&
				!tags.some((t) => t._id === tag._id)
			) {
				tags.push(tag);
			}
		});
	};
	addTags(item.tags);
	addTags(item.parentShow?.tags);
	return tags;
}

const getItemCityTags = (item: ContentItem) => getItemTags(item, "tag.city");
const getItemNonCityTags = (item: ContentItem) =>
	(item.tags || []).filter((t: Tag) => t._type !== "tag.city");

function getTagTitle(title: Tag["title"]): string {
	return getI18nLabel(title);
}

function isMainCity(cityTag: Tag): boolean {
	if (!cityTag?.title) return false;
	const cityName = getTagTitle(cityTag.title);
	return MAIN_CITIES.includes(cityName);
}

function getTagCategory(tagId: string): string {
	if (tagId === "others") return "city";
	const { cities, genres, mood } = categorizedTags.value;
	if (cities.some((t: Tag) => t._id === tagId)) return "city";
	if (genres.some((t: Tag) => t._id === tagId)) return "genre";
	for (const genre of genres) {
		if (genre.subGenres?.some((t: Tag) => t._id === tagId)) return "subGenre";
	}
	if (mood?.some((t: Tag) => t._id === tagId)) return "mood";

	const tag = availableTags.value.find((t: Tag) => t._id === tagId);
	const typeMap: Record<string, string> = {
		"tag.musician": "musician",
		"tag.venue": "venue",
		"tag.crafts": "crafts",
		"tag.article": "article",
	};
	return typeMap[tag?._type] || "global";
}

function getTagNameById(tagId: string): string {
	if (tagId === "others") return "Elsewhere";

	const searchSources = [
		categorizedTags.value.cities,
		categorizedTags.value.genres,
		categorizedTags.value.mood,
		categorizedTags.value.global,
		...categorizedTags.value.genres.map(
			(g: Tag & { subGenres?: Tag[] }) => g.subGenres || [],
		),
		availableTags.value,
	];

	for (const source of searchSources) {
		const found = source?.find?.((t: Tag) => t._id === tagId);
		if (found) return getTagTitle(found.title);
	}
	return "Unknown Filter";
}

// ==================== FILTER LOGIC ====================
// History to track the order of applied filters for "Remove last filter" functionality
type FilterAction = { type: "filter" | "genre" | "subGenre"; id: string };
const filterHistory = ref<FilterAction[]>([]);

function addToHistory(type: "filter" | "genre" | "subGenre", id: string) {
	// Remove if exists to ensure unique and move to end (though usually we toggle off before re-adding)
	const index = filterHistory.value.findIndex(
		(f) => f.type === type && f.id === id,
	);
	if (index > -1) filterHistory.value.splice(index, 1);
	filterHistory.value.push({ type, id });
}

function removeFromHistory(type: "filter" | "genre" | "subGenre", id: string) {
	const index = filterHistory.value.findIndex(
		(f) => f.type === type && f.id === id,
	);
	if (index > -1) filterHistory.value.splice(index, 1);
}

function removeLastFilter() {
	// Try to remove from activeFilters (Tags) first
	if (activeFilters.value.size > 0) {
		const lastFilter = [...activeFilters.value].pop();
		if (lastFilter) toggleFilter(lastFilter);
		return;
	}

	// Then SubGenres
	if (activeSubGenres.value.size > 0) {
		const lastSub = [...activeSubGenres.value].pop();
		if (lastSub) toggleSubGenreFilter(lastSub);
		return;
	}

	// Then Genres
	if (activeGenres.value.size > 0) {
		const lastGenre = [...activeGenres.value].pop();
		if (lastGenre) toggleGenreFilter(lastGenre);
		return;
	}

	// Fallback cleanup
	if (filterHistory.value.length > 0) {
		filterHistory.value = [];
	}
}

function toggleFilter(tagId: string) {
	const isActive = activeFilters.value.has(tagId);

	track("filter_apply", {
		filter_type: getTagCategory(tagId),
		filter_value: tagId,
		filter_label: getTagNameById(tagId),
		action: isActive ? "remove" : "add",
		page: route.path,
	});

	if (isActive) {
		activeFilters.value.delete(tagId);
		removeFromHistory("filter", tagId);

		if (getTagCategory(tagId) === "subGenre") {
			activeSubGenres.value.delete(tagId);
			removeFromHistory("subGenre", tagId);
		}
		if (tagId === "others") isOtherCitiesActive.value = false;
	} else {
		activeFilters.value.add(tagId);
		addToHistory("filter", tagId);

		if (tagId === "others") isOtherCitiesActive.value = true;
	}

	visibleItemCount.value = ITEMS_PER_PAGE;
}

function toggleGenreFilter(genreId: string) {
	const isExpanded = expandedGenres.value.has(genreId);
	const hasSelectedSubs = hasSelectedSubgenres(genreId);
	const wasActive = activeGenres.value.has(genreId);

	track("filter_apply", {
		filter_type: "genre",
		filter_value: genreId,
		filter_label: getTagNameById(genreId),
		action: isExpanded ? "collapse" : "expand",
		page: route.path,
	});

	if (isExpanded) {
		expandedGenres.value.delete(genreId);
		// Selected subgenres stay in the cloud and stay active. Collapsing only
		// hides the unselected subgenres; the parent keeps its overridden state.
		// Without selected subgenres, collapsing also removes the genre filter.
		if (!hasSelectedSubs) {
			activeGenres.value.delete(genreId);
			removeFromHistory("genre", genreId);
		}
	} else {
		expandedGenres.value.add(genreId);
		if (!wasActive) {
			activeGenres.value.add(genreId);
			addToHistory("genre", genreId);
		}
	}
	visibleItemCount.value = ITEMS_PER_PAGE;
}

function toggleSubGenreFilter(subGenreId: string) {
	const isActive = activeSubGenres.value.has(subGenreId);
	const parentGenre = categorizedTags.value.genres.find(
		(genre: Tag & { subGenres?: Tag[] }) =>
			(genre.subGenres || []).some(
				(subGenre: Tag) => subGenre._id === subGenreId,
			),
	);
	const parentId = parentGenre?._id;

	track("filter_apply", {
		filter_type: "subgenre",
		filter_value: subGenreId,
		filter_label: getTagNameById(subGenreId),
		action: isActive ? "remove" : "add",
		page: route.path,
	});

	if (isActive) {
		activeSubGenres.value.delete(subGenreId);
		removeFromHistory("subGenre", subGenreId);
		activeFilters.value.delete(subGenreId);
		removeFromHistory("filter", subGenreId);

		if (parentId && !hasSelectedSubgenres(parentId)) {
			// No selected subgenre is left. If the parent is collapsed there is
			// nothing left to represent the override, so drop the parent filter
			// too. While expanded, the parent becomes a normal genre bucket.
			if (!expandedGenres.value.has(parentId)) {
				activeGenres.value.delete(parentId);
				removeFromHistory("genre", parentId);
			}
		}
	} else {
		activeSubGenres.value.add(subGenreId);
		addToHistory("subGenre", subGenreId);
		activeFilters.value.add(subGenreId);
		addToHistory("filter", subGenreId);

		if (parentId && !activeGenres.value.has(parentId)) {
			activeGenres.value.add(parentId);
			addToHistory("genre", parentId);
		}
	}
	visibleItemCount.value = ITEMS_PER_PAGE;
}

function toggleFilterType(type: string) {
	const isActive = expandedTagTypes.value.has(type);

	track("filter_apply", {
		filter_type: "pool_type",
		filter_value: type,
		filter_label: type,
		action: isActive ? "remove" : "add",
		page: route.path,
	});

	const next = new Set(expandedTagTypes.value);
	if (isActive) next.delete(type);
	else next.add(type);
	expandedTagTypes.value = next;
}

function resetFilters() {
	const activeCount =
		activeFilters.value.size +
		activeGenres.value.size +
		activeSubGenres.value.size;
	track("filter_reset", {
		page: route.path,
		active_filters: activeCount,
	});
	activeFilters.value.clear();
	activeGenres.value.clear();
	activeSubGenres.value.clear();
	expandedGenres.value.clear();
	filterHistory.value = [];
	isOtherCitiesActive.value = false;
}

// ==================== ITEM MATCHING ====================
function itemHasTag(item: ContentItem, tagId: string): boolean {
	return getItemTags(item).some((t) => t._id === tagId);
}

function itemMatchesFilters(item: ContentItem): boolean {
	// Every selected subgenre must be present (AND), regardless of whether its
	// parent genre is still expanded.
	for (const subGenreId of activeSubGenres.value) {
		if (!itemHasTag(item, subGenreId)) return false;
	}

	if (activeGenres.value.size > 0) {
		// Genres with a selected subgenre are overridden and do not contribute a
		// genre bucket. All remaining genre buckets are ORed together.
		const genreBucketIds = new Set<string>();
		activeGenres.value.forEach((gId) => {
			const genre = categorizedTags.value.genres.find(
				(g: Tag & { subGenres?: Tag[] }) => g._id === gId,
			);
			if (!genre) return;
			const hasSelectedSub = (genre.subGenres || []).some((subGenre: Tag) =>
				activeSubGenres.value.has(subGenre._id),
			);
			if (hasSelectedSub) return;
			genreBucketIds.add(gId);
			genre.subGenres?.forEach((subGenre: Tag) => {
				genreBucketIds.add(subGenre._id);
			});
		});
		if (
			genreBucketIds.size > 0 &&
			!getItemTags(item).some((tag) => genreBucketIds.has(tag._id))
		) {
			return false;
		}
	}

	// In server-side filter mode the query already applied the same facets.
	if (forceSelfLoad.value) return true;
	if (activeFilters.value.size === 0) return true;

	const { cities, otherTags, required } = activeFilterGroups.value;

	// Each facet is ORed internally and ANDed with the other facets.
	if (cities.length > 0) {
		if (!getItemTags(item).some((tag) => cities.includes(tag._id))) {
			return false;
		}
	}

	if (otherTags.length > 0) {
		if (!getItemTags(item).some((tag) => otherTags.includes(tag._id))) {
			return false;
		}
	}

	for (const filterId of required) {
		if (!itemHasTag(item, filterId)) return false;
	}

	return true;
}

// ==================== SORTING ====================
function changeSortMode(mode: "new" | "shuffle" | "alpha") {
	if (mode === "shuffle") shuffleSeed.value = Date.now();
	sortMode.value = mode;
	track("sort_apply", { sort: mode, page: route.path });
}

function setGridColumns(columns: number) {
	gridColumns.value = columns;
	track("filter_apply", {
		filter_type: "grid_columns",
		filter_value: columns,
		action: "set",
		page: route.path,
	});
}

function seededRandom(seed: number) {
	return () => {
		seed = (seed * 9301 + 49297) % 233280;
		return seed / 233280;
	};
}

function shuffleArray<T>(array: T[], seed: number): T[] {
	const arr = [...array];
	const rng = seededRandom(seed);
	for (let i = arr.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[arr[i], arr[j]] = [arr[j], arr[i]];
	}
	return arr;
}

const filteredItems = computed(() => {
	const items = allItems.value.filter(itemMatchesFilters);

	const sortFns = {
		new: (a, b) =>
			new Date(b.datetime || b._updatedAt || b._createdAt || 0).getTime() -
			new Date(a.datetime || a._updatedAt || a._createdAt || 0).getTime(),
		alpha: (a, b) =>
			(a.title || a.name || a.parentShow?.title || "")
				.toLowerCase()
				.localeCompare(
					(b.title || b.name || b.parentShow?.title || "").toLowerCase(),
				),
		shuffle: null,
	};

	if (sortMode.value === "shuffle")
		return shuffleArray(items, shuffleSeed.value);
	return items.sort(sortFns[sortMode.value]);
});

const visibleItems = computed(() => {
	return filteredItems.value.slice(0, visibleItemCount.value);
});

const hasMoreItems = computed(() => {
	if (visibleItems.value.length < filteredItems.value.length) return true;
	if (
		needsSelfLoad.value &&
		(selfLoadedItems.value?.length ?? 0) < selfLoadedCount.value
	) {
		return true;
	}
	return false;
});

async function loadMoreItems() {
	if (isLoadingSelf.value) return;
	const nextVisibleCount = visibleItemCount.value + ITEMS_PER_PAGE;

	if (needsSelfLoad.value) {
		while (
			(selfLoadedItems.value?.length ?? 0) < nextVisibleCount &&
			(selfLoadedItems.value?.length ?? 0) < selfLoadedCount.value
		) {
			await loadMoreSelfContent();
		}
	}

	visibleItemCount.value = nextVisibleCount;
}

const FEED_PRELOAD_PX = 1200;
const FEED_MAX_PAGES_PER_TRIGGER = 8;

// Fill a larger batch per trigger. The sentinel moves far below the viewport
// after one page, so stopping at the preload distance would load only one page
// per bottom hit; the cap keeps the batch bounded while still making 1953 sets
// reachable in ~27 scroll stops instead of 200+.
async function loadMoreForFeed() {
	if (isLoadingMore.value || !hasMoreItems.value) return;
	isLoadingMore.value = true;

	try {
		let pages = 0;
		do {
			await loadMoreItems();
			await nextTick();
			pages += 1;

			if (!hasMoreItems.value || !loadMoreSentinel.value) break;
			if (isLoadingSelf.value) break;
		} while (pages < FEED_MAX_PAGES_PER_TRIGGER);
	} finally {
		isLoadingMore.value = false;
	}
}

// Fallback for environments where the IntersectionObserver does not re-fire
// after the sentinel has been re-rendered or the page has grown very tall.
// The timestamp throttle keeps this cheap during fast scrolling.
function handleFeedScroll() {
	const now = performance.now();
	if (now - lastFeedScrollCheck < 150) return;
	lastFeedScrollCheck = now;

	if (isLoadingMore.value || !hasMoreItems.value) return;
	const sentinel = loadMoreSentinel.value;
	if (!sentinel) return;
	if (
		sentinel.getBoundingClientRect().top <=
		window.innerHeight + FEED_PRELOAD_PX
	) {
		loadMoreForFeed();
	}
}

// ==================== UI HELPERS ====================
function clearMobileSheetTimer() {
	if (mobileSheetCloseTimer) {
		clearTimeout(mobileSheetCloseTimer);
		mobileSheetCloseTimer = null;
	}
}

function measureMobileSheet() {
	mobileSheetHeight.value =
		filterSection.value?.getBoundingClientRect().height ?? 0;
}

function snapMobileSheetOpen() {
	clearMobileSheetTimer();
	measureMobileSheet();
	showMobileFilters.value = true;
	mobileSheetActive.value = true;
	mobileSheetDragging.value = false;
	mobileDragMoved = false;
	mobileSheetDragY.value = 0;
	document.body.style.overflow = "hidden";
}

function openMobileFilters() {
	clearMobileSheetTimer();
	measureMobileSheet();
	showMobileFilters.value = true;
	mobileSheetActive.value = true;
	mobileSheetDragging.value = false;
	mobileDragMoved = false;
	// Start at the bottom and slide up on the next frame.
	mobileSheetDragY.value = mobileSheetHeight.value || window.innerHeight;
	document.body.style.overflow = "hidden";
	nextTick(() => {
		mobileSheetDragY.value = 0;
	});
}

function closeMobileFilters() {
	clearMobileSheetTimer();
	showMobileFilters.value = false;
	// Keep the sheet mounted and visible while it slides down.
	mobileSheetActive.value = true;
	mobileSheetDragging.value = false;
	mobileDragMoved = false;
	measureMobileSheet();
	mobileSheetDragY.value = mobileSheetHeight.value || window.innerHeight;
	mobileSheetCloseTimer = setTimeout(() => {
		mobileSheetActive.value = false;
		mobileSheetDragY.value = 0;
		document.body.style.overflow = "";
		mobileSheetCloseTimer = null;
	}, 420);
}

function handleMobileTabClick() {
	if (mobileDragMoved) {
		mobileDragMoved = false;
		return;
	}
	openMobileFilters();
}

function startMobileDrag(event: PointerEvent, mode: "open" | "close") {
	if (event.pointerType === "mouse" && event.button !== 0) return;
	if (mode === "open" && (showMobileFilters.value || mobileSheetActive.value))
		return;

	clearMobileSheetTimer();
	mobileDragMode = mode;
	mobileDragStartY = event.clientY;
	mobileDragMoved = false;
	mobileSheetDragging.value = true;
	measureMobileSheet();
	mobileSheetDragY.value = mode === "open" ? mobileSheetHeight.value : 0;

	(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
	window.addEventListener("pointermove", onMobileDrag, { passive: false });
	window.addEventListener("pointerup", endMobileDrag);
	window.addEventListener("pointercancel", endMobileDrag);
}

function onMobileDrag(event: PointerEvent) {
	if (!mobileSheetDragging.value || !mobileDragMode) return;

	const delta = event.clientY - mobileDragStartY;
	if (Math.abs(delta) > 4) mobileDragMoved = true;
	const height = mobileSheetHeight.value || window.innerHeight;

	if (mobileDragMode === "open") {
		if (!showMobileFilters.value) {
			if (delta > -6) return;
			showMobileFilters.value = true;
			mobileSheetActive.value = true;
			document.body.style.overflow = "hidden";
		}
		mobileSheetDragY.value = Math.min(height, Math.max(0, height + delta));
	} else {
		mobileSheetDragY.value = Math.min(height, Math.max(0, delta));
	}

	event.preventDefault();
}

function endMobileDrag() {
	if (!mobileSheetDragging.value) return;

	window.removeEventListener("pointermove", onMobileDrag);
	window.removeEventListener("pointerup", endMobileDrag);
	window.removeEventListener("pointercancel", endMobileDrag);

	const height = mobileSheetHeight.value || window.innerHeight;
	const drag = mobileSheetDragY.value;
	mobileSheetDragging.value = false;

	if (mobileDragMode === "open") {
		if (!showMobileFilters.value) {
			mobileDragMoved = false;
			mobileDragMode = null;
			return;
		}
		if (drag < height * 0.72) snapMobileSheetOpen();
		else closeMobileFilters();
	} else if (mobileDragMode === "close") {
		if (drag > height * 0.28) closeMobileFilters();
		else snapMobileSheetOpen();
	}

	mobileDragMode = null;
}

function formatDate(dateString: string): string {
	if (!dateString) return "";
	const date = new Date(dateString);
	if (Number.isNaN(date.getTime())) return "";
	return date.toLocaleDateString("de-DE", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
	});
}

async function _checkImage(url: string): Promise<boolean> {
	return new Promise((resolve) => {
		const img = new Image();
		img.onload = () => resolve(true);
		img.onerror = () => resolve(false);
		img.src = url;
	});
}

function loadArtworkUrl(item: ContentItem) {
	if (!item) return;
	const url = getSoundcloudArtwork(item);
	artworkUrls.value.set(item._id, url);
}

// ==================== LIFECYCLE ====================
// The desktop filter bar and genre cloud live in a fixed bottom dock. Measure
// its height so the grid reserves enough bottom space for the last row.
function setFilterDockGlobal(height: number) {
	if (typeof document === "undefined") return;
	document.documentElement.style.setProperty(
		"--filter-dock-global",
		`${height}px`,
	);
}

function measureFilterDock() {
	if (typeof window === "undefined") return;
	if (window.innerWidth < 1101 || !filterSection.value) {
		filterDockHeight.value = 0;
		setFilterDockGlobal(0);
		return;
	}
	const height = filterSection.value.getBoundingClientRect().height;
	filterDockHeight.value = height;
	setFilterDockGlobal(height);
}

// Client-side only setup (artwork loading)
onMounted(() => {
	// A ?genre=/?subgenre= deep link seeds the filter before the first render;
	// refetch on the client so it is applied even when the SSR payload was
	// cached.
	if (initialGenres.length || initialSubgenres.length) {
		fetchActiveContent(true).catch(() => {});
	}
	// Load artwork URLs for initially visible items (client-only)
	if (contentType.value === "sets") {
		visibleItems.value.forEach(loadArtworkUrl);
	}

	if (filterSection.value) {
		filterDockObserver = new ResizeObserver(() => measureFilterDock());
		filterDockObserver.observe(filterSection.value);
		measureFilterDock();
	}

	if ("IntersectionObserver" in window && loadMoreSentinel.value) {
		loadMoreObserver = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					loadMoreForFeed();
				}
			},
			{
				rootMargin: `0px 0px ${FEED_PRELOAD_PX}px 0px`,
				threshold: 0,
			},
		);
		loadMoreObserver.observe(loadMoreSentinel.value);
	}

	window.addEventListener("scroll", handleFeedScroll, { passive: true });
});

// Load artwork URLs when more items become visible
watch(visibleItemCount, () => {
	if (contentType.value === "sets") {
		visibleItems.value.forEach((item: ContentItem) => {
			if (!artworkUrls.value.has(item._id)) {
				loadArtworkUrl(item);
			}
		});
	}
});

onUnmounted(() => {
	window.removeEventListener("scroll", handleFeedScroll);
	filterDockObserver?.disconnect();
	filterDockObserver = null;
	loadMoreObserver?.disconnect();
	loadMoreObserver = null;
	clearMobileSheetTimer();
	window.removeEventListener("pointermove", onMobileDrag);
	window.removeEventListener("pointerup", endMobileDrag);
	window.removeEventListener("pointercancel", endMobileDrag);
	document.documentElement.style.removeProperty("--filter-dock-global");
	// Reset body overflow on unmount
	document.body.style.overflow = "";
});
</script>
<template>
	<div v-if="isLoadingInitial && needsSelfLoad" class="module-loading">
		<div class="loading-skeleton">
			<div class="skeleton-header"/>
			<div class="skeleton-grid">
				<div
					v-for="i in 9"
					:key="i"
					class="skeleton-item"/>
			</div>
		</div>
	</div>
	<div
		v-if="module"
		ref="moduleContainer"
		:class="`content-grid module-grid module-grid--${
			module.style || 'default'
		} ${categoryType.toLowerCase()} content-grid--cols-${activeGridColumns}`"
		:style="{ '--filter-dock-height': `${filterDockHeight}px` }"
	>
		<!-- Mobile: persistent bottom filter tab -->
		<button
			v-show="
				(!showMobileFilters && !mobileSheetActive) || mobileSheetDragging
			"
			class="content-grid__mobile-filter-tab"
			type="button"
			:aria-expanded="showMobileFilters"
			aria-label="Open filters"
			@pointerdown="startMobileDrag($event, 'open')"
			@click="handleMobileTabClick"
		>
			<span class="content-grid__mobile-filter-tab__chevron" aria-hidden="true">
				<svg width="10" height="6" viewBox="0 0 10 6" fill="none">
					<path d="M1 5L5 1L9 5" stroke="currentColor" stroke-width="1.2" />
				</svg>
			</span>
			<span>Filter</span>
			<span
				v-if="activeFilters.size > 0"
				class="content-grid__mobile-filter-tab__count"
			>
				{{ activeFilters.size }}
			</span>
		</button>

		<Transition name="mobile-filter-backdrop">
			<div
				v-if="showMobileFilters"
				class="content-grid__mobile-filter-backdrop"
				@click="closeMobileFilters"
			/>
		</Transition>

		<!-- Desktop Filter Panel -->
		<div
			ref="filterSection"
			class="content-grid__filter-section"
			:class="{
				'is-mobile-open': mobileSheetActive,
				'is-dragging': mobileSheetDragging,
			}"
			:style="{ '--mobile-sheet-drag': `${mobileSheetDragY}px` }"
		>
			<div
				class="content-grid__sheet-header"
				@pointerdown="startMobileDrag($event, 'close')"
			>
				<span class="content-grid__sheet-grabber" aria-hidden="true" />
				<span class="content-grid__sheet-title">Filter</span>
				<button
					class="content-grid__sheet-close"
					type="button"
					aria-label="Close filters"
					@pointerdown.stop
					@click.stop="closeMobileFilters"
				>
					<svg width="12" height="8" viewBox="0 0 12 8" fill="none">
						<path
							d="M1 1L6 6L11 1"
							stroke="currentColor"
							stroke-width="1.2"
						/>
					</svg>
				</button>
			</div>
			<div class="content-grid__filter-bar content-grid__filter-bar--desktop">
				<div class="filter-bar__left">
				<!-- Cities Filter -->
				<div
					v-if="categorizedTags.cities?.length > 0"
					class="filter-cities tags"
				>
					<h4 class="filter-cities__title">City</h4>
					<div class="filter-tags">
						<button
							v-for="tag in categorizedTags.cities.filter(isMainCity)"
							:key="tag._id"
							class="tag filter-tag filter-tag--city"
							:class="{ 'filter-tag--active': activeFilters.has(tag._id) }"
							@click="toggleFilter(tag._id)"
						>
							{{ getI18nLabel(tag.title) }}
						</button>
						<button
							v-if="categorizedTags.cities.some((tag) => !isMainCity(tag))"
							class="tag filter-tag filter-tag--city"
							:class="{ 'filter-tag--active': isOtherCitiesActive }"
							@click="toggleFilter('others')"
						>
							Elsewhere
						</button>
					</div>
				</div>
				</div>

				<div v-if="contentType !== 'words'" class="filter-bar__density">
					<GridDensityControl
						:model-value="activeGridColumns"
						:options="GRID_COLUMN_OPTIONS"
						@update:model-value="setGridColumns"
					/>
				</div>

				<!-- Sort Options -->
				<div class="sort-options">
					<h4 class="sort-options__title">Sort</h4>
					<button
						:class="['sort-button', { active: sortMode === 'new' }]"
						@click="changeSortMode('new')"
					>
						<div class="dot"/>
						New
					</button>
					<button
						:class="['sort-button', { active: sortMode === 'alpha' }]"
						@click="changeSortMode('alpha')"
					>
						<div class="dot"/>
						A–Z
					</button>
					<button
						:class="['sort-button', { active: sortMode === 'shuffle' }]"
						@click="changeSortMode('shuffle')"
					>
						<div class="dot"/>
						Shuffle
					</button>
				</div>
			</div>

			<!-- Mobile filter panel -->
			<div class="content-grid__mobile-filter">
				<div
					v-if="categorizedTags.cities?.length > 0"
					class="content-grid__mobile-filter-block content-grid__mobile-filter-block--city"
				>
					<h4 class="content-grid__mobile-filter-block__title">City</h4>
					<div class="content-grid__mobile-filter-block__panel">
						<div class="content-grid__mobile-filter-cities__tags">
							<button
								v-for="tag in categorizedTags.cities.filter(isMainCity)"
								:key="tag._id"
								class="tag filter-tag filter-tag--city"
								:class="{ 'filter-tag--active': activeFilters.has(tag._id) }"
								@click="toggleFilter(tag._id)"
							>
								{{ getI18nLabel(tag.title) }}
							</button>
							<button
								v-if="categorizedTags.cities.some((tag) => !isMainCity(tag))"
								class="tag filter-tag filter-tag--city"
								:class="{ 'filter-tag--active': isOtherCitiesActive }"
								@click="toggleFilter('others')"
							>
								Elsewhere
							</button>
						</div>
					</div>
				</div>

				<div
					class="content-grid__mobile-filter-block content-grid__mobile-filter-block--tags"
					:class="{
						'has-filter-tags': module.availableTags,
						'has-active-filters': activeFilters.size > 0,
					}"
				>
					<h4 class="content-grid__mobile-filter-block__title">Tags</h4>
					<div
						v-if="activeFilters.size > 0"
						class="content-grid__mobile-filter-block__panel"
					>
						<div class="content-grid__mobile-filter-active">
							<button
								type="button"
								class="content-grid__mobile-filter-active__clear"
								aria-label="Remove last filter"
								@click="removeLastFilter"
							>
								<svg
									width="10"
									height="10"
									viewBox="0 0 8 8"
									fill="none"
									xmlns="http://www.w3.org/2000/svg"
									aria-hidden="true"
								>
									<circle cx="4" cy="4" r="4" fill="black" />
									<rect
										x="1.77783"
										y="2.4082"
										width="0.888889"
										height="5.33333"
										transform="rotate(-45 1.77783 2.4082)"
										fill="#E8E8E8"
									/>
									<path
										d="M2.40625 6.17578L1.77771 5.54724L5.54895 1.77601L6.17749 2.40455L4.29187 4.29016L2.40625 6.17578Z"
										fill="#E8E8E8"
									/>
								</svg>
							</button>
							<div class="active-filters__list tags">
								<div
									v-for="filterId in activeFilters"
									:key="filterId"
									class="active-filter tag"
								>
									<span
										class="active-filter__name"
										@click="toggleFilter(filterId)"
									>
										{{ getTagNameById(filterId) }}
										<span class="close-cross">
											<svg
												width="10"
												height="10"
												viewBox="0 0 8 8"
												fill="none"
												xmlns="http://www.w3.org/2000/svg"
											>
												<circle cx="4" cy="4" r="4" fill="black" />
												<rect
													x="1.77783"
													y="2.4082"
													width="0.888889"
													height="5.33333"
													transform="rotate(-45 1.77783 2.4082)"
													fill="#E8E8E8"
												/>
												<path
													d="M2.40625 6.17578L1.77771 5.54724L5.54895 1.77601L6.17749 2.40455L4.29187 4.29016L2.40625 6.17578Z"
													fill="#E8E8E8"
												/>
											</svg>
										</span>
									</span>
								</div>
							</div>
						</div>
					</div>
				</div>

				<div class="content-grid__mobile-filter-bar">
					<div class="mobile-sort-options">
						<button
							:class="['sort-button', { active: sortMode === 'new' }]"
							@click="changeSortMode('new')"
						>
							<div class="dot" />
							New
						</button>
						<button
							:class="['sort-button', { active: sortMode === 'alpha' }]"
							@click="changeSortMode('alpha')"
						>
							<div class="dot" />
							A–Z
						</button>
						<button
							:class="['sort-button', { active: sortMode === 'shuffle' }]"
							@click="changeSortMode('shuffle')"
						>
							<div class="dot" />
							Shuffle
						</button>
					</div>
				</div>
			</div>

			<!-- Filter Tags Panel -->
			<div
				v-if="module.availableTags"
				class="content-grid__filters"
				:class="{
					'content-grid__filters--in-mobile-panel': mobileSheetActive,
					'content-grid__filters--no-active-above':
						mobileSheetActive && activeFilters.size === 0,
				}"
			>
				<div class="filter-container tags">
					<!-- Sets: Genre Filter -->
					<template v-if="contentType === 'sets'">
						<div
							v-if="categorizedTags.genres?.length > 0"
							class="filter-category tags"
							:class="{ active: showFilters }"
						>
							<TransitionGroup
								name="pearl"
								tag="div"
								class="filter-genres"
							>
								<button
									v-for="item in genreCloud"
									:key="cloudItemKey(item)"
									class="tag filter-tag"
									:class="[
										item.kind === 'genre'
											? 'filter-tag--genre'
											: 'filter-tag--subgenre',
										{
											'filter-tag--active':
												cloudItemActive(item),
											'filter-tag--overridden':
												cloudItemOverridden(item),
											'is-expanded':
												cloudItemExpanded(item),
										},
									]"
									:aria-expanded="
										item.kind === 'genre'
											? cloudItemExpanded(item)
											: undefined
									"
									:aria-pressed="
										item.kind === 'subgenre'
											? cloudItemActive(item)
											: undefined
									"
									:style="cloudItemStyle(item)"
									@click="handleGenreCloudClick(item)"
								>
									<span>{{ cloudItemTitle(item) }}</span>
									<span
										v-if="item.kind === 'genre'"
										class="filter-genre__chevron"
										:class="{
											'is-open': cloudItemExpanded(item),
										}"
										aria-hidden="true"
									>
										<svg
											width="8"
											height="5"
											viewBox="0 0 8 5"
											fill="none"
										>
											<path
												d="M1 1L4 4L7 1"
												stroke="currentColor"
												stroke-width="1.2"
											/>
										</svg>
									</span>
								</button>
							</TransitionGroup>
						</div>
					</template>

					<!-- Pool / Words: tag groups as the same chain the genre cloud uses -->
					<template v-else>
						<div
							v-if="poolTagCloud.length > 0"
							class="filter-category tags"
							:class="{ active: showFilters }"
						>
							<TransitionGroup
								name="pearl"
								tag="div"
								class="filter-genres"
							>
								<button
									v-for="item in poolTagCloud"
									:key="poolCloudItemKey(item)"
									class="tag filter-tag"
									:class="[
										item.kind === 'group'
											? 'filter-tag--genre'
											: item.plain
												? ''
												: 'filter-tag--subgenre',
										{
											'filter-tag--overridden':
												poolCloudItemOverridden(item),
											'is-expanded':
												poolCloudItemExpanded(item),
										},
										item.kind === 'tag'
											? { 'filter-tag--active': activeFilters.has(item.tag._id) }
											: {},
									]"
									:aria-expanded="
										item.kind === 'group'
											? poolCloudItemExpanded(item)
											: undefined
									"
									:aria-pressed="
										item.kind === 'tag'
											? activeFilters.has(item.tag._id)
											: undefined
									"
									:style="poolCloudItemStyle(item)"
									@click="handlePoolCloudClick(item)"
								>
									<span>{{ poolCloudItemTitle(item) }}</span>
									<span
										v-if="item.kind === 'group'"
										class="filter-genre__chevron"
										:class="{
											'is-open': poolCloudItemExpanded(item),
										}"
										aria-hidden="true"
									>
										<svg
											width="8"
											height="5"
											viewBox="0 0 8 5"
											fill="none"
										>
											<path
												d="M1 1L4 4L7 1"
												stroke="currentColor"
												stroke-width="1.2"
											/>
										</svg>
									</span>
								</button>
							</TransitionGroup>
						</div>
					</template>
				</div>
			</div>
		</div>

		<!-- Content Grid -->
		<div class="content-grid__container">
			<div v-if="visibleItems.length > 0" class="content-grid__items">
				<div
					v-for="item in visibleItems"
					:key="item._id"
					:class="`grid-item grid-item--${module.style || 'default'}`"
				>
					<!-- City Tags -->
					<div
						v-if="contentType !== 'words'"
						class="grid-item__tags city-tags"
					>
						<template
							v-for="tag in getItemCityTags(item)"
							:key="tag._id"
						>
							<button
								v-if="isPoolContent && tag._id"
								type="button"
								class="tag city clickable"
								:class="{
									'filter-tag--active': activeFilters.has(tag._id),
								}"
								@click.stop.prevent="toggleFilter(tag._id)"
							>
								{{ getI18nLabel(tag?.short) }}
							</button>
							<span v-else class="tag city">
								{{ getI18nLabel(tag?.short) }}
							</span>
						</template>
					</div>

					<!-- Image -->
					<ElementsContentLink :item="item" class="grid-item__link">
						<div class="grid-item__image">
							<template v-if="contentType === 'sets'">
								<img
									v-if="item.image?.asset"
									:src="sanityImageUrl(item.image.asset.url)"
									:alt="item.title || ''"
									loading="lazy"
								>
								<div
									v-else-if="item.soundcloud"
									class="track-artwork"
									@vue:mounted="loadArtworkUrl(item)"
								>
									<img
										v-if="artworkUrls.get(item._id)"
										:src="artworkUrls.get(item._id)"
										alt="Track Artwork"
										loading="lazy"
									>
								</div>
								<img
									v-else
									:src="
										sanityImageUrl(mainStore?.siteFallbacks?.fallbackSet?.image?.asset?.url)
									"
									alt="Fallback"
									loading="lazy"
								>
							</template>
							<template v-else>
								<img
									v-if="getItemImage(item)"
									:src="sanityImageUrl(getItemImage(item).asset?.url)"
									:alt="item.title || ''"
									loading="lazy"
								>
								<img
									v-else
									:src="
										sanityImageUrl(mainStore?.siteFallbacks?.fallbackSet?.image?.asset?.url)
									"
									alt="Fallback"
									loading="lazy"
								>
							</template>
						</div>
					</ElementsContentLink>

					<!-- Content -->
					<div class="grid-item__content">
						<section
							v-if="contentType !== 'words'"
							class="grid-item__content__interactive"
						>
							<div
								v-if="item.datetime || item.publishedAt"
								class="grid-item__date"
							>
								{{ formatDate(item.datetime || item.publishedAt) }}
							</div>
							<button
								v-if="contentType === 'sets' && item.soundcloud"
								class="play-button" type="button"
								@click.prevent="playTrack(item)"
							>
								<span class="sr-only">Play</span>
								<img src="/icons/play-button.svg" alt="" aria-hidden="true" width="65" height="65" />
							</button>
						</section>

						<!-- Set Content -->
						<div v-if="contentType === 'sets'">
							<!-- Show title only for a real parent show (the "No Show"
							     placeholder is already excluded at the query layer, so
							     parentShow is null for showless sets). No real show → no
							     show-title; the artists block below carries the artist
							     name(s). -->
							<ElementsContentLink
								v-if="item.parentShow"
								:show="item.parentShow"
								class="grid-item__link"
							>
								<h3 class="grid-item__title show-title">
									{{ item.parentShow?.title }}
								</h3>
							</ElementsContentLink>
							<div v-if="item.persons?.length > 0" class="show-artists">
								<h3
									v-for="artist in item.persons"
									:key="artist._id"
									class="grid-item__artist"
								>
									<ElementsContentLink
										v-if="artist?.poolVisibility"
										:pool="artist"
										class="grid-item__link"
									>
										{{ artist.title }}
									</ElementsContentLink>
									<span v-else>{{ artist.title }}</span>
								</h3>
							</div>
						</div>

						<!-- Words: Read More -->
						<div v-if="contentType === 'words'" class="tags read-more">
							<ElementsContentLink :item="item" class="grid-item__link"
							><h3 class="tag">Read More</h3></ElementsContentLink
							>
						</div>

						<!-- Title -->
						<ElementsContentLink :item="item" class="grid-item__link">
							<h3 v-if="contentType !== 'sets'" class="grid-item__title">
								{{ item.title || item.name }}
							</h3>
						</ElementsContentLink>

						<!-- Teaser Text -->
						<RichText
							v-if="contentType === 'words'"
							:blocks="parseI18nObj(item?.textTeaser)"
						/>
						<RichText
							v-else-if="item?.useTeaserText && item?.textTeaser"
							:blocks="parseI18nObj(item?.textTeaser)"
						/>
						<RichText
							v-else-if="!item?.useTeaserText && item?.text?.length > 0"
							:blocks="parseI18nObj(item?.text)?.slice(0, 1)"
						/>
						<RichText
							v-else-if="
								!item?.text &&
									item?.description?.length > 0 &&
								parseI18nObj(item?.description)
							"
							:blocks="
								limitTextBlocks(
									parseI18nObj(item?.description)?.slice(0, 1),
									100
								)
							"
						/>
						<RichText
							v-else-if="
								!item?.text &&
									module.poolContentType === 'persons' &&
									mainStore?.siteFallbacks?.fallbackPerson?.description?.length >
									0
							"
							:blocks="
								limitTextBlocks(
									parseI18nObj(
										mainStore?.siteFallbacks?.fallbackPerson?.description
									)?.slice(0, 1),
									100
								)
							"
						/>
						<RichText
							v-else-if="
								!item?.text &&
									module.poolContentType === 'venues' &&
									mainStore?.siteFallbacks?.fallbackVenue?.description?.length > 0
							"
							:blocks="
								limitTextBlocks(
									parseI18nObj(
										mainStore?.siteFallbacks?.fallbackVenue?.description
									)?.slice(0, 1),
									100
								)
							"
						/>

						<!-- Words: Non-City Tags -->
						<div
							v-if="
								contentType === 'words' &&
									module.showTags &&
									getItemNonCityTags(item).length > 0
							"
							class="grid-item__tags tags"
						>
							<button
								v-for="tag in getItemNonCityTags(item)"
								:key="tag._id"
								class="tag clickable"
								@click.prevent="navigateToTagSearch(tag, item)"
							>
								{{ getI18nLabel(tag?.title) }}
							</button>
						</div>

						<!-- Non-City Tags -->
						<div
							v-else-if="getItemNonCityTags(item).length > 0"
							class="grid-item__tags tags"
						>
							<template
								v-for="tag in getItemNonCityTags(item)"
								:key="tag._id"
							>
								<button
									v-if="isPoolContent && tag._id"
									type="button"
									class="tag clickable"
									:class="{
										'filter-tag--active': activeFilters.has(tag._id),
									}"
									@click.stop.prevent="applyCardTagFilter(tag)"
								>
									{{ getI18nLabel(tag.title) }}
								</button>
								<span v-else class="tag">
									{{ getI18nLabel(tag.title) }}
								</span>
							</template>
						</div>
					</div>
				</div>
			</div>
			<div v-else class="content-grid__no-results">
				<p>No matching content.</p>
				<div class="no-results-buttons">
					<button
						v-if="filterHistory.length > 0"
						class="action-btn"
						@click="removeLastFilter"
					>
						Remove last filter
					</button>
					<button
						v-if="activeFilters.size > 0 || activeGenres.size > 0"
						class="action-btn"
						@click="resetFilters"
					>
						Clear all filters
					</button>
				</div>
			</div>

			<!-- Endless feed: show how many of the total are rendered -->
			<p
				v-if="needsSelfLoad && selfLoadedCount > 0"
				class="content-grid__feed-status"
			>
				{{ visibleItems.length }} / {{ selfLoadedCount }}
			</p>

			<!-- Endless feed sentinel -->
			<div
				ref="loadMoreSentinel"
				class="content-grid__feed-sentinel"
				aria-hidden="true"
			/>
			<div
				v-if="isLoadingMore"
				class="content-grid__feed-loading"
				aria-live="polite"
			>
				<span class="content-grid__feed-dot" />
				<span class="content-grid__feed-dot" />
				<span class="content-grid__feed-dot" />
			</div>
		</div>
	</div>
</template>

<style lang="postcss" scoped>
/* ==================== LOADING SKELETON ==================== */
.module-loading {
  width: 100%;
  max-width: var(--page-max-width);
  padding: var(--mid-padding);
}

.loading-skeleton {
  animation: skeleton-pulse 1.5s ease-in-out infinite;
}

.skeleton-header {
  width: 200px;
  height: 24px;
  background: var(--color-fg-muted, var(--color-grey));
  border-radius: var(--radius-xs);
  margin-bottom: var(--mid-margin, 1rem);
}

.skeleton-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--mid-gap, 1rem);
}

.skeleton-item {
  aspect-ratio: 1 / 1;
  background: var(--color-fg-muted, var(--color-grey));
  border-radius: var(--radius-xs);
}

@keyframes skeleton-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.5;
  }
}

/* ==================== BASE STYLES ==================== */
.content-grid {
  position: relative;
  max-width: clamp(100%, 100%, var(--page-max-width));
  width: 100%;
  padding-bottom: var(--filter-dock-height, 0px);

  /* Theme colors via CSS custom properties */
  --theme-color: var(--color-pink);

  &__filter-blur {
    display: none;
  }

  &--cols-3 {
    --grid-columns: 3;
    --grid-gap-x: calc(var(--big-margin) * 1.9875);
  }

  &--cols-4 {
    --grid-columns: 4;
    --grid-gap-x: calc(var(--big-margin) * 1.2);
  }

  &--cols-5 {
    --grid-columns: 5;
    --grid-gap-x: calc(var(--big-margin) * 0.85);
  }

  &--cols-6 {
    --grid-columns: 6;
    --grid-gap-x: calc(var(--big-margin) * 0.65);
  }

  /* Mobile filter tab/sheet header - hidden on desktop */
  &__mobile-filter-tab,
  &__sheet-header {
    display: none;
  }

  &__mobile-filter {
    display: none;
  }

  &__mobile-filter-backdrop {
    display: none;
  }

  &.words {
    --theme-color: var(--color-green);
  }
  &.pool {
    --theme-color: var(--color-blue);
  }
  &.shows,
  &.sets {
    --theme-color: var(--color-pink);
  }

  /* Shared active states using theme color */
  .active-filters__title.active,
  .sort-options button.active,
  .sort-options button:hover {
    color: var(--theme-color);
  }

  .sort-options button.active .dot,
  .sort-options button:hover .dot {
    background-color: var(--theme-color);
  }

  .filter-cities .filter-tag.filter-tag--active,
  .filter-cities .filter-tag:hover {
    @media (min-width: 1024px) {
      background-color: var(--theme-color);
      color: var(--color-bg);
    }
  }

  .filter-toggle__button:hover {
    @media (min-width: 1024px) {
      background-color: var(--theme-color);
      color: var(--color-bg);
    }
  }

  &__no-results {
    padding: 30svh var(--mid-padding);
    text-align: center;
    margin-bottom: var(--mid-margin);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--small-padding);

    .no-results-buttons {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: var(--small-padding);
      margin-top: var(--small-margin);
    }

    .action-btn {
      padding: var(--small-padding) var(--mid-padding);
      border: 1px solid var(--color-text);
      border-radius: var(--radius-pill);
      background: transparent;
      cursor: pointer;
      font-family: var(--font-text);
      font-size: var(--text-s);
      text-transform: uppercase;
      transition: all 0.2s ease;

      &:hover {
        background: var(--color-text);
        color: var(--color-bg);
      }
    }
  }

  &__filter-section {
    position: sticky;
    top: calc(var(--nav-height) + var(--first-content-distance));
    z-index: 9999;
    padding-bottom: var(--small-padding);
    margin-left: calc(var(--big-margin) * -1);
    margin-right: calc(var(--big-margin) * -1);
    padding-left: var(--big-margin);
    padding-right: var(--big-margin);
    border-radius: var(--radius-pill);
    &::before {
      content: "";
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: calc(
        var(--first-content-distance) +
          (var(--small-padding) * 2 + var(--text-s) / 2)
      );
      background-color: var(--color-bg);
      z-index: -1;
      transform: translateY(
        calc(-100% + (var(--small-padding) * 2 + var(--text-s) / 2))
      );
    }
  }

  &__filter-bar {
    position: relative;
    display: flex;
    flex-flow: row wrap;
    justify-content: space-between;
    padding: var(--small-padding) 0;
    background-color: var(--color-text);
    border-radius: var(--radius-pill);
    z-index: 50;

    .active-filters {
      width: calc(33% - var(--big-margin) / 2 + (var(--mid-margin) / 2) - 1px);
      display: flex;
      flex-flow: row nowrap;
      justify-content: flex-start;
      align-items: center;
      gap: var(--small-padding);
      padding: 0 0 0 var(--mid-margin);
      border-right: 1px solid var(--color-grey);
      overflow-x: scroll;
      -ms-overflow-style: none;
      scrollbar-width: none;
      &::-webkit-scrollbar {
        display: none;
      }

      &__title {
        display: flex;
        flex-flow: row wrap;
        align-items: center;
        justify-content: center;
        font-size: var(--text-s);
        font-family: var(--font-text-semibold);
        text-transform: uppercase;
        color: var(--color-bg);
        height: var(--text-s);
        cursor: pointer;

        .toggle-arrow {
          position: absolute;
          font-size: var(--text-s);
          transform: translate(0, -1px);
        }

        &.active {
          cursor: pointer;
          .close-cross {
            display: block;
          }
        }

        .close-cross {
          display: none;
          position: absolute;
          transform: translate(calc(-100% - 12px), -0.5px);
          filter: invert(1);
        }
      }

      &__list {
        display: flex;
        flex-flow: row nowrap;
        justify-content: flex-start;
        align-items: center;
        overflow: scroll;
        gap: 0 var(--small-padding);
        position: relative;
        -ms-overflow-style: none;
        scrollbar-width: none;
        &::-webkit-scrollbar {
          display: none;
        }
      }

      .active-filter {
        background-color: var(--theme-color);
        color: white;
        font-size: var(--text-s);
        letter-spacing: var(--button-letter-spacing);
        font-family: var(--font-text);
        position: relative;
        min-width: max-content;

        .close-cross {
          transform: translate(0, -1px);
          right: 6px;
          position: absolute;
        }

        &__name {
          min-width: max-content;
          cursor: pointer;
          font-size: var(--text-s);
          letter-spacing: var(--button-letter-spacing);
          font-family: var(--font-text);
          padding: 0 8px 0 0;
        }
      }
    }

    .filter-cities {
      width: calc(33% + var(--big-margin) / 2 + (var(--mid-margin) / 2));
      display: flex;
      flex-flow: row nowrap;
      justify-content: flex-start;
      align-items: center;
      gap: var(--small-padding);
      padding: 0 calc(var(--mid-margin) / 2);

      &__title {
        font-size: var(--text-s);
        font-family: var(--font-text-semibold);
        text-transform: uppercase;
        color: var(--color-bg);
      }

      .filter-tags {
        display: flex;
        flex-flow: row nowrap;
        overflow-x: visible;
        justify-content: flex-start;
        align-items: center;
        gap: 0 var(--small-padding);

        .filter-tag {
          background-color: var(--color-dark-grey);
          color: var(--color-text);
          @media (prefers-color-scheme: dark) {
            background-color: var(--color-dark-grey);
          }
        }
      }
    }

    .sort-options {
      width: calc(33% - var(--big-margin) / 2 + (var(--mid-margin) / 2));
      display: flex;
      flex-flow: row wrap;
      justify-content: flex-start;
      align-items: center;
      gap: var(--mid-margin);
      padding: 0 var(--mid-margin) 0 calc(var(--mid-margin) / 2);
      border-left: 1px solid var(--color-grey);

      &__title {
        display: flex;
        flex-flow: row wrap;
        align-items: center;
        justify-content: center;
        font-size: var(--text-s);
        font-family: var(--font-text-semibold);
        text-transform: uppercase;
        color: var(--color-bg);
        pointer-events: none;
      }

      button {
        display: flex;
        flex-flow: row wrap;
        justify-content: flex-start;
        align-items: center;
        gap: var(--small-padding);
        background-color: transparent;
        font-size: var(--text-s);
        color: var(--color-dark-grey);
        text-transform: uppercase;
        font-family: var(--font-text-semibold);
        @media (prefers-color-scheme: dark) {
          color: var(--color-bg);
        }

        .dot {
          width: 10px;
          height: 10px;
          border-radius: 50%;
          background-color: var(--color-dark-grey);
          @media (prefers-color-scheme: dark) {
            background-color: var(--color-bg);
          }
        }
      }
    }
  }

  &__filters {
    .filter-container {
      display: flex;
      flex-direction: column;
      gap: var(--mid-padding);
    }

    .filter-category {
      width: var(--page-max-width);
      position: absolute;
      display: flex;
      flex-direction: column;
      align-items: center;
      row-gap: var(--small-padding);
      /* Genres and subgenres float over the archive: no tint, no blur. */
      background-color: transparent;
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
      transform: translate(0, calc(var(--mid-padding) * -1.75));
      padding: calc(var(--mid-padding) * 1.75) 0 var(--mid-padding);
      border-bottom-right-radius: 1.56125rem;
      border-bottom-left-radius: 1.56125rem;
      border: 1px solid var(--color-bg);
      z-index: 1;
      transition: all 0.2s ease;
      opacity: 0;
      &.active {
        opacity: 1;
      }
    }

    .filter-genres {
      display: flex;
      flex-flow: row wrap;
      align-items: center;
      justify-content: center;
      margin: var(--base-padding) auto 0;
      max-width: 94%;
      width: 94%;
      gap: var(--small-padding);
    }

    .filter-genre__chevron {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 8px;
      height: 5px;
      margin-left: 4px;
      transition: transform 0.3s cubic-bezier(0.22, 1, 0.36, 1);

      &.is-open {
        transform: rotate(180deg);
      }
    }

    .filter-tag--genre {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 2px;
    }

    .filter-tag--genre.filter-tag--overridden {
      background-color: var(--color-darker-grey);
      border-color: var(--color-dark-grey);
      color: var(--color-text);
      opacity: 0.8;

      &:hover {
        background-color: var(--color-dark-grey);
        color: var(--color-text);
      }
    }

    .filter-type {
      display: flex;
      flex-flow: row wrap;
      gap: calc(var(--small-padding) / 2);
      background-color: var(--color-bg);
      color: var(--color-text);

      &--active {
        background-color: var(--color-text);
        color: var(--color-bg);
      }
    }

    .filter-tags {
      display: flex;
      flex-wrap: wrap;
      gap: var(--small-padding);
      cursor: pointer;
      width: 100%;
      justify-content: center;
      align-items: center;
    }

    .filter-tag {
      font-size: var(--text-s);
      cursor: pointer;
      transition: all 0.2s ease;
      background-color: var(--color-bg);
      color: var(--color-text);

      &:hover {
        @media (min-width: 1024px) {
          background-color: var(--color-text);
          color: var(--color-bg);
        }
      }

      &--active {
        background-color: var(--color-text);
        color: var(--color-bg);
      }

    }

    .filter-genres .filter-tag--subgenre {
      position: relative;
      border: 0.09325rem solid var(--color-pink);
      background-color: var(--color-bg);
      color: var(--color-text);
      transition:
        background-color var(--transition-fast),
        border-color var(--transition-fast),
        color var(--transition-fast);

      /* The string sits at the vertical centre, behind the pills; it is only
         visible in the gaps between them. */
      &::before {
        content: "";
        position: absolute;
        left: calc(var(--small-padding) * -1);
        top: 50%;
        width: var(--small-padding);
        height: 1px;
        background: var(--color-pink);
        opacity: 0.6;
        transform: translateY(-50%);
        pointer-events: none;
      }

      &:hover {
        border-color: var(--color-pink);
        background-color: var(--color-pink);
        color: var(--color-black);
      }

      &.filter-tag--active {
        border-color: var(--color-pink);
        background-color: var(--color-pink);
        color: var(--color-black);
      }
    }

    .pearl-move {
      transition: transform 0.38s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .pearl-enter-active.filter-tag--subgenre {
      animation: pearl-in 0.42s cubic-bezier(0.22, 1, 0.36, 1) both;
      animation-delay: calc(var(--pearl-index, 0) * 28ms);
    }

    .pearl-leave-active.filter-tag--subgenre {
      transition:
        opacity 0.15s ease,
        transform 0.15s ease;
    }

    .pearl-leave-to.filter-tag--subgenre {
      opacity: 0;
      transform: translateX(-8px) scale(0.9);
    }

    @media (prefers-reduced-motion: reduce) {
      .pearl-enter-active.filter-tag--subgenre,
      .pearl-leave-active.filter-tag--subgenre,
      .pearl-move {
        animation: none;
        transition: none;
      }
    }
  }

  &__container {
    min-width: calc(var(--page-max-width) + var(--big-margin));
    margin: calc(var(--big-margin) * 2) 0 0 calc(var(--big-margin) * -0.5);
    display: flex;
    flex-direction: column;
  }

  &__items {
    width: 100%;
    display: flex;
    flex-flow: row wrap;
    justify-content: space-between;
    align-items: stretch;
    padding: 0 calc(var(--big-margin) / 2);
    gap: calc(var(--big-margin) / 2) calc(var(--big-margin) * 1.9875);
  }

  /* Column control: desktop only. Below 1101px the existing 2/1-column flex
     layout stays in place and the desktop filter bar (which holds the switch)
     is hidden. Words keeps its two-column article layout. */
  @media (min-width: 1101px) {
    &:not(.words) .content-grid__items {
      display: grid;
      grid-template-columns: repeat(var(--grid-columns, 3), minmax(0, 1fr));
      gap: calc(var(--big-margin) / 2)
        var(--grid-gap-x, calc(var(--big-margin) * 1.9875));
    }

    &:not(.words) .grid-item {
      max-width: none;
      width: 100%;
      margin: 0;
    }

    /* 5/6 columns: keep genre tags subordinate to the artwork and title. */
    &--cols-5:not(.words),
    &--cols-6:not(.words) {
      .grid-item__content .grid-item__tags.tags {
        gap: calc(var(--small-margin) * 0.45);

        .tag {
          padding: calc(var(--small-padding) * 0.4)
            calc(var(--base-padding) * 0.45);
          border-width: 1px;
          font-size: var(--text-s);
          line-height: 1.05;
        }
      }
    }

    &--cols-6:not(.words) {
      .grid-item__content .grid-item__tags.tags {
        gap: calc(var(--small-margin) * 0.36);

        .tag {
          padding: calc(var(--small-padding) * 0.32)
            calc(var(--base-padding) * 0.36);
          font-size: var(--text-s);
        }
      }
    }

  }

  &__feed-status {
    width: 100%;
    margin: 0;
    padding: var(--mid-padding) 0 0;
    text-align: center;
    font-size: var(--text-s);
    letter-spacing: var(--button-letter-spacing);
    text-transform: uppercase;
    color: var(--color-text);
    opacity: 0.45;
  }

  &__feed-sentinel {
    width: 100%;
    height: 1px;
  }

  &__feed-loading {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    width: 100%;
    padding: var(--mid-padding) 0 var(--big-margin);
  }

  &__feed-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background-color: var(--color-text);
    opacity: 0.3;
    animation: feed-dot 1s ease-in-out infinite;

    &:nth-child(2) {
      animation-delay: 0.15s;
    }

    &:nth-child(3) {
      animation-delay: 0.3s;
    }
  }
}

/* ==================== GRID ITEM STYLES ==================== */
.module-grid {
  .grid-item {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: flex-start;
    max-width: calc(100% / 3 - var(--big-margin) * 1.325);
    width: 100%;
    padding: 0 0 calc(var(--big-margin) / 2) 0;
    /* Every variant is a card: the radius belongs to the base rule, not to
       one modifier or a global override. */
    border-radius: var(--radius-media);

    .tag.clickable {
      cursor: pointer;
    }

    &:last-of-type {
      justify-self: flex-start;
      margin: 0 auto 0 0;
    }

    &__link {
      display: contents;
      text-decoration: none;
      color: inherit;
    }

    &__image {
      position: relative;
      overflow: hidden;
      border-radius: var(--radius-media);
      /* .grid-item is align-items:flex-start, so the wrapper would otherwise
         shrink to the image's natural width and small originals stay small. */
      width: 100%;

      img {
        width: 100% !important;
        height: auto;
        aspect-ratio: 1 / 1;
        object-fit: cover;
        transition: transform 0.2s ease;
      }

      &:hover img {
        @media (min-width: 1024px) {
          transform: scale(1.05);
        }
      }
    }

    :deep(img) {
      @apply object-cover max-w-full w-100;
    }

    &__content {
      width: 100%;
      display: flex;
      flex-flow: column wrap;
      justify-content: flex-start;
      align-items: stretch;
      flex-grow: 1;
      margin: var(--mid-padding) 0 0 0;
      gap: var(--mid-padding);

      .grid-item__tags {
        display: flex;
        flex-flow: row wrap;
        justify-content: flex-start;
        align-items: flex-end;
        align-content: flex-end;
        gap: var(--small-margin);
        flex-grow: 1;
      }

      &__interactive {
        width: 100%;
        display: flex;
        flex-flow: row wrap;
        justify-content: space-between;
        align-items: center;

        .grid-item__date {
          font-size: var(--text-s);
          text-transform: uppercase;
        }

        .play-button {
          display: flex;
          justify-content: center;
          align-items: center;
          margin: 0 0 0 auto;
          color: transparent;
          background-color: var(--color-text);
          border-radius: var(--radius-circle);
          border: none;
          padding: 4px;
          width: calc(var(--text-m) + 4px);
          height: calc(var(--text-m) + 4px);

          svg {
            height: var(--text-m);
            transform: translate(1px, 0);
            path {
              fill: var(--color-bg);
            }
          }
        }
      }

      .grid-item__title,
      .grid-item__artist {
        font-size: var(--text-m);
        text-transform: uppercase;
        font-family: var(--font-text-semibold);
        margin: 0;
      }

      .show-artists {
        display: flex;
        flex-flow: row wrap;
        justify-content: flex-start;
        align-items: center;
        margin-bottom: var(--mid-padding);
      }
    }
  }

  /* Content type specific styles */
  &.sets .grid-item__content .grid-item__title {
    font-size: var(--text-l);
    line-height: 1.05;
  }

  &.pool .grid-item__image img {
    aspect-ratio: 3 / 4;
  }

  &.words {
    .content-grid__items {
      gap: calc(var(--big-padding) * 3);
    }

    .tag {
      &.city {
        background-color: var(--color-green);
        color: var(--color-white);
      }
    }

    .grid-item {
      position: relative;
      flex: 1 1 50%;
      max-width: calc(50% - var(--big-padding) * 1.5);
      background-color: var(--color-text);
      border-radius: var(--radius-media);
      overflow: hidden;
      padding: 0;
      margin-right: 0;

      .grid-item__content__interactive,
      .city-tags {
        display: none;
      }

      &__link {
        color: var(--color-bg);
      }

      &__image {
        width: 100%;
        border-radius: var(--radius-media) var(--radius-media) 0 0;

        img {
          aspect-ratio: 3 / 1.5 !important;
          width: 100%;
          border-radius: var(--radius-media) var(--radius-media) 0 0;
        }
      }

      &__content {
        position: relative;
        gap: var(--big-padding);
        margin: 0;
        padding: var(--base-margin) var(--mid-padding);
        color: var(--color-bg);

        .read-more {
          position: absolute;
          transform: translate(0, calc(var(--base-margin) * -1 - 50%));
          .tag {
            border: 1px solid var(--color-text);
            background-color: var(--color-bg);
            color: var(--color-text);
          }
        }

        .grid-item__title {
          color: var(--color-bg);
        }

        .grid-item__tags {
          position: absolute;
          top: var(--base-padding);
          right: var(--base-padding);
          color: var(--color-bg);
          flex-grow: 0;

          .tag {
            background-color: transparent;
            color: var(--color-bg);
            padding: 2px 8px;
            border: 1px solid var(--color-bg);

            &:hover {
              background-color: var(--color-bg);
              color: var(--color-text);
            }
          }
        }

        .rich-text,
        .rich-text * {
          color: var(--color-bg);
        }
      }
    }
  }

  &__title {
    font-size: var(--text-l);
  font-family: var(--font-text-semibold);
  margin-bottom: 1rem;
  }
  &__header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: var(--mid-margin);
  }
}


/* ==================== RESPONSIVE ==================== */
/* Tablet: 2 columns */
@media (max-width: 1100px) {
  .content-grid {
    padding-bottom: calc(64px + env(safe-area-inset-bottom));

    &__filter-bar--desktop {
      display: none;
    }

    &__filter-section {
      display: flex;
      flex-direction: column;
      gap: var(--mid-padding);
      position: fixed;
      top: auto;
      right: 0;
      bottom: 0;
      left: 0;
      z-index: 9998;
      max-height: 88dvh;
      margin: 0;
      padding: 0 var(--mid-padding)
        calc(var(--mid-padding) + env(safe-area-inset-bottom));
      overflow-x: hidden;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      border: 1px solid var(--color-bg);
      border-bottom: 0;
      border-radius: var(--radius-media);
      background-color: var(--color-bg-transparent);
      backdrop-filter: blur(24px);
      -webkit-backdrop-filter: blur(24px);
      box-shadow: 0 -8px 32px rgba(0, 0, 0, 0.18);
      transform: translateY(100%);
      visibility: hidden;
      pointer-events: none;
      transition:
        transform 0.42s cubic-bezier(0.22, 1, 0.36, 1),
        visibility 0.42s;
      scrollbar-width: thin;
      scrollbar-color: var(--color-pink) transparent;

      &::before {
        display: none;
      }

      &::-webkit-scrollbar {
        display: block;
        width: 8px;
      }

      &::-webkit-scrollbar-track {
        background: transparent;
      }

      &::-webkit-scrollbar-thumb {
        background: var(--color-pink);
        border: 2px solid transparent;
        border-radius: var(--radius-circle);
        background-clip: padding-box;
      }

      &::-webkit-scrollbar-thumb:hover {
        background: var(--color-text);
      }

      &.is-mobile-open {
        transform: translateY(var(--mobile-sheet-drag, 0px));
        visibility: visible;
        pointer-events: auto;
      }

      &.is-dragging {
        transition: none;
      }
    }

    &__mobile-filter-backdrop {
      display: block;
      position: fixed;
      inset: 0;
      z-index: 9997;
      background-color: rgba(255, 255, 255, 0.2);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);

      @media (prefers-color-scheme: dark) {
        background-color: rgba(0, 0, 0, 0.25);
      }
    }

    &__mobile-filter-tab {
      position: fixed;
      left: 50%;
      bottom: calc(var(--small-padding) + env(safe-area-inset-bottom));
      z-index: 9999;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      padding: 8px 16px;
      transform: translateX(-50%);
      border: 1px solid var(--color-text);
      border-radius: var(--radius-pill);
      background-color: var(--color-bg-transparent);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      color: var(--color-text);
      font-family: var(--font-text-semibold);
      font-size: var(--text-s);
      text-transform: uppercase;
      letter-spacing: var(--button-letter-spacing);
      box-shadow: 0 4px 24px rgba(0, 0, 0, 0.16);
      cursor: grab;
      touch-action: none;

      &__chevron {
        display: inline-flex;
        transition: transform 0.2s ease;
      }

      &__count {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 16px;
        height: 16px;
        padding: 0 4px;
        border-radius: var(--radius-pill);
        background-color: var(--color-pink);
        color: var(--color-black);
        font-size: var(--text-s);
        line-height: 1;
      }

      &:active {
        cursor: grabbing;
      }
    }

    &__sheet-header {
      position: sticky;
      top: 0;
      z-index: 3;
      display: flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 auto;
      height: 52px;
      margin: 0 calc(var(--mid-padding) * -1);
      padding: 0 var(--mid-padding);
      background-color: var(--color-bg-transparent);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      border-bottom: 1px solid var(--color-grey);
      touch-action: none;
    }

    &__sheet-grabber {
      position: absolute;
      top: 8px;
      left: 50%;
      width: 44px;
      height: 5px;
      border-radius: var(--radius-pill);
      background-color: var(--color-dark-grey);
      transform: translateX(-50%);
    }

    &__sheet-title {
      font-family: var(--font-text-semibold);
      font-size: var(--text-s);
      text-transform: uppercase;
      letter-spacing: var(--button-letter-spacing);
    }

    &__sheet-close {
      position: absolute;
      right: var(--mid-padding);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--color-text);
      cursor: pointer;
    }

    &__mobile-filter {
      display: contents;
    }

    &__mobile-filter-block {
      display: flex;
      flex-direction: column;
      gap: var(--small-padding);

      &__title {
        font-size: var(--text-s);
        font-family: var(--font-text-semibold);
        text-transform: uppercase;
        color: var(--color-text);
        padding-left: var(--small-padding);
        margin: 0;
      }

      &__panel {
        background-color: rgba(255, 255, 255, 0.45);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid var(--color-bg);
        border-radius: var(--radius-media);
        padding: var(--mid-padding);
        overflow: hidden;

        @media (prefers-color-scheme: dark) {
          background-color: rgba(0, 0, 0, 0.35);
        }
      }

      &--city {
        order: 1;
      }

      &--tags {
        order: 2;

        &.has-active-filters.has-filter-tags .content-grid__mobile-filter-block__panel {
          border-bottom-left-radius: 0;
          border-bottom-right-radius: 0;
          border-bottom: none;
        }
      }
    }

    &__mobile-filter-cities {
      &__tags {
        display: flex;
        flex-wrap: nowrap;
        justify-content: flex-start;
        align-items: center;
        gap: var(--small-padding);
        width: 100%;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
        scrollbar-width: none;
        -ms-overflow-style: none;

        &::-webkit-scrollbar {
          display: none;
        }

        .filter-tag--city {
          flex-shrink: 0;
          background-color: var(--color-dark-grey);
          color: var(--color-text);
          padding: var(--small-padding) var(--mid-padding);
          border-radius: var(--radius-pill);
          border: 1px solid transparent;
          font-size: var(--text-s);
          text-transform: uppercase;
          font-family: var(--font-text);
          cursor: pointer;
          transition: all 0.2s ease;

          &.filter-tag--active {
            background-color: var(--theme-color);
            color: var(--color-bg);
            border-color: transparent;
          }
        }
      }
    }

    &__mobile-filter-active {
      display: flex;
      align-items: flex-start;
      gap: var(--small-padding);
      padding: 0;

      &__clear {
        flex-shrink: 0;
        display: none;;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        margin-top: var(--small-padding);
        padding: 0;
        background: transparent;
        border: none;
        cursor: pointer;
      }

      .active-filters__list {
        display: flex;
        flex-flow: row wrap;
        justify-content: flex-start;
        align-items: flex-start;
        align-content: flex-start;
        gap: var(--small-padding);
        flex: 1;
        min-width: 0;
      }

      .active-filter.tag {
        flex-shrink: 0;
        background-color: var(--theme-color);
        color: var(--color-bg);
        border: 1px solid var(--theme-color);
        border-radius: var(--radius-pill);
        font-size: var(--text-s);
        letter-spacing: var(--button-letter-spacing);
        font-family: var(--font-text);
        text-transform: uppercase;
        padding: var(--small-padding) calc(var(--base-padding) + 10px)
          var(--small-padding) var(--base-padding);
        position: relative;
        min-width: max-content;

        .close-cross {
          transform: translate(0, -1px);
          right: 6px;
          position: absolute;
        }

        &__name {
          min-width: max-content;
          cursor: pointer;
          font-size: var(--text-s);
          letter-spacing: var(--button-letter-spacing);
          font-family: var(--font-text);
          padding: 0;
        }
      }
    }

    &__mobile-filter-bar {
      order: 4;
      display: flex;
      justify-content: center;
      align-items: center;
      padding: var(--small-padding) var(--mid-padding);
      background-color: rgba(255, 255, 255, 0.45);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid var(--color-bg);
      border-radius: var(--radius-pill);

      @media (prefers-color-scheme: dark) {
        background-color: rgba(0, 0, 0, 0.35);
      }

      .mobile-sort-options {
        display: flex;
        justify-content: center;
        align-items: center;
        gap: var(--mid-margin);
        flex-wrap: wrap;

        .sort-button {
          display: flex;
          align-items: center;
          gap: var(--small-padding);
          background-color: transparent;
          border: none;
          font-size: var(--text-s);
          color: var(--color-text);
          text-transform: uppercase;
          font-family: var(--font-text-semibold);
          cursor: pointer;
          transition: color 0.2s ease;
          padding: 0;

          .dot {
            width: 10px;
            height: 10px;
            border-radius: 50%;
            background-color: var(--color-dark-grey);
            transition: background-color 0.2s ease;
          }

          &.active {
            color: var(--theme-color);

            .dot {
              background-color: var(--theme-color);
            }
          }
        }
      }
    }

    &__filters {
      &--in-mobile-panel {
        order: 3;
        margin-top: 0;
        padding: 0;
        background-color: transparent;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        border: 0;
        border-radius: 0;

        &.content-grid__filters--no-active-above {
          margin-top: 0;
          border-top: 0;
          border-radius: 0;
        }

        .filter-container {
          gap: var(--mid-padding);
        }

        .filter-category {
          position: static;
          width: 100%;
          transform: none;
          opacity: 1;
          padding: 0;
          border: none;
          border-radius: 0;
          background: transparent;
          backdrop-filter: none;
          display: flex;
          flex-direction: column;
          align-items: stretch;
          row-gap: var(--mid-padding);
        }

        .filter-genres,
        .filter-tags {
          max-width: 100%;
          width: 100%;
          margin: 0;
          justify-content: flex-start;
        }


        .filter-type {
          background-color: var(--color-bg);
          color: var(--color-text);
          border: 1px solid var(--color-text);

          &--active {
            background-color: var(--color-text);
            color: var(--color-bg);
          }
        }

        .filter-tag:not(.filter-tag--city) {
          background-color: var(--color-bg);
          color: var(--color-text);
          border: 1px solid var(--color-text);

          &.filter-tag--active {
            background-color: var(--color-text);
            color: var(--color-bg);
          }
        }

        .filter-tag--genre {
          background-color: var(--color-bg);
          color: var(--color-text);
          border: 1px solid var(--color-text);

          &.filter-tag--active {
            background-color: var(--color-text);
            color: var(--color-bg);
          }
        }

        .filter-tag--genre.filter-tag--overridden {
          background-color: var(--color-darker-grey);
          border-color: var(--color-dark-grey);
          color: var(--color-text);
        }

        .filter-genres .filter-tag--subgenre {
          background-color: var(--color-bg);
          border-color: var(--color-pink);

          &.filter-tag--active {
            background-color: var(--color-pink);
            border-color: var(--color-pink);
            color: var(--color-black);
          }
        }
      }

      &:not(&--in-mobile-panel) {
        .filter-category {
          position: static;
          width: 100%;
          transform: none;
          opacity: 1;
          padding: var(--mid-padding);
          border-radius: 0 0 var(--radius-media) var(--radius-media);
          border: none;
          border-top: 1px solid var(--color-grey);
          background-color: var(--color-bg-transparent);
          backdrop-filter: blur(10px);
          display: flex;
          flex-direction: column;
          align-items: center;
          row-gap: var(--small-padding);
        }

        .filter-genres {
          max-width: 100%;
          width: 100%;
          margin: 0;
        }

        .filter-tags {
          max-width: 100%;
          width: 100%;
          margin: 0;
        }

      }
    }

    &__container {
      margin-top: 0;
    }

    /* Grid layout: 2 columns */
    &__items {
      gap: calc(var(--big-margin) / 2) calc(var(--big-margin));
    }
  }

  .module-grid {
    .grid-item {
      max-width: calc(50% - calc(var(--big-margin) / 2));
      
      &:nth-child(3n) {
        margin-right: auto;
      }
      
      &:nth-child(2n) {
        margin-right: 0;
      }
    }
    
    &--image .grid-item {
      flex-direction: column;
      :deep(img),
      :deep(.video-wrapper) {
        width: 100%;
      }
      &__content {
        width: 100%;
        padding: var(--mid-padding) 0 0 0;
      }
    }
    
    &.words {
      .grid-item {
        max-width: calc(50% - var(--big-padding) * 1.5);
      }
    }
  }
}

/* Pool/words previously collapsed to a single column at ≤900px while
   shows/sets stayed 2-up — inconsistent. Responsive behaviour is now uniform:
   pool/shows go 3 cols (desktop) → 2 cols (≤1100px) → 1 col (≤600px). Words is
   always 2 cols above 600px — never 3, by its own card design (see &.words
   above) — and collapses to 1 col at ≤600px like everything else. */

/* Mobile: 1 column */
@media (max-width: 600px) {
  .content-grid {
    &__mobile-filter-cities {
      &__tags .filter-tag--city {
        font-size: var(--text-s);
        padding: 6px 12px;
      }
    }

    &__mobile-filter-bar .mobile-sort-options {
      gap: var(--mid-padding);

      .sort-button {
        font-size: var(--text-s);

        .dot {
          width: 8px;
          height: 8px;
        }
      }
    }

    &__items {
      gap: calc(var(--big-margin) / 2);
    }
  }
  
  .module-grid {
    .grid-item {
      max-width: 100%;
      flex: 1 1 100%;
      width: 100%;
      
      &:nth-child(2n),
      &:nth-child(3n) {
        margin-right: 0;
      }
    }
    
    &.words {
      .grid-item,
      .content-grid__items .grid-item {
        flex: 1 1 100%;
        max-width: 100%;
        width: 100%;
      }
    }

    &.pool .grid-item {
      flex: 1 1 100%;
      max-width: 100%;
      width: 100%;
    }
  }
}

.mobile-filter-backdrop-enter-active,
.mobile-filter-backdrop-leave-active {
  transition: opacity 0.45s cubic-bezier(0.22, 1, 0.36, 1);
}

.mobile-filter-backdrop-enter-from,
.mobile-filter-backdrop-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .mobile-filter-backdrop-enter-active,
  .mobile-filter-backdrop-leave-active {
    transition: none;
  }

  .content-grid__filter-section,
  .content-grid__filter-section.is-mobile-open {
    transition: none;
  }
}

@media screen and (max-width: 900px) {
  .content-grid .grid-item__content {
    margin: var(--card-content-padding-y) 0 0 0;
    gap: var(--card-content-gap);
  }

  .content-grid.words .content-grid__items .grid-item__content {
    gap: var(--card-content-gap);
    padding: var(--card-content-padding-y) var(--card-content-padding-x);

    .read-more {
      transform: translate(
        0,
        calc(var(--card-content-padding-y) * -1 - 50%)
      );
    }
  }
}
@media (min-width: 1101px) {
  .content-grid {
    padding-bottom: max(var(--filter-dock-height, 0px), 160px);
  }

  .content-grid__filter-section {
    position: fixed;
    top: auto;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 9999;
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 0 var(--big-margin)
      calc(var(--small-padding) + env(safe-area-inset-bottom));
    border-radius: 0;
    background: transparent;
    pointer-events: none;
  }

  .content-grid__filter-section::before {
    display: none;
  }

  .content-grid__filter-section > * {
    pointer-events: auto;
  }

  /* One blurred layer behind the dock, faded by a mask. This reads as a
     gradient blur without stacking a blur div per level. */
  .content-grid__filter-blur {
    display: block;
    position: fixed;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 9998;
    height: 30vh;
    pointer-events: none;
    backdrop-filter: blur(32px);
    -webkit-backdrop-filter: blur(32px);
    mask-image: linear-gradient(
      to top,
      rgba(0, 0, 0, 1) 0%,
      rgba(0, 0, 0, 1) 35%,
      rgba(0, 0, 0, 0.8) 60%,
      rgba(0, 0, 0, 0.4) 85%,
      rgba(0, 0, 0, 0) 100%
    );
    -webkit-mask-image: linear-gradient(
      to top,
      rgba(0, 0, 0, 1) 0%,
      rgba(0, 0, 0, 1) 35%,
      rgba(0, 0, 0, 0.8) 60%,
      rgba(0, 0, 0, 0.4) 85%,
      rgba(0, 0, 0, 0) 100%
    );
  }

  .content-grid__filters {
    order: 2;
    width: 100%;
    max-width: var(--page-max-width);
    max-height: 40vh;
    margin: 0 auto;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--color-pink) transparent;

    &::-webkit-scrollbar {
      display: block;
      width: 8px;
    }

    &::-webkit-scrollbar-track {
      background: transparent;
    }

    &::-webkit-scrollbar-thumb {
      background: var(--color-pink);
      border: 2px solid transparent;
      border-radius: var(--radius-circle);
      background-clip: padding-box;
    }

    &::-webkit-scrollbar-thumb:hover {
      background: var(--color-text);
    }
  }

  .content-grid__filter-section .filter-category {
    position: static;
    width: 100%;
    max-width: none;
    margin: 0;
    padding: 10px 0 4px;
    transform: none;
    border: 0;
    border-radius: 0;
    background: transparent;
    /* Fully transparent tag cloud: no tint, no backdrop blur. */
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    opacity: 1;
  }

  .content-grid__filter-section .filter-category.active {
    opacity: 1;
  }

  .content-grid__filters .filter-container {
    gap: 0;
  }

  .content-grid__filter-section .filter-genres {
    width: 100%;
    max-width: 100%;
    margin: 0;
  }

  .content-grid__filter-bar--desktop {
    order: 3;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: var(--small-padding);
    width: 100%;
    max-width: var(--page-max-width);
    margin: 0 auto;
    padding: 8px 14px;
    border: 1px solid var(--color-text);
    border-radius: var(--radius-pill);
    background: transparent;
    backdrop-filter: blur(18px);
  }

  .content-grid__filter-bar--desktop .filter-bar__left {
    display: flex;
    align-items: center;
    gap: var(--small-padding);
    min-width: 0;
    overflow: hidden;
  }

  .content-grid__filter-bar--desktop .filter-cities {
    width: auto;
    flex: 1 1 auto;
    min-width: 0;
    padding: 0;
    overflow-x: auto;
  }

  .content-grid__filter-bar--desktop .filter-cities__title,
  .content-grid__filter-bar--desktop .sort-options__title {
    color: var(--color-text);
  }

  .content-grid__filter-bar--desktop .filter-cities .filter-tag {
    background-color: var(--color-dark-grey);
    color: var(--color-white);
  }

  .content-grid__filter-bar--desktop
    .filter-cities
    .filter-tag.filter-tag--active,
  .content-grid__filter-bar--desktop .filter-cities .filter-tag:hover {
    background-color: var(--theme-color);
    color: var(--color-bg);
  }

  .content-grid__filter-bar--desktop .filter-bar__density {
    display: flex;
    justify-content: center;
  }

  .content-grid__filter-bar--desktop .sort-options {
    width: auto;
    justify-content: flex-end;
    padding: 0;
    border-left: 0;
  }

  .content-grid__filter-bar--desktop .sort-options button {
    color: var(--color-text);
  }

  .content-grid__filter-bar--desktop .sort-options button .dot {
    background-color: var(--color-text);
  }

  .content-grid__filter-bar--desktop .sort-options button.active,
  .content-grid__filter-bar--desktop .sort-options button:hover {
    color: var(--theme-color);
  }

  .content-grid__filter-bar--desktop .sort-options button.active .dot,
  .content-grid__filter-bar--desktop .sort-options button:hover .dot {
    background-color: var(--theme-color);
  }
}

@keyframes pearl-in {
  from {
    opacity: 0;
    transform: translateX(-12px) scale(0.8);
  }

  to {
    opacity: 1;
    transform: translateX(0) scale(1);
  }
}

@keyframes feed-dot {
  0%,
  100% {
    opacity: 0.25;
    transform: translateY(0);
  }

  50% {
    opacity: 1;
    transform: translateY(-3px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .content-grid__feed-dot {
    animation: none;
    opacity: 0.6;
  }
}
</style>