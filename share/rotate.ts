// gentle-acc-rotate: switch to the next gentle-acc account when the current one
// hits a rate limit or quota. Loaded by `gentle-acc auto` with `pi -e`.
//
// GENTLE_ACC_ROTATION_HOMES  newline-separated "name=agent-home" entries, in order
// GENTLE_ACC_ACCOUNT         the account pi was launched with (its own auth.json)
// GENTLE_ACC_COOLDOWN_SECS   cooldown when the provider sends no retry-after (default 600)
//
// The next account's credential is installed as pi's in-memory runtime API key,
// so pi builds the request (API key vs OAuth headers and payload) exactly as it
// would for a stored credential. Nothing is written to disk and credential values
// are never printed.
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Account = { name: string; home: string };
type Cred = { key: string } | { skip: string };

const LIMIT_RE = /(?<![a-z0-9])429(?![a-z0-9])|rate.?limit|too many requests|quota|usage.?limit/i;

function parseAccounts(raw: string | undefined): Account[] {
	return (raw ?? "")
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const i = line.indexOf("=");
			return { name: line.slice(0, i), home: line.slice(i + 1) };
		})
		.filter((a) => a.name && a.home);
}

function readCred(home: string, provider: string): Cred {
	let data: any;
	try {
		data = JSON.parse(readFileSync(join(home, "auth.json"), "utf8"));
	} catch {
		return { skip: "no auth.json" };
	}
	const c = data?.[provider];
	if (!c) return { skip: `not signed in to ${provider}` };
	if (c.type === "oauth") {
		if (typeof c.access !== "string") return { skip: "oauth entry without token" };
		if (typeof c.expires === "number" && c.expires <= Date.now()) {
			// Refreshing here would rotate the refresh token without saving it.
			return { skip: "oauth token expired; launch that account once to refresh it" };
		}
		return { key: c.access };
	}
	if (typeof c.key !== "string" || !c.key) return { skip: "no key" };
	if (c.key.startsWith("!") || c.key.startsWith("$")) return { skip: "command/env keys unsupported" };
	return { key: c.key };
}

function parseRetryAfter(value: string | null): number | undefined {
	if (!value) return undefined;
	const secs = Number(value);
	if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
	const at = Date.parse(value);
	return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

export default function (pi: any) {
	const accounts = parseAccounts(process.env.GENTLE_ACC_ROTATION_HOMES);
	const launched = process.env.GENTLE_ACC_ACCOUNT ?? "";
	if (accounts.length < 2 || !accounts.some((a) => a.name === launched)) return;

	const defaultCooldownMs = (Number(process.env.GENTLE_ACC_COOLDOWN_SECS) || 600) * 1000;
	const current = new Map<string, string>(); // provider -> account in use
	const cooldown = new Map<string, number>(); // "provider\0account" -> epoch ms
	let lastLimit: { at: number; retryAfterMs?: number } | undefined;
	let exhaustedNotified = false;

	// The 429 never reaches after_provider_response (the SDK throws first), so
	// watch fetch responses only to learn the server's retry-after.
	const origFetch = globalThis.fetch;
	if (typeof origFetch === "function") {
		globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
			const res = await origFetch(...args);
			if (res.status === 429) {
				lastLimit = { at: Date.now(), retryAfterMs: parseRetryAfter(res.headers.get("retry-after")) };
			}
			return res;
		};
	}

	const say = (ctx: any, text: string, level = "warning") => {
		if (ctx?.hasUI && ctx.ui?.notify) ctx.ui.notify(text, level);
		else process.stderr.write(`gentle-acc: ${text}\n`);
	};

	pi.on("message_end", async (event: any, ctx: any) => {
		const msg = event.message;
		if (msg?.role !== "assistant" || msg.stopReason !== "error") return;
		const errorText = String(msg.errorMessage ?? "");
		if (!LIMIT_RE.test(errorText)) return;
		const provider: string = msg.provider ?? ctx.model?.provider;
		if (!provider) return;

		const runtime = ctx.modelRegistry?.runtime;
		if (typeof runtime?.setRuntimeApiKey !== "function" || typeof runtime?.removeRuntimeApiKey !== "function") {
			say(ctx, "rotation unavailable: this pi version has no runtime credential API");
			return;
		}

		const now = Date.now();
		const from = current.get(provider) ?? launched;
		const recent = lastLimit && now - lastLimit.at < 60_000 ? lastLimit.retryAfterMs : undefined;
		lastLimit = undefined;
		cooldown.set(`${provider}\0${from}`, now + (recent ?? defaultCooldownMs));

		const start = accounts.findIndex((a) => a.name === from);
		const skipped: string[] = [];
		for (let step = 1; step < accounts.length; step++) {
			const next = accounts[(start + step) % accounts.length];
			if ((cooldown.get(`${provider}\0${next.name}`) ?? 0) > now) continue;
			if (next.name === launched) {
				await runtime.removeRuntimeApiKey(provider);
			} else {
				const cred = readCred(next.home, provider);
				if ("skip" in cred) {
					skipped.push(`${next.name}: ${cred.skip}`);
					continue;
				}
				await runtime.setRuntimeApiKey(provider, cred.key);
			}
			current.set(provider, next.name);
			exhaustedNotified = false;
			const reason = /(?<![a-z0-9])429(?![a-z0-9])/.test(errorText) ? "429" : "rate limit";
			say(ctx, `rotated ${provider}: ${from} -> ${next.name} (${reason})`);
			return;
		}

		if (exhaustedNotified) return;
		exhaustedNotified = true;
		let earliest: { name: string; until: number } | undefined;
		for (const a of accounts) {
			const until = cooldown.get(`${provider}\0${a.name}`);
			if (until && (!earliest || until < earliest.until)) earliest = { name: a.name, until };
		}
		const when = earliest ? `${new Date(earliest.until).toLocaleTimeString()} (${earliest.name})` : "unknown";
		const extra = skipped.length ? `; skipped ${skipped.join(", ")}` : "";
		say(ctx, `all ${provider} accounts are rate-limited; earliest reset ${when}${extra}`, "error");
	});
}
