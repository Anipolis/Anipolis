import { type RoomEventProperties, track } from "#lib/analytics.ts";

export type RoomVisit = {
	/** ルームで投稿したときに呼ぶ */
	posted(): void;
	/** ルームを出るときに呼ぶ（2回目以降は何もしない） */
	end(): void;
};

/**
 * ルームの滞在を計測する（入った・投稿した・出た）。ルームの画面は、入ったときに呼んで
 * 返ってきたものの posted() / end() を呼ぶだけにする。
 *
 * タブを閉じる・別のサイトへ移るときは pagehide で「出た」を送る。戻る/進むのキャッシュから
 * 戻ってきたときは、新しい滞在として「入った」から数え直す。
 */
export function startRoomVisit(properties: RoomEventProperties, now: () => number = Date.now): RoomVisit {
	let enteredAt = now();
	let postCount = 0;
	let left = false;

	const enter = () => {
		enteredAt = now();
		postCount = 0;
		left = false;
		track("room_entered", properties);
	};
	const leave = () => {
		if (left) return;
		left = true;
		track(
			"room_left",
			{
				...properties,
				stayed_seconds: Math.max(0, Math.round((now() - enteredAt) / 1000)),
				post_count: postCount,
			},
			{ beacon: true },
		);
	};
	const handlePageHide = () => leave();
	const handlePageShow = (event: PageTransitionEvent) => {
		if (event.persisted) enter();
	};

	enter();
	window.addEventListener("pagehide", handlePageHide);
	window.addEventListener("pageshow", handlePageShow);

	return {
		posted() {
			postCount += 1;
			track("room_posted", properties);
		},
		end() {
			leave();
			window.removeEventListener("pagehide", handlePageHide);
			window.removeEventListener("pageshow", handlePageShow);
		},
	};
}
