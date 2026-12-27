/**
 * 会话互访的持久化状态：允许使用工具的调用方会话名单，
 * 以及每个调用方各自维护的会话备注。
 *
 * 状态只归本插件所有，不写进 profile 的 cordis.patch.yml，也不改动会话日志。
 * 默认位置：$DSH_HOME/dsh-session-access/state.json（没有 DSH_HOME 时为 ~/.dsh）。
 *
 * 形状：
 *   {
 *     "version": 1,
 *     "authorized": ["<调用方会话 id>", ...],
 *     "notes": { "<调用方会话 id>": { "<目标会话 id>": "口语备注" } }
 *   }
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** 备注的最大长度（按字符计）。 */
export const NOTE_MAX_LENGTH = 200;

/**
 * 本插件状态目录的默认位置。
 * @returns {string} `$DSH_HOME/dsh-session-access`。
 */
export function defaultRoot() {
	return join(process.env.DSH_HOME ?? join(homedir(), ".dsh"), "dsh-session-access");
}

function emptyState() {
	return { version: 1, authorized: [], notes: {} };
}

function normalizeNote(value) {
	return String(value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeLoaded(raw) {
	const state = emptyState();
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return state;
	if (Array.isArray(raw.authorized)) {
		const seen = new Set();
		for (const id of raw.authorized) {
			if (typeof id !== "string" || id.trim() === "" || seen.has(id)) continue;
			seen.add(id);
			state.authorized.push(id);
		}
	}
	if (raw.notes !== null && typeof raw.notes === "object" && !Array.isArray(raw.notes)) {
		for (const [callerId, targets] of Object.entries(raw.notes)) {
			if (targets === null || typeof targets !== "object" || Array.isArray(targets)) continue;
			const kept = {};
			for (const [targetId, note] of Object.entries(targets)) {
				if (typeof note !== "string") continue;
				const normalized = normalizeNote(note).slice(0, NOTE_MAX_LENGTH);
				if (normalized !== "") kept[targetId] = normalized;
			}
			if (Object.keys(kept).length > 0) state.notes[callerId] = kept;
		}
	}
	return state;
}

/**
 * 创建状态存储。
 * @param {{ rootDir?: string, file?: string }} [options] - 测试可指定独立目录。
 * @returns 存储对象。
 */
export function createStore(options = {}) {
	const rootDir = options.rootDir ?? defaultRoot();
	const file = options.file ?? join(rootDir, "state.json");
	let state = emptyState();
	const listeners = new Set();

	// 加载：文件不存在视为空；文件损坏时改名留证再从空开始，不让插件加载失败。
	if (existsSync(file)) {
		try {
			state = normalizeLoaded(JSON.parse(readFileSync(file, "utf8")));
		} catch (error) {
			try {
				renameSync(file, `${file}.corrupt-${Date.now()}`);
			} catch {
				// 留证失败也不该拖垮加载。
			}
			console.warn(`[dsh-session-access] state file could not be read, starting empty: ${String(error?.message ?? error)}`);
			state = emptyState();
		}
	}

	function persist(next) {
		mkdirSync(dirname(file), { recursive: true });
		const temp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
		writeFileSync(temp, JSON.stringify(next, null, 2) + "\n", "utf8");
		renameSync(temp, file);
	}

	function commit(mutate) {
		const next = structuredClone(state);
		const result = mutate(next);
		persist(next);
		state = next;
		for (const listener of [...listeners]) {
			try {
				listener(snapshot());
			} catch {
				// 监听方的失败不影响已经落盘的修改。
			}
		}
		return result;
	}

	function snapshot() {
		return {
			authorized: [...state.authorized],
			notes: structuredClone(state.notes),
		};
	}

	return {
		rootDir,
		file,
		/** 当前状态快照（副本）。 */
		snapshot,
		/** 当前被授权使用工具的调用方会话 id。 */
		isAuthorized(sessionId) {
			return typeof sessionId === "string" && state.authorized.includes(sessionId);
		},
		/**
		 * 授予或撤销一个调用方会话使用工具的权限。
		 * @param {string} sessionId - 调用方会话 id。
		 * @param {boolean} authorized - true 授予，false 撤销。
		 * @returns {string[]} 修改后的授权名单。
		 */
		authorize(sessionId, authorized) {
			if (typeof sessionId !== "string" || sessionId.trim() === "") throw new Error("会话 id 不能为空");
			if (!authorized) {
				if (!state.authorized.includes(sessionId)) return [...state.authorized];
				return commit((next) => {
					next.authorized = next.authorized.filter((id) => id !== sessionId);
					return [...next.authorized];
				});
			}
			if (state.authorized.includes(sessionId)) return [...state.authorized];
			return commit((next) => {
				next.authorized.push(sessionId);
				return [...next.authorized];
			});
		},
		/** 某个调用方视角下对目标会话的备注；没有时为空串。 */
		getNote(callerId, targetId) {
			return state.notes[callerId]?.[targetId] ?? "";
		},
		/**
		 * 设置某个调用方自己视角下对目标会话的备注；空串清除该备注。
		 * 只改动该调用方自己的备注，其他调用方不受影响。
		 * @param {string} callerId - 调用方会话 id；必须已被授权。
		 * @param {string} targetId - 目标会话 id。
		 * @param {string} note - 备注文本。
		 * @returns {string} 规范化后的备注；清除时为空串。
		 */
		setNote(callerId, targetId, note) {
			if (!state.authorized.includes(callerId)) throw new Error("调用方会话未被授权使用会话互访工具");
			if (typeof targetId !== "string" || targetId.trim() === "") throw new Error("目标会话 id 不能为空");
			const normalized = normalizeNote(note);
			if (normalized.length > NOTE_MAX_LENGTH) throw new Error(`备注最多 ${NOTE_MAX_LENGTH} 个字符`);
			if (normalized === "") {
				if (state.notes[callerId]?.[targetId] === undefined) return "";
				return commit((next) => {
					const targets = next.notes[callerId];
					if (targets !== undefined) {
						delete targets[targetId];
						if (Object.keys(targets).length === 0) delete next.notes[callerId];
					}
					return "";
				});
			}
			if (state.notes[callerId]?.[targetId] === normalized) return normalized;
			return commit((next) => {
				const targets = next.notes[callerId] ?? {};
				targets[targetId] = normalized;
				next.notes[callerId] = targets;
				return normalized;
			});
		},
		/**
		 * 订阅状态变化（授权、备注）。
		 * @param {(snapshot: {authorized: string[], notes: object}) => void} listener - 回调。
		 * @returns {() => void} 取消订阅。
		 */
		onChange(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
}
