//! The last good copy of the automations, bots' duties among them, put back when their file cannot be read.
//!
//! They are one file. Damaged, nothing in it runs and nothing can be changed, until somebody repairs it by hand. So
//! each save leaves a copy beside it, and a reader that finds the file damaged puts the copy back first.
//!
//! A file that is whole but in a form this version does not know is another matter: a newer one wrote it. It is never
//! replaced, by the copy or by an empty list.

use super::*;
use crate::store::index::ListNotice;

const COPY: &str = "automations-copy.json";
const NOTICE: &str = "automations-notice.json";
/// The window tells the two apart by these words (`src/lib/automationsUnreadable.ts`).
const DAMAGED: &str = "The file with your automations and duties is damaged.";
const UNKNOWN_FORM: &str = "Your automations and duties are saved in a form this TerminalX does not know.";

/// Held while the file and its copy are written, by a save and by a repair: neither undoes the other, and the copy is
/// never older than the file it stands for.
static REPAIR: Mutex<()> = Mutex::new(());

enum Found {
    Good(AutomationFile),
    Missing,
    Damaged(String),
    UnknownForm(String),
}

fn look(path: &Path) -> Result<Found> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Found::Missing),
        Err(error) => return Err(anyhow::Error::new(error).context(format!("read {}", path.display()))),
    };
    Ok(match serde_json::from_slice::<AutomationFile>(&bytes) {
        Ok(file) => Found::Good(file),
        Err(error) if serde_json::from_slice::<serde_json::Value>(&bytes).is_ok() => Found::UnknownForm(error.to_string()),
        Err(error) => Found::Damaged(error.to_string()),
    })
}

fn one_at_a_time() -> std::sync::MutexGuard<'static, ()> {
    REPAIR.lock().unwrap_or_else(|error| error.into_inner())
}

/// Save `file`, and its copy.
pub(super) fn save_with_copy(path: &Path, file: &AutomationFile) -> Result<()> {
    let _one = one_at_a_time();
    crate::store::write_json(path, file)?;
    keep(path, file);
    Ok(())
}

/// Keep `file`, just saved at `path`. It is saved whether or not this works.
fn keep(path: &Path, file: &AutomationFile) {
    if let Err(error) = crate::store::write_json(&path.with_file_name(COPY), file) {
        log::warn!("keep a copy of the automations: {error:#}");
    }
}

/// Whether the copy is from before the file was last written: there is none yet, or another program wrote the file.
fn is_old(path: &Path) -> bool {
    let written = |path: &Path| std::fs::metadata(path).and_then(|metadata| metadata.modified()).ok();
    written(&path.with_file_name(COPY)) < written(path)
}

/// The automations at `path`. None when there is no file. A damaged one is put right from the copy first.
pub(super) fn read(path: &Path) -> Result<Vec<Automation>> {
    match look(path)? {
        Found::Good(file) => {
            if is_old(path) {
                let _one = one_at_a_time();
                // A save may have come in between.
                if let Found::Good(file) = look(path)? { keep(path, &file); }
            }
            Ok(file.automations)
        }
        Found::Missing => Ok(Vec::new()),
        Found::UnknownForm(why) => Err(unreadable(UNKNOWN_FORM, path, &why)),
        Found::Damaged(_) => repair(path),
    }
}

fn unreadable(what: &str, path: &Path, why: &str) -> anyhow::Error {
    anyhow::anyhow!("{what}\n{}: {why}", path.display())
}

fn repair(path: &Path) -> Result<Vec<Automation>> {
    let _one = one_at_a_time();
    // Another reader may have put it right while this one waited.
    let why = match look(path)? {
        Found::Good(file) => return Ok(file.automations),
        Found::Missing => return Ok(Vec::new()),
        Found::UnknownForm(why) => return Err(unreadable(UNKNOWN_FORM, path, &why)),
        Found::Damaged(why) => why,
    };
    let Ok(Found::Good(file)) = look(&path.with_file_name(COPY)) else { return Err(unreadable(DAMAGED, path, &why)) };
    replace_damaged(path, &file, true)?;
    Ok(file.automations)
}

/// The damaged file is copied aside and then replaced in one step, so there is never none.
fn replace_damaged(path: &Path, file: &AutomationFile, restored: bool) -> Result<()> {
    let set_aside = crate::store::copy_corrupt_file(path)?;
    crate::store::write_json(path, file)?;
    log::warn!("the automations were damaged and replaced (from the copy: {restored}); the damaged file is {}", set_aside.display());
    let notice = ListNotice { restored, set_aside: set_aside.display().to_string() };
    if let Err(error) = crate::store::write_json(&path.with_file_name(NOTICE), &notice) {
        log::warn!("note what became of the automations: {error:#}");
    }
    Ok(())
}

/// Begin with no automations where the file is damaged and no copy can be put back: a person chose it. The damaged
/// file is kept. One that can be read after all stays, and so does one in an unknown form.
pub fn start_over() -> Result<()> {
    let _write = DEFINITION_WRITE_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let path = definitions_path()?;
    match read(&path) {
        Ok(_) => return Ok(()),
        Err(error) if !matches!(look(&path)?, Found::Damaged(_)) => return Err(error),
        Err(_) => {}
    }
    let _one = one_at_a_time();
    let empty = AutomationFile::default();
    replace_damaged(&path, &empty, false)?;
    keep(&path, &empty);
    invalidate_definitions_cache(&path);
    Ok(())
}

/// What became of a damaged file since this was last asked.
pub fn take_notice() -> Result<Option<ListNotice>> {
    let path = crate::store::root()?.join(NOTICE);
    let notice = crate::store::read_json_opt_or_quarantine::<ListNotice>(&path)?;
    if notice.is_some() { std::fs::remove_file(&path)?; }
    Ok(notice)
}

#[cfg(test)]
mod tests {
    use super::super::tests::automation;
    use super::*;

    fn named(id: &str) -> Automation { Automation { id: id.into(), ..automation() } }
    fn ids() -> Vec<String> { list().unwrap().into_iter().map(|automation| automation.id).collect() }
    fn copy() -> PathBuf { definitions_path().unwrap().with_file_name(COPY) }

    #[test]
    fn a_damaged_or_emptied_file_is_put_right_from_the_last_save_and_kept() {
        for damage in [&[0u8; 64][..], b"", b"{\"automations\":[{\"id\":\"a"] {
            let _home = crate::store::temp_home();
            save(&[named("a")]).unwrap();
            insert(named("b")).unwrap();
            let path = definitions_path().unwrap();
            std::fs::write(&path, damage).unwrap();

            assert_eq!(ids(), ["a", "b"]);
            assert!(matches!(look(&path).unwrap(), Found::Good(file) if file.automations.len() == 2), "the file itself is whole again");
            let notice = take_notice().unwrap().unwrap();
            assert!(notice.restored);
            assert_eq!(std::fs::read(notice.set_aside).unwrap(), damage);
            assert_eq!(take_notice().unwrap(), None, "it is said once");
        }
    }

    #[test]
    fn a_change_to_a_damaged_file_keeps_what_was_in_it() {
        let _home = crate::store::temp_home();
        save(&[named("a")]).unwrap();
        std::fs::write(definitions_path().unwrap(), b"").unwrap();
        insert(named("b")).unwrap();
        assert_eq!(ids(), ["a", "b"]);
        // One that was removed does not come back with the copy.
        remove("a").unwrap();
        std::fs::write(definitions_path().unwrap(), "{broken").unwrap();
        assert_eq!(ids(), ["b"]);
    }

    #[test]
    fn a_file_from_before_there_were_copies_or_from_another_program_gets_one_as_it_is_read() {
        let _home = crate::store::temp_home();
        save(&[named("a")]).unwrap();
        let path = definitions_path().unwrap();
        std::fs::remove_file(copy()).unwrap();
        assert_eq!(ids(), ["a"]);
        assert!(copy().exists());

        let other = serde_json::to_vec(&AutomationFile { automations: vec![named("a"), named("c")] }).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(&path, other).unwrap();
        assert_eq!(ids(), ["a", "c"]);
        std::fs::write(&path, "{broken").unwrap();
        assert_eq!(ids(), ["a", "c"]);
    }

    #[test]
    fn a_file_in_a_form_this_version_does_not_know_is_never_replaced() {
        let _home = crate::store::temp_home();
        save(&[named("a")]).unwrap();
        let path = definitions_path().unwrap();
        let newer = r#"{"automations":{"kept":"another way"}}"#;
        std::fs::write(&path, newer).unwrap();
        assert!(list().unwrap_err().to_string().starts_with(UNKNOWN_FORM));
        assert!(insert(named("b")).is_err() && start_over().is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), newer);
        assert_eq!(take_notice().unwrap(), None);
    }

    #[test]
    fn without_a_copy_it_says_why_until_a_person_starts_over_and_the_damaged_file_is_kept() {
        let _home = crate::store::temp_home();
        let path = definitions_path().unwrap();
        std::fs::write(&path, "{broken").unwrap();
        let error = list().unwrap_err().to_string();
        assert!(error.starts_with(DAMAGED) && error.contains("automations.json"), "{error}");
        assert!(insert(named("a")).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{broken", "nothing is written over it by itself");

        start_over().unwrap();
        assert!(ids().is_empty());
        let notice = take_notice().unwrap().unwrap();
        assert!(!notice.restored);
        assert_eq!(std::fs::read_to_string(notice.set_aside).unwrap(), "{broken");
        insert(named("a")).unwrap();
        // With nothing damaged, or with a copy to put back, it takes nothing away.
        start_over().unwrap();
        std::fs::write(&path, "{broken").unwrap();
        start_over().unwrap();
        assert_eq!(ids(), ["a"]);
    }
}
