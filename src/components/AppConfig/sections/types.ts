/**
 * Save state for one settings section. The shell owns the state; a section
 * renders a `SectionSaveBar` from it.
 */
export interface SectionSaveState {
  /** True when the section's values differ from the saved settings. */
  dirty: boolean;
  status: 'idle' | 'saving' | 'saved' | 'error';
  /** Shown when status is 'error'. */
  error?: string;
  /** True when the section cannot be saved for a validation or permission reason. */
  disabled?: boolean;
  onSave: () => void;
}
