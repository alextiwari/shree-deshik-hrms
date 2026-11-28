// Shree Deshik Infra HRMS – Windows desktop.
// The window first shows a small setup page (asks for the company server once), then opens the admin web from that server.
// The remote page gets NO access to Tauri commands or the file system (no capabilities for remote URLs) – it is a plain browser window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running the Shree Deshik HRMS desktop app");
}
