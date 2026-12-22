import { existsSync } from 'node:fs';

const SYSTEM_BROWSERS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];

type Browser = { close(): Promise<void>; newPage(): Promise<{ goto(url: string): Promise<unknown> }> };

/** Açık tarayıcı yokken ekran görüntüsü almak için görünmez Chromium (playwright-core). */
export class HeadlessViewer {
  private browser: Browser | null = null;
  private starting: Promise<void> | null = null;

  constructor(private url: () => string) {}

  ensure(): Promise<void> {
    if (this.browser) return Promise.resolve();
    if (!this.starting) {
      this.starting = this.start().finally(() => {
        this.starting = null;
      });
    }
    return this.starting;
  }

  private async start() {
    let pw: { chromium: { launch(opts: object): Promise<Browser> } };
    try {
      pw = (await import('playwright-core' as string)) as typeof pw;
    } catch {
      throw new Error(
        `Açık izleyici yok ve playwright-core kurulu değil. Tarayıcıda ${this.url()} adresini aç ya da \`npm install\` ile opsiyonel bağımlılıkları kur.`,
      );
    }
    const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'];
    const attempts: object[] = [];
    if (process.env.BARM3_CHROMIUM) attempts.push({ executablePath: process.env.BARM3_CHROMIUM });
    attempts.push({}, { channel: 'chrome' }, { channel: 'msedge' });
    // Paket yöneticisiyle kurulmuş tarayıcılar (ör. uzak Linux ortamlarında /usr/bin/chromium)
    for (const p of SYSTEM_BROWSERS) if (existsSync(p)) attempts.push({ executablePath: p });
    const errors: string[] = [];
    for (const extra of attempts) {
      try {
        this.browser = await pw.chromium.launch({ headless: true, args, ...extra });
        break;
      } catch (e) {
        errors.push((e as Error).message.split('\n')[0]);
      }
    }
    if (!this.browser)
      throw new Error(
        `Headless tarayıcı başlatılamadı. Tarayıcıda ${this.url()} adresini aç, ya da BARM3_CHROMIUM ile Chrome yolunu ver. (${errors.join(' | ')})`,
      );
    const page = await this.browser.newPage();
    await page.goto(this.url() + '?headless=1');
  }

  async close() {
    await this.browser?.close().catch(() => {});
    this.browser = null;
  }
}
