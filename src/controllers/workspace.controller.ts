import type { Request, Response } from "express";
import { prisma } from "../config/prisma.js";
import { verifyToken } from "../utils/jwt.js";
import { createNotificationsForUsers } from "./notification.controller.js";

async function authenticate(req: Request, res: Response) {
  const token = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : undefined;
  if (!token) {
    res.status(401).json({ message: "Authentication is required" });
    return false;
  }

  try {
    const { userId } = verifyToken(token);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        role: {
          include: {
            permissions: {
              include: {
                permission: true,
              },
            },
          },
        },
      },
    });
    if (!user || user.status !== "ACTIVE") {
      res.status(403).json({ message: "Your account is not allowed to access this workspace" });
      return false;
    }
    return user;
  } catch {
    res.status(401).json({ message: "Invalid or expired authentication token" });
    return false;
  }
}

function adminOnly(role: string, res: Response) {
  if (role === "SUPER_ADMIN" || role === "ADMIN") return true;
  res.status(403).json({ message: "Administrator access is required" });
  return false;
}

function isSystemAdmin(user: any): boolean {
  const roleName = (user?.role?.name || "").toUpperCase();
  return roleName === "SUPER_ADMIN" || roleName === "ADMIN";
}

function hasUserPermission(user: any, permissionNames: string[]): boolean {
  if ((user?.role?.name || "").toUpperCase() === "SUPER_ADMIN") return true;
  const userPerms: string[] = (user?.role?.permissions || []).map(
    (rp: any) => (rp?.permission?.name || rp?.name || "").toUpperCase()
  );
  return permissionNames.some((p) => userPerms.includes(p.toUpperCase()));
}

// 1. Dynamic Project Permissions (Super Admin, Admin, PM, or assigned permission)
function canCreateProject(user: any): boolean {
  if (isSystemAdmin(user)) return true;
  return hasUserPermission(user, [
    "project:create",
    "CREATE_PROJECTS",
    "MANAGE_PROJECTS",
    "project:manage",
    "project:edit",
  ]);
}

function canManageProject(user: any, projectCreatedById?: number): boolean {
  if (isSystemAdmin(user)) return true;
  if (projectCreatedById && user.id === projectCreatedById) return true;
  return hasUserPermission(user, [
    "project:edit",
    "project:manage_members",
    "MANAGE_PROJECTS",
    "project:manage",
    "ASSIGN_WORK",
  ]);
}

function canDeleteProject(user: any): boolean {
  if (isSystemAdmin(user)) return true;
  return hasUserPermission(user, [
    "project:delete",
    "MANAGE_PROJECTS",
  ]);
}

// 2. Dynamic Sprint Permissions (Super Admin, Admin, PM, TL, BA)
function canCreateSprint(user: any): boolean {
  if (isSystemAdmin(user)) return true;
  return hasUserPermission(user, [
    "sprint:create",
    "CREATE_SPRINTS",
    "MANAGE_SPRINTS",
    "sprint:manage",
    "project:edit",
    "MANAGE_PROJECTS",
  ]);
}

function canManageSprint(user: any): boolean {
  if (isSystemAdmin(user)) return true;
  return hasUserPermission(user, [
    "sprint:edit",
    "sprint:start_complete",
    "MANAGE_SPRINTS",
    "sprint:manage",
    "project:edit",
    "MANAGE_PROJECTS",
  ]);
}

function canDeleteSprint(user: any): boolean {
  if (isSystemAdmin(user)) return true;
  return hasUserPermission(user, [
    "sprint:delete",
    "MANAGE_SPRINTS",
  ]);
}

// 3. Dynamic Work Item Permissions (Super Admin, Admin, PM, TL, BA, Sr. Developer, Developer, Employee)
function canCreateWorkItem(user: any): boolean {
  if (!user) return false;
  return true; // Any authenticated employee can create their own individual / project tasks
}

function canEditWorkItem(user: any, itemCreatedById?: number, isAssignee?: boolean): boolean {
  if (isSystemAdmin(user)) return true;
  if (itemCreatedById && user.id === itemCreatedById) return true;
  if (isAssignee) return true;
  return hasUserPermission(user, [
    "work_item:edit",
    "work_item:status_transition",
    "epic:edit",
    "MANAGE_EPICS",
    "work_item:create",
    "CREATE_WORK_ITEMS",
    "work_item:manage",
    "MANAGE_PROJECTS",
    "EMPLOYEE",
  ]);
}

function canDeleteWorkItem(user: any, itemCreatedById?: number): boolean {
  if (isSystemAdmin(user)) return true;
  if (itemCreatedById && user.id === itemCreatedById) return true;
  return hasUserPermission(user, [
    "work_item:delete",
    "epic:delete",
    "work_item:manage",
    "MANAGE_EPICS",
    "MANAGE_PROJECTS",
  ]);
}

function canAssignWorkItem(user: any): boolean {
  if (isSystemAdmin(user)) return true;
  return hasUserPermission(user, [
    "ASSIGN_WORK",
    "work_item:edit",
    "backlog:manage",
    "work_item:manage",
    "MANAGE_PROJECTS",
    "project:edit",
    "MANAGE_SPRINTS",
    "sprint:edit",
  ]);
}

function canViewRolesAndPermissions(user: any, res: Response) {
  if (
    user?.role?.name === "SUPER_ADMIN" ||
    user?.role?.name === "ADMIN" ||
    hasUserPermission(user, [
      "VIEW_PERMISSIONS",
      "MANAGE_PERMISSIONS",
      "MANAGE_ROLES",
      "admin:role_manage",
    ])
  ) {
    return true;
  }
  res.status(403).json({ message: "You do not have permission to view roles and permissions" });
  return false;
}

function canManageRolesAndPermissions(user: any, res: Response) {
  if (
    user?.role?.name === "SUPER_ADMIN" ||
    user?.role?.name === "ADMIN" ||
    hasUserPermission(user, [
      "MANAGE_PERMISSIONS",
      "MANAGE_ROLES",
      "admin:role_manage",
    ])
  ) {
    return true;
  }
  res.status(403).json({ message: "Only an authorized administrator can manage roles and permissions" });
  return false;
}

function superAdminOnly(role: string, res: Response) {
  if (role === "SUPER_ADMIN") return true;
  res.status(403).json({ message: "Only a super admin can manage roles and permissions" });
  return false;
}

function generateProjectKey(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return words.map(w => w[0]?.toUpperCase() || "").join("").slice(0, 5);
  }
  const clean = name.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return clean.slice(0, 4) || "PRJ";
}

export async function listProjects(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;

  const roleName = (user?.role?.name || "").toUpperCase();
  const isSuperAdminOrAdmin = isSystemAdmin(user);
  const isHR = roleName === "HR" || roleName === "HR_ADMIN" || hasUserPermission(user, ["MANAGE_PROJECTS"]);
  const canViewAll = isSuperAdminOrAdmin || isHR;

  const page = parseInt(req.query.page as string) || 1;
  const limit = parseInt(req.query.limit as string) || 10;
  const skip = (page - 1) * limit;

  const whereClause: any = { status: { not: "INACTIVE" } };
  if (!canViewAll) {
    whereClause.OR = [
      { createdById: user.id },
      { members: { some: { userId: user.id } } },
      { workItems: { some: { OR: [{ assigneeId: user.id }, { assignees: { some: { userId: user.id } } }] } } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.project.findMany({
      where: whereClause,
      select: {
        id: true,
        key: true,
        name: true,
        status: true,
        startDate: true,
        endDate: true,
        createdBy: { select: { id: true, name: true, email: true } },
        members: { select: { userId: true, user: { select: { id: true, name: true, email: true } } } },
        workItems: {
          select: {
            id: true,
            assigneeId: true,
            assignees: { select: { userId: true } },
          },
        },
      },
      orderBy: { updatedAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.project.count({ where: { status: { not: "INACTIVE" } } })
  ]);

  res.json({
    items: items.map(({ createdBy, members, workItems, ...project }: any) => {
      const workItemAssigneeIds = (workItems || []).flatMap((w: any) => [
        ...(w.assigneeId ? [w.assigneeId] : []),
        ...(w.assignees || []).map((a: any) => a.userId),
      ]);
      const memberUserIds = (members || []).map((m: any) => m.userId);
      const assignedUserIds = Array.from(new Set([...memberUserIds, ...workItemAssigneeIds]));

      return {
        ...project,
        owner: createdBy?.name || "Admin",
        createdBy,
        members: (members || []).map((m: any) => ({ userId: m.userId, user: m.user })),
        assignedUserIds,
      };
    }),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  });
}

export async function deleteProject(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  if (!canDeleteProject(user)) {
    res.status(403).json({ message: "You do not have permission to delete projects" });
    return;
  }
  const projectId = Number(req.params.id);
  try {
    const project = await prisma.project.update({
      where: { id: projectId },
      data: { status: "INACTIVE" },
    });
    res.json({ message: "Project deleted successfully", project });
  } catch {
    res.status(404).json({ message: "Project not found" });
  }
}

export async function getSprint(req: Request, res: Response) {
  if (!(await authenticate(req, res))) return;

  const sprint = await prisma.sprint.findUnique({
    where: { id: Number(req.params.id) },
    include: {
      project: { select: { id: true, key: true, name: true } },
      createdBy: { select: { id: true, name: true, email: true } },
      workItems: {
        orderBy: { updatedAt: "desc" },
        include: {
          assignee: { select: { id: true, name: true, email: true } },
          assignees: { include: { user: { select: { id: true, name: true, email: true } } } },
          reporter: { select: { id: true, name: true, email: true } },
          parent: { select: { id: true, title: true, type: true } },
          comments: {
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              content: true,
              createdAt: true,
              deletedAt: true,
              deletedById: true,
              user: { select: { id: true, name: true } },
              deletedBy: { select: { id: true, name: true } },
            },
          },
          activities: {
            orderBy: { createdAt: "desc" },
            include: { user: { select: { id: true, name: true } } },
          },
          _count: { select: { children: true, comments: true } },
        },
      },
    },
  });

  if (!sprint || sprint.status === "CANCELLED") {
    res.status(404).json({ message: "Sprint not found" });
    return;
  }

  const members = await prisma.projectMember.findMany({
    where: { projectId: sprint.projectId },
    select: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { user: { name: "asc" } },
  });
  const availableUsers = await prisma.user.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });

  res.json({ sprint: { ...sprint, members: members.map((member: { user: unknown }) => member.user), availableUsers } });
}

export async function getWorkItem(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;

  const item = await prisma.workItem.findUnique({
    where: { id: Number(req.params.id) },
    include: {
      project: { select: { id: true, key: true, name: true } },
      sprint: { select: { id: true, name: true, status: true } },
      assignee: { select: { id: true, name: true, email: true } },
      assignees: { include: { user: { select: { id: true, name: true, email: true } } } },
      reporter: { select: { id: true, name: true, email: true } },
      createdBy: { select: { id: true, name: true, email: true } },
      parent: { select: { id: true, title: true, type: true } },
      children: {
        orderBy: { updatedAt: "desc" },
        include: {
          assignee: { select: { id: true, name: true, email: true } },
          assignees: { include: { user: { select: { id: true, name: true, email: true } } } },
          sprint: { select: { id: true, name: true } },
        },
      },
      comments: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          content: true,
          createdAt: true,
          deletedAt: true,
          deletedById: true,
          user: { select: { id: true, name: true } },
          deletedBy: { select: { id: true, name: true } },
        },
      },
    },
  });

  if (!item) {
    res.status(404).json({ message: "Work item / Epic not found" });
    return;
  }

  const roleName = (user?.role?.name || "").toUpperCase();
  const isSuperAdminOrAdmin = isSystemAdmin(user);
  const isHR = roleName === "HR" || roleName === "HR_ADMIN" || hasUserPermission(user, ["MANAGE_PROJECTS"]);
  const canViewAll = isSuperAdminOrAdmin || isHR;

  if (!canViewAll) {
    const isAssignee = item.assigneeId === user.id || item.assignees?.some((a) => a.userId === user.id);
    const isCreator = item.createdById === user.id || item.reporterId === user.id;
    const isProjectMember = await prisma.projectMember.findFirst({
      where: { projectId: item.projectId, userId: user.id },
    });
    if (!isAssignee && !isCreator && !isProjectMember) {
      res.status(403).json({ message: "You do not have permission to view this task" });
      return;
    }
  }

  const members = await prisma.projectMember.findMany({
    where: { projectId: item.projectId },
    select: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { user: { name: "asc" } },
  });

  res.json({ item, members: members.map((m: { user: unknown }) => m.user) });
}

const VALID_STORY_POINTS = ["4-5 hrs", "8-10 hrs", "12-15 hrs", "20-25 hrs", "32-40 hrs", "52-65 hrs"] as const;

export async function createWorkItem(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  if (!canCreateWorkItem(user)) {
    res.status(403).json({ message: "You do not have permission to create work items" });
    return;
  }

  let { projectId, sprintId, type, title, description, priority, status, assigneeId, reporterId, parentId, startDate, dueDate, storyPoints } = req.body as Record<string, unknown>;
  const validTypes = ["EPIC", "STORY", "TASK", "FEATURE", "BUG", "SUBTASK"] as const;
  const validPriorities = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
  const validStatuses = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "BLOCKED"] as const;

  if (typeof title !== "string" || !title.trim()) {
    res.status(400).json({ message: "Task title is required" });
    return;
  }

  // Handle individual tasks with no project selected: default to General Tasks project
  let finalProjectId = typeof projectId === "number" && projectId > 0 ? projectId : null;
  if (!finalProjectId) {
    let generalProject = await prisma.project.findFirst({
      where: { key: "GEN" },
      select: { id: true },
    });
    if (!generalProject) {
      generalProject = await prisma.project.create({
        data: {
          name: "General Tasks",
          key: "GEN",
          description: "General and individual employee tasks not linked to a specific project",
          status: "ACTIVE",
          createdById: user.id,
        },
        select: { id: true },
      });
    }
    finalProjectId = generalProject.id;
  }

  const finalType = (type && validTypes.includes(type as typeof validTypes[number])) ? (type as typeof validTypes[number]) : "TASK";

  if (priority !== undefined && !validPriorities.includes(priority as typeof validPriorities[number])) {
    res.status(400).json({ message: "Invalid priority" });
    return;
  }
  if (storyPoints !== undefined && storyPoints !== null && !VALID_STORY_POINTS.includes(storyPoints as typeof VALID_STORY_POINTS[number])) {
    res.status(400).json({ message: "Story points must be one of the predefined options" });
    return;
  }

  const project = await prisma.project.findUnique({ where: { id: finalProjectId }, select: { id: true } });
  if (!project) { res.status(404).json({ message: "Project not found" }); return; }

  // Ensure creator is a project member
  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId: finalProjectId, userId: user.id } },
    create: { projectId: finalProjectId, userId: user.id },
    update: {},
  });

  // WorkItem Type Hierarchy Validation
  let finalSprintId: number | null = sprintId === undefined || sprintId === null ? null : Number(sprintId);
  let finalParentId: number | null = parentId === undefined || parentId === null ? null : Number(parentId);

  if (finalType === "EPIC") {
    finalSprintId = null;
    finalParentId = null;
  } else if (finalType === "SUBTASK") {
    if (!finalParentId) {
      res.status(400).json({ message: "Subtask creation requires a parent work item" });
      return;
    }
    const parent = await prisma.workItem.findFirst({ where: { id: finalParentId, projectId: finalProjectId }, select: { id: true, type: true } });
    if (!parent) {
      res.status(400).json({ message: "Parent work item must belong to the same project" });
      return;
    }
    if (parent.type === "EPIC" || parent.type === "SUBTASK") {
      res.status(400).json({ message: "Subtask parent must be a Story, Task, Feature, or Bug" });
      return;
    }
  } else if (finalParentId) {
    const parent = await prisma.workItem.findFirst({ where: { id: finalParentId, projectId: finalProjectId }, select: { id: true } });
    if (!parent) {
      res.status(400).json({ message: "Parent work item must belong to the same project" });
      return;
    }
  }

  if (finalSprintId) {
    const sprint = await prisma.sprint.findFirst({ where: { id: finalSprintId, projectId: finalProjectId }, select: { id: true } });
    if (!sprint) { res.status(400).json({ message: "Sprint does not belong to this project" }); return; }
  }

  // Assignee defaulting: if not provided, assign to creator
  const targetAssigneeId = assigneeId !== undefined && assigneeId !== null && Number(assigneeId) > 0 ? Number(assigneeId) : user.id;

  // Ensure assignee is member
  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId: finalProjectId, userId: targetAssigneeId } },
    create: { projectId: finalProjectId, userId: targetAssigneeId },
    update: {},
  });

  const rawAssigneeIds: number[] = Array.isArray(req.body.assigneeIds)
    ? req.body.assigneeIds.map((id: unknown) => Number(id)).filter((id: number) => !Number.isNaN(id))
    : [targetAssigneeId];

  for (const uid of rawAssigneeIds) {
    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: finalProjectId, userId: uid } },
      create: { projectId: finalProjectId, userId: uid },
      update: {},
    });
  }

  const workItemCount = await prisma.workItem.count({ where: { projectId: finalProjectId } });
  const keyNumber = workItemCount + 1;
  const primaryAssigneeId: number = targetAssigneeId;
  const finalStatus = (status && validStatuses.includes(status as typeof validStatuses[number]))
    ? (status as typeof validStatuses[number])
    : "TODO";

  const item = await prisma.workItem.create({
    data: {
      projectId: finalProjectId,
      keyNumber,
      sprintId: (finalSprintId ?? null) as number | null,
      type: finalType,
      title: title.trim(),
      description: typeof description === "string" ? description.trim() || null : null,
      priority: (priority as typeof validPriorities[number] | undefined) || "MEDIUM",
      status: finalStatus,
      assigneeId: primaryAssigneeId,
      reporterId: reporterId === undefined || reporterId === null ? user.id : Number(reporterId),
      parentId: (finalParentId ?? null) as number | null,
      storyPoints: typeof storyPoints === "string" ? storyPoints : null,
      startDate: typeof startDate === "string" && startDate ? new Date(`${startDate}T00:00:00`) : null,
      dueDate: typeof dueDate === "string" && dueDate ? new Date(`${dueDate}T23:59:59`) : null,
      createdById: user.id,
    },
  });

  const assigneesToRegister = Array.from(
    new Set([
      ...(primaryAssigneeId ? [primaryAssigneeId] : []),
      ...rawAssigneeIds,
    ])
  );

  if (assigneesToRegister.length > 0) {
    await prisma.workItemAssignee.createMany({
      data: assigneesToRegister.map((userId) => ({ workItemId: item.id, userId })),
      skipDuplicates: true,
    });
    await prisma.projectMember.createMany({
      data: assigneesToRegister.map((userId) => ({ projectId: finalProjectId, userId })),
      skipDuplicates: true,
    });
  }

  await prisma.workItemActivity.create({
    data: {
      workItemId: item.id,
      userId: user.id,
      action: "CREATED",
      newValue: item.title,
    },
  });

  const fullItem = await prisma.workItem.findUnique({
    where: { id: item.id },
    include: {
      sprint: { select: { id: true, name: true } },
      assignee: { select: { id: true, name: true, email: true } },
      assignees: { include: { user: { select: { id: true, name: true, email: true } } } },
    },
  });

  if (assigneesToRegister.length > 0) {
    void (async () => {
      const adminUsers = await prisma.user.findMany({
        where: {
          status: "ACTIVE",
          role: { name: { in: ["ADMIN", "SUPER_ADMIN"] } },
        },
        select: { id: true },
      });
      const assignedUserIds = assigneesToRegister.filter((assigneeId) => assigneeId !== user.id);
      const adminUserIds = adminUsers
        .map((admin) => admin.id)
        .filter((adminId) => adminId !== user.id && !assigneesToRegister.includes(adminId));

      await Promise.all([
        createNotificationsForUsers(
          assignedUserIds,
          "TASK_ASSIGNED",
          "Task assigned to you",
          `"${item.title}" was assigned to you by ${user.name}.`,
          `/dashboard/projects/${projectId}`
        ),
        createNotificationsForUsers(
          adminUserIds,
          "TASK_ASSIGNED",
          "Task assignment created",
          `"${item.title}" was assigned in a project by ${user.name}.`,
          `/dashboard/projects/${projectId}`
        ),
      ]);
    })().catch((error) => console.error("Task assignment notification error:", error));
  }

  res.status(201).json({ item: fullItem || item });
}

export async function updateProjectMembers(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  const projectId = Number(req.params.id);
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, createdById: true } });
  if (!project) { res.status(404).json({ message: "Project not found" }); return; }
  if (!canManageProject(user, project.createdById)) {
    res.status(403).json({ message: "You do not have permission to manage project members" });
    return;
  }
  const userIds = req.body?.userIds;
  if (!Array.isArray(userIds) || userIds.some((id) => typeof id !== "number")) {
    res.status(400).json({ message: "userIds must be an array of numbers" });
    return;
  }
  const activeUsers = await prisma.user.findMany({ where: { id: { in: userIds }, status: "ACTIVE" }, select: { id: true } });
  if (activeUsers.length !== userIds.length) { res.status(400).json({ message: "Every selected user must be active" }); return; }
  await prisma.$transaction([
    prisma.projectMember.deleteMany({ where: { projectId } }),
    prisma.projectMember.createMany({ data: userIds.map((userId) => ({ projectId, userId })), skipDuplicates: true }),
  ]);
  res.json({ message: "Project members updated" });
}

export async function updateWorkItem(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  const itemId = Number(req.params.id);
  const {
    title,
    description,
    type,
    status,
    priority,
    assigneeId,
    assigneeIds,
    sprintId,
    parentId,
    storyPoints,
    startDate,
    dueDate
  } = req.body as {
    title?: string;
    description?: string;
    type?: string;
    status?: string;
    priority?: string;
    assigneeId?: number | null;
    assigneeIds?: number[];
    sprintId?: number | null;
    parentId?: number | null;
    storyPoints?: string | null;
    startDate?: string | null;
    dueDate?: string | null;
  };

  const validStatuses = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "BLOCKED"] as const;
  const validPriorities = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
  const validTypes = ["EPIC", "STORY", "TASK", "FEATURE", "BUG", "SUBTASK"] as const;

  if (status !== undefined && !validStatuses.includes(status as typeof validStatuses[number])) {
    res.status(400).json({ message: "Invalid work item status" });
    return;
  }
  if (priority !== undefined && !validPriorities.includes(priority as typeof validPriorities[number])) {
    res.status(400).json({ message: "Invalid priority" });
    return;
  }
  if (type !== undefined && !validTypes.includes(type as typeof validTypes[number])) {
    res.status(400).json({ message: "Invalid work item type" });
    return;
  }

  const item = await prisma.workItem.findUnique({
    where: { id: itemId },
    include: {
      assignees: { select: { userId: true } },
    },
  });
  if (!item) { res.status(404).json({ message: "Work item not found" }); return; }

  const isAssignee = item.assigneeId === user.id || item.assignees.some((a) => a.userId === user.id);
  if (!canEditWorkItem(user, item.createdById, isAssignee)) {
    res.status(403).json({ message: "You do not have permission to edit this work item" });
    return;
  }

  const previousAssigneeIds = new Set([
    ...(item.assigneeId ? [item.assigneeId] : []),
    ...item.assignees.map((assignee) => assignee.userId),
  ]);
  let primaryAssigneeId = assigneeId;
  if (Array.isArray(assigneeIds)) {
    primaryAssigneeId = assigneeIds.length > 0 ? assigneeIds[0] : null;
    await prisma.workItemAssignee.deleteMany({ where: { workItemId: itemId } });
    if (assigneeIds.length > 0) {
      await prisma.workItemAssignee.createMany({
        data: assigneeIds.map((userId) => ({ workItemId: itemId, userId: Number(userId) })),
        skipDuplicates: true,
      });
    }
  }

  const updated = await prisma.workItem.update({
    where: { id: itemId },
    data: {
      ...(title !== undefined ? { title: title.trim() } : {}),
      ...(description !== undefined ? { description: description ? description.trim() : null } : {}),
      ...(type ? { type: type as typeof validTypes[number] } : {}),
      ...(status ? { status: status as typeof validStatuses[number] } : {}),
      ...(priority ? { priority: priority as typeof validPriorities[number] } : {}),
      ...(primaryAssigneeId !== undefined ? { assigneeId: primaryAssigneeId === null ? null : Number(primaryAssigneeId) } : {}),
      ...(sprintId !== undefined ? { sprintId: sprintId === null ? null : Number(sprintId) } : {}),
      ...(parentId !== undefined ? { parentId: parentId === null ? null : Number(parentId) } : {}),
      ...(storyPoints !== undefined ? { storyPoints: storyPoints || null } : {}),
      ...(startDate !== undefined ? { startDate: startDate ? new Date(`${startDate}T00:00:00`) : null } : {}),
      ...(dueDate !== undefined ? { dueDate: dueDate ? new Date(`${dueDate}T23:59:59`) : null } : {}),
    },
    include: {
      sprint: { select: { id: true, name: true } },
      assignee: { select: { id: true, name: true, email: true } },
      assignees: { include: { user: { select: { id: true, name: true, email: true } } } },
    }
  });

  const currentAssigneeIds = Array.from(new Set([
    ...(updated.assigneeId ? [updated.assigneeId] : []),
    ...updated.assignees.map((assignee) => assignee.userId),
  ]));
  const newlyAssignedUserIds = currentAssigneeIds.filter(
    (assigneeId) => !previousAssigneeIds.has(assigneeId) && assigneeId !== user.id
  );
  if (newlyAssignedUserIds.length > 0) {
    void (async () => {
      const adminUsers = await prisma.user.findMany({
        where: {
          status: "ACTIVE",
          role: { name: { in: ["ADMIN", "SUPER_ADMIN"] } },
        },
        select: { id: true },
      });
      const adminUserIds = adminUsers
        .map((admin) => admin.id)
        .filter((adminId) =>
          adminId !== user.id &&
          !previousAssigneeIds.has(adminId) &&
          !newlyAssignedUserIds.includes(adminId)
        );

      await Promise.all([
        createNotificationsForUsers(
          newlyAssignedUserIds,
          "TASK_ASSIGNED",
          "Task assigned to you",
          `"${updated.title}" was assigned to you by ${user.name}.`,
          `/dashboard/projects/${updated.projectId}`
        ),
        createNotificationsForUsers(
          adminUserIds,
          "TASK_ASSIGNED",
          "Task assignment updated",
          `New assignees were added to "${updated.title}" by ${user.name}.`,
          `/dashboard/projects/${updated.projectId}`
        ),
      ]);
    })().catch((error) => console.error("Task reassignment notification error:", error));
  }

  res.json({ item: updated });
}

export async function deleteWorkItem(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  const itemId = Number(req.params.id);
  const item = await prisma.workItem.findUnique({ where: { id: itemId } });
  if (!item) { res.status(404).json({ message: "Work item not found" }); return; }
  if (!canDeleteWorkItem(user, item.createdById)) {
    res.status(403).json({ message: "You do not have permission to delete this work item" });
    return;
  }
  await prisma.workItem.delete({ where: { id: itemId } });
  res.json({ message: "Work item deleted successfully" });
}

export async function addWorkItemComment(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  const workItemId = Number(req.params.id);
  const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
  if (!content) { res.status(400).json({ message: "Comment is required" }); return; }
  const item = await prisma.workItem.findUnique({ where: { id: workItemId }, select: { id: true, assigneeId: true, projectId: true } });
  if (!item) { res.status(404).json({ message: "Work item not found" }); return; }
  const member = await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId: item.projectId, userId: user.id } } });
  if (user.role.name === "EMPLOYEE" && !member && item.assigneeId !== user.id) { res.status(403).json({ message: "You do not have access to comment on this work item" }); return; }
  const comment = await prisma.comment.create({ data: { workItemId, userId: user.id, content }, include: { user: { select: { id: true, name: true } } } });

  await prisma.workItemActivity.create({
    data: {
      workItemId,
      userId: user.id,
      action: "COMMENT_ADDED",
      newValue: content.slice(0, 100),
    },
  });

  res.status(201).json({ comment });
}

export async function deleteWorkItemComment(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  const commentId = Number(req.params.id);

  const comment = await prisma.comment.findUnique({
    where: { id: commentId },
    select: { id: true, userId: true, workItemId: true, workItem: { select: { projectId: true, assigneeId: true } } },
  });

  if (!comment) {
    res.status(404).json({ message: "Comment not found" });
    return;
  }

  // Permission check: Author or Admin/SuperAdmin or Project Manager
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId: comment.workItem.projectId, userId: user.id } },
  });

  const isAuthor = comment.userId === user.id;
  const isAdmin = user.role.name === "SUPER_ADMIN" || user.role.name === "ADMIN" || hasUserPermission(user, ["comment:delete"]);

  if (!isAuthor && !isAdmin && !member) {
    res.status(403).json({ message: "You do not have permission to delete this comment" });
    return;
  }

  const updatedComment = await prisma.comment.update({
    where: { id: commentId },
    data: {
      deletedById: user.id,
      deletedAt: new Date(),
    },
    include: {
      user: { select: { id: true, name: true } },
      deletedBy: { select: { id: true, name: true } },
    },
  });

  await prisma.workItemActivity.create({
    data: {
      workItemId: comment.workItemId,
      userId: user.id,
      action: "COMMENT_DELETED",
      newValue: `Comment #${commentId} deleted by ${user.name}`,
    },
  });

  res.json({ message: "Comment deleted successfully", comment: updatedComment });
}

export async function getProject(req: Request, res: Response) {
  if (!(await authenticate(req, res))) return;

  const project = await prisma.project.findUnique({
    where: { id: Number(req.params.id) },
    include: {
      createdBy: { select: { id: true, name: true, email: true } },
      sprints: {
        where: { status: { not: "CANCELLED" } },
        orderBy: { startDate: "desc" },
        include: { _count: { select: { workItems: true } } },
      },
      members: {
        orderBy: { joinedAt: "asc" },
        select: {
          joinedAt: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              status: true,
              designation: { select: { name: true } },
            },
          },
        },
      },
      workItems: {
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          keyNumber: true,
          title: true,
          description: true,
          type: true,
          status: true,
          priority: true,
          parentId: true,
          startDate: true,
          dueDate: true,
          storyPoints: true,
          sprint: { select: { id: true, name: true } },
          assignee: { select: { id: true, name: true, email: true } },
          assignees: { include: { user: { select: { id: true, name: true, email: true } } } },
        },
      },
    },
  });

  if (!project || project.status === "INACTIVE") {
    res.status(404).json({ message: "Project not found" });
    return;
  }

  const availableUsers = await prisma.user.findMany({
    where: {
      status: "ACTIVE",
      projectMembers: { none: { projectId: project.id } },
    },
    select: {
      id: true,
      name: true,
      email: true,
      designation: { select: { name: true } },
    },
    orderBy: { name: "asc" },
  });

  res.json({ project: { ...project, availableUsers } });
}

export async function createProject(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  if (!canCreateProject(user)) {
    res.status(403).json({ message: "You do not have permission to create projects" });
    return;
  }
  const { name, key, description, startDate, endDate } = req.body as Record<string, string>;
  if (!name?.trim()) { res.status(400).json({ message: "Project name is required" }); return; }
  const projectKey = key?.trim().toUpperCase() || generateProjectKey(name);
  const item = await prisma.project.create({
    data: {
      name: name.trim(),
      key: projectKey,
      description: description?.trim() || null,
      startDate: startDate ? new Date(startDate) : null,
      endDate: endDate ? new Date(endDate) : null,
      createdById: user.id,
      members: {
        create: [{ userId: user.id }],
      },
    }
  });

  // Non-blocking asynchronous notification dispatch
  prisma.user.findMany({
    where: { status: "ACTIVE", role: { name: { in: ["ADMIN", "SUPER_ADMIN"] } } },
    select: { id: true }
  }).then((admins) => {
    if (admins.length > 0) {
      createNotificationsForUsers(
        admins.map(a => a.id),
        "PROJECT_CREATED",
        "New Project Created",
        `Project "${item.name}" (${projectKey}) was created by ${user.name}.`,
        `/dashboard/workspace?projectId=${item.id}`
      ).catch(err => console.error("Non-blocking notification error:", err));
    }
  }).catch(err => console.error("Error fetching admins for notification:", err));

  res.status(201).json({ item });
}

export async function listSprints(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;

  const roleName = (user?.role?.name || "").toUpperCase();
  const isSuperAdminOrAdmin = isSystemAdmin(user);
  const isHR = roleName === "HR" || roleName === "HR_ADMIN" || hasUserPermission(user, ["MANAGE_PROJECTS"]);
  const canViewAll = isSuperAdminOrAdmin || isHR;

  const page = parseInt(req.query.page as string) || 1;
  const limit = parseInt(req.query.limit as string) || 10;
  const skip = (page - 1) * limit;

  const whereClause: any = { status: { not: "CANCELLED" } };
  if (!canViewAll) {
    whereClause.project = {
      OR: [
        { createdById: user.id },
        { members: { some: { userId: user.id } } },
        { workItems: { some: { OR: [{ assigneeId: user.id }, { assignees: { some: { userId: user.id } } }] } } },
      ],
    };
  }

  const [items, total] = await Promise.all([
    prisma.sprint.findMany({
      where: whereClause,
      select: { id: true, name: true, type: true, status: true, startDate: true, endDate: true, project: { select: { name: true } } },
      orderBy: { updatedAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.sprint.count({ where: whereClause })
  ]);

  res.json({
    items: items.map(({ project, ...sprint }: { project: { name: string };[key: string]: unknown }) => ({ ...sprint, project: project.name })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  });
}

export async function deleteSprint(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  if (!canDeleteSprint(user)) {
    res.status(403).json({ message: "You do not have permission to delete sprints" });
    return;
  }
  const sprintId = Number(req.params.id);
  try {
    const sprint = await prisma.sprint.update({
      where: { id: sprintId },
      data: { status: "CANCELLED" },
    });
    res.json({ message: "Sprint deleted successfully", sprint });
  } catch {
    res.status(404).json({ message: "Sprint not found" });
  }
}

export async function createSprint(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  if (!canCreateSprint(user)) {
    res.status(403).json({ message: "You do not have permission to create sprints" });
    return;
  }
  const { name, projectId, type, startDate, endDate, description } = req.body as Record<string, string | undefined>;
  const rawType = (type || "WEEKLY").toUpperCase();
  const validTypes = ["WEEKLY", "MONTHLY", "MANUAL"] as const;
  const sprintType: "WEEKLY" | "MONTHLY" | "MANUAL" = rawType === "WEEKLY" || rawType === "MONTHLY" ? rawType : "MANUAL";

  if (!name?.trim() || !projectId) {
    res.status(400).json({ message: "Name and project are required" });
    return;
  }
  if (!startDate || !endDate) {
    res.status(400).json({ message: "Start date and end date are required for a sprint" });
    return;
  }

  const project = await prisma.project.findUnique({ where: { id: Number(projectId) }, select: { id: true } });
  if (!project) {
    res.status(404).json({ message: "Project not found" });
    return;
  }

  const calculatedStart = new Date(`${startDate}T00:00:00`);
  const calculatedEnd = new Date(`${endDate}T23:59:59`);

  if (Number.isNaN(calculatedStart.getTime()) || Number.isNaN(calculatedEnd.getTime())) {
    res.status(400).json({ message: "Invalid sprint date range" });
    return;
  }
  if (calculatedStart >= calculatedEnd) {
    res.status(400).json({ message: "Sprint start date must be before end date" });
    return;
  }

  const item = await prisma.sprint.create({
    data: {
      name: name.trim(),
      projectId: project.id,
      type: sprintType,
      startDate: calculatedStart,
      endDate: calculatedEnd,
      description: description?.trim() || null,
      createdById: user.id,
    },
  });
  res.status(201).json({ item });
}

export async function updateSprintStatus(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  if (!canManageSprint(user)) {
    res.status(403).json({ message: "You do not have permission to update sprint status" });
    return;
  }
  const { status } = req.body as { status?: "PLANNED" | "ACTIVE" | "COMPLETED" | "CANCELLED" }; const sprintId = Number(req.params.id);
  const validStatuses = ["PLANNED", "ACTIVE", "COMPLETED", "CANCELLED"] as const;
  if (!status || !validStatuses.includes(status)) { res.status(400).json({ message: "Invalid sprint status" }); return; }
  try {
    const sprint = await prisma.sprint.findUnique({ where: { id: sprintId } });
    if (!sprint) { res.status(404).json({ message: "Sprint not found" }); return; }
    if (status === "ACTIVE") await prisma.sprint.updateMany({ where: { projectId: sprint.projectId, status: "ACTIVE" }, data: { status: "COMPLETED" } });
    const item = await prisma.sprint.update({ where: { id: sprintId }, data: { status } });
    res.json({ item });
  } catch { res.status(400).json({ message: "Unable to update sprint" }); }
}

export async function updateWorkItemSprint(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  if (!canAssignWorkItem(user)) {
    res.status(403).json({ message: "You do not have permission to assign work items to sprints" });
    return;
  }

  const itemId = Number(req.params.id);
  const { sprintId } = req.body as { sprintId: number | null };

  const item = await prisma.workItem.findUnique({ where: { id: itemId } });
  if (!item) {
    res.status(404).json({ message: "Work item not found" });
    return;
  }

  if (sprintId !== null && sprintId !== undefined) {
    const sprint = await prisma.sprint.findFirst({
      where: { id: Number(sprintId), projectId: item.projectId },
    });
    if (!sprint) {
      res.status(400).json({ message: "Sprint does not belong to this project" });
      return;
    }
  }

  const updated = await prisma.workItem.update({
    where: { id: itemId },
    data: { sprintId: sprintId ? Number(sprintId) : null },
  });

  await prisma.workItemActivity.create({
    data: {
      workItemId: itemId,
      userId: user.id,
      action: "SPRINT_CHANGED",
      newValue: sprintId ? `Assigned to sprint #${sprintId}` : "Moved to backlog",
    },
  });

  res.json({ item: updated });
}

export async function listBacklog(req: Request, res: Response) {
  if (!(await authenticate(req, res))) return;
  const projectIdParam = req.query.projectId ? Number(req.query.projectId) : undefined;

  const items = await prisma.workItem.findMany({
    where: {
      sprintId: null,
      type: { not: "EPIC" },
      ...(projectIdParam ? { projectId: projectIdParam } : {}),
      project: { status: { not: "INACTIVE" } },
    },
    select: {
      id: true,
      keyNumber: true,
      title: true,
      type: true,
      status: true,
      priority: true,
      storyPoints: true,
      projectId: true,
      parent: { select: { id: true, title: true, type: true } },
      assignee: { select: { id: true, name: true, email: true } },
      project: { select: { key: true, name: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
  res.json({ items: items.map(({ project, ...item }: { project: { key: string | null; name: string };[key: string]: unknown }) => ({ ...item, project: project.name, issueKey: `${project.key || "PRJ"}-${(item as { keyNumber?: number; id: number }).keyNumber || (item as { id: number }).id}` })) });
}

export async function listEpics(req: Request, res: Response) {
  if (!(await authenticate(req, res))) return;
  const projectIdParam = req.query.projectId ? Number(req.query.projectId) : undefined;

  const items = await prisma.workItem.findMany({
    where: {
      type: "EPIC",
      ...(projectIdParam ? { projectId: projectIdParam } : {}),
      project: { status: { not: "INACTIVE" } },
    },
    include: {
      assignee: { select: { id: true, name: true } },
      reporter: { select: { id: true, name: true } },
      children: {
        select: {
          id: true,
          title: true,
          type: true,
          status: true,
          priority: true,
          storyPoints: true,
          assignee: { select: { id: true, name: true } },
        },
      },
      _count: { select: { children: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  res.json({ items });
}

export async function listAdmins(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user || !adminOnly(user.role.name, res)) return;
  const items = await prisma.user.findMany({
    where: { role: { name: { in: ["SUPER_ADMIN", "ADMIN"] } }, status: "ACTIVE" },
    select: { id: true, name: true, email: true, status: true, role: { select: { name: true } } },
    orderBy: { name: "asc" },
  });
  res.json({ items: items.map(({ role, ...admin }: { role: { name: string };[key: string]: unknown }) => ({ ...admin, role: role.name })) });
}

export async function listDesignations(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;
  const items = await prisma.designation.findMany({ where: { status: true }, select: { id: true, name: true, description: true, status: true }, orderBy: { name: "asc" } });
  res.json({ items });
}

export async function createDesignation(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user || !adminOnly(user.role.name, res)) return;
  const { name, description } = req.body as { name?: unknown; description?: unknown };
  if (typeof name !== "string" || !name.trim()) { res.status(400).json({ message: "Designation name is required" }); return; }
  try {
    const item = await prisma.designation.create({ data: { name: name.trim(), description: typeof description === "string" ? description.trim() || null : null } });
    res.status(201).json({ item });
  } catch { res.status(409).json({ message: "A designation with this name already exists" }); }
}

export async function updateDesignation(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user || !adminOnly(user.role.name, res)) return;
  const { name, description, status } = req.body as { name?: unknown; description?: unknown; status?: unknown };
  try {
    const item = await prisma.designation.update({ where: { id: Number(req.params.id) }, data: { ...(typeof name === "string" ? { name: name.trim() } : {}), ...(typeof description === "string" ? { description: description.trim() || null } : {}), ...(typeof status === "boolean" ? { status } : {}) } });
    res.json({ item });
  } catch { res.status(404).json({ message: "Designation not found" }); }
}

export async function deleteDesignation(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user || !adminOnly(user.role.name, res)) return;
  try {
    const item = await prisma.designation.update({ where: { id: Number(req.params.id) }, data: { status: false } });
    res.json({ item, message: "Designation  deleted" });
  } catch { res.status(404).json({ message: "Designation not found" }); }
}

export async function listRoles(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user || !canViewRolesAndPermissions(user, res)) return;
  const [roles, permissions] = await Promise.all([
    prisma.role.findMany({
      where: { status: true },
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        _count: { select: { users: true } },
        permissions: {
          select: {
            permission: {
              select: { id: true, name: true, description: true },
            },
          },
        },
      },
      orderBy: { id: "asc" },
    }),
    prisma.permission.findMany({
      select: { id: true, name: true, description: true },
      orderBy: { name: "asc" },
    }),
  ]);
  res.json({
    roles: roles.map(({ permissions: assigned, _count, ...role }) => ({
      ...role,
      userCount: _count?.users || 0,
      permissionIds: assigned.map(({ permission }) => permission.name),
      permissionNumericIds: assigned.map(({ permission }) => permission.id),
      isSystem: role.name === "SUPER_ADMIN" || role.name === "ADMIN",
    })),
    permissions,
  });
}

export async function createRole(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user || !canManageRolesAndPermissions(user, res)) return;
  const { name, description } = req.body as { name?: unknown; description?: unknown };
  if (typeof name !== "string" || !name.trim()) {
    res.status(400).json({ message: "Role name is required" });
    return;
  }
  const cleanName = name.trim().toUpperCase().replaceAll(/\s+/g, "_");
  if (cleanName === "SUPER_ADMIN" || cleanName === "ADMIN") {
    res.status(400).json({ message: "System role names (SUPER_ADMIN, ADMIN) cannot be created manually" });
    return;
  }
  try {
    const role = await prisma.role.create({
      data: {
        name: cleanName,
        description: typeof description === "string" ? description.trim() || null : null,
        status: true,
      },
      select: { id: true, name: true, description: true, status: true },
    });
    res.status(201).json({ role, message: "Sub-role created successfully" });
  } catch {
    res.status(409).json({ message: "A role with this name already exists" });
  }
}

export async function updateRole(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user || !canManageRolesAndPermissions(user, res)) return;
  const roleId = Number(req.params.id);
  const { name, description, status } = req.body as { name?: unknown; description?: unknown; status?: unknown };
  try {
    const existingRole = await prisma.role.findUnique({ where: { id: roleId } });
    if (!existingRole) {
      res.status(404).json({ message: "Role not found" });
      return;
    }
    if ((existingRole.name === "SUPER_ADMIN" || existingRole.name === "ADMIN") && typeof name === "string" && name.trim().toUpperCase() !== existingRole.name) {
      res.status(403).json({ message: "Root system roles cannot be renamed" });
      return;
    }
    const updateData: any = {};
    if (typeof name === "string" && name.trim() && existingRole.name !== "SUPER_ADMIN" && existingRole.name !== "ADMIN") {
      updateData.name = name.trim().toUpperCase().replaceAll(/\s+/g, "_");
    }
    if (typeof description === "string") {
      updateData.description = description.trim() || null;
    }
    if (typeof status === "boolean" && existingRole.name !== "SUPER_ADMIN" && existingRole.name !== "ADMIN") {
      updateData.status = status;
    }
    const role = await prisma.role.update({
      where: { id: roleId },
      data: updateData,
    });
    res.json({ role, message: "Role updated successfully" });
  } catch {
    res.status(400).json({ message: "Unable to update role" });
  }
}

export async function deleteRole(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user || !canManageRolesAndPermissions(user, res)) return;
  const roleId = Number(req.params.id);
  try {
    const role = await prisma.role.findUnique({
      where: { id: roleId },
      select: { name: true, _count: { select: { users: true } } },
    });
    if (!role) {
      res.status(404).json({ message: "Role not found" });
      return;
    }
    if (role.name === "SUPER_ADMIN" || role.name === "ADMIN") {
      res.status(403).json({ message: "Root system roles (SUPER_ADMIN, ADMIN) cannot be deleted" });
      return;
    }
    if (role._count.users > 0) {
      res.status(400).json({
        message: `Cannot delete sub-role with ${role._count.users} active user(s). Reassign these users to another role first.`,
      });
      return;
    }

    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId } }),
      prisma.role.delete({ where: { id: roleId } }),
    ]);
    res.json({ message: "Sub-role deleted successfully" });
  } catch (error) {
    res.status(400).json({ message: "Unable to delete role" });
  }
}

export async function updateRolePermissions(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user || !canManageRolesAndPermissions(user, res)) return;
  const permissionIds = req.body?.permissionIds;
  if (!Array.isArray(permissionIds) || permissionIds.some((id) => typeof id !== "number")) {
    res.status(400).json({ message: "permissionIds must be an array of numeric permission IDs" });
    return;
  }
  const roleId = Number(req.params.id);
  const targetRole = await prisma.role.findUnique({ where: { id: roleId } });
  if (!targetRole) {
    res.status(404).json({ message: "Role not found" });
    return;
  }
  if (targetRole.name === "SUPER_ADMIN") {
    res.status(403).json({ message: "SUPER_ADMIN permissions are permanently full and cannot be modified" });
    return;
  }
  try {
    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId } }),
      prisma.rolePermission.createMany({
        data: permissionIds.map((permissionId) => ({ roleId, permissionId })),
        skipDuplicates: true,
      }),
    ]);
    res.json({ message: "Permissions updated successfully" });
  } catch {
    res.status(400).json({ message: "Unable to update role permissions" });
  }
}

export async function createPermission(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user || !canManageRolesAndPermissions(user, res)) return;
  const { name, description } = req.body as { name?: unknown; description?: unknown };
  if (typeof name !== "string" || !name.trim()) { res.status(400).json({ message: "Permission name is required" }); return; }
  try {
    const permission = await prisma.permission.create({ data: { name: name.trim().toUpperCase().replaceAll(" ", "_"), description: typeof description === "string" ? description.trim() || null : null } });
    res.status(201).json({ permission });
  } catch { res.status(409).json({ message: "A permission with this name already exists" }); }
}

export async function getWorkspaceSettings(req: Request, res: Response) {
  if (!(await authenticate(req, res))) return;
  res.json({ items: [{ workspace: "HRMS", timezone: "Asia/Kolkata", theme: "Black, white & orange", access: "Administrator managed" }] });
}

export async function listAllWorkItems(req: Request, res: Response) {
  const user = await authenticate(req, res);
  if (!user) return;

  const roleName = (user?.role?.name || "").toUpperCase();
  const isSuperAdminOrAdmin = isSystemAdmin(user);
  const isHR = roleName === "HR" || roleName === "HR_ADMIN" || hasUserPermission(user, ["MANAGE_PROJECTS"]);
  const canViewAll = isSuperAdminOrAdmin || isHR;
  const { projectId, employeeId, status, search, limit } = req.query;

  const whereClause: any = {
    project: { status: { not: "INACTIVE" } },
  };

  if (!canViewAll) {
    whereClause.OR = [
      { assigneeId: user.id },
      { assignees: { some: { userId: user.id } } },
      { createdById: user.id },
    ];
  } else if (employeeId && employeeId !== "ALL") {
    const empId = Number(employeeId);
    if (!isNaN(empId)) {
      whereClause.OR = [
        { assigneeId: empId },
        { assignees: { some: { userId: empId } } },
      ];
    }
  }

  if (projectId && projectId !== "ALL") {
    const pId = Number(projectId);
    if (!isNaN(pId)) {
      whereClause.projectId = pId;
    }
  }

  if (status && status !== "ALL") {
    whereClause.status = status;
  }

  if (search && typeof search === "string" && search.trim()) {
    const q = search.trim();
    whereClause.AND = [
      {
        OR: [
          { title: { contains: q } },
          { description: { contains: q } },
        ],
      },
    ];
  }

  const items = await prisma.workItem.findMany({
    where: whereClause,
    include: {
      project: { select: { id: true, key: true, name: true } },
      assignee: { select: { id: true, name: true, email: true } },
      assignees: {
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
      },
      parent: { select: { id: true, title: true, type: true } },
      createdBy: { select: { id: true, name: true, email: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: limit ? Math.min(Number(limit), 500) : 250,
  });

  res.json({
    items: items.map((item: any) => ({
      id: String(item.id),
      numericId: item.id,
      key: `${item.project?.key || "PRJ"}-${item.keyNumber || item.id}`,
      title: item.title,
      description: item.description,
      type: item.type,
      status: item.status,
      priority: item.priority,
      project: item.project.name,
      projectId: item.projectId,
      parentTitle: item.parent?.title,
      assigneeId: item.assigneeId,
      assignees: item.assignees.map((a: any) => a.user || { id: a.userId }),
      assignee: item.assignee?.name || item.assignees[0]?.user?.name || "Unassigned",
      assigneeObj: item.assignee || item.assignees[0]?.user || null,
      createdBy: item.createdBy?.name || "System",
      startDate: item.startDate ? item.startDate.toISOString() : null,
      dueDate: item.dueDate ? item.dueDate.toISOString() : null,
      storyPoints: item.storyPoints,
      updatedAt: item.updatedAt ? new Date(item.updatedAt).toLocaleDateString() : "Recently",
      rawUpdatedAt: item.updatedAt ? item.updatedAt.toISOString() : null,
    })),
  });
}
