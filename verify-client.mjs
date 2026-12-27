/**
 * 客户端离线自检：不渲染真实页面，只检查模块包装、插槽注册、文案、主题变量与包清单。
 * 运行：node verify-client.mjs
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "client.js"), "utf8");
let passed = 0;
function check(name, fn) {
	fn();
	passed += 1;
	console.log(`ok ${passed} - ${name}`);
}

const loaded = [];
globalThis.window = { __ModuleLoader__: { load(entry) { loaded.push(entry); } } };
await import(`./client.js?t=${Date.now()}`);

let mod;

check("客户端以模块加载器格式注册且 id 等于包名", () => {
	assert.equal(loaded.length, 1);
	assert.equal(loaded[0].id, "dsh-session-access");
	assert.equal(typeof loaded[0].factory, "function");
	const React = {
		createElement: () => null,
		Fragment: Symbol("Fragment"),
		useCallback: () => {},
		useEffect: () => {},
		useMemo: () => {},
		useRef: () => ({ current: true }),
		useState: () => [null, () => {}],
	};
	mod = loaded[0].factory((name) => {
		assert.equal(name, "react", "客户端只应 require react，不引用宿主客户端基座包");
		return React;
	});
});

check("导出 name/inject 并只依赖 slots 与 locale", () => {
	assert.equal(mod.name, "dsh-session-access");
	assert.deepEqual(mod.inject, ["slots", "locale"]);
	assert.equal(typeof mod.apply, "function");
});

check("中英文文案键完全一致且没有空值", () => {
	const { zh, en } = mod.__test;
	assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
	for (const [key, value] of [...Object.entries(zh), ...Object.entries(en)]) {
		assert.equal(typeof value, "string", key);
		assert.ok(value.trim() !== "", key);
	}
});

check("源码中 t(\"...\") 用到的文案键全部存在于中英文", () => {
	const { zh, en } = mod.__test;
	const used = new Set([...source.matchAll(/\bt\("([^"]+)"\)/g)].map((m) => m[1]));
	for (const key of used) {
		assert.ok(Object.hasOwn(zh, key), `zh 缺少 ${key}`);
		assert.ok(Object.hasOwn(en, key), `en 缺少 ${key}`);
	}
	assert.ok(used.size >= 30, "应覆盖主要界面文案");
});

check("样式只使用主题变量，没有写死的颜色", () => {
	const css = mod.__test.CSS;
	assert.ok(css.includes("var(--dsw-alias-label-primary)"));
	assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), "CSS 中不应出现十六进制颜色");
	assert.ok(!/\b(?:rgb|rgba|hsl|hsla)\(/.test(css), "CSS 中不应出现 rgb/hsl 颜色");
	for (const match of css.matchAll(/var\((--dsw-[a-z0-9-]+)\)/g)) {
		assert.ok(match[1].startsWith("--dsw-alias-") || match[1].startsWith("--dsw-specific-"));
	}
});

check("apply 注册本地化、样式与 plugins.bundle.config 插槽", () => {
	const effects = [];
	const registeredLocales = [];
	const slotInjections = [];
	const slotRegistrations = [];
	const ctx = {
		effect(fn) {
			effects.push(fn());
		},
		locale: {
			register(ns, dicts) {
				registeredLocales.push({ ns, dicts });
				return () => {};
			},
			bind(ns) {
				return (key) => registeredLocales[0]?.dicts.zh[key] ?? key;
			},
		},
		slots: {
			inject(owner, callback) {
				slotInjections.push(owner);
				callback();
				return () => {};
			},
			register(options, component) {
				slotRegistrations.push({ options, component });
				return () => {};
			},
		},
	};
	mod.apply(ctx);
	assert.equal(effects.length, 3);
	assert.equal(registeredLocales.length, 1);
	assert.equal(registeredLocales[0].ns, "dsh-session-access");
	assert.deepEqual(slotInjections, ["plugins.bundle.config"]);
	assert.equal(slotRegistrations.length, 1);
	assert.equal(slotRegistrations[0].options.name, "plugins.bundle.config");
	assert.equal(slotRegistrations[0].options.key, "dsh-session-access");
	assert.equal(slotRegistrations[0].options.locale, "dsh-session-access");
	assert.equal(typeof slotRegistrations[0].component, "function");
});

check("客户端源码不引用宿主客户端基座包或其它客户端包", () => {
	assert.ok(!source.includes("dsh-client-ui-primitives"));
	assert.ok(!source.includes('require("@deepseek-ai/'));
	assert.ok(!source.includes("require('@deepseek-ai/"));
});

check("客户端与 Host 管理接口使用同一组新路径", () => {
	const http = readFileSync(join(here, "lib", "http.js"), "utf8");
	assert.ok(http.includes('export const API_BASE = "/dsh-session-access/api"'));
	for (const endpoint of ["state", "authorize", "note"]) {
		assert.ok(http.includes("${API_BASE}/" + endpoint), `http.js 缺少 ${endpoint}`);
		assert.ok(source.includes('api(API_BASE + "/' + endpoint + '"'), `client.js 未调用 ${endpoint}`);
		assert.ok(!source.includes('"/dsh-session-access/' + endpoint + '"'), `client.js 仍在调用旧路径 ${endpoint}`);
	}
});

check("包清单合法、声明 bundle 与 web client、导出文件都存在", () => {
	const pkg = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
	assert.equal(pkg.name, "dsh-session-access");
	assert.equal(pkg.type, "module");
	assert.equal(pkg.dsh.bundle.patch, "./cordis.patch.yml");
	assert.equal(pkg.dsh.client.platform, "web");
	for (const exp of ["." , "./client", "./package.json", "./locale/*.json", "./icon"]) {
		assert.ok(pkg.exports[exp], `缺少导出 ${exp}`);
	}
	for (const required of ["lib", "client.js", "cordis.patch.yml", "locale/*.json", "icon.svg", "README.md"]) {
		assert.ok(pkg.files.includes(required), `files 缺少 ${required}`);
	}
	for (const file of ["lib/index.js", "lib/state.js", "lib/sessions.js", "lib/tools.js", "lib/http.js", "client.js", "cordis.patch.yml", "locale/zh.json", "locale/en.json", "icon.svg", "README.md"]) {
		assert.ok(existsSync(join(here, file)), `缺少文件 ${file}`);
	}
	const patch = readFileSync(join(here, "cordis.patch.yml"), "utf8");
	assert.ok(patch.includes("id: session-access"));
	assert.ok(patch.includes("name: 'dsh-session-access'"));
});

check("插件标题与简介本地化可用", () => {
	for (const file of ["locale/zh.json", "locale/en.json"]) {
		const meta = JSON.parse(readFileSync(join(here, file), "utf8")).meta;
		assert.equal(typeof meta.title, "string");
		assert.ok(meta.title.trim() !== "");
		assert.ok(meta.description.length > 30);
	}
});

check("图标是自包含的 36x36 SVG，无脚本、无可执行外链，大小在限制内", () => {
	const iconPath = join(here, "icon.svg");
	assert.ok(statSync(iconPath).size < 256 * 1024);
	const svg = readFileSync(iconPath, "utf8");
	assert.ok(svg.includes('width="36"'));
	assert.ok(svg.includes('height="36"'));
	assert.ok(svg.includes('viewBox="0 0 36 36"'));
	assert.ok(!/<script|<style|<image|<foreignObject|<text|on\w+=|href=/i.test(svg));
	assert.ok(svg.includes("<path"));
});

console.log(`\n${passed} 项客户端离线自检全部通过。`);
