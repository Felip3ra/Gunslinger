import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from './helpers';

function userData(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gunslinger-e2e-'));
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, defaultProfile: 'builtin.cmd' }));
  return dir;
}
const terminalFocused = (page: Page): Promise<boolean> => page.evaluate(() => !!document.activeElement?.closest('[data-testid="active-terminal"]'));
const focusTerminal = (page: Page): Promise<void> => page.locator('[data-testid="active-terminal"] .xterm-helper-textarea').focus();

test('janela: o foco fica preso nela, Esc fecha só a de cima e o foco volta ao terminal', async () => {
  const { page, close } = await launchApp({ userData: userData() });
  try {
    await focusTerminal(page);
    await page.keyboard.press('Control+,');
    const settings = page.getByTestId('settings');
    await expect(settings.getByRole('tab', { name: 'Aparência' })).toBeFocused();

    // Seções pelo teclado.
    await page.keyboard.press('ArrowDown');
    await expect(settings.getByRole('tab', { name: 'Terminal e editor' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowUp');

    // Tab dá a volta sem sair da janela.
    for (let i = 0; i < 60; i++) await page.keyboard.press('Tab');
    expect(await settings.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    // Uma pergunta por cima: Esc fecha uma de cada vez.
    await settings.getByRole('button', { name: 'Restaurar cores padrão' }).click();
    await expect(page.getByTestId('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialog')).toHaveCount(0);
    await expect(settings).toBeVisible();
    await expect(settings.getByRole('button', { name: 'Restaurar cores padrão' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);
    await expect.poll(() => terminalFocused(page)).toBe(true);
  } finally {
    await close();
  }
});

test('janela aberta pela paleta devolve o foco ao terminal', async () => {
  const { page, close } = await launchApp({ userData: userData() });
  try {
    await focusTerminal(page);
    await page.keyboard.press('Control+p');
    await page.keyboard.type('gerenciar projetos');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('projects-list')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('projects-list')).toHaveCount(0);
    await expect.poll(() => terminalFocused(page)).toBe(true);
  } finally {
    await close();
  }
});

test('menu: setas e Esc pelo teclado, e fica dentro da janela', async () => {
  const { page, close } = await launchApp({ userData: userData() });
  try {
    await focusTerminal(page);
    await page.getByTestId('new-tab-menu-button').focus();
    await page.keyboard.press('Enter');
    const menu = page.getByTestId('new-tab-menu');
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem').first()).not.toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(page.getByTestId('new-tab-menu-button')).toBeFocused();

    await page.getByTestId('tab').first().click({ button: 'right' });
    const box = (await page.getByTestId('tab-menu').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tab-menu')).toHaveCount(0);
  } finally {
    await close();
  }
});
