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
		field("command").textContent = w.command;
		field("command-box").querySelector("button").dataset.copy = w.command;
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

// "Just ask." on the home page: a line from the word "ask" to each kind of
// request, kept attached while the words float. Without this script the words
// still show, in their colours, at their resting place, without curves.
//
// "a feature" and "a bug fix" each get one light, even arc, a piece of a large
// circle turning by about 40 degrees from its start on "ask" to its word:
//   "a feature"  leaves the top of "ask" on a slant up, bulges upwards
//   "a bug fix"  leaves the foot of "ask" on a slant down, bulges downwards
// "an audit" is tied to the right of "ask." by a straight line.
(() => {
	const row = document.querySelector(".ask-row");
	const svg = row?.querySelector(".ask-links");
	const from = row?.querySelector(".ask-from");
	const words = row ? [...row.querySelectorAll(".ask-kind")] : [];
	if (!row || !svg || !from || !words.length) return;

	// A zero-size mark on the baseline of "ask": the letters' top and foot are
	// measured from it, whatever the font's line box.
	const base = document.createElement("span");
	base.className = "ask-base";
	base.setAttribute("aria-hidden", "true");
	from.append(base);

	const NS = "http://www.w3.org/2000/svg";
	const el = (name, attrs) => {
		const node = document.createElementNS(NS, name);
		for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
		return node;
	};

	// Each arc: its total turn, in degrees, and the side it bulges to, seen
	// from "ask" looking at the word: 1 = left (upwards here), 0 = right.
	const ARCS = {
		top: { turn: 40, sweep: 1 },
		bottom: { turn: 40, sweep: 0 },
	};

	// One gradient, one stroke, one start dot and one end dot per word
	const defs = el("defs", {});
	svg.append(defs);
	const links = words.map((word, i) => {
		const colour = getComputedStyle(word).getPropertyValue("--c").trim();
		const grad = el("linearGradient", {
			id: `ask-grad-${i}`,
			gradientUnits: "userSpaceOnUse",
		});
		grad.append(
			el("stop", { offset: "0", "stop-color": "#d6f6e7" }),
			el("stop", { offset: "1", "stop-color": colour }),
		);
		defs.append(grad);
		const path = el("path", {
			stroke: `url(#ask-grad-${i})`,
			"shape-rendering": "geometricPrecision",
		});
		const root = el("circle", { class: "root", r: "2.8" });
		const tip = el("circle", { class: "tip", r: "3.4", fill: colour });
		svg.append(path, root, tip);
		const side = word.classList.contains("w-feature")
			? "top"
			: word.classList.contains("w-fix")
				? "bottom"
				: "right";
		return { word, side, arc: ARCS[side], grad, path, root, tip };
	});

	// One SVG arc from P0 to P1, on the circle whose radius gives the wanted
	// turn (the chord of an arc turning by θ is 2 R sin(θ / 2)); without an
	// arc ("an audit"), a straight line.
	const f2 = (n) => n.toFixed(2);
	const arcPath = (x0, y0, x1, y1, arc) => {
		if (!arc) return `M${f2(x0)},${f2(y0)}L${f2(x1)},${f2(y1)}`;
		const chord = Math.hypot(x1 - x0, y1 - y0);
		const { turn, sweep } = arc;
		const r = chord / (2 * Math.sin((turn * Math.PI) / 360));
		return `M${f2(x0)},${f2(y0)}A${f2(r)},${f2(r)} 0 0 ${sweep} ${f2(x1)},${f2(y1)}`;
	};

	const hidden = () => getComputedStyle(svg).display === "none";
	const draw = () => {
		if (hidden()) return;
		const box = svg.getBoundingClientRect();
		const a = from.getBoundingClientRect();
		const em = Number.parseFloat(getComputedStyle(from).fontSize);
		const baseline = base.getBoundingClientRect().top - box.top;
		// "ask": centre of the three letters; the k rises about 0.75 em
		const xMid = a.left - box.left + a.width / 2;
		const yTop = baseline - 0.78 * em - 4;
		const yFoot = baseline + 0.1 * em + 4;
		const yMiddle = baseline - 0.3 * em;
		// "ask." ends with the full stop, just after .ask-from
		const xRight = a.right - box.left + 0.6 * em + 6;
		for (const { word, side, arc, grad, path, root, tip } of links) {
			const w = word.getBoundingClientRect();
			const x1 = w.left - box.left - 8;
			const y1 = w.top - box.top + w.height / 2;
			const x0 = side === "right" ? xRight : xMid;
			const y0 = side === "top" ? yTop : side === "bottom" ? yFoot : yMiddle;
			if (Math.hypot(x1 - x0, y1 - y0) < 4) continue;
			path.setAttribute("d", arcPath(x0, y0, x1, y1, arc));
			root.setAttribute("cx", x0);
			root.setAttribute("cy", y0);
			grad.setAttribute("x1", x0);
			grad.setAttribute("y1", y0);
			grad.setAttribute("x2", x1);
			grad.setAttribute("y2", y1);
			tip.setAttribute("cx", x1 + 1);
			tip.setAttribute("cy", y1);
		}
	};

	// While the words float, redraw every frame, but only while the hero is on
	// screen and the curves show. A hidden tab pauses both the float and the
	// frames: on return the curves are drawn from where the words really are,
	// so nothing jumps. With less motion asked, the words stand still: the
	// frames stop, and only a layout change redraws.
	const reduce = matchMedia("(prefers-reduced-motion: reduce)");
	let visible = true;
	let frame = 0;
	const loop = () => {
		draw();
		frame =
			visible && !reduce.matches && !hidden() ? requestAnimationFrame(loop) : 0;
	};
	const start = () => {
		if (!frame && !hidden()) loop();
	};
	new IntersectionObserver(([entry]) => {
		visible = entry.isIntersecting;
		if (visible) start();
	}).observe(row);
	// turned on while open: the float stops (CSS), the next frame draws the
	// words at rest and ends the loop; turned off: the loop starts again
	reduce.addEventListener("change", () => requestAnimationFrame(start));

	// Resize, late font: redraw; a resize also restarts the frames when the
	// curves come back from the narrow layout.
	new ResizeObserver(() => {
		draw();
		start();
	}).observe(row);
	document.fonts?.ready.then(draw);
	start();
})();

// The hero tells one story: a session opens in the big window and runs one
// feature; it closes into a small window and keeps running; more sessions open,
// one feature each.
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
// Mockup: no CDN, so no waves (the hero keeps its plain gradient)
if (false && waves && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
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
