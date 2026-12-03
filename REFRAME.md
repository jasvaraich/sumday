# Reframe — SumDay

A working note for planning, not part of the app. Nothing in `index.html` links to it, nothing
reads it at runtime, and the worker does not precache it: it is here so that a change to SumDay is
decided in the vocabulary the problem already has a name in, instead of being invented from scratch.

Read it before choosing what to build next, and when a plan drifts — they are the words the plan is
argued in, not a description of the app for anyone using it. The code references below (`ledger.js`
lines above all) are where the shape was found and drift as the files move; the words do not.

---

## What the skill is

The **reframe** skill (`cursor/plugins`, path `pstack/skills/reframe/SKILL.md`) is a 40-line
procedure: name the expert vocabulary for what you're building, borrow the words from fields that
already solved that shape of problem, then describe the thing again in those words. It runs only
when you invoke it (`disable-model-invocation: true`, i.e. `/reframe`), never automatically.

Skills do not install into a chat from a repo path — here they come as MCP servers and integrations —
so this was the procedure run by hand against the actual files: `ledger.js`, `parser.js`,
`storage.js`, `vault.js`, `backup.js`, `app.js`, `index.html`, the commit log, and the description
in `index.html` ("SumDay — one number per day, money in minus money out").

Rule the skill insists on, and it bit twice: every link was opened. Two citations could not be
confirmed and were cut — there is no readable Wikipedia page at `Event_sourcing`, and the Ink & Switch
local-first essay URL now returns nothing to a text reader. Each was replaced with a source that does
use the term that way (Fowler's Event Sourcing page, Wikipedia's Local-first software).

---

## 0. Which problem is this

The description could name three different projects, and the vocabulary differs for each:

| It could be | The one term that names it | The sign that tells it apart |
| --- | --- | --- |
| A daily cash-flow view: what a day cost against what it earned, and how long the money lasts | **burn rate / runway** | You want to look *forward*: "can I afford this", "how many days left" |
| An allocation engine that turns lump sums into per-day rates | **recognition schedule** | You care that the shares add up *exactly* and that months close |
| An ingestion pipeline that gets a card statement into structured rows | **OCR to structured extraction** | The hard part is capture; the numbers are just a consequence |

**Picked: the daily cash-flow view, with the allocation engine as its machinery.** The ledger's own
comment justifies itself that way — "so a day answers 'am I up or down today' instead of spiking on
payday and starving for the next thirteen days" (`ledger.js:18-21`) — and the 369-line reader exists
to feed that number, not to be the product. The vocabulary below is aimed there. If the real goal is
capture, terms 9 and 10 matter and the rest are scaffolding.

---

## 1. The words, ranked by how much each changes what gets built

**1. Basis of accounting** — which moment a figure is counted in: when the money moved (cash) or on
the day it belongs to (accrual).
*Names:* the whole card. Your day number is accrual; your ledger only records cash events.
*Precedent:* https://en.wikipedia.org/wiki/Basis_of_accounting
*Ask:* "Add a cash-basis view beside the accrual number — what actually moved on each day — with no
change to the stored data."

**2. Matching principle** — a cost belongs to the days it buys, not the day it was paid; the split is
a recognition schedule.
*Names:* `incomeShare`, `expenseShare`, `coversDays`, the whole "spread" idea.
*Precedent:* https://en.wikipedia.org/wiki/Matching_principle
*Ask:* "Generate the schedule from a rule — amount, period, anchor day — instead of typing 14 days
each time, and show how many days ahead are already covered."

**3. Event sourcing** — store the changes as an append-only log and compute today's state from it,
instead of overwriting one document.
*Names:* the single JSON document in `storage.js`, undo-by-snapshot in `app.js`, the vault mirroring
the whole file.
*Precedent:* https://martinfowler.com/eaaDev/EventSourcing.html — which also notes an account is
itself an example of event sourcing.
*Ask:* "Make the ledger an append-only journal with derived day totals, so undo is real history and a
restore merges by event id instead of replacing."

**4. Idempotence (idempotency key)** — running the same import twice leaves the same ledger as
running it once.
*Names:* `fingerprintOf`, `mergeTransactions`, the "already recorded" count.
*Precedent:* https://en.wikipedia.org/wiki/Idempotence
*Ask:* "Give rows an id that doesn't come from their editable content, and prove with a test that
re-import, re-restore and vault restore each add nothing."

**5. Optimistic concurrency control** — read the version tag, write only if nothing changed since;
on a mismatch, retry from fresh data.
*Names:* `vaultWrite`'s read-sha-then-PUT, the 409/422 message "the vault changed while it was being
saved".
*Precedent:* https://en.wikipedia.org/wiki/Optimistic_concurrency_control
*Ask:* "Turn the vault write into a compare-and-swap with retry, then a three-way merge by
idempotency key, instead of last-writer-wins over the whole file."

**6. Local-first software** — the device holds the authoritative copy and sync is a background
reconciliation, not a dependency.
*Names:* "Everything stays on this phone", the vault as an optional backup, the service worker.
*Precedent:* https://en.wikipedia.org/wiki/Local-first_software
*Ask:* "Make SumDay local-first on purpose: state the sync model, the conflict rule for two phones,
and ask the browser for a persistent-storage grant."

**7. Largest remainder method (Hamilton apportionment)** — divide, then give the leftover units to
the parts with the largest remainders, so the parts sum to the whole exactly.
*Names:* `shareAcrossDays` — divide, then hand leftover cents to the first days (`ledger.js:109-118`).
*Precedent:* https://en.wikipedia.org/wiki/Largest_remainder_method
*Ask:* "Apportion by largest remainder rather than by position, and add a property test that every
schedule sums to its amount for every amount and day count up to 400."
(With equal daily shares the two rules coincide on exactness — the term is worth having for the
property it names, not for a behaviour change.)

**8. Plain date (`Temporal.PlainDate`)** — a calendar date with no time and no zone attached.
*Names:* the "YYYY-MM-DD in local time" invariant, `dayKey`, and the parser's reference date.
*Precedent:* https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal/PlainDate
*Ask:* "Write the invariant down once — every date in the model is a plain date, and the only instant
is the importer's reference time — then find every place `new Date()` leaks into the model."

**9. Provenance** — for each stored value, what it was read from and by which process, so it can be
checked later.
*Names:* `dateSource` ("read 'Sunday'"), the `amount`/`date`/`dropped` badges on the raw lines,
"Read in this page: the image is never uploaded".
*Precedent:* https://www.w3.org/TR/prov-overview/
*Ask:* "Generalize `dateSource` to per-field provenance with a confidence, and state the rule for
when the app must ask instead of guess."

**10. Burn rate (with runway)** — the rate money leaves per unit of time, and how long it lasts at
that rate.
*Names:* the day net, the week strip and the month calendar; the label "one number per day".
*Precedent:* https://en.wikipedia.org/wiki/Burn_rate
*Ask:* "Show burn rate and runway from the series you already compute — the mean of the last N days,
and the first day the running balance crosses zero — no new data model."

**11. Reconciliation** — two independent records of the same money compared until they agree, with
every difference explained.
*Names:* the import's "N already recorded", the vault's Restore, the tab-separated copy for a sheet.
Absent: comparing the card statement's month total to the ledger's.
*Precedent:* https://en.wikipedia.org/wiki/Reconciliation_(accounting)
*Ask:* "Add a reconciliation view: what the card says the month came to against what the ledger has,
with the unmatched rows listed."

---

## 2. Fields that solved this shape under other names

**Cost accounting — absorption.** A lump cost is spread over the units that consumed it through a
rate, and at period end you compare applied against actual and book the difference.
*Carries over:* the arithmetic is identical (rent ÷ 30 → one rate per day), and their failure modes
have names: the late-cheque hole is under-absorption, the leftover cents are rounding variance.
*Breaks:* the unit is a day nobody counted, there is no product to price and no inventory — so a
variance is not an error to book but a month the schedule did not cover.
*Terms that come back:* allocation base, overhead rate, applied vs actual, over/under-absorption,
period-end close.

**Subscription billing — proration and deferred revenue.** Money arrives on a date and covers a
period; a change mid-period yields a prorated amount; periods are anchored to the day the money first
arrived (their `periodDays` month rule is exactly a billing anchor). The per-day slices are a revenue
schedule, and a column of them across months is a deferred-revenue waterfall.
*Carries over:* anniversary anchoring, proration, and the difference between billed and recognized.
*Breaks:* billing runs from contracts and invoices with customers; SumDay has one user, no invoices,
and a paycheque's "deferred revenue" is owed to nobody.
*Terms that come back:* proration, billing anchor, revenue schedule, deferred-revenue waterfall,
unbilled vs billed.

**Distributed version control.** Two copies edited offline, a version id per copy, a check that the
base moved, then a merge rather than a replace.
*Carries over:* the sha-guarded write in `vault.js` is a merge base in all but name, and the whole
app is trivially a "two devices, one file" system.
*Breaks:* a text merge means nothing for money. Two phones that each added a row should union by
idempotency key; the same row edited on both needs a written rule, not an algorithm.
*Terms that come back:* merge base, three-way merge, tombstone, replayed log, last-writer-wins.

---

## 3. What wasn't mentioned and should be

1. **The cash-basis twin does not exist.** You can never see the day the money actually moved. With a
   card, that is the day the bill lands — the one day of the month that can actually hurt.
2. **Relative dates make row identity time-dependent.** `parseTransactions(lines, new Date())`
   resolves "3 hours ago" and "Sunday" against the moment of import. Two screenshots of the same list
   taken hours or days apart can date the same purchase differently, produce different fingerprints,
   and record it twice. This is the sharpest thing in the app to fix, and the fingerprint design
   cannot catch it because the identity is derived from the very field that drifted.
3. **Currencies are added together as if 1:1.** `dayTotals` sums `shareCents` across rows with
   different `currencyCode`, and `currency()` then formats everything in whichever currency appeared
   first. One euro charge poisons the whole month's number.
4. **"Your part" is not a claim.** `shareCents` lowers what the day cost but records nothing owed
   back. A $40 dinner where your part is 0 reads as a day that cost nothing.
5. **The vault is a mirror, not a sync.** Whole document, last write wins, guarded only by an
   empty-phone check that depends on a stored `lastSavedAt`. And every app open schedules a push, so
   launches that changed nothing still commit.
6. **The store can be taken away.** One localStorage key, no persistence grant requested. iOS can
   clear script-writable storage for sites not added to the Home Screen; for a money ledger that
   deserves `navigator.storage.persist()` and an honest "saved N days ago".
7. **The future is a vacuum.** Income stops contributing after its last covered day, so every day
   beyond the last cheque reads as pure spending. There is an accrual past and no horizon.

---

## 4. The description, rewritten

> SumDay is a local-first daily ledger for one person, kept on the phone. Every card charge is a cash
> event on a plain date. Every paycheque, rent and insurance bill is a recognition schedule: an amount
> apportioned by largest remainder across the days it covers, so each day carries a rate instead of a
> spike, and every schedule sums to its amount exactly. Imports are idempotent — rows carry an
> idempotency key, so the same screenshot, backup or vault file can be replayed without adding a row —
> and every field the reader parsed keeps its provenance, down to the words a date was read from.
> The document lives on the device and is mirrored to a git blob under optimistic concurrency; that
> mirror is a backup, not a sync. The number on screen is a burn rate: what a day earned against what
> it cost, per day, with a runway.

One line, the same thing:

> **SumDay — one accrual number per day, apportioned from the money that moved, so the only question
> it answers is whether you can afford this.**

---

## 5. What this buys, in one list

The vocabulary buys four asks that the current description cannot make precisely: a **cash-basis
view** beside the accrual number; **schedules generated from rules** with a stated coverage horizon;
an **idempotent import that survives time drift**, tested; and a **vault that merges** instead of
replacing. Terms 1–5 carry those four; terms 6–11 are the language for the edges (two phones, multi
currency, provenance of a guessed date).
