// Windows desktop shell for the Shree Deshik Infra admin dashboard.
// It bundles the same admin-web build and talks to the same backend API & PostgreSQL database
// (server URL is set on the login screen → "Server connection").
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Shree Deshik HRMS desktop");
}
