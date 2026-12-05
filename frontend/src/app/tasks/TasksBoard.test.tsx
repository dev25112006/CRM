import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crmApiFetch } from "../../lib/api-client";
import TasksBoard from "./TasksBoard";

vi.mock("../../lib/api-client", () => ({ crmApiFetch: vi.fn() }));

afterEach(cleanup);

const taskId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const todoStageId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const doneStageId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const apiFetchMock = vi.mocked(crmApiFetch);

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("TasksBoard", () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
    apiFetchMock.mockImplementation(async (path, init = {}) => {
      const url = new URL(path, "https://crm.test");
      if (url.pathname === "/tasks" && (init.method ?? "GET") === "GET") {
        return jsonResponse({ data: [{
          id: taskId,
          title: "Draft project brief",
          description: null,
          status: "open",
          priority: "high",
          stageId: todoStageId,
          stage: { id: todoStageId, name: "To do", status: "OPEN", position: 0, color: "#64748b" },
          projectId: null,
          project: null,
          dueAt: null,
          assignedToUserId: null,
          assignedToName: null,
          parentTaskId: null,
          recurrenceFrequency: null,
          recurrenceInterval: 1,
          recurrenceEndAt: null,
          checklistItems: [],
          dependencies: [],
          subtasks: [],
        }] });
      }
      if (url.pathname === "/tasks/stages") {
        return jsonResponse({ data: [
          { id: todoStageId, name: "To do", status: "OPEN", position: 0, color: "#64748b" },
          { id: doneStageId, name: "Done", status: "COMPLETED", position: 1, color: "#22c55e" },
        ] });
      }
      if (url.pathname === "/tasks/projects" || url.pathname === "/tasks/templates" || url.pathname === "/organizations/members") {
        return jsonResponse({ data: [] });
      }
      if (url.pathname === `/tasks/${taskId}/comments` || url.pathname === `/tasks/${taskId}/history`) {
        return jsonResponse({ data: [] });
      }
      if (url.pathname === `/tasks/${taskId}` && init.method === "PATCH") return jsonResponse({ data: {} });
      return jsonResponse({ error: { message: `Unexpected request: ${url.pathname}` } }, 404);
    });
  });

  it("loads the separate task board and moves a task using the Tasks API", async () => {
    const user = userEvent.setup();
    render(<TasksBoard />);

    expect(await screen.findByText("Draft project brief")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tasks" })).toBeInTheDocument();
    expect(apiFetchMock).toHaveBeenCalledWith(expect.stringMatching(/^\/tasks\?/), expect.anything());

    await user.selectOptions(screen.getByRole("combobox", { name: "Move Draft project brief to stage" }), doneStageId);
    await waitFor(() => {
      const update = apiFetchMock.mock.calls.find(([path, init]) => path === `/tasks/${taskId}` && init?.method === "PATCH");
      expect(update).toBeDefined();
      expect(JSON.parse(String(update?.[1]?.body))).toEqual({ stageId: doneStageId });
    });
  });
});
