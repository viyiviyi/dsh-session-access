/**
 * dsh-session-access（会话互访）Host 入口。
 *
 * - 四个统一工具注册进根工具表，但只对被授权的调用方会话可见：
 *   对每个未授权的 Agent 在它自己的上下文上追加 `{ deny: TOOL_NAMES }` 限制，
 *   授权后释放该限制；新 Agent 创建与授权变化时同步。未授权会话的工具清单里
 *   没有这些工具，调用得到与未知工具一致的失败。
 * - 授权与按调用方隔离的备注由 createStore() 持久化到插件自己的状态目录。
 * - 管理界面通过 registerHttp() 注册的 /dsh-session-access/* 路由读写。
 */
import { registerHttp } from "./http.js";
import { createSessionGateway } from "./sessions.js";
import { createStore } from "./state.js";
import { registerTools, TOOL_NAMES } from "./tools.js";

export const name = "dsh-session-access";
export const inject = ["tools", "agents", "sessionController", "sessionQuery", "workspaceRegistry"];

/**
 * 挂载插件。
 * @param {any} ctx - Cordis 插件上下文。
 */
export function apply(ctx) {
	// 提前取得服务实例，事件与后续同步不再经过可能失效的上下文属性访问。
	const agents = ctx.agents;
	const store = createStore();
	const gateway = createSessionGateway(ctx);
	registerTools(ctx, { store, gateway });

	/** @type {Map<any, () => void>} 未授权 Agent → 它的工具拒绝掩码的释放函数。 */
	const masks = new Map();
	const agentIdOf = (agent) => String(agent?.id ?? agent?.session?.id ?? "");

	function syncAgent(agent) {
		if (agent === null || agent === undefined) return;
		const existing = masks.get(agent);
		if (store.isAuthorized(agentIdOf(agent))) {
			if (existing !== undefined) {
				masks.delete(agent);
				try {
					existing();
				} catch {
					// 已被释放的掩码再释放一次无妨。
				}
			}
			return;
		}
		if (existing !== undefined) return;
		const tools = agent.ctx?.tools;
		if (tools === undefined || typeof tools.restrict !== "function") return;
		masks.set(agent, tools.restrict({ deny: TOOL_NAMES }));
	}

	function syncAll() {
		const live = agents.list() ?? [];
		const liveSet = new Set(live);
		for (const [agent, dispose] of [...masks]) {
			if (liveSet.has(agent)) continue;
			masks.delete(agent);
			try {
				dispose();
			} catch {
				// Agent 已被释放，忽略。
			}
		}
		for (const agent of live) syncAgent(agent);
	}

	ctx.on("agent/created", (payload) => {
		const agent = payload?.agent ?? payload;
		if (agent !== null && agent !== undefined && typeof agent === "object") syncAgent(agent);
	});
	ctx.on("agent/disposed", () => syncAll());
	ctx.effect(() => store.onChange(() => syncAll()));
	ctx.effect(() => () => {
		for (const dispose of masks.values()) {
			try {
				dispose();
			} catch {
				// 忽略释放时的错误。
			}
		}
		masks.clear();
	});

	registerHttp(ctx, { store, gateway, syncAll });
	syncAll();
}
