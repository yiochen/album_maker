import { makePage, swipeStage, test } from './fixtures';

// Temporary: finds out why a tap right after a swipe is lost on CI.
for (const wait of [0, 100, 400, 1000]) for (const speed of ['fast', 'slow-end']) {
  test(`diagnose wait${wait} ${speed}`, async ({ mobilePage: page }) => {
    await makePage(page, [0], 'one-image-full-bleed');
    await page.evaluate(() => {
      const w = window as unknown as { log: string[] };
      w.log = [];
      for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'click', 'contextmenu', 'scroll', 'lostpointercapture'])
        window.addEventListener(t, (e) => w.log.push(`${Math.round(performance.now())} ${t} ${(e.target as HTMLElement).dataset?.testid ?? (e.target as HTMLElement).className}`), true);
      new MutationObserver(() => { const o = `sheet ${!!document.querySelector('[data-testid=mobile-layout-sheet]')}`; if (w.log.at(-1) !== o) w.log.push(o); }).observe(document.body, { childList: true, subtree: true });
    });
    if (speed === 'fast') await swipeStage(page, 'left');
    else {
      const s = await page.context().newCDPSession(page);
      const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) => s.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: 415 }] });
      await send('touchStart', 296);
      for (let x = 290; x >= 116; x -= 20) await send('touchMove', x);
      await page.waitForTimeout(150);
      await send('touchMove', 116);
      await send('touchEnd');
    }
    if (wait) await page.waitForTimeout(wait);
    await page.getByTestId('mobile-tool-layout').tap();
    await page.waitForTimeout(1000);
    console.log(`DIAG wait${wait} ${speed} | ` + (await page.evaluate(() => (window as unknown as { log: string[] }).log)).join(' | '));
  });
}
