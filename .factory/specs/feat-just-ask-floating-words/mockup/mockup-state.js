// Mockup only: shows a state of home.html from its address, so each state
// can be opened directly or in an iframe of states.html. The JavaScript-off
// state is its own file, home-nojs.html.
//   ?state=still     the system asks for less motion (AC-8)
//   ?state=fontlate  the font loads late and "Just ask." grows: curves follow
// Text zoomed to 200 % is not imitated here: states.html shows it as it
// really lays out, the page at half the window's width (1280 px → 640 px).
(() => {
	const state = new URLSearchParams(location.search).get("state");
	const html = document.documentElement;
	if (state) html.classList.add(`state-${state}`);
	if (state === "still") html.classList.add("still");
	if (state === "fontlate") {
		html.classList.add("font-small");
		setTimeout(() => html.classList.remove("font-small"), 1800);
	}
	const style = document.createElement("style");
	style.textContent =
		"html.font-small .hero.home h1{font-size:50px}html.font-small .asks{font-size:22px}" +
		".hero.home h1{transition:font-size .4s}";
	document.head.append(style);
})();
