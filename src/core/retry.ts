/** Tries a download a few times: one dropped file should not stop the whole game from starting. */
export async function retry<T>(load: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await load(); } catch (error) {
      if (i === tries) throw error;
      await new Promise((r) => setTimeout(r, 400 * 2 ** i * (0.7 + Math.random() * 0.6)));
    }
  }
}
