/**
 * dsh-session-access 的 Web 客户端：插件页里「会话互访」自己的配置区。
 *
 * 挂在插件页插件详情内的 `plugins.bundle.config` 插槽（key 是 bundle 包名）。
 * 这个界面只做两件事：用户亲手勾选哪些会话可以使用工具；按调用方选择并编辑它
 * 自己视角下的会话备注。数据来自同源 HTTP 接口 /dsh-session-access/*。
 * 不引用宿主客户端基座包；颜色全部走 --dsw-alias-* 主题变量。
 *
 * 并发约定：授权按会话 id、备注按“调用方|目标”分别记录进行中的请求与行内结果，
 * 一行结束不会解除另一行的忙碌状态，也不会用旧响应覆盖正在编辑的新草稿。
 */
window.__ModuleLoader__.load({
	id: "dsh-session-access",
	factory: function (require) {
		const React = require("react");
		const h = React.createElement;
		const { Fragment, useCallback, useEffect, useMemo, useRef, useState } = React;
		const NS = "dsh-session-access";
		const BUNDLE_PACKAGE = "dsh-session-access";
		/** 与 Host lib/http.js 的 API_BASE 保持一致。 */
		const API_BASE = "/dsh-session-access/api";
		const EMPTY_NOTES = {};

		let translate = function (key) {
			return key;
		};

		const zh = {
			title: "会话互访",
			intro:
				"只有被授权的会话才能看到并使用会话互访工具。授权表示允许该会话查看任意普通会话（可跨工作区）的内容，并向它们异步发送消息；授权只能由你在这个界面修改。",
			grantSectionTitle: "授权使用工具的会话",
			grantSectionHint:
				"勾选后，该会话从下一步起可以使用四个会话访问工具；取消勾选立即撤权。未被授权的会话看不到这些工具，调用会得到工具不存在的错误。",
			noteSectionTitle: "会话备注（按调用方）",
			noteSectionHint:
				"备注只对选中的这个调用方会话可见，供它用口语指代目标会话；不影响会话标题，也不影响其他调用方的备注。",
			searchPlaceholder: "按标题、路径、工作区或会话 ID 过滤",
			searchPlaceholderNotes: "按标题、路径、备注或会话 ID 过滤",
			refresh: "刷新",
			refreshing: "刷新中…",
			retry: "重试",
			loading: "正在读取会话…",
			loadFailed: "读取失败：",
			saveFailed: "操作失败：",
			emptySessions: "还没有可显示的会话。",
			emptyFiltered: "没有匹配的会话。",
			grantedCount: "已授权",
			running: "运行中",
			archived: "已归档",
			untitled: "（无标题）",
			noWorkspace: "（无工作区信息）",
			allowTool: "允许使用工具",
			granting: "正在授权…",
			revoking: "正在撤权…",
			archivedCannotGrant: "已归档，先取消归档才能授权",
			unavailableSession: "已不在会话列表中",
			noteRetained: "它名下的备注仍保留，重新授权后会恢复。",
			yourNote: "当前备注：",
			callerLabel: "调用方会话",
			callerInfo: "当前调用方：",
			noAuthorized:
				"还没有被授权的会话。先在上方勾选允许使用工具的会话，这里才能编辑它视角下的会话备注。被撤权调用方的备注仍保留，重新授权后会恢复。",
			notePlaceholder: "给这个会话起个口语备注，留空表示没有",
			noteLabel: "备注：",
			noteLimitHint: "备注最多 200 个字符；保存时会去掉首尾空白，并把连续空白合并成一个空格。",
			save: "保存",
			saving: "保存中…",
			clear: "清除",
			noteSaved: "备注已保存：",
			clearNoteSaved: "备注已清除：",
			granted: "已授权使用工具：",
			revoked: "已撤销工具授权：",
		};

		const en = {
			title: "Session access",
			intro:
				"Only granted sessions can see and use the session access tools. Granting lets that session inspect any ordinary session across workspaces and send messages asynchronously. Only you can change grants on this page.",
			grantSectionTitle: "Sessions allowed to use the tools",
			grantSectionHint:
				"After you tick a session, it can use the four access tools from its next step. Unticking revokes the grant immediately. Sessions without a grant never see these tools, and calling one returns an unknown-tool error.",
			noteSectionTitle: "Session notes (per caller)",
			noteSectionHint:
				"A note is visible only to the calling session selected here, so it can refer to a target session in everyday words. It does not change session titles or other callers' notes.",
			searchPlaceholder: "Filter by title, path, workspace, or session ID",
			searchPlaceholderNotes: "Filter by title, path, note, or session ID",
			refresh: "Refresh",
			refreshing: "Refreshing…",
			retry: "Retry",
			loading: "Reading sessions…",
			loadFailed: "Could not load: ",
			saveFailed: "Operation failed: ",
			emptySessions: "No sessions to show yet.",
			emptyFiltered: "No sessions match.",
			grantedCount: "Granted",
			running: "Running",
			archived: "Archived",
			untitled: "(untitled)",
			noWorkspace: "(no workspace information)",
			allowTool: "Allow tools",
			granting: "Granting…",
			revoking: "Revoking…",
			archivedCannotGrant: "Archived; unarchive it before granting",
			unavailableSession: "No longer in the session list",
			noteRetained: " Its notes are kept and will be available again if it is re-granted.",
			yourNote: "Current note: ",
			callerLabel: "Calling session",
			callerInfo: "Current caller: ",
			noAuthorized:
				"No session is granted yet. Tick a session above to allow the tools; then you can edit its notes here. Notes of a revoked caller are kept and return if it is granted again.",
			notePlaceholder: "A spoken note for this session; leave empty for none",
			noteLabel: "Note: ",
			noteLimitHint: "Notes hold up to 200 characters. Leading and trailing spaces are removed and runs of spaces become one on save.",
			save: "Save",
			saving: "Saving…",
			clear: "Clear",
			noteSaved: "Note saved: ",
			clearNoteSaved: "Note cleared: ",
			granted: "Tools granted: ",
			revoked: "Tools revoked: ",
		};

		const CSS = [
			".dsh-sa-root{display:flex;flex-direction:column;gap:16px;width:100%;max-width:880px;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.55;box-sizing:border-box}",
			".dsh-sa-root *{box-sizing:border-box}",
			".dsh-sa-subtitle{font-size:14px;font-weight:600;margin:0}",
			".dsh-sa-hint,.dsh-sa-muted{color:var(--dsw-alias-label-secondary);margin:0}",
			".dsh-sa-hint{font-size:13px}",
			".dsh-sa-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-module-platform);font-size:13px;overflow-wrap:anywhere}",
			".dsh-sa-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary);font-weight:500}",
			".dsh-sa-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:flex-end}",
			".dsh-sa-input,.dsh-sa-select{font:inherit;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-label-tertiary);border-radius:8px;padding:6px 10px;min-width:0}",
			".dsh-sa-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:1}",
			".dsh-sa-input:focus-visible,.dsh-sa-select:focus-visible,.dsh-sa-btn:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:1px}",
			".dsh-sa-search{flex:1 1 260px;max-width:520px}",
			".dsh-sa-btn{font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);background:transparent;border:1px solid var(--dsw-alias-label-tertiary);border-radius:8px;padding:4px 12px;cursor:pointer;white-space:nowrap}",
			".dsh-sa-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}",
			".dsh-sa-btn:disabled{opacity:.5;cursor:default}",
			".dsh-sa-btnPrimary{border-color:var(--dsw-alias-label-primary);background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base)}",
			".dsh-sa-btnPrimary:hover:not(:disabled){background:var(--dsw-alias-label-secondary)}",
			".dsh-sa-panel{display:flex;flex-direction:column;gap:10px;border:1px solid var(--dsw-alias-border-l4);border-radius:14px;padding:16px;min-width:0}",
			".dsh-sa-panelHead{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px}",
			".dsh-sa-count{font-size:12px;color:var(--dsw-alias-label-secondary)}",
			".dsh-sa-list{display:flex;flex-direction:column;gap:8px;max-height:460px;overflow-y:auto;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent;padding-right:2px}",
			".dsh-sa-row{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:10px 14px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;min-width:0}",
			".dsh-sa-rowActive{border-color:var(--dsw-alias-border-l4)}",
			".dsh-sa-rowMain{display:flex;flex-direction:column;gap:3px;flex:1 1 260px;min-width:0}",
			".dsh-sa-rowTitleLine{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}",
			".dsh-sa-rowTitle{font-weight:500;overflow-wrap:anywhere}",
			".dsh-sa-rowMeta,.dsh-sa-rowId,.dsh-sa-currentNote{color:var(--dsw-alias-label-secondary);font-size:12px;overflow-wrap:anywhere}",
			".dsh-sa-rowId{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}",
			".dsh-sa-tag{display:inline-block;font-size:12px;line-height:18px;padding:0 8px;border-radius:999px;border:1px solid var(--dsw-alias-label-tertiary);color:var(--dsw-alias-label-secondary);white-space:nowrap}",
			".dsh-sa-tagStrong{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-module-platform)}",
			".dsh-sa-rowSide{display:flex;flex-direction:column;align-items:flex-end;gap:4px;min-width:0;max-width:100%}",
			".dsh-sa-rowMsg{font-size:12px;line-height:1.45;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;text-align:right;max-width:100%}",
			".dsh-sa-rowMsg.dsh-sa-error{color:var(--dsw-alias-label-primary);font-weight:500}",
			".dsh-sa-check{display:inline-flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;white-space:nowrap;padding:2px 0}",
			".dsh-sa-check input{width:16px;height:16px;margin:0;accent-color:var(--dsw-alias-label-primary);cursor:pointer}",
			".dsh-sa-check input:disabled{cursor:default}",
			".dsh-sa-checkDisabled{opacity:.65;cursor:default;white-space:normal;text-align:right}",
			".dsh-sa-callerLine{display:flex;flex-wrap:wrap;align-items:center;gap:8px}",
			".dsh-sa-label{color:var(--dsw-alias-label-secondary);font-size:13px}",
			".dsh-sa-callerInfo{display:flex;flex-wrap:wrap;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;min-width:0}",
			".dsh-sa-noteEdit{display:flex;flex-direction:column;gap:6px;flex:1 1 280px;max-width:420px;min-width:0}",
			".dsh-sa-noteInput{width:100%}",
			".dsh-sa-noteActions{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}",
			"@media (pointer: coarse){.dsh-sa-input,.dsh-sa-select{font-size:16px}.dsh-sa-btn{min-height:40px;padding:8px 14px}.dsh-sa-check{min-height:40px}}",
		].join("\n");

		function installStyles() {
			if (typeof document === "undefined" || document === null) return function () {};
			const style = document.createElement("style");
			style.setAttribute("data-dsh-session-access", "styles");
			style.textContent = CSS;
			document.head.appendChild(style);
			return function () {
				if (style.parentNode === document.head) document.head.removeChild(style);
			};
		}

		async function api(path, body) {
			const url = new URL(path, window.location.origin).toString();
			const init =
				body === undefined
					? { cache: "no-store", credentials: "same-origin" }
					: {
							method: "POST",
							cache: "no-store",
							credentials: "same-origin",
							headers: { "content-type": "application/json" },
							body: JSON.stringify(body),
						};
			const response = await fetch(url, init);
			let payload = null;
			try {
				payload = await response.json();
			} catch {
				throw new Error("HTTP " + response.status);
			}
			if (!response.ok || payload === null || payload.ok !== true) {
				throw new Error((payload && payload.error) || "HTTP " + response.status);
			}
			return payload;
		}

		function errorMessage(error) {
			return error instanceof Error ? error.message : String(error);
		}

		/** 会话 id 多以 session- 开头，短显示要跳过这个公共前缀才有区分度。 */
		function shortId(id) {
			const text = String(id ?? "");
			return (text.startsWith("session-") ? text.slice("session-".length) : text).slice(0, 8);
		}

		function sessionName(row, t) {
			return typeof row.title === "string" && row.title.trim() !== "" ? row.title : t("untitled");
		}

		function rowName(row, t) {
			return row.missing === true ? t("unavailableSession") : sessionName(row, t);
		}

		function placeText(row, t) {
			const parts = [];
			if (typeof row.workspace === "string" && row.workspace.trim() !== "") parts.push(row.workspace);
			if (typeof row.cwd === "string" && row.cwd.trim() !== "") parts.push(row.cwd);
			return parts.length > 0 ? parts.join(" · ") : t("noWorkspace");
		}

		/** 给读屏用的唯一名称：标题可能为空或重名，所以附带工作区与完整会话 id。 */
		function controlName(row, t) {
			const place = typeof row.workspace === "string" && row.workspace.trim() !== "" ? row.workspace : row.cwd || t("noWorkspace");
			return rowName(row, t) + " · " + place + " · " + row.session_id;
		}

		function matches(row, keyword, note) {
			if (keyword === "") return true;
			return [row.session_id, row.title || "", row.workspace || "", row.cwd || "", row.workspace_path || "", note || ""]
				.join("\n")
				.toLowerCase()
				.includes(keyword);
		}

		function rowMessage(kind, text) {
			return { kind: kind, text: text };
		}

		function SessionAccessConfig(props) {
			const t = typeof props.t === "function" ? props.t : translate;
			const [data, setData] = useState(null);
			const [loading, setLoading] = useState(true);
			const [refreshing, setRefreshing] = useState(false);
			const [loadError, setLoadError] = useState("");
			const [grantQuery, setGrantQuery] = useState("");
			const [noteQuery, setNoteQuery] = useState("");
			const [selectedCaller, setSelectedCaller] = useState("");
			const [grantState, setGrantState] = useState({});
			const [noteState, setNoteState] = useState({});
			const [drafts, setDrafts] = useState({});
			const alive = useRef(true);

			const load = useCallback(async (initial) => {
				if (initial) setLoading(true);
				else setRefreshing(true);
				setLoadError("");
				try {
					const payload = await api(API_BASE + "/state");
					if (!alive.current) return;
					setData(payload);
				} catch (error) {
					if (alive.current) setLoadError(errorMessage(error));
				} finally {
					if (alive.current) {
						setLoading(false);
						setRefreshing(false);
					}
				}
			}, []);

			useEffect(() => {
				alive.current = true;
				load(true);
				return () => {
					alive.current = false;
				};
			}, [load]);

			const authorized = useMemo(() => (data && Array.isArray(data.authorized) ? data.authorized : []), [data]);
			const sessions = useMemo(() => (data && Array.isArray(data.sessions) ? data.sessions : []), [data]);
			const notes = data && data.notes && typeof data.notes === "object" ? data.notes : EMPTY_NOTES;

			useEffect(() => {
				setSelectedCaller((previous) => (authorized.includes(previous) ? previous : authorized[0] || ""));
			}, [authorized]);

			const grantKeyword = grantQuery.trim().toLowerCase();
			const noteKeyword = noteQuery.trim().toLowerCase();
			const grantRows = useMemo(() => {
				const rows = sessions.filter((row) => matches(row, grantKeyword, ""));
				// 已授权但已从会话列表消失的 id 仍给一行，让用户能在界面里撤权。
				for (const id of authorized) {
					if (sessions.some((row) => row.session_id === id)) continue;
					const synthetic = { session_id: id, title: null, workspace: null, cwd: null, workspace_path: null, running: false, archived: false, missing: true };
					if (matches(synthetic, grantKeyword, "")) rows.push(synthetic);
				}
				return rows;
			}, [sessions, authorized, grantKeyword]);
			const callerNotes = selectedCaller !== "" && notes[selectedCaller] ? notes[selectedCaller] : EMPTY_NOTES;
			const noteRows = useMemo(
				() => sessions.filter((row) => matches(row, noteKeyword, callerNotes[row.session_id] || "")),
				[sessions, noteKeyword, callerNotes],
			);

			async function toggleGrant(row) {
				const id = row.session_id;
				const next = !authorized.includes(id);
				setGrantState((previous) => Object.assign({}, previous, { [id]: { busy: next ? "grant" : "revoke" } }));
				try {
					const result = await api(API_BASE + "/authorize", { sessionId: id, authorized: next });
					if (!alive.current) return;
					setData((previous) => (previous === null ? previous : Object.assign({}, previous, { authorized: result.authorized })));
					if (!next) {
						// 撤权后丢弃这个调用方尚未保存的备注草稿，避免再次授权时带回旧输入。
						setDrafts((previous) => {
							const kept = {};
							for (const [key, value] of Object.entries(previous)) {
								if (!key.startsWith(id + "|")) kept[key] = value;
							}
							return kept;
						});
					}
					const text = (next ? t("granted") : t("revoked")) + rowName(row, t) + (next ? "" : t("noteRetained"));
					setGrantState((previous) => Object.assign({}, previous, { [id]: { msg: rowMessage("ok", text) } }));
				} catch (error) {
					if (!alive.current) return;
					const text = t("saveFailed") + rowName(row, t) + " — " + errorMessage(error);
					setGrantState((previous) => Object.assign({}, previous, { [id]: { msg: rowMessage("error", text) } }));
				}
			}

			async function submitNote(row, text) {
				if (selectedCaller === "") return;
				const callerId = selectedCaller;
				const targetId = row.session_id;
				const key = callerId + "|" + targetId;
				const shortCaller = shortId(callerId);
				setNoteState((previous) => Object.assign({}, previous, { [key]: { busy: true } }));
				try {
					const result = await api(API_BASE + "/note", { callerId: callerId, sessionId: targetId, note: text });
					if (!alive.current) return;
					const normalized = typeof result.note === "string" ? result.note : "";
					setData((previous) => {
						if (previous === null) return previous;
						const nextNotes = Object.assign({}, previous.notes || {});
						const nextCallerNotes = Object.assign({}, nextNotes[callerId] || {});
						if (normalized !== "") nextCallerNotes[targetId] = normalized;
						else delete nextCallerNotes[targetId];
						if (Object.keys(nextCallerNotes).length > 0) nextNotes[callerId] = nextCallerNotes;
						else delete nextNotes[callerId];
						return Object.assign({}, previous, { notes: nextNotes });
					});
					setDrafts((previous) => {
						const current = previous[key];
						// 只有草稿仍等于这次提交的文本（或没有草稿）才用服务端规范化结果回填，
						// 绝不用旧响应覆盖别的编辑结果。
						if (current !== undefined && current !== text) return previous;
						return Object.assign({}, previous, { [key]: normalized });
					});
					const text2 = (normalized !== "" ? t("noteSaved") : t("clearNoteSaved")) + rowName(row, t) + " · " + shortCaller;
					setNoteState((previous) => Object.assign({}, previous, { [key]: { msg: rowMessage("ok", text2) } }));
				} catch (error) {
					if (!alive.current) return;
					const text3 = t("saveFailed") + rowName(row, t) + " · " + shortCaller + " — " + errorMessage(error);
					setNoteState((previous) => Object.assign({}, previous, { [key]: { msg: rowMessage("error", text3) } }));
				}
			}

			if (loading && data === null) {
				return h("div", { className: "dsh-sa-root" }, h("p", { className: "dsh-sa-muted", role: "status" }, t("loading")));
			}
			if (data === null) {
				return h(
					"div",
					{ className: "dsh-sa-root" },
					h(
						"div",
						{ className: "dsh-sa-banner dsh-sa-error", role: "alert" },
						h("span", null, t("loadFailed") + loadError),
						h("button", { type: "button", className: "dsh-sa-btn", onClick: () => load(true) }, t("retry")),
					),
				);
			}

			const emptyGrantText = sessions.length === 0 ? t("emptySessions") : t("emptyFiltered");
			const selectedCallerRow = sessions.find((row) => row.session_id === selectedCaller) || null;
			const maxLength = typeof data.note_max_length === "number" ? data.note_max_length : 200;

			const renderTags = (row) => {
				const tags = [];
				if (row && row.running) tags.push(h("span", { key: "running", className: "dsh-sa-tag dsh-sa-tagStrong" }, t("running")));
				if (row && row.archived) tags.push(h("span", { key: "archived", className: "dsh-sa-tag" }, t("archived")));
				if (row && row.missing) tags.push(h("span", { key: "missing", className: "dsh-sa-tag" }, t("unavailableSession")));
				return tags;
			};

			return h(
				"div",
				{ className: "dsh-sa-root" },
				loadError !== ""
					? h(
							"div",
							{ className: "dsh-sa-banner dsh-sa-error", role: "alert" },
							h("span", null, t("loadFailed") + loadError),
							h("button", { type: "button", className: "dsh-sa-btn", disabled: refreshing || loading, onClick: () => load(false) }, t("retry")),
						)
					: null,
				h(
					"div",
					{ className: "dsh-sa-toolbar" },
					h(
						"button",
						{ type: "button", className: "dsh-sa-btn", disabled: loading || refreshing, onClick: () => load(false) },
						loading || refreshing ? t("refreshing") : t("refresh"),
					),
				),
				h(
					"section",
					{ className: "dsh-sa-panel", "aria-labelledby": "dsh-sa-grant-title" },
					h(
						"div",
						{ className: "dsh-sa-panelHead" },
						h("h3", { id: "dsh-sa-grant-title", className: "dsh-sa-subtitle" }, t("grantSectionTitle")),
						h("span", { className: "dsh-sa-count" }, t("grantedCount") + " " + authorized.length),
					),
					h("p", { className: "dsh-sa-hint" }, t("grantSectionHint")),
					h(
						"div",
						{ className: "dsh-sa-toolbar" },
						h("input", {
							type: "search",
							className: "dsh-sa-input dsh-sa-search",
							value: grantQuery,
							placeholder: t("searchPlaceholder"),
							"aria-label": t("searchPlaceholder"),
							onChange: (event) => setGrantQuery(event.target.value),
						}),
					),
					h(
						"div",
						{ className: "dsh-sa-list", role: "list" },
						grantRows.length === 0
							? h("p", { className: "dsh-sa-muted" }, emptyGrantText)
							: grantRows.map((row) => {
									const id = row.session_id;
									const granted = authorized.includes(id);
									const state = grantState[id] || {};
									const busy = typeof state.busy === "string";
									const archivedBlocked = row.archived === true && !granted;
									const labelText = archivedBlocked
										? t("archivedCannotGrant")
										: busy
											? state.busy === "grant"
												? t("granting")
												: t("revoking")
											: t("allowTool");
									return h(
										"div",
										{ key: id, role: "listitem", className: "dsh-sa-row" + (granted ? " dsh-sa-rowActive" : ""), "aria-busy": busy ? "true" : undefined },
										h(
											"div",
											{ className: "dsh-sa-rowMain" },
											h(
												"div",
												{ className: "dsh-sa-rowTitleLine" },
												h("span", { className: "dsh-sa-rowTitle" }, rowName(row, t)),
												renderTags(row),
											),
											row.missing ? null : h("div", { className: "dsh-sa-rowMeta" }, placeText(row, t)),
											h("div", { className: "dsh-sa-rowId" }, id),
										),
										h(
											"div",
											{ className: "dsh-sa-rowSide" },
											h(
												"label",
												{ className: "dsh-sa-check" + (archivedBlocked ? " dsh-sa-checkDisabled" : "") },
												h("input", {
													type: "checkbox",
													checked: granted,
													disabled: busy || archivedBlocked,
													"aria-label": t("allowTool") + "：" + controlName(row, t),
													onChange: () => toggleGrant(row),
												}),
												h("span", null, labelText),
											),
											state.msg
												? h(
														"div",
														{
															className: "dsh-sa-rowMsg" + (state.msg.kind === "error" ? " dsh-sa-error" : ""),
															role: state.msg.kind === "error" ? "alert" : "status",
														},
														state.msg.text,
													)
												: null,
										),
									);
								}),
					),
				),
				h(
					"section",
					{ className: "dsh-sa-panel", "aria-labelledby": "dsh-sa-note-title" },
					h("h3", { id: "dsh-sa-note-title", className: "dsh-sa-subtitle" }, t("noteSectionTitle")),
					h("p", { className: "dsh-sa-hint" }, t("noteSectionHint")),
					authorized.length === 0
						? h("p", { className: "dsh-sa-muted" }, t("noAuthorized"))
						: h(
								Fragment,
								null,
								h(
									"div",
									{ className: "dsh-sa-callerLine" },
									h("label", { className: "dsh-sa-label", htmlFor: "dsh-sa-caller-select" }, t("callerLabel")),
									h(
										"select",
										{
											id: "dsh-sa-caller-select",
											className: "dsh-sa-select",
											value: selectedCaller,
											onChange: (event) => setSelectedCaller(event.target.value),
										},
										authorized.map((id) => {
											const row = sessions.find((item) => item.session_id === id);
											const labelValue = row ? sessionName(row, t) : t("unavailableSession");
											return h("option", { key: id, value: id }, labelValue + " · " + shortId(id));
										}),
									),
								),
								h(
									"div",
									{ className: "dsh-sa-callerInfo" },
									h("span", null, t("callerInfo")),
									h("span", null, selectedCallerRow ? rowName(selectedCallerRow, t) : t("unavailableSession")),
									renderTags(selectedCallerRow),
									h("span", { className: "dsh-sa-rowId" }, selectedCaller),
									selectedCallerRow ? h("span", { className: "dsh-sa-rowMeta" }, placeText(selectedCallerRow, t)) : null,
								),
								h("p", { className: "dsh-sa-hint" }, t("noteLimitHint")),
								h(
									"div",
									{ className: "dsh-sa-toolbar" },
									h("input", {
										type: "search",
										className: "dsh-sa-input dsh-sa-search",
										value: noteQuery,
										placeholder: t("searchPlaceholderNotes"),
										"aria-label": t("searchPlaceholderNotes"),
										onChange: (event) => setNoteQuery(event.target.value),
									}),
								),
								h(
									"div",
									{ className: "dsh-sa-list", role: "list" },
									noteRows.length === 0
										? h("p", { className: "dsh-sa-muted" }, emptyGrantText)
										: noteRows.map((row) => {
												const key = selectedCaller + "|" + row.session_id;
												const saved = callerNotes[row.session_id] || "";
												const value = drafts[key] !== undefined ? drafts[key] : saved;
												const state = noteState[key] || {};
												const busy = state.busy === true;
												const dirty = value !== saved;
												return h(
													"div",
													{ key: row.session_id, role: "listitem", className: "dsh-sa-row" + (saved !== "" ? " dsh-sa-rowActive" : ""), "aria-busy": busy ? "true" : undefined },
													h(
														"div",
														{ className: "dsh-sa-rowMain" },
														h(
															"div",
															{ className: "dsh-sa-rowTitleLine" },
															h("span", { className: "dsh-sa-rowTitle" }, rowName(row, t)),
															renderTags(row),
														),
														h("div", { className: "dsh-sa-rowMeta" }, placeText(row, t)),
														h("div", { className: "dsh-sa-rowId" }, row.session_id),
														saved !== "" ? h("div", { className: "dsh-sa-currentNote" }, t("yourNote") + saved) : null,
													),
													h(
														"div",
														{ className: "dsh-sa-noteEdit" },
														h("input", {
															type: "text",
															className: "dsh-sa-input dsh-sa-noteInput",
															value: value,
															maxLength: maxLength,
															placeholder: t("notePlaceholder"),
															"aria-label": t("noteLabel") + controlName(row, t),
															disabled: busy,
															onChange: (event) =>
																setDrafts((previous) => Object.assign({}, previous, { [key]: event.target.value })),
															onKeyDown: (event) => {
																if (event.key !== "Enter" || event.isComposing || event.nativeEvent?.isComposing || busy || !dirty) return;
																event.preventDefault();
																submitNote(row, value);
															},
														}),
														h(
															"div",
															{ className: "dsh-sa-noteActions" },
															h(
																"button",
																{
																	type: "button",
																	className: "dsh-sa-btn dsh-sa-btnPrimary",
																	disabled: busy || !dirty,
																	onClick: () => submitNote(row, value),
																},
																busy ? t("saving") : t("save"),
															),
															h(
																"button",
																{
																	type: "button",
																	className: "dsh-sa-btn",
																	disabled: busy || (value === "" && saved === ""),
																	onClick: () => submitNote(row, ""),
																},
																t("clear"),
															),
														),
														state.msg
															? h(
																	"div",
																	{
																		className: "dsh-sa-rowMsg" + (state.msg.kind === "error" ? " dsh-sa-error" : ""),
																		role: state.msg.kind === "error" ? "alert" : "status",
																	},
																	state.msg.text,
																)
															: null,
													),
												);
											}),
								),
							),
				),
			);
		}

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh: zh, en: en }), "dsh-session-access: dictionaries");
			translate = ctx.locale.bind(NS);
			ctx.effect(() => installStyles(), "dsh-session-access: styles");
			ctx.effect(
				() =>
					ctx.slots.inject("plugins.bundle.config", () =>
						ctx.slots.register(
							{
								name: "plugins.bundle.config",
								key: BUNDLE_PACKAGE,
								locale: NS,
							},
							SessionAccessConfig,
						),
					),
				"dsh-session-access: plugin config page",
			);
		}

		return { name: NS, inject: ["slots", "locale"], apply: apply, __test: { zh: zh, en: en, CSS: CSS } };
	},
});
