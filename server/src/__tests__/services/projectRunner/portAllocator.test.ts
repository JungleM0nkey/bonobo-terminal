import { describe, test, expect, beforeEach } from "bun:test";
import { createPortAllocator } from "../../../services/projectRunner/portAllocator.js";

describe("portAllocator", () => {
	let allocator: ReturnType<typeof createPortAllocator>;

	beforeEach(() => {
		allocator = createPortAllocator({ start: 5000, end: 5010 });
	});

	test("allocate returns a value in range and reserves it", () => {
		const port = allocator.allocate();
		expect(port).not.toBeNull();
		expect(port).toBeGreaterThanOrEqual(5000);
		expect(port).toBeLessThanOrEqual(5010);
		expect(allocator.isReserved(port!)).toBe(true);
	});

	test("preferred is honored if free", () => {
		const port = allocator.allocate(5005);
		expect(port).toBe(5005);
		expect(allocator.isReserved(5005)).toBe(true);
	});

	test("preferred falls back to sweep if taken", () => {
		allocator.allocate(5005);
		const port = allocator.allocate(5005);
		expect(port).not.toBe(5005);
		expect(port).not.toBeNull();
		expect(allocator.isReserved(port!)).toBe(true);
	});

	test("returns null when range exhausted", () => {
		const ports = [];
		for (let i = 0; i < 11; i++) {
			const port = allocator.allocate();
			if (port !== null) ports.push(port);
		}
		const nextPort = allocator.allocate();
		expect(nextPort).toBeNull();
	});

	test("release returns the port to the pool", () => {
		const port = allocator.allocate(5003);
		expect(port).toBe(5003);
		expect(allocator.isReserved(5003)).toBe(true);
		allocator.release(5003);
		expect(allocator.isReserved(5003)).toBe(false);
		const reusedPort = allocator.allocate(5003);
		expect(reusedPort).toBe(5003);
	});
});
