// factory website: copy buttons, and the marketplace's search, sort and details.
document.addEventListener("click", async (event) => {
	const button = event.target.closest("button[data-copy]");
	if (!button) return;
	try {
		await navigator.clipboard.writeText(button.dataset.copy);
		const label = button.textContent;
		button.textContent = "Copied";
		button.classList.add("copied");
		setTimeout(() => {
			button.textContent = label;
			button.classList.remove("copied");
		}, 1500);
	} catch {
		button.textContent = "Select and copy";
	}
});

const cards = document.getElementById("cards");
const data = document.getElementById("workflows");
if (cards && data) {
	const workflows = JSON.parse(data.textContent);
	const all = [...cards.querySelectorAll(".card")];
	const empty = document.getElementById("empty");
	const query = document.getElementById("q");

	const apply = () => {
		const q = query.value.trim().toLowerCase();
		const sort = document.querySelector("input[name=sort]:checked").value;
		const key = (c) =>
			sort === "stars" ? Number(c.dataset.stars) : c.dataset.updated;
		const sorted = [...all].sort((a, b) => {
			const pin = Number(b.dataset.pinned) - Number(a.dataset.pinned);
			if (pin) return pin;
			const ka = key(a);
			const kb = key(b);
			return kb > ka ? 1 : kb < ka ? -1 : 0;
		});
		let shown = 0;
		for (const card of sorted) {
			const match = !q || card.dataset.search.includes(q);
			card.hidden = !match;
			if (match) shown++;
			cards.insertBefore(card, empty);
		}
		empty.hidden = shown > 0;
	};
	query.addEventListener("input", apply);
	for (const radio of document.querySelectorAll("input[name=sort]")) {
		radio.addEventListener("change", apply);
	}
	apply();

	const dialog = document.getElementById("wf");
	const field = (name) => dialog.querySelector(`[data-f="${name}"]`);
	cards.addEventListener("click", (event) => {
		const open = event.target.closest("button[data-open]");
		if (!open) return;
		const w = workflows[Number(open.dataset.open)];
		field("title").textContent = w.title;
		field("repo").textContent = w.repo;
		field("readme").textContent = w.readme;
		field("files").textContent = w.files;
		field("steps").textContent = String(w.steps);
		field("command-box").hidden = !w.command;
		field("command").textContent = w.command ?? "";
		field("command-box").querySelector("button").dataset.copy = w.command ?? "";
		field("url").href = w.url;
		// Built from the escaped graph by the site build.
		field("graph").innerHTML = w.graph;
		dialog.showModal();
	});
	dialog.addEventListener("click", (event) => {
		const r = dialog.getBoundingClientRect();
		const outside =
			event.target === dialog &&
			(event.clientX < r.left ||
				event.clientX > r.right ||
				event.clientY < r.top ||
				event.clientY > r.bottom);
		if (outside || event.target.closest("[data-close]")) dialog.close();
	});
}

// Without motion, the typed command shows in full.
for (const t of document.querySelectorAll(".typed"))
	t.textContent = t.dataset.text;

// The hero tells one story: a session opens in the big window and runs one
// feature; it closes into a small window and keeps running; more sessions open,
// one feature each. The caption follows: one feature, then many.
const view = (v) => {
	document.documentElement.dataset.view = v;
};
view("one");
// Each part plays when the scheduler at the end calls it.
const scenes = {};

// The home page's scene: a dot carries each step from the workflow to the
// agent that runs it and back; a failed review goes back to build.
const tree = document.querySelector(".tree[data-play]");
if (tree && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
	const orch = tree.querySelector(".orch");
	const kids = tree.querySelector(".kids");
	const dot = tree.querySelector(".dot");
	const say = tree.querySelector(".say");
	const loop = tree.querySelector(".loop");
	const you = tree.querySelector(".you");
	const youTyped = you.querySelector(".typed");
	const youStatus = you.querySelector("[data-you-status]");
	const reply = you.querySelector(".reply");
	const typeInto = async (el, text, ms) => {
		el.textContent = "";
		for (const ch of text) {
			el.textContent += ch;
			await sleep(ms);
		}
	};
	const status = (text) => {
		youStatus.textContent = text;
	};
	const card = (step) => kids.querySelector(`.lane[data-step="${step}"]`);
	const chip = (step) => orch.querySelector(`li[data-step="${step}"]`);
	const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
	const twig = () => kids.offsetTop - orch.offsetTop - orch.offsetHeight;
	const top = () => [
		orch.offsetLeft + orch.offsetWidth / 2,
		orch.offsetTop + orch.offsetHeight,
	];
	const above = (el) => [
		kids.offsetLeft + el.offsetLeft + el.offsetWidth / 2,
		kids.offsetTop + el.offsetTop,
	];
	const below = (el) => [
		above(el)[0],
		kids.offsetTop + el.offsetTop + el.offsetHeight,
	];
	// Down the trunk, along the branch, down the twig.
	const branch = (el) => {
		const [x0, y0] = top();
		const [x1, y1] = above(el);
		const y = y0 + twig() / 2;
		return [
			[x0, y0],
			[x0, y],
			[x1, y],
			[x1, y1],
		];
	};
	const move = (points, ms) =>
		dot.animate(
			points.map(([x, y]) => ({
				transform: `translate(${x}px, ${y}px)`,
				opacity: 1,
			})),
			{ duration: ms, easing: "ease-in-out", fill: "forwards" },
		).finished;
	const clear = () => {
		for (const el of tree.querySelectorAll(".on, .fail, .ok"))
			el.classList.remove("on", "fail", "ok");
	};
	// The visitor's coding agents: one alone takes every place; all together are
	// spread at random over spec, build and review, each at least once.
	const NAMES = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };
	const picks = [...document.querySelectorAll(".pick-agent")];
	const chosen = () => {
		const agent = picks.find((a) => a.getAttribute("aria-current") === "true")
			.dataset.agent;
		return agent === "all" ? Object.keys(NAMES) : [agent];
	};
	const shuffle = (list) => {
		const out = [...list];
		for (let i = out.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[out[i], out[j]] = [out[j], out[i]];
		}
		return out;
	};
	const tone = (el, agent) => {
		el.classList.remove("t-claude", "t-codex", "t-opencode");
		el.classList.add(`t-${agent}`);
	};
	const assign = () => {
		const agents = chosen();
		const lead = agents.includes("claude") ? "claude" : agents[0];
		tone(orch, lead);
		const steps = [...kids.querySelectorAll(".lane.sub")];
		const spread = shuffle(agents);
		while (spread.length < steps.length)
			spread.push(agents[Math.floor(Math.random() * agents.length)]);
		const order = shuffle(spread);
		steps.forEach((el, i) => {
			tone(el, order[i]);
			tone(chip(el.dataset.step), order[i]);
			el.querySelector(".cmd").textContent = NAMES[order[i]];
		});
	};
	// One choice at a time: an agent, or all together.
	for (const link of picks) {
		link.addEventListener("click", (event) => {
			event.preventDefault();
			for (const a of picks)
				if (a === link) a.setAttribute("aria-current", "true");
				else a.removeAttribute("aria-current");
			assign();
		});
	}
	// The page opens on the default pick (Claude Code), not on the mix of the HTML.
	assign();
	// Plays one session in the big window. short: only until its command is typed.
	const play = async ({
		text = youTyped.dataset.text,
		short = false,
		steps = tree.dataset.play,
	} = {}) => {
		const plan = steps.split(" ");
		tree.classList.add("playing");
		{
			clear();
			if (chosen().length > 1) assign();
			reply.hidden = true;
			youTyped.textContent = "";
			you.classList.remove("idle");
			you.classList.add("on");
			status("your turn: one command");
			say.textContent = "";
			await sleep(500);
			await typeInto(youTyped, text, 60);
			await sleep(450);
			// Sent: this session goes to the background before its spec starts.
			if (short) {
				await sleep(400);
				you.classList.remove("on");
				return;
			}
			you.classList.remove("on");
			await move(
				[
					[
						you.offsetLeft + you.offsetWidth / 2,
						you.offsetTop + you.offsetHeight,
					],
					[orch.offsetLeft + orch.offsetWidth / 2, orch.offsetTop],
				],
				400,
			);
			you.classList.add("idle");
			status("nothing to do: the factory works");
			let from = null;
			// The failed step keeps its cross until the step it sent back is done.
			let failed = null;
			for (const entry of plan) {
				const [step, outcome] = entry.split(":");
				const el = card(step);
				if (from) {
					// Back from the failed review to build, under the cards.
					const [x0, y0] = below(from);
					const [x1] = below(el);
					const y = kids.offsetTop + loop.offsetTop + loop.offsetHeight;
					loop.classList.add("on");
					await move([[x0, y0], [x0, y], [x1, y], below(el)], 800);
					failed = from;
					loop.classList.remove("on");
					from = null;
				} else {
					await move(branch(el), 450);
				}
				chip(step).classList.remove("ok");
				chip(step).classList.add("on");
				el.classList.remove("ok");
				el.classList.add("on");
				say.textContent = el.classList.contains("script")
					? "PR: a script opens it"
					: `${step}: ${el.querySelector(".cmd").textContent} at work`;
				await sleep(800);
				el.classList.remove("on");
				chip(step).classList.remove("on");
				if (outcome === "fail") {
					el.classList.add("fail");
					chip(step).classList.add("fail");
					say.textContent = `${step} failed: back to build`;
					await sleep(380);
					from = el;
					continue;
				}
				chip(step).classList.add("ok");
				el.classList.add("ok");
				if (failed) {
					failed.classList.remove("fail");
					chip(failed.dataset.step).classList.remove("fail");
					failed = null;
				}
				await move([...branch(el)].reverse(), 350);
			}
			say.textContent = "PR opened. You test it.";
			you.classList.remove("idle");
			you.classList.add("on");
			reply.hidden = false;
			status("your turn: test the PR");
			dot.animate([{ opacity: 1 }, { opacity: 0 }], {
				duration: 400,
				fill: "forwards",
			});
			await sleep(1600);
		}
	};
	scenes.one = play;
}

// The fixed header: the hero leaves room for it, and it takes a background once the page scrolls.
const masthead = document.querySelector(".masthead");
if (masthead) {
	const fit = () =>
		document.documentElement.style.setProperty(
			"--head",
			`${masthead.offsetHeight}px`,
		);
	const paint = () => masthead.classList.toggle("scrolled", scrollY > 4);
	fit();
	paint();
	addEventListener("resize", fit);
	addEventListener("scroll", paint, { passive: true });
}

// Waves behind the home hero (Vanta.js on three.js, loaded only here and only
// when the visitor has not asked for less motion). Without them the hero keeps
// its plain green gradient.
const waves = document.querySelector(".waves");
if (waves && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
	const load = (src) =>
		new Promise((done, fail) => {
			const script = document.createElement("script");
			script.src = src;
			script.onload = done;
			script.onerror = fail;
			document.head.append(script);
		});
	load("https://cdn.jsdelivr.net/npm/three@0.134.0/build/three.min.js")
		.then(() =>
			load("https://cdn.jsdelivr.net/npm/vanta@0.5.24/dist/vanta.waves.min.js"),
		)
		.then(() => {
			window.VANTA.WAVES({
				el: waves,
				mouseControls: true,
				touchControls: false,
				gyroControls: false,
				color: 0x072a20,
				shininess: 18,
				waveHeight: 14,
				waveSpeed: 0.5,
				zoom: 0.85,
			});
		})
		.catch(() => {});
}

// The background sessions: one line each under the open session, with its
// prompt and the step it is at.
const dockEl = document.querySelector(".dock");
if (dockEl && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
	const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
	const features = JSON.parse(dockEl.dataset.features);
	const finish = (el) => {
		el.classList.add("done");
		el.querySelector(".where").textContent = "PR ready";
	};
	scenes.dock = {
		features,
		async clear() {
			dockEl.classList.add("fading");
			await sleep(350);
			dockEl.textContent = "";
			dockEl.classList.remove("fading");
		},
		// Its place in the dock, kept invisible until the session lands there.
		slot(i) {
			const el = document.createElement("div");
			el.className = "dock-item";
			el.style.visibility = "hidden";
			el.innerHTML =
				'<span class="cmd-text"></span><span class="where">spec</span>';
			el.querySelector(".cmd-text").textContent = features[i];
			// The newest background session goes on top; the others slide down.
			const before = [...dockEl.children].map((c) => [c, c.offsetTop]);
			dockEl.prepend(el);
			for (const [c, top] of before)
				c.animate(
					[
						{ transform: `translateY(${top - c.offsetTop}px)` },
						{ transform: "none" },
					],
					{ duration: 400, easing: "cubic-bezier(.65,0,.35,1)" },
				);
			return el;
		},
		// The window lands exactly on its line: the line simply takes over.
		show(el, done) {
			el.style.visibility = "";
			if (done) finish(el);
		},

		// The session goes on in the background.
		async run(el, i) {
			const where = el.querySelector(".where");
			// Session 2 goes back and forth three times: each failed review sends it back to build.
			const plan =
				i === 1
					? "spec build review:fail build review:fail build review:fail build review PR"
					: "spec build review PR";
			for (const entry of plan.split(" ")) {
				const [step, outcome] = entry.split(":");
				el.classList.remove("fail");
				where.textContent = step;
				await sleep(1300 + Math.random() * 900);
				if (outcome === "fail") {
					el.classList.add("fail");
					await sleep(900);
				}
			}
			el.classList.remove("fail");
			finish(el);
		},
	};
}

// The hero story: session 1 runs one feature to its PR, then goes to the
// background; new sessions open one after the other, each takes a feature and
// goes to the background in turn; the last one stays in front to its PR.
if (scenes.one && scenes.dock) {
	const scene = document.querySelector(".scene");
	const title = scene.querySelector("[data-win-title]");
	const { features } = scenes.dock;
	const wait = (ms) => new Promise((done) => setTimeout(done, ms));
	// Minimise: the window keeps its look, loses height and slides down into
	// its line of the dock, where the line takes over.
	const minimise = async (el) => {
		const stage = scene.parentElement;
		const s = scene.getBoundingClientRect();
		const t = el.getBoundingClientRect();
		const p = stage.getBoundingClientRect();
		// A spacer keeps the dock in place while the window leaves the flow.
		const spacer = document.createElement("div");
		spacer.style.height = `${s.height}px`;
		stage.insertBefore(spacer, scene);
		Object.assign(scene.style, {
			position: "absolute",
			left: `${s.left - p.left}px`,
			top: `${s.top - p.top}px`,
			width: `${s.width}px`,
			overflow: "hidden",
		});
		await scene.animate(
			[
				{
					height: `${s.height}px`,
					width: `${s.width}px`,
					transform: "none",
					borderRadius: "14px",
				},
				{
					height: `${t.height}px`,
					width: `${t.width}px`,
					transform: `translate(${t.left - s.left}px, ${t.top - s.top}px)`,
					borderRadius: "8px",
				},
			],
			{ duration: 650, easing: "cubic-bezier(.65,0,.35,1)" },
		).finished;
		scene.classList.add("closed");
		scene.removeAttribute("style");
		spacer.remove();
	};
	// A new session: its window opens in place, rising a little as it fades in.
	const open = async (n, play) => {
		title.textContent = `session ${n}`;
		const playing = play();
		scene.classList.remove("closed");
		await scene.animate(
			[
				{ opacity: 0, transform: "translateY(16px) scale(0.97)" },
				{ opacity: 1, transform: "none" },
			],
			{ duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" },
		).finished;
		return playing;
	};
	(async () => {
		let first = true;
		for (;;) {
			view("one");
			if (first) {
				first = false;
				await scenes.one({ text: features[0] });
			} else {
				await Promise.all([
					scene
						.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 350 })
						.finished.then(() => scene.classList.add("closed")),
					scenes.dock.clear(),
				]);
				await await open(1, () => scenes.one({ text: features[0] }));
			}
			const runs = [];
			const one = scenes.dock.slot(0);
			await minimise(one);
			scenes.dock.show(one, true);
			view("par");
			await wait(250);
			for (let i = 1; i < features.length; i++) {
				const last = i === features.length - 1;
				await await open(i + 1, () =>
					// The last session passes its review at once.
					scenes.one({
						text: features[i],
						short: !last,
						steps: "spec build review pr",
					}),
				);
				if (last) break;
				const el = scenes.dock.slot(i);
				await minimise(el);
				scenes.dock.show(el);
				runs.push(scenes.dock.run(el, i));
				await wait(200);
			}
			await Promise.all(runs);
			// Session 4 stays in front, its PR opened, for 3 seconds before it all starts again.
			await wait(3000);
		}
	})();
}
