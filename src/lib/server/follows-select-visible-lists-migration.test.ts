import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
	new URL("../../../supabase/migrations/236_follows_select_visible_lists.sql", import.meta.url),
	"utf8",
);

describe("236: follows の読める行を絞る", () => {
	it("誰でも読める SELECT を外し、自分の行か、両端とも一覧を見てよい行だけにする", () => {
		expect(migration).toMatch(/polcmd = 'r'[\s\S]*?DROP POLICY %I ON public\.follows/);
		expect(migration).not.toMatch(/USING \(true\)\s*;/);
		expect(migration).toMatch(
			/CREATE POLICY "follows_select_visible_lists" ON public\.follows\s+FOR SELECT USING \(\s+follower_id = \(SELECT auth\.uid\(\)\)\s+OR following_id = \(SELECT auth\.uid\(\)\)\s+OR \(\s+public\.can_view_follow_lists\(follower_id\)\s+AND public\.can_view_follow_lists\(following_id\)\s+\)\s+\);/,
		);
	});

	it("一覧を見てよいのは、公開・自分自身・自分がフォローしている鍵アカウント", () => {
		expect(migration).toMatch(
			/FUNCTION public\.can_view_follow_lists\(p_profile_id uuid\)[\s\S]*?SECURITY DEFINER\s+SET search_path = public[\s\S]*?p\.is_private IS NOT TRUE\s+OR p\.id = auth\.uid\(\)\s+OR EXISTS \(\s+SELECT 1\s+FROM public\.follows f\s+WHERE f\.follower_id = auth\.uid\(\)\s+AND f\.following_id = p\.id/,
		);
	});

	it("人数はポリシーを通さずに数え、未ログインでも呼べる", () => {
		expect(migration).toMatch(
			/FUNCTION public\.get_follow_counts\(p_profile_id uuid\)\s+RETURNS TABLE \(followers bigint, following bigint\)[\s\S]*?SECURITY DEFINER/,
		);
		expect(migration).toMatch(
			/GRANT EXECUTE ON FUNCTION public\.get_follow_counts\(uuid\) TO anon, authenticated, service_role;/,
		);
		expect(migration).toMatch(
			/GRANT EXECUTE ON FUNCTION public\.can_view_follow_lists\(uuid\) TO anon, authenticated, service_role;/,
		);
	});
});
