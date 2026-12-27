// Varsayılan olarak hepsi kapalı: yalnızca buradaki komutlar `capabilities/main.json` ile açılır.
fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "load_profiles",
            "save_profiles",
            "ssh_defaults",
            "connect",
            "reconnect",
            "disconnect",
            "exec",
            "sudo_status",
            "sudo_unlock",
            "sudo_lock",
            "upload",
            "download",
            "cancel_transfer",
            "local_file_info",
            "pty_open",
            "pty_write",
            "pty_resize",
            "pty_close",
            "pty_ack",
            "upload_folder",
            "can_reach",
            "open_site",
            "scan_folder",
            "read_folder_texts",
            "ai_connect",
            "ai_ask",
            "ai_chat",
            "ai_cancel",
            "ai_forget",
        ]),
    ))
    .expect("tauri-build çalışmadı");
}
