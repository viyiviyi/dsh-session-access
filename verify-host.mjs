/**
 * Host 侧离线验证：用假的 DSH 服务与假 Agent 驱动真实插件代码，不接触正在运行的实例。
 * 运行：node verify-host.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "dsh-session-access-test-"));
process.env.DSH_HOME = home;

const { apply, inject } = await import("./lib/index.js");
const { createStore, NOTE_MAX_LENGTH } = await import("./lib/state.js");
const { TOOL_NAMES, registerTools } = await import("./lib/tools.js");
const { createSessionGateway, extractMessages } = await import("./lib/sessions.js");

let passed = 0;
function check(name, fn) {
	try {
		fn();
		passed += 1;
		console.log(`ok ${passed} - ${name}`);
	} catch (error) {
		console.error(`FAIL - ${name}`);
		throw error;
	}
}
async function checkAsync(name, fn) {
	try {
		await fn();
		passed += 1;
		console.log(`ok ${passed} - ${name}`);
	} catch (error) {
		console.error(`FAIL - ${name}`);
		throw error;
	}
}

// ------------------------------------------------------------------ 假环境
const longText = "长".repeat(5000);
const surfaceEvents = {
	s2: [
		{ type: "system/message", seq: 0, time: 1000, data: { message: { content: [{ type: "text", text: "系统提示不应出现" }] } } },
		{ type: "user/message", seq: 1, time: 1001, data: { content: [{ type: "text", text: "第一条用户消息" }], source: { kind: "user" } } },
		{ type: "assistant/message", seq: 2, time: 1002, data: { message: { content: [{ type: "thinking", text: "内部思考" }, { type: "text", text: "第一条助手回答" }, { type: "tool-call", name: "bash", arguments: "{}" }] } } },
		{ type: "tool/result", seq: 3, time: 1003, data: { content: [{ type: "text", text: "工具结果不应出现" }] } },
		{ type: "user/message", seq: 4, time: 1004, data: { content: [{ type: "text", text: longText }], source: { kind: "user" } } },
		{ type: "assistant/message", seq: 5, time: 1005, data: { message: { content: [{ type: "text", text: "最后一条回答" }] } } },
	],
	s1: [
		{ type: "user/message", seq: 1, time: 2001, data: { content: [{ type: "text", text: "工作区甲的会话" }], source: { kind: "user" } } },
	],
	s3: [
		{ type: "user/message", seq: 1, time: 3001, data: { content: [{ type: "text", text: "归档会话内容" }], source: { kind: "user" } } },
	],
};

const promptCalls = [];
const readSurfaceCalls = [];
const services = {
	async list() {
		return {
			items: [
				{ sessionId: "s2", cwd: "C:/work/beta", running: false, agentAvailable: false, updatedAt: 5000, blank: false },
				{ sessionId: "s1", cwd: "C:/work/alpha", running: true, agentAvailable: true, updatedAt: 4000, blank: false },
				{ sessionId: "s3", cwd: "C:/work/alpha", running: false, agentAvailable: false, updatedAt: 3000, blank: false },
				{ sessionId: "sub1", cwd: "C:/work/alpha", running: false, agentAvailable: true, updatedAt: 9000, blank: false, origin: "subagent" },
				{ sessionId: "callerA", cwd: "C:/work/gamma", running: true, agentAvailable: true, updatedAt: 2500, blank: false },
				{ sessionId: "callerB", cwd: "C:/work/gamma", running: false, agentAvailable: true, updatedAt: 2400, blank: false },
			],
		};
	},
	async prompt(request, signal) {
		promptCalls.push({ request, hasSignal: signal instanceof AbortSignal });
		if (request.sessionId === "busy") throw Object.assign(new Error("writer held"), { code: "session/writer-held" });
		return { accepted: true };
	},
};
const titles = { s1: "搭建流水线", s2: "修复前端样式", s3: "旧归档", sub1: "子代理", callerA: "钉钉控制台", callerB: "另一个控制台" };
const titleReadSignals = [];
const sessionQuery = {
	async readTitleSnapshots(ids, signal) {
		titleReadSignals.push(signal);
		return ids.map((id) => ({ sessionId: id, status: "fulfilled", value: { title: { title: titles[id] } } }));
	},
	async readSurface(sessionId) {
		readSurfaceCalls.push(sessionId);
		if (!(sessionId in surfaceEvents)) throw Object.assign(new Error(`not found: ${sessionId}`), { code: "session/not-found" });
		return { events: surfaceEvents[sessionId] };
	},
};
const workspaceRegistry = {
	archivedSessionIds: ["s3"],
	list() {
		return [
			{ id: "w1", title: "Alpha 工作区", path: "C:/work/alpha", sessionIds: ["s1", "s3"] },
			{ id: "w2", title: "Beta 工作区", path: "C:/work/beta", sessionIds: ["s2"] },
		];
	},
};

function makeAgent(id) {
	const agent = {
		id,
		masks: [],
		disposals: 0,
		ctx: {
			tools: {
				restrict(filter) {
					agent.masks.push(filter);
					return () => {
						agent.disposals += 1;
					};
				},
			},
		},
	};
	return agent;
}

const agentA = makeAgent("callerA");
const agentB = makeAgent("callerB");
const liveAgents = [agentA, agentB];
const toolDefs = new Map();
const routes = new Map();
const listeners = new Map();
const cleanups = [];
let restrictCounter = 0;

const ctx = {
	tools: {
		register(def) {
			toolDefs.set(def.name, def);
			return () => toolDefs.delete(def.name);
		},
	},
	agents: { list: () => [...liveAgents] },
	sessionController: services,
	sessionQuery,
	workspaceRegistry,
	effect(fn) {
		const dispose = fn();
		if (typeof dispose === "function") cleanups.push(dispose);
	},
	on(event, handler) {
		const list = listeners.get(event) ?? [];
		list.push(handler);
		listeners.set(event, list);
	},
	async inject(_services, callback) {
		callback({
			effect(fn) {
				const dispose = fn();
				if (typeof dispose === "function") cleanups.push(dispose);
			},
			webServer: {
				register(route) {
					routes.set(route.path, route);
					return () => {
						if (routes.get(route.path) === route) routes.delete(route.path);
					};
				},
			},
		});
	},
};

function emit(event, payload) {
	for (const handler of listeners.get(event) ?? []) handler(payload);
}

async function callHttp(method, path, body, headers = {}) {
	const route = routes.get(path);
	assert.ok(route, `route exists ${path}`);
	const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
	const request = {
		method,
		url: path,
		headers: { host: "127.0.0.1:3080", "content-type": "application/json", ...headers },
		async *[Symbol.asyncIterator]() {
			for (const chunk of chunks) yield chunk;
		},
	};
	let status = 0;
	let payload = null;
	await new Promise((resolve, reject) => {
		const response = {
			writeHead(code) {
				status = code;
			},
			end(text) {
				try {
					payload = JSON.parse(text);
				} catch (error) {
					reject(error);
					return;
				}
				resolve();
			},
		};
		Promise.resolve(route.handler(request, response)).catch(reject);
	});
	return { status, payload };
}

async function callTool(name, args, agent) {
	const def = toolDefs.get(name);
	assert.ok(def, `tool registered ${name}`);
	try {
		const value = await def.execute(args, { agent, signal: new AbortController().signal });
		return { ok: true, value, json: JSON.parse(value.text) };
	} catch (error) {
		return { ok: false, error };
	}
}

// ------------------------------------------------------------------ 开始验证
try {
	assert.deepEqual(inject, ["tools", "agents", "sessionController", "sessionQuery", "workspaceRegistry"]);
	assert.equal(TOOL_NAMES.length, 4);
	apply(ctx);

	check("插件加载后注册了四个工具", () => {
		assert.deepEqual([...toolDefs.keys()].sort(), [...TOOL_NAMES].sort());
	});
	check("未授权 Agent 加载后立刻被拒绝整组工具", () => {
		for (const agent of [agentA, agentB]) {
			assert.equal(agent.masks.length, 1);
			assert.deepEqual(agent.masks[0].deny, TOOL_NAMES);
		}
	});
	await checkAsync("未授权 Agent 调用任一工具得到 Unknown tool", async () => {
		for (const name of TOOL_NAMES) {
			const result = await callTool(name, { session_id: "s2", message: "x", note: "x" }, agentA);
			assert.equal(result.ok, false);
			assert.match(String(result.error.message), /^Unknown tool: /);
		}
	});
	await checkAsync("GET state 返回会话（无 subagent）、标题、工作区、归档状态", async () => {
		const { status, payload } = await callHttp("GET", "/dsh-session-access/api/state");
		assert.equal(status, 200);
		assert.equal(payload.ok, true);
		assert.deepEqual(payload.authorized, []);
		const ids = payload.sessions.map((s) => s.session_id);
		assert.deepEqual(ids, ["s2", "s1", "s3", "callerA", "callerB"]);
		const s1 = payload.sessions.find((s) => s.session_id === "s1");
		assert.equal(s1.title, "搭建流水线");
		assert.equal(s1.workspace, "Alpha 工作区");
		assert.equal(s1.running, true);
		assert.equal(s1.archived, false);
		assert.equal(payload.sessions.find((s) => s.session_id === "s3").archived, true);
		// 标题读取不得复用会话列表请求的取消信号（真实运行时该信号已被消费，
		// 复用会让 readTitleSnapshots 全部失败并导致所有标题为空）。
		assert.ok(titleReadSignals.length > 0);
		assert.ok(titleReadSignals.every((signal) => signal === undefined));
	});
	await checkAsync("跨站 Origin 的授权 POST 被拒", async () => {
		const { status, payload } = await callHttp("POST", "/dsh-session-access/api/authorize", { sessionId: "callerA", authorized: true }, { origin: "http://evil.example" });
		assert.equal(status, 403);
		assert.equal(payload.ok, false);
		assert.equal(agentA.masks.length, 1);
	});
	await checkAsync("界面授权 callerA 后立即解除它的拒绝掩码", async () => {
		const { status, payload } = await callHttp("POST", "/dsh-session-access/api/authorize", { sessionId: "callerA", authorized: true }, { origin: "http://127.0.0.1:3080" });
		assert.equal(status, 200);
		assert.deepEqual(payload.authorized, ["callerA"]);
		assert.equal(agentA.disposals, 1);
		assert.equal(agentB.disposals, 0);
	});
	await checkAsync("授权后仍不能授权 subagent 会话或归档会话", async () => {
		let r = await callHttp("POST", "/dsh-session-access/api/authorize", { sessionId: "sub1", authorized: true });
		assert.equal(r.status, 404);
		r = await callHttp("POST", "/dsh-session-access/api/authorize", { sessionId: "s3", authorized: true });
		assert.equal(r.status, 400);
		assert.deepEqual([...new Set([...agentA.masks, ...agentB.masks].flatMap((m) => m.deny))].length > 0, true);
	});

	let firstNote = "";
	let agentC;
	await checkAsync("部分授权后：callerA 可用，callerB 仍不可用；列表默认排除归档", async () => {
		const okResult = await callTool("session_access_list", {}, agentA);
		assert.equal(okResult.ok, true, okResult.error?.message);
		assert.equal(okResult.json.total, 4);
		assert.deepEqual(okResult.json.sessions.map((s) => s.session_id), ["s2", "s1", "callerA", "callerB"]);
		assert.equal(okResult.json.sessions[0].title, "修复前端样式");
		assert.equal(okResult.json.sessions[0].note, null);
		assert.equal(okResult.json.sessions[0].self, false);
		assert.equal(okResult.json.sessions[2].self, true);
		assert.equal((await callTool("session_access_list", {}, agentB)).error.message, "Unknown tool: session_access_list");
	});
	await checkAsync("列表支持含归档、过滤、分页", async () => {
		let r = await callTool("session_access_list", { include_archived: true, limit: 2, offset: 0 }, agentA);
		assert.equal(r.json.total, 5);
		assert.equal(r.json.returned, 2);
		assert.equal(r.json.next_offset, 2);
		r = await callTool("session_access_list", { include_archived: true, limit: 2, offset: 2 }, agentA);
		assert.equal(r.json.sessions[0].session_id, "s3");
		assert.equal(r.json.next_offset, 4);
		r = await callTool("session_access_list", { query: "alpha 工作区" }, agentA);
		assert.deepEqual(r.json.sessions.map((s) => s.session_id), ["s1"]);
	});
	await checkAsync("只有被调用方自己看到的备注：callerA 设备注后 list/read 返回它", async () => {
		const r = await callTool("session_access_note", { session_id: "s2", note: "  前端   样式那个  " }, agentA);
		assert.equal(r.ok, true, r.error?.message);
		firstNote = r.json.note;
		assert.equal(firstNote, "前端 样式那个");
		const list = await callTool("session_access_list", { query: "前端" }, agentA);
		assert.deepEqual(list.json.sessions.map((s) => s.session_id), ["s2"]);
		assert.equal(list.json.sessions[0].note, firstNote);
		const read = await callTool("session_access_read", { session_id: "s2", limit: 1 }, agentA);
		assert.equal(read.json.session.note, firstNote);
	});
	await checkAsync("callerB 被授权后对同一会话的备注与 callerA 互相独立", async () => {
		let r = await callHttp("POST", "/dsh-session-access/api/authorize", { sessionId: "callerB", authorized: true });
		assert.equal(r.status, 200);
		assert.equal(agentB.disposals, 1);
		r = await callTool("session_access_note", { session_id: "s2", note: "B 的私有叫法" }, agentB);
		assert.equal(r.json.note, "B 的私有叫法");
		const listA = await callTool("session_access_list", { query: "s2" }, agentA);
		assert.equal(listA.json.sessions[0].note, firstNote);
		const listB = await callTool("session_access_list", {}, agentB);
		assert.equal(listB.json.sessions.find((s) => s.session_id === "s2").note, "B 的私有叫法");
		// callerA 清除自己的备注不影响 B。
		r = await callTool("session_access_note", { session_id: "s2", note: "" }, agentA);
		assert.equal(r.json.note, null);
		const listB2 = await callTool("session_access_list", {}, agentB);
		assert.equal(listB2.json.sessions.find((s) => s.session_id === "s2").note, "B 的私有叫法");
		const listA2 = await callTool("session_access_list", {}, agentA);
		assert.equal(listA2.json.sessions.find((s) => s.session_id === "s2").note, null);
		// 再设回来给后续持久化检查。
		await callTool("session_access_note", { session_id: "s2", note: firstNote }, agentA);
	});
	await checkAsync("备注超长与不存在的目标被拒", async () => {
		let r = await callTool("session_access_note", { session_id: "s2", note: "x".repeat(NOTE_MAX_LENGTH + 1) }, agentA);
		assert.equal(r.ok, false);
		assert.match(r.error.message, /最多/);
		r = await callTool("session_access_note", { session_id: "nope", note: "x" }, agentA);
		assert.equal(r.ok, false);
		assert.match(r.error.message, /找不到普通会话/);
		r = await callTool("session_access_note", { session_id: "sub1", note: "x" }, agentA);
		assert.equal(r.ok, false);
	});
	await checkAsync("读取只返回 user/assistant 文本，忽略 system/thinking/tool，单条超长截断", async () => {
		const r = await callTool("session_access_read", { session_id: "s2", limit: 20 }, agentA);
		assert.equal(r.ok, true, r.error?.message);
		assert.equal(r.json.session.title, "修复前端样式");
		const texts = r.json.messages.map((m) => m.text);
		assert.equal(r.json.messages.length, 4);
		assert.deepEqual(r.json.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
		assert.deepEqual(r.json.messages.map((m) => m.seq), [1, 2, 4, 5]);
		assert.ok(!texts.join("\n").includes("系统提示不应出现"));
		assert.ok(!texts.join("\n").includes("工具结果不应出现"));
		assert.ok(!texts.join("\n").includes("内部思考"));
		assert.ok(texts[0] === "第一条用户消息");
		assert.ok(texts[1] === "第一条助手回答");
		assert.ok(texts[2].startsWith("长长长"));
		assert.ok(texts[2].includes("已截断，原长 5000 字符"));
		assert.equal(r.json.messages[2].truncated, true);
		assert.equal(texts[3], "最后一条回答");
		assert.equal(r.json.has_more, false);
	});
	await checkAsync("读取可以向前翻页", async () => {
		const first = await callTool("session_access_read", { session_id: "s2", limit: 1 }, agentA);
		assert.equal(first.json.has_more, true);
		assert.deepEqual(first.json.messages.map((m) => m.seq), [5]);
		const earlier = await callTool("session_access_read", { session_id: "s2", limit: 2, before_seq: first.json.next_before_seq }, agentA);
		assert.deepEqual(earlier.json.messages.map((m) => m.seq), [2, 4]);
		assert.equal(earlier.json.has_more, true);
		const earliest = await callTool("session_access_read", { session_id: "s2", limit: 2, before_seq: earlier.json.next_before_seq }, agentA);
		assert.deepEqual(earliest.json.messages.map((m) => m.seq), [1]);
		assert.equal(earliest.json.has_more, false);
		const unknown = await callTool("session_access_read", { session_id: "nope" }, agentA);
		assert.equal(unknown.ok, false);
	});
	await checkAsync("读取不存在的会话给出清晰错误", async () => {
		const r = await callTool("session_access_read", { session_id: "sub1" }, agentA);
		assert.equal(r.ok, false);
		assert.match(r.error.message, /找不到普通会话/);
	});
	await checkAsync("异步发送：立即返回回执，不等待也不读取目标（无额外 readSurface）", async () => {
		const readsBefore = readSurfaceCalls.length;
		const promptBefore = promptCalls.length;
		const r = await callTool("session_access_send", { session_id: "s2", message: "请把登录页的按钮对齐" }, agentA);
		assert.equal(r.ok, true, r.error?.message);
		assert.equal(r.json.accepted, true);
		assert.equal(r.json.session_id, "s2");
		assert.equal(r.json.title, "修复前端样式");
		assert.ok(r.json.request_id.startsWith("session-access-"));
		assert.equal(promptCalls.length, promptBefore + 1);
		assert.equal(readSurfaceCalls.length, readsBefore);
		const call = promptCalls.at(-1);
		assert.equal(call.request.sessionId, "s2");
		assert.equal(call.request.mode, "steer");
		assert.equal(call.hasSignal, true);
		const sent = call.request.content[0].text;
		assert.ok(sent.includes("来自会话 callerA"));
		assert.ok(sent.includes("请把登录页的按钮对齐"));
	});
	await checkAsync("发送边界：自己、归档、subagent、未知、空白都被拒", async () => {
		for (const [sessionId, pattern] of [["callerA", /不能给自己/], ["s3", /已归档/], ["sub1", /找不到普通会话/], ["nope", /找不到普通会话/]]) {
			const r = await callTool("session_access_send", { session_id: sessionId, message: "测试" }, agentA);
			assert.equal(r.ok, false);
			assert.match(r.error.message, pattern);
		}
		const blank = await callTool("session_access_send", { session_id: "s2", message: "   \n " }, agentA);
		assert.equal(blank.ok, false);
		assert.match(blank.error.message, /不能为空白/);
		assert.equal((await callTool("session_access_send", { session_id: "s2", message: "x" }, agentB)).ok, true);
	});
	await checkAsync("界面备注接口：未授权调用方被拒，授权调用方可写且按调用方隔离", async () => {
		let r = await callHttp("POST", "/dsh-session-access/api/note", { callerId: "callerZ", sessionId: "s1", note: "x" });
		assert.equal(r.status, 400);
		r = await callHttp("POST", "/dsh-session-access/api/note", { callerId: "callerA", sessionId: "nope", note: "x" });
		assert.equal(r.status, 404);
		r = await callHttp("POST", "/dsh-session-access/api/note", { callerId: "callerA", sessionId: "s1", note: "流水线搭建" });
		assert.equal(r.status, 200);
		assert.equal(r.payload.note, "流水线搭建");
		const state = await callHttp("GET", "/dsh-session-access/api/state");
		assert.equal(state.payload.notes.callerA.s1, "流水线搭建");
		assert.equal(state.payload.notes.callerA.s2, firstNote);
		assert.equal(state.payload.notes.callerB.s2, "B 的私有叫法");
	});
	await checkAsync("撤销授权后下一步不可见且调用 Unknown tool；重新授权恢复", async () => {
		let r = await callHttp("POST", "/dsh-session-access/api/authorize", { sessionId: "callerA", authorized: false });
		assert.equal(r.status, 200);
		assert.equal(agentA.masks.length, 2);
		assert.equal((await callTool("session_access_list", {}, agentA)).error.message, "Unknown tool: session_access_list");
		assert.equal((await callTool("session_access_list", {}, agentB)).ok, true);
		r = await callHttp("POST", "/dsh-session-access/api/authorize", { sessionId: "callerA", authorized: true });
		assert.equal(agentA.disposals, 2);
		assert.equal((await callTool("session_access_list", {}, agentA)).ok, true);
	});
	await checkAsync("新建的 Agent 自动按当前授权状态决定可见性", async () => {
		agentC = makeAgent("callerC");
		const agentD = makeAgent("callerA");
		liveAgents.push(agentC, agentD);
		emit("agent/created", { agent: agentC });
		emit("agent/created", { agent: agentD });
		assert.equal(agentC.masks.length, 1);
		assert.equal(agentD.masks.length, 0);
		assert.equal((await callTool("session_access_list", {}, agentC)).error.message, "Unknown tool: session_access_list");
		assert.equal((await callTool("session_access_list", {}, agentD)).ok, true);
		// 处置后清理引用。
		liveAgents.splice(liveAgents.indexOf(agentC), 1);
		emit("agent/disposed", {});
	});
	check("持久化：新 store 从磁盘恢复授权与各调用方备注", () => {
		const reloaded = createStore({ rootDir: join(home, "dsh-session-access") });
		const snap = reloaded.snapshot();
		assert.deepEqual([...snap.authorized].sort(), ["callerA", "callerB"]);
		assert.equal(snap.notes.callerA.s2, firstNote);
		assert.equal(snap.notes.callerA.s1, "流水线搭建");
		assert.equal(snap.notes.callerB.s2, "B 的私有叫法");
		const raw = JSON.parse(readFileSync(reloaded.file, "utf8"));
		assert.equal(raw.version, 1);
	});
	await checkAsync("真实 lib/index.js 留下的磁盘状态没有测试外的改动", async () => {
		const raw = JSON.parse(readFileSync(join(home, "dsh-session-access", "state.json"), "utf8"));
		assert.deepEqual([...raw.authorized].sort(), ["callerA", "callerB"]);
	});
	check("提取函数忽略未知事件与空文本", () => {
		const rows = extractMessages([
			null,
			{ type: "assistant/attempt", seq: 1 },
			{ type: "user/message", seq: 2, data: { content: [{ type: "text", text: "  " }], source: { kind: "user" } } },
			{ type: "user/message", seq: 3, data: { content: [{ type: "text", text: "图片说明" }, { type: "image" }], source: { kind: "plugin-x" } } },
			{ type: "assistant/message", seq: 4, data: { message: { content: [{ type: "text", text: "收到" }] } } },
		]);
		assert.deepEqual(rows.map((r) => r.seq), [3, 4]);
		assert.equal(rows[0].text, "图片说明\n[图片]");
		assert.equal(rows[0].source, "plugin-x");
	});
	check("卸载时释放所有掩码、工具注册与HTTP路由（重载不再留下旧处理器）", () => {
		for (const dispose of cleanups) dispose();
		assert.equal(agentC.disposals, 1);
		assert.equal(toolDefs.size, 0);
		assert.equal(routes.size, 0);
	});
	console.log(`\n${passed} 项离线验证全部通过。`);
} finally {
	rmSync(home, { recursive: true, force: true });
}
