use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use tauri_utils::resources::ResourcePaths;

const PAYLOAD_CANARIES: &[&str] = &["app/server.js", "app/.next/static", "app/db/custom.db"];

fn main() {
    let manifest_dir = PathBuf::from(
        env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR is always set by cargo"),
    );
    if let Err(e) = env::set_current_dir(&manifest_dir) {
        panic!(
            "failed to set the working directory to the crate root {}: {e}",
            manifest_dir.display()
        );
    }

    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os == "android" || target_os == "ios" {
        eprintln!(
            "[build.rs] mobile target ({target_os}) — the desktop payload guards are skipped; the \
             Android build ships the static pairing UI (build.frontendDist), not the Node sidecar \
             payload (bundle.resources/externalBin are stripped for the mobile build by \
             src-tauri/tauri.android.conf.json)"
        );
        tauri_build::build();
        return;
    }

    eprintln!(
        "[build.rs] crate root (CARGO_MANIFEST_DIR, also the cwd for the resource glob): {}",
        manifest_dir.display()
    );
    for rel in PAYLOAD_CANARIES {
        let p = manifest_dir.join(rel);
        eprintln!(
            "[build.rs]   payload canary {} — {}",
            p.display(),
            if p.exists() { "present" } else { "MISSING" }
        );
    }

    for rel in PAYLOAD_CANARIES {
        let p = manifest_dir.join(rel);
        if !p.exists() {
            panic!(
                "assembled frontend payload missing: {} — run `node scripts/assemble-desktop.mjs` \
                 (or the assemble step in .github/workflows/build-windows.yml) before `tauri build`; \
                 tauri.conf.json bundles the payload via the relative glob app/**/*, resolved against \
                 this crate directory {}",
                p.display(),
                manifest_dir.display()
            );
        }
    }

    validate_resources_glob(&manifest_dir);

    println!("cargo:rerun-if-changed=app");

    tauri_build::build()
}

fn validate_resources_glob(manifest_dir: &Path) {
    let config = read_effective_config(manifest_dir);

    let Some(bundle) = config.get("bundle") else {
        return;
    };
    let Some(resources) = bundle.get("resources") else {
        return;
    };

    let patterns: Vec<String> = match resources {
        serde_json::Value::Array(items) => {
            let mut out = Vec::new();
            for item in items {
                match item.as_str() {
                    Some(s) => out.push(s.to_string()),
                    None => panic!(
                        "bundle.resources list entries must be plain strings in this project \
                         (found {item}); the object/map form flattens every globbed file into one \
                         directory — tree structure lost, name collisions (V1.1.20 Windows CI fix \
                         notes in scripts/assemble-desktop.mjs)"
                    ),
                }
            }
            out
        }
        serde_json::Value::Object(_) => panic!(
            "tauri.conf.json bundle.resources must be the LIST form [\"app/**/*\"], not a map: \
             the map form {{\"app/**\": \"app/\"}} flattens every globbed file into one directory \
             (tree structure lost, name collisions) — see the V1.1.20 Windows CI fix notes in \
             scripts/assemble-desktop.mjs"
        ),
        _ => return,
    };

    if patterns.is_empty() {
        return;
    }

    for pattern in &patterns {
        let normalized = pattern.replace('\\', "/");
        if normalized.rsplit('/').next().unwrap_or("") == "**" {
            let prefix = normalized
                .strip_suffix("/**")
                .unwrap_or_else(|| normalized.trim_end_matches('*').trim_end_matches('/'))
                .to_string();
            panic!(
                "bundle.resources pattern {pattern:?} ends in a bare `/**` — the glob crate \
                 treats a trailing `**` as matching DIRECTORIES ONLY, and tauri skips \
                 directories, so this pattern can never match a file: cargo would fail with \
                 `glob pattern {pattern} path not found or didn't match any files` even with \
                 the payload fully assembled (the V1.1.24 Windows CI failure). Use \
                 `{prefix}/**/*` (every file and directory at any depth) instead."
            );
        }
    }

    let mut file_count = 0usize;
    let mut first_error: Option<String> = None;
    for resource in ResourcePaths::new(&patterns, true).iter() {
        match resource {
            Ok(_) => file_count += 1,
            Err(e) => {
                if first_error.is_none() {
                    first_error = Some(e.to_string());
                }
            }
        }
    }
    if file_count == 0 {
        panic!(
            "bundle.resources patterns {patterns:?} matched 0 files under {} — the Tauri build \
             would fail with `glob pattern … path not found or didn't match any files`.{} Run \
             `node scripts/assemble-desktop.mjs` to (re)assemble the payload into src-tauri/app/.",
            manifest_dir.display(),
            first_error
                .map(|e| format!(" First error: {e}."))
                .unwrap_or_default(),
        );
    }
    eprintln!(
        "[build.rs] bundle.resources preflight OK: {file_count} file resources match {patterns:?} \
         under {} (tauri_build::build() may proceed)",
        manifest_dir.display()
    );
}

fn read_effective_config(manifest_dir: &Path) -> serde_json::Value {
    let file = fs::read_to_string(manifest_dir.join("tauri.conf.json"))
        .expect("tauri.conf.json is part of this crate");
    let mut config: serde_json::Value =
        serde_json::from_str(&file).expect("tauri.conf.json must be valid JSON");
    if let Ok(override_json) = env::var("TAURI_CONFIG") {
        if let Ok(serde_json::Value::Object(override_map)) =
            serde_json::from_str::<serde_json::Value>(&override_json)
        {
            if let Some(res) = override_map
                .get("bundle")
                .and_then(|b| b.get("resources"))
                .cloned()
            {
                if let Some(bundle) = config.get_mut("bundle").and_then(|b| b.as_object_mut()) {
                    bundle.insert("resources".to_string(), res);
                }
            }
        }
    }
    config
}
