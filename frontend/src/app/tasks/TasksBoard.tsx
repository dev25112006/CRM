"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { crmApiFetch } from "../../lib/api-client";
import { useWorkspaceAutoRefresh } from "../components/WorkspaceAutoRefresh";
import "./tasks.css";

type Stage = { id: string; name: string; status: string; position: number; color: string };
type Project = { id: string; name: string; color: string; taskCount: number };
type Member = { userId: string; name: string; status: string; enabledModules: string[] };
type ChecklistItem = { id: string; title: string; completed: boolean; completedAt: string | null };
type Task = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  stageId: string;
  stage: Stage;
  projectId: string | null;
  project: { id: string; name: string; color: string } | null;
  dueAt: string | null;
  assignedToUserId: string | null;
  assignedToName: string | null;
  parentTaskId: string | null;
  recurrenceFrequency: string | null;
  recurrenceInterval: number;
  recurrenceEndAt: string | null;
  checklistItems: ChecklistItem[];
  dependencies: { id: string; title: string; status: string }[];
  subtasks: { id: string; title: string; status: string; dueAt: string | null }[];
};
type Template = { id: string; name: string; title: string; description: string | null; priority: string; checklistItems: string[] };
type Comment = { id: string; body: string; authorName: string; createdAt: string };
type History = { id: string; action: string; fromValue: string | null; toValue: string | null; actorName: string; createdAt: string };
type Payload<T> = { data: T };

function messageFrom(payload: unknown) {
  if (!payload || typeof payload !== "object") return "The server returned an invalid response.";
  const body = payload as { error?: { message?: unknown }; message?: unknown };
  const message = body.error?.message ?? body.message;
  return typeof message === "string" ? message : "The request could not be completed.";
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await crmApiFetch(path, init);
  const payload: unknown = await response.json();
  if (!response.ok) throw new Error(messageFrom(payload));
  return payload as T;
}

function dateLabel(value: string | null) {
  if (!value) return "No due date";
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatLabel(value: string) {
  return value.split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

export default function TasksBoard() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [stages, setStages] = useState<Stage[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [newProjectName, setNewProjectName] = useState("");
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [checklistTitle, setChecklistTitle] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [dependencyId, setDependencyId] = useState("");
  useWorkspaceAutoRefresh(setRefresh);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const [taskPayload, stagePayload, projectPayload, templatePayload, memberPayload] = await Promise.all([
        api<Payload<Task[]>>(`/tasks?q=${encodeURIComponent(query)}${projectFilter ? `&projectId=${encodeURIComponent(projectFilter)}` : ""}`, { signal }),
        api<Payload<Stage[]>>("/tasks/stages", { signal }),
        api<Payload<Project[]>>("/tasks/projects", { signal }),
        api<Payload<Template[]>>("/tasks/templates", { signal }),
        api<Payload<Member[]>>("/organizations/members", { signal }),
      ]);
      setTasks(taskPayload.data);
      setStages(stagePayload.data);
      setProjects(projectPayload.data);
      setTemplates(templatePayload.data);
      setMembers(memberPayload.data.filter((member) => member.status === "active" && member.enabledModules.includes("tasks")));
      setSelectedId((current) => current && taskPayload.data.some((task) => task.id === current) ? current : "");
    } catch (caught) {
      if (caught instanceof Error && caught.name === "AbortError") return;
      setError(caught instanceof Error ? caught.message : "Could not load tasks.");
    } finally {
      setLoading(false);
    }
  }, [projectFilter, query]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), query ? 180 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, refresh]);

  const selected = tasks.find((task) => task.id === selectedId) ?? null;
  const visibleTasks = useMemo(() => tasks.filter((task) => !task.parentTaskId), [tasks]);

  useEffect(() => {
    if (!selected) {
      setComments([]);
      setHistory([]);
      return;
    }
    const controller = new AbortController();
    Promise.all([
      api<Payload<Comment[]>>(`/tasks/${selected.id}/comments`, { signal: controller.signal }),
      api<Payload<History[]>>(`/tasks/${selected.id}/history`, { signal: controller.signal }),
    ]).then(([commentPayload, historyPayload]) => {
      setComments(commentPayload.data);
      setHistory(historyPayload.data);
    }).catch((caught: unknown) => {
      if (!(caught instanceof Error && caught.name === "AbortError")) setError(caught instanceof Error ? caught.message : "Could not load task activity.");
    });
    return () => controller.abort();
  }, [selectedId, refresh]);

  async function mutate(path: string, init: RequestInit, successMessage?: string) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api<unknown>(path, init);
      if (successMessage) setNotice(successMessage);
      setRefresh((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The task could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const checklistItems = String(form.get("checklistItems") ?? "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    const recurrenceFrequency = String(form.get("recurrenceFrequency") ?? "");
    const body = {
      title: form.get("title"),
      description: form.get("description"),
      dueAt: form.get("dueAt") || null,
      priority: form.get("priority"),
      projectId: form.get("projectId") || null,
      assignedToUserId: form.get("assignedToUserId") || null,
      checklistItems,
      recurrenceFrequency: recurrenceFrequency || null,
      recurrenceInterval: Number(form.get("recurrenceInterval") || 1),
      recurrenceEndAt: form.get("recurrenceEndAt") || null,
    };
    const response = await saveTask(body, "/tasks", "Task created.");
    if (response?.data?.id) setSelectedId(response.data.id as string);
    if (response) formElement.reset();
  }

  async function saveTask(body: Record<string, unknown>, path: string, success: string) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await api<Payload<Task>>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      setNotice(success);
      setRefresh((value) => value + 1);
      return response;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The task could not be saved.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function moveTask(task: Task, stageId: string) {
    await mutate(`/tasks/${task.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stageId }) });
  }

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newProjectName.trim()) return;
    await mutate("/tasks/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newProjectName.trim() }) }, "Project created.");
    setNewProjectName("");
  }

  async function createTemplate() {
    if (!selected) return;
    const name = window.prompt("Name this reusable task template", selected.title);
    if (!name?.trim()) return;
    await mutate("/tasks/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim(),
        title: selected.title,
        description: selected.description,
        priority: selected.priority.toUpperCase(),
        checklistItems: selected.checklistItems.map((item) => item.title),
      }),
    }, "Template saved.");
  }

  async function applyTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!templateId) return;
    if (!templates.some((item) => item.id === templateId)) return;
    const result = await saveTask({}, `/tasks/templates/${templateId}/apply`, "Task created from template.");
    if (result?.data?.id) setSelectedId(result.data.id);
  }

  async function addSubtask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !subtaskTitle.trim()) return;
    await mutate(`/tasks/${selected.id}/subtasks`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: subtaskTitle.trim() }) }, "Subtask added.");
    setSubtaskTitle("");
  }

  async function addChecklistItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !checklistTitle.trim()) return;
    await mutate(`/tasks/${selected.id}/checklist`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: checklistTitle.trim() }) }, "Checklist item added.");
    setChecklistTitle("");
  }

  async function addDependency(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !dependencyId) return;
    await mutate(`/tasks/${selected.id}/dependencies`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dependsOnTaskId: dependencyId }) }, "Dependency added.");
    setDependencyId("");
  }

  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !commentBody.trim()) return;
    await mutate(`/tasks/${selected.id}/comments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: commentBody.trim() }) }, "Comment added.");
    setCommentBody("");
  }

  return (
    <main className="tasks-screen">
      <header className="tasks-header">
        <div>
          <span className="tasks-eyebrow">Plan and deliver</span>
          <h1>Tasks</h1>
          <p>Manage project work, ownership, checklists, and dependencies independently from activity history.</p>
        </div>
        <div className="tasks-header-actions">
          <form className="tasks-inline-project" onSubmit={(event) => void createProject(event)}>
            <input aria-label="New project name" placeholder="New project" value={newProjectName} onChange={(event) => setNewProjectName(event.target.value)} />
            <button type="submit" disabled={saving || !newProjectName.trim()}>Add project</button>
          </form>
          <form className="tasks-inline-project" onSubmit={(event) => void applyTemplate(event)}>
            <select aria-label="Choose task template" value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
              <option value="">Use template...</option>
              {templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
            </select>
            <button type="submit" disabled={saving || !templateId}>Create</button>
          </form>
        </div>
      </header>

      {error && <p className="tasks-alert" role="alert">{error}<button type="button" onClick={() => setRefresh((value) => value + 1)}>Retry</button></p>}
      {notice && <p className="tasks-notice" role="status">{notice}</p>}

      <section className="tasks-toolbar" aria-label="Task filters">
        <input aria-label="Search tasks" placeholder="Search tasks..." value={query} onChange={(event) => setQuery(event.target.value)} />
        <select aria-label="Filter by project" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}>
          <option value="">All projects</option>
          {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
        <span>{visibleTasks.length} {visibleTasks.length === 1 ? "task" : "tasks"}</span>
      </section>

      <section className="tasks-create-panel">
        <details>
          <summary>Create task</summary>
          <form className="tasks-create-form" onSubmit={(event) => void createTask(event)}>
            <label>Title<input name="title" required maxLength={160} /></label>
            <label>Description<textarea name="description" rows={2} maxLength={10000} /></label>
            <label>Project<select name="projectId" defaultValue=""><option value="">No project</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
            <label>Assignee<select name="assignedToUserId" defaultValue=""><option value="">Unassigned</option>{members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}</select></label>
            <label>Priority<select name="priority" defaultValue="NORMAL"><option value="LOW">Low</option><option value="NORMAL">Normal</option><option value="HIGH">High</option></select></label>
            <label>Due date<input name="dueAt" type="date" /></label>
            <label>Repeat<select name="recurrenceFrequency" defaultValue=""><option value="">Does not repeat</option><option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option><option value="YEARLY">Yearly</option></select></label>
            <label>Every (interval)<input name="recurrenceInterval" type="number" min={1} max={365} defaultValue={1} /></label>
            <label>Repeat until<input name="recurrenceEndAt" type="date" /></label>
            <label className="tasks-wide">Checklist items<textarea name="checklistItems" rows={3} placeholder="One item per line" /></label>
            <button type="submit" disabled={saving}>Create task</button>
          </form>
        </details>
      </section>

      <section className="tasks-board" aria-label="Tasks by stage" aria-busy={loading}>
        {stages.map((stage) => {
          const stageTasks = visibleTasks.filter((task) => task.stageId === stage.id);
          return (
            <section className="tasks-column" key={stage.id} style={{ "--task-stage-color": stage.color } as CSSProperties}>
              <header><span className="tasks-stage-dot" /><div><strong>{stage.name}</strong><small>{stageTasks.length} tasks</small></div></header>
              <div className="tasks-column-cards">
                {stageTasks.map((task) => (
                  <article className={`tasks-card${task.id === selectedId ? " is-selected" : ""}`} key={task.id}>
                    <button className="tasks-card-open" type="button" onClick={() => setSelectedId(task.id)}>
                      <span className={`tasks-priority tasks-priority-${task.priority}`}>{formatLabel(task.priority)}</span>
                      <strong>{task.title}</strong>
                      {task.project && <small className="tasks-project-tag" style={{ "--project-color": task.project.color } as CSSProperties}>{task.project.name}</small>}
                      <span className="tasks-card-meta">
                        <span>{dateLabel(task.dueAt)}</span>
                        <span>{task.checklistItems.filter((item) => item.completed).length}/{task.checklistItems.length} checklist</span>
                      </span>
                    </button>
                    <label className="tasks-move-label">Move to
                      <select aria-label={`Move ${task.title} to stage`} value={task.stageId} disabled={saving} onChange={(event) => void moveTask(task, event.target.value)}>
                        {stages.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                      </select>
                    </label>
                  </article>
                ))}
                {!stageTasks.length && <p className="tasks-empty-column">No tasks here yet.</p>}
              </div>
            </section>
          );
        })}
        {!loading && stages.length === 0 && <p className="tasks-empty-board">No task stages are available.</p>}
      </section>

      {selected && <aside className="tasks-detail" aria-label={`Task details: ${selected.title}`}>
        <div className="tasks-detail-header">
          <div><span className="tasks-eyebrow">Task details</span><h2>{selected.title}</h2></div>
          <button type="button" aria-label="Close task details" onClick={() => setSelectedId("")}>×</button>
        </div>
        {selected.description && <p className="tasks-detail-description">{selected.description}</p>}
        <div className="tasks-detail-facts">
          <span><b>Assigned to</b>{selected.assignedToName ?? "Unassigned"}</span>
          <span><b>Due</b>{dateLabel(selected.dueAt)}</span>
          <span><b>Stage</b>{selected.stage.name}</span>
          <span><b>Project</b>{selected.project?.name ?? "No project"}</span>
          {selected.recurrenceFrequency && <span><b>Repeats</b>Every {selected.recurrenceInterval} {selected.recurrenceFrequency.toLowerCase()}</span>}
        </div>
        <section className="tasks-detail-section">
          <h3>Checklist</h3>
          {selected.checklistItems.map((item) => <label className="tasks-check-item" key={item.id}>
            <input type="checkbox" checked={item.completed} onChange={(event) => void mutate(`/tasks/${selected.id}/checklist/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ completed: event.target.checked }) })} />
            <span className={item.completed ? "is-complete" : ""}>{item.title}</span>
            <button type="button" aria-label={`Remove ${item.title}`} onClick={() => void mutate(`/tasks/${selected.id}/checklist/${item.id}`, { method: "DELETE" })}>Remove</button>
          </label>)}
          <form className="tasks-detail-form" onSubmit={(event) => void addChecklistItem(event)}>
            <input aria-label="New checklist item" placeholder="Add checklist item" value={checklistTitle} onChange={(event) => setChecklistTitle(event.target.value)} />
            <button type="submit" disabled={saving || !checklistTitle.trim()}>Add</button>
          </form>
        </section>
        <section className="tasks-detail-section">
          <h3>Subtasks</h3>
          {selected.subtasks.map((subtask) => <div className="tasks-related-item" key={subtask.id}><span>{subtask.title}</span><small>{formatLabel(subtask.status)}</small></div>)}
          <form className="tasks-detail-form" onSubmit={(event) => void addSubtask(event)}>
            <input aria-label="New subtask title" placeholder="Add subtask" value={subtaskTitle} onChange={(event) => setSubtaskTitle(event.target.value)} />
            <button type="submit" disabled={saving || !subtaskTitle.trim()}>Add</button>
          </form>
        </section>
        <section className="tasks-detail-section">
          <h3>Dependencies</h3>
          {selected.dependencies.map((dependency) => <div className="tasks-related-item" key={dependency.id}><span>{dependency.title}</span><small>{formatLabel(dependency.status)}</small></div>)}
          <form className="tasks-detail-form" onSubmit={(event) => void addDependency(event)}>
            <select aria-label="Choose prerequisite task" value={dependencyId} onChange={(event) => setDependencyId(event.target.value)}>
              <option value="">Select a prerequisite</option>
              {tasks.filter((task) => task.id !== selected.id && !selected.dependencies.some((item) => item.id === task.id)).map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select>
            <button type="submit" disabled={saving || !dependencyId}>Add</button>
          </form>
        </section>
        <section className="tasks-detail-section">
          <div className="tasks-section-heading"><h3>Reusable template</h3><button type="button" disabled={saving} onClick={() => void createTemplate()}>Save as template</button></div>
        </section>
        <section className="tasks-detail-section">
          <h3>Comments</h3>
          {comments.map((comment) => <div className="tasks-comment" key={comment.id}><strong>{comment.authorName}</strong><span>{comment.body}</span><small>{new Date(comment.createdAt).toLocaleString()}</small></div>)}
          <form className="tasks-detail-form" onSubmit={(event) => void addComment(event)}>
            <input aria-label="Write a comment" placeholder="Write a comment" value={commentBody} onChange={(event) => setCommentBody(event.target.value)} />
            <button type="submit" disabled={saving || !commentBody.trim()}>Send</button>
          </form>
        </section>
        <section className="tasks-detail-section">
          <h3>History</h3>
          {history.map((event) => <div className="tasks-history-item" key={event.id}><span>{formatLabel(event.action)}</span><small>{event.actorName} · {new Date(event.createdAt).toLocaleString()}</small></div>)}
          {!history.length && <p className="tasks-muted">No task changes yet.</p>}
        </section>
      </aside>}
    </main>
  );
}
