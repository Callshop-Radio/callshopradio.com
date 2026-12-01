// The public room. In production it reads the Manager through the small BFF
// (`/api/chat/*`); in the local preview it can still run on mock data so the
// window can be designed without a backend. Posting is not wired yet: that
// needs the listener-account BFF.

import {
	CHAT_PACKS,
	type ChatPack,
	type ChatSticker,
} from "~~/layers/base/data/chatPacks";

export type ChatRole = "listener" | "host" | "editor" | "admin";

export interface ChatAuthor {
	id: string;
	name: string;
	initials: string;
	role: ChatRole;
	avatar?: string | null;
}

export interface ChatTrack {
	id: string;
	artist: string | null;
	title: string | null;
}

export interface ChatMessage {
	id: number;
	kind: "text" | "sticker" | "event" | "track";
	author: ChatAuthor | null;
	body: string;
	sticker: ChatSticker | null;
	track?: ChatTrack | null;
	time: string;
	deleted?: boolean;
}

export interface ChatHost {
	name: string;
	showTitle: string | null;
}

interface ServerMessage {
	id: number;
	kind: "text" | "sticker" | "event" | "track";
	role: ChatRole | null;
	name: string | null;
	avatar?: string | null;
	body: string | null;
	sticker: {
		slug: string;
		alt: string;
		w: number;
		h: number;
		url: string;
	} | null;
	track?: { id: string; artist: string | null; title: string | null } | null;
	at: string;
	deleted: boolean;
}

const STICKER_INDEX = new Map<string, ChatSticker>(
	CHAT_PACKS.flatMap((pack) => pack.stickers.map((s) => [s.slug, s])),
);

const sticker = (slug: string): ChatSticker | null =>
	STICKER_INDEX.get(slug) ?? null;

const author = (
	id: string,
	name: string,
	role: ChatRole = "listener",
): ChatAuthor => ({
	id,
	name,
	initials: name.slice(0, 2).toUpperCase(),
	role,
});

const INCOMING = [
	{ name: "Alina", body: "der übergang gerade war fies gut" },
	{ name: "Timo", body: "bleibt die sendung noch bis 22?" },
	{ name: "Nina", body: "die sticker sind ja mal herrlich" },
	{ name: "Oskar", body: "höre zum ersten mal rein, sehr schön hier" },
];

// Polling is shared: every mounted consumer (popup, button) holds one
// reference, and the loop runs while at least one is mounted. `pollLoop` is
// true while a request or a timer is pending, so a remount during a request
// does not start a second loop.
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let pollLoop = false;
let pollers = 0;

const timeOf = (iso: string) => {
	const date = new Date(iso);
	return Number.isNaN(date.getTime())
		? ""
		: date.toLocaleTimeString("de-DE", {
				hour: "2-digit",
				minute: "2-digit",
			});
};

const toMessage = (dto: ServerMessage): ChatMessage => {
	if (dto.kind === "track") {
		return {
			id: dto.id,
			kind: "track",
			author: null,
			body: "",
			sticker: null,
			track: dto.track || null,
			time: timeOf(dto.at),
			deleted: dto.deleted,
		};
	}
	if (dto.kind === "event") {
		return {
			id: dto.id,
			kind: "event",
			author: null,
			body: dto.body || "",
			sticker: null,
			time: timeOf(dto.at),
		};
	}
	const name = dto.name || "Gast";
	return {
		id: dto.id,
		kind: dto.kind,
		author: {
			id: String(dto.id),
			name,
			initials: name.slice(0, 2).toUpperCase(),
			role: dto.role || "listener",
			avatar: dto.avatar ?? null,
		},
		body: dto.body || "",
		sticker: dto.sticker
			? {
					slug: dto.sticker.slug,
					alt: dto.sticker.alt,
					src: dto.sticker.url,
					w: dto.sticker.w,
					h: dto.sticker.h,
				}
			: null,
		time: timeOf(dto.at),
		deleted: dto.deleted,
	};
};

const toPack = (pack: {
	slug: string;
	title: string;
	stickers: Array<{
		id?: number;
		slug: string;
		alt: string;
		w: number;
		h: number;
		url: string;
	}>;
}): ChatPack => ({
	slug: pack.slug,
	title: pack.title,
	stickers: pack.stickers.map((entry) => ({
		id: entry.id,
		slug: entry.slug,
		alt: entry.alt,
		src: entry.url,
		w: entry.w,
		h: entry.h,
	})),
});

export const useChatRoom = () => {
	const config = useRuntimeConfig();
	const real = Boolean(config.public.chatReal);
	const account = useAccountStore();
	const accountUi = useAccountUi();

	const packs = useState<ChatPack[]>("chat-packs", () =>
		real ? [] : CHAT_PACKS,
	);
	const messages = useState<ChatMessage[]>("chat-mock-messages", () => []);
	const mockSignedIn = useState<boolean>("chat-mock-signed-in", () => false);
	const signedIn = computed(() =>
		real ? account.sessionState === "authenticated" : mockSignedIn.value,
	);
	const host = useState<ChatHost | null>("chat-mock-host", () => null);
	const people = useState<Array<{ name: string; role: ChatRole }>>(
		"chat-people",
		() => [],
	);
	const cursor = useState<{ after: number; since: string | null }>(
		"chat-cursor",
		() => ({ after: 0, since: null }),
	);
	const packsVersion = useState<string | null>(
		"chat-packs-version",
		() => null,
	);
	const loaded = useState<boolean>("chat-loaded", () => !real);

	const me = computed<ChatAuthor | null>(() =>
		signedIn.value ? author("me", "Du", "listener") : null,
	);
	const displayPeople = computed(() => people.value);
	const online = computed(() => displayPeople.value.length);
	const peopleNames = computed(() =>
		displayPeople.value.map((person) => person.name).join(", "),
	);

	const clock = () =>
		new Date().toLocaleTimeString("de-DE", {
			hour: "2-digit",
			minute: "2-digit",
		});

	const nextId = () =>
		messages.value.reduce((max, m) => Math.max(max, m.id), 0) + 1;

	const push = (message: Omit<ChatMessage, "id">) => {
		messages.value = [...messages.value, { ...message, id: nextId() }];
	};

	const postToRoom = async (payload: Record<string, unknown>) => {
		const data = await $fetch<{ message?: ServerMessage }>(
			"/api/chat/messages",
			{
				method: "POST",
				body: {
					...payload,
					clientId: crypto.randomUUID().replace(/-/g, ""),
				},
			},
		);
		if (!data?.message) return;
		const incoming = toMessage(data.message);
		messages.value = [
			...messages.value.filter((message) => message.id !== incoming.id),
			incoming,
		].sort((a, b) => a.id - b.id);
		cursor.value = {
			after: incoming.id,
			since: new Date().toISOString(),
		};
	};

	const sendText = async (body: string) => {
		const text = body.trim().slice(0, 500);
		if (!text) return;

		if (!real) {
			if (!me.value) return;
			push({
				kind: "text",
				author: me.value,
				body: text,
				sticker: null,
				time: clock(),
			});
			return;
		}

		if (!signedIn.value) return;
		try {
			await postToRoom({ body: text });
		} catch {
			// Keep the draft out of the room until the next successful poll.
		}
	};

	const findSticker = (slug: string): ChatSticker | null => {
		for (const pack of packs.value) {
			const found = pack.stickers.find((entry) => entry.slug === slug);
			if (found) return found;
		}
		return sticker(slug);
	};

	const sendSticker = async (stickerSlug: string) => {
		const chosen = findSticker(stickerSlug);
		if (!chosen) return;

		if (!real) {
			if (!me.value) return;
			push({
				kind: "sticker",
				author: me.value,
				body: "",
				sticker: chosen,
				time: clock(),
			});
			return;
		}

		if (!signedIn.value || !chosen.id) return;
		try {
			await postToRoom({ stickerId: chosen.id });
		} catch {
			// The picker stays open so a second tap can retry.
		}
	};

	const signIn = () => {
		if (real) {
			accountUi.openLogin();
			return;
		}
		mockSignedIn.value = true;
	};

	const signOut = () => {
		mockSignedIn.value = false;
	};

	const hostJoin = () => {
		if (real || host.value) return;
		host.value = { name: "Moderation", showTitle: null };
		push({
			kind: "event",
			author: null,
			body: "Die Moderation ist jetzt im Chat.",
			sticker: null,
			time: clock(),
		});
	};

	const hostLeave = () => {
		if (real || !host.value) return;
		host.value = null;
		push({
			kind: "event",
			author: null,
			body: "Die Moderation hat den Chat verlassen. Der Raum bleibt offen.",
			sticker: null,
			time: clock(),
		});
	};

	const simulateIncoming = () => {
		if (real) return;
		const pick = INCOMING[messages.value.length % INCOMING.length];
		if (!pick) return;
		const known = messages.value.find(
			(m) => m.author?.name === pick.name,
		)?.author;
		push({
			kind: "text",
			author: known ?? author(pick.name.toLowerCase(), pick.name),
			body: pick.body,
			sticker: null,
			time: clock(),
		});
	};

	const reset = () => {
		if (real) return;
		messages.value = [];
		mockSignedIn.value = false;
		host.value = null;
	};

	const loadPacks = async () => {
		const data = await $fetch<{ packs: Parameters<typeof toPack>[0][] }>(
			"/api/chat/packs",
		);
		packs.value = (data.packs || []).map(toPack);
	};

	const applyState = (data: {
		now: string;
		messages: ServerMessage[];
		deleted: Array<{ id: number }>;
		presence: {
			hosts: Array<{ name: string; showTitle: string | null }>;
			team?: Array<{ name: string; role: string | null }>;
			people?: Array<{ name: string; role: string | null }>;
			staff: number;
			online: number;
		};
		packsVersion: string | null;
	}) => {
		const byId = new Map(
			messages.value.map((message) => [message.id, message]),
		);
		for (const dto of data.messages || []) byId.set(dto.id, toMessage(dto));
		for (const gone of data.deleted || []) {
			const message = byId.get(gone.id);
			if (message) {
				byId.set(gone.id, {
					...message,
					deleted: true,
					body: "",
					sticker: null,
				});
			}
		}
		messages.value = [...byId.values()].sort((a, b) => a.id - b.id).slice(-200);

		const newest = messages.value.at(-1)?.id ?? 0;
		cursor.value = { after: newest, since: data.now };

		const firstHost = data.presence?.hosts?.[0];
		host.value = firstHost
			? {
					name: firstHost.name,
					showTitle: firstHost.showTitle || "",
				}
			: null;
		people.value = (data.presence?.people || []).map((person) => ({
			name: person.name,
			role: (person.role || "listener") as ChatRole,
		}));

		if (data.packsVersion && data.packsVersion !== packsVersion.value) {
			packsVersion.value = data.packsVersion;
			loadPacks().catch(() => {});
		}
		loaded.value = true;
	};

	const poll = async () => {
		pollTimer = null;
		try {
			const data = await $fetch<Parameters<typeof applyState>[0]>(
				"/api/chat/state",
				{
					query: {
						...(cursor.value.after ? { after: cursor.value.after } : {}),
						...(cursor.value.since ? { since: cursor.value.since } : {}),
					},
				},
			);
			applyState(data);
		} catch {
			// Keep the last visible state; retry on the slower interval.
		}
		// The last consumer may have unmounted while the request was in flight.
		if (pollers > 0) pollTimer = setTimeout(poll, 3000);
		else pollLoop = false;
	};

	if (real) {
		onMounted(() => {
			if (account.sessionState === "unknown") {
				account.loadSession().catch(() => {});
			}
			pollers += 1;
			if (pollLoop) return;
			pollLoop = true;
			loadPacks().catch(() => {});
			poll();
		});
		onBeforeUnmount(() => {
			pollers -= 1;
			if (pollers > 0 || !pollTimer) return;
			clearTimeout(pollTimer);
			pollTimer = null;
			pollLoop = false;
		});
	}

	return {
		real,
		loaded,
		packs,
		messages,
		signedIn,
		me,
		host,
		online,
		people: displayPeople,
		peopleNames,
		sendText,
		sendSticker,
		signIn,
		signOut,
		hostJoin,
		hostLeave,
		simulateIncoming,
		reset,
	};
};
