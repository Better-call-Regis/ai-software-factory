// No console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! AI Factory, the desktop app of factory: starts `factory ui` (the installed
//! CLI) on a free port and shows the dashboard it serves. The server stops
//! with the app.

use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;

use tauri::webview::NewWindowResponse;
use tauri::{Manager, RunEvent, Url, WebviewWindow, WebviewWindowBuilder};

/// The `factory ui` process, killed when the app exits.
struct Server(Mutex<Option<Child>>);

/// The factory CLI: FACTORY_CLI if set (development), else the one the
/// install script puts in ~/.local/bin, else `factory` on the PATH. The app
/// is opened from the Finder or a menu with a minimal PATH, hence the fixed place.
fn cli_path() -> Result<PathBuf, String> {
	if let Some(cli) = std::env::var_os("FACTORY_CLI") {
		return Ok(PathBuf::from(cli));
	}
	let name = if cfg!(windows) {
		"factory.exe"
	} else {
		"factory"
	};
	let installed =
		std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/bin").join(name));
	let on_path = std::env::var_os("PATH")
		.into_iter()
		.flat_map(|paths| std::env::split_paths(&paths).collect::<Vec<_>>())
		.map(|dir| dir.join(name));
	installed
		.into_iter()
		.chain(on_path)
		.find(|path| path.is_file())
		.ok_or_else(|| {
			"the factory CLI is not installed: no ~/.local/bin/factory and no factory on the PATH. Install it with install.sh (see the README).".to_string()
		})
}

/// Starts `factory ui` on a free port and returns the process and the address it prints.
fn start_server() -> Result<(Child, String), String> {
	let cli = cli_path()?;
	let mut child = Command::new(&cli)
		.args(["ui", "--port", "0", "--no-open", "--exit-on-stdin-close"])
		// We keep its stdin open: if the app dies, the pipe closes and the server stops.
		.stdin(Stdio::piped())
		.stdout(Stdio::piped())
		.stderr(Stdio::piped())
		.spawn()
		.map_err(|e| format!("cannot start {}: {e}", cli.display()))?;

	let stdout = child.stdout.take().ok_or("no output from factory ui")?;
	let mut lines = BufReader::new(stdout).lines();
	let mut url = None;
	for line in lines.by_ref() {
		let Ok(line) = line else { break };
		if let Some(rest) = line.strip_prefix("url: ") {
			url = Some(rest.trim().to_string());
			break;
		}
	}
	// Keep reading so the server never blocks on a full pipe.
	thread::spawn(move || lines.for_each(drop));

	match url {
		Some(url) => {
			if let Some(mut stderr) = child.stderr.take() {
				thread::spawn(move || {
					let mut sink = Vec::new();
					let _ = stderr.read_to_end(&mut sink);
				});
			}
			Ok((child, url))
		}
		None => {
			let mut err = String::new();
			if let Some(mut stderr) = child.stderr.take() {
				let _ = stderr.read_to_string(&mut err);
			}
			let _ = child.kill();
			let _ = child.wait();
			Err(format!(
				"factory ui stopped before printing its address ({}): {}",
				cli.display(),
				err.trim()
			))
		}
	}
}

/// Links that open a new window (pull requests, releases) go to the default browser.
fn open_in_browser(url: &Url) {
	if !matches!(url.scheme(), "http" | "https") {
		return;
	}
	let opener = if cfg!(target_os = "macos") {
		"open"
	} else if cfg!(windows) {
		"explorer"
	} else {
		"xdg-open"
	};
	let _ = Command::new(opener).arg(url.as_str()).spawn();
}

fn show_error(window: &WebviewWindow, message: &str) {
	let text = serde_json::to_string(message).unwrap_or_default();
	let _ = window.eval(format!("window.showError({text})"));
}

fn main() {
	let app = tauri::Builder::default()
		.manage(Server(Mutex::new(None)))
		.setup(|app| {
			let config = app
				.config()
				.app
				.windows
				.first()
				.ok_or("no window in tauri.conf.json")?
				.clone();
			let window = WebviewWindowBuilder::from_config(app.handle(), &config)?
				.on_new_window(|url, _| {
					open_in_browser(&url);
					NewWindowResponse::Deny
				})
				.build()?;

			let handle = app.handle().clone();
			thread::spawn(move || match start_server() {
				Ok((child, url)) => {
					*handle.state::<Server>().0.lock().unwrap() = Some(child);
					match Url::parse(&url) {
						Ok(url) => {
							if let Err(e) = window.navigate(url) {
								show_error(&window, &e.to_string());
							}
						}
						Err(e) => show_error(&window, &format!("bad address {url}: {e}")),
					}
				}
				Err(message) => show_error(&window, &message),
			});
			Ok(())
		})
		.build(tauri::generate_context!())
		.expect("error while building the factory app");

	app.run(|handle, event| {
		if let RunEvent::Exit = event {
			if let Some(mut child) = handle.state::<Server>().0.lock().unwrap().take() {
				let _ = child.kill();
				let _ = child.wait();
			}
		}
	});
}
