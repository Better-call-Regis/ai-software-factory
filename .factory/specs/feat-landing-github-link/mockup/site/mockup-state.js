// Mockup only: ?mark=off hides the GitHub mark, ?state=scrolled gives the header
// the green it takes once the page scrolls, ?state=focus puts the keyboard focus on GitHub.
(() => {
	const q = new URLSearchParams(location.search);
	if (q.get("mark") === "off") document.documentElement.classList.add("no-mark");
	addEventListener("load", () => {
		if (q.get("state") === "scrolled") document.querySelector(".masthead")?.classList.add("scrolled");
		if (q.get("state") === "focus") document.querySelector(".links a.gh")?.focus({ focusVisible: true });
	});
})();
