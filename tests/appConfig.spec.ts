import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

async function openSettingsTab(page: Page, tabId: string) {
  await page.locator(`[data-testid="data-testid ac-settings-tab-${tabId}"]`).click();
}

test.describe('Runtime settings', () => {
  test('should save valid config and reject invalid token limits', async ({ appConfigPage, page }) => {
    await openSettingsTab(page, 'agent-runtime');

    const maxTokensInput = page.getByLabel('Max Total Tokens');
    const saveButton = page.getByRole('button', { name: /Save changes/i });

    // Reject value below minimum (1000)
    await maxTokensInput.clear();
    await maxTokensInput.fill('500');
    await expect(saveButton).toBeDisabled();

    // Reject value above maximum (1000000)
    await maxTokensInput.clear();
    await maxTokensInput.fill('1000001');
    await expect(saveButton).toBeDisabled();

    // Accept valid value and save
    await maxTokensInput.clear();
    await maxTokensInput.fill('75000');
    await expect(saveButton).toBeEnabled();

    const saveResponse = appConfigPage.waitForSettingsResponse();
    await saveButton.click();
    await expect(saveResponse).toBeOK();
  });

  test('should return to the active settings tab after saving', async ({ appConfigPage, page }) => {
    void appConfigPage;
    await openSettingsTab(page, 'agent-runtime');

    const maxTokensInput = page.getByLabel('Max Total Tokens');
    // The first test already saved 75000, so use a different value to make the
    // section dirty and enable its Save control.
    await maxTokensInput.fill('80000');

    const saveButton = page.getByRole('button', { name: /Save changes/i });
    await expect(saveButton).toBeEnabled();

    const saveResponse = appConfigPage.waitForSettingsResponse();
    await saveButton.click();
    await expect(saveResponse).toBeOK();

    // A save keeps the section open and does not reload the page.
    await expect(page.locator('[data-testid="data-testid ac-settings-tab-panel-agent-runtime"]')).toBeVisible();
    await expect(page.getByRole('region', { name: /approval and execution/i })).toBeVisible();
    await expect(page).toHaveURL(/#agent-runtime$/);
    await expect(saveButton).toBeDisabled();
  });
});

test.describe('MCP Server Management', () => {
  test('should add, configure, and remove MCP servers', async ({ appConfigPage, page }) => {
    void appConfigPage;
    await openSettingsTab(page, 'mcp');

    const addButton = page.locator('[data-testid="data-testid ac-add-mcp-server"]');
    await expect(addButton).toBeVisible();

    const removeButtons = page.locator('[data-testid^="data-testid ac-mcp-server-remove-"]');
    const initialCount = await removeButtons.count();

    // Add a server
    await addButton.click();
    await expect(removeButtons).toHaveCount(initialCount + 1);
    await expect(page.getByText('New MCP Server').first()).toBeVisible();

    // Configure name and URL
    const nameInput = page.locator('[data-testid^="data-testid ac-mcp-server-name-"]').last();
    await nameInput.clear();
    await nameInput.fill('E2E Test Server');
    await expect(page.getByText('E2E Test Server').first()).toBeVisible();

    const urlInput = page.locator('[data-testid^="data-testid ac-mcp-server-url-"]').last();
    await urlInput.fill('https://test-mcp.example.com');

    // Change server type (Grafana Combobox component)
    // Grafana Combobox exposes the selected label as the input value.
    // Menu options are portaled to the page root as role="option".
    // Scope to the last MCP server card to avoid matching unrelated dropdowns.
    const serverCard = page
      .locator('[data-testid^="data-testid ac-mcp-server-"]')
      .filter({ has: page.locator('[data-testid^="data-testid ac-mcp-server-name-"]') })
      .last();
    const typeCombobox = serverCard.getByRole('combobox');
    await expect(typeCombobox).toHaveValue('Streamable HTTP');
    await typeCombobox.click();
    await page.getByRole('option', { name: 'SSE', exact: true }).click();
    await expect(typeCombobox).toHaveValue('SSE');
    await typeCombobox.click();
    await page.getByRole('option', { name: 'Streamable HTTP', exact: true }).click();
    await expect(typeCombobox).toHaveValue('Streamable HTTP');

    // Save button should be enabled
    const saveMcpButton = page.locator('[data-testid="data-testid ac-save-mcp-servers"]');
    await expect(saveMcpButton).toBeEnabled();

    // Remove the server
    await removeButtons.last().click();
    await expect(removeButtons).toHaveCount(initialCount);
  });

  test('should show "Unnamed Server" when name is cleared', async ({ appConfigPage, page }) => {
    void appConfigPage;
    await openSettingsTab(page, 'mcp');

    const addButton = page.locator('[data-testid="data-testid ac-add-mcp-server"]');
    await addButton.click();

    const nameInput = page.locator('[data-testid^="data-testid ac-mcp-server-name-"]').last();
    await nameInput.clear();
    await nameInput.blur();

    await expect(page.getByText('Unnamed Server')).toBeVisible();
  });
});

test.describe('Prompt Templates', () => {
  test('should display the base system prompt editor', async ({ appConfigPage, page }) => {
    void appConfigPage;
    await openSettingsTab(page, 'prompts');

    await expect(page.locator('[data-testid="data-testid ac-settings-tab-panel-prompts"]')).toBeVisible();

    await expect(page.locator('[data-testid="ac-prompt-system-edit-button"]')).toBeVisible();
    // Domain workflows moved to skills; the investigation/performance
    // editors were removed with the skills system.
    await expect(page.locator('[data-testid="ac-prompt-investigation-edit-button"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="ac-prompt-performance-edit-button"]')).toHaveCount(0);
  });

  test('should open editor modal with working controls', async ({ appConfigPage, page }) => {
    void appConfigPage;
    await openSettingsTab(page, 'prompts');

    await page.locator('[data-testid="ac-prompt-system-edit-button"]').click();
    await expect(page.getByRole('heading', { name: 'Edit System Prompt' })).toBeVisible();

    const textarea = page.locator('[data-testid="ac-prompt-system-textarea"]');
    const saveButton = page.locator('[data-testid="ac-prompt-system-save-button"]');
    const resetButton = page.locator('[data-testid="ac-prompt-system-reset-button"]');

    await expect(textarea).toBeVisible();

    // No changes yet: save disabled, reset disabled (using default)
    await expect(saveButton).toBeDisabled();
    await expect(resetButton).toBeDisabled();

    // Edit prompt: save becomes enabled, reset becomes enabled
    await textarea.fill('Custom system prompt for testing');
    await expect(saveButton).toBeEnabled();
    await expect(resetButton).toBeEnabled();
    await expect(page.getByText(/\d+ \/ 15000 characters/)).toBeVisible();

    // Reset to default: both buttons disabled again
    await resetButton.click();
    await expect(saveButton).toBeDisabled();
    await expect(resetButton).toBeDisabled();

    // Dismiss modal via close button
    await page.locator('[aria-label="Close"]').click();
    await expect(page.getByRole('heading', { name: 'Edit System Prompt' })).not.toBeVisible();
  });
});
