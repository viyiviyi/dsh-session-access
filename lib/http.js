/**
 * 会话互访管理界面的 Host 接口，挂在 `/dsh-session-access/api/` 下。
 * 只有本插件的 Web 配置页使用；授权只能从这里（用户界面）修改，Agent 工具不能改授权。
 *
 * 每个 register() 返回的释放函数都要收进 host.effect 的清理回调：插件重载或卸载时
 * 先移除旧路由，否则旧实例的处理函数会留在路由表里，继续用已失效的上下文服务。
 */
import { describeError } from "./sessions.js";
import { NOTE_MAX_LENGTH } from "./state.js";

/** 管理接口的路径前缀；客户端 client.js 使用同一组路径。 */
export const API_BASE = "/dsh-session-access/api";

function sendJson(response, status, body) {
	response.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
	});
	response.end(JSON.stringify(body));
}

/** 只写请求要求同源：带了 Origin 就必须与 Host 头一致；没有 Origin 的本机工具请求放行。 */
function sameOrigin(request) {
	const origin = request.headers?.origin;
	if (origin === undefined || origin === null || origin === "") return true;
	try {
		return new URL(origin).host === request.headers?.host;
	} catch {
		return false;
	}
}

async function readJsonBody(request, maxBytes = 64 * 1024) {
	const chunks = [];
	let total = 0;
	for await (const chunk of request) {
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buffer.length;
		if (total > maxBytes) throw new Error("请求体过大");
		chunks.push(buffer);
	}
	if (chunks.length === 0) return {};
	try {
		const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
	} catch {
		throw new Error("请求体不是合法的 JSON");
	}
}

function uiSession(row) {
	return {
		session_id: row.session_id,
		title: row.title,
		workspace: row.workspace,
		workspace_path: row.workspace_path,
		cwd: row.cwd,
		running: row.running,
		archived: row.archived,
		blank: row.blank,
		updated_at: row.updated_at,
	};
}

/**
 * 注册管理接口。
 * @param {any} ctx - 插件上下文。
 * @param {{ store: any, gateway: any, syncAll: () => void }} deps - 状态、会话网关与可见性同步回调。
 */
export function registerHttp(ctx, { store, gateway, syncAll }) {
	ctx.inject(["webServer"], (host) => {
		host.effect(() => {
			const webServer = host.webServer;
			const disposers = [];
			disposers.push(webServer.register({
				kind: "exact",
				path: `${API_BASE}/state`,
				handler: async (request, response) => {
					if (request.method !== "GET") return sendJson(response, 405, { ok: false, error: "只支持 GET" });
					try {
						const rows = await gateway.listAll(AbortSignal.timeout(15000));
						const snap = store.snapshot();
						return sendJson(response, 200, {
							ok: true,
							authorized: snap.authorized,
							notes: snap.notes,
							sessions: rows.map(uiSession),
							note_max_length: NOTE_MAX_LENGTH,
						});
					} catch (error) {
						return sendJson(response, 500, { ok: false, error: describeError(error) });
					}
				},
			}, "dsh-session-access: state"));

			disposers.push(webServer.register({
				kind: "exact",
				path: `${API_BASE}/authorize`,
				handler: async (request, response) => {
					if (request.method !== "POST") return sendJson(response, 405, { ok: false, error: "只支持 POST" });
					if (!sameOrigin(request)) return sendJson(response, 403, { ok: false, error: "只接受同源请求" });
					try {
						const body = await readJsonBody(request);
						const sessionId = String(body.sessionId ?? "").trim();
						const authorized = body.authorized === true;
						if (sessionId === "") throw new Error("sessionId 不能为空");
						if (authorized) {
							const target = await gateway.findBasic(sessionId, AbortSignal.timeout(15000));
							if (target === null) return sendJson(response, 404, { ok: false, error: "找不到该普通会话" });
							if (target.archived) return sendJson(response, 400, { ok: false, error: "已归档的会话不能授予工具，请先取消归档" });
						}
						store.authorize(sessionId, authorized);
						syncAll();
						return sendJson(response, 200, { ok: true, authorized: store.snapshot().authorized });
					} catch (error) {
						return sendJson(response, 400, { ok: false, error: describeError(error) });
					}
				},
			}, "dsh-session-access: authorize"));

			disposers.push(webServer.register({
				kind: "exact",
				path: `${API_BASE}/note`,
				handler: async (request, response) => {
					if (request.method !== "POST") return sendJson(response, 405, { ok: false, error: "只支持 POST" });
					if (!sameOrigin(request)) return sendJson(response, 403, { ok: false, error: "只接受同源请求" });
					try {
						const body = await readJsonBody(request);
						const callerId = String(body.callerId ?? "").trim();
						const targetId = String(body.sessionId ?? "").trim();
						if (callerId === "") throw new Error("callerId 不能为空");
						if (targetId === "") throw new Error("sessionId 不能为空");
						if (!store.isAuthorized(callerId)) return sendJson(response, 400, { ok: false, error: "该调用方会话还未被授权使用工具，请先勾选授权" });
						const target = await gateway.findBasic(targetId, AbortSignal.timeout(15000));
						if (target === null) return sendJson(response, 404, { ok: false, error: "找不到该普通会话" });
						const note = store.setNote(callerId, targetId, String(body.note ?? ""));
						return sendJson(response, 200, { ok: true, caller_id: callerId, session_id: targetId, note });
					} catch (error) {
						return sendJson(response, 400, { ok: false, error: describeError(error) });
					}
				},
			}, "dsh-session-access: note"));

			return () => {
				for (const dispose of disposers.reverse()) {
					try {
						dispose();
					} catch {
						// 路由已被移除时忽略。
					}
				}
			};
		});
	});
}
