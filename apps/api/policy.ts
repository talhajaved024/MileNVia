import type { components } from "../../packages/contracts/generated/index.d.ts";

type Role = components["schemas"]["Identity"]["role"];
type Actor = { id: number; role: Role };
type Task = {
  archived: number;
  state: components["schemas"]["Task"]["state"];
  assignee_id: number | null;
  assignee_role: Role | null;
  reporter_id: number;
  reviewer_id: number | null;
};

export function mayManage(role: Role): boolean {
  return role === "ceo" || role === "manager";
}

export function mayWork(actor: Actor, task: Task): boolean {
  return (
    !task.archived &&
    (mayManage(actor.role) ||
      actor.role === "team_lead" ||
      actor.role === "senior" ||
      task.assignee_id === actor.id)
  );
}

export function mayAssign(actor: Actor, task: Task): boolean {
  if (task.archived) return false;
  if (mayManage(actor.role)) return true;
  if (actor.role === "team_lead")
    return task.assignee_role === null || !mayManage(task.assignee_role);
  return (
    actor.role === "senior" &&
    (task.assignee_id === null ||
      task.assignee_id === actor.id ||
      task.assignee_role === "junior" ||
      task.assignee_role === "trainee")
  );
}

export function mayReview(actor: Actor, task: Task): boolean {
  if (
    task.archived ||
    task.assignee_id === actor.id ||
    (task.assignee_id === null && task.reporter_id === actor.id)
  )
    return false;
  return (
    mayManage(actor.role) ||
    actor.role === "team_lead" ||
    (actor.role === "senior" && actor.id === task.reviewer_id)
  );
}
