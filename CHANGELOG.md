# Changelog

What changed in ciphra, newest first. Format follows
[Keep a Changelog](https://keepachangelog.com); versions follow
[SemVer](https://semver.org) - see [`docs/VERSIONING.md`](docs/VERSIONING.md)
for what MAJOR / MINOR / PATCH mean here.

This file is written for the people who use ciphra: what's new, what's fixed,
and - for the rare breaking change - what you need to do. It is readable in the
app at **/docs → Changelog** and here on the public repo.

## [Unreleased]

<!-- Nothing yet. Pending entries live in changelog.d/ - see changelog.d/README.md. -->

## [1.7.0] - 2026-12-06

### Added
- **Install ciphra from Settings.** Settings -> Account -> App installs
  ciphra as an app, and on iPhone and iPad explains the two taps
  (Share, then Add to Home Screen).

### Changed
- The "install ciphra as an app" banner no longer pops up at random. It
  appears right after you save something, at most twice and 30 days apart,
  and never again once ciphra is installed. Cancelling the browser's install
  dialog now counts as a "no".
- ciphra asks the browser once to keep its data on this device, so entries
  saved offline are not cleared when the device runs low on space.

### Fixed
- The home-screen icon on iPhone and iPad, and the Android icon sizes.

## [1.6.1] - 2026-12-06

### Changed
- **Calmer wording on the start page.** The line under the title now says
  who ciphra is for: people living with a condition and those who care for
  them - note each day, see the whole month at a glance. The closing section
  is about every day with your condition, from symptoms and medication to
  your next appointment. The security section starts with what happens to
  your entries: they are encrypted in your browser before they leave it.

### Security
- **Server backups are now post-quantum encrypted.** The nightly backup of
  the server database is encrypted to a hybrid post-quantum key (ML-KEM-768
  with X25519). Older backups were re-encrypted to it; the last classical
  copies on the secondary storage expire within 30 days. The start page and
  the security model now say so instead of announcing it as planned.

## [1.6.0] - 2026-12-06

### Added
- **The start page now explains how ciphra is ready for quantum computers.**
  A short section under "Zero-knowledge architecture" says in plain words why
  your entries stay protected, and the technical details add the cryptography
  behind it and a way to check the connection yourself.

### Security
- **Post-quantum key exchange on every hop.** Your connection to ciphra
  already used hybrid post-quantum encryption (ML-KEM-768 with X25519) from
  your browser to our edge; the hop from the edge to our server now asks for
  it first too, instead of relying on a default. Your health data itself
  never depended on this: it is protected by symmetric encryption only, which
  quantum computers are not known to break.

## [1.5.7] - 2026-12-06

### Security
- Updated DOMPurify, a library bundled with the PDF export, to 3.5.1.
- Rebuilt the web server and page server images on current system packages,
  with fixed OpenSSL (3.5.10) and BusyBox libraries.

## [1.5.6] - 2026-11-29

### Security
- Updated the runtime behind ciphra's pages to Node.js 24.22.3 and the web
  server in front of it to nginx 1.30.8, and rebuilt all three server images
  on current system packages, picking up fixed Kerberos, compression and XML
  libraries. The flaws fixed upstream are in features ciphra does not switch
  on, so none was exploitable here - patched regardless.
- The web server now turns away automated probes for configuration and
  secret files that ciphra does not have, before they reach the app.

## [1.5.5] - 2026-11-21

### Security
- Updated the web server that sits in front of ciphra to nginx 1.30.7,
  closing several serious flaws in how it handles encrypted (TLS) and HTTP/2
  connections that could crash it or worse. Rebuilding it also picked up a
  fixed XML library, which ciphra's web server never uses.

## [1.5.4] - 2026-11-12

### Fixed
- **The welcome note for people who moved over from epilepc is right again.**
  Its heading showed a raw "{date}" placeholder and pointed to an epilepc
  shutdown date that has passed. It now says what is true: your epilepc
  account stays readable until at least the end of 2026.

### Security
- **Recovering an account and accepting a family invitation no longer send
  your unlocking key to the server.** Both steps used to send the key that
  unlocks your data's master key, and the server keeps an encrypted copy of
  that master key. Anyone able to read that one request on the server side
  could have unlocked the account. Your browser now sends only a one-way proof
  derived from the key, and the server stores only a hash of that proof.
  Existing accounts and invitations are converted automatically; you do not
  need to do anything.

## [1.5.3] - 2026-11-12

### Fixed
- **Notes you write on an episode now appear in your journal.** A note added
  to a seizure, attack or other episode (in quick-add or on the day page) was
  saved and shown on that day, but the journal left it out, so the day looked
  as if nothing had been written. The journal now shows it, and you can find
  it with the journal search.
- **"Export for doctor" on the dashboard is only offered when there is
  something to export.** An account with only diary entries, private entries
  or notes got the button, then found every export option on the reports page
  unavailable. The button now follows the same rule as the export itself.
- On a phone, a long username no longer runs off the edge of the screen. The
  greeting on the dashboard and "Logged in as" in Settings now wrap onto the
  next line instead of being cut off.
- On narrow phones, the current profile card in Settings → Tracking no longer
  pushes the condition name and its label past the edge of the card.
- **ciphra no longer fails to load right after an update.** Opening ciphra
  for the first time after a new version went out could leave you with a
  blank page, because the server turned away part of the app's files as if
  they were too many requests. Those files now have their own, larger
  allowance. The limits that protect sign-in and your data are unchanged.

## [1.5.2] - 2026-11-12

### Fixed
- **Signing in with a username your browser filled in works again.** On some
  phones - reported on an iPhone with Brave - the browser put a saved
  username in the field without telling the page, so ciphra sent an empty one
  and answered "wrong username or password" for credentials that were right.
  ciphra now reads what the field actually shows, also for the password and
  on the recovery form, and ignores invisible characters a keyboard or
  password manager can carry along.
- **When the field holds something that cannot be a username, ciphra says
  so.** Some password managers saved a recovery code, or nothing, as the
  username of a ciphra login, and fill it in every time. Instead of trying to
  sign in with it, ciphra now tells you the value was probably filled in from a
  saved login and how to correct that entry. Changing your password in
  Settings also tells the password manager which login it belongs to, so it no
  longer saves the new password under the wrong name.
- **ciphra's public pages can now be found by search engines.** Each condition
  page, the privacy policy, the terms and the documentation now carry their own
  title and description, and no longer tell search engines they are copies of
  the homepage.

### Security
- Rebuilt all three of ciphra's server images on current, patched system
  packages: the package installer and the compression library in the server,
  the two XML libraries in the web server that sits in front of ciphra, and
  the compression library in the app server. The server also moves to the
  latest Python security release. None of these flaws could be reached by how
  ciphra runs (it never installs packages or reads XML while serving you), but
  they are patched regardless.

## [1.5.1] - 2026-10-26

### Changed
- **The pages that describe ciphra now match what it does.** The landing page
  said the server stores a username, an auth-hash, encrypted blobs and
  timestamps - "that is the entire list" - which stopped being true when
  per-invite sharing added one bit per entry, and imports added a key that
  stops a repeated import duplicating your history. Both are named now, as is
  the audit log. `/docs → Security model` always listed them; the rest of the
  app now says the same thing.
- The feature documentation covers what shipped since: dose history backwards
  in time, the treatment-history export, the before-and-after shading on the
  reports charts, and - for family sharing - that a caregiver sees the
  medication list including the reason a medication was changed or stopped.

### Fixed
- **Dropdowns open below the field again, and stay open.** Most of the
  choices in ciphra - language, date format, appearance, the duration of an
  episode, the group of a custom symptom, why a medication was stopped - were
  the browser's own dropdown. Its list is drawn by the operating system, so
  it opened over the field it belonged to, closed when you let go of the
  mouse, and never looked like the rest of the app. All of them are ciphra's
  own control now: it opens below the field, stays open until you choose or
  click away, works with the keyboard, and only flips above when the field is
  genuinely too close to the bottom of the window. On a phone the system
  picker is still used, because there it is the better one.
- **A symptom you add now appears straight away.** Creating a custom symptom,
  trigger, vital or episode type in Settings saved it, but the list kept
  showing what it had shown when the page opened - you had to reload to see
  your own entry.
- **The totals under the monthly table follow the month.** Paging back a month
  redrew the day-by-day grid and left the sums and percentages of the month
  you came from underneath it. The numbers a doctor reads are the numbers of
  the month on screen now.

### Security
- Updated the libraries ciphra's server uses to prepare each page, closing
  flaws that could let one visitor's page data leak into another's or slow
  the server down.
- Updated the component the PDF exports rely on to clean up content, closing
  a critical flaw in it.
- Updated the runtime that serves ciphra's pages, closing a flaw in how it
  unpacks compressed data (Node2Shell). ciphra never unpacked untrusted data
  this way, so it was not exploitable here - patched regardless.

## [1.5.0] - 2026-09-19

Your medication history now reaches back to before you used ciphra: the doses
you were on earlier, and the medications that were tried and stopped again. A
new *Treatment history* export puts all of it on one document for a first
consultation. A dose change also structures your reports into before and
after. This release further fixes several places where ciphra answered in
German whatever your language - the calendar after a reload, and a broken
family-invite link - and corrects what the privacy policy says the server
records about you.

### Added
- **A dose change now structures your reports into "before" and "after".**
  When a medication's dose changed, the trend charts on the reports page shade
  each dose period in the background and mark the day of the change, so you and
  your doctor can read the curve before and after it at a glance. The reports
  page also shows the medication you take today - since when, and the dose
  before - lists the change among your recent events, and marks the day in the
  monthly table. ciphra shows the structure; it does not compare or judge the
  periods for you.
- **Your medication history can now reach back before ciphra.** Under a
  medication in Settings, *Add an earlier dose* records what you took before
  the app knew about it - 12 mg, then 10 mg, then the 8 mg it has on record.
  Days you already logged stay exactly as they are. You give a month rather
  than a day, and "I don't remember" is an answer: nobody recalls that a dose
  changed on a Tuesday three years ago.
- **Medications you no longer take can be added.** *Add a medication from the
  past* records a drug that was tried and stopped, with the period, the dose
  and - from a short list - why it ended. It appears under "Stopped" and in
  your reports, without claiming anything about the days it covers.
- **A treatment-history export for a first consultation.** Next to Month and
  Year there is now a *Treatment history* report: every medication you have
  recorded, oldest first, with its dose periods and how each one ended, over
  the whole span rather than one window. It holds no symptom or episode data -
  it answers "what has been tried", nothing else.
- `/reports` lists the medications you took previously under the current ones,
  and points at Settings when a medication has no recorded start.

### Changed
- History you fill in afterwards never counts as a missed dose. It shows the
  dose that applied, but those days were never logged, so they stay out of
  every adherence figure and out of the day view's medication list.

### Fixed
- A report exported while you were looking at a family member's account
  carried **your** name in the header and the file name, not theirs. The
  document a doctor reads now names whose record it is.
- **The privacy policy now describes the whole audit log.** It said the server
  logs authentication events; it also records every time a document is
  created, changed or deleted, along with family-sharing and admin actions.
  The page says so, and adds the one category it was missing: the bookkeeping
  about your account and your invitations - including that the name you give
  an invitation is stored as plain text. What the log has never held is what
  you wrote.
- **A family member now sees how much is being kept back from them.** The line
  under the "you are viewing someone's record" banner has counted zero since
  per-invite sharing scopes arrived, because it counted private entries the
  server no longer sends. It now uses the number the server withholds, and
  both halves of the sentence read correctly for a single entry.
- **The calendar spoke German to everyone after a reload.** Opening or
  refreshing the calendar in English, French or Italian left every day's
  screen-reader label in German - and reading "no entry" on days that had
  one. Both are right now, in every language.
- **A broken family-invite link explained itself in German.** The message on
  `/join` is now in the language of the person opening it, which for an
  invite link is always someone arriving cold.
- The date field's format hint read `TT.MM.JJJJ` in every language; it now
  says `DD.MM.YYYY`, `JJ.MM.AAAA` or `GG.MM.AAAA` as appropriate.
- The doctor PDF was saved as `…-bericht-….pdf` whatever your language, and
  its first CSV column was headed `date`. Both follow your language now.
- Screen readers announced "untitled page" after moving between pages: the
  day view, journal, calendar, reports, settings, setup, login and the invite
  page had no title. The main navigation, the dialog close button and the
  landing page's browser title were English-only.

## [1.4.0] - 2026-09-16

Your medications now keep a history: a dose change, a stop or a switch to
another medication is recorded with the day it took effect, and your reports
and the PDF for your doctor show it. This release also tightens how sign-ins,
account locks and family invitations are checked, and fixes several ways an
entry saved offline, or in someone else's account, could end up wrong.

### Added
- **Medication changes now have a history.** When a dose changes - say from
  2× 10 mg to 2× 12 mg starting tomorrow - choose *Change* on the medication,
  say what is changing and from when, and ciphra shows you exactly how it will
  be recorded before it saves anything. Days before the change keep the dose
  you actually took; days after it show the new one. You can also record that
  you stopped a medication, or switched to a different one, the same way.
- Stopped medications no longer disappear. They move to their own list in
  Settings, stay in your history, and can be taken up again.
- **Dose changes show up wherever your data does.** The day view shows the dose
  that applied that day; the calendar marks the day a medication started,
  changed or stopped; the reports page shows a medication timeline next to your
  trend chart; and the PDF for your doctor lists adherence per dose, the changes
  in the report period, and a timeline. The CSV export gets a dose-of-the-day
  column per daily medication. ciphra shows *when* a dose changed - it does not
  compare how you were before and after. The reason you type for a change stays
  in the app and is not printed in the PDF.

### Fixed
- When the server was briefly unreachable and the connection answered with an
  error page instead, saving an entry failed. It is now kept on your device and
  synced once the server is back, the same as when you are offline.
- **An entry you locked while offline could still be shown to a family member
  after it synced.** It now syncs as private. The next time you open ciphra it
  also corrects any entry whose sharing no longer matches how you marked it.
- Coming back online could save an entry you wrote offline twice.
- If someone removed your access to their account while you still had unsynced
  changes for it, none of your other offline changes synced any more. Your own
  entries now sync regardless; the changes for the account you can no longer
  open are discarded. If an account is full, its offline entries now wait
  without holding up anything else, and ciphra tells you why.
- Editing an entry online right after an offline edit of it could later be
  overwritten by the older offline version.
- Importing a long history with large diary entries could be rejected as too big
  and fall back to a slow one-by-one import.
- Error messages about loading or saving entries were shown in English whatever
  your language.
- **Reloading the page while viewing someone else's account could show your own
  entries under their name** - and a new entry could then be saved to the wrong
  account. Switching between accounts quickly could also leave the previous
  account's entries on screen. The account named in the banner is now always
  the one you see and write to - until it has loaded you see the loading
  indicator - and "Retry" reloads everything that account needs.
- **A save that failed could still say "Saved".** The day view, the quick-add
  sheet and deleting an entry now tell you when something did not go through,
  and keep what you typed so you can try again. (Saving while offline still
  counts as saved - it syncs later, as before.)
- Pressing Enter or Ctrl+S twice in a row could save the same entry twice, and
  Ctrl+S on an empty day saved an empty entry.
- Leaving a day with unsaved changes - including with the arrow keys - threw the
  changes away without asking. ciphra now asks first.
- In someone else's account, the quick-add sheet and the day view offered a
  diary entry and a "private" switch. Those entries disappeared from your view
  after a reload while staying visible to others with access. Both options are
  now only offered in your own account.
- Entries added with the quick-add button between midnight and about 2 a.m.
  were filed under the previous day. The reports page, the journal's time filter
  and the "top triggers" card could be off by a day in the same hours.
- Changing an episode count with + / − in the reports table could be undone the
  next time you saved that day, and clicking quickly could lose clicks or create
  a second entry for the same day.
- Your vital targets from the setup wizard (a blood-pressure goal, say) were
  kept unencrypted in the browser and only on that one device. They are now
  stored encrypted with the rest of your profile, so they follow you to other
  devices; the old unencrypted copy is removed the next time you sign in.
  Logging out also removes the episode type you last picked in quick-add. The
  security documentation now lists every setting ciphra keeps in the browser.
- A doctor PDF exported for someone else's account drew their charts against
  your own vital targets. It now uses theirs.
- **"Revoke all" could fail without telling you** - and so could revoking a
  single invitation. You now see clearly when access was not removed, so you can
  try again. Creating an invitation or changing what it may see also reports a
  failure instead of silently stopping, and if your invitations cannot be
  loaded, ciphra says so rather than showing that there are none.
- Some error messages in Settings and in family sharing were shown in English
  whatever your language, and "last seen" used English abbreviations.
- The quick-add sheet now works with a keyboard and screen readers: it is
  announced as a dialog, keeps focus inside while open, closes with Escape, and
  returns you to the button that opened it.
- Mistyping your current password when changing your password or deleting your
  account signed you out of ciphra. It now just says the password is wrong.
- Signing in to a suspended account now says the account is suspended, instead
  of claiming the password is wrong.
- Editing a medication's dose used to rewrite every day you had already
  logged, as if you had always taken the new dose. Existing days now keep what
  was recorded for them; a genuine typo can still be corrected, and the app
  tells you that a correction applies to every day with that dose.
- Deleting a medication you had already logged against removed it from your
  reports and the PDF for your doctor. ciphra now offers to stop it instead,
  and says how many days would lose the name before you delete it anyway.
- A newly added daily medication counted as "taken" on every logged day of the
  report, including days before you started it. Adherence now only counts days
  on which the medication was part of your regimen.
- On a phone, a dialog taller than the screen was cut off at the top and bottom
  and could not be scrolled, and the bottom navigation bar covered its buttons.
- **Signing in with the right password could fail on a phone.** When you
  tapped the eye icon to check your password, the keyboard could quietly
  capitalize its first letter, autocorrect it or swap in curly quotes - so the
  password ciphra received was no longer the one you typed. Password fields now
  keep exactly what you type, and the login form tells your password manager
  which saved login to fill.
- A recovery or family code typed with a capital letter or a double space was
  accepted but then rejected as wrong. Codes now work however they are
  capitalized or spaced.
- **If you had entered the same medication twice - once per dose, because a
  dose change could not be recorded any other way - ciphra now offers to
  combine the two.** Settings points them out; *Combine* asks which dose came
  first and from which day the other one applied, shows the resulting history,
  and keeps every day you logged against either entry. Deleting one of them
  offers combining first.
- Changing a medication to the dose it already had recorded a meaningless
  "8 mg → 8 mg" step in its history. The dialog now says nothing would change,
  and such steps already saved no longer show up.

### Security
- **A deleted account's sign-ins stop working straight away, on every device.**
  They could still be accepted until they expired, up to a day later. Taking away
  admin rights now also takes effect on the next click rather than the next
  sign-in.
- **If ciphra's database briefly can't be reached, requests are refused, not
  waved through, and you stay signed in.** The server used to skip its sign-in
  check during such an outage - and signed out anyone who had ever changed or
  reset their password. The app now treats it like being offline.
- **An account suspended by an administrator stays suspended.** Signing in with
  the right password, or resetting it with the recovery code, used to lift the
  suspension; it now doesn't, and suspending an account also signs it out on
  every device. The automatic 15-minute lock after too many wrong passwords is
  unchanged: the right password still gets you in.
- **After a lockout has run out, one typo no longer locks you out again.** The
  failed-attempt count used to stay at its maximum, so the very next mistake
  started another 15 minutes. Several wrong attempts at the same moment are now
  also all counted.
- **If someone you share with deletes their ciphra account, their access is
  revoked** instead of the invitation becoming claimable again with the same
  code. Invite them again if they come back.
- **Two people using the same invitation at the same moment** can no longer
  both be told it worked. One gets it; the other is told it is already taken.
- If someone holds two of your invitations with different scopes, the narrower
  one now always applies, rather than whichever the server happened to read.
- Looking up a username's family invitations no longer gives away, through the
  reply alone, whether that person has any. The security model now says plainly
  what can still be learned about whether an account exists: registration tells
  you a name is taken, and a lockout tells you the account is real.
- IP addresses in the audit log are now shortened after 30 days and the entries
  deleted after 90 even while the server keeps running - this used to happen
  only when it restarted. IPv6 addresses are now shortened correctly; some used
  to be garbled instead. The security model also now spells out that the audit
  log records when documents are created, changed and deleted (never their
  content).
- Malformed requests that used to crash the server are refused cleanly, and one
  bad entry in a bulk import no longer fails the whole import.

## [1.3.0] - 2026-08-30

The first release under the 1.x line. ciphra has been serving real users since
0.1.0 in June; the version now says so. From here the SemVer rules in
[`docs/VERSIONING.md`](docs/VERSIONING.md) apply in full - in particular, a
breaking change bumps MAJOR rather than MINOR.

### Added
- ciphra is now published under the **GNU Affero General Public License v3.0**.
  You may run, study, change and share it. If you run a modified copy as a
  service, §13 obliges you to offer your own users its source.
- Every screen now links to the source code of the version you are actually
  looking at (footer → "Quellcode"). Operators of a modified copy point it at
  their own repository with `PUBLIC_SOURCE_URL`; unset, it links here.
- **You now choose what a family invitation may see.** When you create one, pick
  "everything except the diary" - which stays the default - or "everything,
  diary included". Some people want a relative to see the whole picture; others
  keep the diary to themselves, and both are now a choice rather than an
  assumption. You can change it later on any invitation you have already sent.
  The limit is enforced by the server, so an entry outside the scope is never
  sent to the other person at all. Narrowing an invitation stops further access;
  as with revoking, it cannot take back what was already downloaded.

### Fixed
- The account switcher in the header ("Ansicht") opened a dropdown that looked
  broken and, in dark mode, was close to unreadable. It now opens a proper
  ciphra menu that looks the same in both themes. If someone has shared their
  account with you, this is the control you use to switch between their data
  and your own.
- **Someone you gave family access to could read your diary and your locked
  entries.** The app said they couldn't - the banner on their screen even said
  how many entries were being kept back - but nothing was filtering them. Family
  access now shows only what you share: the diary and any entry you locked stay
  with you. If you have given someone access, their copy of those entries is
  removed from their device the next time they open ciphra.
- The diary offered a "private" switch that did nothing. Diary entries are never
  exported, whichever way it was set, while the switch claimed the entry would
  appear in the export for your doctor. The switch is gone from diary entries and
  says plainly that they stay private; it still works as before on day entries
  and note markers.

<!--
Pending entries are files in changelog.d/, one per change (changelog.d/README.md),
using these headings (omit empty ones); a release compiles them into a section:

### Added        - new capability (→ MINOR)
### Changed      - behaviour of something that already existed (→ MINOR/PATCH)
### Fixed        - a bug is gone (→ PATCH)
### Security     - a hardening or vulnerability fix (→ PATCH, or MAJOR if it changes the data contract)
### Deprecated   - still works, going away
### Removed      - gone (often → MAJOR)

Write for a user, not a commit log: "Reports export now offers a period
picker", not "add exportPeriods.ts".
-->

## [0.1.0] - 2026-06-11

Baseline: the first version tracked under this changelog. ciphra went live for
its first users on this date. Earlier history lives in the git log and the
`docs/` records; from here on, every user-visible change lands in a section
above.

### Added
- Zero-knowledge health tracking: client-side encryption, condition blueprints,
  daily logging, cohort-aware dashboard / calendar / journal / reports, the
  doctor PDF and CSV export, family sharing, recovery codes, epilepc migration,
  and the admin surface. (Established feature set - see
  [`docs/FEATURES.md`](docs/FEATURES.md).)

[Unreleased]: https://github.com/danileau/ciphra/compare/v1.7.0...HEAD
[1.7.0]: https://github.com/danileau/ciphra/releases/tag/v1.7.0
[1.6.1]: https://github.com/danileau/ciphra/releases/tag/v1.6.1
[1.6.0]: https://github.com/danileau/ciphra/releases/tag/v1.6.0
[1.5.7]: https://github.com/danileau/ciphra/releases/tag/v1.5.7
[1.5.6]: https://github.com/danileau/ciphra/releases/tag/v1.5.6
[1.5.5]: https://github.com/danileau/ciphra/releases/tag/v1.5.5
[1.5.4]: https://github.com/danileau/ciphra/releases/tag/v1.5.4
[1.5.3]: https://github.com/danileau/ciphra/releases/tag/v1.5.3
[1.5.2]: https://github.com/danileau/ciphra/releases/tag/v1.5.2
[1.5.1]: https://github.com/danileau/ciphra/releases/tag/v1.5.1
[1.5.0]: https://github.com/danileau/ciphra/releases/tag/v1.5.0
[1.4.0]: https://github.com/danileau/ciphra/releases/tag/v1.4.0
[1.3.0]: https://github.com/danileau/ciphra/releases/tag/v1.3.0
[0.1.0]: https://github.com/danileau/ciphra/releases/tag/v0.1.0
