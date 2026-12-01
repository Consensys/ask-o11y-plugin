# Tasks: Chat workspace and handoff

**Plan**: `plan.md`

**Spec**: `spec.md`

One commit per task. Gates from the plan's Global Constraints run before each commit.

| # | Task | Depends on | Done when |
|---|---|---|---|
| 1 | Session pinned/archived in the store and API | — | Store and handler tests pass; nil means "unchanged" |
| 2 | Session client and manager actions | 1 | Pin, rename and archive update the list without a refetch |
| 3 | Session rail grouped and actionable | 2 | Group test passes; pin, rename and archive appear in the menu |
| 4 | Workspace shell | — | Three columns wide, drawers narrow, chat never unmounts |
| 5 | Evidence canvas | 4 | Derivation test passes; report and panel survive a follow-up |
| 6 | Answer chrome | — | Three chips, raw behind a disclosure, fill-only suggestions |
| 7 | Composer mode, effort and context | — | Mode maps to skills, effort to model slots, attachments as chips |
| 8 | Grafana handoff | 7 | Codec test passes; valid payload shows chips, invalid shows one warning |
| 9 | Final verification | 1–8 | All gates, browser check, PR 281 closed |

## Order note

Tasks 1–3 are backend/client and independent of 4–8. Task 5 needs the pane from Task 4. Task 8 renders chips in the composer, so it lands after 7. Task 6 and 7 are independent of the rest and can run in parallel.

## Definition of done

- Scenarios 1–5 in the spec pass.
- SC-1 to SC-6 in the spec pass.
- PR 281 is closed with a superseded comment.
- No new runtime dependency; `plugin.json` gains only the link metadata.
