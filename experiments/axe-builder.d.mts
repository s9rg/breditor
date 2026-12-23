// Types for axe-builder.mjs, so TypeScript browser suites can use it in place of @axe-core/playwright.
import type {Page} from "@playwright/test";
import type PlaywrightAxeBuilder from "@axe-core/playwright";

type AxeResults = Awaited<ReturnType<PlaywrightAxeBuilder["analyze"]>>;
type RunOptions = Parameters<PlaywrightAxeBuilder["options"]>[0];

export default class AxeBuilder {
 constructor(options: {page: Page});
 include(selector: string): this;
 exclude(selector: string): this;
 options(options: RunOptions): this;
 withTags(tags: string | string[]): this;
 withRules(rules: string | string[]): this;
 disableRules(rules: string | string[]): this;
 analyze(): Promise<AxeResults>;
}
