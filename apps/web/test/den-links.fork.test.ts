import { describe, expect, it } from "vitest";
import type { DenWork } from "@/components/den/model/engine";
import { isOwnRepository } from "@/components/den/model/links";

const workAt = (url: string) => ({ raw: { issue: null, pr: { number: 7, url } } }) as DenWork;
const works = [
  workAt("https://git.example.com:3000/team/shop/pulls/7"),
  workAt("https://github.com/octo/cart/pull/7"),
];

/** Links in a reply open without asking only inside a project's own repository (Gitea or GitHub). */
describe("isOwnRepository", () => {
  it.each([
    "https://git.example.com:3000/team/shop/pulls/9",
    "https://git.example.com:3000/Team/Shop/issues/1#issuecomment-2",
    "https://github.com/octo/cart/pull/8/files",
  ])("knows %s", (url) => expect(isOwnRepository(url, works)).toBe(true));

  it.each([
    "http://git.example.com:3000/team/shop/pulls/7",
    "https://git.example.com/team/shop/pulls/7",
    "https://git.example.com:3000.evil.example/team/shop/pulls/7",
    "https://evil.example/git.example.com:3000/team/shop/pulls/7",
    "https://git.example.com:3000@evil.example/team/shop/pulls/7",
    "https://user@git.example.com:3000/team/shop/pulls/7",
    "https://git.example.com:3000/team/shop-evil/pulls/7",
    "https://git.example.com:3000/team/shop/../other/pulls/7",
    "https://git.example.com:3000/octo/cart/pulls/7",
    "https://github.com/octo/other/pull/7",
    "not an address",
  ])("asks about %s", (url) => expect(isOwnRepository(url, works)).toBe(false));
});
