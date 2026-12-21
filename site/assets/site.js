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

// The home page's scene: a dot carries each step from the orchestrator to the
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
	const play = async () => {
		const plan = tree.dataset.play.split(" ");
		tree.classList.add("playing");
		for (;;) {
			clear();
			if (chosen().length > 1) assign();
			reply.hidden = true;
			you.classList.remove("idle");
			you.classList.add("on");
			status("your turn: one command");
			say.textContent = "";
			await sleep(500);
			await typeInto(youTyped, youTyped.dataset.text, 60);
			await sleep(450);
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
			await sleep(1800);
			dot.animate([{ opacity: 1 }, { opacity: 0 }], {
				duration: 400,
				fill: "forwards",
			});
			await sleep(1300);
		}
	};
	play();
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
