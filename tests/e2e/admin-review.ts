import { expect, type Page } from "@playwright/test";

/** Publish the frozen submission and return the approval carrying its indexing receipts. */
export async function approveWorkingDraft(page: Page) {
  const inspector = page.locator("#admin-inspector-pane");
  const edit = inspector.getByRole("button", {name: "Edit", exact: true});
  if (await edit.isVisible()) await edit.click();
  await inspector.getByRole("button", {name: "Send to queue", exact: true}).click();
  const submit = page.getByRole("dialog", {name: "Send this version to the review queue?"});
  await submit.getByRole("button", {name: "Send to queue", exact: true}).click();
  await expect(submit).toBeHidden();
  await inspector.getByRole("button", {name: "Submitted version", exact: true}).click();
  await inspector.getByRole("button", {name: "Publish version", exact: true}).click();
  const publish = page.getByRole("dialog", {name: "Publish submitted version"});
  const [response] = await Promise.all([
    page.waitForResponse(response => {
      const request = response.request();
      return new URL(response.url()).pathname.startsWith("/api/admin/reviews/") && request.method() === "POST" && request.postDataJSON()?.action === "approve";
    }, {timeout: 60_000}),
    publish.getByRole("button", {name: "Publish version", exact: true}).click(),
  ]);
  expect(response.ok(), `Review approval returned ${response.status()}`).toBe(true);
  await expect(publish).toBeHidden({timeout: 60_000});
  return response;
}

export async function publishWorkingDraft(page: Page) {
  const inspector = page.locator("#admin-inspector-pane");
  const key = new URL(page.url()).searchParams.get("item");
  if (!key) throw new Error("The inspector has no selected item");
  await approveWorkingDraft(page);
  await expect.poll(async () => {
    const response = await page.request.get(new URL(`/api/admin/items/${key}/review`, page.url()).toString());
    return (await response.json()).reviews[0]?.state;
  }).toBe("published");
  const workingDraft = inspector.getByRole("button", {name: "Working draft", exact: true});
  await workingDraft.click();
  await expect(workingDraft).toHaveAttribute("aria-pressed", "true");
  return key;
}
