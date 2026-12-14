// The wake phrase, "Hey Siva": a port of WakeWord in voice/main.swift (keep the two in step). A greeting, then the
// name, at the start of something said (the text's start or after a sentence end). Near-misses the recogniser writes
// count too ("Romies", "Siva's", "Roomies"). The name can be the user's own ("Hey Jarvis"); the greeting stays, so
// the name alone in a sentence never wakes it.

const GREETINGS: [&str; 5] = ["hey", "hi", "hay", "heya", "hiya"];
const DEFAULT_NAMES: [&str; 2] = ["siva", "siva"];

pub struct WakeWord {
    names: Vec<String>,
    /// The chosen name ("Jarvis"); None for Siva.
    custom: Option<String>,
}

impl Default for WakeWord {
    fn default() -> Self {
        WakeWord { names: DEFAULT_NAMES.map(String::from).to_vec(), custom: None }
    }
}

/// A word of the text, lowercased without apostrophes ("Siva's" -> "siva"), and where it sits (byte offsets).
pub struct Token {
    pub word: String,
    pub start: usize,
    pub end: usize,
}

pub struct Scan {
    pub rest: Option<String>,
    pub distance: Option<usize>,
}

/// A short first fragment that Parakeet can return separately when the speaker pauses between the greeting and name.
/// The voice loop holds these locally and joins only the very next fragment; ordinary conversation isn't rewritten.
pub fn is_prefix(text: &str) -> bool {
    let words = tokens(text);
    matches!(words.as_slice(), [one] if ["hey", "hi", "hay", "heya", "hiya", "wake"].contains(&one.word.as_str()))
        || matches!(words.as_slice(), [one, two] if one.word == "wake" && two.word == "up")
}

pub fn join_prefix(prefix: &str, fragment: &str) -> String {
    format!("{} {}", prefix.trim(), fragment.trim())
}

impl WakeWord {
    pub fn custom(&self) -> Option<&str> {
        self.custom.as_deref()
    }

    /// Sets the name after the greeting; None, "" or Siva goes back to Siva. Letters only, 4 to 20 of them (the
    /// rule in sidecar/wakename.mjs); anything else is refused (returns false) and the name stays as it was.
    pub fn set_name(&mut self, raw: Option<&str>) -> bool {
        let w: String = raw.unwrap_or("").to_lowercase().chars().filter(|c| c.is_alphabetic()).collect();
        if w.is_empty() || DEFAULT_NAMES.contains(&w.as_str()) {
            *self = WakeWord::default();
            return true;
        }
        let n = w.chars().count();
        if !(4..=20).contains(&n) {
            return false;
        }
        let mut cs = w.chars();
        self.custom = cs.next().map(|f| f.to_uppercase().chain(cs).collect());
        self.names = vec![w];
        true
    }

    /// Whether a heard word (within the allowed edits) is shaped like the name. Siva keeps its own tuned rule.
    fn plausible(&self, heard: &str) -> bool {
        match (&self.custom, self.names.first()) {
            (Some(_), Some(n)) => heard.chars().next() == n.chars().next() && heard.chars().count() + 1 >= n.chars().count(),
            _ => heard == "sivas" || heard == "romis" || (heard.starts_with('r') && heard.contains('m') && heard.chars().count() >= 6),
        }
    }

    /// Edits allowed for the next word (one fewer for two words joined). A short name of the user's own must be heard
    /// exactly ("Nova" mustn't take "Nora"); 6 or 7 letters allow one edit, longer ones two.
    fn allowed_edits(&self) -> i64 {
        if self.custom.is_none() {
            return 2;
        }
        let n = self.names.first().map_or(0, |n| n.chars().count());
        if n >= 8 {
            2
        } else if n >= 6 {
            1
        } else {
            0
        }
    }

    /// What was said after the phrase ("" if nothing yet), or None when the phrase isn't there.
    pub fn match_rest(&self, text: &str) -> Option<String> {
        self.scan(text).rest
    }

    /// The match, plus the closest name's edit distance after a greeting (None if no greeting).
    pub fn scan(&self, text: &str) -> Scan {
        let words = tokens(text);
        // These are fixed Siva aliases, independent of the optional custom wake name. Keep the greeting,
        // "wake up", and the name out of the request even when the recognizer includes the whole phrase.
        for i in 0..words.len() {
            let before = &text[if i == 0 { 0 } else { words[i - 1].end }..words[i].start];
            let at_start = i <= 2 || before.contains(['.', '?', '!']);
            if !at_start { continue; }
            let (name_at, name_end) = if GREETINGS.contains(&words[i].word.as_str()) {
                (i + 1, i + 2)
            } else if words[i].word == "wake" && words.get(i + 1).is_some_and(|w| w.word == "up") {
                (i + 2, i + 3)
            } else { continue; };
            if name_at >= words.len() { continue; }
            let separated = if GREETINGS.contains(&words[i].word.as_str()) {
                text[words[i].end..words[name_at].start].chars().all(|c| c == ' ' || c == ',')
            } else {
                text[words[i].end..words[i + 1].start].chars().all(char::is_whitespace)
                    && text[words[i + 1].end..words[name_at].start].chars().all(char::is_whitespace)
            };
            if !separated { continue; }
            let Some(name) = words.get(name_at) else { continue; };
            if name_at >= words.len() || !["siva", "shiva", "jarvis"].contains(&name.word.as_str()) { continue; }
            let end = words[name_end - 1].end;
            let rest = text[end..].trim_start_matches(|c: char| !c.is_alphanumeric()).trim().to_string();
            return Scan { rest: Some(rest), distance: Some(0) };
        }
        let mut closest: Option<usize> = None;
        for i in 0..words.len().saturating_sub(1) {
            let w = &words[i];
            if !GREETINGS.contains(&w.word.as_str()) {
                continue;
            }
            let before = &text[if i == 0 { 0 } else { words[i - 1].end }..w.start];
            // Up to two stray words may come first ("um", "okay", a cough heard as "the"); live text rarely has a full stop.
            let at_start = i <= 2 || before.contains(['.', '?', '!']);
            // Only spaces or a comma between greeting and name ("Hey, Siva").
            if !text[w.end..words[i + 1].start].chars().all(|c| c == ' ' || c == ',') {
                continue;
            }
            let first_distance = self.distance(&words[i + 1].word);
            let mut candidates = vec![(words[i + 1].word.clone(), words[i + 1].end, self.allowed_edits(), false)];
            // Split in two ("Roam ies"): joined, it must be a closer match.
            if i + 2 < words.len() && !["is", "are", "was", "were", "am", "a", "the", "ready"].contains(&words[i + 2].word.as_str()) {
                candidates.push((words[i + 1].word.clone() + &words[i + 2].word, words[i + 2].end, self.allowed_edits() - 1, true));
            }
            for (name, end, allowed, joined) in candidates {
                let d = self.distance(&name);
                if joined && d >= first_distance { continue; }
                closest = Some(closest.map_or(d, |c| c.min(d)));
                if (d as i64) <= allowed && self.plausible(&name) && at_start {
                    let rest = text[end..].trim_start_matches(|c: char| !c.is_alphanumeric());
                    return Scan { rest: Some(rest.trim().to_string()), distance: Some(d) };
                }
            }
        }
        Scan { rest: None, distance: closest }
    }

    fn distance(&self, word: &str) -> usize {
        let names: &[&str] = if self.custom.is_none() { &["siva", "sivas", "romies", "roomies", "roamies", "romees"] } else { &[] };
        let base = self.names.iter().map(|n| edits(word, n)).min().unwrap_or(usize::MAX);
        names.iter().map(|n| edits(word, n)).min().unwrap_or(base).min(base)
    }
}

/// What follows the first n words of the text: the wake phrase as first heard, once a later reading of it no longer
/// matches ("Hey Romies" revised to "Hey Romy is"), so it still isn't sent as part of the request.
pub fn dropping(n: usize, text: &str) -> String {
    if n == 0 {
        return text.to_string();
    }
    let words = tokens(text);
    match words.get(n) {
        Some(w) => text[w.start..].trim().to_string(),
        None => String::new(),
    }
}

pub fn tokens(text: &str) -> Vec<Token> {
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    let push = |s: usize, e: usize, out: &mut Vec<Token>| {
        let w: String = text[s..e].to_lowercase().chars().filter(|&c| c != '\'' && c != '\u{2019}').collect();
        if !w.is_empty() {
            out.push(Token { word: w, start: s, end: e });
        }
    };
    for (i, c) in text.char_indices() {
        let in_word = c.is_alphanumeric() || ((c == '\'' || c == '\u{2019}') && start.is_some());
        if in_word {
            start.get_or_insert(i);
        } else if let Some(s) = start.take() {
            push(s, i, &mut out);
        }
    }
    if let Some(s) = start {
        push(s, text.len(), &mut out);
    }
    out
}

fn edits(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    if a.is_empty() || b.is_empty() {
        return a.len().max(b.len());
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut cur = prev.clone();
    for i in 1..=a.len() {
        cur[0] = i;
        for j in 1..=b.len() {
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + usize::from(a[i - 1] != b[j - 1]));
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    // The cases from `voice --test-wake` (voice/main.swift).
    fn check(w: &WakeWord, text: &str, want: Option<&str>) {
        assert_eq!(w.match_rest(text).as_deref(), want, "{text:?}");
    }

    #[test]
    fn the_phrase_and_its_near_misses() {
        let w = WakeWord::default();
        for (text, want) in [
            ("Hey Siva", Some("")),
            ("Hey Shiva", Some("")),
            ("Hey Shiva, what time is it?", Some("what time is it?")),
            ("Wake up Siva", Some("")),
            ("Wake up Siva, what time is it?", Some("what time is it?")),
            ("Wake up Shiva, what time is it?", Some("what time is it?")),
            ("Wake up Jarvis, what time is it?", Some("what time is it?")),
            ("Hey Siva, open Safari.", Some("open Safari.")),
            ("hey siva open safari", Some("open safari")),
            ("Hey, Siva.", Some("")),
            ("Hi Siva what time is it?", Some("what time is it?")),
            ("Hey Romies", Some("")),
            ("Hey Siva's, open Notes", Some("open Notes")),
            ("Hey Siva", Some("")),
            ("Hey Roomies, play some music", Some("play some music")),
            ("Hey Romi's", Some("")),
            ("Hey, Romees.", Some("")),
            ("Hey Romy's", None),
            ("Hey roam ies, hello", Some("hello")),
            ("That's it. Hey Siva, open Mail", Some("open Mail")),
            ("HEY SIVA! What's on today?", Some("What's on today?")),
            ("Hey Siva\u{2019} open notes", Some("open notes")),
            ("Hey Ronnie", None),
            ("Hey Robbie, come here", None),
            ("Hey Rome", None),
            ("Hey rooms", None),
            ("Hey ramen", None),
            ("Hey Remy", None),
            ("Hey rhymes", None),
            ("Hey room is ready", None),
            ("Siva is great", None),
            ("I told him hey Siva", None),
            ("Um hey Siva, open Mail", Some("open Mail")),
            ("Okay, hi Siva", Some("")),
            ("The hey Romies what time is it", Some("what time is it")),
            ("So I said hey Siva", None),
            ("Hey there", None),
            ("Hey", None),
            ("Hey. Siva", None),
            ("", None),
        ] {
            check(&w, text, want);
        }
    }

    #[test]
    fn only_a_bare_greeting_or_wake_up_is_held_for_the_next_fragment() {
        for text in ["Hey", "Hi!", "Wake", "Wake up"] {
            assert!(is_prefix(text), "{text:?} can be joined to the next short wake fragment");
        }
        for text in ["Hey there", "wake me up", "open WhatsApp", "Siva is great", ""] {
            assert!(!is_prefix(text), "{text:?} isn't a partial wake phrase");
        }
    }

    #[test]
    fn a_pause_between_greeting_and_name_still_matches_the_wake_phrase() {
        let w = WakeWord::default();
        for (first, second, expected) in [
            ("Hey", "Siva, what time is it?", Some("what time is it?")),
            ("Hey", "Shiva, open WhatsApp", Some("open WhatsApp")),
            ("Wake up", "Jarvis, tell me the weather", Some("tell me the weather")),
            ("Hi", "there", None),
        ] {
            let joined = join_prefix(first, second);
            assert_eq!(w.match_rest(&joined).as_deref(), expected, "{joined:?}");
        }
    }

    #[test]
    fn dropping_takes_the_first_words_off() {
        assert_eq!(dropping(2, "Hey Romy's, what time is it?"), "what time is it?");
        assert_eq!(dropping(2, "Hey Romy's"), "");
        assert_eq!(dropping(3, "Um hey Romy's open Mail"), "open Mail");
        assert_eq!(dropping(0, "open Mail"), "open Mail");
    }

    #[test]
    fn a_name_of_the_users_own() {
        let mut w = WakeWord::default();
        assert!(!w.set_name(Some("Bob")));
        assert!(!w.set_name(Some("a really very long name for this")));
        assert!(w.set_name(Some("Jarvis")));
        assert_eq!(w.custom(), Some("Jarvis"));
        for (text, want) in [
            ("Hey Jarvis", Some("")),
            ("Hey Jarvis, open Safari.", Some("open Safari.")),
            ("hi jarvis what time is it", Some("what time is it")),
            ("Hey Jervis, open Notes", Some("open Notes")),
            ("Hey Jar vis, hello", Some("hello")),
            ("Hey Travis", None),
            ("Hey Service", None),
            ("Hey Siva", Some("")),
            ("Jarvis is great", None),
            ("I told him hey Jarvis", None),
        ] {
            check(&w, text, want);
        }
        assert!(w.set_name(Some("Nova")));
        check(&w, "Hey Nova, play music", Some("play music"));
        check(&w, "Hey Nora", None);
        assert!(w.set_name(Some("")));
        assert_eq!(w.custom(), None);
        check(&w, "Hey Siva, open Mail", Some("open Mail"));
        check(&w, "Hey Jarvis", Some(""));
        assert!(w.set_name(None));
    }
}
