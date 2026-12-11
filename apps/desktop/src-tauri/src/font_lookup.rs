//! OpenType/TrueType/TTC family-name lookup for fontspec declarations.
//!
//! When a document names a font by family (`\setsansfont{CMU Sans Serif}`,
//! `\setsansfont{PT Sans}`, `\setmainfont{Linux Libertine O}`) and its file
//! name does not match the family name (or lives inside a `.ttc` collection),
//! we scan the system font folders and TeX Live's OpenType/TrueType trees
//! once per session, reading only the SFNT header, `name`, and `OS/2` tables.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use crate::tex_font_files;

#[derive(Debug, Clone)]
pub struct IndexedFontFace {
    pub path: PathBuf,
    pub face_index: u32,
    pub family_norm: String,
    pub legacy_family_norm: String,
    pub full_name_norm: String,
    pub postscript_name_norm: String,
    pub weight: u16,
    pub bold: bool,
    pub italic: bool,
}

static SYSTEM_INDEX: OnceLock<Vec<IndexedFontFace>> = OnceLock::new();
static TEX_INDEX: OnceLock<Vec<IndexedFontFace>> = OnceLock::new();

pub fn find_by_family(
    system_dirs: &[PathBuf],
    family: &str,
    style: Option<&str>,
) -> Option<String> {
    let target = normalize_name(family);
    if target.is_empty() {
        return None;
    }
    let sys = SYSTEM_INDEX.get_or_init(|| index_directories(system_dirs, 4));
    if let Some(hit) = lookup_face(sys, &target, style) {
        return Some(format_face_path(hit));
    }
    let tex = TEX_INDEX.get_or_init(|| index_directories(&tex_opentype_dirs(), 6));
    lookup_face(tex, &target, style).map(format_face_path)
}

fn format_face_path(face: &IndexedFontFace) -> String {
    let path = face.path.to_string_lossy();
    if face.face_index > 0 {
        format!("{path}#{}", face.face_index)
    } else {
        path.into_owned()
    }
}

fn lookup_face<'a>(
    faces: &'a [IndexedFontFace],
    target: &str,
    style: Option<&str>,
) -> Option<&'a IndexedFontFace> {
    // An explicit fontspec face can name any weight or style by full or PostScript name.
    if style.is_none() {
        if let Some(face) = faces
            .iter()
            .find(|face| face.full_name_norm == target || face.postscript_name_norm == target)
        {
            return Some(face);
        }
    }
    let (want_bold, want_italic) = match style {
        Some("bold") => (true, false),
        Some("italic") => (false, true),
        Some("boldItalic") => (true, true),
        _ => (false, false),
    };
    pick_best_face(faces, target, want_bold, want_italic)
}

fn pick_best_face<'a>(
    faces: &'a [IndexedFontFace],
    target_norm: &str,
    want_bold: bool,
    want_italic: bool,
) -> Option<&'a IndexedFontFace> {
    let mut best: Option<(&IndexedFontFace, i32)> = None;
    for face in faces {
        let exact_family = face.family_norm == target_norm;
        let exact_legacy = face.legacy_family_norm == target_norm;
        if !exact_family && !exact_legacy {
            continue;
        }
        if face.bold != want_bold || face.italic != want_italic {
            continue;
        }
        // Prefer exact preferred-family match, weights closest to 400 (regular) or 700 (bold).
        let target_weight: i32 = if want_bold { 700 } else { 400 };
        let weight_diff = (i32::from(face.weight) - target_weight).abs();
        let score = if exact_family { 0 } else { 1000 } + weight_diff;
        if best.is_none_or(|(_, best_score)| score < best_score) {
            best = Some((face, score));
        }
    }
    best.map(|(face, _)| face)
}

fn normalize_name(name: &str) -> String {
    name.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase()
}

fn tex_opentype_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let Some(mut cmd) = tex_font_files::kpsewhich_command() else {
        return dirs;
    };
    let Ok(output) = cmd.arg("--var-value=TEXMFDIST").output() else {
        return dirs;
    };
    if !output.status.success() {
        return dirs;
    }
    let root = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if !root.is_empty() {
        let base = PathBuf::from(root).join("fonts");
        dirs.push(base.join("opentype"));
        dirs.push(base.join("truetype"));
    }
    dirs
}

fn index_directories(dirs: &[PathBuf], max_depth: usize) -> Vec<IndexedFontFace> {
    let mut out = Vec::new();
    for dir in dirs {
        scan_dir(dir, max_depth, &mut out);
    }
    out
}

fn scan_dir(dir: &Path, depth: usize, out: &mut Vec<IndexedFontFace>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if depth > 0 {
                scan_dir(&path, depth - 1, out);
            }
            continue;
        }
        let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        if !ext.eq_ignore_ascii_case("otf")
            && !ext.eq_ignore_ascii_case("ttf")
            && !ext.eq_ignore_ascii_case("ttc")
        {
            continue;
        }
        if let Ok(mut file) = File::open(&path) {
            parse_font_file(&mut file, &path, out);
        }
    }
}

fn parse_font_file(file: &mut File, path: &Path, out: &mut Vec<IndexedFontFace>) {
    let mut header = [0u8; 12];
    if file.read_exact(&mut header).is_err() {
        return;
    }
    if &header[0..4] == b"ttcf" {
        let num_fonts = read_u32(&header, 8).min(64);
        let mut offsets = vec![0u8; (num_fonts as usize) * 4];
        if file.read_exact(&mut offsets).is_err() {
            return;
        }
        for index in 0..num_fonts {
            let offset = u64::from(read_u32(&offsets, (index as usize) * 4));
            if let Some(face) = parse_sfnt_face(file, offset, path, index) {
                out.push(face);
            }
        }
    } else if let Some(face) = parse_sfnt_face(file, 0, path, 0) {
        out.push(face);
    }
}

fn parse_sfnt_face(
    file: &mut File,
    offset: u64,
    path: &Path,
    face_index: u32,
) -> Option<IndexedFontFace> {
    file.seek(SeekFrom::Start(offset)).ok()?;
    let mut sfnt = [0u8; 12];
    file.read_exact(&mut sfnt).ok()?;
    let tag = &sfnt[0..4];
    if tag != b"OTTO" && tag != [0, 1, 0, 0] && tag != b"true" {
        return None;
    }
    let num_tables = usize::from(read_u16(&sfnt, 4)).min(128);
    let mut records = vec![0u8; num_tables * 16];
    file.read_exact(&mut records).ok()?;

    let mut name_table: Option<(u64, usize)> = None;
    let mut os2_table: Option<(u64, usize)> = None;
    for i in 0..num_tables {
        let rec = &records[i * 16..(i + 1) * 16];
        let tbl_offset = u64::from(read_u32(rec, 8));
        let tbl_len = read_u32(rec, 12) as usize;
        if &rec[0..4] == b"name" && tbl_len <= 1024 * 1024 {
            name_table = Some((tbl_offset, tbl_len));
        } else if &rec[0..4] == b"OS/2" && tbl_len >= 64 && tbl_len <= 1024 {
            os2_table = Some((tbl_offset, tbl_len));
        }
    }

    let (name_off, name_len) = name_table?;
    file.seek(SeekFrom::Start(name_off)).ok()?;
    let mut name_bytes = vec![0u8; name_len];
    file.read_exact(&mut name_bytes).ok()?;
    let names = parse_name_table(&name_bytes)?;

    let mut weight = 400u16;
    let mut os2_bold = false;
    let mut os2_italic = false;
    if let Some((os2_off, os2_len)) = os2_table {
        if file.seek(SeekFrom::Start(os2_off)).is_ok() {
            let mut os2 = vec![0u8; os2_len.min(68)];
            if file.read_exact(&mut os2).is_ok() && os2.len() >= 64 {
                weight = read_u16(&os2, 4);
                let fs_selection = read_u16(&os2, 62);
                os2_italic = (fs_selection & 0x0001) != 0 || (fs_selection & 0x0200) != 0;
                os2_bold = (fs_selection & 0x0020) != 0;
            }
        }
    }

    let sub_lower = names.subfamily.to_ascii_lowercase();
    let bold = os2_bold
        || weight >= 600
        || sub_lower.contains("bold")
        || sub_lower.contains("demi")
        || sub_lower.contains("heavy")
        || sub_lower.contains("black");
    let italic = os2_italic
        || sub_lower.contains("italic")
        || sub_lower.contains("oblique")
        || sub_lower.contains("slant");
    let preferred = if names.preferred_family.is_empty() {
        &names.family
    } else {
        &names.preferred_family
    };
    Some(IndexedFontFace {
        path: path.to_path_buf(),
        face_index,
        family_norm: normalize_name(preferred),
        legacy_family_norm: normalize_name(&names.family),
        full_name_norm: normalize_name(&names.full_name),
        postscript_name_norm: normalize_name(&names.postscript_name),
        weight: if weight == 0 { 400 } else { weight },
        bold,
        italic,
    })
}

struct ParsedNames {
    family: String,
    subfamily: String,
    preferred_family: String,
    full_name: String,
    postscript_name: String,
}

fn parse_name_table(data: &[u8]) -> Option<ParsedNames> {
    if data.len() < 6 {
        return None;
    }
    let count = usize::from(read_u16(data, 2));
    let string_offset = usize::from(read_u16(data, 4));
    if 6 + count * 12 > data.len() || string_offset > data.len() {
        return None;
    }
    let mut family = (String::new(), 0u8);
    let mut subfamily = (String::new(), 0u8);
    let mut preferred_family = (String::new(), 0u8);
    let mut preferred_subfamily = (String::new(), 0u8);
    let mut full_name = (String::new(), 0u8);
    let mut postscript_name = (String::new(), 0u8);

    for i in 0..count {
        let rec = &data[6 + i * 12..6 + (i + 1) * 12];
        let platform = read_u16(rec, 0);
        let encoding = read_u16(rec, 2);
        let lang = read_u16(rec, 4);
        let name_id = read_u16(rec, 6);
        if !matches!(name_id, 1 | 2 | 4 | 6 | 16 | 17) {
            continue;
        }
        let len = usize::from(read_u16(rec, 8));
        let off = string_offset + usize::from(read_u16(rec, 10));
        if off + len > data.len() {
            continue;
        }
        let (decoded, prio) = match (platform, encoding) {
            // Windows Unicode BMP / full: prefer US English (0x0409)
            (3, 1 | 10) => (
                decode_utf16be(&data[off..off + len]),
                if lang == 0x0409 { 3 } else { 2 },
            ),
            // Unicode platform
            (0, _) => (decode_utf16be(&data[off..off + len]), 2),
            // Macintosh Roman
            (1, 0) => (
                data[off..off + len]
                    .iter()
                    .map(|&b| char::from(b))
                    .collect(),
                if lang == 0 { 1 } else { 0 },
            ),
            _ => continue,
        };
        if decoded.is_empty() {
            continue;
        }
        let slot = match name_id {
            1 => &mut family,
            2 => &mut subfamily,
            4 => &mut full_name,
            6 => &mut postscript_name,
            16 => &mut preferred_family,
            17 => &mut preferred_subfamily,
            _ => continue,
        };
        if prio >= slot.1 {
            *slot = (decoded, prio);
        }
    }
    if family.0.is_empty() && preferred_family.0.is_empty() {
        return None;
    }
    Some(ParsedNames {
        family: family.0,
        subfamily: if preferred_subfamily.0.is_empty() {
            subfamily.0
        } else {
            preferred_subfamily.0
        },
        preferred_family: preferred_family.0,
        full_name: full_name.0,
        postscript_name: postscript_name.0,
    })
}

fn decode_utf16be(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|chunk| u16::from_be_bytes([chunk[0], chunk[1]]))
        .collect();
    String::from_utf16_lossy(&units)
}

fn read_u16(data: &[u8], offset: usize) -> u16 {
    u16::from_be_bytes([data[offset], data[offset + 1]])
}

fn read_u32(data: &[u8], offset: usize) -> u32 {
    u32::from_be_bytes([
        data[offset],
        data[offset + 1],
        data[offset + 2],
        data[offset + 3],
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_matching_style_and_closest_weight() {
        let faces = vec![
            IndexedFontFace {
                path: PathBuf::from("/fonts/CMU-Light.otf"),
                face_index: 0,
                family_norm: "cmu sans serif".into(),
                legacy_family_norm: "cmu sans serif".into(),
                full_name_norm: "cmu sans serif light".into(),
                postscript_name_norm: "cmusansserif-light".into(),
                weight: 300,
                bold: false,
                italic: false,
            },
            IndexedFontFace {
                path: PathBuf::from("/fonts/cmunss.otf"),
                face_index: 0,
                family_norm: "cmu sans serif".into(),
                legacy_family_norm: "cmu sans serif".into(),
                full_name_norm: "cmu sans serif".into(),
                postscript_name_norm: "cmusansserif".into(),
                weight: 400,
                bold: false,
                italic: false,
            },
            IndexedFontFace {
                path: PathBuf::from("/fonts/cmunsx.otf"),
                face_index: 0,
                family_norm: "cmu sans serif".into(),
                legacy_family_norm: "cmu sans serif".into(),
                full_name_norm: "cmu sans serif bold".into(),
                postscript_name_norm: "cmusansserif-bold".into(),
                weight: 700,
                bold: true,
                italic: false,
            },
            IndexedFontFace {
                path: PathBuf::from("/fonts/PTSans.ttc"),
                face_index: 2,
                family_norm: "pt sans".into(),
                legacy_family_norm: "pt sans".into(),
                full_name_norm: "pt sans bold italic".into(),
                postscript_name_norm: "ptsans-bolditalic".into(),
                weight: 700,
                bold: true,
                italic: true,
            },
        ];
        assert_eq!(
            pick_best_face(&faces, "cmu sans serif", false, false).map(format_face_path),
            Some("/fonts/cmunss.otf".into())
        );
        assert_eq!(
            pick_best_face(&faces, "cmu sans serif", true, false).map(format_face_path),
            Some("/fonts/cmunsx.otf".into())
        );
        assert_eq!(
            pick_best_face(&faces, "pt sans", true, true).map(format_face_path),
            Some("/fonts/PTSans.ttc#2".into())
        );
        assert_eq!(
            lookup_face(&faces, "cmu sans serif", None).map(format_face_path),
            Some("/fonts/cmunss.otf".into())
        );
        for name in ["pt sans bold italic", "ptsans-bolditalic"] {
            assert_eq!(
                lookup_face(&faces, name, None).map(format_face_path),
                Some("/fonts/PTSans.ttc#2".into())
            );
        }
    }

    #[test]
    fn parses_real_cm_unicode_otf_if_installed() {
        let dir =
            PathBuf::from("/usr/local/texlive/2026/texmf-dist/fonts/opentype/public/cm-unicode");
        if !dir.is_dir() {
            return;
        }
        let faces = index_directories(&[dir], 1);
        assert!(
            pick_best_face(&faces, &normalize_name("CMU Sans Serif"), false, false)
                .is_some_and(|face| face.path.ends_with("cmunss.otf")),
            "expected CMU Sans Serif upright -> cmunss.otf, got {:?}",
            pick_best_face(&faces, &normalize_name("CMU Sans Serif"), false, false)
        );
        assert!(
            pick_best_face(&faces, &normalize_name("CMU Sans Serif"), true, false)
                .is_some_and(|face| face.path.ends_with("cmunsx.otf")),
            "expected CMU Sans Serif bold -> cmunsx.otf, got {:?}",
            pick_best_face(&faces, &normalize_name("CMU Sans Serif"), true, false)
        );
        assert!(
            pick_best_face(&faces, &normalize_name("CMU Serif"), false, false)
                .is_some_and(|face| face.path.ends_with("cmunrm.otf")),
            "expected CMU Serif upright -> cmunrm.otf, got {:?}",
            pick_best_face(&faces, &normalize_name("CMU Serif"), false, false)
        );
    }
}
