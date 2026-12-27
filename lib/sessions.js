/**
 * 会话数据层：通过 DSH 的 Host 服务列出会话、读取对话表面、向目标会话异步投递消息。
 * 这里不做授权判断，授权由工具层与 HTTP 层负责。
 */
import { randomUUID } from "node:crypto";

/** 单条消息返回给模型时的最大字符数，超出截断并注明。 */
export const MAX_MESSAGE_CHARS = 4000;
/** read_session 默认返回的消息条数。 */
export const DEFAULT_READ_LIMIT = 12;

function isoOf(ms) {
	return typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** 把任意错误转成可读的短句，保留 DSH 错误码（若有）。 */
export function describeError(error) {
	if (error === null || error === undefined) return "未知错误";
	const code = typeof error.code === "string" && error.code !== "" ? `${error.code}: ` : "";
	const message = typeof error.message === "string" ? error.message : String(error);
	return (code + message).slice(0, 600);
}

function contentToText(content) {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const pieces = [];
	for (const part of content) {
		if (part === null || typeof part !== "object") continue;
		if (part.type === "text" && typeof part.text === "string") {
			if (part.text.trim() !== "") pieces.push(part.text);
		} else if (part.type === "image") {
			pieces.push("[图片]");
		} else if (part.type === "file" || part.type === "attachment") {
			pieces.push("[文件]");
		}
	}
	return pieces.join("\n").trim();
}

/**
 * 从会话表面事件提取可读的 user/assistant 对话文本，按 seq 升序。
 * 不返回系统提示、工具调用与工具结果，不触发任何会话激活。
 * @param {readonly any[]} events - sessionQuery.readSurface() 的事件数组。
 * @returns {{seq: number, role: string, source?: string, time: string | null, text: string}[]}
 */
export function extractMessages(events) {
	const rows = [];
	for (const event of events ?? []) {
		if (event === null || typeof event !== "object") continue;
		let role;
		let content;
		let source;
		if (event.type === "user/message") {
			role = "user";
			content = event.data?.content ?? event.data?.message?.content;
			source = event.data?.source?.kind;
		} else if (event.type === "assistant/message") {
			role = "assistant";
			content = event.data?.message?.content ?? event.data?.content;
		} else {
			continue;
		}
		const text = contentToText(content);
		if (text === "") continue;
		const row = { seq: event.seq, role, time: isoOf(event.time), text };
		if (role === "user" && typeof source === "string") row.source = source;
		rows.push(row);
	}
	return rows;
}

function truncate(text, max) {
	if (text.length <= max) return { text, truncated: false, originalLength: text.length };
	return { text: text.slice(0, max) + `\n…[已截断，原长 ${text.length} 字符]`, truncated: true, originalLength: text.length };
}

/**
 * 创建会话网关。
 * @param {any} ctx - 插件上下文，需提供 sessionController、sessionQuery、workspaceRegistry、agents。
 */
export function createSessionGateway(ctx) {
	// 在插件激活时一次性取得服务实例，异步处理请求时不再经由可能已失效的上下文按属性取服务。
	const sessionController = ctx.sessionController;
	const sessionQuery = ctx.sessionQuery;
	const workspaceRegistry = ctx.workspaceRegistry;
	const agents = ctx.agents;
	/**
	 * 列出全部普通会话（跨工作区），带标题、工作区、路径、运行/归档状态。
	 * subagent 自己派生的会话不列入。不激活冷会话。
	 */
	async function listAll(signal) {
		let value;
		try {
			value = await sessionController.list({}, signal ?? AbortSignal.timeout(15000));
		} catch (error) {
			throw new Error(`读取会话列表失败：${describeError(error)}`);
		}
		const items = Array.isArray(value?.items) ? value.items : [];
		const ordinary = items.filter((item) => item !== null && typeof item === "object"
			&& typeof item.sessionId === "string" && item.origin !== "subagent");

		const titles = new Map();
		const unknownTitleIds = [];
		for (const item of ordinary) {
			// 会话摘要自带已缓存的标题投影时优先使用，避免为每条会话回放整份日志。
			const values = item.projections?.values;
			if (values !== null && typeof values === "object" && Object.prototype.hasOwnProperty.call(values, "title")) {
				const title = values.title;
				if (typeof title === "string" && title.trim() !== "") titles.set(item.sessionId, title);
			} else {
				unknownTitleIds.push(item.sessionId);
			}
		}
		if (unknownTitleIds.length > 0) {
			try {
				// 标题读取不复用列表请求的取消信号：该信号被会话列表消费后可能已结束，复用会让全部标题静默落空。
				const results = await sessionQuery.readTitleSnapshots(unknownTitleIds);
				for (const result of results ?? []) {
					if (result?.status === "fulfilled" && typeof result.value?.title?.title === "string") {
						titles.set(result.sessionId, result.value.title.title);
					}
				}
			} catch {
				// 标题取不到不影响列会话；界面与工具回退为无标题。
			}
		}

		let archivedIds = [];
		try {
			archivedIds = [...(workspaceRegistry.archivedSessionIds ?? [])];
		} catch {
			archivedIds = [];
		}
		const archivedSet = new Set(archivedIds);

		const workspaceBySession = new Map();
		try {
			for (const workspace of workspaceRegistry.list() ?? []) {
				for (const sessionId of workspace.sessionIds ?? []) {
					workspaceBySession.set(sessionId, {
						workspace_id: workspace.id ?? null,
						workspace: workspace.title ?? null,
						workspace_path: workspace.path ?? null,
					});
				}
			}
		} catch {
			// 工作区信息取不到时只靠 cwd。
		}

		const liveIds = new Set((agents.list() ?? []).map((agent) => agent.id));
		const rows = ordinary.map((item) => {
			const workspace = workspaceBySession.get(item.sessionId);
			return {
				session_id: item.sessionId,
				title: titles.get(item.sessionId) ?? null,
				cwd: item.cwd ?? null,
				workspace: workspace?.workspace ?? null,
				workspace_id: workspace?.workspace_id ?? null,
				workspace_path: workspace?.workspace_path ?? null,
				running: item.running === true,
				agent_available: item.agentAvailable === true || liveIds.has(item.sessionId),
				archived: archivedSet.has(item.sessionId),
				blank: item.blank === true,
				updated_at: isoOf(item.updatedAt),
				updated_ms: typeof item.updatedAt === "number" ? item.updatedAt : 0,
			};
		});
		rows.sort((a, b) => (b.updated_ms - a.updated_ms) || a.session_id.localeCompare(b.session_id));
		return rows;
	}

	/** 找普通会话；找不到返回 null。 */
	async function find(sessionId, signal) {
		const rows = await listAll(signal);
		return rows.find((row) => row.session_id === sessionId) ?? null;
	}

	/**
	 * 轻量查找：只读会话摘要，不取标题、工作区，不回放任何会话日志。
	 * 管理界面的授权与备注保存只需要确认目标存在和是否归档，不必为此做昂贵的标题读取。
	 */
	async function findBasic(sessionId, signal) {
		let value;
		try {
			value = await sessionController.list({}, signal ?? AbortSignal.timeout(15000));
		} catch (error) {
			throw new Error(`读取会话列表失败：${describeError(error)}`);
		}
		const items = Array.isArray(value?.items) ? value.items : [];
		const item = items.find((entry) => entry !== null && typeof entry === "object"
			&& entry.sessionId === sessionId && entry.origin !== "subagent");
		if (item === undefined) return null;
		let archived = false;
		try {
			archived = [...(workspaceRegistry.archivedSessionIds ?? [])].includes(sessionId);
		} catch {
			archived = false;
		}
		return { session_id: sessionId, archived, running: item.running === true };
	}

	/**
	 * 读取某个会话最近的对话文本（只读，不激活目标）。
	 * @returns 会话元数据、消息列表、是否还有更早的消息。
	 */
	async function read(sessionId, { limit = DEFAULT_READ_LIMIT, beforeSeq } = {}, signal) {
		let snapshot;
		try {
			snapshot = await sessionQuery.readSurface(sessionId);
		} catch (error) {
			throw new Error(`读取会话 ${sessionId} 失败：${describeError(error)}`);
		}
		if (snapshot === null || snapshot === undefined) throw new Error(`找不到会话 ${sessionId}`);
		const all = extractMessages(snapshot.events);
		let eligible = all;
		if (typeof beforeSeq === "number" && Number.isFinite(beforeSeq)) {
			eligible = all.filter((row) => row.seq < beforeSeq);
		}
		const size = Math.max(1, Math.min(50, Math.trunc(limit)));
		const picked = eligible.slice(-size);
		const hasMore = eligible.length > picked.length;
		const messages = picked.map((row) => {
			const clipped = truncate(row.text, MAX_MESSAGE_CHARS);
			const out = { seq: row.seq, role: row.role, time: row.time, text: clipped.text };
			if (row.source !== undefined) out.source = row.source;
			if (clipped.truncated) out.truncated = true;
			return out;
		});
		return {
			messages,
			has_more: hasMore,
			...(messages.length > 0 ? { next_before_seq: messages[0].seq } : {}),
		};
	}

	/**
	 * 向目标会话发送一条消息：入队即返回，不等待、不读取目标的回答。
	 * 消息以用户消息形式进入目标收件箱（steer，空闲时开启一轮），正文前标注来源会话 id。
	 */
	async function send({ callerId, sessionId, message, signal }) {
		const text = String(message ?? "");
		if (text.trim() === "") throw new Error("消息内容不能为空白");
		if (sessionId === callerId) throw new Error("不能给自己这个会话发消息；需要转述内容时直接在回答里写即可");
		const target = await find(sessionId, signal);
		if (target === null) throw new Error(`找不到普通会话 ${sessionId}`);
		if (target.archived) throw new Error(`会话 ${sessionId} 已归档，不能发送消息；请先在 DSH 中取消归档`);
		const requestId = `session-access-${randomUUID()}`;
		const body = `【跨会话消息 · 来自会话 ${callerId}】\n${text}`;
		try {
			await sessionController.prompt({
				requestId,
				sessionId,
				mode: "steer",
				content: [{ type: "text", text: body }],
			}, signal ?? new AbortController().signal);
		} catch (error) {
			throw new Error(`发送到会话 ${sessionId} 失败：${describeError(error)}`);
		}
		return {
			accepted: true,
			request_id: requestId,
			session_id: sessionId,
			title: target.title,
			note: null,
		};
	}

	return { listAll, find, findBasic, read, send };
}
