// No console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! AI Factory, the desktop app of factory: starts `factory ui` (the installed
//! CLI) on a free port and shows the dashboard it serves. The server stops
//! with the app. When a task starts waiting for the developer and the window
//! is not in front, a desktop notification says so.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_notification::NotificationExt;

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

/// How often the app asks the server what to notify.
const NOTIFY_EVERY: Duration = Duration::from_secs(3);

/// Body of an HTTP response, when its status is 200.
fn http_body(raw: &str) -> Option<&str> {
	let (head, body) = raw.split_once("\r\n\r\n")?;
	let status = head.lines().next()?;
	status
		.split_whitespace()
		.nth(1)
		.filter(|code| *code == "200")?;
	Some(body)
}

/// POSTs JSON to the local factory server, with the Origin it accepts actions from.
fn post_json(base: &Url, path: &str, body: &serde_json::Value) -> Option<serde_json::Value> {
	let host = base.host_str()?;
	let port = base.port()?;
	let mut stream = TcpStream::connect((host, port)).ok()?;
	stream
		.set_read_timeout(Some(Duration::from_secs(30)))
		.ok()?;
	let payload = body.to_string();
	let request = format!(
		"POST {path} HTTP/1.1\r\nHost: {host}:{port}\r\nOrigin: http://{host}:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
		payload.len()
	);
	stream.write_all(request.as_bytes()).ok()?;
	let mut raw = String::new();
	stream.read_to_string(&mut raw).ok()?;
	serde_json::from_str(http_body(&raw)?).ok()
}

/// Title and text of each note in the server's answer.
fn notes(answer: &serde_json::Value) -> Vec<(String, String)> {
	answer["notes"]
		.as_array()
		.map(|list| {
			list.iter()
				.filter_map(|n| {
					Some((
						n["title"].as_str()?.to_string(),
						n["body"].as_str()?.to_string(),
					))
				})
				.collect()
		})
		.unwrap_or_default()
}

/// Asks the server every few seconds which tasks started waiting for the
/// developer, and notifies them unless the window is in front.
fn watch(handle: AppHandle, window: WebviewWindow, base: Url) {
	thread::spawn(move || {
		let mut snapshot = serde_json::Value::Null;
		loop {
			thread::sleep(NOTIFY_EVERY);
			let Some(answer) = post_json(
				&base,
				"/api/notifications",
				&serde_json::json!({ "snapshot": snapshot }),
			) else {
				continue;
			};
			if !window.is_focused().unwrap_or(false) {
				for (title, body) in notes(&answer) {
					let _ = handle
						.notification()
						.builder()
						.title(title)
						.body(body)
						.show();
				}
			}
			snapshot = answer["snapshot"].clone();
		}
	});
}

fn main() {
	let app = tauri::Builder::default()
		.plugin(tauri_plugin_notification::init())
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
							watch(handle.clone(), window.clone(), url.clone());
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

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn reads_the_body_of_a_200_response() {
		let raw = "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n{\"notes\":[]}";
		assert_eq!(http_body(raw), Some("{\"notes\":[]}"));
		assert_eq!(http_body("HTTP/1.1 403 Forbidden\r\n\r\n{}"), None);
		assert_eq!(http_body("garbage"), None);
	}

	#[test]
	fn lists_the_notes_to_show() {
		let answer = serde_json::json!({
			"notes": [{ "project": "demo", "branch": "feat/x", "title": "PDF export", "body": "spec waits for you" }],
			"snapshot": {}
		});
		assert_eq!(
			notes(&answer),
			vec![("PDF export".to_string(), "spec waits for you".to_string())]
		);
		assert!(notes(&serde_json::json!({})).is_empty());
	}
}
