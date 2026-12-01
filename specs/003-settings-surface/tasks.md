# Tasks: Settings surface rework

**Plan**: `plan.md`

**Spec**: `spec.md`

Each task ships on its own commit. The gates in the plan's Global Constraints run before each commit.

| # | Task | Depends on | Done when |
|---|---|---|---|
| 1 | Plugin settings store | — | `src/services/pluginSettings.test.ts` green; seed is idempotent |
| 2 | App and AppConfig use the store | 1 | `App.test.tsx` proves a store change reaches `Home`, and a later boot seed does not overwrite it |
| 3 | `SettingsCard` and `SectionSaveBar` | — | Both component tests green; `SectionSaveState` exported |
| 4 | Characterization inventory test | — | The seven per-tab inventories pass before any extraction |
| 5 | Save in place, no reload | 1, 3 | No `location.reload` on save; success, failure, other-tab and secret-header cases green |
| 6 | Extract Display and Runtime | 3, 4, 5 | Sections render from their own files; `maxTotalTokens` is in Runtime; hash restore still works |
| 7 | Extract MCP servers | 3, 4, 5 | Three cards, empty state, every existing MCP test green |
| 8 | Extract Service graph | 3, 4, 5 | Two cards plus the action row; existing tests green |
| 9 | Action-driven sections | 3, 4 | Skills, Workflows and System prompt render no duplicate heading and no shell Save |
| 10 | Final verification | 1–9 | `grep location.reload` empty; `grep -c "activeTab ==="` returns 0; all gates green; browser check done |

## Order note

Tasks 1, 3 and 4 have no dependency on each other and can run in parallel if the executor supports it. Task 5 must land before any extraction, so the save behaviour is proved on the single file before the code splits.

## Definition of done

- `spec.md` Success Criteria SC-1 to SC-7 all pass.
- No new `jsonData` key, no Go change, no route, no dependency.
- PR body carries the standards question table from `.github/llm-review-questions.json`.
