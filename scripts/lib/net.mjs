// Every network call of the automation: a time limit, and two more tries when the line drops or the server stumbles.
export async function net(url, init = {}, { tries = 3, timeout = 30000, read = (r) => r } = {}) {
  for (let n = 1; ; n++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
      if (r.status >= 500 && n < tries) { await r.body?.cancel(); throw new Error(`server answered ${r.status}`); }
      return await read(r);
    } catch (e) {
      if (n >= tries) throw e;
      await new Promise((ok) => setTimeout(ok, 1500 * n));
    }
  }
}
