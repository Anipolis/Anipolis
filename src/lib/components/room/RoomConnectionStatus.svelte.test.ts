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

it("定期取得で追従している間・自動で再接続している間は、何も出さない", () => {
	const props = render(connectionAfter([{ type: "fetch_success", at: START }]));
	expect(target.querySelector(".room-connection")).toBeNull();
	props.connection = reduceRoomConnection(props.connection, { type: "realtime", status: "CHANNEL_ERROR" });
	advance(props, 10_000);
	expect(target.querySelector(".room-connection")).toBeNull();
});

it("取得に失敗したら「更新が止まっています」を出し、押すと取り直す", () => {
	const onreconnect = vi.fn();
	const props = render(connectionAfter([{ type: "fetch_success", at: START }]));
	props.onreconnect = onreconnect;
	props.connection = reduceRoomConnection(props.connection, { type: "fetch_failure", at: START });
	flushSync();
	const button = target.querySelector<HTMLButtonElement>("button.room-connection");
	expect(button?.textContent?.trim()).toBe("更新が止まっています");
	button?.click();
	expect(onreconnect).toHaveBeenCalledOnce();
});

it("一定時間届かないとき・回線が切れたときも出し、直ったら消す", () => {
	const props = render(connectionAfter([{ type: "fetch_success", at: START }]));
	advance(props, 180_001);
	expect(target.querySelector(".room-connection")).not.toBeNull();
	props.connection = reduceRoomConnection(props.connection, { type: "fetch_success", at: Date.now() });
	flushSync();
	expect(target.querySelector(".room-connection")).toBeNull();
	props.connection = reduceRoomConnection(props.connection, { type: "offline" });
	flushSync();
	expect(target.querySelector(".room-connection")).not.toBeNull();
});

it("取り直している間は記号を回し、押せなくする", () => {
	const props = render(connectionAfter([{ type: "fetch_failure", at: START }]));
	props.reconnecting = true;
	flushSync();
	expect(target.querySelector(".room-connection-spin")).not.toBeNull();
	expect(target.querySelector<HTMLButtonElement>("button.room-connection")?.disabled).toBe(true);
});
