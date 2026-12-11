import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { SwarmWorker } from "@/lib/swarmBoard";
import { SwarmHoneycombGraph } from "./SwarmHiveGraph";

afterEach(cleanup);

const worker = (name: string): SwarmWorker => ({
  id: name,
  name,
  model: "claude-sonnet-4-6",
  state: "working",
  ownedSlice: `src/${name}`,
  machineTarget: { kind: "local", hostId: "local" },
});

it("zooms by growing the graph from its top-left, so every part stays inside the scroll area", () => {
  render(<SwarmHoneycombGraph workers={[worker("coordinator"), worker("ui"), worker("rpc")]} />);
  const svg = screen.getByRole("img", { name: "Swarm hive honeycomb grid" });
  const stage = screen.getByTestId("swarm-honeycomb-stage");

  // A centred flex box clips what overflows to the left and top; auto margins centre without that.
  expect(stage.className).toContain("overflow-auto");
  expect(stage.className).not.toContain("justify-center");
  expect(stage.className).not.toContain("items-center");
  expect(svg.getAttribute("class")).toContain("m-auto");
  expect(svg.style.transform).toBe("");
  expect(svg.style.width).toBe("100%");

  fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  // The box itself is larger (layout size, which scrollbars measure), not a scaled copy of the same box.
  expect(svg.style.transform).toBe("");
  expect(svg.style.width).toBe("130%");
  expect(svg.style.height).toBe("130%");
  expect(svg.style.maxHeight).toBe("26rem");

  fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
  expect(svg.style.width).toBe("100%");
  expect(svg.style.maxHeight).toBe("20rem");
});

const overviewWith = (
  tasks: { id: string; state: "queued" | "active" | "blocked" | "needs_you" | "review" | "done" | "failed" }[],
) => ({
  version: 1 as const,
  goal: { title: "Goal" },
  tasks: tasks.map((t) => ({ ...t, title: t.id, owners: ["ui"] })),
  threads: [{ id: "th-a", title: "Stream A", tasks: tasks.map((t) => t.id) }],
});
const cellGlyph = () =>
  screen.getByTestId("swarm-honeycomb-group-th-a").querySelector("[data-status-pinwheel]")?.getAttribute("data-status-pinwheel");

it("marks a workstream that waits on the person with the needs-you pinwheel only while a question is pending", () => {
  const overview = overviewWith([
    { id: "t1", state: "needs_you" },
    { id: "t2", state: "done" },
  ]);
  const workers = [worker("coordinator"), { ...worker("ui"), state: "waiting" as const }];
  const { unmount } = render(<SwarmHoneycombGraph workers={workers} overview={overview} questionPending />);
  expect(cellGlyph()).toBe("needs-you");
  expect(screen.getByTestId("swarm-honeycomb-group-th-a").textContent).toContain("1 needs you");
  unmount();

  // No live question: the work waits for the person's go, as queued work, with no attention mark.
  render(<SwarmHoneycombGraph workers={workers} overview={overview} />);
  expect(cellGlyph()).toBeUndefined();
  expect(screen.getByTestId("swarm-honeycomb-group-th-a").textContent).not.toContain("needs you");
});

it("marks workstreams and workers with the shared pinwheel: busy turns, blocked on a worker is neutral, never orange", () => {
  render(
    <SwarmHoneycombGraph
      workers={[worker("coordinator"), worker("ui"), { ...worker("rpc"), state: "blocked" }]}
      overview={overviewWith([{ id: "t1", state: "active" }, { id: "t2", state: "blocked" }])}
    />,
  );
  expect(cellGlyph()).toBe("working");
  const ui = screen.getByTestId("swarm-honeycomb-cell-ui");
  expect(ui.querySelector("[data-status-pinwheel]")?.getAttribute("data-status-pinwheel")).toBe("working");
  const rpc = screen.getByTestId("swarm-honeycomb-cell-rpc");
  expect(rpc.querySelector("[data-status-pinwheel]")?.getAttribute("data-status-pinwheel")).toBe("stopped");
  expect(rpc.innerHTML).not.toContain("warning");
});
