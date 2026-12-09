import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	createRoomConnectionState,
	type RoomConnectionEvent,
	type RoomConnectionState,
	reduceRoomConnection,
} from "#lib/utils/room-connection.ts";
import RoomConnectionStatus from "./RoomConnectionStatus.svelte";

const START = Date.parse("2026-12-10T00:00:00Z");
let target: HTMLElement;
let component: ReturnType<typeof mount> | null = null;

function connectionAfter(events: RoomConnectionEvent[]): RoomConnectionState {
	return events.reduce(reduceRoomConnection, createRoomConnectionState());
}

function render(connection: RoomConnectionState) {
	const props = $state({
		connection,
		now: START,
		staleAfterMs: 180_000,
		pollIntervalMs: 60_000,
		reconnecting: false,
		onreconnect: () => {},
	});
	component = mount(RoomConnectionStatus, { target, props });
	flushSync();
	return props;
}

/** 時計と、部品に渡している now を一緒に進める */
function advance(props: { now: number }, ms: number) {
	vi.setSystemTime(Date.now() + ms);
	props.now = Date.now();
	flushSync();
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(START);
	target = document.body.appendChild(document.createElement("div"));
});

afterEach(async () => {
	if (component) await unmount(component);
	component = null;
	target.remove();
	vi.useRealTimers();
});

it("定期更新に落ちた状態は、3秒続いてから出す（入室直後の一瞬は出さない）", () => {
	// 入室直後: 最初の取得は成功したが、リアルタイムの購読はまだ完了していない
	const props = render(connectionAfter([{ type: "fetch_success", at: START }]));
	expect(target.querySelector(".room-connection")).toBeNull();
	advance(props, 2_000);
	expect(target.querySelector(".room-connection")).toBeNull();
	advance(props, 1_000);
	expect(target.querySelector(".room-connection-label")?.textContent).toBe("60秒ごとに更新中");
});

it("3秒たつ前にリアルタイムでつながれば、何も出さない", () => {
	const props = render(connectionAfter([{ type: "fetch_success", at: START }]));
	advance(props, 1_000);
	props.connection = reduceRoomConnection(props.connection, { type: "realtime", status: "SUBSCRIBED" });
	advance(props, 5_000);
	expect(target.querySelector(".room-connection")).toBeNull();
});

it("オフラインはすぐ出す", () => {
	render({ ...connectionAfter([{ type: "fetch_success", at: START }]), online: false });
	expect(target.querySelector(".room-connection-label")?.textContent).toBe("オフライン");
});
