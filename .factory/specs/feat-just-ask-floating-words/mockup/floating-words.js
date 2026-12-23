// Mockup: draws a line from the word "ask" to each of the three words, and
// keeps it attached while the words float. Without this script the words
// still show, in their colours, at their resting place, without curves.
//
// "a feature" and "a bug fix" each get one light, even arc, a piece of a
// large circle: it turns the same way, by the same amount, all along, from its
// start on "ask" to its word. About 40 degrees of total turn:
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

	// Each arc: its total turn, in degrees (the angle between the direction at
	// the start and at the end), and the side it bulges to, seen from "ask"
	// looking at the word: 1 = left (upwards here), 0 = right (downwards).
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

	// One SVG arc from P0 to P1: a circle whose radius gives the wanted turn.
// Without an arc ("an audit"), a straight line.
	// The chord of an arc turning by θ is 2 R sin(θ / 2).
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
	// screen. A hidden tab pauses both the float and the frames: on return the
	// curves are drawn from where the words really are, so nothing jumps.
	const reduce = matchMedia("(prefers-reduced-motion: reduce)");
	const still = () =>
		reduce.matches || document.documentElement.classList.contains("still");
	let visible = true;
	let frame = 0;
	const loop = () => {
		draw();
		// no curves (narrow layout): no frames either; a resize starts them again
		frame = visible && !still() && !hidden() ? requestAnimationFrame(loop) : 0;
	};
	const start = () => {
		if (!frame && !hidden()) loop();
	};
	new IntersectionObserver(([entry]) => {
		visible = entry.isIntersecting;
		if (visible) start();
	}).observe(row);
	reduce.addEventListener("change", start);

	// Still words: redraw only when the layout changes (resize, late font).
	// A resize also restarts the frames when the curves come back.
	new ResizeObserver(() => {
		draw();
		start();
	}).observe(row);
	document.fonts?.ready.then(draw);
	start();
})();
