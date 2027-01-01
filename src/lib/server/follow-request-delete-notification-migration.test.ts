import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
	new URL("../../../supabase/migrations/237_follow_request_delete_notification.sql", import.meta.url),
	"utf8",
);

describe("237: フォロー申請が消えたら通知も消す", () => {
	it("申請の行が消えるたびに、その相手・その申請者の申請の通知だけを消す", () => {
		expect(migration).toMatch(
			/CREATE TRIGGER on_follow_request_deleted\s+AFTER DELETE ON public\.follow_requests\s+FOR EACH ROW EXECUTE FUNCTION public\.handle_follow_request_delete_notification\(\);/,
		);
		expect(migration).toMatch(
			/DELETE FROM public\.notifications\s+WHERE type = 'follow_request'\s+AND recipient_id = OLD\.target_id[^\n]*\s+AND actor_id = OLD\.requester_id;/,
		);
	});

	it("相手の通知を消すので定義者の権限で動かし、直接は呼ばせない", () => {
		expect(migration).toMatch(/LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;/);
		expect(migration).toMatch(
			/REVOKE ALL ON FUNCTION public\.handle_follow_request_delete_notification\(\) FROM PUBLIC, anon, authenticated;/,
		);
	});

	it("申請が残っている通知は片づけない", () => {
		expect(migration).toMatch(
			/DELETE FROM public\.notifications n\s+WHERE n\.type = 'follow_request'\s+AND NOT EXISTS \(\s+SELECT 1\s+FROM public\.follow_requests fr\s+WHERE fr\.requester_id = n\.actor_id\s+AND fr\.target_id = n\.recipient_id\s+\);/,
		);
	});
});
