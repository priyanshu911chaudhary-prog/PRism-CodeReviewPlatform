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
