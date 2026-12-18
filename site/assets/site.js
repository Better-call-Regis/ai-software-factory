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
