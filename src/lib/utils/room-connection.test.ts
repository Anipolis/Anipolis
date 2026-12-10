import { describe, expect, it } from "vitest";
import {
	createRoomConnectionState,
	deriveRoomConnectionPhase,
	isRoomUpdateStale,
	isRoomUpdateStopped,
	ROOM_LIVE_STALE_AFTER_MS,
	type RoomConnectionEvent,
	type RoomConnectionState,
	reduceRoomConnection,
} from "./room-connection";

function apply(events: RoomConnectionEvent[], initial = createRoomConnectionState()): RoomConnectionState {
	return events.reduce(reduceRoomConnection, initial);
}

describe("reduceRoomConnection", () => {
	it("tracks realtime subscribe statuses", () => {
		expect(apply([{ type: "realtime", status: "SUBSCRIBED" }]).realtime).toBe("subscribed");
		expect(apply([{ type: "realtime", status: "CHANNEL_ERROR" }]).realtime).toBe("reconnecting");
		expect(apply([{ type: "realtime", status: "TIMED_OUT" }]).realtime).toBe("reconnecting");
		expect(apply([{ type: "realtime", status: "CLOSED" }]).realtime).toBe("closed");
	});

	it("records fetch outcomes and resets the failure streak on success", () => {
		const failing = apply([
			{ type: "fetch_start" },
			{ type: "fetch_failure", at: 1_000 },
			{ type: "fetch_start" },
			{ type: "fetch_failure", at: 2_000 },
		]);
		expect(failing.fetching).toBe(false);
		expect(failing.consecutiveFailures).toBe(2);
		expect(failing.lastFailureAt).toBe(2_000);
		expect(failing.lastSuccessAt).toBeNull();

		const recovered = apply([{ type: "fetch_start" }, { type: "fetch_success", at: 3_000 }], failing);
		expect(recovered.consecutiveFailures).toBe(0);
		expect(recovered.lastSuccessAt).toBe(3_000);
		expect(recovered.lastFailureAt).toBe(2_000);
	});

	it("tracks online/offline and resets on manual reconnect", () => {
		const offline = apply([{ type: "realtime", status: "SUBSCRIBED" }, { type: "offline" }]);
		expect(offline.online).toBe(false);
		const back = apply([{ type: "online" }, { type: "fetch_failure", at: 10 }, { type: "reconnect" }], offline);
		expect(back.online).toBe(true);
		expect(back.realtime).toBe("idle");
		expect(back.consecutiveFailures).toBe(0);
	});

	it("does not mutate the previous state", () => {
		const before = createRoomConnectionState();
		const after = reduceRoomConnection(before, { type: "fetch_success", at: 5 });
		expect(before.lastSuccessAt).toBeNull();
		expect(after.lastSuccessAt).toBe(5);
	});
});

describe("deriveRoomConnectionPhase", () => {
	const now = 100_000;

	it("starts as connecting and becomes connected once subscribed", () => {
		expect(deriveRoomConnectionPhase(createRoomConnectionState(), now)).toBe("connecting");
		expect(deriveRoomConnectionPhase(apply([{ type: "realtime", status: "SUBSCRIBED" }]), now)).toBe("connected");
	});

	it("reports reconnecting while realtime retries and polling when realtime is closed or never joined", () => {
		expect(deriveRoomConnectionPhase(apply([{ type: "realtime", status: "CHANNEL_ERROR" }]), now)).toBe(
			"reconnecting",
		);
		expect(deriveRoomConnectionPhase(apply([{ type: "realtime", status: "CLOSED" }]), now)).toBe("polling");
		expect(deriveRoomConnectionPhase(apply([{ type: "fetch_success", at: now - 1_000 }]), now)).toBe("polling");
	});

	it("prioritises offline, then fetch failures, then staleness over the realtime link", () => {
		const healthy: RoomConnectionEvent[] = [
			{ type: "realtime", status: "SUBSCRIBED" },
			{ type: "fetch_success", at: now - 1_000 },
		];
		expect(deriveRoomConnectionPhase(apply([...healthy, { type: "offline" }]), now)).toBe("offline");
		expect(deriveRoomConnectionPhase(apply([...healthy, { type: "fetch_failure", at: now }]), now)).toBe("failed");

		const stale = apply([
			{ type: "realtime", status: "SUBSCRIBED" },
			{ type: "fetch_success", at: now - ROOM_LIVE_STALE_AFTER_MS - 1 },
		]);
		expect(deriveRoomConnectionPhase(stale, now)).toBe("stale");
		expect(
			deriveRoomConnectionPhase(
				apply([...healthy, { type: "offline" }, { type: "fetch_failure", at: now }]),
				now,
			),
		).toBe("offline");
	});
});

describe("isRoomUpdateStale", () => {
	it("is never stale before the first success and stale after the threshold", () => {
		expect(isRoomUpdateStale(createRoomConnectionState(), 1_000_000)).toBe(false);
		const state = apply([{ type: "fetch_success", at: 0 }]);
		expect(isRoomUpdateStale(state, ROOM_LIVE_STALE_AFTER_MS)).toBe(false);
		expect(isRoomUpdateStale(state, ROOM_LIVE_STALE_AFTER_MS + 1)).toBe(true);
		expect(isRoomUpdateStale(state, 3_000, 2_000)).toBe(true);
	});
});

describe("isRoomUpdateStopped", () => {
	it("is true only while updates are not arriving", () => {
		for (const phase of ["connecting", "connected", "polling", "reconnecting"] as const) {
			expect(isRoomUpdateStopped(phase)).toBe(false);
		}
		for (const phase of ["stale", "failed", "offline"] as const) {
			expect(isRoomUpdateStopped(phase)).toBe(true);
		}
	});
});
