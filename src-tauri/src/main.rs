#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai;
mod error;
mod folder;
mod profiles;
mod ssh;
mod vault;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(ssh::Sessions::default())
        .manage(ai::Ai::default())
        .invoke_handler(tauri::generate_handler![
            profiles::load_profiles,
            profiles::save_profiles,
            profiles::ssh_defaults,
            ssh::connect,
            ssh::reconnect,
            ssh::disconnect,
            ssh::exec,
            ssh::sudo_status,
            ssh::sudo_unlock,
            ssh::sudo_lock,
            ssh::upload,
            ssh::download,
            ssh::cancel_transfer,
            ssh::local_file_info,
            ssh::pty_open,
            ssh::pty_write,
            ssh::pty_resize,
            ssh::pty_close,
            ssh::pty_ack,
            ssh::upload_folder,
            ssh::can_reach,
            ssh::open_site,
            folder::scan_folder,
            folder::read_folder_texts,
            ai::ai_connect,
            ai::ai_ask,
            ai::ai_chat,
            ai::ai_cancel,
            ai::ai_forget,
            ai::ai_saved,
            ai::ai_restore,
            ai::ai_delete_key,
        ])
        .run(tauri::generate_context!())
        .expect("TerDesk başlatılamadı");
}
