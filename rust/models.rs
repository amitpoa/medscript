use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf, process::Command};
pub const FILES: &[(&str, &str)] = &[
    ("tinylid.bin.gz", "3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79"),
    (
        "bn.tzf.gz",
        "acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791",
    ),
    (
        "en-ru-uk.tzf.gz",
        "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
    ),
    (
        "silero_vad.onnx.gz",
        "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
    ),
    (
        "tinyasr.wasm",
        "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7",
    ),
];
pub fn dir() -> PathBuf {
    std::env::var_os("MODEL_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(if std::path::Path::new("public").is_dir() {
                "public/models"
            } else {
                "../public/models"
            })
        })
}
pub fn install() -> Result<(), Box<dyn std::error::Error>> {
    let dir = dir();
    fs::create_dir_all(&dir)?;
    for &(file, expected) in FILES {
        let dest = dir.join(file);
        let valid = |bytes: &[u8]| format!("{:x}", Sha256::digest(bytes)) == expected;
        if fs::read(&dest).is_ok_and(|bytes| valid(&bytes)) {
            continue;
        }
        let folder = if file.ends_with("wasm") {
            "web"
        } else {
            "models"
        };
        println!("Downloading {file}");
        let output = Command::new("curl")
            .args([
                "-q",
                "-fsSL",
                "--proto",
                "=https",
                "--max-time",
                "180",
                "--retry",
                "2",
            ])
            .arg(format!(
                "https://dkaraush.github.io/tinyasr/{folder}/{file}"
            ))
            .output()?;
        if !output.status.success() || !valid(&output.stdout) {
            return Err(format!(
                "Could not verify {file}. Check connectivity and upstream version."
            )
            .into());
        }
        let temp = dest.with_extension(format!("{}.tmp", std::process::id()));
        fs::write(&temp, output.stdout)?;
        fs::rename(temp, dest)?;
    }
    println!("Verified {} TinyASR assets", FILES.len());
    Ok(())
}
