import { expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import SuccessPage from "../src/app/success/page";
const sync = vi.hoisted(() => vi.fn());
vi.mock("@/modules/payment/action", () => ({ syncSubscriptionStatus: sync }));
test("checkout return renders the server reconciliation failure", async () => {
  sync.mockResolvedValue({ success: false, error: "Polar unavailable" });
  expect(renderToStaticMarkup(await SuccessPage())).toContain(
    "Polar unavailable",
  );
  expect(sync).toHaveBeenCalledOnce();
});

test("checkout return offers a sign-in path when the session is missing", async () => {
  sync.mockResolvedValue({ success: false, requiresSignIn: true });
  const html = renderToStaticMarkup(await SuccessPage());
  expect(html).toContain('href="/login?checkout=1"');
  expect(html).toContain("Sign in to continue");
});

test("checkout return describes access as pending until Pro is confirmed", async () => {
  sync.mockResolvedValue({ success: true, tier: "FREE" });
  expect(renderToStaticMarkup(await SuccessPage())).toContain(
    "Pro access is pending",
  );
  sync.mockResolvedValue({ success: true, tier: "PRO" });
  expect(renderToStaticMarkup(await SuccessPage())).toContain(
    "Your Pro subscription is ready.",
  );
});
