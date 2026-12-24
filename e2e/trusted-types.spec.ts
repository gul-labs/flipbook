import { expect, test } from '@playwright/test';
import type { PageFlip } from '@gullabs/flipbook-core';

/**
 * `Content-Security-Policy: require-trusted-types-for 'script'` makes every
 * HTML-string sink throw. The engine built its own boxes with
 * `insertAdjacentHTML`, so a site enforcing it could not load a book at all.
 */
test('a book loads, turns and reloads where markup strings are refused', async ({ page }) => {
  await page.goto('/?reducedMotion=0');
  await expect(page.locator('body[data-ready="1"]')).toBeAttached();

  const seen = await page.evaluate(() => {
    const { flipbook } = window as unknown as { flipbook: PageFlip };
    const Engine = flipbook.constructor as typeof PageFlip;
    flipbook.destroy();

    const policy = document.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "require-trusted-types-for 'script'";
    document.head.append(policy);
    let enforced = false;
    try {
      document.createElement('div').insertAdjacentHTML('beforeend', '<i></i>');
    } catch {
      enforced = true;
    }

    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const leaves = [1, 2, 3].map((n) => {
      const leaf = document.createElement('div');
      leaf.textContent = `page ${n}`;
      return leaf;
    });
    const book = new Engine(host, { width: 300, height: 400, flippingTime: 0 });
    book.loadFromHTML(leaves);
    const turned = book.flipNext();
    book.updateFromHtml(leaves.slice(0, 2));
    return { enforced, turned, pages: book.getPageCount() };
  });

  // Without enforcement the rest proves nothing.
  expect(seen).toEqual({ enforced: true, turned: true, pages: 2 });
});
