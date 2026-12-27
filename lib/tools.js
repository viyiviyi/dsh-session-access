/**
 * 四个统一工具。只在调用方会话被界面授权后可见；工具主体再校验一次。
 * 备注按调用方隔离：工具只读到、也只写自己名下的备注。
 */

/** 工具名清单；按 Agent 可见性同步时按这份名单整组提供或整组隐藏。 */
export const TOOL_NAMES = [
	"session_access_list",
	"session_access_read",
	"session_access_send",
	"session_access_note",
];

const OUTPUT = {
	schema: {
		type: "object",
		additionalProperties: false,
		properties: { text: { type: "string" } },
	},
	render: (_args, value) => [{ type: "text", text: String(value?.text ?? "") }],
};

function ok(value) {
	return { text: typeof value === "string" ? value : JSON.stringify(value, null, 2) };
}

function callerOf(exec, toolName, store) {
	const agent = exec?.agent;
	if (agent === undefined || agent === null) {
		throw new Error(`${toolName} 只能由会话调用`);
	}
	const callerId = String(agent.id ?? agent.session?.id ?? "");
	if (!store.isAuthorized(callerId)) {
		// 与框架对未知工具的回答保持一致：未获授权的会话不应能使用，也不应知道它存在。
		throw new Error(`Unknown tool: ${toolName}`);
	}
	return callerId;
}

function boundedInt(value, fallback, min, max) {
	const parsed = Number.isFinite(value) ? Math.trunc(value) : fallback;
	return Math.max(min, Math.min(max, parsed));
}

function toolListRow(row, callerId, note) {
	return {
		session_id: row.session_id,
		title: row.title,
		note: note === "" ? null : note,
		workspace: row.workspace,
		cwd: row.cwd,
		running: row.running,
		archived: row.archived,
		updated_at: row.updated_at,
		self: row.session_id === callerId,
	};
}

/**
 * 注册工具到插件上下文。
 * @param {any} ctx - 需要 tools 服务。
 * @param {{ store: any, gateway: any }} deps - 状态存储与会话网关。
 */
export function registerTools(ctx, { store, gateway }) {
	const register = (definition) => {
		ctx.effect(() => ctx.tools.register(definition));
	};

	register({
		name: "session_access_list",
		description:
			"列出本机 DSH 里的普通会话（可跨工作区），用来找到要和哪个会话打交道。返回会话 id、标题、你为它设置的备注、工作区、路径、运行中与已归档状态。你看到的是被授权会话的全部普通会话；备注只有调用方自己看得到。只看对话内容用 session_access_read，向会话发消息用 session_access_send。",
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				query: { type: "string", description: "可选：按标题、备注、工作区、路径或会话 id 过滤关键词，不区分大小写。" },
				include_archived: { type: "boolean", description: "可选：是否包含已归档的会话，默认 false。" },
				limit: { type: "integer", description: "可选：最多返回多少条，1 到 100，默认 50。" },
				offset: { type: "integer", description: "可选：跳过前多少条，默认 0。" },
			},
		},
		output: OUTPUT,
		async execute(args, exec) {
			const callerId = callerOf(exec, "session_access_list", store);
			const rows = await gateway.listAll(exec?.signal);
			const includeArchived = args?.include_archived === true;
			const keyword = String(args?.query ?? "").replace(/\s+/g, " ").trim().toLowerCase();
			const filtered = rows
				.filter((row) => includeArchived || !row.archived)
				.filter((row) => {
					if (keyword === "") return true;
					const note = store.getNote(callerId, row.session_id);
					return [row.session_id, row.title ?? "", note, row.cwd ?? "", row.workspace ?? "", row.workspace_path ?? ""]
						.some((value) => String(value).toLowerCase().includes(keyword));
				});
			const offset = boundedInt(args?.offset, 0, 0, Number.MAX_SAFE_INTEGER);
			const limit = boundedInt(args?.limit, 50, 1, 100);
			const picked = filtered.slice(offset, offset + limit).map((row) => toolListRow(row, callerId, store.getNote(callerId, row.session_id)));
			const result = { total: filtered.length, returned: picked.length, sessions: picked };
			if (offset + picked.length < filtered.length) result.next_offset = offset + picked.length;
			return ok(result);
		},
	});

	register({
		name: "session_access_read",
		description:
			"读取某个会话最近的对话内容（只读，不会唤醒、打断或改变它）。只返回用户和助手说过的文字消息，不含系统提示、工具调用与工具参数；单条超过 4000 字符会截断。要看更早的内容，把返回的 next_before_seq 填进 before_seq 再调用一次。",
		parameters: {
			type: "object",
			additionalProperties: false,
			required: ["session_id"],
			properties: {
				session_id: { type: "string", description: "要读取的目标会话 id。可先用 session_access_list 找到它。" },
				limit: { type: "integer", description: "可选：返回最近多少条消息，1 到 50，默认 12。" },
				before_seq: { type: "integer", description: "可选：只看序号小于该值的更早消息，通常传上次返回的 next_before_seq。" },
			},
		},
		output: OUTPUT,
		async execute(args, exec) {
			const callerId = callerOf(exec, "session_access_read", store);
			const sessionId = String(args?.session_id ?? "").trim();
			if (sessionId === "") throw new Error("session_id 不能为空");
			const rows = await gateway.listAll(exec?.signal);
			const meta = rows.find((row) => row.session_id === sessionId);
			if (meta === undefined) throw new Error(`找不到普通会话 ${sessionId}`);
			const limit = boundedInt(args?.limit, 12, 1, 50);
			const beforeSeq = Number.isFinite(args?.before_seq) ? Math.trunc(args.before_seq) : undefined;
			const result = await gateway.read(sessionId, beforeSeq === undefined ? { limit } : { limit, beforeSeq });
			return ok({
				session: {
					session_id: meta.session_id,
					title: meta.title,
					note: store.getNote(callerId, sessionId) || null,
					workspace: meta.workspace,
					cwd: meta.cwd,
					running: meta.running,
					archived: meta.archived,
				},
				...result,
			});
		},
	});

	register({
		name: "session_access_send",
		description:
			"向另一个普通会话发送一条文字消息，跨工作区可用。入队成功就返回回执，不等待目标回复，也不会把目标的回答带回来；之后要看结果，用 session_access_read 读那个会话。仅在用户明确要求给另一个会话发消息时使用。运行中的目标会在下一个输入边界收到，空闲的目标会开始一轮；不能发给自己或已归档会话。消息会标注来自当前会话。",
		parameters: {
			type: "object",
			additionalProperties: false,
			required: ["session_id", "message"],
			properties: {
				session_id: { type: "string", description: "接收消息的目标会话 id。" },
				message: { type: "string", description: "要发送的非空白文字内容。" },
			},
		},
		output: OUTPUT,
		async execute(args, exec) {
			const callerId = callerOf(exec, "session_access_send", store);
			const sessionId = String(args?.session_id ?? "").trim();
			if (sessionId === "") throw new Error("session_id 不能为空");
			const message = String(args?.message ?? "");
			const result = await gateway.send({ callerId, sessionId, message, signal: exec?.signal });
			return ok({
				accepted: true,
				request_id: result.request_id,
				session_id: result.session_id,
				title: result.title,
				note: store.getNote(callerId, sessionId) || null,
				hint: "消息已被目标会话收件箱受理，未等待它回复。需要看后续进展时用 session_access_read 读取该会话。",
			});
		},
	});

	register({
		name: "session_access_note",
		description:
			"给某个会话设置或清除只属于当前调用方的口语备注，方便之后用口语描述时快速确认是哪个会话。备注独立于会话标题，不影响其他调用方的备注；设置后 session_access_list 与 session_access_read 会一并返回它。传空字符串清除备注。",
		parameters: {
			type: "object",
			additionalProperties: false,
			required: ["session_id", "note"],
			properties: {
				session_id: { type: "string", description: "要加备注的会话 id。" },
				note: { type: "string", description: "备注文本，最多 200 个字符；空字符串表示清除。" },
			},
		},
		output: OUTPUT,
		async execute(args, exec) {
			const callerId = callerOf(exec, "session_access_note", store);
			const sessionId = String(args?.session_id ?? "").trim();
			if (sessionId === "") throw new Error("session_id 不能为空");
			const rows = await gateway.listAll(exec?.signal);
			const meta = rows.find((row) => row.session_id === sessionId);
			if (meta === undefined) throw new Error(`找不到普通会话 ${sessionId}`);
			const note = store.setNote(callerId, sessionId, String(args?.note ?? ""));
			return ok({
				session_id: sessionId,
				title: meta.title,
				note: note === "" ? null : note,
				saved: true,
			});
		},
	});
}
