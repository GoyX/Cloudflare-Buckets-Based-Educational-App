/** Waits until the splash screen has gone. A window that opens by itself would otherwise stand in front of it. */
export const afterSplash = () => new Promise<void>((resolve) => { if (document.documentElement.dataset.splash) addEventListener("ohs:splash", () => resolve(), { once: true }); else resolve(); });
