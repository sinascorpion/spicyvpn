const { _electron: electron } = require('playwright');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'spicy-desktop-ui-'));
  const env = { ...process.env, SPICY_TEST_DIRECTORY: directory, SPICY_SMOKE: '1' }; delete env.ELECTRON_RUN_AS_NODE;
  const args = [path.resolve(__dirname, '..')];
  if (process.platform === 'linux') args.push('--password-store=gnome-libsecret');
  const application = await electron.launch({ executablePath: require('electron'), args, env, timeout: 30000 });
  const errors = [];
  try {
    const page = await application.firstWindow(); page.on('pageerror', error => errors.push(error.message));
    await page.getByRole('button', { name: 'English', exact: true }).click();
    assert.equal(await page.locator('#google-play').count(), 0);
    assert.equal(await page.locator('.sponsor-slot').count(), 3);
    await page.locator('#sponsor-slot-1').waitFor();
    assert.equal(await page.locator('#updates').count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, 'No vertical scroll');
    await page.locator('#advanced').click();
    await page.locator('#panel-content').getByRole('button', { name: 'Save Advanced Settings' }).waitFor();
    await page.locator('#panel [data-close]').click();
    await page.locator('#status').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('svg').length > 5);
    await page.locator('[data-view=routing]').click();
    assert.deepEqual(await page.locator('#panel-content label').allTextContents(), ['🇮🇷 Iran', '🇷🇺 Russia', '🇨🇳 China']);
    await page.locator('#panel [data-close]').click();
    await page.locator('[data-tab=custom]').click();
    await page.locator('#add').click();
    assert.deepEqual(await page.locator('#panel-content button').allTextContents(), ['Clipboard', 'File', 'Snip QR from Screen', 'QR from Clipboard', 'Proxy Chain', 'Manual']);
    await page.locator('#panel [data-close]').click();
    await page.locator('#add').click();
    await page.getByRole('button',{name:'Manual',exact:true}).click();
    await page.getByRole('button',{name:'Firefox',exact:true}).click();
    const form = page.locator('#panel-content form');
    await form.getByText('No Firefox accounts added yet.', {exact:true}).waitFor({timeout:25000});
    assert.ok(await form.getByLabel('Firefox email').isVisible());
    assert.equal(await form.getByLabel('Password').getAttribute('type'), 'password');
    await form.getByRole('button',{name:'Add account'}).click();
    assert.equal(await form.getByLabel('Firefox email').evaluate(el => el.validity.valueMissing || !el.value), true);
    await form.locator('select').selectOption('DE');
    await form.getByRole('button',{name:'Save Config'}).click();
    await page.locator('#panel').waitFor({state:'hidden',timeout:5000});
    await page.evaluate(() => window.spicy.call('import', 'socks5://127.0.0.1:1080#First', 'First'));
    await page.evaluate(() => window.spicy.call('import', 'socks5://127.0.0.1:1081#Second', 'Second'));
    await page.getByRole('heading', { name: 'Second' }).waitFor();
    await page.locator('#theme').click(); await page.waitForFunction(() => document.body.classList.contains('light'));
    await page.locator('#theme').click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'No horizontal overflow');
    assert.deepEqual(errors, []);
  } finally {
    await application.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await application.close().catch(() => {});
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exit(1); });
