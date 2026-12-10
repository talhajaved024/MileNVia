import test from "node:test";
import { readFileSync } from "node:fs";
import { assertSchema } from "./conformance.mjs";
test("published frontend example conforms to the canonical response schema", () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL(
        "../../../packages/contracts/fixtures/project.json",
        import.meta.url,
      ),
    ),
  );
  assertSchema({ $ref: "#/components/schemas/Project" }, fixture);
});
test("marketing tracker handoff example conforms to the published response", () => {
  const example = JSON.parse(
    readFileSync(
      new URL(
        "../../../packages/contracts/fixtures/marketing-task.json",
        import.meta.url,
      ),
    ),
  );
  assertSchema({ $ref: "#/components/schemas/MarketingTask" }, example);
});
test("Gmail handoff example conforms to the invitation response", () => {
  const example = JSON.parse(
    readFileSync(
      new URL(
        "../../../packages/contracts/fixtures/invitation-delivery.json",
        import.meta.url,
      ),
    ),
  );
  assertSchema({ $ref: "#/components/schemas/InvitationDelivery" }, example);
});
