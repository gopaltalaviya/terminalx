import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ error: null as string | null, refresh: vi.fn(async () => undefined as void), startOver: vi.fn(async () => undefined as void), confirm: vi.fn(async () => true) }));
vi.mock("@/lib/automations", () => ({ useAutomationStore: () => ({ error: mocks.error }), refreshAutomations: mocks.refresh }));
vi.mock("@/lib/api", () => ({ automationsApi: { startOver: mocks.startOver }, errorMessage: String }));
vi.mock("@/lib/confirm", () => ({ confirmInApp: mocks.confirm }));
const { AutomationsUnreadable } = await import("./AutomationsUnreadable");

const damaged = "The file with your automations and duties is damaged.\n/data/automations.json: expected value at line 1 column 1";
const unknownForm = "Your automations and duties are saved in a form this TerminalX does not know.\n/data/automations.json: invalid type: map";

beforeEach(() => { vi.clearAllMocks(); mocks.confirm.mockResolvedValue(true); });
afterEach(cleanup);
const show = (error: string | null) => { mocks.error = error; return render(<AutomationsUnreadable what="duties" />); };
const button = (name: string) => screen.queryByRole("button", { name });

it("says nothing while they can be read", () => {
  expect(show(null).container.textContent).toBe("");
});

it("says in plain words what is wrong and what is safe, and keeps the technical text in a fold", () => {
  show(damaged);
  expect(screen.getByText(/is damaged\. Nothing was deleted, but no automation or duty runs/)).toBeTruthy();
  const details = screen.getByRole("button", { name: "Details" });
  expect(details.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(details);
  expect(screen.getByText(/expected value at line 1/)).toBeTruthy();
  fireEvent.click(button("Try again")!);
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
});

it("starts with an empty list only for a damaged file, and only when the person agrees", async () => {
  show(damaged);
  mocks.confirm.mockResolvedValueOnce(false);
  fireEvent.click(button("Start with an empty list")!);
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
  expect(mocks.startOver).not.toHaveBeenCalled();
  fireEvent.click(button("Start with an empty list")!);
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
  expect(mocks.startOver).toHaveBeenCalledTimes(1);
});

it("says why starting over did not work", async () => {
  show(damaged);
  mocks.startOver.mockRejectedValueOnce("the disk is full");
  fireEvent.click(button("Start with an empty list")!);
  expect(await screen.findByText("Couldn't start with an empty list: the disk is full")).toBeTruthy();
});

it.each([
  ["a newer version's", unknownForm, /update this one to use them\. Nothing was changed/],
  ["no answer", "The TerminalX runtime did not answer runtime.session.automations within 10 seconds.", /did not answer\. Nothing was changed\. It tries again by itself/],
  ["anything else", "Access is denied. (os error 5)", /^Nothing was changed\. TerminalX tries again by itself/],
])("never offers an empty list for %s", (_name, error, words) => {
  show(error);
  expect(screen.getByText(words)).toBeTruthy();
  expect(button("Start with an empty list")).toBeNull();
  expect(button("Try again")).toBeTruthy();
});
