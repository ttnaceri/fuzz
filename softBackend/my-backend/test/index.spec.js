import {
	env,
	createExecutionContext,
	waitOnExecutionContext,
	SELF,
} from "cloudflare:test";
import { describe, it, expect } from "vitest";
import worker from "../src";

describe("Worker fallback", () => {
	it("returns not found for an unregistered root path (unit style)", async () => {
		const request = new Request("http://example.com");
		// Create an empty context to pass to `worker.fetch()`.
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		// Wait for all `Promise`s passed to `ctx.waitUntil()` to settle before running test assertions
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(404);
		expect(await response.text()).toMatchInlineSnapshot(`"404 Not Found"`);
	});

	it("returns not found for an unregistered root path (integration style)", async () => {
		const response = await SELF.fetch("http://example.com");
		expect(response.status).toBe(404);
		expect(await response.text()).toMatchInlineSnapshot(`"404 Not Found"`);
	});
});

describe("download speed test endpoint", () => {
	it("returns an uncached binary sample within the supported size limit", async () => {
		const response = await worker.fetch(
			new Request("https://fuzz.test/fuzz/api/speed-test?bytes=65536"),
			env,
			createExecutionContext(),
		);

		expect(response.status).toBe(200);
		expect(response.headers.get("Cache-Control")).toContain("no-store");
		expect((await response.arrayBuffer()).byteLength).toBe(65536);
	});

	it("rejects samples outside the supported size limit", async () => {
		const response = await worker.fetch(
			new Request("https://fuzz.test/fuzz/api/speed-test?bytes=1024"),
			env,
			createExecutionContext(),
		);

		expect(response.status).toBe(400);
	});
});
