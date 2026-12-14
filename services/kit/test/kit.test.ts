import { describe, expect, it, vi } from "vitest";
import { log, Queue, RateLimiter, Semaphore } from "../src/index.js";

describe("service kit", () => {
  it("rate limiter allows a burst then refills", () => {
    const rl = new RateLimiter(60, 2);
    expect(rl.take("a", 0)).toBe(true);
    expect(rl.take("a", 0)).toBe(true);
    expect(rl.take("a", 0)).toBe(false);
    expect(rl.take("b", 0)).toBe(true);
    expect(rl.take("a", 1000)).toBe(true);
  });
  it("log redacts secret-looking fields", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    log("info", "x", { jwt: "eyJ.secret", salt: "123", inputs: {}, issuer: "ok" });
    const line = String(spy.mock.calls[0]?.[0]);
    spy.mockRestore();
    expect(line).not.toContain("eyJ.secret");
    expect(line).not.toContain("123");
    expect(line).toContain('"issuer":"ok"');
  });
  it("queue runs jobs one at a time, even after a failure", async () => {
    const q = new Queue();
    const order: number[] = [];
    const a = q.run(async () => { await new Promise((r) => setTimeout(r, 20)); order.push(1); });
    const b = q.run(async () => { throw new Error("x"); });
    const c = q.run(async () => { order.push(3); });
    await a; await expect(b).rejects.toThrow("x"); await c;
    expect(order).toEqual([1, 3]);
  });
  it("semaphore caps concurrency", async () => {
    const s = new Semaphore(2);
    let active = 0, max = 0;
    await Promise.all([1, 2, 3, 4, 5].map(() => s.run(async () => {
      active++; max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    })));
    expect(max).toBe(2);
  });
});
