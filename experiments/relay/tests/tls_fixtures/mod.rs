//! Test-only TLS certificates, generated per test process (the repository ignores *.pem and
//! *.key, so none are committed): a throwaway CA, two server leaves for `localhost` and
//! `127.0.0.1` (`a`, `b`) and a stray key matching neither. The CA key never touches disk.
use rcgen::{
    BasicConstraints, CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa, KeyPair,
    KeyUsagePurpose, SanType,
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
};

/// The directory holding `ca.pem`, `a.pem`/`a.key`, `b.pem`/`b.key` and `stray.key`.
pub fn directory() -> &'static Path {
    static DIRECTORY: OnceLock<PathBuf> = OnceLock::new();
    DIRECTORY
        .get_or_init(|| generate().unwrap_or_else(|error| panic!("test certificates: {error}")))
}

/// A path inside [`directory`].
pub fn fixture(name: &str) -> PathBuf {
    directory().join(name)
}

fn generate() -> Result<PathBuf, Box<dyn std::error::Error>> {
    let path =
        std::env::temp_dir().join(format!("breditor-relay-tls-fixtures-{}", std::process::id()));
    let _ = fs::remove_dir_all(&path);
    fs::create_dir_all(&path)?;
    let ca_key = KeyPair::generate()?;
    let mut ca = CertificateParams::new(Vec::<String>::new())?;
    ca.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    ca.distinguished_name.push(DnType::CommonName, "Breditor relay test CA");
    ca.key_usages = vec![KeyUsagePurpose::KeyCertSign];
    let ca = ca.self_signed(&ca_key)?;
    fs::write(path.join("ca.pem"), ca.pem())?;
    for leaf in ["a", "b"] {
        let key = KeyPair::generate()?;
        let mut params = CertificateParams::new(vec!["localhost".to_owned()])?;
        params.subject_alt_names.push(SanType::IpAddress("127.0.0.1".parse()?));
        params.distinguished_name.push(DnType::CommonName, format!("relay-{leaf}"));
        params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        let certificate = params.signed_by(&key, &ca, &ca_key)?;
        fs::write(path.join(format!("{leaf}.pem")), certificate.pem())?;
        write_key(&path.join(format!("{leaf}.key")), &key.serialize_pem())?;
    }
    write_key(&path.join("stray.key"), &KeyPair::generate()?.serialize_pem())?;
    Ok(path)
}

/// Private keys are written owner-only: the relay refuses world-readable key files.
fn write_key(path: &Path, pem: &str) -> std::io::Result<()> {
    fs::write(path, pem)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}
