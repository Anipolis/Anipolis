import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
	new URL("../../../supabase/migrations/225_reply_notification_points_to_reply.sql", import.meta.url),
	"utf8",
);

describe("225: 返信の通知は返信そのものを指す", () => {
	it("返信の通知の post_id は、返信された投稿（parent_id）ではなく返信の投稿（NEW.id）", () => {
		expect(sql).toContain("VALUES (post_author_id, NEW.user_id, 'reply', NEW.id);");
		expect(sql).not.toContain("'reply', NEW.parent_id");
	});

	it("返信先の持ち主にはメンションの通知を重ねない（ブロックの検査は残す）", () => {
		expect(sql).toContain("mentioned_user_id IS DISTINCT FROM parent_author_id");
		expect(sql).toContain("NOT public.is_blocked_between(NEW.user_id, mentioned_user_id)");
		expect(sql).toContain("NOT public.is_blocked_between(NEW.user_id, post_author_id)");
	});

	it("どちらの関数も SECURITY DEFINER と search_path の固定を保つ", () => {
		expect(sql.match(/SECURITY DEFINER SET search_path = public/g)).toHaveLength(2);
	});
});
