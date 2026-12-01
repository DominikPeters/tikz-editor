//! TeX font files (metrics, virtual fonts, Type 1 outlines, encodings, map
//! files) read from the local TeX installation for the renderer's
//! `TexFontFileSource`.
//!
//! The webview asks for bare file names, as kpsewhich takes them
//! (`ptmr8t.tfm`, `utmr8a.pfb`, `pdftex.map`); each is resolved through
//! kpsewhich and only the path kpsewhich returned is read. A missing `.tfm`
//! is then built the way TeX builds it (`kpsewhich -mktex=tfm`), which is how
//! fonts that ship only as METAFONT sources (the T2A LH fonts) appear.
//!
//! Resolutions are cached on disk so later sessions do not spawn kpsewhich
//! (slow, especially on Windows): a found file is reused while its size and
//! mtime are unchanged; a missing one is remembered for a day, until the TeX
//! file database (ls-R) changes, or until the installation changes. File bytes
//! are not cached: they are local files already, and reading one costs less
//! than checking a cached copy against it.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::ffi::OsString;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// More than one render needs; bounds the work one call can ask for.
pub const MAX_NAMES_PER_CALL: usize = 256;
const MAX_NAME_LENGTH: usize = 128;
/// pdftex.map is about 5 MB; nothing a font needs comes near this.
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
const ALLOWED_EXTENSIONS: [&str; 6] = ["tfm", "vf", "pfb", "pfa", "enc", "map"];
const NEGATIVE_TTL_MS: u64 = 24 * 60 * 60 * 1000;
const CACHE_FILE_NAME: &str = "tex-font-files.json";
const CACHE_VERSION: u32 = 1;
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(60);
/// mktextfm runs METAFONT (about a second per LH font); MiKTeX may also
/// download the package holding the sources first.
const MKTEX_TIMEOUT: Duration = Duration::from_secs(300);
/// The frame length that marks a file as not found.
const MISSING_FRAME: u32 = u32::MAX;

/// A bare TeX file name with one of the font file extensions: no directory
/// part, no drive, no `..`, no option-like leading `-`, ASCII only.
pub fn is_valid_name(name: &str) -> bool {
    if name.is_empty()
        || name.len() > MAX_NAME_LENGTH
        || name.starts_with('-')
        || name.starts_with('.')
    {
        return false;
    }
    if name.contains("..") {
        return false;
    }
    if !name
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_' | b'+'))
    {
        return false;
    }
    let Some((stem, extension)) = name.rsplit_once('.') else {
        return false;
    };
    if stem.is_empty()
        || !ALLOWED_EXTENSIONS
            .iter()
            .any(|allowed| extension.eq_ignore_ascii_case(allowed))
    {
        return false;
    }
    // Windows resolves `nul.tfm` in any folder to the NUL device.
    let device = stem.split('.').next().unwrap_or(stem).to_ascii_uppercase();
    let reserved = matches!(
        device.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ((device.starts_with("COM") || device.starts_with("LPT"))
        && device.len() == 4
        && device.as_bytes()[3].is_ascii_digit());
    !reserved
}

fn is_tfm(name: &str) -> bool {
    name.rsplit_once('.')
        .is_some_and(|(_, extension)| extension.eq_ignore_ascii_case("tfm"))
}

/// Whether `path` names the file `name` (kpsewhich keeps the name it was
/// given; TeX on Windows and macOS matches names without regard to case).
fn path_names(path: &Path, name: &str) -> bool {
    path.file_name()
        .and_then(|file_name| file_name.to_str())
        .is_some_and(|file_name| file_name.eq_ignore_ascii_case(name))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStamp {
    pub size: u64,
    pub mtime_ns: u64,
}

impl FileStamp {
    /// The stamp of a regular file, following symbolic links (TeX Live's
    /// pdftex.map is a link to the map updmap chose).
    pub fn of(path: &Path) -> Option<FileStamp> {
        let metadata = fs::metadata(path).ok()?;
        if !metadata.is_file() {
            return None;
        }
        let mtime_ns = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_nanos() as u64)
            .unwrap_or(0);
        Some(FileStamp {
            size: metadata.len(),
            mtime_ns,
        })
    }
}

/// Which TeX installation answered: the kpsewhich executable (symbolic links
/// resolved, so `/Library/TeX/texbin` names the TeX Live year) and its stamp,
/// which a new release or an update of the binaries changes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Installation {
    pub kpsewhich: String,
    pub stamp: FileStamp,
}

impl Installation {
    pub fn of(kpsewhich: &Path) -> Option<Installation> {
        let resolved = fs::canonicalize(kpsewhich).unwrap_or_else(|_| kpsewhich.to_path_buf());
        Some(Installation {
            kpsewhich: resolved.to_string_lossy().to_string(),
            stamp: FileStamp::of(&resolved)?,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseFile {
    pub path: String,
    pub stamp: Option<FileStamp>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Entry {
    #[serde(rename_all = "camelCase")]
    Found { path: String, stamp: FileStamp },
    #[serde(rename_all = "camelCase")]
    Missing { checked_at_ms: u64 },
}

/// The on-disk cache: `<app cache dir>/tex-font-files.json`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cache {
    pub version: u32,
    pub installation: Option<Installation>,
    /// The installation's file name databases (TeX Live's ls-R files); None
    /// until asked. Installing a package or running mktexlsr changes them.
    pub databases: Option<Vec<DatabaseFile>>,
    pub files: BTreeMap<String, Entry>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Cached {
    Found(PathBuf),
    Missing,
    Unknown,
}

impl Cache {
    fn load(path: &Path) -> Cache {
        fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Cache>(&bytes).ok())
            .filter(|cache| cache.version == CACHE_VERSION)
            .unwrap_or_default()
    }

    fn save(&self, path: &Path) -> std::io::Result<()> {
        let directory = path.parent().unwrap_or(Path::new("."));
        fs::create_dir_all(directory)?;
        let mut temp = tempfile::NamedTempFile::new_in(directory)?;
        serde_json::to_writer(&mut temp, self).map_err(std::io::Error::other)?;
        temp.persist(path).map_err(|error| error.error)?;
        Ok(())
    }

    /// Make the cache describe `installation`: a different installation
    /// starts over; a changed file database forgets the files found missing.
    /// Returns whether anything changed.
    pub fn adopt(
        &mut self,
        installation: &Installation,
        databases: impl Fn(&str) -> Option<FileStamp>,
    ) -> bool {
        if self.version != CACHE_VERSION || self.installation.as_ref() != Some(installation) {
            *self = Cache {
                version: CACHE_VERSION,
                installation: Some(installation.clone()),
                databases: None,
                files: BTreeMap::new(),
            };
            return true;
        }
        let Some(known) = self.databases.as_mut() else {
            return false;
        };
        let mut changed = false;
        for database in known.iter_mut() {
            let stamp = databases(&database.path);
            if stamp != database.stamp {
                database.stamp = stamp;
                changed = true;
            }
        }
        if changed {
            self.files
                .retain(|_, entry| matches!(entry, Entry::Found { .. }));
        }
        changed
    }

    /// What the cache knows about `name` now: a found file only while its
    /// stamp is unchanged, a missing one only for a day.
    pub fn lookup(
        &self,
        name: &str,
        now_ms: u64,
        stamp_of: impl Fn(&Path) -> Option<FileStamp>,
    ) -> Cached {
        match self.files.get(name) {
            Some(Entry::Found { path, stamp }) => {
                let path = PathBuf::from(path);
                if path_names(&path, name) && stamp_of(&path) == Some(*stamp) {
                    Cached::Found(path)
                } else {
                    Cached::Unknown
                }
            }
            Some(Entry::Missing { checked_at_ms })
                if *checked_at_ms <= now_ms && now_ms - checked_at_ms < NEGATIVE_TTL_MS =>
            {
                Cached::Missing
            }
            _ => Cached::Unknown,
        }
    }
}

/// How kpsewhich runs: where (mktextfm leaves `missfont.log` in the working
/// folder) and with which extra environment (tests point TEXMFVAR elsewhere).
pub struct Kpsewhich {
    pub executable: PathBuf,
    pub working_dir: PathBuf,
    pub env: Vec<(OsString, OsString)>,
}

/// The output of a finished kpsewhich run; None when it could not start or
/// was stopped for running too long (its answers are then unknown).
fn run(kpsewhich: &Kpsewhich, args: &[&str], names: &[&str], timeout: Duration) -> Option<String> {
    let mut command = Command::new(&kpsewhich.executable);
    command
        .args(args)
        .args(names)
        .current_dir(&kpsewhich.working_dir)
        .envs(kpsewhich.env.iter().map(|(key, value)| (key, value)))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        // mktextfm and METAFONT report their progress here; nobody reads it.
        .stderr(Stdio::null());
    hide_console(&mut command);
    let mut child = command.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        bytes
    });
    let deadline = Instant::now() + timeout;
    let finished = loop {
        match child.try_wait() {
            Ok(Some(_)) => break true,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };
    let bytes = reader.join().ok()?;
    // kpsewhich exits with 1 when any name was not found; the found ones
    // are still printed.
    finished.then(|| String::from_utf8_lossy(&bytes).into_owned())
}

/// A console program started from a GUI app on Windows opens a console
/// window unless told not to.
pub fn hide_console(command: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = command;
}

/// Pairs kpsewhich's output lines with the names asked for: it prints one
/// path per found file, in the order of its arguments, and nothing for the
/// others.
pub fn match_output(names: &[&str], output: &str) -> Vec<Option<PathBuf>> {
    let mut found = vec![None; names.len()];
    let mut next = 0;
    for line in output
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
    {
        let path = PathBuf::from(line);
        if let Some(offset) = names[next..]
            .iter()
            .position(|name| path_names(&path, name))
        {
            found[next + offset] = Some(path);
            next += offset + 1;
        }
    }
    found
}

/// What one lookup learned about a name.
#[derive(Debug, PartialEq, Eq)]
enum Resolution {
    Found(PathBuf),
    Missing,
    /// kpsewhich did not finish; nothing is remembered.
    Unknown,
}

/// One batch lookup of `names`. Missing metric files are then made, as TeX
/// makes them, in a second run for just those.
fn resolve(kpsewhich: &Kpsewhich, names: &[&str]) -> Vec<Resolution> {
    if names.is_empty() {
        return Vec::new();
    }
    let Some(output) = run(kpsewhich, &[], names, LOOKUP_TIMEOUT) else {
        return names.iter().map(|_| Resolution::Unknown).collect();
    };
    let mut resolved: Vec<Resolution> = match_output(names, &output)
        .into_iter()
        .map(|path| path.map_or(Resolution::Missing, Resolution::Found))
        .collect();
    let make: Vec<usize> = (0..names.len())
        .filter(|&index| resolved[index] == Resolution::Missing && is_tfm(names[index]))
        .collect();
    if make.is_empty() {
        return resolved;
    }
    let make_names: Vec<&str> = make.iter().map(|&index| names[index]).collect();
    // TeX Live runs mktextfm; MiKTeX's kpsewhich treats any -mktex as "must
    // exist", which lets its file search create the TFM with makeTFM.
    let made = run(kpsewhich, &["-mktex=tfm"], &make_names, MKTEX_TIMEOUT)
        .map(|output| match_output(&make_names, &output));
    for (position, index) in make.into_iter().enumerate() {
        resolved[index] = match &made {
            Some(paths) => paths[position]
                .clone()
                .map_or(Resolution::Missing, Resolution::Found),
            None => Resolution::Unknown,
        };
    }
    resolved
}

/// The file name databases kpsewhich searches (TeX Live's ls-R files). MiKTeX
/// keeps its own and reports none; its missing files then expire by age only.
fn databases(kpsewhich: &Kpsewhich) -> Vec<DatabaseFile> {
    run(kpsewhich, &["-all"], &["ls-R"], LOOKUP_TIMEOUT)
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|line| DatabaseFile {
            path: line.to_string(),
            stamp: FileStamp::of(Path::new(line)),
        })
        .collect()
}

fn read_limited(path: &Path) -> Option<Vec<u8>> {
    let file = fs::File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= MAX_FILE_BYTES).then_some(bytes)
}

/// The resolver's state for this process: the cache, loaded once per
/// session (when the file databases are checked) and saved after changes.
pub struct TexFontFiles {
    cache_path: PathBuf,
    cache: Option<Cache>,
}

impl TexFontFiles {
    pub fn new(cache_path: PathBuf) -> TexFontFiles {
        TexFontFiles {
            cache_path,
            cache: None,
        }
    }

    /// The bytes of each named file, in order; None for names that are not
    /// valid, not found, or not readable.
    pub fn read(
        &mut self,
        kpsewhich: Option<&Kpsewhich>,
        names: &[String],
    ) -> Vec<Option<Vec<u8>>> {
        let mut results: Vec<Option<Vec<u8>>> = vec![None; names.len()];
        let Some(kpsewhich) = kpsewhich else {
            return results;
        };
        let Some(installation) = Installation::of(&kpsewhich.executable) else {
            return results;
        };
        let mut dirty = false;
        if self
            .cache
            .as_ref()
            .and_then(|cache| cache.installation.as_ref())
            != Some(&installation)
        {
            let mut cache = Cache::load(&self.cache_path);
            dirty |= cache.adopt(&installation, |path| FileStamp::of(Path::new(path)));
            if cache.databases.is_none() {
                cache.databases = Some(databases(kpsewhich));
                dirty = true;
            }
            self.cache = Some(cache);
        }
        let Some(cache) = self.cache.as_mut() else {
            return results;
        };

        let now = now_ms();
        let mut seen = HashSet::new();
        let mut paths: Vec<Option<PathBuf>> = vec![None; names.len()];
        let mut unresolved: Vec<&str> = Vec::new();
        for (index, name) in names.iter().enumerate() {
            if !is_valid_name(name) {
                continue;
            }
            match cache.lookup(name, now, FileStamp::of) {
                Cached::Found(path) => paths[index] = Some(path),
                Cached::Missing => {}
                Cached::Unknown => {
                    if seen.insert(name.as_str()) {
                        unresolved.push(name.as_str());
                    }
                }
            }
        }

        let now = now_ms();
        for (name, resolution) in unresolved.iter().zip(resolve(kpsewhich, &unresolved)) {
            let entry = match resolution {
                Resolution::Unknown => continue,
                Resolution::Missing => Entry::Missing { checked_at_ms: now },
                // Only the file kpsewhich named, and only under the name asked for.
                Resolution::Found(path) => {
                    match FileStamp::of(&path).filter(|_| path_names(&path, name)) {
                        Some(stamp) if stamp.size <= MAX_FILE_BYTES => Entry::Found {
                            path: path.to_string_lossy().to_string(),
                            stamp,
                        },
                        _ => Entry::Missing { checked_at_ms: now },
                    }
                }
            };
            cache.files.insert((*name).to_string(), entry);
            dirty = true;
        }
        for (index, name) in names.iter().enumerate() {
            if paths[index].is_none() && unresolved.contains(&name.as_str()) {
                if let Some(Entry::Found { path, .. }) = cache.files.get(name.as_str()) {
                    paths[index] = Some(PathBuf::from(path));
                }
            }
        }

        if dirty {
            if let Err(error) = cache.save(&self.cache_path) {
                log::warn!("Could not save the TeX font file cache: {error}");
            }
        }
        for (index, path) in paths.into_iter().enumerate() {
            results[index] = path.and_then(|path| read_limited(&path));
        }
        results
    }
}

/// `names`' files framed for the webview: per name, a little-endian u32
/// length (u32::MAX when not found) and then that many bytes.
pub fn encode_frames(files: &[Option<Vec<u8>>]) -> Vec<u8> {
    let total: usize = files
        .iter()
        .map(|file| 4 + file.as_ref().map_or(0, Vec::len))
        .sum();
    let mut out = Vec::with_capacity(total);
    for file in files {
        match file {
            Some(bytes) => {
                out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
                out.extend_from_slice(bytes);
            }
            None => out.extend_from_slice(&MISSING_FRAME.to_le_bytes()),
        }
    }
    out
}

/// Where kpsewhich lives when it is not on PATH: TeX Live and MacTeX
/// (`/Library/TeX/texbin`) are covered by the shared executable search;
/// Windows installers add their folders to PATH, but an app started before
/// that change, or with a trimmed PATH, still finds them here.
pub fn fallback_dirs() -> Vec<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let mut dirs = Vec::new();
        let mut miktex_roots = Vec::new();
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            miktex_roots.push(PathBuf::from(local).join("Programs").join("MiKTeX"));
        }
        for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(program_files) = std::env::var_os(variable) {
                miktex_roots.push(PathBuf::from(program_files).join("MiKTeX"));
            }
        }
        for root in miktex_roots {
            dirs.push(root.join("miktex").join("bin").join("x64"));
            dirs.push(root.join("miktex").join("bin"));
        }
        // TeX Live: C:\texlive\<year>\bin\windows (win32 or win64 before 2023), newest first.
        let drive = std::env::var_os("SystemDrive").unwrap_or_else(|| OsString::from("C:"));
        let texlive = PathBuf::from(format!("{}\\", drive.to_string_lossy())).join("texlive");
        let mut years: Vec<PathBuf> = fs::read_dir(&texlive)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|entry| entry.path())
                    .filter(|path| {
                        path.file_name()
                            .and_then(|name| name.to_str())
                            .is_some_and(|name| {
                                name.len() == 4 && name.bytes().all(|byte| byte.is_ascii_digit())
                            })
                    })
                    .collect()
            })
            .unwrap_or_default();
        years.sort();
        for year in years.into_iter().rev() {
            for platform in ["windows", "win64", "win32"] {
                dirs.push(year.join("bin").join(platform));
            }
        }
        dirs
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

fn find_kpsewhich() -> Option<PathBuf> {
    crate::find_executable_base("kpsewhich").or_else(|| {
        fallback_dirs().into_iter().find_map(|dir| {
            let candidate = dir.join(if cfg!(target_os = "windows") {
                "kpsewhich.exe"
            } else {
                "kpsewhich"
            });
            candidate.is_file().then_some(candidate)
        })
    })
}

/// A `kpsewhich` command for one-off lookups elsewhere in the app, with no
/// console window on Windows.
pub fn kpsewhich_command() -> Option<Command> {
    let mut command = Command::new(find_kpsewhich()?);
    hide_console(&mut command);
    Some(command)
}

/// One resolver per process; batches run one at a time, so two windows asking
/// for the same missing metric file do not build it twice.
static STATE: Mutex<Option<TexFontFiles>> = Mutex::new(None);

/// The bytes of TeX font files named as kpsewhich takes them (`ptmr8t.tfm`,
/// `utmr8a.pfb`, `8r.enc`, `pdftex.map`), framed as `encode_frames` writes
/// them. Names that are not bare font file names are answered as not found.
#[tauri::command]
pub async fn desktop_read_tex_font_files(
    app: tauri::AppHandle,
    names: Vec<String>,
) -> Result<tauri::ipc::Response, String> {
    use tauri::Manager;
    if names.len() > MAX_NAMES_PER_CALL {
        return Err(format!(
            "At most {MAX_NAMES_PER_CALL} TeX font files per request."
        ));
    }
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?;
    let files = tauri::async_runtime::spawn_blocking(move || {
        let working_dir = cache_dir.join("tex-font-files");
        let _ = fs::create_dir_all(&working_dir);
        let kpsewhich = find_kpsewhich().map(|executable| Kpsewhich {
            executable,
            working_dir,
            env: Vec::new(),
        });
        let mut state = STATE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        state
            .get_or_insert_with(|| TexFontFiles::new(cache_dir.join(CACHE_FILE_NAME)))
            .read(kpsewhich.as_ref(), &names)
    })
    .await
    .map_err(|error| error.to_string())?;
    Ok(tauri::ipc::Response::new(encode_frames(&files)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_bare_font_file_names_only() {
        for name in [
            "ptmr8t.tfm",
            "ptmr8t.vf",
            "utmr8a.pfb",
            "cmr10.pfa",
            "8r.enc",
            "pdftex.map",
            "lass1440.tfm",
            "ec-lmr10.tfm",
            "cm-super-t1.enc",
            "ntx-Regular-tlf-t1.tfm",
            "LibertineMathMI.pfb",
            "PTMR8T.TFM",
            "texnansx.enc",
            "a_b+c.vf",
        ] {
            assert!(is_valid_name(name), "{name} should be accepted");
        }
        for name in [
            "",
            "tfm",
            ".tfm",
            "../ptmr8t.tfm",
            "fonts/ptmr8t.tfm",
            "fonts\\ptmr8t.tfm",
            "C:ptmr8t.tfm",
            "c:\\x.tfm",
            "/etc/passwd",
            "ptmr8t..tfm",
            "-mktex=tfm",
            "--help.tfm",
            "ptmr8t.tex",
            "ptmr8t.sty",
            "texmf.cnf",
            "ptmr8t",
            "ptmr8t.tfm ",
            "ptmr 8t.tfm",
            "ptmr8t.tfm\0",
            "pt\u{e9}.tfm",
            "ls-R",
            "nul.tfm",
            "CON.map",
            "com1.enc",
            "lpt9.pfb",
            "aux.vf",
            "nul.x.tfm",
            "~/x.tfm",
            "$HOME.tfm",
            "%TEMP%.tfm",
            "x.tfm:stream",
        ] {
            assert!(!is_valid_name(name), "{name:?} should be rejected");
        }
        assert!(is_valid_name(&format!(
            "{}.tfm",
            "a".repeat(MAX_NAME_LENGTH - 4)
        )));
        assert!(!is_valid_name(&format!(
            "{}.tfm",
            "a".repeat(MAX_NAME_LENGTH)
        )));
        assert!(
            is_valid_name("com.tfm") && is_valid_name("console.map") && is_valid_name("com10.tfm")
        );
    }

    #[test]
    fn pairs_output_lines_with_the_names_found() {
        let names = ["ptmr8t.tfm", "nosuch.vf", "utmr8a.pfb", "pdftex.map"];
        let output = "/tex/fonts/tfm/ptmr8t.tfm\r\nc:/texlive/2025/texmf-dist/fonts/type1/urw/UTMR8A.PFB\n\n/var/pdftex.map\n";
        assert_eq!(
            match_output(&names, output),
            vec![
                Some(PathBuf::from("/tex/fonts/tfm/ptmr8t.tfm")),
                None,
                Some(PathBuf::from(
                    "c:/texlive/2025/texmf-dist/fonts/type1/urw/UTMR8A.PFB"
                )),
                Some(PathBuf::from("/var/pdftex.map")),
            ]
        );
        // A stray line (a warning on stdout) matches nothing.
        assert_eq!(
            match_output(&["a.tfm"], "kpsewhich: warning\n/x/b.tfm\n"),
            vec![None]
        );
    }

    #[test]
    fn frames_files_with_lengths_and_marks_missing_ones() {
        assert_eq!(
            encode_frames(&[Some(vec![1, 2, 3]), None, Some(Vec::new())]),
            vec![3, 0, 0, 0, 1, 2, 3, 255, 255, 255, 255, 0, 0, 0, 0]
        );
    }

    fn installation(name: &str) -> Installation {
        Installation {
            kpsewhich: name.to_string(),
            stamp: FileStamp {
                size: 10,
                mtime_ns: 20,
            },
        }
    }

    fn found(path: &str, size: u64) -> Entry {
        Entry::Found {
            path: path.to_string(),
            stamp: FileStamp { size, mtime_ns: 5 },
        }
    }

    #[test]
    fn found_files_stay_cached_while_their_size_and_mtime_hold() {
        let mut cache = Cache::default();
        cache.adopt(&installation("/tl/kpsewhich"), |_| None);
        cache
            .files
            .insert("ptmr8t.tfm".into(), found("/tl/ptmr8t.tfm", 100));
        let same = |_: &Path| {
            Some(FileStamp {
                size: 100,
                mtime_ns: 5,
            })
        };
        assert_eq!(
            cache.lookup("ptmr8t.tfm", 0, same),
            Cached::Found(PathBuf::from("/tl/ptmr8t.tfm"))
        );
        let touched = |_: &Path| {
            Some(FileStamp {
                size: 100,
                mtime_ns: 6,
            })
        };
        assert_eq!(cache.lookup("ptmr8t.tfm", 0, touched), Cached::Unknown);
        let resized = |_: &Path| {
            Some(FileStamp {
                size: 101,
                mtime_ns: 5,
            })
        };
        assert_eq!(cache.lookup("ptmr8t.tfm", 0, resized), Cached::Unknown);
        assert_eq!(cache.lookup("ptmr8t.tfm", 0, |_| None), Cached::Unknown);
        // An entry under another name never hands out that file.
        cache
            .files
            .insert("other.tfm".into(), found("/tl/ptmr8t.tfm", 100));
        assert_eq!(cache.lookup("other.tfm", 0, same), Cached::Unknown);
        assert_eq!(cache.lookup("unknown.tfm", 0, same), Cached::Unknown);
    }

    #[test]
    fn a_cached_file_is_resolved_again_once_it_changes_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ptmr8t.tfm");
        fs::write(&path, [0u8; 8]).unwrap();
        let mut cache = Cache::default();
        cache.adopt(&installation("/tl/kpsewhich"), |_| None);
        let stamp = FileStamp::of(&path).unwrap();
        cache.files.insert(
            "ptmr8t.tfm".into(),
            Entry::Found {
                path: path.to_string_lossy().into(),
                stamp,
            },
        );
        assert_eq!(
            cache.lookup("ptmr8t.tfm", 0, FileStamp::of),
            Cached::Found(path.clone())
        );
        fs::write(&path, [0u8; 12]).unwrap();
        assert_eq!(
            cache.lookup("ptmr8t.tfm", 0, FileStamp::of),
            Cached::Unknown
        );
        fs::remove_file(&path).unwrap();
        assert_eq!(
            cache.lookup("ptmr8t.tfm", 0, FileStamp::of),
            Cached::Unknown
        );
        // Folders are not files.
        assert_eq!(FileStamp::of(dir.path()), None);
    }

    #[test]
    fn missing_files_are_remembered_for_a_day_only() {
        let mut cache = Cache::default();
        cache.adopt(&installation("/tl/kpsewhich"), |_| None);
        cache.files.insert(
            "nosuch.vf".into(),
            Entry::Missing {
                checked_at_ms: 1_000,
            },
        );
        assert_eq!(cache.lookup("nosuch.vf", 1_000, |_| None), Cached::Missing);
        assert_eq!(
            cache.lookup("nosuch.vf", 1_000 + NEGATIVE_TTL_MS - 1, |_| None),
            Cached::Missing
        );
        assert_eq!(
            cache.lookup("nosuch.vf", 1_000 + NEGATIVE_TTL_MS, |_| None),
            Cached::Unknown
        );
        // A clock set back does not stretch the day.
        assert_eq!(cache.lookup("nosuch.vf", 999, |_| None), Cached::Unknown);
    }

    #[test]
    fn another_installation_starts_over_and_a_changed_database_forgets_missing_files() {
        let mut cache = Cache::default();
        assert!(cache.adopt(&installation("/tl/2025/kpsewhich"), |_| None));
        let database = |path: &str| {
            (path == "/tl/ls-R").then_some(FileStamp {
                size: 1,
                mtime_ns: 1,
            })
        };
        cache.databases = Some(vec![DatabaseFile {
            path: "/tl/ls-R".into(),
            stamp: database("/tl/ls-R"),
        }]);
        cache
            .files
            .insert("ptmr8t.tfm".into(), found("/tl/ptmr8t.tfm", 100));
        cache
            .files
            .insert("nosuch.vf".into(), Entry::Missing { checked_at_ms: 1 });

        assert!(!cache.adopt(&installation("/tl/2025/kpsewhich"), database));
        assert_eq!(cache.files.len(), 2);

        let updated = |_: &str| {
            Some(FileStamp {
                size: 2,
                mtime_ns: 2,
            })
        };
        assert!(cache.adopt(&installation("/tl/2025/kpsewhich"), updated));
        assert_eq!(cache.files.keys().collect::<Vec<_>>(), vec!["ptmr8t.tfm"]);
        assert_eq!(cache.databases.as_ref().unwrap()[0].stamp, updated(""));

        let mut binaries = installation("/tl/2025/kpsewhich");
        binaries.stamp.mtime_ns += 1;
        assert!(cache.adopt(&binaries, updated));
        assert!(cache.files.is_empty() && cache.databases.is_none());
        assert!(cache.adopt(&installation("/tl/2026/kpsewhich"), updated));
    }

    #[test]
    fn the_cache_round_trips_through_its_file_and_ignores_other_versions() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join(CACHE_FILE_NAME);
        let mut cache = Cache::default();
        cache.adopt(&installation("/tl/kpsewhich"), |_| None);
        cache.databases = Some(Vec::new());
        cache
            .files
            .insert("ptmr8t.tfm".into(), found("/tl/ptmr8t.tfm", 100));
        cache
            .files
            .insert("nosuch.vf".into(), Entry::Missing { checked_at_ms: 7 });
        cache.save(&path).unwrap();
        assert_eq!(Cache::load(&path), cache);
        let text = fs::read_to_string(&path).unwrap();
        assert!(
            text.contains("\"status\":\"found\"") && text.contains("\"checkedAtMs\":7"),
            "{text}"
        );
        fs::write(&path, text.replace("\"version\":1", "\"version\":99")).unwrap();
        assert_eq!(Cache::load(&path), Cache::default());
        fs::write(&path, "not json").unwrap();
        assert_eq!(Cache::load(&path), Cache::default());
    }

    /// The real lookup against the TeX installation on this machine
    /// (TEX_FONT_FILE_TESTS=1). Metric files are made in a fresh TEXMFVAR,
    /// so the LH font is built by METAFONT on every run.
    #[test]
    fn reads_font_files_from_the_installed_tex() {
        if std::env::var("TEX_FONT_FILE_TESTS").as_deref() != Ok("1") {
            return;
        }
        let executable = which_kpsewhich().expect("kpsewhich on PATH");
        let var = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let kpsewhich = Kpsewhich {
            executable,
            working_dir: work.path().to_path_buf(),
            env: vec![("TEXMFVAR".into(), var.path().as_os_str().to_os_string())],
        };
        let cache_dir = tempfile::tempdir().unwrap();
        let cache_path = cache_dir.path().join(CACHE_FILE_NAME);
        let mut files = TexFontFiles::new(cache_path.clone());
        let names: Vec<String> = [
            "ptmr8t.tfm",
            "ptmr8t.vf",
            "utmr8a.pfb",
            "8r.enc",
            "pdftex.map",
            "lass1440.tfm",
            "nosuch42.vf",
            "nosuch42.tfm",
            "../ptmr8t.tfm",
            "ptmr8t.tfm",
        ]
        .iter()
        .map(|name| name.to_string())
        .collect();

        let started = Instant::now();
        let first = files.read(Some(&kpsewhich), &names);
        let first_time = started.elapsed();
        let tfm = first[0].as_ref().expect("ptmr8t.tfm");
        // A TFM header: lf (file length in words) first.
        assert_eq!(u16::from_be_bytes([tfm[0], tfm[1]]) as usize * 4, tfm.len());
        assert_eq!(
            first[1].as_ref().expect("ptmr8t.vf")[0],
            247,
            "a VF starts with pre"
        );
        assert_eq!(
            first[2].as_ref().expect("utmr8a.pfb")[0],
            0x80,
            "a PFB starts with a segment marker"
        );
        assert!(String::from_utf8_lossy(first[3].as_ref().expect("8r.enc"))
            .contains("/TeXBase1Encoding"));
        assert!(String::from_utf8_lossy(first[4].as_ref().expect("pdftex.map")).contains("ptmr8r"));
        let lh = first[5].as_ref().expect("lass1440.tfm, made by mktextfm");
        assert_eq!(u16::from_be_bytes([lh[0], lh[1]]) as usize * 4, lh.len());
        assert!(
            walk(var.path())
                .iter()
                .any(|path| path.ends_with("lass1440.tfm")),
            "built into TEXMFVAR"
        );
        assert_eq!(first[6], None);
        assert_eq!(first[7], None);
        assert_eq!(first[8], None);
        assert_eq!(first[9].as_ref(), Some(tfm));

        let cache = Cache::load(&cache_path);
        assert!(matches!(
            cache.files.get("ptmr8t.tfm"),
            Some(Entry::Found { .. })
        ));
        assert!(matches!(
            cache.files.get("nosuch42.vf"),
            Some(Entry::Missing { .. })
        ));
        assert!(!cache.files.contains_key("../ptmr8t.tfm"));

        // A later session answers from the cache without running kpsewhich:
        // one that cannot start (its working folder is gone) changes nothing.
        let mut later = TexFontFiles::new(cache_path.clone());
        let unstartable = Kpsewhich {
            executable: kpsewhich.executable.clone(),
            working_dir: work.path().join("gone"),
            env: Vec::new(),
        };
        let started = Instant::now();
        let again = later.read(Some(&unstartable), &names);
        let cached_time = started.elapsed();
        assert_eq!(again, first);
        eprintln!("first read {first_time:?}, cached read {cached_time:?}");
        assert!(work
            .path()
            .read_dir()
            .unwrap()
            .all(|entry| entry.unwrap().file_name() == "missfont.log"));
    }

    fn which_kpsewhich() -> Option<PathBuf> {
        std::env::split_paths(&std::env::var_os("PATH")?)
            .map(|dir| dir.join("kpsewhich"))
            .find(|path| path.is_file())
    }

    fn walk(dir: &Path) -> Vec<PathBuf> {
        let mut out = Vec::new();
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.is_dir() {
                out.extend(walk(&path));
            } else {
                out.push(path);
            }
        }
        out
    }
}
